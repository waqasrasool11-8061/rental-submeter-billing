const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const PHOTOS_DIR = path.join(DATA_DIR, 'photos');

// یقینی بنائیں کہ ڈیٹا اور فوٹوز ڈائریکٹریز موجود ہیں
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(PHOTOS_DIR)) {
  fs.mkdirSync(PHOTOS_DIR, { recursive: true });
}

function readJsonFile(filename, defaultData) {
  const filePath = path.join(DATA_DIR, filename);
  try {
    if (fs.existsSync(filePath)) {
      const content = fs.readFileSync(filePath, 'utf8');
      return JSON.parse(content);
    }
  } catch (err) {
    console.error(`Error reading ${filename}:`, err);
  }
  return defaultData;
}

function writeJsonFile(filename, data) {
  const filePath = path.join(DATA_DIR, filename);
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
    return true;
  } catch (err) {
    console.error(`Error writing ${filename}:`, err);
    return false;
  }
}

function readBody(req, limitBytes = 15 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > limitBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

function sanitizeSegment(str) {
  return String(str || '').replace(/[^a-zA-Z0-9_-]/g, '');
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const parsedUrl = new URL(req.url, `http://${req.headers.host}`);
  const pathname = parsedUrl.pathname;

  // 1. تمام ڈیٹا حاصل کرنے کا API اینڈ پوائنٹ
  if (req.method === 'GET' && pathname === '/api/data') {
    const data = {
      settings: readJsonFile('settings.json', {}),
      readings: readJsonFile('readings.json', []),
      ledger: readJsonFile('ledger.json', {}),
      bills: readJsonFile('bills.json', []),
      photos: readJsonFile('photos.json', {})
    };
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
    return;
  }

  // 2. بل سیو کرنے کا API
  if (req.method === 'POST' && pathname === '/api/save-bill') {
    try {
      const body = await readBody(req);
      const bill = JSON.parse(body);
      let bills = readJsonFile('bills.json', []);
      const idx = bills.findIndex(b => (b.month || '').toLowerCase() === (bill.month || '').toLowerCase());
      if (idx >= 0) {
        bills[idx] = bill;
      } else {
        bills.unshift(bill);
      }
      writeJsonFile('bills.json', bills);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, message: 'Bill saved to database', bills }));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: e.message }));
    }
    return;
  }

  // 3. سب میٹر ریڈنگ سیو کرنے کا API
  if (req.method === 'POST' && pathname === '/api/save-reading') {
    try {
      const body = await readBody(req);
      const newReading = JSON.parse(body);
      let readings = readJsonFile('readings.json', []);
      const idx = readings.findIndex(r => r.month.toLowerCase() === newReading.month.toLowerCase());
      if (idx >= 0) {
        readings[idx] = newReading;
      } else {
        readings.push(newReading);
      }
      writeJsonFile('readings.json', readings);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, readings }));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: e.message }));
    }
    return;
  }

  // 4. بل اور میٹر کی تصویر محفوظ / تبدیل کرنے کا API
  if (req.method === 'POST' && pathname === '/api/save-photo') {
    try {
      const body = await readBody(req);
      const payload = JSON.parse(body);
      const monthCode = sanitizeSegment(payload.monthCode);
      const photoKey = sanitizeSegment(payload.photoKey);
      const updatedAt = payload.updatedAt || Date.now();
      const base64Clean = String(payload.base64Data || '').replace(/^data:image\/\w+;base64,/, '');

      if (!monthCode || !photoKey || !base64Clean) {
        throw new Error('Missing photo parameters');
      }

      const monthDir = path.join(PHOTOS_DIR, monthCode);
      if (!fs.existsSync(monthDir)) {
        fs.mkdirSync(monthDir, { recursive: true });
      }

      const imgFilename = `${photoKey}.jpg`;
      const imgPath = path.join(monthDir, imgFilename);
      fs.writeFileSync(imgPath, Buffer.from(base64Clean, 'base64'));

      const photosIndex = readJsonFile('photos.json', {});
      if (!photosIndex[monthCode]) photosIndex[monthCode] = {};
      photosIndex[monthCode][photoKey] = {
        path: `data/photos/${monthCode}/${imgFilename}`,
        updatedAt
      };
      writeJsonFile('photos.json', photosIndex);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, photos: photosIndex }));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: e.message }));
    }
    return;
  }

  // 5. تصویر ڈیلیٹ کرنے کا API
  if (req.method === 'POST' && pathname === '/api/delete-photo') {
    try {
      const body = await readBody(req);
      const payload = JSON.parse(body);
      const monthCode = sanitizeSegment(payload.monthCode);
      const photoKey = sanitizeSegment(payload.photoKey);

      const imgPath = path.join(PHOTOS_DIR, monthCode, `${photoKey}.jpg`);
      if (fs.existsSync(imgPath)) {
        fs.unlinkSync(imgPath);
      }

      const photosIndex = readJsonFile('photos.json', {});
      if (photosIndex[monthCode] && photosIndex[monthCode][photoKey]) {
        delete photosIndex[monthCode][photoKey];
        writeJsonFile('photos.json', photosIndex);
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, photos: photosIndex }));
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: e.message }));
    }
    return;
  }

  // 6. جامد فائلز (Static files) پیش کرنا (index.html)
  const decodedPath = decodeURIComponent(pathname);
  let filePath = path.join(__dirname, decodedPath === '/' ? 'index.html' : decodedPath);
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(__dirname, 'index.html');
  }

  const ext = path.extname(filePath).toLowerCase();
  const mimeTypes = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon'
  };

  const contentType = mimeTypes[ext] || 'application/octet-stream';

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(500);
      res.end('Server Error');
    } else {
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(content);
    }
  });
});

server.listen(PORT, () => {
  console.log(`Rental Billing Server running at http://localhost:${PORT}`);
});

const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;
const ADMIN_SECRET = process.env.ADMIN_SECRET || 'NICO_MASTER_2026';
const DB_FILE = path.join(__dirname, 'database.json');

function loadDB() {
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify({ users: {} }, null, 2));
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

function saveDB(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

// 1. AUTO-WAKE PING ENDPOINT (Keeps Render Awake)
app.get('/api/ping', (req, res) => {
  res.json({ status: 'AWAKE', serverTime: Date.now() });
});

// 2. CLIENT HANDSHAKE & 24-HOUR VERIFICATION
app.post('/api/verify', (req, res) => {
  const { hwid, deviceName, key } = req.body;
  if (!hwid) return res.status(400).json({ allowed: false, reason: 'MISSING_HWID' });

  const db = loadDB();
  const now = Date.now();

  // Register unknown device as Pending Active User (Blocked until Admin assigns key)
  if (!db.users[hwid]) {
    db.users[hwid] = {
      hwid,
      deviceName: deviceName || 'Unknown Android',
      key: null,
      days: 0,
      expiresAt: 0,
      running: false,
      lastSeen: now,
      online: true
    };
    saveDB(db);
    return res.json({ allowed: false, reason: 'NO_KEY_ASSIGNED', serverTime: now });
  }

  const user = db.users[hwid];
  user.lastSeen = now;
  user.online = true;
  if (deviceName) user.deviceName = deviceName;

  // Check if Admin assigned a key & clicked RUN
  if (!user.key) {
    saveDB(db);
    return res.json({ allowed: false, reason: 'NO_KEY_ASSIGNED', serverTime: now });
  }

  if (!key || key.trim() !== user.key) {
    saveDB(db);
    return res.json({ allowed: false, reason: 'INVALID_OR_REQUIRED_KEY', serverTime: now });
  }

  // First time activation starts the countdown clock on server
  if (user.running && user.expiresAt === 0 && user.days > 0) {
    user.expiresAt = now + user.days * 24 * 60 * 60 * 1000;
  }

  if (!user.running) {
    saveDB(db);
    return res.json({ allowed: false, reason: 'STOPPED_BY_ADMIN', serverTime: now });
  }

  if (now >= user.expiresAt) {
    user.running = false;
    saveDB(db);
    return res.json({ allowed: false, reason: 'KEY_EXPIRED', serverTime: now });
  }

  const remainingMs = user.expiresAt - now;
  const remainingDays = Math.ceil(remainingMs / (24 * 60 * 60 * 1000));
  saveDB(db);

  return res.json({
    allowed: true,
    remainingDays,
    expiresAt: user.expiresAt,
    serverTime: now
  });
});

// 3. ADMIN API: LIST ACTIVE USERS
app.get('/api/admin/users', (req, res) => {
  if (req.headers['x-admin-secret'] !== ADMIN_SECRET) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const db = loadDB();
  const now = Date.now();
  const list = Object.values(db.users).map((u) => {
    const isOnline = now - u.lastSeen < 90 * 1000; // Online if pinged within 90s
    let remDays = u.days;
    if (u.expiresAt > 0) {
      remDays = Math.max(0, Math.ceil((u.expiresAt - now) / (24 * 60 * 60 * 1000)));
    }
    return { ...u, online: isOnline, remainingDays: remDays };
  });
  res.json({ users: list, serverTime: now });
});

// 4. ADMIN API: GENERATE KEY & RUN FOR SPECIFIC DEVICE HWID
app.post('/api/admin/assign', (req, res) => {
  if (req.headers['x-admin-secret'] !== ADMIN_SECRET) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const { hwid, days, customKey } = req.body;
  const db = loadDB();
  if (!db.users[hwid]) return res.status(404).json({ error: 'Device not found' });

  const generatedKey =
    customKey && customKey.trim().length > 0
      ? customKey.trim()
      : 'SCA-' + crypto.randomBytes(3).toString('hex').toUpperCase() + '-' + days + 'D';

  db.users[hwid].key = generatedKey;
  db.users[hwid].days = Number(days) || 30;
  db.users[hwid].expiresAt = 0; // Starts upon user's first key entry
  db.users[hwid].running = true;
  saveDB(db);

  res.json({ success: true, user: db.users[hwid] });
});

// 5. ADMIN API: TOGGLE [ RUN ] / [ STOP ]
app.post('/api/admin/toggle', (req, res) => {
  if (req.headers['x-admin-secret'] !== ADMIN_SECRET) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const { hwid } = req.body;
  const db = loadDB();
  if (!db.users[hwid]) return res.status(404).json({ error: 'Device not found' });

  db.users[hwid].running = !db.users[hwid].running;
  saveDB(db);
  res.json({ success: true, running: db.users[hwid].running });
});

app.listen(PORT, () => console.log(`Smart Creator License Server running on port ${PORT}`));

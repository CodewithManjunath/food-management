import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import multer from 'multer';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import db from './db.js';
import admin from './firebaseAdmin.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 4000;
const JWT_SECRET = process.env.JWT_SECRET;
const { RAZORPAY_KEY_ID: RZP_ID, RAZORPAY_KEY_SECRET: RZP_SECRET } = process.env;
const MOCK_PAY = process.env.ALLOW_MOCK_PAYMENTS === 'true';
// JWT_SECRET is optional if using only Firebase, but we keep it for hybrid support
// if (!JWT_SECRET) { console.error('Set JWT_SECRET in .env'); process.exit(1); }

/* ---------- app setup ---------- */
const app = express();
app.set('trust proxy', 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: (process.env.CLIENT_ORIGIN || 'http://localhost:5173').split(',') }));
app.use(express.json({ limit: '100kb' }));
app.use('/api', rateLimit({ windowMs: 15 * 60 * 1000, limit: 600 }));
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30 });

const UPLOAD_DIR = path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d' }));

/* ---------- helpers ---------- */
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const publicUser = ({ password_hash, ...rest }) => rest;
const sign = (u) => jwt.sign({ id: u.id }, JWT_SECRET, { expiresIn: '7d' });
const numOrNaN = (v) => (typeof v === 'number' ? v : NaN);
const validLat = (n) => Number.isFinite(n) && n >= -90 && n <= 90;
const validLng = (n) => Number.isFinite(n) && n >= -180 && n <= 180;
const cleanText = (v, max) => (v == null ? null : String(v).trim().slice(0, max));
const okPhoto = (u) => !u || String(u).startsWith('/uploads/');
const km = (a, b, c, d) => {
  const t = (x) => (x * Math.PI) / 180, dLa = t(c - a), dLo = t(d - b);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(t(a)) * Math.cos(t(c)) * Math.sin(dLo / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};
const notify = (uid, type, data = {}) =>
  db.prepare('INSERT INTO notifications(user_id,type,data) VALUES(?,?,?)').run(uid, type, JSON.stringify(data));
const notifyNear = (r, lat, lng, radiusKm, type, data, skipId) =>
  db.prepare(`SELECT id,lat,lng FROM users WHERE role=? AND verified=1 AND lat IS NOT NULL`).all(r)
    .filter((u) => u.id !== skipId && km(lat, lng, u.lat, u.lng) <= radiusKm)
    .forEach((u) => notify(u.id, type, data));

const involvedIn = (p, u) =>
  !!u && (u.role === 'admin' || [p.user_id, p.claimed_by, p.volunteer_id].includes(u.id));
const shape = (p, u) =>
  involvedIn(p, u)
    ? p
    : { ...p, address: null, dest_address: null, approx: true, lat: Math.round(p.lat * 1000) / 1000, lng: Math.round(p.lng * 1000) / 1000 };

const auth = (required = true) => wrap(async (req, res, next) => {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : null;
  if (!token) return required ? bad(res, 'Please log in', 401) : next();
  
  try {
    let decoded;
    try {
      // 1. Try Firebase Auth first (if initialized)
      if (admin.apps.length > 0) {
        decoded = await admin.auth().verifyIdToken(token);
        const user = db.prepare('SELECT * FROM users WHERE email=?').get(decoded.email);
        if (user) {
          req.user = user;
          return next();
        }
      }
    } catch (firebaseErr) {
      console.error("Firebase token verification failed:", firebaseErr.message);
      // Fall through to local JWT
    }

    // 2. Fallback to local JWT
    if (JWT_SECRET) {
      try {
        const { id } = jwt.verify(token, JWT_SECRET);
        const user = db.prepare('SELECT * FROM users WHERE id=?').get(id);
        if (user) {
          req.user = user;
          return next();
        }
      } catch (jwtErr) {
        console.error("JWT verification failed:", jwtErr.message);
      }
    }
    
    throw new Error('Unauthorized');
  } catch (err) {
    if (!required) return next();
    bad(res, 'Session expired or unauthorized, log in again', 401);
  }
});
const role = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : bad(res, 'Not allowed', 403);

/* ---------- seed admin ---------- */
if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
  const email = process.env.ADMIN_EMAIL.trim().toLowerCase();
  if (!db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) {
    db.prepare(`INSERT INTO users(name,email,password_hash,role,verified) VALUES('Admin',?,?, 'admin',1)`)
      .run(email, bcrypt.hashSync(process.env.ADMIN_PASSWORD, 10));
    console.log('Admin created:', email);
  }
}

/* ---------- auth ---------- */
app.post('/api/auth/register', authLimiter, (req, res) => {
  const { name, email, password, role: r, phone } = req.body || {};
  const cleanName = typeof name === 'string' ? cleanText(name, 100) : '';
  const mail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!cleanName || !mail || typeof password !== 'string' || !password)
    return bad(res, 'Name, email and password are required');
  if (!/^\S+@\S+\.\S+$/.test(mail)) return bad(res, 'Invalid email');
  if (password.length < 8) return bad(res, 'Password needs at least 8 characters');
  if (!['donor', 'ngo', 'volunteer', 'organisation'].includes(r)) return bad(res, 'Pick a valid role');
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(mail)) return bad(res, 'Email already registered', 409);
  const verified = r === 'donor' || r === 'volunteer' ? 1 : 0; // NGOs & organisations need admin approval
  const info = db.prepare(
    'INSERT INTO users(name,email,password_hash,role,verified,phone) VALUES(?,?,?,?,?,?)'
  ).run(cleanName, mail, bcrypt.hashSync(password, 10), r, verified, cleanText(phone, 20));
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(info.lastInsertRowid);
  res.status(201).json({ token: sign(user), user: publicUser(user) });
});

app.post('/api/auth/login', authLimiter, (req, res) => {
  const { email, password } = req.body || {};
  const mail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!mail || typeof password !== 'string' || !password)
    return bad(res, 'Wrong email or password', 401);
  const user = db.prepare('SELECT * FROM users WHERE email=?').get(mail);
  if (!user || !bcrypt.compareSync(password, user.password_hash))
    return bad(res, 'Wrong email or password', 401);
  res.json({ token: sign(user), user: publicUser(user) });
});

app.get('/api/me', auth(), (req, res) => res.json(publicUser(req.user)));

app.put('/api/me', auth(), (req, res) => {
  const b = req.body || {};
  const fields = {};
  if (b.name !== undefined) fields.name = cleanText(b.name, 100);
  if (b.phone !== undefined) fields.phone = cleanText(b.phone, 20);
  if (b.bio !== undefined) fields.bio = cleanText(b.bio, 500);
  if (b.org_name !== undefined) fields.org_name = cleanText(b.org_name, 120);
  if (b.address !== undefined) fields.address = cleanText(b.address, 250);
  if (b.photo_url !== undefined) {
    if (!okPhoto(b.photo_url)) return bad(res, 'Invalid photo');
    fields.photo_url = b.photo_url;
  }
  if (b.lat !== undefined || b.lng !== undefined) {
    if (!validLat(numOrNaN(b.lat)) || !validLng(numOrNaN(b.lng))) return bad(res, 'Invalid location');
    fields.lat = b.lat; fields.lng = b.lng;
  }
  if (fields.name === '') return bad(res, 'Name cannot be empty');
  const keys = Object.keys(fields);
  if (keys.length) {
    db.prepare(`UPDATE users SET ${keys.map((k) => `${k}=?`).join(',')} WHERE id=?`)
      .run(...keys.map((k) => fields[k]), req.user.id);
  }
  res.json(publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id)));
});

app.get('/api/users/:id/public', (req, res) => {
  const u = db.prepare(
    'SELECT id,name,role,verified,bio,org_name,address,photo_url,created_at FROM users WHERE id=?'
  ).get(req.params.id);
  if (!u) return bad(res, 'Not found', 404);
  const impact = db.prepare(
    `SELECT COUNT(*) AS deliveries, COALESCE(SUM(quantity),0) AS meals FROM posts
     WHERE status='delivered' AND (user_id=? OR claimed_by=? OR volunteer_id=?)`
  ).get(u.id, u.id, u.id);
  res.json({ ...u, impact });
});

app.get('/api/ngos', (_req, res) => {
  res.json(db.prepare(
    `SELECT id,name,org_name,bio,address,photo_url FROM users WHERE role='ngo' AND verified=1 ORDER BY COALESCE(org_name,name)`
  ).all());
});

/* ---------- uploads ---------- */
const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (_req, file, cb) => cb(null, crypto.randomBytes(12).toString('hex') + EXT[file.mimetype]),
  }),
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (_req, file, cb) =>
    cb(EXT[file.mimetype] ? null : new Error('Only JPG, PNG or WEBP images'), true),
});
app.post('/api/upload', auth(), upload.single('photo'), (req, res) => {
  if (!req.file) return bad(res, 'No file');
  res.json({ url: `/uploads/${req.file.filename}` });
});

/* ---------- posts ---------- */
const POST_SELECT = `
SELECT p.*, u.name AS owner_name, u.role AS owner_role, u.verified AS owner_verified,
       c.name AS claimer_name, c.lat AS dest_lat, c.lng AS dest_lng, c.address AS dest_address,
       v.name AS volunteer_name
FROM posts p
JOIN users u ON u.id = p.user_id
LEFT JOIN users c ON c.id = p.claimed_by
LEFT JOIN users v ON v.id = p.volunteer_id`;
const getPost = (id) => db.prepare(`${POST_SELECT} WHERE p.id=?`).get(id);

app.get('/api/posts', auth(false), (req, res) => {
  const { kind, mine } = req.query;
  const where = [], args = [];
  if (mine) {
    if (!req.user) return bad(res, 'Please log in', 401);
    where.push('(p.user_id=? OR p.claimed_by=? OR p.volunteer_id=?)');
    args.push(req.user.id, req.user.id, req.user.id);
  } else {
    where.push(`(p.status IN ('claimed','picked_up') OR (p.status='open' AND p.expiry_at > ?))`);
    args.push(new Date().toISOString());
  }
  if (kind === 'donation' || kind === 'request') { where.push('p.kind=?'); args.push(kind); }
  res.json(
    db.prepare(`${POST_SELECT} WHERE ${where.join(' AND ')} ORDER BY p.created_at DESC LIMIT 300`)
      .all(...args)
      .map((p) => shape(p, req.user))
  );
});

app.post('/api/posts', auth(), (req, res) => {
  const u = req.user;
  const { kind, title, quantity, expiry_at, lat, lng, address, photo_url } = req.body || {};
  if (!['donation', 'request'].includes(kind)) return bad(res, 'Invalid post type');
  if (!['donor', 'ngo', 'organisation'].includes(u.role)) return bad(res, 'Your role cannot create posts', 403);
  if ((u.role === 'ngo' || u.role === 'organisation') && !u.verified)
    return bad(res, 'Your account is waiting for admin verification', 403);
  if (kind === 'request' && u.role === 'donor') return bad(res, 'Only NGOs and organisations can post requests', 403);
  const q = Math.floor(Number(quantity)), la = numOrNaN(lat), ln = numOrNaN(lng), exp = new Date(expiry_at);
  if (!title || String(title).trim().length < 3) return bad(res, 'Add a short title');
  if (!(q >= 1 && q <= 100000)) return bad(res, 'Quantity must be 1 or more');
  if (!validLat(la) || !validLng(ln)) return bad(res, 'Pick a location on the map');
  if (isNaN(exp) || exp <= new Date()) return bad(res, 'Expiry must be in the future');
  if (!okPhoto(photo_url)) return bad(res, 'Invalid photo');
  const info = db.prepare(
    `INSERT INTO posts(user_id,kind,title,quantity,expiry_at,lat,lng,address,photo_url) VALUES(?,?,?,?,?,?,?,?,?)`
  ).run(u.id, kind, cleanText(title, 120), q, exp.toISOString(), la, ln, cleanText(address, 250), photo_url || null);
  const post = getPost(info.lastInsertRowid);
  if (kind === 'donation') notifyNear('ngo', la, ln, 10, 'new_food', { title: post.title, qty: q }, u.id);
  res.status(201).json(post);
});

app.post('/api/posts/:id/claim', auth(), (req, res) => {
  const u = req.user;
  const p = db.prepare('SELECT * FROM posts WHERE id=?').get(req.params.id);
  if (!p) return bad(res, 'Not found', 404);
  if (p.user_id === u.id) return bad(res, 'You cannot claim your own post');
  if (p.expiry_at <= new Date().toISOString()) return bad(res, 'This post has expired');
  if (p.kind === 'donation') {
    if (!(u.role === 'ngo' && u.verified)) return bad(res, 'Only verified NGOs can claim food', 403);
    if (u.lat == null || u.lng == null) return bad(res, 'Set your NGO location in Me first');
  } else {
    const ok = u.role === 'donor' || (['ngo', 'organisation'].includes(u.role) && u.verified);
    if (!ok) return bad(res, 'Not allowed', 403);
  }
  const r = db.prepare(`UPDATE posts SET status='claimed', claimed_by=? WHERE id=? AND status='open'`).run(u.id, p.id);
  if (!r.changes) return bad(res, 'Someone already claimed this', 409);
  notify(p.user_id, 'claimed', { title: p.title });
  notifyNear('volunteer', p.lat, p.lng, 15, 'delivery_needed', { title: p.title });
  res.json(getPost(p.id));
});

app.post('/api/posts/:id/volunteer', auth(), role('volunteer'), (req, res) => {
  const r = db.prepare(
    `UPDATE posts SET volunteer_id=? WHERE id=? AND status='claimed' AND volunteer_id IS NULL`
  ).run(req.user.id, req.params.id);
  if (!r.changes) return bad(res, 'This task is no longer available', 409);
  const p = db.prepare('SELECT * FROM posts WHERE id=?').get(req.params.id);
  [p.user_id, p.claimed_by].forEach((id) => notify(id, 'volunteer_in', { title: p.title }));
  res.json(getPost(p.id));
});

app.patch('/api/posts/:id/status', auth(), (req, res) => {
  const u = req.user, { status } = req.body || {};
  const p = db.prepare('SELECT * FROM posts WHERE id=?').get(req.params.id);
  if (!p) return bad(res, 'Not found', 404);
  const involved = [p.user_id, p.claimed_by, p.volunteer_id].includes(u.id) || u.role === 'admin';
  let ok = false;
  if (status === 'picked_up') ok = p.status === 'claimed' && involved;
  else if (status === 'delivered') ok = p.status === 'picked_up' && involved;
  else if (status === 'cancelled') ok = ['open', 'claimed'].includes(p.status) && (p.user_id === u.id || u.role === 'admin');
  if (!ok) return bad(res, 'That change is not allowed', 403);
  db.prepare('UPDATE posts SET status=? WHERE id=?').run(status, p.id);
  new Set([p.user_id, p.claimed_by, p.volunteer_id].filter((id) => id && id !== u.id))
    .forEach((id) => notify(id, status, { title: p.title }));
  res.json(getPost(p.id));
});

app.delete('/api/posts/:id', auth(), role('admin'), (req, res) => {
  db.prepare('DELETE FROM posts WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

/* ---------- events ---------- */
const EVENT_SELECT = `SELECT e.*, u.name AS owner_name, u.org_name AS owner_org FROM events e JOIN users u ON u.id=e.user_id`;

app.get('/api/events', (_req, res) => {
  const since = new Date(Date.now() - 12 * 3600e3).toISOString();
  res.json(db.prepare(`${EVENT_SELECT} WHERE e.status='approved' AND e.event_date >= ? ORDER BY e.event_date`).all(since));
});

app.get('/api/events/mine', auth(), (req, res) => {
  res.json(db.prepare(`${EVENT_SELECT} WHERE e.user_id=? ORDER BY e.created_at DESC`).all(req.user.id));
});

app.post('/api/events', auth(), role('ngo', 'organisation'), (req, res) => {
  if (!req.user.verified) return bad(res, 'Waiting for admin verification', 403);
  const { title, description, event_date, lat, lng, address, photo_url } = req.body || {};
  const d = new Date(event_date), la = numOrNaN(lat), ln = numOrNaN(lng);
  if (!title || String(title).trim().length < 3) return bad(res, 'Add a title');
  if (isNaN(d) || d <= new Date()) return bad(res, 'Pick a future date');
  if (!validLat(la) || !validLng(ln)) return bad(res, 'Pick a location on the map');
  if (!okPhoto(photo_url)) return bad(res, 'Invalid photo');
  const info = db.prepare(
    `INSERT INTO events(user_id,title,description,event_date,lat,lng,address,photo_url) VALUES(?,?,?,?,?,?,?,?)`
  ).run(req.user.id, cleanText(title, 120), cleanText(description, 800), d.toISOString(), la, ln, cleanText(address, 250), photo_url || null);
  res.status(201).json(db.prepare(`${EVENT_SELECT} WHERE e.id=?`).get(info.lastInsertRowid));
});

/* ---------- admin ---------- */
app.get('/api/admin/pending', auth(), role('admin'), (_req, res) => {
  res.json({
    users: db.prepare(
      `SELECT id,name,email,role,org_name,address,phone,bio,created_at FROM users
       WHERE role IN ('ngo','organisation') AND verified=0 AND rejected=0 ORDER BY created_at`
    ).all(),
    events: db.prepare(`${EVENT_SELECT} WHERE e.status='pending' ORDER BY e.created_at`).all(),
  });
});

app.post('/api/admin/users/:id/review', auth(), role('admin'), (req, res) => {
  const approve = !!(req.body || {}).approve;
  const r = db.prepare(
    `UPDATE users SET verified=?, rejected=? WHERE id=? AND role IN ('ngo','organisation')`
  ).run(approve ? 1 : 0, approve ? 0 : 1, req.params.id);
  if (!r.changes) return bad(res, 'Not found', 404);
  notify(Number(req.params.id), approve ? 'account_approved' : 'account_rejected');
  res.json({ ok: true });
});

app.post('/api/admin/events/:id/review', auth(), role('admin'), (req, res) => {
  const approve = !!(req.body || {}).approve;
  const ev = db.prepare('SELECT user_id,title FROM events WHERE id=?').get(req.params.id);
  if (!ev) return bad(res, 'Not found', 404);
  db.prepare('UPDATE events SET status=? WHERE id=?').run(approve ? 'approved' : 'rejected', req.params.id);
  notify(ev.user_id, approve ? 'event_approved' : 'event_rejected', { title: ev.title });
  res.json({ ok: true });
});

/* ---------- stats ---------- */
app.get('/api/stats', (_req, res) => {
  const one = (sql) => db.prepare(sql).get();
  res.json({
    meals_saved: one(`SELECT COALESCE(SUM(quantity),0) AS n FROM posts WHERE status='delivered' AND kind='donation'`).n,
    ngos: one(`SELECT COUNT(*) AS n FROM users WHERE role='ngo' AND verified=1`).n,
    volunteers: one(`SELECT COUNT(*) AS n FROM users WHERE role='volunteer'`).n,
    raised: one(`SELECT COALESCE(SUM(amount),0) AS n FROM contributions WHERE status='paid'`).n,
  });
});

/* ---------- money contributions ---------- */
app.post('/api/contributions/order', auth(), wrap(async (req, res) => {
  const { ngo_id, amount } = req.body || {};
  const amt = Math.floor(Number(amount));
  if (!(amt >= 10 && amt <= 100000)) return bad(res, 'Amount must be between ₹10 and ₹1,00,000');
  const ngo = db.prepare(`SELECT id,name,org_name FROM users WHERE id=? AND role='ngo' AND verified=1`).get(ngo_id);
  if (!ngo) return bad(res, 'Only verified NGOs can receive money', 404);

  let orderId, mock = false;
  if (RZP_ID && RZP_SECRET) {
    const r = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Basic ' + Buffer.from(`${RZP_ID}:${RZP_SECRET}`).toString('base64'),
      },
      body: JSON.stringify({ amount: amt * 100, currency: 'INR', receipt: `c_${Date.now()}` }),
    });
    const o = await r.json();
    if (!r.ok) return bad(res, o.error?.description || 'Payment provider error', 502);
    orderId = o.id;
  } else if (MOCK_PAY) {
    orderId = 'mock_' + crypto.randomBytes(8).toString('hex');
    mock = true;
  } else {
    return bad(res, 'Payments are not configured', 503);
  }
  db.prepare('INSERT INTO contributions(user_id,ngo_id,amount,order_id) VALUES(?,?,?,?)').run(req.user.id, ngo.id, amt, orderId);
  res.json({ order_id: orderId, amount: amt * 100, key_id: RZP_ID || null, mock });
}));

app.post('/api/contributions/verify', auth(), (req, res) => {
  const { order_id, payment_id, signature } = req.body || {};
  const row = db.prepare('SELECT * FROM contributions WHERE order_id=? AND user_id=?').get(order_id, req.user.id);
  if (!row) return bad(res, 'Order not found', 404);
  if (row.status === 'paid') return res.json({ ok: true });
  if (String(order_id).startsWith('mock_')) {
    if (!MOCK_PAY || (RZP_ID && RZP_SECRET)) return bad(res, 'Not allowed', 403);
  } else {
    const expected = crypto.createHmac('sha256', RZP_SECRET || '').update(`${order_id}|${payment_id}`).digest('hex');
    const a = Buffer.from(expected), b = Buffer.from(String(signature || ''));
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return bad(res, 'Payment could not be verified');
  }
  db.prepare(`UPDATE contributions SET status='paid', payment_id=? WHERE id=?`).run(payment_id || null, row.id);
  res.json({ ok: true });
});

app.get('/api/contributions/mine', auth(), (req, res) => {
  res.json(db.prepare(
    `SELECT c.id,c.amount,c.status,c.created_at,COALESCE(u.org_name,u.name) AS ngo_name
     FROM contributions c JOIN users u ON u.id=c.ngo_id
     WHERE c.user_id=? AND c.status='paid' ORDER BY c.created_at DESC`
  ).all(req.user.id));
});

/* ---------- notifications ---------- */
app.get('/api/notifications', auth(), (req, res) => {
  const items = db.prepare(
    'SELECT id,type,data,is_read,created_at FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 40'
  ).all(req.user.id).map((n) => ({ ...n, data: JSON.parse(n.data) }));
  const unread = db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id=? AND is_read=0').get(req.user.id).n;
  res.json({ items, unread });
});

app.post('/api/notifications/read', auth(), (req, res) => {
  db.prepare('UPDATE notifications SET is_read=1 WHERE user_id=?').run(req.user.id);
  res.json({ ok: true });
});

/* ---------- errors ---------- */
app.use('/api', (_req, res) => bad(res, 'Not found', 404));
app.use((err, _req, res, _next) => {
  if (err.name === 'MulterError' || /images/.test(err.message)) return bad(res, err.message);
  console.error(err);
  bad(res, 'Server error', 500);
});

app.listen(PORT, () => console.log(`API running on :${PORT}`));

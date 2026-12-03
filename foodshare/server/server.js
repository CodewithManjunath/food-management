import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';

const PORT = process.env.PORT || 4000;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const { RAZORPAY_KEY_ID: RZP_ID, RAZORPAY_KEY_SECRET: RZP_SECRET } = process.env;
const MOCK_PAY = process.env.ALLOW_MOCK_PAYMENTS === 'true';
const POST_SELECT = `
  *,
  owner:profiles!posts_user_id_fkey(name,role,verified),
  claimer:profiles!posts_claimed_by_fkey(name,address,profile_private!profile_private_user_id_fkey(lat,lng)),
  volunteer:profiles!posts_volunteer_id_fkey(name)
`;
const EVENT_SELECT = '*,owner:profiles!events_user_id_fkey(name,org_name)';

class ApiError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const app = express();
app.set('trust proxy', 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: (process.env.CLIENT_ORIGIN || 'http://localhost:5173').split(',') }));
app.use(express.json({ limit: '100kb' }));
app.use('/api', rateLimit({ windowMs: 15 * 60 * 1000, limit: 600 }));

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const fail = (message, status = 400) => { throw new ApiError(message, status); };
const bad = (res, message, status = 400) => res.status(status).json({ error: message });
const cleanText = (value, max) => value == null ? null : String(value).trim().slice(0, max);
const validLat = (value) => typeof value === 'number' && Number.isFinite(value) && value >= -90 && value <= 90;
const validLng = (value) => typeof value === 'number' && Number.isFinite(value) && value >= -180 && value <= 180;
const ensure = (result) => {
  if (result.error) throw new Error(result.error.message);
  return result.data;
};

function clients() {
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY || !SUPABASE_SECRET_KEY) {
    fail('Supabase is not configured on the API service.', 503);
  }
  return {
    admin: createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    }),
    auth: createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    }),
  };
}

async function loadSession(req, required = true) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token) {
    if (required) fail('Please log in', 401);
    return null;
  }
  const { admin, auth } = clients();
  const { data: { user }, error } = await auth.auth.getUser(token);
  if (error || !user?.email) {
    if (required) fail('Session expired or unauthorized, log in again', 401);
    return null;
  }
  const profile = ensure(await admin.from('profiles').select('*').eq('id', user.id).maybeSingle());
  if (!profile) fail('Profile not found', 401);
  const privateProfile = ensure(
    await admin.from('profile_private').select('*').eq('user_id', user.id).maybeSingle(),
  );
  return { id: user.id, email: user.email, profile, privateProfile: privateProfile || {}, admin };
}

const auth = (required = true) => wrap(async (req, _res, next) => {
  req.session = await loadSession(req, required);
  next();
});

function requireRole(session, ...roles) {
  if (!roles.includes(session.profile.role)) fail('Not allowed', 403);
}

function requireAdmin(session) {
  requireRole(session, 'admin');
}

async function notify(session, userId, type, data = {}) {
  if (!userId) return;
  ensure(await session.admin.from('notifications').insert({ user_id: userId, type, data }));
}

function kmBetween(a, b, c, d) {
  const rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(c - a);
  const dLng = rad(d - b);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a)) * Math.cos(rad(c)) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

async function notifyNear(session, role, lat, lng, radiusKm, type, data, skipId) {
  const people = ensure(
    await session.admin.from('profiles')
      .select('id,profile_private!profile_private_user_id_fkey(lat,lng)')
      .eq('role', role).eq('verified', true),
  ) || [];
  const nearby = people
    .filter((person) => person.id !== skipId)
    .filter((person) => {
      const location = Array.isArray(person.profile_private)
        ? person.profile_private[0]
        : person.profile_private;
      return location?.lat != null && location?.lng != null &&
        kmBetween(lat, lng, location.lat, location.lng) <= radiusKm;
    })
    .map((person) => ({ user_id: person.id, type, data }));
  if (nearby.length) ensure(await session.admin.from('notifications').insert(nearby));
}

function shapePost(post, session) {
  const involved = !!session && (
    session.profile.role === 'admin' ||
    [post.user_id, post.claimed_by, post.volunteer_id].includes(session.id)
  );
  const claimer = Array.isArray(post.claimer) ? post.claimer[0] : post.claimer;
  const destination = Array.isArray(claimer?.profile_private)
    ? claimer.profile_private[0]
    : claimer?.profile_private;
  const owner = Array.isArray(post.owner) ? post.owner[0] : post.owner;
  const volunteer = Array.isArray(post.volunteer) ? post.volunteer[0] : post.volunteer;
  const result = {
    ...post,
    owner_name: owner?.name,
    owner_role: owner?.role,
    owner_verified: owner?.verified,
    claimer_name: claimer?.name,
    volunteer_name: volunteer?.name,
    dest_lat: destination?.lat ?? null,
    dest_lng: destination?.lng ?? null,
    dest_address: claimer?.address ?? null,
  };
  delete result.owner;
  delete result.claimer;
  delete result.volunteer;
  if (!involved) {
    result.address = null;
    result.dest_address = null;
    result.approx = true;
    result.lat = Math.round(post.lat * 1000) / 1000;
    result.lng = Math.round(post.lng * 1000) / 1000;
    result.dest_lat = null;
    result.dest_lng = null;
  }
  return result;
}

async function getPost(session, id) {
  const post = ensure(await session.admin.from('posts').select(POST_SELECT).eq('id', id).maybeSingle());
  if (!post) fail('Not found', 404);
  return shapePost(post, session);
}

app.get('/api/me', auth(), wrap(async (req, res) => {
  const { profile, privateProfile, email } = req.session;
  res.json({ ...profile, ...privateProfile, email });
}));

app.put('/api/me', auth(), wrap(async (req, res) => {
  const { admin, id, email } = req.session;
  const body = req.body || {};
  const publicFields = ['name', 'bio', 'org_name', 'address', 'photo_url'];
  const privateFields = ['phone', 'lat', 'lng'];
  const profileUpdate = {};
  const privateUpdate = {};
  for (const field of publicFields) {
    if (body[field] !== undefined) profileUpdate[field] = cleanText(body[field], field === 'bio' ? 500 : 250);
  }
  for (const field of privateFields) {
    if (body[field] !== undefined) privateUpdate[field] = body[field];
  }
  if (profileUpdate.name === '') return bad(res, 'Name cannot be empty');
  if (privateUpdate.lat !== undefined || privateUpdate.lng !== undefined) {
    if (!validLat(privateUpdate.lat) || !validLng(privateUpdate.lng)) return bad(res, 'Invalid location');
  }
  if (profileUpdate.photo_url && !String(profileUpdate.photo_url).startsWith(
    `${SUPABASE_URL}/storage/v1/object/public/food-uploads/`,
  )) return bad(res, 'Invalid photo');
  if (Object.keys(profileUpdate).length) {
    ensure(await admin.from('profiles').update(profileUpdate).eq('id', id));
  }
  if (Object.keys(privateUpdate).length) {
    ensure(await admin.from('profile_private').update(privateUpdate).eq('user_id', id));
  }
  const profile = ensure(await admin.from('profiles').select('*').eq('id', id).single());
  const privateProfile = ensure(await admin.from('profile_private').select('*').eq('user_id', id).single());
  res.json({ ...profile, ...privateProfile, email });
}));

app.get('/api/users/:id/public', auth(false), wrap(async (req, res) => {
  const { admin } = clients();
  const profile = ensure(await admin.from('profiles')
    .select('id,name,role,verified,bio,org_name,address,photo_url,created_at')
    .eq('id', req.params.id).maybeSingle());
  if (!profile) return bad(res, 'Not found', 404);
  const delivered = ensure(await admin.from('posts').select('quantity').eq('status', 'delivered')
    .or(`user_id.eq.${profile.id},claimed_by.eq.${profile.id},volunteer_id.eq.${profile.id}`)) || [];
  const impact = delivered.reduce((total, post) => ({
    deliveries: total.deliveries + 1,
    meals: total.meals + post.quantity,
  }), { deliveries: 0, meals: 0 });
  res.json({ ...profile, impact });
}));

app.get('/api/ngos', auth(false), wrap(async (_req, res) => {
  const { admin } = clients();
  res.json(ensure(await admin.from('profiles').select('id,name,org_name,bio,address,photo_url')
    .eq('role', 'ngo').eq('verified', true).order('org_name')));
}));

app.get('/api/posts', auth(false), wrap(async (req, res) => {
  const { admin } = clients();
  const mine = req.query.mine != null;
  if (mine && !req.session) return bad(res, 'Please log in', 401);
  let query = admin.from('posts').select(POST_SELECT).order('created_at', { ascending: false }).limit(300);
  if (mine) {
    query = query.or(`user_id.eq.${req.session.id},claimed_by.eq.${req.session.id},volunteer_id.eq.${req.session.id}`);
  } else {
    query = query.or(`status.in.(claimed,picked_up),and(status.eq.open,expiry_at.gt.${new Date().toISOString()})`);
  }
  if (['donation', 'request'].includes(req.query.kind)) query = query.eq('kind', req.query.kind);
  const posts = ensure(await query);
  res.json((posts || []).map((post) => shapePost(post, req.session)));
}));

app.post('/api/posts', auth(), wrap(async (req, res) => {
  const session = req.session;
  const user = session.profile;
  const { kind, title, quantity, expiry_at, lat, lng, address, photo_url } = req.body || {};
  if (!['donation', 'request'].includes(kind)) return bad(res, 'Invalid post type');
  if (!['donor', 'ngo', 'organisation'].includes(user.role)) return bad(res, 'Your role cannot create posts', 403);
  if (['ngo', 'organisation'].includes(user.role) && !user.verified) {
    return bad(res, 'Your account is waiting for admin verification', 403);
  }
  if (kind === 'request' && user.role === 'donor') {
    return bad(res, 'Only NGOs and organisations can post requests', 403);
  }
  const q = Math.floor(Number(quantity));
  const expiry = new Date(expiry_at);
  if (!title || String(title).trim().length < 3) return bad(res, 'Add a short title');
  if (!(q >= 1 && q <= 100000)) return bad(res, 'Quantity must be 1 or more');
  if (!validLat(lat) || !validLng(lng)) return bad(res, 'Pick a location on the map');
  if (Number.isNaN(expiry.getTime()) || expiry <= new Date()) return bad(res, 'Expiry must be in the future');
  if (photo_url && !String(photo_url).startsWith(`${SUPABASE_URL}/storage/v1/object/public/food-uploads/`)) {
    return bad(res, 'Invalid photo');
  }
  const inserted = ensure(await session.admin.from('posts').insert({
    user_id: session.id,
    kind,
    title: cleanText(title, 120),
    quantity: q,
    expiry_at: expiry.toISOString(),
    lat,
    lng,
    address: cleanText(address, 250),
    photo_url: photo_url || null,
  }).select('id').single());
  const post = await getPost(session, inserted.id);
  if (kind === 'donation') {
    await notifyNear(session, 'ngo', lat, lng, 10, 'new_food', { title: post.title, qty: q }, session.id);
  }
  res.status(201).json(post);
}));

app.post('/api/posts/:id/claim', auth(), wrap(async (req, res) => {
  const session = req.session;
  const user = session.profile;
  const post = ensure(await session.admin.from('posts').select('*').eq('id', req.params.id).maybeSingle());
  if (!post) return bad(res, 'Not found', 404);
  if (post.user_id === session.id) return bad(res, 'You cannot claim your own post');
  if (new Date(post.expiry_at) <= new Date()) return bad(res, 'This post has expired');
  if (post.kind === 'donation') {
    if (user.role !== 'ngo' || !user.verified) return bad(res, 'Only verified NGOs can claim food', 403);
    if (session.privateProfile.lat == null || session.privateProfile.lng == null) {
      return bad(res, 'Set your NGO location in Me first');
    }
  } else if (!(user.role === 'donor' || (['ngo', 'organisation'].includes(user.role) && user.verified))) {
    return bad(res, 'Not allowed', 403);
  }
  const claimed = ensure(await session.admin.from('posts')
    .update({ status: 'claimed', claimed_by: session.id })
    .eq('id', post.id).eq('status', 'open').gt('expiry_at', new Date().toISOString())
    .select('id').maybeSingle());
  if (!claimed) return bad(res, 'Someone already claimed this', 409);
  await notify(session, post.user_id, 'claimed', { title: post.title });
  await notifyNear(session, 'volunteer', post.lat, post.lng, 15, 'delivery_needed', { title: post.title });
  res.json(await getPost(session, post.id));
}));

app.post('/api/posts/:id/volunteer', auth(), wrap(async (req, res) => {
  const session = req.session;
  requireRole(session, 'volunteer');
  const post = ensure(await session.admin.from('posts').update({ volunteer_id: session.id })
    .eq('id', req.params.id).eq('status', 'claimed').is('volunteer_id', null)
    .select('id,user_id,claimed_by,title').maybeSingle());
  if (!post) return bad(res, 'This task is no longer available', 409);
  await notify(session, post.user_id, 'volunteer_in', { title: post.title });
  await notify(session, post.claimed_by, 'volunteer_in', { title: post.title });
  res.json(await getPost(session, post.id));
}));

app.patch('/api/posts/:id/status', auth(), wrap(async (req, res) => {
  const session = req.session;
  const post = ensure(await session.admin.from('posts').select('*').eq('id', req.params.id).maybeSingle());
  if (!post) return bad(res, 'Not found', 404);
  const involved = [post.user_id, post.claimed_by, post.volunteer_id].includes(session.id) ||
    session.profile.role === 'admin';
  const status = req.body?.status;
  const allowed = status === 'picked_up'
    ? post.status === 'claimed' && involved
    : status === 'delivered'
      ? post.status === 'picked_up' && involved
      : status === 'cancelled'
        ? ['open', 'claimed'].includes(post.status) &&
          (post.user_id === session.id || session.profile.role === 'admin')
        : false;
  if (!allowed) return bad(res, 'That change is not allowed', 403);
  const updated = ensure(await session.admin.from('posts').update({ status })
    .eq('id', post.id).eq('status', post.status).select('id').maybeSingle());
  if (!updated) return bad(res, 'This post has already changed', 409);
  const notifyUsers = new Set([post.user_id, post.claimed_by, post.volunteer_id]
    .filter((id) => id && id !== session.id));
  for (const id of notifyUsers) await notify(session, id, status, { title: post.title });
  res.json(await getPost(session, post.id));
}));

app.delete('/api/posts/:id', auth(), wrap(async (req, res) => {
  requireAdmin(req.session);
  ensure(await req.session.admin.from('posts').delete().eq('id', req.params.id));
  res.json({ ok: true });
}));

app.get('/api/events', auth(false), wrap(async (_req, res) => {
  const { admin } = clients();
  const since = new Date(Date.now() - 12 * 3600_000).toISOString();
  res.json(ensure(await admin.from('events').select(EVENT_SELECT)
    .eq('status', 'approved').gte('event_date', since).order('event_date')));
}));

app.get('/api/events/mine', auth(), wrap(async (req, res) => {
  res.json(ensure(await req.session.admin.from('events').select(EVENT_SELECT)
    .eq('user_id', req.session.id).order('created_at', { ascending: false })));
}));

app.post('/api/events', auth(), wrap(async (req, res) => {
  const session = req.session;
  requireRole(session, 'ngo', 'organisation');
  if (!session.profile.verified) return bad(res, 'Waiting for admin verification', 403);
  const { title, description, event_date, lat, lng, address, photo_url } = req.body || {};
  const date = new Date(event_date);
  if (!title || String(title).trim().length < 3) return bad(res, 'Add a title');
  if (Number.isNaN(date.getTime()) || date <= new Date()) return bad(res, 'Pick a future date');
  if (!validLat(lat) || !validLng(lng)) return bad(res, 'Pick a location on the map');
  if (photo_url && !String(photo_url).startsWith(`${SUPABASE_URL}/storage/v1/object/public/food-uploads/`)) {
    return bad(res, 'Invalid photo');
  }
  const event = ensure(await session.admin.from('events').insert({
    user_id: session.id,
    title: cleanText(title, 120),
    description: cleanText(description, 800),
    event_date: date.toISOString(),
    lat,
    lng,
    address: cleanText(address, 250),
    photo_url: photo_url || null,
  }).select('id').single());
  res.status(201).json(ensure(await session.admin.from('events').select(EVENT_SELECT).eq('id', event.id).single()));
}));

app.get('/api/admin/pending', auth(), wrap(async (req, res) => {
  const session = req.session;
  requireAdmin(session);
  const users = ensure(await session.admin.from('profiles')
    .select('id,name,role,org_name,address,bio,created_at')
    .in('role', ['ngo', 'organisation']).eq('verified', false).eq('rejected', false).order('created_at'));
  const usersWithPrivate = await Promise.all((users || []).map(async (profile) => {
    const [{ data, error }, privateProfile] = await Promise.all([
      session.admin.auth.admin.getUserById(profile.id),
      session.admin.from('profile_private').select('phone').eq('user_id', profile.id).maybeSingle(),
    ]);
    if (error) throw new Error(error.message);
    return { ...profile, email: data.user?.email || '', phone: privateProfile.data?.phone || '' };
  }));
  const events = ensure(await session.admin.from('events').select(EVENT_SELECT)
    .eq('status', 'pending').order('created_at'));
  res.json({ users: usersWithPrivate, events: events || [] });
}));

app.post('/api/admin/users/:id/review', auth(), wrap(async (req, res) => {
  const session = req.session;
  requireAdmin(session);
  const approve = !!req.body?.approve;
  const profile = ensure(await session.admin.from('profiles')
    .update({ verified: approve, rejected: !approve })
    .eq('id', req.params.id).in('role', ['ngo', 'organisation']).select('id').maybeSingle());
  if (!profile) return bad(res, 'Not found', 404);
  await notify(session, profile.id, approve ? 'account_approved' : 'account_rejected');
  res.json({ ok: true });
}));

app.post('/api/admin/events/:id/review', auth(), wrap(async (req, res) => {
  const session = req.session;
  requireAdmin(session);
  const approve = !!req.body?.approve;
  const event = ensure(await session.admin.from('events')
    .update({ status: approve ? 'approved' : 'rejected' })
    .eq('id', req.params.id).select('id,user_id,title').maybeSingle());
  if (!event) return bad(res, 'Not found', 404);
  await notify(session, event.user_id, approve ? 'event_approved' : 'event_rejected', { title: event.title });
  res.json({ ok: true });
}));

app.get('/api/stats', auth(false), wrap(async (_req, res) => {
  const { admin } = clients();
  res.json(ensure(await admin.rpc('foodshare_stats')));
}));

app.post('/api/contributions/order', auth(), wrap(async (req, res) => {
  const session = req.session;
  const amount = Math.floor(Number(req.body?.amount));
  if (!(amount >= 10 && amount <= 100000)) return bad(res, 'Amount must be between ₹10 and ₹1,00,000');
  const ngo = ensure(await session.admin.from('profiles').select('id,name,org_name')
    .eq('id', req.body?.ngo_id).eq('role', 'ngo').eq('verified', true).maybeSingle());
  if (!ngo) return bad(res, 'Only verified NGOs can receive money', 404);
  let orderId;
  let mock = false;
  if (RZP_ID && RZP_SECRET) {
    const response = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${Buffer.from(`${RZP_ID}:${RZP_SECRET}`).toString('base64')}`,
      },
      body: JSON.stringify({ amount: amount * 100, currency: 'INR', receipt: `c_${Date.now()}` }),
    });
    const order = await response.json();
    if (!response.ok) return bad(res, order.error?.description || 'Payment provider error', 502);
    orderId = order.id;
  } else if (MOCK_PAY) {
    orderId = `mock_${crypto.randomBytes(8).toString('hex')}`;
    mock = true;
  } else {
    return bad(res, 'Payments are not configured', 503);
  }
  ensure(await session.admin.from('contributions').insert({
    user_id: session.id, ngo_id: ngo.id, amount, order_id: orderId,
  }));
  res.json({ order_id: orderId, amount: amount * 100, key_id: RZP_ID || null, mock });
}));

app.post('/api/contributions/verify', auth(), wrap(async (req, res) => {
  const session = req.session;
  const { order_id: orderId, payment_id: paymentId, signature } = req.body || {};
  const contribution = ensure(await session.admin.from('contributions').select('*')
    .eq('order_id', orderId).eq('user_id', session.id).maybeSingle());
  if (!contribution) return bad(res, 'Order not found', 404);
  if (contribution.status === 'paid') return res.json({ ok: true });
  if (String(orderId).startsWith('mock_')) {
    if (!MOCK_PAY || (RZP_ID && RZP_SECRET)) return bad(res, 'Not allowed', 403);
  } else {
    if (!RZP_SECRET) return bad(res, 'Payments are not configured', 503);
    const expected = crypto.createHmac('sha256', RZP_SECRET).update(`${orderId}|${paymentId}`).digest();
    const supplied = Buffer.from(String(signature || ''), 'hex');
    if (expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied)) {
      return bad(res, 'Payment could not be verified');
    }
  }
  ensure(await session.admin.from('contributions')
    .update({ status: 'paid', payment_id: paymentId || null }).eq('id', contribution.id));
  res.json({ ok: true });
}));

app.get('/api/contributions/mine', auth(), wrap(async (req, res) => {
  const gifts = ensure(await req.session.admin.from('contributions')
    .select('id,amount,status,created_at,ngo:profiles!contributions_ngo_id_fkey(org_name,name)')
    .eq('user_id', req.session.id).eq('status', 'paid').order('created_at', { ascending: false }));
  res.json((gifts || []).map((gift) => ({
    id: gift.id,
    amount: gift.amount,
    status: gift.status,
    created_at: gift.created_at,
    ngo_name: gift.ngo?.org_name || gift.ngo?.name,
  })));
}));

app.get('/api/notifications', auth(), wrap(async (req, res) => {
  const [itemsResult, unreadResult] = await Promise.all([
    req.session.admin.from('notifications').select('id,type,data,is_read,created_at')
      .eq('user_id', req.session.id).order('created_at', { ascending: false }).limit(40),
    req.session.admin.from('notifications').select('id', { count: 'exact', head: true })
      .eq('user_id', req.session.id).eq('is_read', false),
  ]);
  const items = ensure(itemsResult) || [];
  ensure(unreadResult);
  res.json({ items, unread: unreadResult.count || 0 });
}));

app.post('/api/notifications/read', auth(), wrap(async (req, res) => {
  ensure(await req.session.admin.from('notifications').update({ is_read: true }).eq('user_id', req.session.id));
  res.json({ ok: true });
}));

app.use('/api', (_req, res) => bad(res, 'Not found', 404));
app.use((err, _req, res, _next) => {
  if (err instanceof ApiError) return bad(res, err.message, err.status);
  console.error(err);
  return bad(res, 'Server error', 500);
});

if (process.env.NODE_ENV !== 'production') {
  app.listen(PORT, () => console.log(`Supabase API running on :${PORT}`));
}

export default app;

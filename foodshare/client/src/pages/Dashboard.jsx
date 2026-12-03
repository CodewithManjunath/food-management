import { useCallback, useEffect, useState } from 'react';
import { api, asset, uploadPhoto } from '../api';
import { useAuth } from '../auth.jsx';
import { toast } from '../App.jsx';
import LocationPicker from '../components/LocationPicker.jsx';
import PostCard from '../components/PostCard.jsx';

const ROLE = { donor: '🍲 Donor', ngo: '🏠 NGO', volunteer: '🚴 Volunteer', organisation: '🏢 Organisation', admin: '🛡️ Admin' };

export default function Dashboard() {
  const { user, logout, refresh } = useAuth();
  const isOrg = user.role === 'ngo' || user.role === 'organisation';
  const [f, setF] = useState({ name: user.name, phone: user.phone || '', bio: user.bio || '', org_name: user.org_name || '', address: user.address || '' });
  const [pos, setPos] = useState(user.lat != null ? [user.lat, user.lng] : null);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [mine, setMine] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [gifts, setGifts] = useState([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!file) return setPreview('');
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const load = useCallback(async () => {
    try {
      setMine(await api('/posts?mine=1'));
      setGifts(await api('/contributions/mine'));
      if (user.role === 'volunteer') setTasks((await api('/posts')).filter((p) => p.status === 'claimed' && !p.volunteer_id));
    } catch (e) { setErr(e.message); }
  }, [user.role]);
  useEffect(() => { load(); }, [load]);

  const save = async (e) => {
    e.preventDefault(); setErr(''); setMsg('');
    try {
      const body = { ...f };
      if (pos) { body.lat = pos[0]; body.lng = pos[1]; }
      if (file) body.photo_url = await uploadPhoto(file);
      await api('/me', { method: 'PUT', body });
      await refresh();
      setMsg('✅ Saved');
      toast('✅ Profile updated');
    } catch (x) { setErr(x.message); }
  };

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  return (
    <>
      <div className="panel center">
        {preview || user.photo_url ? (
          <img className="avatar" src={preview || asset(user.photo_url)} alt={user.org_name || user.name} />
        ) : (
          <div className="avatar ph">{ROLE[user.role].slice(0, 2)}</div>
        )}
        <h2>{user.org_name || user.name}</h2>
        <div className="chips center">
          <span className="chip">{ROLE[user.role]}</span>
          {user.role !== 'admin' && <span className={`chip ${user.verified ? 'ok' : 'warn'}`}>{user.verified ? '✔️ Verified' : user.rejected ? '⛔ Not approved' : '⏳ Pending'}</span>}
        </div>
      </div>

      {user.role === 'volunteer' && (
        <>
          <h3>🚴 Deliveries waiting</h3>
          <div className="grid-cards">
            {tasks.length === 0 && <div className="empty" style={{ gridColumn: '1 / -1' }}>No pickups waiting right now</div>}
            {tasks.map((p, idx) => <PostCard key={p.id} p={p} index={idx} onChange={load} onError={setErr} />)}
          </div>
        </>
      )}

      <h3>📋 My activity</h3>
      <div className="grid-cards">
        {mine.length === 0 && <div className="empty" style={{ gridColumn: '1 / -1' }}>Nothing yet</div>}
        {mine.map((p, idx) => <PostCard key={p.id} p={p} index={idx} onChange={load} onError={setErr} />)}
      </div>

      {gifts.length > 0 && (
        <>
          <h3>💚 My gifts</h3>
          <div className="panel">
            {gifts.map((g) => <div key={g.id} className="row between"><span>{g.ngo_name}</span><b>₹{g.amount}</b></div>)}
          </div>
        </>
      )}

      <h3>⚙️ Profile</h3>
      <form className="panel narrow" onSubmit={save}>
        <input placeholder="Name" value={f.name} onChange={set('name')} required />
        {isOrg && <input placeholder="Organisation name" value={f.org_name} onChange={set('org_name')} />}
        <input placeholder="Phone" value={f.phone} onChange={set('phone')} />
        <textarea placeholder="About you (shown publicly)" rows={3} value={f.bio} onChange={set('bio')} />
        <input placeholder="Address" value={f.address} onChange={set('address')} />
        <label className="field">📷 Photo / logo <input type="file" accept="image/*" onChange={(e) => setFile(e.target.files[0] || null)} /></label>
        {(isOrg || user.role === 'volunteer') && (
          <>
            <b>{user.role === 'ngo' ? '📍 Drop-off location (required to claim food)' : '📍 Your base location'}</b>
            <LocationPicker value={pos} onChange={setPos} />
          </>
        )}
        {msg && <div className="alert info">{msg}</div>}
        {err && <div className="alert">{err}</div>}
        <button className="btn big">Save</button>
      </form>
      <div className="narrow">
        <button className="btn ghost wide" onClick={logout}>🚪 Log out</button>
      </div>
    </>
  );
}

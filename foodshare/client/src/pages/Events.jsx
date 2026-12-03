import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, asset, uploadPhoto } from '../api';
import { useAuth } from '../auth.jsx';
import { toast } from '../App.jsx';
import LocationPicker from '../components/LocationPicker.jsx';

export default function Events() {
  const { user } = useAuth();
  const canHost = user && ['ngo', 'organisation'].includes(user.role) && user.verified;
  const [events, setEvents] = useState([]);
  const [mine, setMine] = useState([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ title: '', description: '', event_date: '', address: '' });
  const [pos, setPos] = useState(null);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (!file) return setPreview('');
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const load = useCallback(async () => {
    try {
      setEvents(await api('/events'));
      if (canHost) setMine(await api('/events/mine'));
    } finally {
      setLoading(false);
    }
  }, [canHost]);
  useEffect(() => { load().catch((e) => setErr(e.message)); }, [load]);

  const submit = async (e) => {
    e.preventDefault(); setErr(''); setMsg('');
    if (!pos) return setErr('Tap the map to set the location');
    try {
      const photo_url = file ? await uploadPhoto(file) : undefined;
      await api('/events', { method: 'POST', body: { ...f, event_date: new Date(f.event_date).toISOString(), lat: pos[0], lng: pos[1], photo_url } });
      setMsg('✅ Sent to admin for approval');
      toast('🎉 Event submitted for review');
      setOpen(false); setF({ title: '', description: '', event_date: '', address: '' }); setPos(null); setFile(null);
      load();
    } catch (x) { setErr(x.message); }
  };

  return (
    <>
      <div className="row between"><h2>🎉 Community Food Events</h2>
        {canHost && <button className="btn" onClick={() => setOpen(!open)}>{open ? '✖ Close' : '➕ Host Event'}</button>}
      </div>
      {msg && <div className="alert info">{msg}</div>}
      {err && <div className="alert">{err}</div>}

      {open && (
        <form className="panel narrow" onSubmit={submit}>
          <input placeholder="Event name" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required />
          <textarea placeholder="What will happen?" rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
          <label className="field">📅 Date & time
            <input type="datetime-local" value={f.event_date} onChange={(e) => setF({ ...f, event_date: e.target.value })} required />
          </label>
          <input placeholder="Address / landmark" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
          <label className="field">📷 Photo
            <input type="file" accept="image/*" onChange={(e) => setFile(e.target.files[0] || null)} />
            {preview && <img className="preview-img" src={preview} alt="Preview" />}
          </label>
          <LocationPicker value={pos} onChange={setPos} />
          <button className="btn big">Submit for approval</button>
        </form>
      )}

      {mine.some((m) => m.status !== 'approved') && (
        <div className="panel">
          <b>Your pending / rejected</b>
          {mine.filter((m) => m.status !== 'approved').map((m) => (
            <div key={m.id} className="row between"><span>{m.title}</span><span className="chip">{m.status === 'pending' ? '⏳ Pending' : '⛔ Rejected'}</span></div>
          ))}
        </div>
      )}

      <div className="grid-cards">
        {loading && <><div className="skeleton" /><div className="skeleton" /></>}
        {!loading && events.length === 0 && <div className="empty" style={{ gridColumn: '1 / -1' }}>🎈 No upcoming events yet</div>}
        {events.map((e, idx) => (
          <article className="card" key={e.id} style={{ animationDelay: `${Math.min(idx * 45, 270)}ms` }}>
            {e.photo_url ? <img className="thumb" src={asset(e.photo_url)} alt={e.title} /> : <div className="thumb ph" style={{ background: '#3b6998' }}>🎉</div>}
            <div className="body">
              <b className="title">{e.title}</b>
              <div className="chips">
                <span className="chip">📅 {new Date(e.event_date).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span>
                <Link className="chip link" to={`/u/${e.user_id}`}>✔️ {e.owner_org || e.owner_name}</Link>
              </div>
              {e.address && <div className="muted small">📍 {e.address}</div>}
              {e.description && <p className="small" style={{ margin: '4px 0' }}>{e.description}</p>}
              <div className="actions">
                <a className="btn sm ghost" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${e.lat},${e.lng}`}>🧭 Directions</a>
              </div>
            </div>
          </article>
        ))}
      </div>
    </>
  );
}

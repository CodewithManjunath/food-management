import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { toast } from '../App.jsx';

export default function Admin() {
  const [data, setData] = useState({ users: [], events: [] });
  const [stats, setStats] = useState(null);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    try {
      const [d, s] = await Promise.all([api('/admin/pending'), api('/stats')]);
      setData(d); setStats(s); setErr('');
    } catch (e) { setErr(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const review = async (type, id, approve) => {
    try {
      await api(`/admin/${type}/${id}/review`, { method: 'POST', body: { approve } });
      toast(approve ? '✅ Approved' : '⛔ Rejected');
      load();
    }
    catch (e) { setErr(e.message); }
  };

  const Buttons = ({ type, id }) => (
    <div className="actions">
      <button className="btn sm" onClick={() => review(type, id, true)}>✅ Approve</button>
      <button className="btn sm danger" onClick={() => review(type, id, false)}>✖ Reject</button>
    </div>
  );

  return (
    <>
      <h2>🛡️ Admin</h2>
      {stats && (
        <div className="stats">
          <div><b>{stats.meals_saved.toLocaleString()}</b>🍽️ meals</div>
          <div><b>{stats.ngos}</b>🏠 NGOs</div>
          <div><b>{stats.volunteers}</b>🚴 helpers</div>
          <div><b>₹{stats.raised.toLocaleString()}</b>💚 raised</div>
        </div>
      )}
      {err && <div className="alert">{err}</div>}

      <h3>🏠 Accounts to verify ({data.users.length})</h3>
      <div className="grid-cards">
        {data.users.length === 0 && <div className="empty" style={{ gridColumn: '1 / -1' }}>🎉 All clear</div>}
        {data.users.map((u) => (
          <div className="panel" key={u.id} style={{ margin: 0 }}>
            <div className="row between">
              <b>{u.org_name || u.name}</b>
              <span className="chip">{u.role}</span>
            </div>
            <div className="muted small">{u.email} · {u.phone || 'no phone'}</div>
            {u.address && <div className="muted small">📍 {u.address}</div>}
            {u.bio && <p className="small" style={{ margin: '4px 0' }}>{u.bio}</p>}
            <Buttons type="users" id={u.id} />
          </div>
        ))}
      </div>

      <h3>🎉 Events to approve ({data.events.length})</h3>
      <div className="grid-cards">
        {data.events.length === 0 && <div className="empty" style={{ gridColumn: '1 / -1' }}>🎉 All clear</div>}
        {data.events.map((e) => (
          <div className="panel" key={e.id} style={{ margin: 0 }}>
            <b>{e.title}</b>
            <div className="muted small">by {e.owner_org || e.owner_name} · {new Date(e.event_date).toLocaleString()}</div>
            {e.address && <div className="muted small">📍 {e.address}</div>}
            {e.description && <p className="small" style={{ margin: '4px 0' }}>{e.description}</p>}
            <Buttons type="events" id={e.id} />
          </div>
        ))}
      </div>
    </>
  );
}

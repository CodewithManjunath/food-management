import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, asset } from '../api';

const ROLE = { donor: '🍲 Donor', ngo: '🏠 NGO', volunteer: '🚴 Volunteer', organisation: '🏢 Organisation', admin: '🛡️ Admin' };

function tier(meals) {
  if (meals >= 500) return '🏆 Zero-Waste Champion';
  if (meals >= 100) return '🏅 Community Hero';
  if (meals > 0) return '🌱 Active Rescuer';
  return '✨ New Member';
}

export default function Profile() {
  const { id } = useParams();
  const [u, setU] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { api(`/users/${id}/public`).then(setU).catch((e) => setErr(e.message)); }, [id]);

  if (err) return <div className="alert narrow">{err}</div>;
  if (!u) return <div className="narrow"><div className="skeleton" style={{ height: 260 }} /></div>;

  return (
    <div className="panel narrow center">
      {u.photo_url ? <img className="avatar" src={asset(u.photo_url)} alt={u.org_name || u.name} /> : <div className="avatar ph">{ROLE[u.role].slice(0, 2)}</div>}
      <h2>{u.org_name || u.name}</h2>
      <div className="chips center">
        <span className="chip">{ROLE[u.role]}</span>
        <span className={`chip ${u.verified ? 'ok' : 'warn'}`}>{u.verified ? '✔️ Verified' : '⏳ Not verified'}</span>
        <span className="chip ok">{tier(u.impact.meals)}</span>
      </div>
      {u.address && <p className="muted">📍 {u.address}</p>}
      {u.bio && <p>{u.bio}</p>}
      <div className="stats" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
        <div><b>{u.impact.meals.toLocaleString()}</b>🍽️ meals moved</div>
        <div><b>{u.impact.deliveries}</b>✅ deliveries</div>
        <div><b>{new Date(u.created_at.replace(' ', 'T') + 'Z').getFullYear()}</b>📅 since</div>
      </div>
    </div>
  );
}

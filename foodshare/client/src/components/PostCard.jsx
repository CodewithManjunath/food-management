import { Link, useNavigate } from 'react-router-dom';
import { api, asset } from '../api';
import { useAuth } from '../auth.jsx';
import { useT } from '../i18n.jsx';
import { KIND } from '../icons';
import { toast } from '../App.jsx';

const STATUS_ICON = { open: '🟢', claimed: '🟡', picked_up: '🚚', delivered: '✅', cancelled: '⛔' };
const STAGES = ['open', 'claimed', 'picked_up', 'delivered'];

export function timeLeft(iso, t) {
  const ms = new Date(iso) - Date.now();
  if (ms <= 0) return { text: t('expired'), cls: 'red', urgent: false };
  const m = Math.floor(ms / 60000), h = Math.floor(m / 60);
  const text = h >= 24 ? `${Math.floor(h / 24)}d` : h > 0 ? `${h}h ${m % 60}m` : `${m}m`;
  return { text, cls: h < 2 ? 'red' : h < 6 ? 'amber' : 'green', urgent: h < 2 };
}

export default function PostCard({ p, selected, distKm, index = 0, onSelect, onChange, onError }) {
  const { user } = useAuth();
  const { t } = useT();
  const nav = useNavigate();
  const tl = timeLeft(p.expiry_at, t);
  const k = KIND[p.kind];
  const involved = user && (user.role === 'admin' || [p.user_id, p.claimed_by, p.volunteer_id].includes(user.id));

  const canClaim =
    p.status === 'open' && user && p.user_id !== user.id &&
    (p.kind === 'donation'
      ? user.role === 'ngo' && user.verified
      : user.role === 'donor' || (['ngo', 'organisation'].includes(user.role) && user.verified));
  const canVolunteer = user?.role === 'volunteer' && p.status === 'claimed' && !p.volunteer_id;
  const canPick = p.status === 'claimed' && involved;
  const canDeliver = p.status === 'picked_up' && involved;
  const canCancel = ['open', 'claimed'].includes(p.status) && user && p.user_id === user.id;

  const run = async (fn, msg) => {
    try { await fn(); if (msg) toast(msg); onChange?.(); } catch (e) { onError?.(e.message); }
  };
  const call = (path, method = 'POST', body, msg) => run(() => api(`/posts/${p.id}/${path}`, { method, body }), msg);
  const setStatus = (status, msg) => call('status', 'PATCH', { status }, msg);
  const stageIdx = STAGES.indexOf(p.status);

  return (
    <article
      id={`post-${p.id}`}
      className={`card ${selected ? 'selected' : ''} ${p.status === 'open' && tl.urgent ? 'urgent' : ''}`}
      style={{ animationDelay: `${Math.min(index * 45, 270)}ms` }}
      onClick={() => onSelect?.(p)}
    >
      {p.photo_url ? (
        <img className="thumb" src={asset(p.photo_url)} alt={p.title} loading="lazy" />
      ) : (
        <div className="thumb ph" style={{ background: k.color }}>{k.emoji}</div>
      )}
      <div className="body">
        <div className="row between">
          <b className="title">{k.emoji} {p.title}</b>
          <span className={`ring ${tl.cls}`}>⏳ {tl.text}</span>
        </div>

        <div className="chips">
          <span className="chip">🍽️ {p.quantity}</span>
          <span className="chip">{STATUS_ICON[p.status]} {t(`s_${p.status}`)}</span>
          {distKm != null && <span className="chip">🧭 {t('km_away', { km: distKm < 1 ? distKm.toFixed(1) : Math.round(distKm) })}</span>}
          <Link className="chip link" to={`/u/${p.user_id}`} onClick={(e) => e.stopPropagation()}>
            {p.owner_verified ? '✔️' : '👤'} {p.owner_name}
          </Link>
        </div>

        {p.status !== 'cancelled' && (
          <div className="stepper" aria-label={`Status: ${t(`s_${p.status}`)}`}>
            {STAGES.map((st, idx) => (
              <div
                key={st}
                className={`step-bar ${idx < stageIdx || p.status === 'delivered' ? 'done' : idx === stageIdx ? 'active' : ''}`}
                title={t(`s_${st}`)}
              />
            ))}
          </div>
        )}

        {p.approx ? (
          <div className="muted small">🔒 {t('approx')}</div>
        ) : (
          p.address && <div className="muted small">📍 {p.address}</div>
        )}
        {p.claimer_name && (
          <div className="muted small">
            🏠 {p.claimer_name}{p.volunteer_name ? ` · 🚴 ${p.volunteer_name}` : ''}
          </div>
        )}

        <div className="actions" onClick={(e) => e.stopPropagation()}>
          {canClaim && (
            <button
              className="btn sm"
              onClick={() => call('claim', 'POST', undefined, p.kind === 'donation' ? '🙋 Food claimed!' : '🤝 Marked as helping!')}
            >
              {p.kind === 'donation' ? `🙋 ${t('a_claim')}` : `🤝 ${t('a_help')}`}
            </button>
          )}
          {canVolunteer && (
            <button className="btn sm blue" onClick={() => call('volunteer', 'POST', undefined, '🚴 Delivery assigned to you!')}>
              🚴 {t('a_deliver')}
            </button>
          )}
          {canPick && (
            <button className="btn sm blue" onClick={() => setStatus('picked_up', '📦 Marked as picked up!')}>
              📦 {t('a_picked')}
            </button>
          )}
          {canDeliver && (
            <button className="btn sm" onClick={() => setStatus('delivered', '✅ Delivered! Thank you!')}>
              ✅ {t('a_delivered')}
            </button>
          )}
          {!p.approx && involved && (
            <a
              className="btn sm ghost"
              target="_blank"
              rel="noreferrer"
              href={`https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`}
            >
              🧭 {t('dir_pickup')}
            </a>
          )}
          {!p.approx && involved && p.dest_lat != null && (
            <a
              className="btn sm ghost"
              target="_blank"
              rel="noreferrer"
              href={`https://www.google.com/maps/dir/?api=1&destination=${p.dest_lat},${p.dest_lng}`}
            >
              🏠 {t('dir_dropoff')}
            </a>
          )}
          {canCancel && (
            <button className="btn sm ghost" onClick={() => setStatus('cancelled', '⛔ Post cancelled')}>
              ✖ {t('a_cancel')}
            </button>
          )}
          {!user && p.status === 'open' && (
            <button className="btn sm ghost" onClick={() => nav('/login')}>🔑 {t('a_login')}</button>
          )}
        </div>
      </div>
    </article>
  );
}

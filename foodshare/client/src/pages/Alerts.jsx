import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useT } from '../i18n.jsx';

const ICON = {
  new_food: '🍲', claimed: '🙋', delivery_needed: '🚴', volunteer_in: '🚴', picked_up: '📦', delivered: '✅',
  cancelled: '⛔', account_approved: '✔️', account_rejected: '⛔', event_approved: '🎉', event_rejected: '⛔',
};
const LINK = {
  new_food: '/', delivery_needed: '/', event_approved: '/events', event_rejected: '/events',
};

function ago(iso) {
  const m = Math.max(0, Math.floor((Date.now() - new Date(iso)) / 60000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

export default function Alerts({ onRead }) {
  const { t } = useT();
  const [items, setItems] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const d = await api('/notifications');
        setItems(d.items);
        if (d.unread) {
          await api('/notifications/read', { method: 'POST' });
          setItems(d.items.map((item) => ({ ...item, is_read: true })));
          onRead?.();
        }
      } catch (e) { setErr(e.message); }
    })();
  }, []); // eslint-disable-line

  return (
    <div className="narrow">
      <h2>🔔 {t('alerts')}</h2>
      {err && <div className="alert">{err}</div>}
      {!items && !err && <div className="list"><div className="skeleton" style={{ height: 64 }} /><div className="skeleton" style={{ height: 64 }} /></div>}
      {items && items.length === 0 && <div className="empty">🔕 {t('no_alerts')}</div>}
      <div className="list">
        {(items || []).map((n) => (
          <Link key={n.id} to={LINK[n.type] || '/me'} className={`notif ${n.is_read ? '' : 'unread'}`}>
            <span className="ic">{ICON[n.type] || '🔔'}</span>
            <span style={{ flex: 1 }}>{t(`n_${n.type}`, n.data)}</span>
            <small className="muted">{ago(n.created_at)}</small>
          </Link>
        ))}
      </div>
    </div>
  );
}

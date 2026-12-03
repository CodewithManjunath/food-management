import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, asset } from '../api';
import { useAuth } from '../auth.jsx';
import { useT } from '../i18n.jsx';
import { toast } from '../App.jsx';

const AMOUNTS = [100, 500, 1000, 2500];

function loadRazorpay() {
  return new Promise((resolve, reject) => {
    if (window.Razorpay) return resolve();
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = resolve;
    s.onerror = () => reject(new Error('Could not load the payment window'));
    document.body.appendChild(s);
  });
}

export default function Give() {
  const { user } = useAuth();
  const { t } = useT();
  const nav = useNavigate();
  const [ngos, setNgos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [ngo, setNgo] = useState(null);
  const [amount, setAmount] = useState(500);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/ngos')
      .then(setNgos)
      .catch((e) => setErr(e.message))
      .finally(() => setLoading(false));
  }, []);

  const pay = async () => {
    if (!user) return nav('/login');
    if (!ngo) return setErr('Choose an NGO first');
    setErr(''); setMsg(''); setBusy(true);
    try {
      const o = await api('/contributions/order', { method: 'POST', body: { ngo_id: ngo.id, amount: Number(amount) } });
      if (o.mock) {
        await api('/contributions/verify', { method: 'POST', body: { order_id: o.order_id } });
        setMsg('💚 Test payment recorded. Thank you!');
        toast('💚 Thank you for your gift!');
      } else {
        await loadRazorpay();
        new window.Razorpay({
          key: o.key_id, amount: o.amount, currency: 'INR', order_id: o.order_id,
          name: 'GoodFood', description: `Gift to ${ngo.org_name || ngo.name}`,
          prefill: { name: user.name, email: user.email },
          theme: { color: '#2f6f4e' },
          handler: async (r) => {
            try {
              await api('/contributions/verify', {
                method: 'POST',
                body: { order_id: r.razorpay_order_id, payment_id: r.razorpay_payment_id, signature: r.razorpay_signature },
              });
              setMsg('💚 Payment received. Thank you!');
            } catch (e) { setErr(e.message); }
          },
        }).open();
      }
    } catch (x) { setErr(x.message); }
    finally { setBusy(false); }
  };

  const estMeals = Math.max(1, Math.floor((Number(amount) || 0) / 20));

  return (
    <>
      <h2>💚 Support Verified NGOs</h2>
      <div className="grid-cards">
        {loading && <><div className="skeleton" /><div className="skeleton" /></>}
        {!loading && ngos.length === 0 && <div className="empty" style={{ gridColumn: '1 / -1' }}>No verified NGOs yet</div>}
        {ngos.map((n, idx) => (
          <article
            key={n.id}
            className={`card ${ngo?.id === n.id ? 'selected' : ''}`}
            style={{ animationDelay: `${Math.min(idx * 45, 270)}ms` }}
            onClick={() => setNgo(n)}
          >
            {n.photo_url ? <img className="thumb" src={asset(n.photo_url)} alt={n.org_name || n.name} /> : <div className="thumb ph" style={{ background: '#5b5678' }}>🏠</div>}
            <div className="body">
              <b className="title">✔️ {n.org_name || n.name}</b>
              {n.address && <div className="muted small">📍 {n.address}</div>}
              {n.bio && <p className="small" style={{ margin: '4px 0' }}>{n.bio}</p>}
              <div className="actions">
                <Link className="chip link" to={`/u/${n.id}`} onClick={(e) => e.stopPropagation()}>See impact →</Link>
              </div>
            </div>
          </article>
        ))}
      </div>

      <div className="paybar">
        <div className="row between" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
          <div className="chips">
            {AMOUNTS.map((a) => <button key={a} type="button" className={`chip big ${Number(amount) === a ? 'on' : ''}`} onClick={() => setAmount(a)}>₹{a}</button>)}
            <input className="amt" type="number" min="10" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <span className="chip ok">🍲 {t('meals_impact', { n: estMeals })}</span>
        </div>
        {msg && <div className="alert info">{msg}</div>}
        {err && <div className="alert">{err}</div>}
        <button className="btn big" disabled={busy} onClick={pay}>{busy ? '…' : `💚 Give ₹${amount}${ngo ? ' to ' + (ngo.org_name || ngo.name) : ''}`}</button>
      </div>
    </>
  );
}

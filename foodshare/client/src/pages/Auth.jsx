import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth.jsx';

const ROLES = [
  ['donor', '🍲', 'Donor', 'Share food'],
  ['ngo', '🏠', 'NGO', 'Receive food'],
  ['volunteer', '🚴', 'Volunteer', 'Deliver food'],
  ['organisation', '🏢', 'Organisation', 'Host events'],
];

export default function AuthPage() {
  const { user, login } = useAuth();
  const nav = useNavigate();
  const [mode, setMode] = useState('login');
  const [f, setF] = useState({ name: '', email: '', password: '', phone: '', role: 'donor' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  if (user) return <Navigate to="/" replace />;

  const submit = async (e) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const body = mode === 'login'
        ? { email: f.email.trim(), password: f.password }
        : { ...f, name: f.name.trim(), email: f.email.trim(), phone: f.phone.trim() };
      const r = await api(`/auth/${mode}`, { method: 'POST', body });
      login(r.token, r.user);
      nav(r.user.role === 'admin' ? '/admin' : '/');
    } catch (x) { setErr(x.message); }
    finally { setBusy(false); }
  };

  return (
    <form className="panel narrow" onSubmit={submit}>
      <h2>{mode === 'login' ? '🔑 Welcome back' : '🌱 Join GoodFood'}</h2>
      <p className="muted small" style={{ marginTop: 0 }}>
        {mode === 'login'
          ? 'Sign in to claim surplus food, accept deliveries, or manage your posts.'
          : 'Choose your role in the local food-rescue network.'}
      </p>

      {mode === 'register' && (
        <>
          <div className="roles">
            {ROLES.map(([k, icon, name, hint]) => (
              <button type="button" key={k} className={`role ${f.role === k ? 'on' : ''}`} onClick={() => setF({ ...f, role: k })}>
                <span>{icon}</span><b>{name}</b><small>{hint}</small>
              </button>
            ))}
          </div>
          {(f.role === 'ngo' || f.role === 'organisation') && (
            <div className="alert info">🛡️ NGOs and organisations are verified by an admin before they can post or claim food.</div>
          )}
          <input placeholder="Full / organisation name" value={f.name} onChange={set('name')} autoComplete="name" required />
          <input placeholder="Phone" value={f.phone} onChange={set('phone')} inputMode="tel" autoComplete="tel" />
        </>
      )}
      <input type="email" placeholder="Email" value={f.email} onChange={set('email')} autoComplete="email" required />
      <input type="password" placeholder="Password (8+ characters)" value={f.password} onChange={set('password')} minLength={mode === 'register' ? 8 : undefined} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required />

      {err && <div className="alert">{err}</div>}
      <button className="btn big" disabled={busy}>{busy ? '…' : mode === 'login' ? 'Login' : 'Create account'}</button>
      <button type="button" className="btn ghost" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setErr(''); }}>
        {mode === 'login' ? 'New here? Sign up' : 'I already have an account'}
      </button>
    </form>
  );
}

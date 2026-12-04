import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth.jsx';
import { requireSupabase } from '../supabase.js';

const ROLES = [
  ['donor', '🍲', 'Donor', 'Share food'],
  ['ngo', '🏠', 'NGO', 'Receive food'],
  ['volunteer', '🚴', 'Volunteer', 'Deliver food'],
  ['organisation', '🏢', 'Organisation', 'Host events'],
];

const getAuthRedirectUrl = () =>
  `${window.location.origin}${import.meta.env.DEV ? '/login' : ''}`;

export default function AuthPage() {
  const { user, login } = useAuth();
  const nav = useNavigate();
  const [mode, setMode] = useState('login');
  const [f, setF] = useState({ name: '', email: '', password: '', phone: '', role: 'donor' });
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  if (user) return <Navigate to="/" replace />;

  const handleGoogleLogin = async () => {
    setErr(''); setMsg(''); setBusy(true);
    try {
      const { error } = await requireSupabase().auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: getAuthRedirectUrl() },
      });
      if (error) throw error;
    } catch (x) { setErr(x.message); }
    finally { setBusy(false); }
  };

  const submit = async (e) => {
    e.preventDefault(); setErr(''); setMsg(''); setBusy(true);
    try {
      const client = requireSupabase();
      let session;
      if (mode === 'login') {
        const { data, error } = await client.auth.signInWithPassword({
          email: f.email.trim(),
          password: f.password,
        });
        if (error) throw error;
        session = data.session;
      } else {
        const { data, error } = await client.auth.signUp({
          email: f.email.trim(),
          password: f.password,
          options: {
            emailRedirectTo: getAuthRedirectUrl(),
            data: {
              name: f.name.trim(),
              role: f.role,
              phone: f.phone.trim(),
            },
          },
        });
        if (error) throw error;
        session = data.session;
        if (!session) {
          setMsg('Check your email to confirm your account, then log in.');
          return;
        }
      }

      if (!session) throw new Error('Authentication completed without an active session.');
      const profile = await api('/me');
      login(session.access_token, profile);
      nav(profile.role === 'admin' ? '/admin' : '/');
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
      {msg && <div className="alert info">{msg}</div>}
      <button className="btn big" disabled={busy}>{busy ? '…' : mode === 'login' ? 'Login' : 'Create account'}</button>
      
      <div style={{ margin: '1rem 0', textAlign: 'center', color: '#888' }}>OR</div>
      
      <button type="button" className="btn big ghost" onClick={handleGoogleLogin} disabled={busy} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px' }}>
        <span aria-hidden="true" style={{ color: '#4285f4', fontWeight: 800, fontSize: 20 }}>G</span>
        Continue with Google
      </button>

      <button type="button" className="btn ghost" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setErr(''); }}>
        {mode === 'login' ? 'New here? Sign up' : 'I already have an account'}
      </button>
    </form>
  );
}

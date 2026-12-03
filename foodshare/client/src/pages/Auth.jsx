import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth.jsx';
import { auth, googleProvider, signInWithPopup } from '../firebase';
import { signInWithEmailAndPassword, createUserWithEmailAndPassword } from 'firebase/auth';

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

  const handleGoogleLogin = async () => {
    setErr(''); setBusy(true);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const token = await result.user.getIdToken();
      
      // Check if user exists in our DB, if not, register with default role
      try {
        const r = await api('/me', { headers: { Authorization: `Bearer ${token}` } });
        login(token, r);
        nav(r.role === 'admin' ? '/admin' : '/');
      } catch (e) {
        // User doesn't exist in DB, need to register
        const r = await api('/auth/register', {
          method: 'POST',
          body: {
            name: result.user.displayName || 'Google User',
            email: result.user.email,
            password: Math.random().toString(36), // Dummy password
            role: 'donor',
            phone: result.user.phoneNumber || ''
          }
        });
        login(r.token, r.user);
        nav('/');
      }
    } catch (x) { setErr(x.message); }
    finally { setBusy(false); }
  };

  const submit = async (e) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      let firebaseUser;
      if (mode === 'login') {
        const res = await signInWithEmailAndPassword(auth, f.email.trim(), f.password);
        firebaseUser = res.user;
      } else {
        const res = await createUserWithEmailAndPassword(auth, f.email.trim(), f.password);
        firebaseUser = res.user;
      }

      const token = await firebaseUser.getIdToken();
      
      const body = mode === 'login'
        ? { email: f.email.trim(), password: f.password }
        : { ...f, name: f.name.trim(), email: f.email.trim(), phone: f.phone.trim() };
      
      const r = await api(`/auth/${mode}`, { method: 'POST', body });
      login(token, r.user);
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
      
      <div style={{ margin: '1rem 0', textAlign: 'center', color: '#888' }}>OR</div>
      
      <button type="button" className="btn big ghost" onClick={handleGoogleLogin} disabled={busy} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px' }}>
        <img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" alt="Google" width="20" />
        Continue with Google
      </button>

      <button type="button" className="btn ghost" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setErr(''); }}>
        {mode === 'login' ? 'New here? Sign up' : 'I already have an account'}
      </button>
    </form>
  );
}

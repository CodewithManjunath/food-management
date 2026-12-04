import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { api } from './api';
import { useAuth } from './auth.jsx';
import { useT } from './i18n.jsx';

const Home = lazy(() => import('./pages/Home.jsx'));
const AuthPage = lazy(() => import('./pages/Auth.jsx'));
const NewPost = lazy(() => import('./pages/NewPost.jsx'));
const Events = lazy(() => import('./pages/Events.jsx'));
const Give = lazy(() => import('./pages/Give.jsx'));
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const Admin = lazy(() => import('./pages/Admin.jsx'));
const Profile = lazy(() => import('./pages/Profile.jsx'));
const Alerts = lazy(() => import('./pages/Alerts.jsx'));

export function toast(text) {
  window.dispatchEvent(new CustomEvent('app:toast', { detail: text }));
}

function Guard({ roles, children }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />;
  return children;
}

export default function App() {
  const { user } = useAuth();
  const { t, lang, setLang } = useT();
  const { pathname } = useLocation();
  const [unread, setUnread] = useState(0);
  const [toastMsg, setToastMsg] = useState('');
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') || 'light');

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('theme', theme);
  }, [theme]);

  useEffect(() => {
    let timer;
    const onToast = (e) => {
      setToastMsg(e.detail);
      clearTimeout(timer);
      timer = setTimeout(() => setToastMsg(''), 2800);
    };
    window.addEventListener('app:toast', onToast);
    return () => { window.removeEventListener('app:toast', onToast); clearTimeout(timer); };
  }, []);

  useEffect(() => {
    if (!user) return setUnread(0);
    const load = () => api('/notifications').then((d) => setUnread(d.unread)).catch(() => {});
    load();
    const i = setInterval(load, 30000);
    return () => clearInterval(i);
  }, [user?.id]); // eslint-disable-line

  const toggleTheme = () => {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    toast(next === 'dark' ? '🌙 Dark glass theme' : '☀️ Aurora light glass');
  };

  const canPost = user && ['donor', 'ngo', 'organisation'].includes(user.role);
  const tab = (to, icon, label) => (
    <NavLink to={to} end={to === '/'} className={({ isActive }) => (isActive ? 'active' : '')}>
      <span>{icon}</span>{label}
    </NavLink>
  );

  return (
    <>
      <div className="bg-aurora" aria-hidden="true">
        <span /><span /><span />
      </div>

      <header className="top">
        <div className="top-inner">
          <Link to="/" className="brand">
            <span className="brand-mark" aria-hidden="true">
              <svg width="23" height="23" viewBox="0 0 32 32" fill="none">
                <path d="M7 18h18c-.8 4.7-4.1 7-9 7s-8.2-2.3-9-7Z" fill="currentColor" />
                <path d="M16 17c0-6 3.4-9.7 9-10-.2 5.5-3.1 8.9-9 10Z" fill="currentColor" />
                <path d="M16 17c-4.7-1.1-7.2-3.9-7.4-8.4 4.7.4 7.2 3.2 7.4 8.4Z" fill="currentColor" opacity=".72" />
                <path d="M16 15v4" stroke="var(--g)" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </span>
            <span>GoodFood</span>
            <span className="live-pill"><i className="pulse-dot" />LIVE</span>
          </Link>

          <nav className="top-nav" aria-label="Main navigation">
            {tab('/', '🗺️', t('nav_map'))}
            {canPost && tab('/post', '➕', t('nav_post'))}
            {tab('/events', '🎉', t('nav_events'))}
            {tab('/give', '💚', t('nav_give'))}
            {user?.role === 'admin' && tab('/admin', '🛡️', t('nav_admin'))}
            {user ? tab('/me', '👤', t('nav_me')) : tab('/login', '🔑', t('nav_login'))}
          </nav>

          <div className="row">
            <button
              type="button"
              className="icon-btn"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              title="Toggle theme"
            >
              {theme === 'light' ? '🌙' : '☀️'}
            </button>
            {user && (
              <NavLink to="/alerts" className={({ isActive }) => `bell ${isActive ? 'active' : ''}`} aria-label={t('alerts')}>
                🔔{unread > 0 && <b className="badge-pop">{unread > 9 ? '9+' : unread}</b>}
              </NavLink>
            )}
            <select className="lang" value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Language">
              <option value="en">EN</option>
              <option value="hi">हिं</option>
              <option value="kn">ಕನ್</option>
            </select>
          </div>
        </div>
      </header>

      <main className="page" key={pathname}>
        <Suspense fallback={<p role="status">Loading page...</p>}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/login" element={<AuthPage />} />
            <Route path="/events" element={<Events />} />
            <Route path="/give" element={<Give />} />
            <Route path="/u/:id" element={<Profile />} />
            <Route path="/post" element={<Guard roles={['donor', 'ngo', 'organisation']}><NewPost /></Guard>} />
            <Route path="/me" element={<Guard><Dashboard /></Guard>} />
            <Route path="/alerts" element={<Guard><Alerts onRead={() => setUnread(0)} /></Guard>} />
            <Route path="/admin" element={<Guard roles={['admin']}><Admin /></Guard>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </main>

      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}

      <nav className="nav" aria-label="Mobile navigation">
        {tab('/', '🗺️', t('nav_map'))}
        {canPost && tab('/post', '➕', t('nav_post'))}
        {tab('/events', '🎉', t('nav_events'))}
        {tab('/give', '💚', t('nav_give'))}
        {user?.role === 'admin' && tab('/admin', '🛡️', t('nav_admin'))}
        {user ? tab('/me', '👤', t('nav_me')) : tab('/login', '🔑', t('nav_login'))}
      </nav>
    </>
  );
}

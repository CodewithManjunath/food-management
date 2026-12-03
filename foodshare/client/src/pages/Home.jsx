import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, asset } from '../api';
import { useAuth } from '../auth.jsx';
import { useT } from '../i18n.jsx';
import { DEFAULT_CENTER, kmBetween } from '../icons';
import { toast } from '../App.jsx';
import MapView from '../components/MapView.jsx';
import PostCard from '../components/PostCard.jsx';

function AnimatedNumber({ value = 0, prefix = '' }) {
  const [disp, setDisp] = useState(value);
  useEffect(() => {
    const start = disp;
    const end = Number(value) || 0;
    if (start === end) return;
    let raf;
    const t0 = performance.now();
    const dur = 650;
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisp(Math.round(start + (end - start) * eased));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]); // eslint-disable-line
  return <>{prefix}{disp.toLocaleString()}</>;
}

export default function Home() {
  const { user } = useAuth();
  const { t } = useT();
  const [posts, setPosts] = useState([]);
  const [events, setEvents] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [spinning, setSpinning] = useState(false);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('urgent');
  const [sel, setSel] = useState(null);
  const [focus, setFocus] = useState(null);
  const [me, setMe] = useState(null);
  const [err, setErr] = useState('');

  const FILTERS = [['all', '🌐'], ['food', '🍲'], ['need', '🙏'], ['event', '🎉']];
  const canPost = user && ['donor', 'ngo', 'organisation'].includes(user.role);

  const load = useCallback(async (manual = false) => {
    if (manual) setSpinning(true);
    try {
      const [p, e, s] = await Promise.all([api('/posts'), api('/events'), api('/stats')]);
      setPosts(p); setEvents(e); setStats(s); setErr('');
      if (manual) toast('🔄 Feed updated');
    } catch (x) { setErr(x.message); }
    finally {
      setLoading(false);
      if (manual) setTimeout(() => setSpinning(false), 550);
    }
  }, []);

  useEffect(() => {
    load();
    const i = setInterval(() => load(false), 30000);
    return () => clearInterval(i);
  }, [load]);

  useEffect(() => {
    navigator.geolocation?.getCurrentPosition((p) => {
      const c = [p.coords.latitude, p.coords.longitude];
      setMe(c); setFocus(c);
    });
  }, []);

  const refPoint = me || (user?.lat != null ? [user.lat, user.lng] : null);

  const shownPosts = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = posts
      .filter((p) =>
        filter === 'all' || (filter === 'food' && p.kind === 'donation') || (filter === 'need' && p.kind === 'request')
      )
      .filter((p) => {
        if (!q) return true;
        return [p.title, p.address, p.owner_name, p.claimer_name].some((v) => v && v.toLowerCase().includes(q));
      })
      .map((p) => ({
        ...p,
        _dist: refPoint ? kmBetween(refPoint[0], refPoint[1], p.lat, p.lng) : null,
      }));

    if (sort === 'nearest' && refPoint) {
      list.sort((a, b) => (a._dist ?? 9999) - (b._dist ?? 9999));
    } else if (sort === 'urgent') {
      list.sort((a, b) => new Date(a.expiry_at) - new Date(b.expiry_at));
    }
    return list;
  }, [posts, filter, query, sort, refPoint]);

  const shownEvents = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (filter === 'all' || filter === 'event' ? events : []).filter((e) => {
      if (!q) return true;
      return [e.title, e.address, e.owner_org, e.owner_name].some((v) => v && v.toLowerCase().includes(q));
    });
  }, [events, filter, query]);

  const pick = (id) => {
    setSel(id);
    setTimeout(() => document.getElementById(`post-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
  };

  const recenter = () => {
    const target = refPoint || DEFAULT_CENTER;
    setFocus([target[0], target[1], Date.now()]);
    toast('🎯 Map centered');
  };

  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <span className="hero-badge"><i className="pulse-dot" />{t('hero_badge')}</span>
          <h1>{t('hero_title')}</h1>
          <p>{t('hero_sub')}</p>
        </div>
        <div className="hero-actions">
          {canPost ? (
            <Link to="/post" className="btn">➕ {t('cta_share')}</Link>
          ) : !user ? (
            <Link to="/login" className="btn">🌱 {t('cta_join')}</Link>
          ) : null}
          <Link to="/give" className="btn ghost">💚 {t('cta_give')}</Link>
        </div>
      </section>

      {stats && (
        <div className="stats">
          <div><b><AnimatedNumber value={stats.meals_saved} /></b>🍽️ {t('st_meals')}</div>
          <div><b><AnimatedNumber value={stats.ngos} /></b>🏠 {t('st_ngos')}</div>
          <div><b><AnimatedNumber value={stats.volunteers} /></b>🚴 {t('st_helpers')}</div>
          <div><b><AnimatedNumber value={stats.raised} prefix="₹" /></b>💚 {t('st_raised')}</div>
        </div>
      )}

      <div className="toolbar">
        <div className="search-row">
          <div className="search-wrap">
            <span>🔍</span>
            <input
              type="search"
              placeholder={t('search_ph')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {filter !== 'event' && (
            <select className="sort-sel" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort">
              <option value="urgent">⏳ {t('sort_urgent')}</option>
              {refPoint && <option value="nearest">🧭 {t('sort_nearest')}</option>}
              <option value="new">🕒 {t('sort_new')}</option>
            </select>
          )}
          <button
            type="button"
            className={`icon-btn ${spinning ? 'spin' : ''}`}
            onClick={() => load(true)}
            aria-label="Refresh feed"
            title="Refresh"
          >
            <span>🔄</span>
          </button>
        </div>

        <div className="chips scroll">
          {FILTERS.map(([k, icon]) => (
            <button key={k} className={`chip big ${filter === k ? 'on' : ''}`} onClick={() => setFilter(k)}>
              {icon} {t(`f_${k}`)}
            </button>
          ))}
        </div>
      </div>

      {err && <div className="alert">{err}</div>}

      <div className="workspace">
        <div className="map-col">
          <MapView
            posts={filter === 'event' ? [] : shownPosts}
            events={shownEvents}
            focus={focus}
            me={me}
            onSelect={pick}
            onRecenter={recenter}
          />
          <div className="legend">🟢 {t('lg_food')} &nbsp; 🟠 {t('lg_need')} &nbsp; 🔵 {t('lg_event')} &nbsp; 🟣 {t('lg_ngo')}</div>
        </div>

        <div className="feed-col">
          <div className="list">
            {loading && (
              <>
                <div className="skeleton" />
                <div className="skeleton" />
                <div className="skeleton" />
              </>
            )}

            {!loading && filter !== 'event' && shownPosts.length === 0 && (
              <div className="empty">🍃 {t('empty_posts')}</div>
            )}

            {!loading && filter !== 'event' && shownPosts.map((p, idx) => (
              <PostCard
                key={p.id}
                p={p}
                index={idx}
                distKm={p._dist}
                selected={sel === p.id}
                onSelect={() => { setSel(p.id); setFocus([p.lat, p.lng, Date.now()]); }}
                onChange={() => load(false)}
                onError={setErr}
              />
            ))}

            {!loading && filter === 'event' && shownEvents.length === 0 && (
              <div className="empty">🎈 No upcoming events matching</div>
            )}

            {!loading && filter === 'event' && shownEvents.map((e, idx) => (
              <article
                className="card"
                key={e.id}
                style={{ animationDelay: `${Math.min(idx * 45, 270)}ms` }}
                onClick={() => setFocus([e.lat, e.lng, Date.now()])}
              >
                {e.photo_url ? (
                  <img className="thumb" src={asset(e.photo_url)} alt={e.title} loading="lazy" />
                ) : (
                  <div className="thumb ph" style={{ background: '#3b6998' }}>🎉</div>
                )}
                <div className="body">
                  <b className="title">{e.title}</b>
                  <div className="chips">
                    <span className="chip">📅 {new Date(e.event_date).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span>
                    <Link className="chip link" to={`/u/${e.user_id}`} onClick={(ev) => ev.stopPropagation()}>
                      ✔️ {e.owner_org || e.owner_name}
                    </Link>
                  </div>
                  {e.address && <div className="muted small">📍 {e.address}</div>}
                  {e.description && <p className="small">{e.description}</p>}
                </div>
              </article>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

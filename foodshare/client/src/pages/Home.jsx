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

function CommunityPortrait({ skin, hair, shirt, background, hairstyle }) {
  return (
    <svg className="community-portrait" viewBox="0 0 120 100" aria-hidden="true">
      <rect width="120" height="100" rx="18" fill={background} />
      <circle cx="60" cy="47" r="37" fill="white" opacity=".35" />
      <path d="M23 100c2-20 15-31 37-31s35 11 37 31H23Z" fill={shirt} />
      <path d="M53 62h14v14H53z" fill={skin} />
      <circle cx="60" cy="43" r="20" fill={skin} />
      {hairstyle === 'curls' ? (
        <path d="M40 43c-4-15 5-25 16-25 3-7 16-6 19 2 9 4 9 15 5 23-3-7-8-10-14-12-5 5-13 8-26 8Z" fill={hair} />
      ) : hairstyle === 'waves' ? (
        <path d="M40 46c-5-17 3-28 17-28 10 0 20 7 22 17-8 0-13-3-17-8-4 8-12 13-22 19Z" fill={hair} />
      ) : (
        <path d="M40 42c0-14 8-23 20-23s20 9 20 23c-5-6-12-9-20-9s-15 3-20 9Z" fill={hair} />
      )}
      <circle cx="53" cy="45" r="1.3" fill="#26352e" />
      <circle cx="67" cy="45" r="1.3" fill="#26352e" />
      <path d="M55 53c3 2 7 2 10 0" fill="none" stroke="#9d5949" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

const COMMUNITY = [
  {
    title: 'community_donor_title',
    description: 'community_donor_copy',
    action: 'community_donor_action',
    to: '/login',
    skin: '#bd7958',
    hair: '#382a26',
    shirt: '#e8a34a',
    background: '#fff0d6',
    hairstyle: 'curls',
  },
  {
    title: 'community_ngo_title',
    description: 'community_ngo_copy',
    action: 'community_ngo_action',
    to: '/give',
    skin: '#e4ae87',
    hair: '#49362d',
    shirt: '#729985',
    background: '#e4f2e9',
    hairstyle: 'waves',
  },
  {
    title: 'community_volunteer_title',
    description: 'community_volunteer_copy',
    action: 'community_volunteer_action',
    to: '/',
    skin: '#8a513d',
    hair: '#292522',
    shirt: '#7b88ba',
    background: '#e9eaff',
    hairstyle: 'short',
  },
];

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

      <section className="community" aria-labelledby="community-title">
        <div className="community-heading">
          <div>
            <span className="community-eyebrow">{t('community_eyebrow')}</span>
            <h2 id="community-title">{t('community_title')}</h2>
            <p>{t('community_subtitle')}</p>
          </div>
          <span className="community-mark" aria-hidden="true">
            <svg viewBox="0 0 32 32" fill="none">
              <path d="M16 26s-10-6.1-10-13a5.5 5.5 0 0 1 10-3.2A5.5 5.5 0 0 1 26 13c0 6.9-10 13-10 13Z" fill="currentColor" />
            </svg>
          </span>
        </div>
        <div className="community-grid">
          {COMMUNITY.map((person) => (
            <article className="community-card" key={person.title}>
              <div className="community-art">
                <CommunityPortrait {...person} />
                <span className="community-role">{t(person.title)}</span>
              </div>
              <div className="community-copy">
                <h3>{t(person.title)}</h3>
                <p>{t(person.description)}</p>
                <Link to={person.to} className="community-link">
                  {t(person.action)} <span aria-hidden="true">→</span>
                </Link>
              </div>
            </article>
          ))}
        </div>
      </section>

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

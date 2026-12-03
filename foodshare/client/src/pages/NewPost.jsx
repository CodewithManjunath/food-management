import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, uploadPhoto } from '../api';
import { useAuth } from '../auth.jsx';
import { useT } from '../i18n.jsx';
import { toast } from '../App.jsx';
import LocationPicker from '../components/LocationPicker.jsx';

const HOURS = [[2, '2h'], [6, '6h'], [12, '12h'], [24, '1 day'], [72, '3 days']];
const PRESETS = ['Veg Meals & Rice', 'Fresh Bakery & Bread', 'Fruits & Vegetables', 'Packaged Dry Rations'];

export default function NewPost() {
  const { user } = useAuth();
  const { t } = useT();
  const nav = useNavigate();
  const canRequest = user.role === 'ngo' || user.role === 'organisation';
  const pending = canRequest && !user.verified;

  const [kind, setKind] = useState('donation');
  const [title, setTitle] = useState('');
  const [quantity, setQuantity] = useState(10);
  const [hours, setHours] = useState(6);
  const [address, setAddress] = useState('');
  const [pos, setPos] = useState(null);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [pledge, setPledge] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!file) return setPreview('');
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const submit = async (e) => {
    e.preventDefault(); setErr('');
    if (!pos) return setErr('Tap the map to set the location');
    if (kind === 'donation' && !pledge) return setErr('Please confirm the food freshness & hygiene check');
    setBusy(true);
    try {
      const photo_url = file ? await uploadPhoto(file) : undefined;
      await api('/posts', {
        method: 'POST',
        body: {
          kind, title, quantity: Number(quantity), address, photo_url,
          expiry_at: new Date(Date.now() + hours * 3600e3).toISOString(),
          lat: pos[0], lng: pos[1],
        },
      });
      toast(kind === 'donation' ? '🍲 Surplus food posted!' : '🙏 Food request posted!');
      nav('/');
    } catch (x) { setErr(x.message); }
    finally { setBusy(false); }
  };

  if (pending) return <div className="panel narrow"><h2>⏳ Waiting for admin</h2><p className="muted">You can post once your account is verified.</p></div>;

  return (
    <form className="panel narrow" onSubmit={submit}>
      <h2>➕ New post</h2>
      <div className="toggle">
        <button type="button" className={kind === 'donation' ? 'on' : ''} onClick={() => setKind('donation')}>🍲 I have food</button>
        {canRequest && <button type="button" className={kind === 'request' ? 'on orange' : ''} onClick={() => setKind('request')}>🙏 We need food</button>}
      </div>

      {kind === 'donation' && (
        <div className="chips">
          {PRESETS.map((label) => (
            <button type="button" key={label} className={`chip big ${title === label ? 'on' : ''}`} onClick={() => setTitle(label)}>
              {label}
            </button>
          ))}
        </div>
      )}

      <input placeholder={kind === 'donation' ? 'What food? (e.g. Veg biryani)' : 'What do you need?'} value={title} onChange={(e) => setTitle(e.target.value)} required />
      <label className="field">🍽️ Servings
        <input type="number" min="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
      </label>

      <div className="field">{kind === 'donation' ? '⏳ Good for' : '⏳ Needed within'}
        <div className="chips">
          {HOURS.map(([h, l]) => <button type="button" key={h} className={`chip big ${hours === h ? 'on' : ''}`} onClick={() => setHours(h)}>{l}</button>)}
        </div>
      </div>

      <label className="field">📷 Photo
        <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={(e) => setFile(e.target.files[0] || null)} />
        {preview && <img className="preview-img" src={preview} alt="Preview" />}
      </label>

      <input placeholder="Address / landmark" value={address} onChange={(e) => setAddress(e.target.value)} />
      <LocationPicker value={pos} onChange={setPos} />

      {kind === 'donation' && (
        <label className="check-row">
          <input type="checkbox" checked={pledge} onChange={(e) => setPledge(e.target.checked)} />
          <span>🛡️ {t('safety_pledge')}</span>
        </label>
      )}

      {err && <div className="alert">{err}</div>}
      <button className="btn big" disabled={busy}>{busy ? 'Posting…' : '🚀 Post now'}</button>
    </form>
  );
}

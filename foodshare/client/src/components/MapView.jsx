import { Fragment, useEffect } from 'react';
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap } from 'react-leaflet';
import { Link } from 'react-router-dom';
import { DEFAULT_CENTER, pin } from '../icons';

function Fly({ focus }) {
  const map = useMap();
  useEffect(() => {
    if (focus) map.flyTo(focus, Math.max(map.getZoom(), 14), { duration: 0.8 });
  }, [focus?.[0], focus?.[1], focus?.[2]]); // eslint-disable-line
  return null;
}

export default function MapView({ posts = [], events = [], focus, onSelect, onRecenter, me }) {
  return (
    <div className="mapbox">
      <MapContainer center={focus || DEFAULT_CENTER} zoom={12} style={{ height: '100%', width: '100%' }}>
        <TileLayer
          attribution="&copy; OpenStreetMap contributors"
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <Fly focus={focus} />
        {me && <Marker position={me} icon={pin('me')} />}

        {posts.map((p) => (
          <Fragment key={p.id}>
            <Marker
              position={[p.lat, p.lng]}
              icon={pin(p.kind, p.status === 'open')}
              eventHandlers={{ click: () => onSelect?.(p.id) }}
            >
              <Popup>
                <b>{p.title}</b><br />
                {p.quantity} servings · {p.approx ? 'Approximate area' : (p.address || 'Pinned location')}
              </Popup>
            </Marker>
            {p.dest_lat != null && (
              <>
                <Polyline
                  positions={[[p.lat, p.lng], [p.dest_lat, p.dest_lng]]}
                  pathOptions={{ color: '#2f6f4e', weight: 4, dashArray: '6 10' }}
                />
                <Marker position={[p.dest_lat, p.dest_lng]} icon={pin('home')}>
                  <Popup>{p.claimer_name} · drop-off</Popup>
                </Marker>
              </>
            )}
          </Fragment>
        ))}

        {events.map((e) => (
          <Marker key={`e${e.id}`} position={[e.lat, e.lng]} icon={pin('event')}>
            <Popup>
              <b>{e.title}</b><br />
              {new Date(e.event_date).toLocaleString()}<br />
              <Link to={`/u/${e.user_id}`}>{e.owner_org || e.owner_name}</Link>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
      {onRecenter && (
        <button type="button" className="map-recenter" onClick={onRecenter}>
          🎯 Recenter
        </button>
      )}
    </div>
  );
}

import { useState } from 'react';
import { MapContainer, Marker, TileLayer, useMapEvents } from 'react-leaflet';
import { DEFAULT_CENTER, pin } from '../icons';

function Clicker({ onPick }) {
  useMapEvents({ click: (e) => onPick([e.latlng.lat, e.latlng.lng]) });
  return null;
}

export default function LocationPicker({ value, onChange, height = 240 }) {
  const [center, setCenter] = useState(value || DEFAULT_CENTER);

  const locate = () => {
    if (!navigator.geolocation) return alert('Location is not supported here, tap the map instead');
    navigator.geolocation.getCurrentPosition(
      (p) => { const c = [p.coords.latitude, p.coords.longitude]; setCenter(c); onChange(c); },
      () => alert('Allow location access or tap the map')
    );
  };

  return (
    <div className="field">
      <button type="button" className="btn ghost sm" onClick={locate} style={{ marginBottom: 8 }}>📍 Use my current location</button>
      <div className="mapbox" style={{ height, minHeight: height }}>
        <MapContainer key={center.join(',')} center={center} zoom={14} style={{ height: '100%', width: '100%' }}>
          <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
          <Clicker onPick={onChange} />
          {value && <Marker position={value} icon={pin('me')} />}
        </MapContainer>
      </div>
      <small className="muted">{value ? '✅ Location set (tap the map to move it)' : 'Tap anywhere on the map to drop a pin'}</small>
    </div>
  );
}

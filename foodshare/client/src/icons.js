import L from 'leaflet';

export const KIND = {
  donation: { color: '#2f6f4e', emoji: '🍲', label: 'Food' },
  request: { color: '#c27829', emoji: '🙏', label: 'Need' },
  event: { color: '#3b6998', emoji: '🎉', label: 'Event' },
  home: { color: '#5b5678', emoji: '🏠', label: 'NGO' },
  me: { color: '#334155', emoji: '📍', label: 'Here' },
};

export const pin = (type, pulse = false) =>
  L.divIcon({
    className: '',
    html: `<div class="pin ${pulse ? 'pulse' : ''}" style="background:${KIND[type].color}"><i>${KIND[type].emoji}</i></div>`,
    iconSize: [38, 38],
    iconAnchor: [19, 38],
    popupAnchor: [0, -36],
  });

export const DEFAULT_CENTER = [12.9716, 77.5946]; // Bengaluru

export function kmBetween(lat1, lng1, lat2, lng2) {
  if ([lat1, lng1, lat2, lng2].some((v) => v == null || Number.isNaN(v))) return null;
  const rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

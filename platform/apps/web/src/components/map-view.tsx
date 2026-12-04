"use client";

import { MapContainer, Marker, Popup, TileLayer, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

export type MapPost = {
  id: string;
  title: string;
  foodType: string;
  quantity: number | string;
  quantityUnit: string;
  latitude: number | string;
  longitude: number | string;
  consumeBy: string;
  photoUrls?: string[];
};

const foodIcon = L.divIcon({
  className: "",
  html: '<div style="background:#047857;border:3px solid white;border-radius:50%;box-shadow:0 2px 9px #0004;color:white;font-size:20px;height:40px;line-height:35px;text-align:center;width:40px">🍲</div>',
  iconSize: [40, 40],
  iconAnchor: [20, 20],
});

function FitMarkers({ posts }: { posts: MapPost[] }) {
  const map = useMap();
  if (posts.length > 0) {
    const points = posts.map((post) => [Number(post.latitude), Number(post.longitude)] as [number, number]);
    map.fitBounds(points, { padding: [32, 32], maxZoom: 13 });
  }
  return null;
}

export default function MapView({ posts }: { posts: MapPost[] }) {
  const tileUrl = process.env.NEXT_PUBLIC_MAP_TILE_URL ||
    "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
  return (
    <div className="map-frame">
      <MapContainer center={[12.9716, 77.5946]} zoom={11} scrollWheelZoom={false}>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url={tileUrl}
        />
        <FitMarkers posts={posts} />
        {posts.map((post) => (
          <Marker key={post.id} position={[Number(post.latitude), Number(post.longitude)]} icon={foodIcon}>
            <Popup>
              <strong>{post.title}</strong><br />
              {post.foodType} · {post.quantity} {post.quantityUnit}
              {post.photoUrls?.[0] && <><br /><img src={post.photoUrls[0]} alt="" width="180" /></>}
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
}

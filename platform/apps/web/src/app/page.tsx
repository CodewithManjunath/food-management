"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { translate, type Locale } from "@/lib/i18n";
import { useAuth } from "@/components/auth-provider";
import type { MapPost } from "@/components/map-view";

const MapView = dynamic(() => import("@/components/map-view"), {
  ssr: false,
  loading: () => <div className="map-frame loading">Loading map…</div>,
});

type Impact = { mealsSaved: number; kgDiverted: number; ngosServed: number; co2KgSaved: number; estimated: boolean };
type FoodPost = MapPost & { description?: string | null; diet: string; createdAt: string };

export default function HomePage() {
  const { profile } = useAuth();
  const [posts, setPosts] = useState<FoodPost[]>([]);
  const [impact, setImpact] = useState<Impact | null>(null);
  const [locale, setLocale] = useState<Locale>("en");
  const [error, setError] = useState("");

  useEffect(() => {
    try {
      const saved = localStorage.getItem("goodfood-locale");
      if (saved === "en" || saved === "hi" || saved === "kn") setLocale(saved);
    } catch { /* Storage may be disabled; English remains available. */ }
    void Promise.all([
      api<FoodPost[]>("/posts"),
      api<Impact>("/impact"),
    ]).then(([food, summary]) => {
      setPosts(food);
      setImpact(summary);
    }).catch((loadError) => setError(loadError instanceof Error ? loadError.message : "Could not load community data"));
  }, []);

  function changeLocale(next: Locale) {
    setLocale(next);
    try { localStorage.setItem("goodfood-locale", next); } catch { /* Locale remains active for this page. */ }
  }

  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow">Good food should reach people</div>
          <h1>{t("tagline")}</h1>
          <p>Find surplus meals around you, share what you can, and help local organisations get food where it is needed.</p>
          <div className="hero-actions">
            <Link className="button" href={profile ? "/dashboard" : "/login"}>🍲 {t("donate")}</Link>
            <Link className="button button-outline" href="/events">🎉 {t("events")}</Link>
          </div>
        </div>
        <div className="impact-row" aria-label="Community impact">
          <div className="impact-card"><b>{impact?.mealsSaved ?? "—"}</b><span>Estimated meals saved</span></div>
          <div className="impact-card"><b>{impact?.kgDiverted ?? "—"} kg</b><span>Food delivered</span></div>
          <div className="impact-card"><b>{impact?.ngosServed ?? "—"}</b><span>Organisations served</span></div>
        </div>
      </section>

      <div className="section-heading">
        <h2>🗺️ {t("nearby")}</h2>
        <label className="text-small muted">Language{" "}
          <select aria-label="Language" value={locale} onChange={(e) => changeLocale(e.target.value as Locale)}>
            <option value="en">English</option><option value="hi">हिन्दी</option><option value="kn">ಕನ್ನಡ</option>
          </select>
        </label>
      </div>
      {error && <p className="error-box" role="alert">{error}</p>}
      <section className="map-layout">
        <MapView posts={posts} />
        <aside className="panel list-panel">
          <div className="section-heading"><h2>🥗 Available donations</h2><span className="count-pill">{posts.length}</span></div>
          {posts.length === 0 && !error && <div className="empty">No food posts nearby yet. Check back soon or share surplus food.</div>}
          {posts.map((post) => (
            <article className="food-card" key={post.id}>
              {post.photoUrls?.[0] && <img src={post.photoUrls[0]} alt="" className="food-photo" />}
              <h3>{post.title}</h3>
              <p>{post.foodType} · {post.quantity} {post.quantityUnit}</p>
              <p>{post.diet === "UNKNOWN" ? "Diet not specified" : post.diet.toLowerCase().replace("_", " ")}</p>
              <span className="status">● Consume by {new Date(post.consumeBy).toLocaleString()}</span>
            </article>
          ))}
        </aside>
      </section>
      <p className="footer-note">Map markers are approximate to protect pickup privacy. Impact values are estimates and may be refined as verified delivery data grows.</p>
    </>
  );
}

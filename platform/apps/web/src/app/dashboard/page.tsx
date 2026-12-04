"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/components/auth-provider";
import { DonationForm } from "@/components/donation-form";
import { api } from "@/lib/api";

type MyPost = {
  id: string;
  kind: string;
  status: string;
  title: string;
  quantity: number | string;
  quantityUnit: string;
  consumeBy: string;
};

type ImpactReport = {
  id: string;
  period: string;
  periodStart: string;
  periodEnd: string;
  metrics: {
    mealsSaved?: number;
    kgDiverted?: number;
    co2KgSaved?: number;
    deliveries?: number;
    ngosServed?: number;
    estimated?: boolean;
  };
};

export default function DashboardPage() {
  const { profile, loading } = useAuth();
  const [posts, setPosts] = useState<MyPost[]>([]);
  const [reports, setReports] = useState<ImpactReport[]>([]);
  const [reportsOptIn, setReportsOptIn] = useState(false);
  const [savingPreference, setSavingPreference] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!profile) return;
    setReportsOptIn(profile.reportsOptIn);
    void api<MyPost[]>("/posts/mine")
      .then(setPosts)
      .catch((loadError) => setError(loadError instanceof Error ? loadError.message : "Could not load posts"));
    if (profile.role === "ADMIN" || profile.reportsOptIn) {
      void api<ImpactReport[]>("/reports").then(setReports).catch((loadError) => {
        setError(loadError instanceof Error ? loadError.message : "Could not load impact reports");
      });
    } else {
      setReports([]);
    }
  }, [profile]);

  async function updateReportsPreference(enabled: boolean) {
    setSavingPreference(true);
    setError("");
    try {
      await api("/me/preferences", { method: "PUT", body: JSON.stringify({ reportsOptIn: enabled }) });
      setReportsOptIn(enabled);
      if (enabled) setReports(await api<ImpactReport[]>("/reports"));
      else setReports([]);
    } catch (preferenceError) {
      setError(preferenceError instanceof Error ? preferenceError.message : "Could not update report preference");
    } finally {
      setSavingPreference(false);
    }
  }

  if (loading) return <p className="loading">Loading your GoodFood account…</p>;
  if (!profile) return <section className="panel"><h1>Log in to continue</h1><Link className="button" href="/login">Log in or create an account</Link></section>;

  return (
    <>
      <div className="page-title"><div className="eyebrow">{profile.role.replace("_", " ")}</div><h1>Welcome, {profile.name}</h1><p className="muted">Your food rescue activity and next steps.</p></div>
      {profile.organisation && (
        <p className="notice">Organisation verification: <b>{profile.organisation.verificationStatus.toLowerCase()}</b>. Features unlock according to verification status.</p>
      )}
      <div className="dashboard-grid">
        <section className="panel">
          <div className="section-heading"><h2>Your posts</h2><span className="count-pill">{posts.length}</span></div>
          {error && <p className="error-box" role="alert">{error}</p>}
          {posts.length === 0 && <div className="empty">Your posts and deliveries will appear here.</div>}
          {posts.map((post) => (
            <article className="food-card" key={post.id}>
              <h3>{post.kind === "DONATION" ? "🍲" : "🙌"} {post.title}</h3>
              <p>{post.quantity} {post.quantityUnit} · consume by {new Date(post.consumeBy).toLocaleString()}</p>
              <span className="status">{post.status.toLowerCase().replace("_", " ")}</span>
            </article>
          ))}
          {(profile.role === "DONOR" || profile.role === "ORGANISATION") &&
            (!profile.organisation || profile.organisation.verificationStatus === "VERIFIED") &&
            <div style={{ marginTop: "1.2rem" }}><DonationForm /></div>}
          {(profile.role === "NGO" || profile.role === "ORGANISATION") && profile.organisation?.verificationStatus === "VERIFIED" &&
            <div style={{ marginTop: "1.2rem" }}><DonationForm kind="REQUEST" /></div>}
        </section>
        <aside className="panel">
          <div className="eyebrow">Your role</div>
          <h2>{profile.role === "DONOR" ? "Share surplus safely" : profile.role === "VOLUNTEER" ? "Help move food" : profile.role === "ADMIN" ? "Operational oversight" : "Support your community"}</h2>
          <p className="muted">Your account is protected by verified sign-in. Sensitive pickup details are shared only with people involved in a delivery.</p>
          {profile.role === "VOLUNTEER" && <p className="notice">Volunteer dispatch becomes available after location and availability are set up.</p>}
          {profile.role === "ADMIN" && <Link className="button button-wide" href="/admin">Open exception queue</Link>}
          {profile.role !== "ADMIN" && (
            <label className="notice" style={{ display: "flex", gap: ".65rem", alignItems: "flex-start", marginTop: "1rem" }}>
              <input
                type="checkbox"
                checked={reportsOptIn}
                disabled={savingPreference}
                onChange={(event) => void updateReportsPreference(event.target.checked)}
              />
              Email me weekly and monthly community impact reports.
            </label>
          )}
          {(profile.role === "ADMIN" || reportsOptIn) && (
            <section aria-label="Impact reports" style={{ marginTop: "1.25rem" }}>
              <h3>Impact reports</h3>
              {reports.length === 0 && <p className="muted">Reports will appear after the next scheduled run.</p>}
              {reports.map((report) => (
                <article className="food-card" key={report.id}>
                  <h4>{report.period.toLowerCase()} · {new Date(report.periodStart).toLocaleDateString()}–{new Date(report.periodEnd).toLocaleDateString()}</h4>
                  <p>{report.metrics.mealsSaved ?? 0} estimated meals · {report.metrics.kgDiverted ?? 0} kg diverted</p>
                  <p>{report.metrics.deliveries ?? 0} deliveries · {report.metrics.ngosServed ?? 0} organisations served</p>
                </article>
              ))}
            </section>
          )}
        </aside>
      </div>
    </>
  );
}

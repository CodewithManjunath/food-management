"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { api, jsonBody } from "@/lib/api";

type ExceptionItem = {
  id: string;
  status: string;
  flaggedWhy: string;
  createdAt: string;
  decision: { module: string; entityType: string; entityId: string; confidence: number | null; reason: string };
};

export default function AdminPage() {
  const { profile, loading } = useAuth();
  const [items, setItems] = useState<ExceptionItem[]>([]);
  const [settings, setSettings] = useState<Array<{ key: string; value: number; description: string }>>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  useEffect(() => {
    if (profile?.role !== "ADMIN") return;
    void api<ExceptionItem[]>("/admin/exceptions").then(setItems)
      .catch((loadError) => setError(loadError instanceof Error ? loadError.message : "Could not load exception queue"));
    void api<typeof settings>("/admin/settings").then(setSettings)
      .catch((loadError) => setError(loadError instanceof Error ? loadError.message : "Could not load settings"));
  }, [profile]);
  async function resolve(item: ExceptionItem, outcome: "APPROVE" | "REJECT" | "DISMISS") {
    const reason = reasons[item.id]?.trim();
    if (!reason || reason.length < 8) {
      setError("Enter at least 8 characters explaining the review decision.");
      return;
    }
    try {
      await api(`/admin/exceptions/${item.id}/resolve`, {
        method: "POST",
        body: jsonBody({ outcome, reason }),
      });
      setItems((current) => current.filter(({ id }) => id !== item.id));
      setError("");
    } catch (resolveError) {
      setError(resolveError instanceof Error ? resolveError.message : "Could not resolve exception");
    }
  }
  async function saveSetting(key: string, value: number) {
    try {
      const saved = await api<{ key: string; value: number; description: string }>(`/admin/settings/${encodeURIComponent(key)}`, {
        method: "PUT",
        body: jsonBody({ value }),
      });
      setSettings((current) => current.map((setting) => setting.key === key ? saved : setting));
      setError("");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save setting");
    }
  }
  if (loading) return <p className="loading">Loading…</p>;
  if (profile?.role !== "ADMIN") return <section className="panel"><h1>Admin access required</h1><p className="muted">This oversight queue is restricted to authorised administrators.</p></section>;
  return (
    <>
      <div className="page-title"><div className="eyebrow">Human review</div><h1>Exception queue</h1><p className="muted">Only flagged decisions appear here. Review why the system escalated each item.</p></div>
      {error && <p className="error-box" role="alert">{error}</p>}
      {!items.length && !error && <div className="empty">No open exceptions. Routine platform operations run automatically.</div>}
      <section className="event-grid">
        {items.map((item) => (
          <article className="event-card" key={item.id}>
            <span className="status">⚠️ {item.decision.module} · {item.status.toLowerCase()}</span>
            <h2>{item.decision.entityType}: {item.decision.entityId}</h2>
            <p><b>Why flagged:</b> {item.flaggedWhy}</p>
            <p>{item.decision.reason}</p>
            <p className="muted">Confidence: {item.decision.confidence ?? "not scored"} · {new Date(item.createdAt).toLocaleString()}</p>
            <label className="form-stack">Review reason<textarea value={reasons[item.id] || ""} onChange={(e) => setReasons((current) => ({ ...current, [item.id]: e.target.value }))} minLength={8} maxLength={2000} placeholder="Explain what evidence informed your action" /></label>
            <div className="hero-actions">
              <button className="button button-small" onClick={() => void resolve(item, "APPROVE")}>Approve</button>
              <button className="button button-small button-outline" onClick={() => void resolve(item, "REJECT")}>Reject</button>
              <button className="button button-small button-outline" onClick={() => void resolve(item, "DISMISS")}>Dismiss</button>
            </div>
            <p className="footer-note">Every resolution is recorded in the audit log. Reversals are appended without changing the original automated decision.</p>
          </article>
        ))}
      </section>
      <section className="panel" style={{ marginTop: "1.2rem" }}>
        <div className="eyebrow">Live configuration</div>
        <h2>Automation thresholds</h2>
        <div className="setting-list">
          {settings.map((setting) => (
            <label key={setting.key} className="setting-row">
              <span><b>{setting.key}</b><small>{setting.description}</small></span>
              <input aria-label={setting.key} type="number" step="0.01" value={setting.value}
                onChange={(e) => setSettings((current) => current.map((item) => item.key === setting.key ? { ...item, value: Number(e.target.value) } : item))}
                onBlur={() => void saveSetting(setting.key, setting.value)} />
            </label>
          ))}
          {!settings.length && <p className="muted">Default settings load from environment until the database settings are seeded.</p>}
        </div>
      </section>
    </>
  );
}

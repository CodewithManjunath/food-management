"use client";

import { useState } from "react";
import { api, jsonBody } from "@/lib/api";
import { useAuth } from "@/components/auth-provider";

type Reply = { answer: string; category: string; caseId: string | null; aiAssisted: boolean };

export default function SupportPage() {
  const { profile } = useAuth();
  const [message, setMessage] = useState("");
  const [reply, setReply] = useState<Reply | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await api<Reply>("/support/chat", {
        method: "POST",
        body: jsonBody({ message }),
      });
      setReply(result);
      setMessage("");
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not send message");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel auth-panel">
      <div className="eyebrow">GoodFood help</div>
      <h1>How can we help?</h1>
      <p className="muted">Do not include passwords, OTPs, payment details, government identity numbers, or private pickup addresses.</p>
      {!profile && <p className="notice">Log in to route a support issue to your account.</p>}
      <form className="form-stack" onSubmit={submit}>
        <label>Your question<textarea value={message} onChange={(e) => setMessage(e.target.value)} minLength={2} maxLength={2000} required rows={5} /></label>
        {error && <p className="error-box" role="alert">{error}</p>}
        <button className="button" disabled={busy || !profile}>{busy ? "Sending…" : "Ask GoodFood"}</button>
      </form>
      {reply && (
        <article className="food-card" aria-live="polite">
          <span className="status">{reply.category.toLowerCase().replace("_", " ")}</span>
          <p>{reply.answer}</p>
          {reply.caseId && <p className="notice">Your issue was routed to support. Reference: {reply.caseId}</p>}
          {reply.aiAssisted && <p className="footer-note">AI-assisted general information; it does not replace legal, food-safety, or payment-provider advice.</p>}
        </article>
      )}
    </section>
  );
}

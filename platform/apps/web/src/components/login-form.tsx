"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "./auth-provider";

export function LoginForm() {
  const router = useRouter();
  const { signIn, signUp, signInWithGoogle } = useAuth();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [role, setRole] = useState<"DONOR" | "NGO" | "VOLUNTEER" | "ORGANISATION">("DONOR");
  const [form, setForm] = useState({
    name: "", email: "", password: "", orgName: "", registrationNumber: "",
  });
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function update(field: keyof typeof form, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setError("");
    try {
      if (mode === "login") {
        await signIn(form.email, form.password);
      } else {
        const requiresOrg = role === "NGO" || role === "ORGANISATION";
        const ready = await signUp(form.email, form.password, {
          name: form.name,
          role,
          ...(requiresOrg ? {
            organisation: {
              type: role === "NGO" ? "NGO" : "OTHER",
              legalName: form.orgName,
              displayName: form.orgName,
              registrationNumber: form.registrationNumber || undefined,
            },
          } : {}),
        });
        if (!ready) {
          setMessage("Check your email to confirm your account, then log in.");
          return;
        }
      }
      router.replace("/dashboard");
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not complete sign-in");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel auth-panel">
      <Link href="/" className="back-link">← Back to map</Link>
      <div className="eyebrow">GoodFood community</div>
      <h1>{mode === "login" ? "Welcome back" : "Join the food rescue network"}</h1>
      <p className="muted">{mode === "login" ? "Log in to find, share, and deliver food." : "Choose how you would like to help."}</p>
      <div className="segmented">
        <button className={mode === "login" ? "selected" : ""} onClick={() => setMode("login")} type="button">Log in</button>
        <button className={mode === "signup" ? "selected" : ""} onClick={() => setMode("signup")} type="button">Create account</button>
      </div>
      <form className="form-stack" onSubmit={submit}>
        {mode === "signup" && (
          <>
            <label>Your name<input value={form.name} onChange={(e) => update("name", e.target.value)} required minLength={2} maxLength={120} /></label>
            <label>Account type
              <select value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
                <option value="DONOR">Food donor</option>
                <option value="NGO">NGO / nonprofit</option>
                <option value="VOLUNTEER">Volunteer</option>
                <option value="ORGANISATION">Organisation</option>
              </select>
            </label>
            {(role === "NGO" || role === "ORGANISATION") && (
              <>
                <label>Organisation name<input value={form.orgName} onChange={(e) => update("orgName", e.target.value)} required minLength={2} /></label>
                <label>Registration number (if available)<input value={form.registrationNumber} onChange={(e) => update("registrationNumber", e.target.value)} maxLength={100} /></label>
                <p className="notice">Organisation features stay limited until verification is complete.</p>
              </>
            )}
          </>
        )}
        <label>Email<input type="email" autoComplete="email" value={form.email} onChange={(e) => update("email", e.target.value)} required /></label>
        <label>Password<input type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} value={form.password} onChange={(e) => update("password", e.target.value)} required minLength={mode === "signup" ? 8 : undefined} /></label>
        {error && <p className="error-box" role="alert">{error}</p>}
        {message && <p className="success-box" role="status">{message}</p>}
        <button className="button button-wide" disabled={busy}>{busy ? "Please wait…" : mode === "login" ? "Log in" : "Create account"}</button>
      </form>
      <div className="divider"><span>or</span></div>
      <button className="button button-wide button-outline" onClick={() => void signInWithGoogle().catch((e) => setError(e.message))}>
        <span aria-hidden="true">G</span> Continue with Google
      </button>
    </section>
  );
}

"use client";

import Link from "next/link";
import { useAuth } from "./auth-provider";

export function AppHeader() {
  const { profile, signOut } = useAuth();
  return (
    <header className="app-header">
      <Link href="/" className="brand"><span className="brand-icon">🌿</span> GoodFood</Link>
      <nav className="header-links" aria-label="Main navigation">
        <Link href="/">Explore</Link>
        <Link href="/events">Events</Link>
        <Link href="/support">Help</Link>
        {profile && <Link href="/dashboard">Dashboard</Link>}
        {profile?.role === "ADMIN" && <Link href="/admin">Exceptions</Link>}
      </nav>
      {profile
        ? <button className="button button-small button-outline" onClick={() => void signOut()}>Sign out</button>
        : <Link className="button button-small" href="/login">Log in</Link>}
    </header>
  );
}

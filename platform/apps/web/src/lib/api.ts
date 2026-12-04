"use client";

import { getSupabase } from "./supabase";

const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:4000";

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const sessionResult = await getSupabase()?.auth.getSession();
  if (sessionResult?.error) throw sessionResult.error;
  const headers = new Headers(init.headers);
  if (sessionResult?.data.session) {
    headers.set("Authorization", `Bearer ${sessionResult.data.session.access_token}`);
  }
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(`${apiBase}/api${path}`, {
    ...init,
    headers,
    cache: "no-store",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data as T;
}

export function jsonBody(value: unknown) {
  return JSON.stringify(value);
}

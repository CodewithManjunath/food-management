"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { api, jsonBody } from "@/lib/api";
import { getSupabase } from "@/lib/supabase";

export type AppProfile = {
  id: string;
  name: string;
  email: string;
  role: "DONOR" | "NGO" | "VOLUNTEER" | "ORGANISATION" | "ADMIN";
  status: string;
  reportsOptIn: boolean;
  organisation?: { id: string; displayName: string; verificationStatus: string } | null;
};

type RegisterInput = {
  name: string;
  role: "DONOR" | "NGO" | "VOLUNTEER" | "ORGANISATION";
  organisation?: {
    type: "NGO" | "NONPROFIT" | "RESTAURANT" | "CATERER" | "EVENT_HOST" | "OTHER";
    legalName: string;
    displayName: string;
    registrationNumber?: string;
  };
};

type AuthContextValue = {
  session: Session | null;
  profile: AppProfile | null;
  loading: boolean;
  error: string;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, input: RegisterInput) => Promise<boolean>;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<AppProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const syncProfile = useCallback(async (activeSession: Session, initial?: RegisterInput) => {
    try {
      const current = await api<AppProfile>("/me");
      setProfile(current);
    } catch (requestError) {
      const isUninitialized =
        requestError instanceof Error && requestError.message === "Complete profile setup to continue";
      if (!initial && !isUninitialized) throw requestError;
      const fallbackName = activeSession.user.user_metadata.name ||
        activeSession.user.email?.split("@")[0] || "GoodFood member";
      const created = await api<AppProfile>("/auth/bootstrap", {
        method: "POST",
        body: jsonBody(initial || { name: fallbackName, role: "DONOR" }),
      });
      setProfile(created);
    }
  }, []);

  useEffect(() => {
    const supabase = getSupabase();
    if (!supabase) {
      setError("Sign-in is not configured. Add the Supabase Auth URL and publishable key.");
      setLoading(false);
      return;
    }
    let active = true;
    void supabase.auth.getSession().then(async ({ data, error: sessionError }) => {
      if (!active) return;
      if (sessionError) setError(sessionError.message);
      setSession(data.session);
      if (data.session) {
        try {
          await syncProfile(data.session);
        } catch (profileError) {
          setError(profileError instanceof Error ? profileError.message : "Could not load profile");
        }
      }
      setLoading(false);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      setSession(nextSession);
      if (!nextSession) {
        setProfile(null);
        setLoading(false);
        return;
      }
      window.setTimeout(async () => {
        try {
          await syncProfile(nextSession);
        } catch (profileError) {
          setError(profileError instanceof Error ? profileError.message : "Could not load profile");
        } finally {
          if (active) setLoading(false);
        }
      }, 0);
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [syncProfile]);

  const signIn = useCallback(async (email: string, password: string) => {
    setError("");
    const supabase = getSupabase();
    if (!supabase) throw new Error("Supabase Auth is not configured");
    const { data, error: signInError } = await supabase.auth.signInWithPassword({ email, password });
    if (signInError) throw signInError;
    if (!data.session) throw new Error("No active session was returned");
    setSession(data.session);
    await syncProfile(data.session);
  }, [syncProfile]);

  const signUp = useCallback(async (email: string, password: string, input: RegisterInput) => {
    setError("");
    const supabase = getSupabase();
    if (!supabase) throw new Error("Supabase Auth is not configured");
    const { data, error: signUpError } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { name: input.name } },
    });
    if (signUpError) throw signUpError;
    if (!data.session) return false;
    setSession(data.session);
    await syncProfile(data.session, input);
    return true;
  }, [syncProfile]);

  const signInWithGoogle = useCallback(async () => {
    const supabase = getSupabase();
    if (!supabase) throw new Error("Supabase Auth is not configured");
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/login` },
    });
    if (oauthError) throw oauthError;
  }, []);

  const signOut = useCallback(async () => {
    const supabase = getSupabase();
    if (!supabase) return;
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) throw signOutError;
    setSession(null);
    setProfile(null);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (session) await syncProfile(session);
  }, [session, syncProfile]);

  const value = useMemo(() => ({
    session, profile, loading, error, signIn, signUp, signInWithGoogle, signOut, refreshProfile,
  }), [session, profile, loading, error, signIn, signUp, signInWithGoogle, signOut, refreshProfile]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
}

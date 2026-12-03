import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from './api';
import { requireSupabase, supabase } from './supabase.js';

const Ctx = createContext(null);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  const refresh = useCallback(async () => {
    const client = requireSupabase();
    const { data: { session }, error } = await client.auth.getSession();
    if (error) throw error;
    if (!session) {
      localStorage.removeItem('token');
      setUser(null);
      return;
    }
    try { 
      const u = await api('/me');
      setUser(u); 
    } catch (error) {
      if (error.message.includes('Invalid JWT') || error.message.includes('Session expired')) {
        await client.auth.signOut();
      }
      setUser(null); 
      throw error;
    }
  }, []);

  useEffect(() => {
    if (!supabase) {
      setReady(true);
      return undefined;
    }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session) {
        localStorage.removeItem('token');
        setUser(null);
        setReady(true);
        return;
      }
      localStorage.setItem('token', session.access_token);
      window.setTimeout(async () => {
        try {
          await refresh();
        } catch {
          setUser(null);
        } finally {
          setReady(true);
        }
      }, 0);
    });

    return () => subscription.unsubscribe();
  }, [refresh]);

  const login = (_token, u) => { setUser(u); };
  const logout = async () => { 
    const { error } = await requireSupabase().auth.signOut();
    if (error) throw error;
    localStorage.removeItem('token'); 
    setUser(null); 
  };

  if (!ready) return <div className="splash">🍲</div>;
  return <Ctx.Provider value={{ user, login, logout, refresh }}>{children}</Ctx.Provider>;
}

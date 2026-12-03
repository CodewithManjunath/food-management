import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from './api';

const Ctx = createContext(null);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  const refresh = useCallback(async () => {
    if (!localStorage.getItem('token')) return setUser(null);
    try { setUser(await api('/me')); }
    catch { localStorage.removeItem('token'); setUser(null); }
  }, []);

  useEffect(() => { refresh().finally(() => setReady(true)); }, [refresh]);

  useEffect(() => {
    const onExpired = () => { localStorage.removeItem('token'); setUser(null); };
    window.addEventListener('auth:expired', onExpired);
    return () => window.removeEventListener('auth:expired', onExpired);
  }, []);

  const login = (token, u) => { localStorage.setItem('token', token); setUser(u); };
  const logout = () => { localStorage.removeItem('token'); setUser(null); };

  if (!ready) return <div className="splash">🍲</div>;
  return <Ctx.Provider value={{ user, login, logout, refresh }}>{children}</Ctx.Provider>;
}

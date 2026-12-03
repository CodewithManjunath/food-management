import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from './api';
import { auth as firebaseAuth } from './firebase';
import { onAuthStateChanged } from 'firebase/auth';

const Ctx = createContext(null);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  const refresh = useCallback(async () => {
    const token = localStorage.getItem('token');
    if (!token) return setUser(null);
    try { 
      const u = await api('/me');
      setUser(u); 
    }
    catch { 
      localStorage.removeItem('token'); 
      setUser(null); 
    }
  }, []);

  useEffect(() => {
    // Synchronize Firebase Auth state with our app's token
    const unsubscribe = onAuthStateChanged(firebaseAuth, async (fbUser) => {
      if (fbUser) {
        const token = await fbUser.getIdToken();
        localStorage.setItem('token', token);
        await refresh();
      } else {
        // Only clear if we don't have a manual token (for hybrid support)
        // localStorage.removeItem('token');
        // setUser(null);
      }
      setReady(true);
    });

    return () => unsubscribe();
  }, [refresh]);

  useEffect(() => {
    const onExpired = () => { localStorage.removeItem('token'); setUser(null); };
    window.addEventListener('auth:expired', onExpired);
    return () => window.removeEventListener('auth:expired', onExpired);
  }, []);

  const login = (token, u) => { localStorage.setItem('token', token); setUser(u); };
  const logout = async () => { 
    await firebaseAuth.signOut();
    localStorage.removeItem('token'); 
    setUser(null); 
  };

  if (!ready) return <div className="splash">🍲</div>;
  return <Ctx.Provider value={{ user, login, logout, refresh }}>{children}</Ctx.Provider>;
}

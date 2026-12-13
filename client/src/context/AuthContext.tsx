import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react';
import { authApi, setAccessToken, setRefreshToken, onSessionExpired, invalidateClientCache, isTransientFailure } from '../lib/api';
import type { AdminProfile } from '../types';

interface AuthContextType {
  admin: AdminProfile | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (username: string, password: string, rememberMe?: boolean) => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [admin, setAdmin] = useState<AdminProfile | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  const refreshProfile = useCallback(async () => {
    const profile = await authApi.getProfile();
    setAdmin(profile);
  }, []);

  // React to definitive session expiry raised by the API layer (expired/revoked refresh
  // token). Dropping `admin` here is what keeps React Router and the API layer in sync:
  // without it the router still believed the user was signed in and bounced '/login'
  // straight back to '/', producing an endless redirect loop (flicker + blank window).
  useEffect(() => {
    const unsubscribe = onSessionExpired(() => {
      setAdmin(null);
      setAccessToken(null);
      setRefreshToken(null);
      invalidateClientCache();
    });
    return () => {
      unsubscribe();
    };
  }, []);

  // Try to restore session on mount
  useEffect(() => {
    let isCancelled = false;

    let retryTimer: ReturnType<typeof setTimeout>;
    const initAuth = async () => {
      try {
        const profile = await authApi.getProfile();
        if (!isCancelled) setAdmin(profile);
      } catch (error) {
        if (isCancelled) return;
        if (isTransientFailure(error)) {
          setReconnecting(true);
          retryTimer = setTimeout(initAuth, 3000);
          return;
        }
        setAdmin(null);
      }
      if (!isCancelled) setIsLoading(false);
    };

    void initAuth();
    return () => {
      isCancelled = true;
      clearTimeout(retryTimer);
    };
  }, []);

  const login = async (username: string, password: string, rememberMe: boolean = false) => {
    await authApi.login(username, password, rememberMe);
    await refreshProfile();
  };

  const logout = async () => {
    try {
      await authApi.logout();
    } finally {
      setAdmin(null);
      setAccessToken(null);
    }
  };

  if (isLoading && reconnecting) {
    return <div role="status" className="flex min-h-screen items-center justify-center p-6 text-center">
      Connecting to the school service. Check your internet connection. The app will retry automatically.
    </div>;
  }

  return (
    <AuthContext.Provider
      value={{
        admin,
        isAuthenticated: !!admin,
        isLoading,
        login,
        logout,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

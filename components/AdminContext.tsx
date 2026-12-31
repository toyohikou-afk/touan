'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

type AdminContextValue = {
  isAdmin: boolean;
  isAuthLoaded: boolean;
  refreshAdmin: () => Promise<boolean>;
};

const AdminContext = createContext<AdminContextValue>({
  isAdmin: false,
  isAuthLoaded: false,
  refreshAdmin: async () => false,
});

export function AdminProvider({ children }: { children: React.ReactNode }) {
  const [isAdmin, setIsAdmin] = useState(false);
  const [isAuthLoaded, setIsAuthLoaded] = useState(false);

  const refreshAdmin = useCallback(async () => {
    try {
      const r = await fetch('/api/admin/session', { cache: 'no-store' });
      const data = r.ok ? await r.json() : { isAdmin: false };
      const authed = Boolean(data?.isAdmin);
      setIsAdmin(authed);
      setIsAuthLoaded(true);
      return authed;
    } catch {
      setIsAdmin(false);
      setIsAuthLoaded(true);
      return false;
    }
  }, []);

  useEffect(() => {
    refreshAdmin();
  }, [refreshAdmin]);

  return (
    <AdminContext.Provider value={{ isAdmin, isAuthLoaded, refreshAdmin }}>
      {children}
    </AdminContext.Provider>
  );
}

export function useIsAdmin() {
  return useContext(AdminContext);
}

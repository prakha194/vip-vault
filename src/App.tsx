import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { ShieldCheck } from 'lucide-react';
import { AccessGate } from './components/AccessGate';
import { AdminDashboard } from './components/AdminDashboard';
import { ErrorBoundary } from './components/ErrorBoundary';
import { UserPortal } from './components/UserPortal';
import { api } from './lib/api';
import { auth, testConnection } from './lib/firebase';
import type { PublicVaultConfig, SessionInfo } from './types';

const DEFAULT_CONFIG: PublicVaultConfig = {
  vaultName: 'Keystone Vault',
  welcomeSubtitle: 'Private member releases curated and controlled by the vault owner.',
  signupNotice:
    'Please share your real identity so we can verify your request — without it, getting VIP access is hard 🤗',
  allowSignups: true,
  adminLocked: false,
};

function VaultApp() {
  const [booting, setBooting] = useState(true);
  const [config, setConfig] = useState<PublicVaultConfig>(DEFAULT_CONFIG);
  const [session, setSession] = useState<SessionInfo | null>(null);

  const loadConfig = useCallback(async () => {
    try {
      const next = await api.getPublicConfig();
      setConfig(next);
    } catch {
      // keep fallback config
    }
  }, []);

  const loadSession = useCallback(async () => {
    try {
      const me = await api.getMe();
      setSession(me.authenticated ? me.session : null);
    } catch {
      setSession(null);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void testConnection();
    const unsub = onAuthStateChanged(auth, () => {
      // keeps Firebase Auth state warm for popup sign-in & Firestore backup sync
    });

    Promise.all([loadConfig(), loadSession()]).finally(() => {
      if (active) setBooting(false);
    });

    return () => {
      active = false;
      unsub();
    };
  }, [loadConfig, loadSession]);

  const handleLogout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    try {
      await signOut(auth);
    } catch {
      // ignore
    }
    setSession(null);
    await loadConfig();
  }, [loadConfig]);

  if (booting) {
    return (
      <div className="min-h-screen bg-[#0B0D11] text-[#F2F4F7] flex flex-col items-center justify-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-[#CFA35B]/15 border border-[#CFA35B]/35 flex items-center justify-center">
          <ShieldCheck className="w-5 h-5 text-[#CFA35B]" />
        </div>
        <p className="text-xs text-[#9CA3AF]">Opening vault...</p>
      </div>
    );
  }

  if (!session) {
    return (
      <AccessGate
        config={config}
        onAuthenticated={async () => {
          await Promise.all([loadConfig(), loadSession()]);
        }}
      />
    );
  }

  if (session.role === 'admin') {
    return (
      <AdminDashboard
        session={session}
        onSessionRefresh={loadSession}
        onConfigRefresh={loadConfig}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <UserPortal
      config={config}
      session={session}
      onSessionRefresh={loadSession}
      onLogout={handleLogout}
    />
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <VaultApp />
    </ErrorBoundary>
  );
}

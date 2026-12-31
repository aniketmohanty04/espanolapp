import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { SpeedInsights } from '@vercel/speed-insights/react';
import './index.css';
import { AdminScreen } from './components/AdminScreen';
import { NotFoundScreen } from './components/NotFoundScreen';
import { isAdminAuthenticated } from './services/adminAuthService';
import { createPortalEntryCheck } from './services/portalEntry';

// Keep Teacher Admin standalone so /admin* loads AdminScreen in parallel with zero
// lazy waterfall while student pages never download the admin editor bundle.
if (import.meta.env.PROD) {
  console.log = () => {};
  console.debug = () => {};
  console.info = () => {};
}

const ALLOWED_ADMIN_PATHS = new Set(['/admin', '/admin/login', '/admin/dashboard']);

function AdminEntry() {
  const normalizedPathname =
    typeof window !== 'undefined' ? window.location.pathname.replace(/\/+$/, '') || '/' : '/admin';
  const [adminServerVerified, setAdminServerVerified] = useState<boolean | null>(null);
  const [adminPortalUnlocked, setAdminPortalUnlocked] = useState<boolean | null>(null);
  const [checkPortalEntry] = useState(createPortalEntryCheck);

  useEffect(() => {
    if (!ALLOWED_ADMIN_PATHS.has(normalizedPathname)) return;
    let mounted = true;
    checkPortalEntry().then(({ session, unlocked }) => {
      if (mounted) {
        setAdminServerVerified(session);
        setAdminPortalUnlocked(unlocked);
      }
    });
    return () => {
      mounted = false;
    };
  }, [normalizedPathname, checkPortalEntry]);

  const goHome = () => {
    window.location.href = '/';
  };

  if (!ALLOWED_ADMIN_PATHS.has(normalizedPathname)) {
    return <NotFoundScreen onBackToHome={goHome} />;
  }

  const isRevokedRedirect =
    typeof window !== 'undefined' && window.sessionStorage?.getItem('aventura_admin_revoked') === '1';

  if (
    !isAdminAuthenticated() &&
    !isRevokedRedirect &&
    (adminServerVerified === null || (!adminServerVerified && adminPortalUnlocked === null))
  ) {
    return null;
  }

  const hasServerAuth = Boolean(adminServerVerified || isAdminAuthenticated());
  if (!hasServerAuth && !adminPortalUnlocked && !isRevokedRedirect) {
    return <NotFoundScreen onBackToHome={goHome} />;
  }

  const adminInitial = !isRevokedRedirect && hasServerAuth ? 'admin-dashboard' : 'admin-login';

  return (
    <AdminScreen
      initialScreen={adminInitial}
      onPortalLocked={() => {
        setAdminServerVerified(false);
        setAdminPortalUnlocked(false);
      }}
      onBackToGame={goHome}
    />
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AdminEntry />
    <SpeedInsights />
  </StrictMode>
);

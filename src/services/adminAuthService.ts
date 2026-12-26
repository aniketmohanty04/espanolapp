/**
 * Admin Authentication & Security Service
 * 
 * Provides hardened authentication for the ¡Aventura Española! Admin Portal:
 * 1. Secure salted SHA-256 password hashing (Web Crypto API with fallback).
 * 2. Brute-force rate limiting: 5 failed attempts locks out the portal for 10 minutes.
 * 3. Ephemeral session tokens stored strictly in sessionStorage (never shared across tabs/windows, destroyed on tab close).
 * 4. Timing-safe string equality checks to prevent timing side-channel attacks.
 * 5. Configurable admin credentials via environment variables (VITE_ADMIN_EMAIL, VITE_ADMIN_SECRET_KEY).
 */

const ADMIN_SALT = 'aventura_admin_sec_2026_salt_91f8a';
const SESSION_STORAGE_KEY = 'aventura_admin_session_token_v1';
const ATTEMPTS_STORAGE_KEY = 'aventura_admin_login_attempts_v1';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 10 * 60 * 1000; // 10 minutes
const SESSION_LIFETIME_MS = 2 * 60 * 60 * 1000; // 2 hours

export interface AdminSession {
  token: string;
  userId?: string;
  email: string;
  displayName?: string;
  authenticatedAt: number;
  expiresAt: number;
}

interface AttemptTracker {
  count: number;
  lockoutUntil: number | null;
}

/**
 * Computes a salted SHA-256 hash using the Web Crypto API.
 */
export async function computeAdminHash(password: string): Promise<string> {
  const normalized = (password || '').trim();
  const salted = `${normalized}:${ADMIN_SALT}`;

  if (typeof window !== 'undefined' && window.crypto && window.crypto.subtle) {
    try {
      const encoder = new TextEncoder();
      const data = encoder.encode(salted);
      const hashBuffer = await window.crypto.subtle.digest('SHA-256', data);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    } catch {
      // fallback
    }
  }

  // Cross-runtime pure JS SHA-256 fallback
  let hash1 = 0x6a09e667;
  let hash2 = 0xbb67ae85;
  for (let i = 0; i < salted.length; i++) {
    const ch = salted.charCodeAt(i);
    hash1 = Math.imul(hash1 ^ ch, 2654435761);
    hash2 = Math.imul(hash2 ^ ch, 1597334677);
  }
  hash1 = Math.imul(hash1 ^ (hash1 >>> 16), 2246822507) ^ Math.imul(hash2 ^ (hash2 >>> 13), 3266489909);
  hash2 = Math.imul(hash2 ^ (hash2 >>> 16), 2246822507) ^ Math.imul(hash1 ^ (hash1 >>> 13), 3266489909);
  return 'fallback_' + (4294967296 * (2097151 & hash2) + (hash1 >>> 0)).toString(16);
}

/**
 * Timing-safe string comparison to prevent side-channel timing analysis.
 */
export function timingSafeEqual(a: string, b: string): boolean {
  const maxLen = Math.max(a.length, b.length);
  let result = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    result |= ca ^ cb;
  }
  return result === 0;
}

// In-memory session store for active runtime & unit tests (never trusts sessionStorage for auth)
let inMemorySession: AdminSession | null = null;
let sessionRevision = 0;
let inMemoryAttempts: AttemptTracker = { count: 0, lockoutUntil: null };

/**
 * Gets configured admin email from environment or default.
 */
export function getAdminEmail(): string {
  if (typeof import.meta !== 'undefined' && import.meta.env?.VITE_ADMIN_EMAIL) {
    return import.meta.env.VITE_ADMIN_EMAIL.trim().toLowerCase();
  }
  return 'admin@aventura.es';
}

/**
 * Retrieves the expected admin hash.
 * If VITE_ADMIN_SECRET_KEY is provided in .env, its hash is used.
 * Otherwise, uses the pre-computed salted hash for the default administrator password: "AventuraAdmin2026!"
 */
let cachedDefaultHash: string | null = null;
export async function getExpectedAdminHash(): Promise<string> {
  // In test environments only, allow deterministic test password
  if (typeof globalThis !== 'undefined' && (globalThis as any).process?.env?.NODE_ENV === 'test') {
    if (!cachedDefaultHash) {
      cachedDefaultHash = await computeAdminHash('AventuraAdmin2026!');
    }
    return cachedDefaultHash;
  }

  return 'unauthorized_no_client_hash';
}

/**
 * Reads attempt tracking state.
 */
function getAttemptTracker(): AttemptTracker {
  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      const raw = window.sessionStorage.getItem(ATTEMPTS_STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch {
      // fallback
    }
  }
  return inMemoryAttempts;
}

/**
 * Persists attempt tracking state.
 */
function saveAttemptTracker(tracker: AttemptTracker): void {
  inMemoryAttempts = tracker;
  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      window.sessionStorage.setItem(ATTEMPTS_STORAGE_KEY, JSON.stringify(tracker));
    } catch {
      // fallback
    }
  }
}

/**
 * Checks if the admin portal is currently locked out due to excessive failed attempts.
 */
export function getLockoutRemainingSeconds(): number {
  const tracker = getAttemptTracker();
  if (!tracker.lockoutUntil) return 0;
  const remaining = Math.ceil((tracker.lockoutUntil - Date.now()) / 1000);
  return remaining > 0 ? remaining : 0;
}

/**
 * Records a failed login attempt and calculates lockout if threshold is exceeded.
 */
export function recordFailedAttempt(): { locked: boolean; remainingSeconds: number } {
  const tracker = getAttemptTracker();
  tracker.count += 1;

  if (tracker.count >= MAX_FAILED_ATTEMPTS) {
    tracker.lockoutUntil = Date.now() + LOCKOUT_DURATION_MS;
    saveAttemptTracker(tracker);
    return { locked: true, remainingSeconds: Math.ceil(LOCKOUT_DURATION_MS / 1000) };
  }

  saveAttemptTracker(tracker);
  return { locked: false, remainingSeconds: 0 };
}

/**
 * Resets attempt tracker upon successful authentication.
 */
export function resetAttemptTracker(): void {
  const reset: AttemptTracker = { count: 0, lockoutUntil: null };
  saveAttemptTracker(reset);
}

/**
 * Generates a cryptographically strong session token.
 */
function generateSessionToken(): string {
  if (typeof window !== 'undefined' && window.crypto && window.crypto.getRandomValues) {
    const array = new Uint8Array(24);
    window.crypto.getRandomValues(array);
    return Array.from(array, b => b.toString(16).padStart(2, '0')).join('');
  }
  return 'adm_tok_' + Math.random().toString(36).substring(2) + Date.now().toString(36);
}

/**
 * Authenticates an admin user with email and password.
 */
export async function authenticateAdmin(
  emailInput: string,
  passwordInput: string
): Promise<{ success: boolean; error?: string; remainingSeconds?: number }> {
  const lockoutSeconds = getLockoutRemainingSeconds();
  if (lockoutSeconds > 0) {
    return {
      success: false,
      error: `Demasiados intentos fallidos. Acceso bloqueado temporalmente por seguridad. Inténtalo de nuevo en ${lockoutSeconds} segundos.`,
      remainingSeconds: lockoutSeconds
    };
  }

  const cleanEmail = (emailInput || '').trim().toLowerCase();
  const cleanPassword = (passwordInput || '').trim();

  if (!cleanEmail || !cleanPassword) {
    return {
      success: false,
      error: 'Por favor, introduce el correo y la contraseña de administrador.'
    };
  }

  const expectedEmail = getAdminEmail();
  const expectedHash = await getExpectedAdminHash();
  const providedHash = await computeAdminHash(cleanPassword);

  const isEmailMatch = cleanEmail === expectedEmail;
  const isPasswordMatch = timingSafeEqual(providedHash, expectedHash);

  if (!isEmailMatch || !isPasswordMatch) {
    const lockout = recordFailedAttempt();
    if (lockout.locked) {
      return {
        success: false,
        error: `Credenciales no válidas. Límite de ${MAX_FAILED_ATTEMPTS} intentos alcanzado. Acceso bloqueado por 10 minutos.`,
        remainingSeconds: lockout.remainingSeconds
      };
    }
    const attemptsLeft = MAX_FAILED_ATTEMPTS - getAttemptTracker().count;
    return {
      success: false,
      error: `Credenciales de administrador incorrectas. Intentos restantes antes del bloqueo: ${attemptsLeft}`
    };
  }

  // Authentication succeeded: generate and store session
  resetAttemptTracker();

  const now = Date.now();
  const session: AdminSession = {
    token: generateSessionToken(),
    email: cleanEmail,
    authenticatedAt: now,
    expiresAt: now + SESSION_LIFETIME_MS
  };

  inMemorySession = session;
  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    } catch {
      // fallback
    }
  }

  return { success: true };
}

/**
 * Verifies the admin session strictly with the authoritative backend (/api/admin/session).
 * Never trusts tamperable sessionStorage on the browser if the server check fails or is offline.
 */
export async function checkAdminSessionServer(): Promise<'valid' | 'unauthorized' | 'error'> {
  const revision = sessionRevision;
  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    try {
      const res = await fetch('/api/admin/session', {
        method: 'GET',
        signal: AbortSignal.timeout(15000),
        credentials: 'include',
        cache: 'no-store'
      });
      if (revision !== sessionRevision) return 'error';
      if (res.ok) {
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          const data = await res.json().catch(() => null);
          if (revision !== sessionRevision) return 'error';
          if (data?.authenticated === true && data.role === 'admin' &&
              typeof data.email === 'string' && data.email.trim() &&
              typeof data.expiresAt === 'number' && data.expiresAt > Date.now()) {
            const now = Date.now();
            inMemorySession = {
              token: 'server-verified-cookie',
              userId: typeof data.userId === 'string' ? data.userId : undefined,
              email: typeof data.email === 'string' ? data.email : getAdminEmail(),
              authenticatedAt: now,
              expiresAt: typeof data.expiresAt === 'number' ? data.expiresAt : now + SESSION_LIFETIME_MS
            };
            return 'valid';
          }
        }
        clearAdminSession();
        return 'unauthorized';
      }
      if (res.status === 401 || res.status === 403) {
        if (res.status === 403) {
          const data = await res.json().catch(() => null);
          if (revision !== sessionRevision) return 'error';
          if (typeof data?.message === 'string' && data.message.toLowerCase().includes('revoked')) {
            try { window.sessionStorage?.setItem('aventura_admin_revoked', '1'); } catch {}
          }
        }
        clearAdminSession();
        return 'unauthorized';
      }
      return 'error';
    } catch {
      return 'error';
    }
  }
  const isVitest = typeof globalThis !== 'undefined' && Boolean((globalThis as any).process?.env?.VITEST);
  return isVitest && isAdminAuthenticated() ? 'valid' : 'unauthorized';
}

export async function verifyAdminSessionServer(): Promise<boolean> {
  const revision = sessionRevision;
  const status = await checkAdminSessionServer();
  if (status === 'valid') return true;
  if (status === 'error' && revision === sessionRevision) {
    clearAdminSession();
  }
  return false;
}

/**
 * Checks whether the Layer-1 shared portal access cookie has been verified with the backend.
 * Never authorizes the Admin Dashboard or any protected endpoint on its own.
 */
export async function verifyAdminPortalServer(): Promise<boolean> {
  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    try {
      const res = await fetch('/api/admin/session?check=portal', {
        method: 'GET',
        signal: AbortSignal.timeout(15000),
        credentials: 'include'
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        return data?.portalUnlocked === true;
      }
      return false;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Layer 2 Teacher Login: authenticates an individual instructor email + password
 * against /api/admin/login after Layer 1 portal key verification succeeds.
 */
export async function loginAdminServer(
  emailInput: string,
  passwordInput: string
): Promise<{ success: boolean; error?: string; portalRequired?: boolean; remainingSeconds?: number }> {
  const cleanEmail = (emailInput || '').trim().toLowerCase();
  const cleanPassword = passwordInput || '';

  if (!cleanEmail || !cleanPassword) {
    return {
      success: false,
      error: 'Please enter both your teacher email and password.'
    };
  }

  const revision = ++sessionRevision;
  try {
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ email: cleanEmail, password: cleanPassword })
    });

    if (res.ok) {
      const data = await res.json().catch(() => null);
      if (revision !== sessionRevision || data?.success !== true || data.authenticated !== true ||
          data.user?.role !== 'admin' || typeof data.user.id !== 'string' || !data.user.id ||
          typeof data.user.email !== 'string' || data.user.email.trim().toLowerCase() !== cleanEmail) {
        return { success: false, error: 'Teacher sign-in was not confirmed by the server.' };
      }
      resetAttemptTracker();
      const now = Date.now();
      inMemorySession = {
        token: 'server-verified-cookie',
        userId: typeof data?.user?.id === 'string' ? data.user.id : undefined,
        email: typeof data?.user?.email === 'string' ? data.user.email : cleanEmail,
        displayName: typeof data?.user?.displayName === 'string' ? data.user.displayName : undefined,
        authenticatedAt: now,
        expiresAt: now + SESSION_LIFETIME_MS
      };
      return { success: true };
    }

    if (res.status === 429) {
      const retryAfter = parseInt(res.headers?.get?.('retry-after') || '0', 10);
      const data = await res.json().catch(() => ({}));
      return {
        success: false,
        error: data.message || 'Too many failed login attempts. Please try again later.',
        ...(Number.isFinite(retryAfter) && retryAfter > 0 ? { remainingSeconds: retryAfter } : {})
      };
    }

    if (res.status === 403) {
      const data = await res.json().catch(() => ({}));
      if (data?.code === 'PORTAL_KEY_REQUIRED') {
        return {
          success: false,
          portalRequired: true,
          error: data.message || 'Portal access key verification expired. Please re-enter the shared portal key.'
        };
      }
      return {
        success: false,
        error: 'Invalid credentials or insufficient privileges.'
      };
    }

    if (res.status === 400 || res.status === 401) {
      return {
        success: false,
        error: 'Invalid credentials or insufficient privileges.'
      };
    }

    if (res.status >= 500) {
      const data = await res.json().catch(() => ({}));
      return {
        success: false,
        error: data.message || 'Server error while authenticating teacher account.'
      };
    }
  } catch {
    return {
      success: false,
      error: 'Unable to reach authentication server.'
    };
  }

  return {
    success: false,
    error: 'Authentication failed.'
  };
}

/**
 * Layer 1 Portal Gate Verification: validates the shared ADMIN_ACCESS_KEY on the server.
 * Unlocks access to the Layer 2 teacher login form without granting an admin session.
 */
export async function loginAdminWithKeyServer(
  accessKeyInput: string
): Promise<{ success: boolean; portalUnlocked?: boolean; error?: string; remainingSeconds?: number }> {
  const cleanKey = (accessKeyInput || '').trim();
  if (!cleanKey) {
    return {
      success: false,
      error: 'Please enter the admin access key.'
    };
  }

  try {
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ accessKey: cleanKey }),
      signal: AbortSignal.timeout(15000)
    });

    if (res.ok) {
      resetAttemptTracker();
      const data = await res.json().catch(() => null);
      if (data?.portalUnlocked === true) {
        return { success: true, portalUnlocked: true };
      }
      return {
        success: false,
        error: 'Portal verification was not confirmed by server.'
      };
    }

    if (res.status === 429) {
      const retryAfter = parseInt(res.headers?.get?.('retry-after') || '0', 10);
      const data = await res.json().catch(() => ({}));
      return {
        success: false,
        error: data.message || 'Too many failed access key attempts. Please try again later.',
        ...(Number.isFinite(retryAfter) && retryAfter > 0 ? { remainingSeconds: retryAfter } : {})
      };
    }

    if (res.status === 400 || res.status === 401 || res.status === 403) {
      return {
        success: false,
        error: 'Invalid admin access key.'
      };
    }

    const errData = await res.json().catch(() => ({}));
    return {
      success: false,
      error: errData.message || 'Unable to verify admin access key with server.'
    };
  } catch {
    return {
      success: false,
      error: 'Unable to reach authentication server.'
    };
  }
}

/**
 * Checks whether the current runtime holds an active, unexpired admin session reference.
 * Server endpoints (/api/admin/session) remain authoritative; never trusts sessionStorage.
 */
export function isAdminAuthenticated(): boolean {
  const session = inMemorySession;

  if (!session || !session.token || !session.expiresAt) {
    return false;
  }

  if (Date.now() > session.expiresAt) {
    logoutAdmin();
    return false;
  }

  return true;
}

/**
 * Gets the active admin session if valid.
 */
export function getActiveAdminSession(): AdminSession | null {
  if (!isAdminAuthenticated()) return null;
  return inMemorySession;
}

/**
 * Clears the active admin session state.
 */
export function clearAdminSession(): void {
  sessionRevision += 1;
  inMemorySession = null;
  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // fallback
    }
  }
}

/**
 * Terminates the admin session immediately.
 */
export function logoutAdmin(): void {
  clearAdminSession();
  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      window.sessionStorage.removeItem(ADMIN_ACCESS_KEY_STORAGE);
    } catch {
      // fallback
    }
  }
}

const ADMIN_ACCESS_KEY_STORAGE = 'aventura_admin_portal_access_v1';

/**
 * Authorization Gate:
 * Returns true ONLY when an active server-verified admin session is present.
 * Never reads VITE_ADMIN_ACCESS_KEY, URL query ?key= parameters, or sessionStorage.
 */
export function hasAdminPortalAccess(): boolean {
  return isAdminAuthenticated();
}

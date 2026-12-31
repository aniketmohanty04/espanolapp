import { PlayerProgress } from '../types';
import { INITIAL_PROGRESS, DEFAULT_PROFILE, DEFAULT_CHARACTER } from './storageService';
import { supabaseService } from './supabaseClient';
import { reconcileProgression } from '../data/citiesCore';
import { sanitizeEmail, sanitizeUsername, sanitizePassword } from '../utils/securitySanitizer';

export interface DatabaseUser {
  id: string;
  email: string;
  passwordHash: string;
  displayName: string;
  createdAt: string;
  lastLoginAt: string;
}

export interface AuthResult {
  user: DatabaseUser;
  progress: PlayerProgress;
  source?: 'cloud' | 'local';
}

const DB_USERS_KEY = 'aventura_db_users_v1';
const DB_PROGRESS_PREFIX = 'aventura_db_progress_v1_';
const DB_SESSION_KEY = 'aventura_db_session_v1';
const GENERIC_LOGIN_ERROR = 'Credenciales no válidas. Verifica tu ID/correo y contraseña e inténtalo de nuevo.';

declare const process: any;

function shouldUseServerAuthApi(): boolean {
  const isVitest = typeof process !== 'undefined' && Boolean(process?.env?.VITEST);
  if (isVitest) {
    return false;
  }
  // In real browsers, always authenticate strictly through the server /api/player endpoint
  // (never downgrade to client-side localStorage password authentication even if local config is cleared).
  return typeof window !== 'undefined' && typeof fetch === 'function';
}

// Brute-force login attempt tracker (defense against password spraying)
interface LoginAttemptTracker {
  attempts: number;
  lockoutUntil: number | null;
}
const loginAttemptMap = new Map<string, LoginAttemptTracker>();
const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_LOCKOUT_MS = 10 * 60 * 1000; // 10 minutes

export function checkLoginLockout(email: string): { locked: boolean; remainingSeconds: number } {
  const norm = email.trim().toLowerCase();
  const record = loginAttemptMap.get(norm);
  if (!record || !record.lockoutUntil) return { locked: false, remainingSeconds: 0 };
  const now = Date.now();
  if (now > record.lockoutUntil) {
    loginAttemptMap.delete(norm);
    return { locked: false, remainingSeconds: 0 };
  }
  const remainingSeconds = Math.ceil((record.lockoutUntil - now) / 1000);
  return { locked: true, remainingSeconds };
}

export function recordFailedLogin(email: string): { locked: boolean; remainingSeconds: number } {
  const norm = email.trim().toLowerCase();
  const now = Date.now();
  let record = loginAttemptMap.get(norm);
  if (!record) {
    record = { attempts: 1, lockoutUntil: null };
    loginAttemptMap.set(norm, record);
    return { locked: false, remainingSeconds: 0 };
  }

  record.attempts += 1;
  if (record.attempts >= MAX_LOGIN_ATTEMPTS) {
    record.lockoutUntil = now + LOGIN_LOCKOUT_MS;
    const remainingSeconds = Math.ceil(LOGIN_LOCKOUT_MS / 1000);
    return { locked: true, remainingSeconds };
  }
  return { locked: false, remainingSeconds: 0 };
}

export function clearLoginAttempts(email: string): void {
  loginAttemptMap.delete(email.trim().toLowerCase());
}

/**
 * Constant-time string equality to prevent timing analysis attacks on hashes.
 */
function timingSafeHashEqual(a: string, b: string): boolean {
  const maxLen = Math.max(a.length, b.length);
  let result = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    result |= ca ^ cb;
  }
  return result === 0;
}

// In-memory fallback for test and non-browser environments
const memoryUsers: Record<string, DatabaseUser> = {};
const memoryProgress: Record<string, PlayerProgress> = {};
let memoryCurrentEmail: string | null = null;

const PBKDF2_ITERATIONS = 600_000;
const MIN_PBKDF2_ITERATIONS = 10_000;
const MAX_PBKDF2_ITERATIONS = 2_000_000;
const PBKDF2_PREFIX = 'pbkdf2_sha256';

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  if (!/^[0-9a-fA-F]+$/.test(hex)) {
    throw new Error('Invalid hex string');
  }
  const clean = hex.length % 2 === 0 ? hex : '0' + hex;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function getWebCrypto(): Crypto | null {
  if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) {
    return globalThis.crypto;
  }
  if (typeof window !== 'undefined' && window.crypto && window.crypto.subtle) {
    return window.crypto;
  }
  return null;
}

async function derivePbkdf2Hex(password: string, saltBytes: Uint8Array, iterations: number): Promise<string> {
  const webCrypto = getWebCrypto();
  if (!webCrypto) {
    throw new Error('Web Crypto API is unavailable for secure password hashing.');
  }
  const encoder = new TextEncoder();
  const keyMaterial = await webCrypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const derivedBits = await webCrypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes.buffer.slice(saltBytes.byteOffset, saltBytes.byteOffset + saltBytes.byteLength) as ArrayBuffer,
      iterations,
      hash: 'SHA-256'
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(derivedBits));
}

async function computeLegacyHash(password: string): Promise<string> {
  const normalized = password.trim();
  const webCrypto = getWebCrypto();
  if (webCrypto) {
    try {
      const encoder = new TextEncoder();
      const data = encoder.encode(normalized + '_salt_aventura_2026');
      const hashBuffer = await webCrypto.subtle.digest('SHA-256', data);
      return bytesToHex(new Uint8Array(hashBuffer));
    } catch {
      // fallback
    }
  }

  let hash1 = 0xdeadbeef;
  let hash2 = 0x41c6ce57;
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized.charCodeAt(i);
    hash1 = Math.imul(hash1 ^ ch, 2654435761);
    hash2 = Math.imul(hash2 ^ ch, 1597334677);
  }
  hash1 = Math.imul(hash1 ^ (hash1 >>> 16), 2246822507) ^ Math.imul(hash2 ^ (hash2 >>> 13), 3266489909);
  hash2 = Math.imul(hash2 ^ (hash2 >>> 16), 2246822507) ^ Math.imul(hash1 ^ (hash1 >>> 13), 3266489909);
  return 'h_' + (4294967296 * (2097151 & hash2) + (hash1 >>> 0)).toString(16);
}

/**
 * Hashes a password using PBKDF2-HMAC-SHA256 (600,000 iterations) with a unique
 * cryptographically random 16-byte per-user salt.
 */
export async function hashPassword(password: string): Promise<string> {
  const normalized = password.trim();
  const webCrypto = getWebCrypto();
  if (!webCrypto) {
    throw new Error('Web Crypto API is required for secure password hashing.');
  }
  const salt = new Uint8Array(16);
  webCrypto.getRandomValues(salt);
  const hashHex = await derivePbkdf2Hex(normalized, salt, PBKDF2_ITERATIONS);
  return `${PBKDF2_PREFIX}$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${hashHex}`;
}

/**
 * Verifies a plaintext password against a stored PBKDF2 or legacy hash in constant time.
 * Signals `needsRehash` when a legacy or lower-iteration hash succeeds so callers can upgrade it transparently.
 */
export async function verifyPassword(
  password: string,
  storedHash: string
): Promise<{ valid: boolean; needsRehash: boolean }> {
  const normalized = password.trim();
  if (!storedHash || typeof storedHash !== 'string') {
    return { valid: false, needsRehash: false };
  }

  if (storedHash.startsWith(`${PBKDF2_PREFIX}$`)) {
    const parts = storedHash.split('$');
    if (parts.length !== 4) return { valid: false, needsRehash: false };
    const iterations = parseInt(parts[1], 10);
    const saltHex = parts[2];
    const expectedHex = parts[3];
    if (
      !Number.isFinite(iterations) ||
      iterations < MIN_PBKDF2_ITERATIONS ||
      iterations > MAX_PBKDF2_ITERATIONS ||
      !saltHex ||
      !expectedHex
    ) {
      return { valid: false, needsRehash: false };
    }
    try {
      const derivedHex = await derivePbkdf2Hex(normalized, hexToBytes(saltHex), iterations);
      const valid = timingSafeHashEqual(derivedHex, expectedHex);
      return { valid, needsRehash: valid && iterations < PBKDF2_ITERATIONS };
    } catch {
      return { valid: false, needsRehash: false };
    }
  }

  // Legacy SHA-256 or fallback verification
  const legacyCandidate = await computeLegacyHash(normalized);
  const valid = timingSafeHashEqual(legacyCandidate, storedHash);
  return { valid, needsRehash: valid };
}

function getStoredUsers(): Record<string, DatabaseUser> {
  const isVitest = typeof process !== 'undefined' && Boolean(process?.env?.VITEST);
  if (!isVitest || supabaseService.getConfig().isConfigured) {
    return memoryUsers;
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const data = localStorage.getItem(DB_USERS_KEY);
      if (data) return JSON.parse(data);
    }
  } catch {
    // fallback
  }
  return memoryUsers;
}

function saveStoredUsers(users: Record<string, DatabaseUser>): void {
  Object.assign(memoryUsers, users);
  const isVitest = typeof process !== 'undefined' && Boolean(process?.env?.VITEST);
  // NEVER persist password hashes in browser localStorage (server DB is authoritative).
  if (!isVitest || supabaseService.getConfig().isConfigured) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(DB_USERS_KEY);
      }
    } catch {
      // fallback
    }
    return;
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DB_USERS_KEY, JSON.stringify(users));
    }
  } catch {
    // fallback
  }
}

function getStoredProgress(email: string): PlayerProgress | null {
  const normEmail = email.trim().toLowerCase();
  if (supabaseService.getConfig().isConfigured) {
    const localMem = memoryProgress[normEmail]; return localMem ? reconcileProgression(localMem) : null;
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const data = localStorage.getItem(DB_PROGRESS_PREFIX + normEmail);
      if (data) return JSON.parse(data);
    }
  } catch {
    // fallback
  }
  return memoryProgress[normEmail] || null;
}

function saveStoredProgress(email: string, progress: PlayerProgress): void {
  const normEmail = email.trim().toLowerCase();
  memoryProgress[normEmail] = progress;

  if (supabaseService.getConfig().isConfigured) {
    // Supabase stores player progress in remote table player_progress - purge from localStorage
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(DB_PROGRESS_PREFIX + normEmail);
      }
    } catch {
      // fallback
    }
    return;
  }

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DB_PROGRESS_PREFIX + normEmail, JSON.stringify(progress));
    }
  } catch {
    // fallback
  }
}

export const authDatabaseService = {
  /**
   * Initialize database and seed a demo account if database is empty
   */
  async init(): Promise<void> {
    const users = getStoredUsers();
    const demoEmail = 'viajero@aventura.es';
    if (!users[demoEmail]) {
      const demoHash = await hashPassword('espana123');
      const demoUser: DatabaseUser = {
        id: 'usr_demo_viajero',
        email: demoEmail,
        passwordHash: demoHash,
        displayName: 'Elena la Viajera',
        createdAt: '2026-10-18T10:00:00.000Z',
        lastLoginAt: '2026-10-18T12:00:00.000Z'
      };

      const demoProgress: PlayerProgress = {
        ...INITIAL_PROGRESS,
        stats: {
          coins: 850,
          xp: 320,
          level: 2,
          streak: 4,
          lastActiveDate: new Date().toISOString().split('T')[0],
          lives: 3,
          maxLives: 3
        },
        profile: {
          id: demoUser.id,
          email: demoEmail,
          displayName: 'Elena la Viajera',
          character: {
            ...DEFAULT_CHARACTER,
            name: 'Elena',
            hairStyle: 'curly',
            hairColor: 'brown',
            skinTone: 'medium',
            outfit: 'traveler'
          },
          createdAt: demoUser.createdAt,
          isGuest: false,
          tutorialCompleted: true,
          onboardingStep: 5
        },
        unlockedCityIds: ['madrid'],
        completedLevels: {
          'madrid-1': { stars: 3, scorePercent: 100, firstTryPerfect: true, completedAt: '2026-10-18T10:30:00.000Z' },
          'madrid-2': { stars: 3, scorePercent: 95, firstTryPerfect: true, completedAt: '2026-10-18T11:00:00.000Z' },
          'madrid-3': { stars: 2, scorePercent: 88, firstTryPerfect: false, completedAt: '2026-10-18T11:30:00.000Z' }
        },
        completedBosses: {},
        achievements: {
          first_steps: '2026-10-18T10:30:00.000Z'
        }
      };

      users[demoEmail] = demoUser;
      saveStoredUsers(users);
      saveStoredProgress(demoEmail, demoProgress);
    }
  },

  /**
   * Register a new user account with email, password, and optional initial progress
   */
  async register(
    email: string,
    password: string,
    displayName: string,
    currentGuestProgress?: PlayerProgress
  ): Promise<AuthResult> {
    const emailCheck = sanitizeEmail(email);
    if (!emailCheck.isValid) {
      throw new Error(emailCheck.error);
    }
    const normEmail = emailCheck.value;

    const passCheck = sanitizePassword(password, 6, 128);
    if (!passCheck.isValid) {
      throw new Error(passCheck.error);
    }

    const nameCheck = sanitizeUsername(displayName, 50);
    const cleanedName = nameCheck.value.trim().replace(/^years$/i, '').replace(/^viajero$/i, '');
    const finalName = cleanedName || normEmail.split('@')[0] || 'Aventurero';

    // 1. Server-side registration (/api/player) when cloud is configured (never exposes passwordHash)
    if (shouldUseServerAuthApi()) {
      const serverProgress: PlayerProgress = currentGuestProgress
        ? {
            ...currentGuestProgress,
            profile: {
              ...currentGuestProgress.profile,
              email: normEmail,
              displayName: finalName,
              character: {
                ...(currentGuestProgress.profile?.character || DEFAULT_CHARACTER),
                name: finalName
              },
              isGuest: false,
              onboardingStep: 5,
              tutorialCompleted: false
            }
          }
        : {
            ...INITIAL_PROGRESS,
            profile: {
              ...DEFAULT_PROFILE,
              email: normEmail,
              displayName: finalName,
              character: { ...DEFAULT_CHARACTER, name: finalName },
              isGuest: false,
              onboardingStep: 5,
              tutorialCompleted: false,
              createdAt: new Date().toISOString()
            }
          };

      const res = await fetch('/api/player', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'register',
          email: normEmail,
          password: passCheck.value,
          displayName: finalName,
          progress: serverProgress
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.authenticated || !data?.user) {
        throw new Error(data?.error || 'No se pudo crear la cuenta.');
      }

      const reconciled = reconcileProgression(data.progress || serverProgress);
      memoryProgress[normEmail] = reconciled;
      memoryCurrentEmail = normEmail;
      return {
        user: { ...data.user, passwordHash: '' },
        progress: reconciled,
        source: 'cloud'
      };
    }

    const users = getStoredUsers();
    if (users[normEmail]) {
      throw new Error('Ya existe una cuenta registrada con este correo electrónico. Por favor, inicia sesión.');
    }

    const passwordHash = await hashPassword(passCheck.value);
    const now = new Date().toISOString();
    const userId = `usr_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;

    const newUser: DatabaseUser = {
      id: userId,
      email: normEmail,
      passwordHash,
      displayName: finalName,
      createdAt: now,
      lastLoginAt: now
    };

    // Build initial progress: attach user's profile to their progress (standard game character, ready to play)
    const userProgress: PlayerProgress = currentGuestProgress
      ? {
          ...currentGuestProgress,
          profile: {
            ...currentGuestProgress.profile,
            id: userId,
            email: normEmail,
            displayName: finalName,
            character: {
              ...(currentGuestProgress.profile?.character || DEFAULT_CHARACTER),
              name: finalName
            },
            isGuest: false,
            onboardingStep: 5,
            tutorialCompleted: false
          }
        }
      : {
          ...INITIAL_PROGRESS,
          profile: {
            ...DEFAULT_PROFILE,
            id: userId,
            email: normEmail,
            displayName: finalName,
            character: { ...DEFAULT_CHARACTER, name: finalName },
            isGuest: false,
            onboardingStep: 5,
            tutorialCompleted: false,
            createdAt: now
          }
        };

    users[normEmail] = newUser;
    saveStoredUsers(users);
    saveStoredProgress(normEmail, userProgress);
    this.setCurrentSession(normEmail);

    // Sync to Supabase cloud in background if configured
    if (supabaseService.getConfig().isConfigured) {
      supabaseService.saveRemoteUser(newUser, userProgress).catch(err => {
        console.warn('Failed to sync new user to Supabase cloud:', err);
      });
    }

    return { user: newUser, progress: userProgress, source: 'local' };
  },

  /**
   * Log in with email and password, returning their saved progress from where they left off
   */
  async login(email: string, password: string): Promise<AuthResult> {
    const emailCheck = sanitizeEmail(email);
    if (!emailCheck.isValid) {
      throw new Error(emailCheck.error);
    }
    const normEmail = emailCheck.value;

    const passCheck = sanitizePassword(password, 1, 128);
    if (!passCheck.isValid) {
      throw new Error(passCheck.error);
    }

    // Check brute-force lockout
    const lockout = checkLoginLockout(normEmail);
    if (lockout.locked) {
      throw new Error(`Demasiados intentos fallidos. Acceso bloqueado temporalmente por ${Math.ceil(lockout.remainingSeconds / 60)} min.`);
    }

    // 1. Server-side custom ID/password login (/api/player -> HttpOnly signed cookie, never returns passwordHash)
    if (shouldUseServerAuthApi()) {
      const res = await fetch('/api/player', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'login',
          email: normEmail,
          password: passCheck.value
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.authenticated || !data?.user) {
        throw new Error(data?.error || GENERIC_LOGIN_ERROR);
      }

      clearLoginAttempts(normEmail);
      const reconciled = reconcileProgression(data.progress || INITIAL_PROGRESS);
      memoryProgress[normEmail] = reconciled;
      memoryCurrentEmail = normEmail;
      return {
        user: { ...data.user, passwordHash: '' },
        progress: reconciled,
        source: 'cloud'
      };
    }

    // Ensure local database is initialized with demo data (non-server test/offline mode)
    await this.init();

    // 2. Check local database
    const users = getStoredUsers();
    const user = users[normEmail];
    if (!user) {
      recordFailedLogin(normEmail);
      throw new Error(GENERIC_LOGIN_ERROR);
    }

    const localCheck = await verifyPassword(passCheck.value, user.passwordHash);
    if (!localCheck.valid) {
      const fail = recordFailedLogin(normEmail);
      if (fail.locked) {
        throw new Error(`Demasiados intentos fallidos. Cuenta bloqueada por 10 minutos.`);
      }
      throw new Error(GENERIC_LOGIN_ERROR);
    }

    clearLoginAttempts(normEmail);

    // Transparently upgrade legacy hash to PBKDF2-SHA256
    if (localCheck.needsRehash) {
      user.passwordHash = await hashPassword(passCheck.value);
    }

    // Update last login timestamp
    user.lastLoginAt = new Date().toISOString();
    users[normEmail] = user;
    saveStoredUsers(users);
    this.setCurrentSession(normEmail);

    // Retrieve saved progress where the user left off
    let userProgress = getStoredProgress(normEmail);
    if (!userProgress) {
      userProgress = {
        ...INITIAL_PROGRESS,
        profile: {
          ...DEFAULT_PROFILE,
          id: user.id,
          email: normEmail,
          displayName: user.displayName,
          character: {
            ...DEFAULT_CHARACTER,
            name: user.displayName
          },
          isGuest: false,
          onboardingStep: 5
        }
      };
      saveStoredProgress(normEmail, userProgress);
    } else {
      // Ensure player's registered displayName is applied to profile and character
      if (user.displayName) {
        userProgress = {
          ...userProgress,
          profile: {
            ...userProgress.profile,
            displayName: user.displayName,
            character: {
              ...(userProgress.profile?.character || DEFAULT_CHARACTER),
              name: (!userProgress.profile?.character?.name || userProgress.profile.character.name === 'Alex' || userProgress.profile.character.name === 'Viajero')
                ? user.displayName
                : userProgress.profile.character.name
            }
          }
        };
        saveStoredProgress(normEmail, userProgress);
      }
    }

    // If Supabase is connected and had no cloud record yet, push local account to cloud
    if (supabaseService.getConfig().isConfigured) {
      supabaseService.saveRemoteUser(user, userProgress).catch(err => {
        console.warn('Background sync to Supabase cloud failed:', err);
      });
    }

    return { user, progress: userProgress, source: 'local' };
  },

  /**
   * Administrator-only student password reset (calls verified /api/player backend with admin session).
   * Requires student identity verification and targets only student ('user') accounts.
   */
  async adminResetStudentPassword(params: {
    studentEmail: string;
    verifiedStudentName: string;
    newPassword: string;
    identityVerified: boolean;
  }): Promise<{ success: boolean; error?: string; studentEmail?: string; displayName?: string }> {
    const emailCheck = sanitizeEmail(params.studentEmail);
    if (!emailCheck.isValid) {
      return { success: false, error: emailCheck.error || 'Correo electrónico de estudiante no válido.' };
    }
    const passCheck = sanitizePassword(params.newPassword, 6, 128);
    if (!passCheck.isValid) {
      return { success: false, error: passCheck.error || 'La nueva contraseña debe tener al menos 6 caracteres.' };
    }
    if (!params.identityVerified) {
      return { success: false, error: 'Identity verification confirmation is required before resetting a student password.' };
    }
    const cleanName = sanitizeUsername(params.verifiedStudentName, 80);
    if (!cleanName.isValid) {
      return { success: false, error: 'Please enter the student’s verified full name to confirm identity.' };
    }

    try {
      const res = await fetch('/api/player', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'admin_reset_student_password',
          studentEmail: emailCheck.value,
          verifiedStudentName: cleanName.value,
          newPassword: passCheck.value,
          identityVerified: true
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        return {
          success: false,
          error: data?.error || 'Could not reset student password.'
        };
      }
      return {
        success: true,
        studentEmail: data.studentEmail,
        displayName: data.displayName
      };
    } catch {
      return {
        success: false,
        error: 'Network error while attempting student password reset.'
      };
    }
  },

  /**
   * Save user progress to database under their account email (syncs to both local and cloud)
   */
  async saveUserProgress(email: string, progress: PlayerProgress): Promise<boolean> {
    if (!email) return false;
    const normEmail = email.trim().toLowerCase();
    saveStoredProgress(normEmail, progress);

    // Asynchronously push to server /api/player when cloud is configured
    if (shouldUseServerAuthApi()) {
      const users = getStoredUsers();
      const user = users[normEmail];
      const validDisplayName = (progress.profile?.displayName && progress.profile.displayName !== 'Viajero' && progress.profile.displayName !== 'years')
        ? progress.profile.displayName
        : (user?.displayName && user.displayName !== 'Viajero' && user.displayName !== 'years')
        ? user.displayName
        : (progress.profile?.character?.name && progress.profile.character.name !== 'Alex' && progress.profile.character.name !== 'years')
        ? progress.profile.character.name
        : undefined;

      try {
        const body = JSON.stringify({ expectedEmail: normEmail, progress, displayName: validDisplayName });
        const res = await fetch('/api/player', {
          method: 'PUT',
          // Finish small saves even if the student immediately refreshes the page.
          keepalive: new TextEncoder().encode(body).byteLength < 60_000,
          credentials: 'include',
          signal: AbortSignal.timeout(15000),
          headers: { 'Content-Type': 'application/json' },
          body
        });
        return res.ok && (await res.json())?.success === true;
      } catch {
        return false;
      }
    } else if (supabaseService.getConfig().isConfigured) {
      // Test environment fallback when /api/player isn't mounted
      const validDisplayName = (progress.profile?.displayName && progress.profile.displayName !== 'Viajero' && progress.profile.displayName !== 'years')
        ? progress.profile.displayName
        : undefined;
      supabaseService.saveRemoteProgress(normEmail, progress, validDisplayName).catch(err => {
        console.warn('Async cloud save error:', err);
      });
    }
    return true;
  },

  // Polling must never restore or clear the login session, or mutate another account's cache.
  async readRemoteProgress(email: string): Promise<PlayerProgress | null> {
    const res = await fetch('/api/player', {
      credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data?.authenticated !== true || typeof data.user?.email !== 'string' ||
        data.user.email.trim().toLowerCase() !== email.trim().toLowerCase() ||
        !data.progress?.profile || !data.progress?.stats) return null;
    return reconcileProgression(data.progress);
  },

  /**
   * Load user progress from memory / active session
   */
  loadUserProgress(email: string): PlayerProgress | null {
    if (!email) return null;
    const prog = getStoredProgress(email); return prog ? reconcileProgression(prog) : null;
  },

  /**
   * Verify server-side HttpOnly session cookie (/api/player) and restore verified email + progress.
   * Never trusts an unverified email/ID stored in localStorage.
   */
  async restoreServerSession(signal?: AbortSignal): Promise<{ email: string; displayName: string; progress: PlayerProgress } | null> {
    if (!shouldUseServerAuthApi()) {
      const memEmail = this.getCurrentSessionEmail();
      if (!memEmail) return null;
      const prog = this.loadUserProgress(memEmail) || INITIAL_PROGRESS;
      return { email: memEmail, displayName: prog.profile?.displayName || memEmail, progress: prog };
    }

    // Only a 401 confirms sign-out. Never initialize an empty profile after a timeout.
    for (let attempt = 0; ; attempt++) {
      try {
        const timeout = AbortSignal.timeout(8000);
        const res = await fetch('/api/player', {
          method: 'GET', credentials: 'include', cache: 'no-store',
          signal: signal && typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeout]) : timeout
        });
        signal?.throwIfAborted();
        if (res.status === 401) {
          // Discard the unused sign-out response immediately instead of leaving it until timeout.
          void res.body?.cancel().catch(() => {});
          this.setCurrentSession(null);
          return null;
        }
        if (!res.ok) throw new Error('Student session temporarily unavailable');
        const data = await res.json();
        signal?.throwIfAborted();
        const normEmail = data?.user?.email?.trim().toLowerCase();
        if (data?.authenticated !== true || !normEmail || !data.progress?.profile || !data.progress?.stats) {
          throw new Error('Incomplete student profile');
        }
        const reconciled = reconcileProgression(data.progress);
        memoryProgress[normEmail] = reconciled;
        memoryCurrentEmail = normEmail;
        return { email: normEmail, displayName: String(data.user.displayName || normEmail), progress: reconciled };
      } catch (error) {
        if (signal?.aborted || attempt > 0) throw error;
        await new Promise(resolve => setTimeout(resolve, 500));
        signal?.throwIfAborted();
      }
    }
  },

  /**
   * Load user progress directly from server / cloud (authoritative remote store)
   */
  async loadUserProgressAsync(email: string): Promise<PlayerProgress | null> {
    if (!email) return null;
    const normEmail = email.trim().toLowerCase();
    if (shouldUseServerAuthApi()) {
      const restored = await this.restoreServerSession();
      if (restored && restored.email === normEmail) {
        return restored.progress;
      }
      return memoryProgress[normEmail] || null;
    }
    if (supabaseService.getConfig().isConfigured) {
      try {
        const remote = await supabaseService.fetchRemoteUser(normEmail);
        if (remote) {
          // CRITICAL: Cache remote user (including passwordHash & registered displayName) in memory
          const users = getStoredUsers();
          users[normEmail] = remote.user;
          saveStoredUsers(users);

          let resolvedProg = remote.progress;
          // Ensure player's registered displayName is preserved on profile and character
          const effectiveName = (remote.user.displayName && remote.user.displayName !== 'Viajero' && remote.user.displayName !== 'years')
            ? remote.user.displayName
            : (resolvedProg.profile?.displayName && resolvedProg.profile.displayName !== 'Viajero' && resolvedProg.profile.displayName !== 'years')
            ? resolvedProg.profile.displayName
            : remote.user.displayName || normEmail.split('@')[0] || 'Aventurero';

          resolvedProg = {
            ...resolvedProg,
            profile: {
              ...resolvedProg.profile,
              displayName: effectiveName,
              character: {
                ...(resolvedProg.profile?.character || DEFAULT_CHARACTER),
                name: (!resolvedProg.profile?.character?.name || resolvedProg.profile.character.name === 'Alex' || resolvedProg.profile.character.name === 'Viajero' || resolvedProg.profile.character.name === 'years')
                  ? effectiveName
                  : resolvedProg.profile.character.name
              }
            }
          };

          memoryProgress[normEmail] = resolvedProg;
          const reconciled = reconcileProgression(resolvedProg);
          memoryProgress[normEmail] = reconciled;
          return reconciled;
        }
      } catch (err) {
        console.warn('Failed to load user progress from Supabase:', err);
      }
    }
    return memoryProgress[normEmail] || null;
  },

  /**
   * Set active session in memory (localStorage is NOT used for cloud authentication)
   */
  setCurrentSession(email: string | null): void {
    memoryCurrentEmail = email ? email.trim().toLowerCase() : null;
    try {
      if (typeof localStorage !== 'undefined') {
        if (!memoryCurrentEmail || supabaseService.getConfig().isConfigured) {
          localStorage.removeItem(DB_SESSION_KEY);
        } else {
          localStorage.setItem(DB_SESSION_KEY, memoryCurrentEmail);
        }
      }
    } catch {
      // fallback
    }
  },

  /**
   * Get active session email (NEVER treats a user as authenticated merely because an ID/email is in localStorage)
   */
  getCurrentSessionEmail(): string | null {
    if (memoryCurrentEmail) return memoryCurrentEmail;
    const isVitest = typeof process !== 'undefined' && Boolean(process?.env?.VITEST);
    if (isVitest && !supabaseService.getConfig().isConfigured) {
      try {
        if (typeof localStorage !== 'undefined') {
          const stored = localStorage.getItem(DB_SESSION_KEY);
          if (stored) return stored;
        }
      } catch {
        // fallback
      }
    }
    return null;
  },

  /**
   * Get all registered accounts (for info/debug/testing)
   */
  getRegisteredUsers(): DatabaseUser[] {
    return Object.values(getStoredUsers());
  },

  /**
   * Check if cloud remote database is configured and connected
   */
  isCloudConfigured(): boolean {
    return supabaseService.getConfig().isConfigured;
  },

  /**
   * Sync all local player accounts and progress records to Supabase Cloud
   */
  async syncAllToCloud(): Promise<{ success: boolean; syncedCount: number; error?: string }> {
    const users = this.getRegisteredUsers();
    return supabaseService.syncLocalToRemote(users, email => this.loadUserProgress(email));
  },

  /**
   * Log out current user (clears local session state AND server HttpOnly session cookie)
   */
  logout(): void {
    this.setCurrentSession(null);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(DB_SESSION_KEY);
        localStorage.removeItem(DB_USERS_KEY);
      }
    } catch {
      // ignore
    }
    if (shouldUseServerAuthApi()) {
      void fetch('/api/player', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'logout' })
      }).catch(() => {});
    }
  },

  /**
   * Clear all accounts (for test resets)
   */
  clearAll(): void {
    try {
      if (typeof localStorage !== 'undefined') {
        const keysToRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && (k.startsWith('aventura_db_') || k === DB_USERS_KEY || k === DB_SESSION_KEY)) {
            keysToRemove.push(k);
          }
        }
        keysToRemove.forEach(k => localStorage.removeItem(k));
      }
    } catch {
      // fallback
    }
    for (const k of Object.keys(memoryUsers)) delete memoryUsers[k];
    for (const k of Object.keys(memoryProgress)) delete memoryProgress[k];
    memoryCurrentEmail = null;
  }
};

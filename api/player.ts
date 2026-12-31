// Serverless Function: /api/player
// Custom College ID/Password Authentication & Authoritative Progress Persistence.
// Uses SUPABASE_SERVICE_ROLE_KEY strictly on the server and HttpOnly HMAC-SHA256 cookies.
// Does NOT use Supabase Auth or expose password_hash to clients.

// @ts-ignore Node built-in module in Vercel serverless runtime
import crypto from 'node:crypto';
import { applyAdminCors, checkActionRateLimitDb, requireSuperAdmin } from './admin/requireAdmin.js';

declare const process: any;
declare const Buffer: any;

export interface PlayerSessionPayload {
  kind: 'player-session';
  userId: string;
  email: string;
  displayName: string;
  issuedAt: number;
  expiresAt: number;
}

const PLAYER_COOKIE_NAME = 'aventura_player_token';
const PLAYER_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_WINDOW_SECONDS = 900; // 15 minutes
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 32;

const GENERIC_LOGIN_ERROR = 'Invalid student ID or password. Please verify your credentials and try again.';

export function getSupabaseServerEnv(): { url: string; serviceKey: string } {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return { url, serviceKey };
}

function getPlayerSessionKey(): any {
  const raw =
    (typeof process !== 'undefined' && (process.env?.PLAYER_SESSION_SECRET || process.env?.ADMIN_JWT_SECRET)) || '';
  if (!raw || typeof raw !== 'string' || raw.trim().length < 16) {
    throw new Error('PLAYER_SESSION_SECRET (or ADMIN_JWT_SECRET) must be configured on the server.');
  }
  return crypto.createHmac('sha256', raw.trim()).update('aventura-player-session-v1').digest();
}

export function getClientIp(req: any): string {
  const raw =
    req?.headers?.['x-vercel-forwarded-for'] ||
    req?.headers?.['x-real-ip'] ||
    req?.headers?.['x-forwarded-for'] ||
    req?.socket?.remoteAddress ||
    'unknown';
  return String(raw).split(',')[0].trim() || 'unknown';
}

export function signPlayerSessionToken(payload: PlayerSessionPayload): string {
  const key = getPlayerSessionKey();
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', key).update(`v1.${body}`).digest('base64url');
  return `v1.${body}.${sig}`;
}

export function verifyPlayerSessionToken(token: string): PlayerSessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  const [, body, sig] = parts;
  if (!body || !sig) return null;

  try {
    const key = getPlayerSessionKey();
    const expected = crypto.createHmac('sha256', key).update(`v1.${body}`).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as PlayerSessionPayload;
    if (
      !decoded ||
      decoded.kind !== 'player-session' ||
      typeof decoded.email !== 'string' ||
      !decoded.email.includes('@') ||
      typeof decoded.expiresAt !== 'number' ||
      !Number.isFinite(decoded.expiresAt) ||
      Date.now() > decoded.expiresAt
    ) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function extractPlayerSession(req: any): PlayerSessionPayload | null {
  const cookieHeader = req?.headers?.cookie || req?.headers?.Cookie;
  if (!cookieHeader || typeof cookieHeader !== 'string') return null;
  const cookies = cookieHeader.split(';').map((c: string) => c.trim());
  for (const c of cookies) {
    if (c.startsWith(`${PLAYER_COOKIE_NAME}=`)) {
      const token = decodeURIComponent(c.substring(PLAYER_COOKIE_NAME.length + 1));
      return verifyPlayerSessionToken(token);
    }
  }
  return null;
}

function setPlayerSessionCookie(res: any, payload: PlayerSessionPayload): void {
  const token = signPlayerSessionToken(payload);
  const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  const cookieParts = [
    `${PLAYER_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${Math.floor(PLAYER_SESSION_TTL_MS / 1000)}`
  ];
  if (isProd) cookieParts.push('Secure');

  const existing = typeof res.getHeader === 'function' ? res.getHeader('Set-Cookie') : undefined;
  const nextVal = cookieParts.join('; ');
  if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, nextVal]);
  } else if (typeof existing === 'string' && existing) {
    res.setHeader('Set-Cookie', [existing, nextVal]);
  } else {
    res.setHeader('Set-Cookie', nextVal);
  }
}

function clearPlayerSessionCookie(res: any): void {
  const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  const cookieParts = [
    `${PLAYER_COOKIE_NAME}=`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    'Max-Age=0'
  ];
  if (isProd) cookieParts.push('Secure');
  res.setHeader('Set-Cookie', cookieParts.join('; '));
}

export async function hashPasswordServer(password: string): Promise<string> {
  const normalized = password.trim();
  const salt = crypto.randomBytes(16);
  const derived: any = await new Promise((resolve, reject) => {
    crypto.scrypt(normalized, salt, SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P }, (err: any, key: any) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, 'utf8');
  const bBuf = Buffer.from(b, 'utf8');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export async function verifyPasswordServer(
  password: string,
  storedHash: string
): Promise<{ valid: boolean; needsRehash: boolean }> {
  const normalized = password.trim();
  if (!storedHash || typeof storedHash !== 'string') {
    return { valid: false, needsRehash: false };
  }

  // 1. Memory-hard scrypt format: scrypt$N$r$p$saltHex$hashHex
  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 6) return { valid: false, needsRehash: false };
    const n = parseInt(parts[1], 10);
    const r = parseInt(parts[2], 10);
    const p = parseInt(parts[3], 10);
    const saltHex = parts[4];
    const expectedHex = parts[5];
    if (!Number.isFinite(n) || n < 4096 || n > 131072 || !saltHex || !expectedHex) {
      return { valid: false, needsRehash: false };
    }
    try {
      const salt = Buffer.from(saltHex, 'hex');
      const derived: any = await new Promise((resolve, reject) => {
        crypto.scrypt(normalized, salt, SCRYPT_KEYLEN, { N: n, r, p }, (err: any, key: any) => {
          if (err) reject(err);
          else resolve(key);
        });
      });
      const valid = timingSafeHexEqual(derived.toString('hex'), expectedHex);
      return { valid, needsRehash: valid && n < SCRYPT_N };
    } catch {
      return { valid: false, needsRehash: false };
    }
  }

  // 2. Existing PBKDF2-SHA256 format: pbkdf2_sha256$iterations$saltHex$hashHex (upgrades to scrypt on login)
  if (storedHash.startsWith('pbkdf2_sha256$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 4) return { valid: false, needsRehash: false };
    const iterations = parseInt(parts[1], 10);
    const saltHex = parts[2];
    const expectedHex = parts[3];
    if (!Number.isFinite(iterations) || iterations < 10_000 || iterations > 2_000_000 || !saltHex || !expectedHex) {
      return { valid: false, needsRehash: false };
    }
    try {
      const salt = Buffer.from(saltHex, 'hex');
      const derived: any = await new Promise((resolve, reject) => {
        crypto.pbkdf2(normalized, salt, iterations, 32, 'sha256', (err: any, key: any) => {
          if (err) reject(err);
          else resolve(key);
        });
      });
      const valid = timingSafeHexEqual(derived.toString('hex'), expectedHex);
      return { valid, needsRehash: valid };
    } catch {
      return { valid: false, needsRehash: false };
    }
  }

  // 3. Legacy SHA-256 format (pre-PBKDF2)
  const legacyCandidate = crypto
    .createHash('sha256')
    .update(`${normalized}_salt_aventura_2026`)
    .digest('hex');
  const valid = timingSafeHexEqual(legacyCandidate, storedHash);
  return { valid, needsRehash: valid };
}

const CANONICAL_CITY_ORDER = [
  'madrid', 'toledo', 'salamanca',
  'segovia', 'sevilla', 'granada',
  'cordoba', 'malaga', 'cadiz',
  'valencia', 'barcelona', 'zaragoza',
  'bilbao', 'san-sebastian', 'santiago'
] as const;

const VALID_CITY_SET = new Set<string>(CANONICAL_CITY_ORDER);
const VALID_LEVEL_SET = new Set<string>(
  CANONICAL_CITY_ORDER.flatMap(cityId =>
    Array.from({ length: 10 }, (_, idx) => `${cityId}-${idx + 1}`)
  )
);

const ALLOWED_AVATARS = new Set(['adventurer', 'explorer', 'scholar', 'artist']);
const ALLOWED_SKIN_TONES = new Set(['light', 'medium-light', 'medium', 'medium-dark', 'dark']);
const ALLOWED_HAIR_STYLES = new Set(['short', 'medium', 'long', 'curly', 'ponytail', 'bun']);
const ALLOWED_HAIR_COLORS = new Set(['black', 'brown', 'blonde', 'red', 'gray']);
const ALLOWED_OUTFITS = new Set(['casual', 'traveler', 'flamenco', 'sporty', 'elegant']);
const ALLOWED_ACCESSORIES = new Set(['none', 'glasses', 'hat', 'scarf', 'backpack', 'camera']);

function sanitizeCharacterServer(raw: any, displayName: string) {
  const safe = raw && typeof raw === 'object' ? raw : {};
  return {
    name: displayName,
    avatarStyle: ALLOWED_AVATARS.has(safe.avatarStyle) ? safe.avatarStyle : 'adventurer',
    skinTone: ALLOWED_SKIN_TONES.has(safe.skinTone) ? safe.skinTone : 'medium',
    hairStyle: ALLOWED_HAIR_STYLES.has(safe.hairStyle) ? safe.hairStyle : 'short',
    hairColor: ALLOWED_HAIR_COLORS.has(safe.hairColor) ? safe.hairColor : 'brown',
    outfit: ALLOWED_OUTFITS.has(safe.outfit) ? safe.outfit : 'traveler',
    accessory: ALLOWED_ACCESSORIES.has(safe.accessory) ? safe.accessory : 'backpack'
  };
}

export function buildCanonicalStarterProgress(
  userId: string,
  email: string,
  displayName: string,
  rawProgress?: any
): Record<string, any> {
  const nowIso = new Date().toISOString();
  const todayStr = nowIso.split('T')[0];
  const rawChar = rawProgress?.profile?.character;
  return {
    stats: {
      coins: 250,
      xp: 0,
      level: 1,
      streak: 1,
      lastActiveDate: todayStr,
      lives: 3,
      maxLives: 3
    },
    profile: {
      id: userId,
      email,
      displayName,
      character: sanitizeCharacterServer(rawChar, displayName),
      createdAt: nowIso,
      isGuest: false,
      tutorialCompleted: Boolean(rawProgress?.profile?.tutorialCompleted ?? true),
      onboardingStep: 5
    },
    unlockedCityIds: ['madrid'],
    completedLevels: {},
    completedBosses: {},
    purchasedTranslations: [],
    purchasedVocabHints: [],
    rewardedQuestionFirstTries: [],
    rewardedDialogueIds: [],
    rewardedCityCompletionIds: [],
    incorrectQuestions: {},
    achievements: { first_steps: nowIso },
    completedStudyDays: [],
    festivalVisitedStalls: [],
    unlockedCosmetics: []
  };
}

function hydratePlayerProgressForResponse(
  rawProgress: any,
  userId: string,
  email: string,
  displayName: string
): Record<string, any> {
  const starter = buildCanonicalStarterProgress(userId, email, displayName, rawProgress);
  const safe = rawProgress && typeof rawProgress === 'object' && !Array.isArray(rawProgress) ? rawProgress : {};
  const safeStats = safe.stats && typeof safe.stats === 'object' && !Array.isArray(safe.stats) ? safe.stats : {};
  const safeProfile = safe.profile && typeof safe.profile === 'object' && !Array.isArray(safe.profile) ? safe.profile : {};

  return {
    ...starter,
    ...safe,
    stats: {
      ...starter.stats,
      ...safeStats
    },
    profile: {
      ...starter.profile,
      ...safeProfile,
      id: safeProfile.id || userId,
      email: safeProfile.email || email,
      displayName: safeProfile.displayName || displayName
    },
    unlockedCityIds: Array.isArray(safe.unlockedCityIds) && safe.unlockedCityIds.length > 0 ? safe.unlockedCityIds : starter.unlockedCityIds,
    completedLevels: safe.completedLevels && typeof safe.completedLevels === 'object' && !Array.isArray(safe.completedLevels) ? safe.completedLevels : {},
    completedBosses: safe.completedBosses && typeof safe.completedBosses === 'object' && !Array.isArray(safe.completedBosses) ? safe.completedBosses : {},
    purchasedTranslations: Array.isArray(safe.purchasedTranslations) ? safe.purchasedTranslations : [],
    purchasedVocabHints: Array.isArray(safe.purchasedVocabHints) ? safe.purchasedVocabHints : [],
    rewardedQuestionFirstTries: Array.isArray(safe.rewardedQuestionFirstTries) ? safe.rewardedQuestionFirstTries : [],
    rewardedDialogueIds: Array.isArray(safe.rewardedDialogueIds) ? safe.rewardedDialogueIds : [],
    rewardedCityCompletionIds: Array.isArray(safe.rewardedCityCompletionIds) ? safe.rewardedCityCompletionIds : [],
    incorrectQuestions: safe.incorrectQuestions && typeof safe.incorrectQuestions === 'object' && !Array.isArray(safe.incorrectQuestions) ? safe.incorrectQuestions : {},
    achievements: safe.achievements && typeof safe.achievements === 'object' && !Array.isArray(safe.achievements) ? safe.achievements : starter.achievements,
    completedStudyDays: Array.isArray(safe.completedStudyDays) ? safe.completedStudyDays : [],
    festivalVisitedStalls: Array.isArray(safe.festivalVisitedStalls) ? safe.festivalVisitedStalls : [],
    unlockedCosmetics: Array.isArray(safe.unlockedCosmetics) ? safe.unlockedCosmetics : []
  };
}

function hasForgedInitialProgress(rawProgress: any): string | null {
  if (!rawProgress || typeof rawProgress !== 'object' || Array.isArray(rawProgress)) {
    return null;
  }
  const stats = rawProgress.stats;
  if (stats && typeof stats === 'object') {
    if (typeof stats.xp === 'number' && stats.xp > 0) return 'Starter XP cannot exceed 0 on registration.';
    if (typeof stats.coins === 'number' && stats.coins > 250) return 'Starter coins cannot exceed 250 on registration.';
    if (typeof stats.level === 'number' && stats.level > 1) return 'Starter level cannot exceed 1 on registration.';
    if (typeof stats.streak === 'number' && stats.streak > 1) return 'Starter streak cannot exceed 1 on registration.';
  }
  if (Array.isArray(rawProgress.unlockedCityIds)) {
    const extraCities = rawProgress.unlockedCityIds.filter((c: any) => c !== 'madrid');
    if (extraCities.length > 0) return 'Only madrid can be unlocked at registration.';
  }
  if (rawProgress.completedLevels && Object.keys(rawProgress.completedLevels).length > 0) {
    return 'Cannot pre-populate completedLevels on registration.';
  }
  if (rawProgress.completedBosses && Object.keys(rawProgress.completedBosses).length > 0) {
    return 'Cannot pre-populate completedBosses on registration.';
  }
  if (Array.isArray(rawProgress.rewardedQuestionFirstTries) && rawProgress.rewardedQuestionFirstTries.length > 0) {
    return 'Cannot pre-populate rewarded questions on registration.';
  }
  if (Array.isArray(rawProgress.rewardedCityCompletionIds) && rawProgress.rewardedCityCompletionIds.length > 0) {
    return 'Cannot pre-populate rewarded cities on registration.';
  }
  if (rawProgress.finalAssessmentCompleted) {
    return 'Cannot pre-populate final assessment on registration.';
  }
  return null;
}

function sanitizeIdList(arr: any, maxLen: number, itemPattern: RegExp): string[] {
  if (!Array.isArray(arr)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    if (typeof item !== 'string') continue;
    const clean = item.trim();
    if (!clean || clean.length > 80 || !itemPattern.test(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxLen) break;
  }
  return out;
}

function recomputeUnlockedCitiesServer(
  completedLevels: Record<string, any>,
  completedBosses: Record<string, { passed?: boolean; scorePercent?: number }>
): string[] {
  const unlocked = ['madrid'];
  for (let i = 0; i < CANONICAL_CITY_ORDER.length - 1; i++) {
    const cityId = CANONICAL_CITY_ORDER[i];
    if (!unlocked.includes(cityId)) break;
    const levelsDone = Array.from({ length: 10 }, (_, idx) => `${cityId}-${idx + 1}`).every(
      lvlId => Boolean(completedLevels[lvlId])
    );
    const boss = completedBosses[cityId];
    const bossPassed = Boolean(boss && boss.passed === true && Number(boss.scorePercent ?? 0) >= 80);
    if (levelsDone && bossPassed) {
      unlocked.push(CANONICAL_CITY_ORDER[i + 1]);
    } else {
      break;
    }
  }
  return unlocked;
}

// Bookmarks are display state only. They never grant stars, unlocks or XP.
function sanitizeLessonCheckpoints(raw: unknown, unlocked: string[]) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const checkpoints: Record<string, { questionIds: string[]; answered: number; firstTries: number; retry: boolean }> = {};
  for (const [key, entry] of Object.entries(raw)) {
    if (!VALID_LEVEL_SET.has(key) || !unlocked.includes(key.slice(0, key.lastIndexOf('-'))) || !entry) continue;
    const { questionIds, answered, firstTries, retry } = entry;
    if (!Array.isArray(questionIds) || questionIds.length < 1 || questionIds.length > 200 ||
        !questionIds.every(id => typeof id === 'string' && id.length > 0 && id.length <= 128) ||
        !Number.isInteger(answered) || answered < 0 || answered > questionIds.length ||
        !Number.isInteger(firstTries) || firstTries < 0 || firstTries > answered ||
        typeof retry !== 'boolean' || (retry && answered === questionIds.length)) continue;
    checkpoints[key] = { questionIds, answered, firstTries, retry };
  }
  return checkpoints;
}

function sanitizeBossCheckpoints(raw: unknown, unlocked: string[], levels: Record<string, unknown>, bosses: Record<string, any>) {
  const checkpoints: Record<string, { missionId: string; answers: { id: string; answer: string }[] }> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return checkpoints;
  for (const [city, entry] of Object.entries(raw)) {
    if (!VALID_CITY_SET.has(city) || !unlocked.includes(city) || !entry) continue;
    if (!bosses[city]?.passed && !Array.from({ length: 10 }, (_, i) => levels[city + '-' + (i + 1)]).every(Boolean)) continue;
    const { missionId, answers } = entry;
    if (typeof missionId !== 'string' || !missionId.trim() || missionId.length > 128 ||
        !Array.isArray(answers) || !answers.length || answers.length > 50 ||
        !answers.every(a => typeof a?.id === 'string' && a.id.trim() && a.id.length <= 128 &&
          typeof a.answer === 'string' && a.answer.trim() && a.answer.length <= 2000) ||
        new Set(answers.map(a => a.id)).size !== answers.length) continue;
    checkpoints[city] = { missionId, answers: answers.map(({ id, answer }) => ({ id, answer })) };
  }
  return checkpoints;
}

function eventTime(value: unknown) {
  return typeof value === 'string' && value.length <= 40 ? Date.parse(value) || 0 : 0;
}

function latestCompletion(previous: any, next: any) {
  return eventTime(next.completedAt) > eventTime(previous?.completedAt)
    ? next.completedAt : previous?.completedAt || new Date().toISOString();
}

// Completion identifies the attempt. An older tab cannot erase a newer draft or revive a finished one.
function mergeDrafts<T>(
  previous: Record<string, T>, incoming: Record<string, T>,
  previousResults: Record<string, any>, incomingResults: Record<string, any>,
  keepPrevious: (saved: T, next: T) => boolean
) {
  const merged = { ...previous };
  for (const key of new Set([...Object.keys(previous), ...Object.keys(incoming)])) {
    const before = previousResults[key], after = incomingResults[key];
    const delta = eventTime(after?.completedAt) - eventTime(before?.completedAt);
    if (before && (!after || delta < 0)) continue;
    if (after && (!before || delta > 0)) delete merged[key];
    if (incoming[key] && (!merged[key] || !keepPrevious(merged[key], incoming[key]))) merged[key] = incoming[key];
  }
  return merged;
}

function mergeNotebook(previous: unknown, incoming: unknown) {
  const entries = new Map<string, any>();
  for (const source of [previous, incoming]) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) continue;
    for (const [id, record] of Object.entries(source)) {
      if (!record || typeof record !== 'object' || record.questionId !== id) continue;
      const saved = entries.get(id);
      const delta = eventTime(record.lastFailedAt) - eventTime(saved?.lastFailedAt);
      if (!saved || delta > 0 || (delta === 0 && (record.failCount > saved.failCount ||
          (record.failCount === saved.failCount && record.mastered && !saved.mastered)))) entries.set(id, record);
    }
  }
  return Object.fromEntries(entries);
}

export function validateAndReconcileServerProgress(
  existingRaw: any,
  incomingRaw: any
): { ok: true; progress: Record<string, any> } | { ok: false; error: string } {
  if (!incomingRaw || typeof incomingRaw !== 'object' || Array.isArray(incomingRaw)) {
    return { ok: false, error: 'Invalid progress object.' };
  }

  const prev = existingRaw && typeof existingRaw === 'object' && !Array.isArray(existingRaw) ? existingRaw : {};
  const prevStats = prev.stats && typeof prev.stats === 'object' ? prev.stats : {};
  const inStats = incomingRaw.stats && typeof incomingRaw.stats === 'object' ? incomingRaw.stats : {};

  // 1. Validate & merge completedLevels from prev + incoming (server owns validity)
  const prevCompletedLevels: Record<string, any> =
    prev.completedLevels && typeof prev.completedLevels === 'object' && !Array.isArray(prev.completedLevels)
      ? prev.completedLevels
      : {};
  const prevCompletedBosses: Record<string, any> =
    prev.completedBosses && typeof prev.completedBosses === 'object' && !Array.isArray(prev.completedBosses)
      ? prev.completedBosses
      : {};

  const prevUnlocked = recomputeUnlockedCitiesServer(prevCompletedLevels, prevCompletedBosses);
  const prevUnlockedSet = new Set(prevUnlocked);

  const inCompletedLevels: Record<string, any> =
    incomingRaw.completedLevels && typeof incomingRaw.completedLevels === 'object' && !Array.isArray(incomingRaw.completedLevels)
      ? incomingRaw.completedLevels
      : {};

  const mergedCompletedLevels: Record<string, any> = {};
  // Retain verified prior level completions
  for (const [lvlId, rec] of Object.entries(prevCompletedLevels)) {
    if (VALID_LEVEL_SET.has(lvlId) && rec && typeof rec === 'object') {
      mergedCompletedLevels[lvlId] = rec;
    }
  }

  let newLevelsAdded = 0;
  for (const [lvlId, rawRec] of Object.entries(inCompletedLevels)) {
    if (!VALID_LEVEL_SET.has(lvlId)) {
      return { ok: false, error: `Invalid level identifier rejected: ${lvlId}` };
    }
    if (!rawRec || typeof rawRec !== 'object' || Array.isArray(rawRec)) {
      return { ok: false, error: `Invalid level completion payload for ${lvlId}` };
    }
    const scorePercent = Number((rawRec as any).scorePercent);
    if (!Number.isFinite(scorePercent) || scorePercent < 0 || scorePercent > 100) {
      return { ok: false, error: `Invalid scorePercent for ${lvlId}` };
    }
    const cityId = lvlId.replace(/-\d+$/, '');
    const isNewLevel = !prevCompletedLevels[lvlId];
    if (isNewLevel) {
      if (!prevUnlockedSet.has(cityId)) {
        return { ok: false, error: `Unauthorized completion: city '${cityId}' is not unlocked.` };
      }
      newLevelsAdded += 1;
      if (newLevelsAdded > 4) {
        return { ok: false, error: 'Suspicious progression spike: too many new completed levels in one update.' };
      }
    }
    const existingRec = prevCompletedLevels[lvlId];
    const bestScore = Math.max(scorePercent, Number(existingRec?.scorePercent ?? 0));
    const computedStars = bestScore >= 90 ? 3 : bestScore >= 70 ? 2 : 1;
    mergedCompletedLevels[lvlId] = {
      stars: computedStars,
      scorePercent: bestScore,
      firstTryPerfect: Boolean((rawRec as any).firstTryPerfect || existingRec?.firstTryPerfect),
      completedAt: latestCompletion(existingRec, rawRec)
    };
  }

  // 2. Validate & merge completedBosses
  const inCompletedBosses: Record<string, any> =
    incomingRaw.completedBosses && typeof incomingRaw.completedBosses === 'object' && !Array.isArray(incomingRaw.completedBosses)
      ? incomingRaw.completedBosses
      : {};

  const mergedCompletedBosses: Record<string, any> = {};
  for (const [cityId, rec] of Object.entries(prevCompletedBosses)) {
    if (VALID_CITY_SET.has(cityId) && rec && typeof rec === 'object') {
      mergedCompletedBosses[cityId] = rec;
    }
  }

  let newPassedBosses = 0;
  for (const [cityId, rawBoss] of Object.entries(inCompletedBosses)) {
    if (!VALID_CITY_SET.has(cityId)) {
      return { ok: false, error: `Invalid city boss identifier rejected: ${cityId}` };
    }
    if (!rawBoss || typeof rawBoss !== 'object' || Array.isArray(rawBoss)) {
      return { ok: false, error: `Invalid boss completion payload for ${cityId}` };
    }
    const scorePercent = Number((rawBoss as any).scorePercent);
    if (!Number.isFinite(scorePercent) || scorePercent < 0 || scorePercent > 100) {
      return { ok: false, error: `Invalid boss scorePercent for ${cityId}` };
    }
    const existingBoss = prevCompletedBosses[cityId];
    const bestScore = Math.max(scorePercent, Number(existingBoss?.scorePercent ?? 0));
    const passed = bestScore >= 80 || Boolean(existingBoss?.passed);

    if (!existingBoss?.passed && passed) {
      if (!prevUnlockedSet.has(cityId)) {
        return { ok: false, error: `Unauthorized boss completion: city '${cityId}' is locked.` };
      }
      const allTenDone = Array.from({ length: 10 }, (_, idx) => `${cityId}-${idx + 1}`).every(
        id => Boolean(mergedCompletedLevels[id])
      );
      if (!allTenDone) {
        return { ok: false, error: `All 10 levels in '${cityId}' must be completed before passing the boss.` };
      }
      newPassedBosses += 1;
      if (newPassedBosses > 1) {
        return { ok: false, error: 'Suspicious progression spike: cannot pass multiple new city bosses at once.' };
      }
    }

    mergedCompletedBosses[cityId] = {
      scorePercent: bestScore,
      passed,
      completedAt: latestCompletion(existingBoss, rawBoss)
    };
  }

  // 3. Authoritatively recompute unlockedCityIds and reject forged unlocks
  const computedUnlocked = recomputeUnlockedCitiesServer(mergedCompletedLevels, mergedCompletedBosses);
  const computedUnlockedSet = new Set(computedUnlocked);
  if (Array.isArray(incomingRaw.unlockedCityIds)) {
    for (const c of incomingRaw.unlockedCityIds) {
      if (typeof c !== 'string' || !computedUnlockedSet.has(c)) {
        return { ok: false, error: `Unauthorized city unlock rejected: '${String(c)}'.` };
      }
    }
  }

  // 4. Validate reward tracker lists
  const prevQ = sanitizeIdList(prev.rewardedQuestionFirstTries, 3000, /^[a-zA-Z0-9_-]{2,64}$/);
  const inQ = sanitizeIdList(incomingRaw.rewardedQuestionFirstTries, 3000, /^[a-zA-Z0-9_-]{2,64}$/);
  const mergedQ = Array.from(new Set([...prevQ, ...inQ]));
  const newQuestionsCount = mergedQ.length - prevQ.length;
  if (newQuestionsCount > 20) {
    return { ok: false, error: 'Too many newly rewarded questions in one update.' };
  }
  const maxQuestionCapacity =
    25 + Object.keys(mergedCompletedLevels).length * 12 + Object.keys(mergedCompletedBosses).length * 15;
  if (mergedQ.length > maxQuestionCapacity && newQuestionsCount > 0) {
    return { ok: false, error: 'Rewarded question count exceeds completed level capacity.' };
  }

  const prevDialogues = sanitizeIdList(prev.rewardedDialogueIds, 500, /^[a-zA-Z0-9_-]{2,64}$/);
  const inDialogues = sanitizeIdList(incomingRaw.rewardedDialogueIds, 500, /^[a-zA-Z0-9_-]{2,64}$/);
  const mergedDialogues = Array.from(new Set([...prevDialogues, ...inDialogues]));
  const newDialoguesCount = mergedDialogues.length - prevDialogues.length;
  if (newDialoguesCount > 8) {
    return { ok: false, error: 'Too many newly rewarded dialogues in one update.' };
  }

  const prevCityRewards = sanitizeIdList(prev.rewardedCityCompletionIds, 15, /^[a-z-]{3,32}$/);
  const inCityRewards = sanitizeIdList(incomingRaw.rewardedCityCompletionIds, 15, /^[a-z-]{3,32}$/);
  for (const cid of inCityRewards) {
    const bossPassed = Boolean(mergedCompletedBosses[cid]?.passed);
    const levelsDone = Array.from({ length: 10 }, (_, idx) => `${cid}-${idx + 1}`).every(
      id => Boolean(mergedCompletedLevels[id])
    );
    if (!bossPassed || !levelsDone) {
      return { ok: false, error: `Unauthorized city completion bonus claim for '${cid}'.` };
    }
  }
  const mergedCityRewards = Array.from(new Set([...prevCityRewards, ...inCityRewards]));
  const newCitiesRewarded = mergedCityRewards.length - prevCityRewards.length;

  const prevStalls = sanitizeIdList(prev.festivalVisitedStalls, 6, /^[a-zA-Z0-9_-]{2,48}$/);
  const inStalls = sanitizeIdList(incomingRaw.festivalVisitedStalls, 6, /^[a-zA-Z0-9_-]{2,48}$/);
  const mergedStalls = Array.from(new Set([...prevStalls, ...inStalls])).slice(0, 6);
  const newStallsCount = mergedStalls.length - prevStalls.length;

  const prevStudyDays = Array.isArray(prev.completedStudyDays)
    ? prev.completedStudyDays.filter((n: any) => Number.isInteger(n) && n >= 1 && n <= 30)
    : [];
  const inStudyDays = Array.isArray(incomingRaw.completedStudyDays)
    ? incomingRaw.completedStudyDays.filter((n: any) => Number.isInteger(n) && n >= 1 && n <= 30)
    : [];
  const mergedStudyDays = Array.from(new Set([...prevStudyDays, ...inStudyDays])).slice(0, 30);
  const newStudyDaysCount = mergedStudyDays.length - prevStudyDays.length;
  if (newStudyDaysCount > 3) {
    return { ok: false, error: 'Suspicious study day jump rejected.' };
  }

  // Final assessment (once)
  let mergedFinalAssessment = prev.finalAssessmentCompleted || undefined;
  let newFinalBonusXp = 0;
  let newFinalBonusCoins = 0;
  if (incomingRaw.finalAssessmentCompleted && typeof incomingRaw.finalAssessmentCompleted === 'object') {
    const fa = incomingRaw.finalAssessmentCompleted;
    const scorePercent = Number(fa.scorePercent);
    if (!Number.isFinite(scorePercent) || scorePercent < 0 || scorePercent > 100) {
      return { ok: false, error: 'Invalid final assessment score.' };
    }
    const passed = scorePercent >= 70;
    if (!prev.finalAssessmentCompleted) {
      newFinalBonusXp = passed ? 500 : 100;
      newFinalBonusCoins = passed ? 1000 : 100;
    }
    mergedFinalAssessment = {
      scorePercent: Math.max(scorePercent, Number(prev.finalAssessmentCompleted?.scorePercent ?? 0)),
      passed: Boolean(prev.finalAssessmentCompleted?.passed || passed),
      completedAt:
        typeof fa.completedAt === 'string' && fa.completedAt.length <= 40
          ? fa.completedAt
          : prev.finalAssessmentCompleted?.completedAt || new Date().toISOString(),
      certificateId:
        typeof prev.finalAssessmentCompleted?.certificateId === 'string'
          ? prev.finalAssessmentCompleted.certificateId
          : typeof fa.certificateId === 'string' && fa.certificateId.length <= 40
          ? fa.certificateId
          : `AE-A1-${Date.now().toString(36).toUpperCase()}`
    };
  }

  // 5. Validate stats (XP, coins, level, streak, lives) with bounded deltas & totals
  const rawXp = inStats.xp !== undefined ? Number(inStats.xp) : Number(prevStats.xp ?? 0);
  const rawCoins = inStats.coins !== undefined ? Number(inStats.coins) : Number(prevStats.coins ?? 250);
  if (!Number.isFinite(rawXp) || rawXp < 0 || rawXp > 200000) {
    return { ok: false, error: 'Invalid or out-of-range XP value rejected.' };
  }
  if (!Number.isFinite(rawCoins) || rawCoins < 0 || rawCoins > 300000) {
    return { ok: false, error: 'Invalid or out-of-range coins value rejected.' };
  }

  const prevXp = Math.max(0, Number(prevStats.xp ?? 0));
  const prevCoins = Math.max(0, Number(prevStats.coins ?? 250));

  const xpDelta = rawXp - prevXp;
  const maxStepXpDelta =
    newQuestionsCount * 15 +
    newLevelsAdded * 50 +
    newDialoguesCount * 40 +
    newPassedBosses * 200 +
    newStallsCount * 50 +
    newStudyDaysCount * 30 +
    newFinalBonusXp +
    250; // bounded practice / mistake mastery XP buffer

  if (xpDelta > maxStepXpDelta) {
    return { ok: false, error: 'Forged XP gain rejected: exceeds verified learning activity.' };
  }

  const prevBaselineXpMax =
    prevQ.length * 15 +
    Object.keys(prevCompletedLevels).length * 50 +
    prevDialogues.length * 40 +
    Object.values(prevCompletedBosses).filter((b: any) => b?.passed).length * 200 +
    prevStalls.length * 50 +
    prevStudyDays.length * 30 +
    (prev.finalAssessmentCompleted ? (prev.finalAssessmentCompleted.passed ? 500 : 100) : 0) +
    Math.max(300, Object.keys(prevCompletedLevels).length * 150);
  const legacyXpOffset = Math.max(0, prevXp - prevBaselineXpMax);

  const currVerifiedXpMax =
    mergedQ.length * 15 +
    Object.keys(mergedCompletedLevels).length * 50 +
    mergedDialogues.length * 40 +
    Object.values(mergedCompletedBosses).filter((b: any) => b?.passed).length * 200 +
    mergedStalls.length * 50 +
    mergedStudyDays.length * 30 +
    (mergedFinalAssessment ? (mergedFinalAssessment.passed ? 500 : 100) : 0) +
    Math.max(300, Object.keys(mergedCompletedLevels).length * 150) +
    legacyXpOffset;

  if (rawXp > currVerifiedXpMax) {
    return { ok: false, error: 'Forged cumulative XP value rejected.' };
  }

  const validXp = Math.max(prevXp, Math.round(rawXp));
  const computedLevel = Math.floor(validXp / 300) + 1;
  if (inStats.level !== undefined && Number.isFinite(Number(inStats.level)) && Number(inStats.level) > computedLevel) {
    return { ok: false, error: 'Forged player level rejected: level is computed from XP.' };
  }

  const coinsDelta = rawCoins - prevCoins;
  const maxStepCoinsDelta =
    newQuestionsCount * 100 +
    newDialoguesCount * 250 +
    newCitiesRewarded * 500 +
    newStallsCount * 250 +
    newStudyDaysCount * 50 +
    newFinalBonusCoins +
    300; // bounded festival mini-game buffer

  if (coinsDelta > maxStepCoinsDelta) {
    return { ok: false, error: 'Forged coin increase rejected: exceeds verified activity rewards.' };
  }

  const prevBaselineCoinsMax =
    250 +
    prevQ.length * 100 +
    prevDialogues.length * 250 +
    prevCityRewards.length * 500 +
    prevStalls.length * 250 +
    prevStudyDays.length * 50 +
    (prev.finalAssessmentCompleted ? (prev.finalAssessmentCompleted.passed ? 1000 : 100) : 0) +
    Math.min(2000, prevUnlocked.length * 300);
  const legacyCoinsOffset = Math.max(0, prevCoins - prevBaselineCoinsMax);

  const currVerifiedCoinsMax =
    250 +
    mergedQ.length * 100 +
    mergedDialogues.length * 250 +
    mergedCityRewards.length * 500 +
    mergedStalls.length * 250 +
    mergedStudyDays.length * 50 +
    (mergedFinalAssessment ? (mergedFinalAssessment.passed ? 1000 : 100) : 0) +
    Math.min(2000, computedUnlocked.length * 300) +
    legacyCoinsOffset;

  if (rawCoins > currVerifiedCoinsMax) {
    return { ok: false, error: 'Forged cumulative coin balance rejected.' };
  }

  const prevStreak = Math.max(1, Number(prevStats.streak ?? 1));
  const rawStreak = inStats.streak !== undefined ? Math.round(Number(inStats.streak)) : prevStreak;
  if (!Number.isFinite(rawStreak) || rawStreak < 1 || rawStreak - prevStreak > 1) {
    return { ok: false, error: 'Invalid streak manipulation rejected.' };
  }

  const rawLives = inStats.lives !== undefined ? Math.round(Number(inStats.lives)) : Number(prevStats.lives ?? 3);
  const validLives = Math.max(0, Math.min(3, Number.isFinite(rawLives) ? rawLives : 3));

  const validPurchasedTranslations = sanitizeIdList(incomingRaw.purchasedTranslations, 3000, /^[a-zA-Z0-9_-]{2,64}$/);
  const validPurchasedVocabHints = sanitizeIdList(incomingRaw.purchasedVocabHints, 3000, /^[a-zA-Z0-9_-]{2,64}$/);
  const validCosmetics = sanitizeIdList(incomingRaw.unlockedCosmetics, 100, /^[a-zA-Z0-9_-]{2,48}$/);

  const prevProfile = prev.profile && typeof prev.profile === 'object' ? prev.profile : {};
  const inProfile = incomingRaw.profile && typeof incomingRaw.profile === 'object' ? incomingRaw.profile : {};
  const safeDisplayName =
    typeof inProfile.displayName === 'string' && inProfile.displayName.trim()
      ? inProfile.displayName.trim().slice(0, 50)
      : prevProfile.displayName || 'Viajero';

  const sanitized: Record<string, any> = {
    stats: {
      coins: Math.max(0, Math.round(rawCoins)),
      xp: validXp,
      level: computedLevel,
      streak: Math.max(prevStreak, rawStreak),
      lastActiveDate:
        typeof inStats.lastActiveDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(inStats.lastActiveDate)
          ? inStats.lastActiveDate
          : prevStats.lastActiveDate || new Date().toISOString().split('T')[0],
      lives: validLives,
      maxLives: 3,
      ...(validLives < 3 && typeof inStats.lastLifeLostAt === 'string' && inStats.lastLifeLostAt.length <= 40
        ? { lastLifeLostAt: inStats.lastLifeLostAt }
        : {})
    },
    profile: {
      ...prevProfile,
      id: prevProfile.id || '',
      email: prevProfile.email || '',
      displayName: safeDisplayName,
      character: sanitizeCharacterServer(inProfile.character || prevProfile.character, safeDisplayName),
      isGuest: false,
      tutorialCompleted: Boolean(inProfile.tutorialCompleted ?? prevProfile.tutorialCompleted ?? true),
      onboardingStep: 5
    },
    unlockedCityIds: computedUnlocked,
    completedLevels: mergedCompletedLevels,
    lessonCheckpoints: mergeDrafts(
      sanitizeLessonCheckpoints(prev.lessonCheckpoints, computedUnlocked),
      sanitizeLessonCheckpoints(incomingRaw.lessonCheckpoints, computedUnlocked),
      prevCompletedLevels, inCompletedLevels,
      (a, b) => JSON.stringify(a.questionIds) === JSON.stringify(b.questionIds) &&
        (a.answered > b.answered || (a.answered === b.answered && a.retry))
    ),
    bossCheckpoints: mergeDrafts(
      sanitizeBossCheckpoints(prev.bossCheckpoints, computedUnlocked, mergedCompletedLevels, mergedCompletedBosses),
      sanitizeBossCheckpoints(incomingRaw.bossCheckpoints, computedUnlocked, mergedCompletedLevels, mergedCompletedBosses),
      prevCompletedBosses, inCompletedBosses,
      (a, b) => a.missionId === b.missionId && a.answers.length >= b.answers.length &&
        b.answers.every((answer, index) => answer.id === a.answers[index].id)
    ),
    completedBosses: mergedCompletedBosses,
    purchasedTranslations: validPurchasedTranslations,
    purchasedVocabHints: validPurchasedVocabHints,
    rewardedQuestionFirstTries: mergedQ,
    rewardedDialogueIds: mergedDialogues,
    rewardedCityCompletionIds: mergedCityRewards,
    incorrectQuestions: mergeNotebook(prev.incorrectQuestions, incomingRaw.incorrectQuestions),
    achievements:
      incomingRaw.achievements && typeof incomingRaw.achievements === 'object' && !Array.isArray(incomingRaw.achievements)
        ? incomingRaw.achievements
        : prev.achievements || {},
    completedStudyDays: mergedStudyDays,
    festivalVisitedStalls: mergedStalls,
    unlockedCosmetics: validCosmetics,
    ...(mergedFinalAssessment ? { finalAssessmentCompleted: mergedFinalAssessment } : {})
  };

  return { ok: true, progress: sanitized };
}

async function clearLoginFailure(url: string, serviceKey: string, key: string): Promise<void> {
  if (!url || !serviceKey) return;
  try {
    await fetch(
      `${url}/rest/v1/gemini_rate_limits?user_id=eq.${encodeURIComponent(key)}&api_name=eq.player_login`,
      {
        method: 'DELETE',
        headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` }
      }
    );
  } catch {
    // Non-blocking
  }
}

export async function verifyPlayerCredentialsOnServer(
  url: string,
  serviceKey: string,
  emailRaw: string,
  passwordRaw: string
): Promise<{ valid: boolean; user?: { id: string; email: string; displayName: string; role: string; createdAt: string; lastLoginAt: string }; progress?: any; needsRehash?: boolean; rowPasswordHash?: string }> {
  const normEmail = String(emailRaw || '').trim().toLowerCase();
  const cleanPass = String(passwordRaw || '').trim();
  if (!normEmail || !cleanPass || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normEmail)) {
    return { valid: false };
  }

  const res = await fetch(
    `${url}/rest/v1/player_progress?email=eq.${encodeURIComponent(normEmail)}&select=id,email,display_name,password_hash,role,progress,created_at,updated_at`,
    {
      headers: {
        'apikey': serviceKey,
        'Authorization': `Bearer ${serviceKey}`
      }
    }
  );
  if (!res.ok) return { valid: false };
  const rows = await res.json().catch(() => []);
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row || !row.password_hash) {
    return { valid: false };
  }

  const check = await verifyPasswordServer(cleanPass, row.password_hash);
  if (!check.valid) {
    return { valid: false };
  }

  return {
    valid: true,
    needsRehash: check.needsRehash,
    rowPasswordHash: row.password_hash,
    user: {
      id: String(row.id),
      email: String(row.email).trim().toLowerCase(),
      displayName: String(row.display_name || normEmail.split('@')[0] || 'Aventurero'),
      role: String(row.role || 'user'),
      createdAt: String(row.created_at || new Date().toISOString()),
      lastLoginAt: String(row.updated_at || new Date().toISOString())
    },
    progress: row.progress
  };
}

function sanitizeJsonBody(rawBody: any): any {
  if (typeof rawBody === 'string') {
    return JSON.parse(rawBody, (k, v) =>
      k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v
    );
  }
  return rawBody;
}

export default async function handler(req: any, res: any) {
  try {
    applyAdminCors(req, res, 'GET, POST, PUT, OPTIONS');
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const { url, serviceKey } = getSupabaseServerEnv();

    // 1. GET /api/player?health=1 — RLS-safe diagnostic connectivity probe (no rows, no secrets exposed)
    //    GET /api/player — Restore verified session from HttpOnly cookie (never trusts localStorage)
    if (req.method === 'GET') {
      const isHealthCheck =
        req.query?.health === '1' ||
        (typeof req.url === 'string' && /[?&]health=1\b/.test(req.url));

      if (isHealthCheck) {
        if (!url || !serviceKey) {
          return res.status(503).json({
            success: false,
            tableReady: false,
            message: 'La configuración de base de datos del servidor no está disponible.'
          });
        }
        const start = Date.now();
        try {
          const pingRes = await fetch(
            `${url}/rest/v1/player_progress?select=id&limit=1`,
            { headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` } }
          );
          const latencyMs = Math.max(1, Date.now() - start);
          if (!pingRes.ok) {
            const errJson: any = await pingRes.json().catch(() => ({}));
            const code = String(errJson?.code || '');
            if (code === '42P01' || String(errJson?.message || '').includes('does not exist')) {
              return res.status(200).json({
                success: true,
                tableReady: false,
                latencyMs,
                message: 'Conexión segura establecida, pero la tabla player_progress aún no ha sido creada.'
              });
            }
            return res.status(502).json({
              success: false,
              tableReady: false,
              latencyMs,
              message: 'No se pudo verificar el estado de la base de datos en este momento.'
            });
          }
          return res.status(200).json({
            success: true,
            tableReady: true,
            latencyMs,
            message: '¡Conexión segura con Supabase verificada en el servidor!'
          });
        } catch {
          return res.status(502).json({
            success: false,
            tableReady: false,
            message: 'Error de red al verificar el estado de Supabase.'
          });
        }
      }

      const session = extractPlayerSession(req);
      if (!session) {
        return res.status(401).json({ authenticated: false, error: 'Not authenticated.' });
      }
      if (!url || !serviceKey) {
        return res.status(503).json({ authenticated: false, error: 'Database configuration missing on server.' });
      }

      const dbRes = await fetch(
        `${url}/rest/v1/player_progress?email=eq.${encodeURIComponent(session.email)}&select=id,email,display_name,progress,created_at,updated_at`,
        { headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` } }
      );
      if (!dbRes.ok) {
        return res.status(502).json({ authenticated: false, error: 'Failed to load player profile.' });
      }
      const rows = await dbRes.json().catch(() => null);
      if (!Array.isArray(rows) || (rows.length && !rows[0]?.email)) {
        return res.status(502).json({ error: 'Incomplete player response.' });
      }
      const row = rows[0];
      if (!row) {
        clearPlayerSessionCookie(res);
        return res.status(401).json({ authenticated: false, error: 'Session no longer valid.' });
      }

      return res.status(200).json({
        authenticated: true,
        user: {
          id: row.id,
          email: row.email,
          displayName: row.display_name || session.displayName,
          createdAt: row.created_at,
          lastLoginAt: row.updated_at
        },
        progress: hydratePlayerProgressForResponse(
          row.progress,
          String(row.id),
          String(row.email).trim().toLowerCase(),
          String(row.display_name || session.displayName || 'Aventurero')
        )
      });
    }

    // 2. PUT /api/player — Save progress ONLY for verified cookie identity with server reconciliation
    if (req.method === 'PUT') {
      const session = extractPlayerSession(req);
      if (!session) {
        return res.status(401).json({ success: false, error: 'Authentication required to save progress.' });
      }
      if (!url || !serviceKey) {
        return res.status(503).json({ success: false, error: 'Database configuration missing on server.' });
      }

      let body: any;
      try {
        body = sanitizeJsonBody(req.body);
      } catch {
        return res.status(400).json({ success: false, error: 'Invalid JSON payload.' });
      }

      if (!body || typeof body !== 'object' || !body.progress || typeof body.progress !== 'object') {
        return res.status(400).json({ success: false, error: 'Invalid progress payload.' });
      }

      if (body.expectedEmail !== undefined && String(body.expectedEmail).trim().toLowerCase() !== session.email) {
        return res.status(409).json({ success: false, error: 'Your active account has changed. Please reload.' });
      }

      const saveRl = await checkActionRateLimitDb({
        supabaseUrl: url,
        serviceKey,
        bucketKey: `save:${session.email}`,
        apiName: 'player_save',
        maxRequests: 45,
        windowSeconds: 60
      });
      if (!saveRl.ok) {
        return res.status(503).json({ success: false, error: 'Rate limit verification unavailable.' });
      }
      if (!saveRl.allowed) {
        res.setHeader('Retry-After', String(saveRl.resetInSeconds));
        return res.status(429).json({ success: false, error: 'Too many progress updates. Please wait briefly.' });
      }

      // A simultaneous save on another device must be merged again against the winning row.
      for (let attempt = 0; attempt < 3; attempt++) {
        const existingRes = await fetch(
          `${url}/rest/v1/player_progress?email=eq.${encodeURIComponent(session.email)}&select=id,email,display_name,progress,updated_at`,
          { headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` } }
        );
        if (!existingRes.ok) {
          return res.status(502).json({ success: false, error: 'Failed to load current progress state.' });
        }
        const existingRows = await existingRes.json().catch(() => null);
        if (!Array.isArray(existingRows)) return res.status(502).json({ error: 'Incomplete player response.' });
        const existingRow = existingRows[0];
        if (!existingRow) {
          return res.status(401).json({ success: false, error: 'Player account not found.' });
        }

        const validation = validateAndReconcileServerProgress(existingRow.progress, body.progress);
        if (!validation.ok) {
          return res.status(400).json({ success: false, error: validation.error });
        }

        const updateFields: Record<string, any> = {
          progress: validation.progress,
          updated_at: new Date(Math.max(Date.now(), eventTime(existingRow.updated_at) + 1)).toISOString()
        };
        if (
          typeof body.displayName === 'string' &&
          body.displayName.trim().length > 0 &&
          body.displayName.trim() !== 'Viajero' &&
          body.displayName.trim() !== 'years'
        ) {
          updateFields.display_name = body.displayName.trim().slice(0, 50);
        }

        const version = existingRow.updated_at
          ? 'eq.' + encodeURIComponent(existingRow.updated_at) : 'is.null';
        const patchRes = await fetch(
          `${url}/rest/v1/player_progress?email=eq.${encodeURIComponent(session.email)}&updated_at=${version}&select=id`,
          {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              'apikey': serviceKey,
              'Authorization': `Bearer ${serviceKey}`,
              'Prefer': 'return=representation'
            },
            body: JSON.stringify(updateFields)
          }
        );

        if (!patchRes.ok) {
          return res.status(502).json({ success: false, error: 'Failed to save progress to database.' });
        }
        const changed = await patchRes.json().catch(() => null);
        if (!Array.isArray(changed)) return res.status(502).json({ error: 'Could not verify progress save.' });
        if (!changed.length) continue;
        return res.status(200).json({ success: true, progress: validation.progress });
      }
      return res.status(409).json({ success: false, error: 'Concurrent progress update. Please retry.' });
    }

    // 3. POST /api/player — login, register, reset_password, logout, save_progress
    if (req.method === 'POST') {
      const ct = String(req.headers?.['content-type'] || '').toLowerCase();
      if (ct && !ct.startsWith('application/json')) {
        return res.status(415).json({ error: 'Unsupported Media Type. Expected application/json.' });
      }

      let body: any;
      try {
        body = sanitizeJsonBody(req.body);
      } catch {
        return res.status(400).json({ error: 'Invalid JSON payload.' });
      }
      if (!body || typeof body !== 'object') {
        return res.status(400).json({ error: 'Invalid request body.' });
      }

      const action = String(body.action || '');

      if (action === 'logout') {
        clearPlayerSessionCookie(res);
        return res.status(200).json({ success: true });
      }

      if (!url || !serviceKey) {
        return res.status(503).json({ error: 'Authentication database is unavailable.' });
      }

      const ip = getClientIp(req);

      if (action === 'login') {
        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');
        if (!email || !password || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return res.status(400).json({ error: GENERIC_LOGIN_ERROR });
        }

        const emailKey = `login_fail:${email}`;
        const ipKey = `login_ip:${ip}`;
        const [emailLim, ipLim] = await Promise.all([
          checkActionRateLimitDb({
            supabaseUrl: url,
            serviceKey,
            bucketKey: emailKey,
            apiName: 'player_login',
            maxRequests: LOGIN_MAX_ATTEMPTS,
            windowSeconds: LOGIN_WINDOW_SECONDS
          }),
          checkActionRateLimitDb({
            supabaseUrl: url,
            serviceKey,
            bucketKey: ipKey,
            apiName: 'player_login_ip',
            maxRequests: 25,
            windowSeconds: LOGIN_WINDOW_SECONDS
          })
        ]);
        if (!emailLim.ok || !ipLim.ok) {
          return res.status(503).json({ error: 'Rate limit verification unavailable. Please try again shortly.' });
        }
        if (!emailLim.allowed || !ipLim.allowed) {
          const waitSec = Math.max(emailLim.resetInSeconds, ipLim.resetInSeconds);
          res.setHeader('Retry-After', String(waitSec));
          return res.status(429).json({
            error: `Too many failed login attempts. Access temporarily locked for ${Math.ceil(waitSec / 60)} min.`
          });
        }

        const verified = await verifyPlayerCredentialsOnServer(url, serviceKey, email, password);
        if (!verified.valid || !verified.user) {
          return res.status(401).json({ error: GENERIC_LOGIN_ERROR });
        }

        await clearLoginFailure(url, serviceKey, emailKey);

        // Transparently upgrade legacy password hashes to scrypt on successful student login
        if (verified.needsRehash && verified.user.role !== 'admin') {
          const upgradedHash = await hashPasswordServer(password);
          await fetch(
            `${url}/rest/v1/player_progress?email=eq.${encodeURIComponent(email)}`,
            {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                'apikey': serviceKey,
                'Authorization': `Bearer ${serviceKey}`,
                'Prefer': 'return=minimal'
              },
              body: JSON.stringify({ password_hash: upgradedHash, updated_at: new Date().toISOString() })
            }
          ).catch(() => {});
        }

        const now = Date.now();
        setPlayerSessionCookie(res, {
          kind: 'player-session',
          userId: verified.user.id,
          email: verified.user.email,
          displayName: verified.user.displayName,
          issuedAt: now,
          expiresAt: now + PLAYER_SESSION_TTL_MS
        });

        return res.status(200).json({
          authenticated: true,
          user: {
            id: verified.user.id,
            email: verified.user.email,
            displayName: verified.user.displayName,
            createdAt: verified.user.createdAt,
            lastLoginAt: new Date().toISOString()
          },
          progress: hydratePlayerProgressForResponse(
            verified.progress,
            verified.user.id,
            verified.user.email,
            verified.user.displayName
          )
        });
      }

      if (action === 'register') {
        const regLim = await checkActionRateLimitDb({
          supabaseUrl: url,
          serviceKey,
          bucketKey: `register_ip:${ip}`,
          apiName: 'player_register',
          maxRequests: 10,
          windowSeconds: 900
        });
        if (!regLim.ok) {
          return res.status(503).json({ error: 'Rate limit verification unavailable.' });
        }
        if (!regLim.allowed) {
          res.setHeader('Retry-After', String(regLim.resetInSeconds));
          return res.status(429).json({ error: 'Too many registration requests. Please try again later.' });
        }

        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');
        const rawName = String(body.displayName || '').trim().slice(0, 50);
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return res.status(400).json({ error: 'Invalid email address.' });
        }
        if (!password || password.includes('\0') || password.trim().length < 6 || password.length > 128) {
          return res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
        }

        const forgedErr = hasForgedInitialProgress(body.progress);
        if (forgedErr) {
          return res.status(400).json({ error: forgedErr });
        }

        const existingRes = await fetch(
          `${url}/rest/v1/player_progress?email=eq.${encodeURIComponent(email)}&select=id`,
          { headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` } }
        );
        if (!existingRes.ok) {
          return res.status(502).json({ error: 'Failed to verify account availability.' });
        }
        const existingRows = await existingRes.json().catch(() => []);
        if (Array.isArray(existingRows) && existingRows.length > 0) {
          return res.status(409).json({
            error: 'An account with this email already exists. Please sign in.'
          });
        }

        const cleanName = rawName.replace(/^years$/i, '').replace(/^viajero$/i, '') || email.split('@')[0] || 'Aventurero';
        const userId = `usr_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
        const passwordHash = await hashPasswordServer(password);
        const nowIso = new Date().toISOString();
        const baseProgress = buildCanonicalStarterProgress(userId, email, cleanName, body.progress);

        const insertRes = await fetch(`${url}/rest/v1/player_progress`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'apikey': serviceKey,
            'Authorization': `Bearer ${serviceKey}`,
            'Prefer': 'return=minimal'
          },
          body: JSON.stringify({
            id: userId,
            email,
            display_name: cleanName,
            password_hash: passwordHash,
            role: 'user',
            progress: baseProgress,
            created_at: nowIso,
            updated_at: nowIso
          })
        });

        if (!insertRes.ok) {
          return res.status(502).json({ error: 'Failed to create account in database.' });
        }

        const nowMs = Date.now();
        setPlayerSessionCookie(res, {
          kind: 'player-session',
          userId,
          email,
          displayName: cleanName,
          issuedAt: nowMs,
          expiresAt: nowMs + PLAYER_SESSION_TTL_MS
        });

        return res.status(201).json({
          authenticated: true,
          user: {
            id: userId,
            email,
            displayName: cleanName,
            createdAt: nowIso,
            lastLoginAt: nowIso
          },
          progress: baseProgress
        });
      }

      if (action === 'reset_password') {
        return res.status(403).json({
          error: 'Self-service password reset is disabled. Contact your administrator for assistance.'
        });
      }

      if (action === 'admin_reset_student_password') {
        const superAdmin = requireSuperAdmin(req, res);
        if (!superAdmin) return;
        return await executeStudentPasswordReset({
          url,
          serviceKey,
          actorId: `superadmin:${superAdmin.email}`,
          actorEmail: superAdmin.email,
          body,
          res
        });
      }

      return res.status(400).json({ error: 'Invalid player action.' });
    }

    res.setHeader('Allow', 'GET, POST, PUT, OPTIONS');
    return res.status(405).json({ error: 'Method Not Allowed' });
  } catch {
    return res.status(500).json({ error: 'Internal server error' });
  }
}

/**
 * Shared Master Admin-only handler for resetting a student's password while preserving progress.
 * Invoked exclusively after requireSuperAdmin() passes.
 */
export async function executeStudentPasswordReset(params: {
  url: string;
  serviceKey: string;
  actorId: string;
  actorEmail: string;
  body: any;
  res: any;
}) {
  const { url, serviceKey, actorId, actorEmail, body, res } = params;
  if (!url || !serviceKey) {
    return res.status(503).json({ success: false, error: 'Database configuration missing on server.' });
  }

  const resetRl = await checkActionRateLimitDb({
    supabaseUrl: url,
    serviceKey,
    bucketKey: `superadmin_reset:${String(actorEmail || '').trim().toLowerCase()}`,
    apiName: 'admin_reset_student_password',
    maxRequests: 10,
    windowSeconds: 900
  });
  if (!resetRl.ok) {
    return res.status(503).json({ success: false, error: 'Rate limit verification unavailable.' });
  }
  if (!resetRl.allowed) {
    res.setHeader('Retry-After', String(resetRl.resetInSeconds));
    return res.status(429).json({
      success: false,
      error: 'Too many password reset requests. Please wait before trying again.'
    });
  }

  const studentEmail = String(body?.studentEmail || body?.email || '').trim().toLowerCase();
  const verifiedStudentName = String(body?.verifiedStudentName || '').trim();
  const newPassword = String(body?.newPassword || '');
  const identityVerified = body?.identityVerified === true;

  if (!studentEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(studentEmail)) {
    return res.status(400).json({ success: false, error: 'Valid student ID/email is required.' });
  }
  if (!identityVerified || !verifiedStudentName) {
    return res.status(400).json({
      success: false,
      error: 'Student identity verification (confirmed name and verification checkbox) is required.'
    });
  }
  if (!newPassword || newPassword.includes('\0') || newPassword.trim().length < 6 || newPassword.length > 128) {
    return res.status(400).json({
      success: false,
      error: 'New password must be between 6 and 128 characters.'
    });
  }

  const expectedEnvAdminEmail = (process.env.ADMIN_EMAIL || 'admin@aventura.es').trim().toLowerCase();
  const superAdminEmail = (process.env.SUPERADMIN_EMAIL || '').trim().toLowerCase();
  if (studentEmail === expectedEnvAdminEmail || (superAdminEmail && studentEmail === superAdminEmail)) {
    return res.status(403).json({
      success: false,
      error: 'Student password reset cannot target administrator or superadmin accounts.'
    });
  }

  const existingRes = await fetch(
    `${url}/rest/v1/player_progress?email=eq.${encodeURIComponent(studentEmail)}&select=id,email,display_name,role`,
    { headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` } }
  );
  if (!existingRes.ok) {
    return res.status(502).json({ success: false, error: 'Failed to verify student account.' });
  }
  const existingRows = await existingRes.json().catch(() => []);
  const row = Array.isArray(existingRows) ? existingRows[0] : null;
  if (!row) {
    return res.status(404).json({ success: false, error: 'Student account not found.' });
  }

  const targetRole = String(row.role || '').trim().toLowerCase();
  if (targetRole !== 'user') {
    return res.status(403).json({
      success: false,
      error: 'Student password reset cannot target administrator or superadmin accounts.'
    });
  }

  const storedName = String(row.display_name || '').trim().toLowerCase();
  const storedId = String(row.id || '').trim().toLowerCase();
  const providedVerification = verifiedStudentName.toLowerCase();
  if (providedVerification !== storedName && providedVerification !== storedId) {
    return res.status(403).json({
      success: false,
      error: 'Student identity verification failed: provided name/ID does not match registered student.'
    });
  }

  const newHash = await hashPasswordServer(newPassword);
  const nowIso = new Date().toISOString();
  const patchRes = await fetch(
    `${url}/rest/v1/player_progress?email=eq.${encodeURIComponent(studentEmail)}&role=eq.user`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'apikey': serviceKey,
        'Authorization': `Bearer ${serviceKey}`,
        'Prefer': 'return=minimal'
      },
      body: JSON.stringify({
        password_hash: newHash,
        updated_at: nowIso
      })
    }
  );
  if (!patchRes.ok) {
    return res.status(502).json({ success: false, error: 'Failed to update student password.' });
  }

  await clearLoginFailure(url, serviceKey, `login_fail:${studentEmail}`);

  try {
    await fetch(`${url}/rest/v1/audit_log`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': serviceKey,
        'Authorization': `Bearer ${serviceKey}`,
        'Prefer': 'return=minimal'
      },
      body: JSON.stringify({
        actor_id: actorId,
        action: 'master_admin_reset_student_password',
        target_table: 'player_progress',
        target_id: row.id,
        timestamp: nowIso,
        metadata: {
          masterAdminEmail: actorEmail,
          studentEmail
        }
      })
    });
  } catch {
    // Non-blocking audit log write
  }

  return res.status(200).json({
    success: true,
    studentEmail,
    displayName: row.display_name || studentEmail.split('@')[0]
  });
}

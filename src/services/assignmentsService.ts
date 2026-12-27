/**
 * Assignments & Worksheets Service
 * Manages admin-created Written, MCQ, Fill-in-the-Blank, and Surprise Tests
 * with start dates, deadlines, local caching, and live cloud sync.
 */

import { sanitizeText } from '../utils/securitySanitizer';
import { broadcastCurriculumSyncSignal } from './adminCurriculumService';

export type AssignmentType = 'written' | 'mcq' | 'fill' | 'surprise-test';

export interface AssignmentQuestion {
  id: string;
  prompt: string;
  type: 'written' | 'mcq' | 'fill';
  options?: string[];
  correctAnswer?: string;
}

export interface AssignmentItem {
  id: string;
  title: string;
  description: string;
  type: AssignmentType;
  startDate: string;
  deadline: string;
  questions: AssignmentQuestion[];
  createdAt: string;
}

export interface QuestionResult {
  answer: string;
  isCorrect: boolean | null;
  expectedAnswer?: string;
}

export interface AssignmentSubmission {
  assignmentId: string;
  studentEmail?: string;
  studentName?: string;
  submittedAt: string;
  answers: Record<string, string>;
  questionResults?: Record<string, QuestionResult>;
  autoScore?: number;
  autoTotal?: number;
}

export type AssignmentCacheScope = 'admin' | 'student';

const STORAGE_ASSIGNMENTS_KEY = 'aventura_assignments_v1';
const STORAGE_SUBMISSIONS_KEY = 'aventura_assignment_submissions_v1';

// Ignore delayed responses after a cache clear, local edit or newer read.
let assignmentRead = 0;
let rosterRead = 0;
let rosterSession = 0;
let studentRead = 0;

function getScopedAssignmentsKey(scope?: AssignmentCacheScope, accountEmail?: string): string {
  if (!scope) return STORAGE_ASSIGNMENTS_KEY;
  const cleanEmail = (accountEmail || '').trim().toLowerCase() || 'default';
  return `${STORAGE_ASSIGNMENTS_KEY}::${scope}::${cleanEmail}`;
}

function notifyAssignmentsUpdated(detail?: { sync?: boolean; scope?: AssignmentCacheScope; accountEmail?: string }): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('aventura-assignments-updated', { detail }));
  }
}

export function getLocalAssignments(
  scope?: AssignmentCacheScope,
  accountEmail?: string
): AssignmentItem[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(getScopedAssignmentsKey(scope, accountEmail));
    if (!raw) return [];
    const parsed = JSON.parse(raw, (k, v) =>
      k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v
    );
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalAssignments(
  items: AssignmentItem[],
  scope?: AssignmentCacheScope,
  accountEmail?: string
): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      if (scope === 'admin') assignmentRead += 1;
      window.localStorage.setItem(getScopedAssignmentsKey(scope, accountEmail), JSON.stringify(items));
    } catch {
      // ignore quota errors
    }
  }
  notifyAssignmentsUpdated({ sync: false, scope, accountEmail });
}

export function clearLocalAssignmentsCache(scope?: AssignmentCacheScope, accountEmail?: string): void {
  if (scope !== 'student') assignmentRead += 1;
  if (scope !== 'admin') studentRead += 1;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      if (scope === 'student' && accountEmail) {
        window.localStorage.removeItem(STORAGE_SUBMISSIONS_KEY + '_' + accountEmail.trim().toLowerCase());
      }
      if (scope) {
        window.localStorage.removeItem(getScopedAssignmentsKey(scope, accountEmail));
      } else {
        const keysToRemove: string[] = [];
        for (let i = 0; i < window.localStorage.length; i++) {
          const k = window.localStorage.key(i);
          if (k && (k === STORAGE_ASSIGNMENTS_KEY || k.startsWith(`${STORAGE_ASSIGNMENTS_KEY}::`))) {
            keysToRemove.push(k);
          }
        }
        for (const k of keysToRemove) {
          window.localStorage.removeItem(k);
        }
      }
    } catch {
      // ignore
    }
  }
  notifyAssignmentsUpdated({ sync: false, scope, accountEmail });
}

export function sanitizeAssignment(raw: AssignmentItem): AssignmentItem {
  return {
    id: sanitizeText(raw.id, 80) || `asg-${Date.now()}`,
    title: sanitizeText(raw.title, 200),
    description: sanitizeText(raw.description, 1000),
    type: (['written', 'mcq', 'fill', 'surprise-test'].includes(raw.type) ? raw.type : 'written') as AssignmentType,
    startDate: sanitizeText(raw.startDate, 40),
    deadline: sanitizeText(raw.deadline, 40),
    createdAt: raw.createdAt || new Date().toISOString(),
    questions: (raw.questions || []).map((q, idx) => ({
      id: sanitizeText(q.id, 80) || `q-${idx + 1}`,
      prompt: sanitizeText(q.prompt, 1000),
      type: (['written', 'mcq', 'fill'].includes(q.type) ? q.type : 'written') as 'written' | 'mcq' | 'fill',
      options: Array.isArray(q.options) ? q.options.map(o => sanitizeText(o, 300)).filter(Boolean) : undefined,
      correctAnswer: q.correctAnswer ? sanitizeText(q.correctAnswer, 300) : undefined
    }))
  };
}

export async function syncAssignmentsToCloud(
  assignments: AssignmentItem[]
): Promise<{ success: boolean; error?: string; warning?: string }> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return { success: false, error: 'Fetch unavailable' };
  }
  try {
    const res = await fetch('/api/admin/assignments', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({ assignments })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success === true) {
      broadcastCurriculumSyncSignal('assignments');
      return data.cleanupComplete === false
        ? { success: true, warning: 'Assignments saved. Some older records could not be cleaned up.' }
        : { success: true };
    }
    return { success: false, error: data?.message || data?.error || 'Assignment save was not confirmed.' };
  } catch {
    return { success: false, error: 'Network error syncing assignments' };
  }
}

export async function deleteAssignmentFromCloud(
  assignmentId: string
): Promise<{ success: boolean; assignments?: AssignmentItem[]; error?: string; warning?: string }> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return { success: false, error: 'Fetch unavailable' };
  }
  try {
    const res = await fetch(`/api/admin/assignments?id=${encodeURIComponent(assignmentId)}`, {
      method: 'DELETE',
      signal: AbortSignal.timeout(20000),
      credentials: 'include'
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success) {
      broadcastCurriculumSyncSignal('assignments');
      return {
        success: true,
        ...(data.cleanupComplete === false ? { warning: 'Assignment deleted. Some related records could not be cleaned up.' } : {}),
        assignments: Array.isArray(data.assignments) ? data.assignments : undefined
      };
    }
    return { success: false, error: data.message || data.error || `HTTP ${res.status}` };
  } catch {
    return { success: false, error: 'Network error deleting assignment' };
  }
}

export async function loadStudentAssignmentsBundle(
  studentEmail?: string
): Promise<{ assignments: AssignmentItem[]; submissions: Record<string, AssignmentSubmission>; stale?: boolean }> {
  const cleanEmail = (studentEmail || '').trim().toLowerCase();
  const userKey = cleanEmail || 'guest';
  const request = ++studentRead;
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return {
      assignments: cleanEmail && cleanEmail !== 'guest' ? getLocalAssignments('student', cleanEmail) : [],
      submissions: getStudentSubmissions(userKey)
    };
  }
  if (!cleanEmail || cleanEmail === 'guest') {
    return { assignments: [], submissions: {} };
  }
  try {
    const res = await fetch(
      `/api/admin/assignments?studentEmail=${encodeURIComponent(cleanEmail)}`,
      { method: 'GET', credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(15000) }
    );
    if (!res.ok) {
      return {
        assignments: getLocalAssignments('student', cleanEmail),
        submissions: getStudentSubmissions(userKey)
      };
    }
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) {
      return {
        assignments: getLocalAssignments('student', cleanEmail),
        submissions: getStudentSubmissions(userKey)
      };
    }

    const text = await res.text();
    const data = JSON.parse(text, (k, v) =>
      k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v
    );
    if (request !== studentRead) return { assignments: [], submissions: {}, stale: true };
    if (data?.success === true && Array.isArray(data.assignments) &&
        data.assignments.every((a: AssignmentItem) => typeof a?.id === 'string' && Array.isArray(a.questions)) &&
        data.submissions && typeof data.submissions === 'object' && !Array.isArray(data.submissions)) {
      saveLocalAssignments(data.assignments, 'student', cleanEmail);

      const activeIds = new Set(data.assignments.map((a: any) => String(a?.id || '')));
      const mergedSubs: Record<string, AssignmentSubmission> = {};
      if (data.submissions && typeof data.submissions === 'object' && !Array.isArray(data.submissions)) {
        for (const [id, sub] of Object.entries(data.submissions)) {
          const record = sub as AssignmentSubmission;
          if (activeIds.has(id) && record && typeof record === 'object' &&
              (!record.studentEmail || record.studentEmail.trim().toLowerCase() === cleanEmail) &&
              (!record.assignmentId || record.assignmentId === id)) {
            mergedSubs[id] = sub as AssignmentSubmission;
          }
        }
      }
      try {
        window.localStorage?.setItem(
          `${STORAGE_SUBMISSIONS_KEY}_${cleanEmail}`,
          JSON.stringify(mergedSubs)
        );
      } catch {
        // ignore quota errors
      }
      return { assignments: data.assignments, submissions: mergedSubs };
    }
  } catch {
    // fallback cleanly
  }
  return {
    assignments: getLocalAssignments('student', cleanEmail),
    submissions: getStudentSubmissions(userKey)
  };
}

export async function loadCloudAssignments(studentEmail?: string): Promise<AssignmentItem[]> {
  const bundle = await loadStudentAssignmentsBundle(studentEmail);
  return bundle.assignments;
}

export async function fetchAdminOwnAssignments(
  adminEmail?: string
): Promise<{ success: boolean; assignments: AssignmentItem[]; updatedAt?: string | null }> {
  const cleanEmail = (adminEmail || '').trim().toLowerCase();
  const request = ++assignmentRead;
  const cached = cleanEmail ? getLocalAssignments('admin', cleanEmail) : [];
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return { success: false, assignments: cached };
  }
  try {
    const res = await fetch('/api/admin/assignments?mode=admin_manage', {
      method: 'GET',
      credentials: 'include',
      signal: AbortSignal.timeout(15000),
      cache: 'no-store'
    });
    if (!res.ok) return { success: false, assignments: cached };
    const data = await res.json().catch(() => ({}));
    if (request !== assignmentRead) return { success: false, assignments: [] };
    if (data?.success && Array.isArray(data.assignments)) {
      if (cleanEmail) {
        saveLocalAssignments(data.assignments, 'admin', cleanEmail);
      }
      return { success: true, assignments: data.assignments, updatedAt: data.updatedAt || null };
    }
  } catch {
    // transient error
  }
  return { success: false, assignments: cached };
}

export async function loadAdminOwnAssignments(adminEmail?: string): Promise<AssignmentItem[]> {
  const result = await fetchAdminOwnAssignments(adminEmail);
  return result.assignments;
}

export function getStudentSubmissions(userKey: string): Record<string, AssignmentSubmission> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(`${STORAGE_SUBMISSIONS_KEY}_${userKey || 'guest'}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw, (k, v) =>
      k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v
    );
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveStudentSubmission(userKey: string, submission: AssignmentSubmission): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    studentRead += 1;
    const current = getStudentSubmissions(userKey);
    current[submission.assignmentId] = submission;
    window.localStorage.setItem(`${STORAGE_SUBMISSIONS_KEY}_${userKey || 'guest'}`, JSON.stringify(current));
  } catch {
    // ignore quota errors
  }
}

export async function submitAssignmentToCloud(
  submission: AssignmentSubmission
): Promise<{ success: boolean; submission?: AssignmentSubmission; error?: string }> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return { success: false, error: 'Fetch unavailable' };
  }
  try {
    const res = await fetch('/api/admin/assignments', {
      method: 'POST',
      credentials: 'include',
      signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'submit',
        submission: {
          assignmentId: submission.assignmentId,
          studentEmail: submission.studentEmail,
          answers: submission.answers,
          submittedAt: submission.submittedAt
        }
      })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success === true && data.submission?.assignmentId === submission.assignmentId &&
        (!submission.studentEmail || data.submission.studentEmail === submission.studentEmail)) {
      studentRead += 1;
      broadcastCurriculumSyncSignal('submissions');
      return { success: true, submission: data.submission };
    }
    return { success: false, error: data?.error || `HTTP ${res.status}` };
  } catch {
    return { success: false, error: 'Network error submitting assignment' };
  }
}

export async function fetchAdminSubmissions(): Promise<{
  success: boolean;
  submissions: Record<string, Record<string, AssignmentSubmission>>;
}> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return { success: false, submissions: {} };
  }
  try {
    const res = await fetch('/api/admin/assignments?mode=admin_submissions', {
      method: 'GET',
      credentials: 'include',
      signal: AbortSignal.timeout(15000),
      cache: 'no-store'
    });
    if (!res.ok) return { success: false, submissions: {} };
    const data = await res.json().catch(() => ({}));
    if (data?.success && data.submissions && typeof data.submissions === 'object' && !Array.isArray(data.submissions)) {
      const normalized: Record<string, Record<string, AssignmentSubmission>> = {};
      for (const [asgId, subsMap] of Object.entries(data.submissions)) {
        if (!subsMap || typeof subsMap !== 'object' || Array.isArray(subsMap)) continue;
        const inner: Record<string, AssignmentSubmission> = {};
        for (const [stEmail, sub] of Object.entries(subsMap as Record<string, any>)) {
          const cleanSt = String(stEmail || '').trim().toLowerCase();
          if (cleanSt && sub && typeof sub === 'object') {
            inner[cleanSt] = sub as AssignmentSubmission;
          }
        }
        normalized[asgId] = inner;
      }
      return { success: true, submissions: normalized };
    }
  } catch {
    // ignore transient error
  }
  return { success: false, submissions: {} };
}

export async function loadAdminSubmissions(): Promise<Record<string, Record<string, AssignmentSubmission>>> {
  const result = await fetchAdminSubmissions();
  return result.submissions;
}

const STORAGE_ROSTER_PREFIX = 'aventura_admin_roster_v1_';

export function clearAdminRosterCache(adminEmail?: string): void {
  rosterSession += 1;
  rosterRead += 1;
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    if (adminEmail) {
      window.localStorage.removeItem(`${STORAGE_ROSTER_PREFIX}${adminEmail.trim().toLowerCase()}`);
    } else {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(STORAGE_ROSTER_PREFIX)) keysToRemove.push(k);
      }
      for (const k of keysToRemove) {
        window.localStorage.removeItem(k);
      }
    }
  } catch {
    // ignore
  }
}

export async function fetchAdminRoster(
  adminEmail: string
): Promise<{ success: boolean; students: string[] }> {
  const key = `${STORAGE_ROSTER_PREFIX}${(adminEmail || 'admin').trim().toLowerCase()}`;
  const request = ++rosterRead;
  const getLocal = (): string[] => {
    try {
      const raw = window.localStorage.getItem(key);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return { success: false, students: [] };
  }
  try {
    const res = await fetch('/api/admin/assignments?mode=roster', {
      method: 'GET',
      credentials: 'include',
      signal: AbortSignal.timeout(15000),
      cache: 'no-store'
    });
    if (!res.ok) return { success: false, students: getLocal() };
    const data = await res.json().catch(() => ({}));
    if (request !== rosterRead) return { success: false, students: [] };
    if (data?.success && Array.isArray(data.students)) {
      const cleaned = data.students.map((s: any) => String(s || '').trim().toLowerCase()).filter(Boolean);
      try {
        window.localStorage.setItem(key, JSON.stringify(cleaned));
      } catch {
        // ignore
      }
      return { success: true, students: cleaned };
    }
  } catch {
    // ignore transient error
  }
  return { success: false, students: getLocal() };
}

export async function loadAdminRoster(adminEmail: string): Promise<string[]> {
  const result = await fetchAdminRoster(adminEmail);
  return result.students;
}

export interface RegisteredStudent {
  email: string;
  displayName: string;
  assignedToAdminEmail?: string;
  assignedToAdminName?: string;
}

export interface StudentPrefixIndex {
  buckets: Map<string, RegisteredStudent[]>;
  all: RegisteredStudent[];
}

/**
 * Builds an O(1) prefix-bucket index for instant autocomplete lookup
 * across both email and displayName tokens without scanning the full list per keystroke.
 */
export function buildStudentPrefixIndex(students: RegisteredStudent[]): StudentPrefixIndex {
  const buckets = new Map<string, RegisteredStudent[]>();
  const seenEmails = new Set<string>();
  const deduped: RegisteredStudent[] = [];

  for (const s of students) {
    const email = (s.email || '').trim().toLowerCase();
    if (!email || seenEmails.has(email)) continue;
    seenEmails.add(email);
    const entry: RegisteredStudent = {
      email,
      displayName: (s.displayName || email.split('@')[0] || 'Student').trim(),
      assignedToAdminEmail: s.assignedToAdminEmail,
      assignedToAdminName: s.assignedToAdminName
    };
    deduped.push(entry);

    const tokens = [
      email,
      email.split('@')[0] || '',
      ...entry.displayName.toLowerCase().split(/\s+/)
    ].filter(Boolean);

    const addedKeys = new Set<string>();
    for (const tok of tokens) {
      for (const len of [1, 2, 3]) {
        if (tok.length >= len) {
          const key = tok.slice(0, len);
          if (!addedKeys.has(key)) {
            addedKeys.add(key);
            const list = buckets.get(key);
            if (list) list.push(entry);
            else buckets.set(key, [entry]);
          }
        }
      }
    }
  }

  return { buckets, all: deduped };
}

/**
 * O(1) bucket retrieval + prefix-priority matching.
 */
export function queryStudentPrefixIndex(
  index: StudentPrefixIndex,
  rawQuery: string,
  limit = 8
): RegisteredStudent[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return index.all.slice(0, limit);

  const key = q.length >= 3 ? q.slice(0, 3) : q.length === 2 ? q.slice(0, 2) : q.slice(0, 1);
  const candidates = index.buckets.get(key) || [];
  const prefixMatches: RegisteredStudent[] = [];
  const containsMatches: RegisteredStudent[] = [];

  for (const item of candidates) {
    const nameLower = item.displayName.toLowerCase();
    if (item.email.startsWith(q) || nameLower.startsWith(q)) {
      prefixMatches.push(item);
    } else if (item.email.includes(q) || nameLower.includes(q)) {
      containsMatches.push(item);
    }
    if (prefixMatches.length >= limit) break;
  }

  return [...prefixMatches, ...containsMatches].slice(0, limit);
}

export async function loadRegisteredStudents(query?: string): Promise<RegisteredStudent[]> {
  return (await fetchRegisteredStudents(query)) ?? [];
}

export async function fetchRegisteredStudents(query?: string): Promise<RegisteredStudent[] | null> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return null;
  try {
    const qs = query ? `&q=${encodeURIComponent(query)}` : '';
    const res = await fetch(`/api/admin/assignments?mode=registered_students${qs}`, {
      method: 'GET',
      credentials: 'include',
      signal: AbortSignal.timeout(15000),
      cache: 'no-store'
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => ({}));
    return data?.success && Array.isArray(data.students) ? data.students : null;
  } catch {
    return null;
  }
}

export async function saveAdminRoster(
  adminEmail: string,
  students: string[]
): Promise<{
  success: boolean;
  students: string[];
  alreadyAssigned?: { email: string; adminEmail: string; adminName: string }[];
  error?: string;
}> {
  const cleaned = Array.from(
    new Set(
      students
        .map(s => String(s || '').trim().toLowerCase())
        .filter(s => s.includes('@'))
    )
  );
  const key = `${STORAGE_ROSTER_PREFIX}${(adminEmail || 'admin').toLowerCase()}`;
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return { success: false, students: cleaned, error: 'Fetch unavailable' };
  }
  try {
    const session = rosterSession;
    rosterRead += 1;
    const res = await fetch('/api/admin/assignments', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({ action: 'save_roster', students: cleaned })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success === true && Array.isArray(data.students)) {
      if (session !== rosterSession) return { success: false, students: [], error: 'Session changed.' };
      rosterRead += 1;
      const serverStudents = data.students;
      if (typeof window !== 'undefined' && window.localStorage) {
        try {
          window.localStorage.setItem(key, JSON.stringify(serverStudents));
        } catch {
          // ignore
        }
      }
      broadcastCurriculumSyncSignal('roster');
      return {
        success: true,
        students: serverStudents,
        alreadyAssigned: Array.isArray(data.alreadyAssigned) ? data.alreadyAssigned : []
      };
    }
    return { success: false, students: cleaned, error: data?.message || data?.error || 'Roster save was not confirmed.' };
  } catch {
    return { success: false, students: cleaned, error: 'Network error saving roster' };
  }
}

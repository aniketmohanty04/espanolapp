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

const STORAGE_ASSIGNMENTS_KEY = 'aventura_assignments_v1';
const STORAGE_SUBMISSIONS_KEY = 'aventura_assignment_submissions_v1';

let lastCloudUpdatedAt: string | null = null;

function notifyAssignmentsUpdated(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent('aventura-assignments-updated'));
  }
}

export function getLocalAssignments(): AssignmentItem[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_ASSIGNMENTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw, (k, v) =>
      k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v
    );
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalAssignments(items: AssignmentItem[]): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(STORAGE_ASSIGNMENTS_KEY, JSON.stringify(items));
    } catch {
      // ignore quota errors
    }
  }
  notifyAssignmentsUpdated();
}

export function clearLocalAssignmentsCache(): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(STORAGE_ASSIGNMENTS_KEY);
    } catch {
      // ignore
    }
  }
  notifyAssignmentsUpdated();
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
): Promise<{ success: boolean; error?: string }> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return { success: false, error: 'Fetch unavailable' };
  }
  try {
    const res = await fetch('/api/admin/assignments', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ assignments })
    });
    if (res.ok) {
      broadcastCurriculumSyncSignal('assignments');
      return { success: true };
    }
    const data = await res.json().catch(() => ({}));
    return { success: false, error: data.message || data.error || `HTTP ${res.status}` };
  } catch {
    return { success: false, error: 'Network error syncing assignments' };
  }
}

export async function deleteAssignmentFromCloud(
  assignmentId: string
): Promise<{ success: boolean; assignments?: AssignmentItem[]; error?: string }> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return { success: false, error: 'Fetch unavailable' };
  }
  try {
    const res = await fetch(`/api/admin/assignments?id=${encodeURIComponent(assignmentId)}`, {
      method: 'DELETE',
      credentials: 'include'
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success) {
      broadcastCurriculumSyncSignal('assignments');
      return {
        success: true,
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
): Promise<{ assignments: AssignmentItem[]; submissions: Record<string, AssignmentSubmission> }> {
  const cleanEmail = (studentEmail || '').trim().toLowerCase();
  const userKey = cleanEmail || 'guest';
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return { assignments: getLocalAssignments(), submissions: getStudentSubmissions(userKey) };
  }
  if (!cleanEmail || cleanEmail === 'guest') {
    saveLocalAssignments([]);
    return { assignments: [], submissions: {} };
  }
  try {
    const res = await fetch(
      `/api/admin/assignments?studentEmail=${encodeURIComponent(cleanEmail)}`,
      { method: 'GET', credentials: 'include', cache: 'no-store' }
    );
    if (!res.ok) {
      return { assignments: getLocalAssignments(), submissions: getStudentSubmissions(userKey) };
    }
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) {
      return { assignments: getLocalAssignments(), submissions: getStudentSubmissions(userKey) };
    }

    const text = await res.text();
    const data = JSON.parse(text, (k, v) =>
      k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v
    );
    if (data?.success && Array.isArray(data.assignments)) {
      lastCloudUpdatedAt = data.updatedAt || String(Date.now());
      saveLocalAssignments(data.assignments);

      const activeIds = new Set(data.assignments.map((a: any) => String(a?.id || '')));
      const localSubs = getStudentSubmissions(cleanEmail);
      const mergedSubs: Record<string, AssignmentSubmission> = {};
      for (const [id, sub] of Object.entries(localSubs)) {
        if (activeIds.has(id)) mergedSubs[id] = sub;
      }
      if (data.submissions && typeof data.submissions === 'object' && !Array.isArray(data.submissions)) {
        for (const [id, sub] of Object.entries(data.submissions)) {
          if (activeIds.has(id) && sub && typeof sub === 'object') {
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
  return { assignments: getLocalAssignments(), submissions: getStudentSubmissions(userKey) };
}

export async function loadCloudAssignments(studentEmail?: string): Promise<AssignmentItem[]> {
  const bundle = await loadStudentAssignmentsBundle(studentEmail);
  return bundle.assignments;
}

export async function loadAdminOwnAssignments(): Promise<AssignmentItem[]> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return getLocalAssignments();
  }
  try {
    const res = await fetch('/api/admin/assignments?mode=admin_manage', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store'
    });
    if (!res.ok) return getLocalAssignments();
    const data = await res.json().catch(() => ({}));
    if (data?.success && Array.isArray(data.assignments)) {
      saveLocalAssignments(data.assignments);
      return data.assignments;
    }
  } catch {
    // fallback
  }
  return getLocalAssignments();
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
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'submit',
        submission: {
          assignmentId: submission.assignmentId,
          answers: submission.answers,
          submittedAt: submission.submittedAt
        }
      })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success) {
      return { success: true, submission: data.submission };
    }
    return { success: false, error: data?.error || `HTTP ${res.status}` };
  } catch {
    return { success: false, error: 'Network error submitting assignment' };
  }
}

export async function loadAdminSubmissions(): Promise<Record<string, Record<string, AssignmentSubmission>>> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return {};
  try {
    const res = await fetch('/api/admin/assignments?mode=admin_submissions', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store'
    });
    if (!res.ok) return {};
    const data = await res.json().catch(() => ({}));
    if (data?.success && data.submissions && typeof data.submissions === 'object') {
      return data.submissions;
    }
  } catch {
    // ignore
  }
  return {};
}

const STORAGE_ROSTER_PREFIX = 'aventura_admin_roster_v1_';

export async function loadAdminRoster(adminEmail: string): Promise<string[]> {
  const key = `${STORAGE_ROSTER_PREFIX}${(adminEmail || 'admin').toLowerCase()}`;
  const getLocal = (): string[] => {
    try {
      const raw = window.localStorage.getItem(key);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };
  if (typeof window === 'undefined' || typeof fetch !== 'function') return [];
  try {
    const res = await fetch('/api/admin/assignments?mode=roster', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store'
    });
    if (!res.ok) return getLocal();
    const data = await res.json().catch(() => ({}));
    if (data?.success && Array.isArray(data.students)) {
      try {
        window.localStorage.setItem(key, JSON.stringify(data.students));
      } catch {
        // ignore
      }
      return data.students;
    }
  } catch {
    // ignore
  }
  return getLocal();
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
  if (typeof window === 'undefined' || typeof fetch !== 'function') return [];
  try {
    const qs = query ? `&q=${encodeURIComponent(query)}` : '';
    const res = await fetch(`/api/admin/assignments?mode=registered_students${qs}`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store'
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => ({}));
    return data?.success && Array.isArray(data.students) ? data.students : [];
  } catch {
    return [];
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
    const res = await fetch('/api/admin/assignments', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ action: 'save_roster', students: cleaned })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      const serverStudents = Array.isArray(data.students) ? data.students : cleaned;
      if (typeof window !== 'undefined' && window.localStorage) {
        try {
          window.localStorage.setItem(key, JSON.stringify(serverStudents));
        } catch {
          // ignore
        }
      }
      return {
        success: true,
        students: serverStudents,
        alreadyAssigned: Array.isArray(data.alreadyAssigned) ? data.alreadyAssigned : []
      };
    }
    return { success: false, students: cleaned, error: data.message || data.error || `HTTP ${res.status}` };
  } catch {
    return { success: false, students: cleaned, error: 'Network error saving roster' };
  }
}

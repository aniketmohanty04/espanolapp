// ─── Types ────────────────────────────────────────────────────────────────────

interface AssignmentSummary {
  id: string;
  title: string;
  type: string;
  startDate?: string;
  deadline?: string;
  questionCount: number;
  submissionCount: number;
}

interface AdminSummary {
  email: string;
  displayName: string;
  createdAt: string;
  rosterCount: number;
  roster: string[];
  assignments: AssignmentSummary[];
  submissions: Record<string, Record<string, any>>;
  curriculumEditCount: number;
}

export interface DashboardData {
  generatedAt: string;
  totalAdmins: number;
  totalPlayers: number;
  unrosteredStudents: { email: string; displayName: string; createdAt: string }[];
  allStudents?: { email: string; displayName: string; createdAt: string }[];
  admins: AdminSummary[];
  raw: {
    rosters: Record<string, string[]>;
    allAssignments: any[];
    allSubmissions: Record<string, Record<string, any>>;
    curriculumByAdmin: Record<string, any[]>;
  };
}

// ─── API helpers ──────────────────────────────────────────────────────────────

const BASE = '/api/admin/superadmin';

function isDashboard(value: DashboardData): boolean {
  const person = (p: { email: string; displayName: string }) =>
    typeof p?.email === 'string' && typeof p.displayName === 'string';
  return typeof value?.generatedAt === 'string' && Number.isInteger(value.totalAdmins) &&
    Number.isInteger(value.totalPlayers) && Array.isArray(value.admins) &&
    value.admins.every(a => person(a) && Array.isArray(a.roster) && a.roster.every(e => typeof e === 'string') &&
      Array.isArray(a.assignments) && a.assignments.every(item => typeof item?.id === 'string') &&
      !!a.submissions && typeof a.submissions === 'object') &&
    Array.isArray(value.unrosteredStudents) && value.unrosteredStudents.every(person) &&
    (value.allStudents === undefined || (Array.isArray(value.allStudents) && value.allStudents.every(person))) &&
    !!value.raw && Array.isArray(value.raw.allAssignments) && !!value.raw.curriculumByAdmin;
}

export async function saLogin(username: string, password: string): Promise<{ success: boolean; error?: string }> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(`${BASE}?action=login`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
      signal: controller.signal
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success === true && data.role === 'superadmin') return { success: true };
    return { success: false, error: data.message || data.error || `Authentication failed (${res.status})` };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return { success: false, error: 'Request timed out. Please try again.' };
    }
    return { success: false, error: 'Network error connecting to authentication service.' };
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function saSession(): Promise<'valid' | 'unauthorized' | 'error'> {
  try {
    const res = await fetch(`${BASE}?action=session`, {
      credentials: 'include',
      signal: AbortSignal.timeout(15000),
      cache: 'no-store'
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.authenticated !== true || data.role !== 'superadmin') return 'unauthorized';
      return typeof data.expiresAt === 'number' && data.expiresAt > Date.now() ? 'valid' : 'unauthorized';
    }
    if (res.status === 401 || res.status === 403) return 'unauthorized';
    return 'error';
  } catch {
    return 'error';
  }
}

export async function saLogout(): Promise<void> {
  try {
    await fetch(`${BASE}?action=logout`, { method: 'POST', credentials: 'include', signal: AbortSignal.timeout(15000) });
  } catch {
    // Best-effort server cookie clear; always clear client state
  }
}

export async function saDashboard(): Promise<
  { ok: true; data: DashboardData } | { ok: false; unauthorized: boolean; message?: string }
> {
  try {
    const res = await fetch(`${BASE}?action=dashboard`, {
      credentials: 'include',
      signal: AbortSignal.timeout(15000),
      cache: 'no-store'
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, unauthorized: true };
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      return {
        ok: false,
        unauthorized: false,
        message: body?.message || body?.error || `Failed to refresh data (${res.status}).`
      };
    }
    const json = await res.json();
    if (!isDashboard(json)) {
      return { ok: false, unauthorized: false, message: 'The server returned incomplete dashboard data.' };
    }
    return { ok: true, data: json };
  } catch {
    return {
      ok: false,
      unauthorized: false,
      message: 'Temporary network issue refreshing operations data.'
    };
  }
}

export async function saCreateAdmin(
  email: string,
  password: string,
  displayName: string
): Promise<{ success: boolean; updated?: boolean; error?: string }> {
  try {
    const res = await fetch(`${BASE}?action=create-admin`, {
      method: 'POST',
      credentials: 'include',
      signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, displayName })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) return { success: true, updated: Boolean(data.updated) };
    return { success: false, error: data.message || data.error || `Failed (${res.status})` };
  } catch {
    return { success: false, error: 'Network error creating sub-admin.' };
  }
}

export async function saRemoveAdmin(email: string): Promise<{ success: boolean; removed?: boolean; error?: string }> {
  try {
    const res = await fetch(`${BASE}?action=remove-admin`, {
      method: 'POST',
      credentials: 'include',
      signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success === true) return { success: true };
    return { success: false, removed: data?.removed === true, error: data.message || data.error || `Failed (${res.status})` };
  } catch {
    return { success: false, error: 'Network error revoking sub-admin.' };
  }
}

export async function saResetStudentPassword(params: {
  studentEmail: string;
  verifiedStudentName: string;
  newPassword: string;
  identityVerified: boolean;
}): Promise<{ success: boolean; studentEmail?: string; displayName?: string; error?: string }> {
  try {
    const res = await fetch(`${BASE}?action=reset-student-password`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify(params)
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success) {
      return {
        success: true,
        studentEmail: data.studentEmail,
        displayName: data.displayName
      };
    }
    return { success: false, error: data.message || data.error || `Failed (${res.status})` };
  } catch {
    return { success: false, error: 'Network error resetting student password.' };
  }
}

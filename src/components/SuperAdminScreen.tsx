/**
 * SuperAdminScreen – Executive Operations Console
 *
 * Access ONLY via the secret path configured in App.tsx.
 * Structured master-detail layout matching the ¡Aventura Española! editorial design system.
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useIdleSessionTimeout } from '../hooks/useIdleSessionTimeout';
import {
  areJsonValuesEqual,
  broadcastCurriculumSyncSignal,
  getCurriculumSyncTabId,
  getFactoryDefaultCities
} from '../services/adminCurriculumService';
import { notifySubAdminChange } from '../services/adminControlChannel';
import {
  Shield,
  Lock,
  Key,
  LogOut,
  ArrowLeft,
  RefreshCw,
  Search,
  AlertTriangle,
  ChevronRight,
  CheckCircle2,
  Clock,
  UserPlus,
  UserMinus,
  Eye,
  EyeOff,
  X
} from 'lucide-react';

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

interface DashboardData {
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

type MainTab = 'instructors' | 'unrostered';
type DetailTab = 'roster' | 'assignments' | 'curriculum';

// ─── API helpers ──────────────────────────────────────────────────────────────

const BASE = '/api/admin/superadmin';

async function saLogin(username: string, password: string): Promise<{ success: boolean; error?: string }> {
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
    if (res.ok && data.success) return { success: true };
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

async function saSession(): Promise<'valid' | 'unauthorized' | 'error'> {
  try {
    const res = await fetch(`${BASE}?action=session`, {
      credentials: 'include',
      cache: 'no-store'
    });
    if (res.ok) return 'valid';
    if (res.status === 401 || res.status === 403) return 'unauthorized';
    return 'error';
  } catch {
    return 'error';
  }
}

async function saLogout(): Promise<void> {
  try {
    await fetch(`${BASE}?action=logout`, { method: 'POST', credentials: 'include' });
  } catch {
    // Best-effort server cookie clear; always clear client state
  }
}

async function saDashboard(): Promise<
  { ok: true; data: DashboardData } | { ok: false; unauthorized: boolean; message?: string }
> {
  try {
    const res = await fetch(`${BASE}?action=dashboard`, {
      credentials: 'include',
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
    return { ok: true, data: json };
  } catch {
    return {
      ok: false,
      unauthorized: false,
      message: 'Temporary network issue refreshing operations data.'
    };
  }
}

async function saCreateAdmin(
  email: string,
  password: string,
  displayName: string
): Promise<{ success: boolean; updated?: boolean; error?: string }> {
  try {
    const res = await fetch(`${BASE}?action=create-admin`, {
      method: 'POST',
      credentials: 'include',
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

async function saRemoveAdmin(email: string): Promise<{ success: boolean; error?: string }> {
  try {
    const res = await fetch(`${BASE}?action=remove-admin`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) return { success: true };
    return { success: false, error: data.message || data.error || `Failed (${res.status})` };
  } catch {
    return { success: false, error: 'Network error revoking sub-admin.' };
  }
}

async function saResetStudentPassword(params: {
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

// ─── Component ────────────────────────────────────────────────────────────────

interface SuperAdminScreenProps {
  onExit: () => void;
}

export const SuperAdminScreen: React.FC<SuperAdminScreenProps> = ({ onExit }) => {
  const [phase, setPhase] = useState<'checking' | 'login' | 'dashboard'>('checking');
  const [loginUsername, setLoginUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);

  const [data, setData] = useState<DashboardData | null>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState('');

  const [mainTab, setMainTab] = useState<MainTab>('instructors');
  const [detailTab, setDetailTab] = useState<DetailTab>('assignments');
  const [selectedAdminEmail, setSelectedAdminEmail] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Add / Update Sub-Admin modal state
  const [showAddAdminModal, setShowAddAdminModal] = useState(false);
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [showNewAdminPassword, setShowNewAdminPassword] = useState(false);
  const [addAdminSaving, setAddAdminSaving] = useState(false);
  const [addAdminError, setAddAdminError] = useState('');
  const [adminActionMessage, setAdminActionMessage] = useState('');
  const [revokingAdmin, setRevokingAdmin] = useState(false);

  // Master-Admin-only Student Password Reset modal state
  const [showResetStudentModal, setShowResetStudentModal] = useState(false);
  const [resetStudentEmail, setResetStudentEmail] = useState('');
  const [resetVerifiedName, setResetVerifiedName] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [showResetStudentPassword, setShowResetStudentPassword] = useState(false);
  const [resetIdentityConfirmed, setResetIdentityConfirmed] = useState(false);
  const [resetStudentSaving, setResetStudentSaving] = useState(false);
  const [resetStudentError, setResetStudentError] = useState('');

  const openResetStudentModal = (prefillEmail?: string) => {
    setResetStudentEmail((prefillEmail || '').trim().toLowerCase());
    setResetVerifiedName('');
    setResetNewPassword('');
    setShowResetStudentPassword(false);
    setResetIdentityConfirmed(false);
    setResetStudentError('');
    setShowResetStudentModal(true);
  };

  const dashboardEpochRef = useRef<number>(0);

  useEffect(() => {
    let active = true;
    saSession().then((status) => {
      if (!active) return;
      if (status === 'valid') {
        setPhase('dashboard');
      } else {
        if (status === 'error') {
          setLoginError('Unable to reach server to verify session. Please sign in or try again.');
        }
        setPhase('login');
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const loadDashboard = useCallback(async (silent = false) => {
    const reqEpoch = dashboardEpochRef.current;
    if (!silent) setDataLoading(true);
    const result = await saDashboard();
    if (dashboardEpochRef.current !== reqEpoch) {
      if (!silent) setDataLoading(false);
      return;
    }
    if (result.ok) {
      setDataError('');
      setData(result.data);
    } else if (result.unauthorized) {
      setData(null);
      setSelectedAdminEmail(null);
      setDataError('Session expired or unauthorized. Please sign in again.');
      setPhase('login');
    } else {
      setDataError(result.message || 'Temporary issue loading data. Retrying automatically.');
    }
    if (!silent) setDataLoading(false);
  }, []);

  useEffect(() => {
    if (phase !== 'dashboard') return;
    loadDashboard(false);

    const syncSilent = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadDashboard(true);
    };

    let syncChannel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        syncChannel = new BroadcastChannel('aventura_curriculum_sync');
        syncChannel.onmessage = (evt) => {
          if (evt?.data?.tabId && evt.data.tabId === getCurriculumSyncTabId()) {
            return;
          }
          void loadDashboard(true);
        };
      } catch {
        // ignore
      }
    }

    const onStorageSync = (e: StorageEvent) => {
      if (
        e.key === 'aventura_custom_curriculum_v1' ||
        e.key === 'aventura_assignments_v1' ||
        Boolean(e.key?.startsWith('aventura_assignments_v1::')) ||
        Boolean(e.key?.startsWith('aventura_admin_roster_v1_'))
      ) {
        void loadDashboard(true);
      }
    };

    const intervalId = window.setInterval(syncSilent, 30_000);
    window.addEventListener('storage', onStorageSync);
    window.addEventListener('focus', syncSilent);
    document.addEventListener('visibilitychange', syncSilent);
    return () => {
      if (syncChannel) syncChannel.close();
      window.clearInterval(intervalId);
      window.removeEventListener('storage', onStorageSync);
      window.removeEventListener('focus', syncSilent);
      document.removeEventListener('visibilitychange', syncSilent);
    };
  }, [phase, loadDashboard]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    setLoginLoading(true);
    const submittedPass = loginPassword;
    setLoginPassword('');
    try {
      const result = await saLogin(loginUsername.trim(), submittedPass);
      if (result.success) {
        dashboardEpochRef.current += 1;
        setPhase('dashboard');
      } else {
        setLoginError(result.error || 'Authentication failed');
      }
    } finally {
      setLoginLoading(false);
    }
  };

  const handleLogout = async () => {
    dashboardEpochRef.current += 1;
    try {
      await saLogout();
    } finally {
      setData(null);
      setDataError('');
      setAdminActionMessage('');
      setSelectedAdminEmail(null);
      setSearchQuery('');
      setMainTab('instructors');
      setDetailTab('assignments');
      setShowAddAdminModal(false);
      setNewAdminPassword('');
      setShowResetStudentModal(false);
      setResetNewPassword('');
      setLoginUsername('');
      setLoginPassword('');
      setPhase('login');
    }
  };

  // Expire super-admin session after 4 minutes of inactivity
  useIdleSessionTimeout(phase === 'dashboard', 4 * 60 * 1000, () => {
    void handleLogout();
    setLoginError('Session expired after 4 minutes of inactivity. Please sign in again.');
  });

  const factoryCityMap = useMemo(() => {
    const map = new Map<string, any>();
    for (const c of getFactoryDefaultCities()) {
      map.set(c.id, c);
    }
    return map;
  }, []);

  const getModifiedCities = useCallback(
    (adminEmail: string) => {
      const rawSaved = data?.raw?.curriculumByAdmin?.[adminEmail];
      const savedCities: any[] = Array.isArray(rawSaved) ? rawSaved : [];
      const modified: { city: any; levelsCount: number; questionsCount: number; changedQuestions: number }[] = [];
      for (const city of savedCities) {
        const def = factoryCityMap.get(city?.id);
        const savedLevels: any[] = Array.isArray(city?.levels) ? city.levels : [];
        if (!def) {
          const bossQs = Array.isArray(city?.bossMission?.questions) ? city.bossMission.questions.length : 0;
          const qCount =
            savedLevels.reduce(
              (s, l) => s + (Array.isArray(l?.questions) ? l.questions.length : 0),
              0
            ) + bossQs;
          modified.push({ city, levelsCount: savedLevels.length, questionsCount: qCount, changedQuestions: qCount });
          continue;
        }
        let changedQuestions = 0;
        const defLevels: any[] = Array.isArray(def.levels) ? def.levels : [];
        if (!areJsonValuesEqual(savedLevels, defLevels)) {
          const defLevelMap = new Map<string, any>(defLevels.map((l: any) => [l.id, l]));
          const savedLevelIds = new Set(savedLevels.map((l: any) => l?.id));
          for (const lvl of savedLevels) {
            const defLvl = defLevelMap.get(lvl?.id);
            const qs: any[] = Array.isArray(lvl?.questions) ? lvl.questions : [];
            if (!defLvl) {
              changedQuestions += qs.length;
              continue;
            }
            const defQMap = new Map<string, any>((defLvl.questions || []).map((q: any) => [q.id, q]));
            for (const q of qs) {
              const dq = defQMap.get(q?.id);
              if (!dq || !areJsonValuesEqual(q, dq)) {
                changedQuestions += 1;
              }
            }
            // Also count deleted factory questions
            const savedQIds = new Set(qs.map((q: any) => q?.id));
            for (const dq of defLvl.questions || []) {
              if (!savedQIds.has(dq?.id)) changedQuestions += 1;
            }
          }
          // Count questions inside deleted factory levels
          for (const defLvl of defLevels) {
            if (!savedLevelIds.has(defLvl?.id)) {
              changedQuestions += Array.isArray(defLvl?.questions) ? defLvl.questions.length : 0;
            }
          }
        }
        // Also compare bossMission changes
        const savedBoss = city?.bossMission;
        const defBoss = def.bossMission;
        const savedBossQs: any[] = Array.isArray(savedBoss?.questions) ? savedBoss.questions : [];
        const defBossQs: any[] = Array.isArray(defBoss?.questions) ? defBoss.questions : [];
        if (savedBoss || defBoss) {
          if (!areJsonValuesEqual(savedBoss, defBoss)) {
            const defBQMap = new Map<string, any>(defBossQs.map((q: any) => [q.id, q]));
            const savedBQIds = new Set(savedBossQs.map((q: any) => q?.id));
            for (const q of savedBossQs) {
              const dq = defBQMap.get(q?.id);
              if (!dq || !areJsonValuesEqual(q, dq)) changedQuestions += 1;
            }
            for (const dq of defBossQs) {
              if (!savedBQIds.has(dq?.id)) changedQuestions += 1;
            }
          }
        }
        const qCount =
          savedLevels.reduce(
            (s, l) => s + (Array.isArray(l?.questions) ? l.questions.length : 0),
            0
          ) + savedBossQs.length;
        if (changedQuestions > 0) {
          modified.push({ city, levelsCount: savedLevels.length, questionsCount: qCount, changedQuestions });
        }
      }
      return modified;
    },
    [data, factoryCityMap]
  );

  const selectedAdmin = useMemo(() => {
    if (!data || !selectedAdminEmail) return null;
    return data.admins.find((a) => a.email === selectedAdminEmail) || null;
  }, [data, selectedAdminEmail]);

  const filteredAdmins = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return data.admins;
    return data.admins.filter(
      (a) => a.email.toLowerCase().includes(q) || a.displayName.toLowerCase().includes(q)
    );
  }, [data, searchQuery]);

  const filteredUnrostered = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return data.unrosteredStudents;
    return data.unrosteredStudents.filter(
      (s) => s.email.toLowerCase().includes(q) || (s.displayName || '').toLowerCase().includes(q)
    );
  }, [data, searchQuery]);

  // ── Checking ───────────────────────────────────────────────────────────────
  if (phase === 'checking') {
    return (
      <div className="min-h-screen bg-[#FAF7F2] text-[#24140E] flex items-center justify-center p-6 font-sans">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 rounded-full border-[3px] border-[#E0D5C7] border-t-[#E05615] animate-spin" />
          <p className="text-xs font-semibold tracking-wide text-[#7A6B60] uppercase">Verifying Session</p>
        </div>
      </div>
    );
  }

  // ── Login ──────────────────────────────────────────────────────────────────
  if (phase === 'login') {
    return (
      <div className="min-h-screen bg-[#FAF7F2] text-[#24140E] flex flex-col justify-center items-center p-4 font-sans">
        <div className="max-w-[400px] w-full bg-white rounded-2xl border border-[#E0D5C7] shadow-sm p-8 space-y-6">
          <div className="space-y-2">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-[#E05615]/10 rounded-xl flex items-center justify-center text-[#E05615] border border-[#E05615]/20">
                <Shield className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-[#24140E] tracking-tight leading-tight">
                  Master Control Panel
                </h1>
                <p className="text-xs text-[#7A6B60]">
                  ¡Aventura Española! Operations Console
                </p>
              </div>
            </div>
          </div>

          <div className="p-3 bg-[#FAF7F2] rounded-xl border border-[#E0D5C7] text-xs text-[#4A3B32] flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-[#7A6B60] shrink-0 mt-0.5" />
            <span className="leading-relaxed">
              Restricted to authorized master administrators. Sessions are verified server-side.
            </span>
          </div>

          {loginError && (
            <div className="p-3 bg-rose-50 rounded-xl border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{loginError}</span>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#4A3B32] mb-1.5">
                Username
              </label>
              <input
                type="text"
                required
                value={loginUsername}
                onChange={(e) => setLoginUsername(e.target.value)}
                disabled={loginLoading}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                placeholder=""
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#D5C7B5] bg-[#FAF7F2] text-sm text-[#24140E] focus:outline-none focus:ring-2 focus:ring-[#E05615]/40 focus:border-[#E05615]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A3B32] mb-1.5">
                Password
              </label>
              <input
                type="password"
                required
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                disabled={loginLoading}
                autoComplete="current-password"
                placeholder=""
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#D5C7B5] bg-[#FAF7F2] text-sm text-[#24140E] focus:outline-none focus:ring-2 focus:ring-[#E05615]/40 focus:border-[#E05615]"
              />
            </div>

            <button
              type="submit"
              disabled={loginLoading}
              className="w-full py-2.5 bg-[#E05615] hover:bg-[#C2410C] text-white rounded-xl font-semibold text-sm transition flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              <Key className="w-4 h-4" />
              <span>{loginLoading ? 'Verifying...' : 'Sign In'}</span>
            </button>
          </form>

          <div className="pt-3 border-t border-[#EFE5D8] flex items-center justify-between">
            <button
              onClick={onExit}
              className="text-xs text-[#7A6B60] hover:text-[#24140E] font-semibold flex items-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Return to Application</span>
            </button>
            <span className="text-[11px] text-[#A89A8E]">HMAC-SHA256</span>
          </div>
        </div>
      </div>
    );
  }

  // ── Dashboard ──────────────────────────────────────────────────────────────
  const totalAssignments = data ? data.admins.reduce((s, a) => s + a.assignments.length, 0) : 0;
  const totalSubmissions = data
    ? data.admins.reduce((s, a) => s + a.assignments.reduce((x, asg) => x + asg.submissionCount, 0), 0)
    : 0;

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#24140E] flex flex-col font-sans">
      {/* Top Application Bar */}
      <header className="bg-white border-b border-[#E0D5C7] sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#E05615] text-white flex items-center justify-center shrink-0">
              <Shield className="w-4 h-4" />
            </div>
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-serif font-bold text-base text-[#24140E] truncate">
                ¡Aventura Española!
              </span>
              <span className="text-[#D5C7B5]">/</span>
              <span className="text-xs font-semibold text-[#7A6B60] truncate">
                Master Operations
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {data && (
              <span className="hidden md:inline-flex items-center gap-1.5 text-[11px] text-[#7A6B60] mr-2 tabular-nums">
                <Clock className="w-3.5 h-3.5" />
                Synced {new Date(data.generatedAt).toLocaleTimeString()}
              </span>
            )}

            <button
              onClick={() => void loadDashboard(false)}
              disabled={dataLoading}
              className="px-3 py-1.5 rounded-lg border border-[#D5C7B5] bg-white hover:bg-[#FAF7F2] text-[#24140E] text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#7A6B60] ${dataLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>

            <button
              onClick={onExit}
              className="px-3 py-1.5 rounded-lg border border-[#D5C7B5] bg-white hover:bg-[#FAF7F2] text-[#24140E] text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-[#7A6B60]" />
              <span className="hidden sm:inline">Exit Console</span>
            </button>

            <button
              onClick={handleLogout}
              className="px-2.5 py-1.5 rounded-lg border border-[#D5C7B5] bg-white hover:bg-rose-50 hover:border-rose-200 text-[#7A6B60] hover:text-rose-700 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
              title="Sign Out"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl w-full mx-auto px-4 sm:px-8 py-6 space-y-6 flex-1">
        {dataError && (
          <div className="p-3.5 bg-rose-50 rounded-xl border border-rose-200 text-xs font-medium text-rose-800 flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{dataError}</span>
            </span>
            <button
              type="button"
              onClick={() => setDataError('')}
              className="text-rose-700 hover:text-rose-900 cursor-pointer"
              aria-label="Dismiss error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {adminActionMessage && (
          <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200 text-xs font-medium text-emerald-900 flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              {adminActionMessage}
            </span>
            <button
              type="button"
              onClick={() => setAdminActionMessage('')}
              className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
              aria-label="Dismiss message"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {dataLoading && !data && (
          <div className="py-24 text-center space-y-3">
            <div className="w-8 h-8 rounded-full border-[3px] border-[#E0D5C7] border-t-[#E05615] animate-spin mx-auto" />
            <p className="text-xs font-semibold text-[#7A6B60] uppercase tracking-wide">Loading Operations Data</p>
          </div>
        )}

        {/* ── OVERVIEW WORKSPACE ─────────────────────────────────────────────── */}
        {data && !selectedAdmin && (
          <>
            {/* Page Title + Add Sub-Admin Action */}
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h1 className="font-serif font-bold text-2xl text-[#24140E] tracking-tight">
                  Platform Oversight
                </h1>
                <p className="text-xs text-[#7A6B60] mt-0.5">
                  Monitor instructor rosters, custom assignments, student submissions, and curriculum overrides.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => openResetStudentModal()}
                  className="px-4 py-2 rounded-xl border border-[#D5C7B5] bg-white hover:bg-[#FAF7F2] text-[#24140E] text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs transition cursor-pointer"
                >
                  <Key className="w-3.5 h-3.5 text-[#E05615]" />
                  <span>Reset Student Password</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddAdminError('');
                    setNewAdminEmail('');
                    setNewAdminName('');
                    setNewAdminPassword('');
                    setShowNewAdminPassword(false);
                    setShowAddAdminModal(true);
                  }}
                  className="px-4 py-2 rounded-xl bg-[#E05615] hover:bg-[#C2410C] text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs transition cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Add Sub-Admin</span>
                </button>
              </div>
            </div>

            {/* Unified KPI Strip */}
            <div className="bg-white rounded-xl border border-[#E0D5C7] grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-[#EFE5D8]">
              <div className="p-4 sm:p-5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#7A6B60]">
                  Sub-Admins
                </div>
                <div className="text-2xl font-bold text-[#24140E] mt-1 tabular-nums">
                  {data.totalAdmins}
                </div>
              </div>

              <div className="p-4 sm:p-5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#7A6B60]">
                  Registered Students
                </div>
                <div className="text-2xl font-bold text-[#24140E] mt-1 tabular-nums">
                  {data.totalPlayers}
                </div>
              </div>

              <div className="p-4 sm:p-5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#7A6B60]">
                  Unrostered Students
                </div>
                <div className="text-2xl font-bold text-[#24140E] mt-1 tabular-nums">
                  {data.unrosteredStudents.length}
                </div>
              </div>

              <div className="p-4 sm:p-5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#7A6B60]">
                  Active Assignments
                </div>
                <div className="text-2xl font-bold text-[#24140E] mt-1 tabular-nums">
                  {totalAssignments}
                </div>
              </div>

              <div className="p-4 sm:p-5 col-span-2 lg:col-span-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#7A6B60]">
                  Total Submissions
                </div>
                <div className="text-2xl font-bold text-[#E05615] mt-1 tabular-nums">
                  {totalSubmissions}
                </div>
              </div>
            </div>

            {/* Directory Card with Tabs + Search */}
            <section className="bg-white rounded-xl border border-[#E0D5C7] overflow-hidden">
              <div className="px-5 pt-4 border-b border-[#E0D5C7] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                {/* Tabs */}
                <div className="flex items-center gap-6">
                  <button
                    onClick={() => { setMainTab('instructors'); setSearchQuery(''); }}
                    className={`pb-3 text-xs font-semibold border-b-2 transition cursor-pointer ${
                      mainTab === 'instructors'
                        ? 'border-[#E05615] text-[#24140E]'
                        : 'border-transparent text-[#7A6B60] hover:text-[#24140E]'
                    }`}
                  >
                    Sub-Admins ({data.admins.length})
                  </button>
                  <button
                    onClick={() => { setMainTab('unrostered'); setSearchQuery(''); }}
                    className={`pb-3 text-xs font-semibold border-b-2 transition cursor-pointer ${
                      mainTab === 'unrostered'
                        ? 'border-[#E05615] text-[#24140E]'
                        : 'border-transparent text-[#7A6B60] hover:text-[#24140E]'
                    }`}
                  >
                    Unrostered Students ({data.unrosteredStudents.length})
                  </button>
                </div>

                {/* Search Filter */}
                <div className="relative pb-3 sm:pb-2.5 w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-[#7A6B60] absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={mainTab === 'instructors' ? 'Filter instructors…' : 'Filter students…'}
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-[#D5C7B5] bg-[#FAF7F2] text-xs text-[#24140E] placeholder:text-[#A89A8E] focus:outline-none focus:ring-2 focus:ring-[#E05615]/30 focus:border-[#E05615]"
                  />
                </div>
              </div>

              {/* Tab 1: Sub-Admins Table */}
              {mainTab === 'instructors' && (
                <div className="overflow-x-auto">
                  {filteredAdmins.length === 0 ? (
                    <div className="py-12 text-center text-xs text-[#7A6B60]">
                      No instructors match your filter.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="bg-[#FAF7F2] border-b border-[#E0D5C7] text-[11px] font-semibold uppercase tracking-wider text-[#7A6B60]">
                          <th className="py-3 px-5">Instructor</th>
                          <th className="py-3 px-4">Email</th>
                          <th className="py-3 px-4 text-right">Roster</th>
                          <th className="py-3 px-4 text-right">Assignments</th>
                          <th className="py-3 px-4 text-right">Curriculum Edits</th>
                          <th className="py-3 px-4 text-right">Submissions</th>
                          <th className="py-3 px-5 text-right"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFE5D8]">
                        {filteredAdmins.map((admin) => {
                          const safeAssignments = Array.isArray(admin.assignments) ? admin.assignments : [];
                          const subTotal = safeAssignments.reduce((s, a) => s + (a?.submissionCount || 0), 0);
                          const actualEditedCities = getModifiedCities(admin.email).length;
                          return (
                            <tr
                              key={admin.email}
                              onClick={() => { setSelectedAdminEmail(admin.email); setDetailTab('assignments'); }}
                              className="hover:bg-[#FAF7F2] transition-colors cursor-pointer group"
                            >
                              <td className="py-3.5 px-5 font-semibold text-[#24140E]">
                                {admin.displayName}
                              </td>
                              <td className="py-3.5 px-4 font-mono text-xs text-[#7A6B60]">
                                {admin.email}
                              </td>
                              <td className="py-3.5 px-4 text-right tabular-nums text-xs font-semibold text-[#24140E]">
                                {admin.rosterCount}
                              </td>
                              <td className="py-3.5 px-4 text-right tabular-nums text-xs font-semibold text-[#24140E]">
                                {admin.assignments.length}
                              </td>
                              <td className="py-3.5 px-4 text-right tabular-nums text-xs font-semibold">
                                <span className={actualEditedCities > 0 ? 'text-[#E05615]' : 'text-[#7A6B60]'}>
                                  {actualEditedCities}
                                </span>
                              </td>
                              <td className="py-3.5 px-4 text-right tabular-nums text-xs font-semibold text-[#24140E]">
                                {subTotal}
                              </td>
                              <td className="py-3.5 px-5 text-right">
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#7A6B60] group-hover:text-[#E05615] transition-colors">
                                  Inspect
                                  <ChevronRight className="w-3.5 h-3.5" />
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              )}

              {/* Tab 2: Unrostered Students Table */}
              {mainTab === 'unrostered' && (
                <div className="overflow-x-auto">
                  {filteredUnrostered.length === 0 ? (
                    <div className="py-12 text-center text-xs text-[#7A6B60]">
                      No unrostered students found.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="bg-[#FAF7F2] border-b border-[#E0D5C7] text-[11px] font-semibold uppercase tracking-wider text-[#7A6B60]">
                          <th className="py-3 px-5">Student Name</th>
                          <th className="py-3 px-4">Email</th>
                          <th className="py-3 px-5 text-right">Access Scope</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFE5D8]">
                        {filteredUnrostered.map((s) => (
                          <tr key={s.email} className="hover:bg-[#FAF7F2]/60">
                            <td className="py-3 px-5 font-semibold text-[#24140E]">
                              {s.displayName || '—'}
                            </td>
                            <td className="py-3 px-4 font-mono text-xs text-[#7A6B60]">
                              {s.email}
                            </td>
                            <td className="py-3 px-5 text-right">
                              <button
                                type="button"
                                onClick={() => openResetStudentModal(s.email)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FAF7F2] hover:bg-amber-50 border border-[#E0D5C7] hover:border-amber-300 text-[11px] font-semibold text-[#24140E] cursor-pointer transition"
                              >
                                <Key className="w-3 h-3 text-[#E05615]" />
                                <span>Reset Password</span>
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </section>
          </>
        )}

        {/* ── INSTRUCTOR DETAIL WORKSPACE ─────────────────────────────────────── */}
        {data && selectedAdmin && (
          <div className="space-y-5">
            {/* Breadcrumb */}
            <div className="flex items-center gap-2 text-xs">
              <button
                onClick={() => setSelectedAdminEmail(null)}
                className="text-[#7A6B60] hover:text-[#24140E] font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>All Sub-Admins</span>
              </button>
              <span className="text-[#D5C7B5]">/</span>
              <span className="font-semibold text-[#24140E]">{selectedAdmin.displayName}</span>
            </div>

            {/* Instructor Header Card */}
            <div className="bg-white rounded-xl border border-[#E0D5C7] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="font-serif font-bold text-xl text-[#24140E]">
                  {selectedAdmin.displayName}
                </h2>
                <p className="text-xs font-mono text-[#7A6B60] mt-0.5">{selectedAdmin.email}</p>
              </div>
              <div className="flex flex-wrap items-center gap-6 text-xs">
                <div>
                  <span className="text-[#7A6B60] block">Roster</span>
                  <span className="font-bold text-base text-[#24140E] tabular-nums">{selectedAdmin.rosterCount}</span>
                </div>
                <div className="h-8 w-px bg-[#EFE5D8]" />
                <div>
                  <span className="text-[#7A6B60] block">Assignments</span>
                  <span className="font-bold text-base text-[#24140E] tabular-nums">{selectedAdmin.assignments.length}</span>
                </div>
                <div className="h-8 w-px bg-[#EFE5D8]" />
                <div>
                  <span className="text-[#7A6B60] block">Cities Edited</span>
                  <span className="font-bold text-base text-[#E05615] tabular-nums">{getModifiedCities(selectedAdmin.email).length}</span>
                </div>
                <div className="h-8 w-px bg-[#EFE5D8]" />
                <button
                  type="button"
                  disabled={revokingAdmin}
                  onClick={async () => {
                    const targetEmail = selectedAdmin.email;
                    if (!window.confirm(`Revoke access and permanently remove ${targetEmail} from the system?`)) return;
                    dashboardEpochRef.current += 1;
                    setRevokingAdmin(true);
                    const res = await saRemoveAdmin(targetEmail);
                    setRevokingAdmin(false);
                    if (res.success) {
                      void notifySubAdminChange(targetEmail, 'revoked');
                      broadcastCurriculumSyncSignal('subadmin');
                      setAdminActionMessage(`Sub-admin ${targetEmail} has been removed from the system.`);
                      setSelectedAdminEmail((prev) => (prev === targetEmail ? null : prev));
                      void loadDashboard(false);
                    } else {
                      setDataError(res.error || 'Failed to remove sub-admin.');
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                >
                  <UserMinus className="w-3.5 h-3.5" />
                  <span>{revokingAdmin ? 'Removing...' : 'Revoke & Remove'}</span>
                </button>
              </div>
            </div>

            {/* Detail Workspace Card */}
            <section className="bg-white rounded-xl border border-[#E0D5C7] overflow-hidden">
              <div className="px-5 pt-3.5 border-b border-[#E0D5C7] flex items-center gap-6">
                <button
                  onClick={() => setDetailTab('assignments')}
                  className={`pb-3 text-xs font-semibold border-b-2 transition cursor-pointer ${
                    detailTab === 'assignments'
                      ? 'border-[#E05615] text-[#24140E]'
                      : 'border-transparent text-[#7A6B60] hover:text-[#24140E]'
                  }`}
                >
                  Assignments &amp; Submissions ({selectedAdmin.assignments.length})
                </button>
                <button
                  onClick={() => setDetailTab('roster')}
                  className={`pb-3 text-xs font-semibold border-b-2 transition cursor-pointer ${
                    detailTab === 'roster'
                      ? 'border-[#E05615] text-[#24140E]'
                      : 'border-transparent text-[#7A6B60] hover:text-[#24140E]'
                  }`}
                >
                  Roster ({selectedAdmin.rosterCount})
                </button>
                <button
                  onClick={() => setDetailTab('curriculum')}
                  className={`pb-3 text-xs font-semibold border-b-2 transition cursor-pointer ${
                    detailTab === 'curriculum'
                      ? 'border-[#E05615] text-[#24140E]'
                      : 'border-transparent text-[#7A6B60] hover:text-[#24140E]'
                  }`}
                >
                  Curriculum Overrides ({getModifiedCities(selectedAdmin.email).length})
                </button>
              </div>

              {/* Detail Tab 1: Assignments & Submissions */}
              {detailTab === 'assignments' && (
                <div className="p-5 space-y-4">
                  {selectedAdmin.assignments.length === 0 ? (
                    <div className="py-10 text-center text-xs text-[#7A6B60]">
                      This instructor has not created any assignments.
                    </div>
                  ) : (
                    (Array.isArray(selectedAdmin.assignments) ? selectedAdmin.assignments : []).map((a) => {
                      const rawSubs = selectedAdmin.submissions?.[a.id];
                      const subs: Record<string, any> = {};
                      if (rawSubs && typeof rawSubs === 'object' && !Array.isArray(rawSubs)) {
                        for (const [k, v] of Object.entries(rawSubs)) {
                          const norm = String(k || '').trim().toLowerCase();
                          if (norm && v && typeof v === 'object') subs[norm] = v;
                        }
                      }
                      const submittedEmails = Object.keys(subs);
                      const safeRoster = Array.isArray(selectedAdmin.roster) ? selectedAdmin.roster : [];
                      const notSubmitted = safeRoster.filter((e) => !subs[String(e || '').trim().toLowerCase()]);
                      return (
                        <div key={a.id} className="rounded-xl border border-[#E0D5C7] overflow-hidden">
                          <div className="px-4 py-3 bg-[#FAF7F2] border-b border-[#E0D5C7] flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="font-semibold text-sm text-[#24140E]">{a.title}</div>
                              <div className="text-[11px] text-[#7A6B60] mt-0.5">
                                Type: <span className="uppercase font-semibold">{a.type}</span> · {a.questionCount} questions
                                {a.startDate && ` · Starts ${new Date(a.startDate).toLocaleDateString()}`}
                                {a.deadline && ` · Due ${new Date(a.deadline).toLocaleDateString()}`}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 text-xs tabular-nums">
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold">
                                <CheckCircle2 className="w-3 h-3" />
                                {submittedEmails.length} submitted
                              </span>
                              <span className="px-2.5 py-0.5 rounded-md bg-white text-[#7A6B60] border border-[#E0D5C7] font-semibold">
                                {notSubmitted.length} pending
                              </span>
                            </div>
                          </div>

                          {submittedEmails.length > 0 ? (
                            <table className="w-full text-left border-collapse text-xs">
                              <thead>
                                <tr className="border-b border-[#EFE5D8] text-[11px] font-semibold text-[#7A6B60] uppercase tracking-wider">
                                  <th className="py-2 px-4">Student Email</th>
                                  <th className="py-2 px-4">Submitted At</th>
                                  <th className="py-2 px-4 text-right">Score</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#EFE5D8]">
                                {submittedEmails.map((studentEmail) => {
                                  const sub = subs[studentEmail];
                                  const rawResults = sub?.questionResults;
                                  const results: any[] = Array.isArray(rawResults)
                                    ? rawResults
                                    : rawResults && typeof rawResults === 'object'
                                    ? Object.values(rawResults)
                                    : [];
                                  const gradedResults = results.filter((r: any) => r?.isCorrect !== null && r?.isCorrect !== undefined);
                                  const total = typeof sub?.autoTotal === 'number' ? sub.autoTotal : gradedResults.length;
                                  const correct = typeof sub?.autoScore === 'number'
                                    ? sub.autoScore
                                    : gradedResults.filter((r: any) => Boolean(r?.isCorrect)).length;
                                  return (
                                    <tr key={studentEmail}>
                                      <td className="py-2.5 px-4 font-mono text-[#24140E]">{studentEmail}</td>
                                      <td className="py-2.5 px-4 text-[#7A6B60]">
                                        {sub?.submittedAt ? new Date(sub.submittedAt).toLocaleString() : '—'}
                                      </td>
                                      <td className="py-2.5 px-4 text-right font-semibold tabular-nums">
                                        {total > 0 ? (
                                          <span className={correct === total ? 'text-emerald-700' : 'text-[#24140E]'}>
                                            {correct} / {total}
                                          </span>
                                        ) : '—'}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          ) : (
                            <div className="px-4 py-3 text-xs text-[#7A6B60]">No submissions recorded yet.</div>
                          )}

                          {notSubmitted.length > 0 && selectedAdmin.rosterCount > 0 && (
                            <div className="px-4 py-2.5 bg-[#FAF7F2]/60 border-t border-[#EFE5D8] text-[11px] text-[#7A6B60]">
                              <span className="font-semibold text-[#4A3B32]">Pending:</span> {notSubmitted.join(', ')}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {/* Detail Tab 2: Roster */}
              {detailTab === 'roster' && (
                <div className="overflow-x-auto">
                  {(!Array.isArray(selectedAdmin.roster) || selectedAdmin.roster.length === 0) ? (
                    <div className="py-10 text-center text-xs text-[#7A6B60]">
                      No students in this instructor&apos;s roster.
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-[#FAF7F2] border-b border-[#E0D5C7] text-[11px] font-semibold uppercase tracking-wider text-[#7A6B60]">
                          <th className="py-2.5 px-5">#</th>
                          <th className="py-2.5 px-4">Student Email</th>
                          <th className="py-2.5 px-5 text-right">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFE5D8]">
                        {(Array.isArray(selectedAdmin.roster) ? selectedAdmin.roster : []).map((email, idx) => (
                          <tr key={email}>
                            <td className="py-2.5 px-5 text-[#7A6B60] tabular-nums w-12">{idx + 1}</td>
                            <td className="py-2.5 px-4 font-mono text-[#24140E]">{email}</td>
                            <td className="py-2.5 px-5 text-right">
                              <div className="inline-flex items-center gap-2">
                                <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold">
                                  Enrolled
                                </span>
                                <button
                                  type="button"
                                  onClick={() => openResetStudentModal(email)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FAF7F2] hover:bg-amber-50 border border-[#E0D5C7] hover:border-amber-300 text-[11px] font-semibold text-[#24140E] cursor-pointer transition"
                                  title="Reset password for this student (Master Admin only)"
                                >
                                  <Key className="w-3 h-3 text-[#E05615]" />
                                  <span>Reset Password</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}

              {/* Detail Tab 3: Curriculum Overrides */}
              {detailTab === 'curriculum' && (() => {
                const modifiedCities = getModifiedCities(selectedAdmin.email);
                return (
                  <div className="overflow-x-auto">
                    {modifiedCities.length === 0 ? (
                      <div className="py-10 text-center text-xs text-[#7A6B60]">
                        No custom curriculum overrides saved by this instructor.
                      </div>
                    ) : (
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-[#FAF7F2] border-b border-[#E0D5C7] text-[11px] font-semibold uppercase tracking-wider text-[#7A6B60]">
                            <th className="py-2.5 px-5">City</th>
                            <th className="py-2.5 px-4">Region / ID</th>
                            <th className="py-2.5 px-4 text-right">Levels</th>
                            <th className="py-2.5 px-4 text-right">Total Questions</th>
                            <th className="py-2.5 px-5 text-right">Modified Questions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EFE5D8]">
                          {modifiedCities.map(({ city, levelsCount, questionsCount, changedQuestions }, idx) => (
                            <tr key={city?.id || idx}>
                              <td className="py-2.5 px-5 font-semibold text-[#24140E]">
                                {city?.name || city?.title || `City ${idx + 1}`}
                              </td>
                              <td className="py-2.5 px-4 font-mono text-[#7A6B60]">
                                {city?.id || '—'}
                              </td>
                              <td className="py-2.5 px-4 text-right tabular-nums text-[#24140E]">
                                {levelsCount}
                              </td>
                              <td className="py-2.5 px-4 text-right tabular-nums text-[#24140E]">
                                {questionsCount}
                              </td>
                              <td className="py-2.5 px-5 text-right tabular-nums font-semibold text-[#E05615]">
                                {changedQuestions}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                );
              })()}
            </section>
          </div>
        )}
      </main>

      {/* Add / Update Sub-Admin Modal */}
      {showAddAdminModal && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => { if (!addAdminSaving) setShowAddAdminModal(false); }}
        >
          <div
            className="max-w-md w-full bg-white rounded-2xl border border-[#E0D5C7] shadow-xl p-6 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#E05615]/10 border border-[#E05615]/20 text-[#E05615] flex items-center justify-center">
                  <UserPlus className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-serif font-bold text-base text-[#24140E]">
                    Add / Update Sub-Admin
                  </h3>
                  <p className="text-[11px] text-[#7A6B60]">
                    Set instructor login ID (email) and password for /admin/login.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={addAdminSaving}
                onClick={() => setShowAddAdminModal(false)}
                className="p-1.5 rounded-lg hover:bg-[#FAF7F2] text-[#7A6B60] cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {addAdminError && (
              <div className="p-3 bg-rose-50 rounded-xl border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{addAdminError}</span>
              </div>
            )}

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (addAdminSaving) return;
                const submittedEmail = newAdminEmail.trim().toLowerCase();
                const submittedName = newAdminName;
                const submittedPassword = newAdminPassword;
                setAddAdminError('');
                setAddAdminSaving(true);
                dashboardEpochRef.current += 1;
                const res = await saCreateAdmin(submittedEmail, submittedPassword, submittedName);
                setAddAdminSaving(false);
                if (res.success) {
                  void notifySubAdminChange(submittedEmail, 'updated');
                  broadcastCurriculumSyncSignal('subadmin');
                  setNewAdminPassword('');
                  setShowAddAdminModal(false);
                  setAdminActionMessage(
                    res.updated
                      ? `Sub-admin credentials updated for ${submittedEmail}.`
                      : `Sub-admin account created for ${submittedEmail}.`
                  );
                  void loadDashboard(true);
                } else {
                  setAddAdminError(res.error || 'Failed to save sub-admin.');
                }
              }}
              className="space-y-4"
            >
              <div>
                <label className="block text-xs font-semibold text-[#4A3B32] mb-1">
                  Instructor Email ID *
                </label>
                <input
                  type="email"
                  required
                  value={newAdminEmail}
                  onChange={(e) => setNewAdminEmail(e.target.value)}
                  placeholder="instructor@school.edu"
                  className="w-full px-3.5 py-2 rounded-xl border border-[#D5C7B5] bg-[#FAF7F2] text-sm text-[#24140E] focus:outline-none focus:ring-2 focus:ring-[#E05615]/40"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#4A3B32] mb-1">
                  Instructor Name
                </label>
                <input
                  type="text"
                  value={newAdminName}
                  onChange={(e) => setNewAdminName(e.target.value)}
                  placeholder="e.g. Prof. Elena Gómez"
                  className="w-full px-3.5 py-2 rounded-xl border border-[#D5C7B5] bg-[#FAF7F2] text-sm text-[#24140E] focus:outline-none focus:ring-2 focus:ring-[#E05615]/40"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#4A3B32] mb-1">
                  Password * (min 8 characters)
                </label>
                <div className="relative">
                  <input
                    type={showNewAdminPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    maxLength={128}
                    value={newAdminPassword}
                    onChange={(e) => setNewAdminPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="w-full pl-3.5 pr-10 py-2 rounded-xl border border-[#D5C7B5] bg-[#FAF7F2] text-sm text-[#24140E] focus:outline-none focus:ring-2 focus:ring-[#E05615]/40"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewAdminPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#7A6B60] hover:text-[#24140E] cursor-pointer"
                    aria-label={showNewAdminPassword ? 'Hide password' : 'Show password'}
                  >
                    {showNewAdminPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={addAdminSaving}
                  onClick={() => setShowAddAdminModal(false)}
                  className="px-4 py-2 rounded-xl border border-[#D5C7B5] bg-white hover:bg-[#FAF7F2] text-xs font-semibold text-[#4A3B32] cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addAdminSaving}
                  className="px-4 py-2 rounded-xl bg-[#E05615] hover:bg-[#C2410C] text-white text-xs font-semibold shadow-xs transition cursor-pointer disabled:opacity-50"
                >
                  {addAdminSaving ? 'Saving...' : 'Save Sub-Admin'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Reset Student Password Modal (Master Admin Only) */}
      {showResetStudentModal && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => { if (!resetStudentSaving) setShowResetStudentModal(false); }}
        >
          <div
            className="max-w-md w-full bg-white rounded-2xl border border-[#E0D5C7] shadow-xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#E05615]/10 border border-[#E05615]/20 text-[#E05615] flex items-center justify-center">
                  <Key className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-serif font-bold text-base text-[#24140E]">
                    Reset Student Password
                  </h3>
                  <p className="text-[11px] text-[#7A6B60]">
                    Master Admin only. Targets student accounts while preserving progress.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={resetStudentSaving}
                onClick={() => setShowResetStudentModal(false)}
                className="p-1.5 rounded-lg hover:bg-[#FAF7F2] text-[#7A6B60] cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {resetStudentError && (
              <div className="p-3 bg-rose-50 rounded-xl border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{resetStudentError}</span>
              </div>
            )}

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (resetStudentSaving) return;
                setResetStudentError('');
                if (!resetIdentityConfirmed) {
                  setResetStudentError('Please confirm that you verified the student’s identity.');
                  return;
                }
                const targetEmail = resetStudentEmail.trim().toLowerCase();
                const verifiedName = resetVerifiedName;
                const nextPass = resetNewPassword;
                setResetStudentSaving(true);
                const res = await saResetStudentPassword({
                  studentEmail: targetEmail,
                  verifiedStudentName: verifiedName,
                  newPassword: nextPass,
                  identityVerified: true
                });
                setResetStudentSaving(false);
                if (res.success) {
                  setResetNewPassword('');
                  setShowResetStudentModal(false);
                  setAdminActionMessage(
                    `Password reset completed for student ${res.studentEmail || targetEmail}. Progress was preserved.`
                  );
                } else {
                  setResetStudentError(res.error || 'Failed to reset student password.');
                }
              }}
              className="space-y-3.5"
            >
              <div>
                <label className="block text-xs font-semibold text-[#4A3B32] mb-1">
                  Student Email ID *
                </label>
                <input
                  type="email"
                  list="sa-students-datalist"
                  required
                  value={resetStudentEmail}
                  onChange={(e) => setResetStudentEmail(e.target.value)}
                  placeholder="student@college.edu"
                  className="w-full px-3.5 py-2 rounded-xl border border-[#D5C7B5] bg-[#FAF7F2] text-sm text-[#24140E] focus:outline-none focus:ring-2 focus:ring-[#E05615]/40"
                />
                {Array.isArray(data?.allStudents) && data.allStudents.length > 0 && (
                  <datalist id="sa-students-datalist">
                    {data.allStudents.map((s) => (
                      <option key={s.email} value={s.email}>
                        {s.displayName}
                      </option>
                    ))}
                  </datalist>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#4A3B32] mb-1">
                  Verified Student Registered Name *
                </label>
                <input
                  type="text"
                  required
                  value={resetVerifiedName}
                  onChange={(e) => setResetVerifiedName(e.target.value)}
                  placeholder="Exact student display name"
                  className="w-full px-3.5 py-2 rounded-xl border border-[#D5C7B5] bg-[#FAF7F2] text-sm text-[#24140E] focus:outline-none focus:ring-2 focus:ring-[#E05615]/40"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#4A3B32] mb-1">
                  New Temporary Password * (min 6 characters)
                </label>
                <div className="relative">
                  <input
                    type={showResetStudentPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    maxLength={128}
                    value={resetNewPassword}
                    onChange={(e) => setResetNewPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full pl-3.5 pr-10 py-2 rounded-xl border border-[#D5C7B5] bg-[#FAF7F2] text-sm text-[#24140E] focus:outline-none focus:ring-2 focus:ring-[#E05615]/40"
                  />
                  <button
                    type="button"
                    onClick={() => setShowResetStudentPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#7A6B60] hover:text-[#24140E] cursor-pointer"
                    aria-label={showResetStudentPassword ? 'Hide password' : 'Show password'}
                  >
                    {showResetStudentPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <label className="flex items-start gap-2 text-xs text-[#24140E] bg-[#FAF7F2] p-2.5 rounded-xl border border-[#E0D5C7] cursor-pointer">
                <input
                  type="checkbox"
                  checked={resetIdentityConfirmed}
                  onChange={(e) => setResetIdentityConfirmed(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I confirm I have verified this student&apos;s identity and they hold a student account.
                </span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={resetStudentSaving}
                  onClick={() => setShowResetStudentModal(false)}
                  className="px-4 py-2 rounded-xl border border-[#D5C7B5] bg-white hover:bg-[#FAF7F2] text-xs font-semibold text-[#4A3B32] cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={resetStudentSaving}
                  className="px-4 py-2 rounded-xl bg-[#E05615] hover:bg-[#C2410C] text-white text-xs font-semibold shadow-xs transition cursor-pointer disabled:opacity-50"
                >
                  {resetStudentSaving ? 'Resetting...' : 'Reset Student Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default SuperAdminScreen;

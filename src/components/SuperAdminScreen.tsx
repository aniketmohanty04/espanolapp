/**
 * SuperAdminScreen – Master Super-Admin Dashboard
 *
 * Access ONLY via the secret path configured in App.tsx.
 * Matches the warm editorial ¡Aventura Española! Admin Portal design system.
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  Shield,
  Lock,
  Key,
  LogOut,
  ArrowLeft,
  RefreshCw,
  Users,
  ClipboardList,
  BookOpen,
  AlertTriangle,
  ChevronRight,
  FileCode,
  UserCheck,
  CheckCircle2,
  Clock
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
    return { success: false, error: data.message || data.error || `Login failed (${res.status})` };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      return { success: false, error: 'Request timed out. Please refresh and try again.' };
    }
    return { success: false, error: 'Network error connecting to super-admin API.' };
  } finally {
    window.clearTimeout(timeout);
  }
}

async function saSession(): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}?action=session`, { credentials: 'include' });
    return res.ok;
  } catch {
    return false;
  }
}

async function saLogout(): Promise<void> {
  await fetch(`${BASE}?action=logout`, { method: 'POST', credentials: 'include' });
}

async function saDashboard(): Promise<DashboardData | null> {
  try {
    const res = await fetch(`${BASE}?action=dashboard`, { credentials: 'include' });
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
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
  const [selectedAdmin, setSelectedAdmin] = useState<AdminSummary | null>(null);
  const [showRaw, setShowRaw] = useState(false);

  useEffect(() => {
    saSession().then(ok => setPhase(ok ? 'dashboard' : 'login'));
  }, []);

  const loadDashboard = useCallback(async () => {
    setDataLoading(true);
    setDataError('');
    const d = await saDashboard();
    if (d) {
      setData(d);
    } else {
      setDataError('Failed to load dashboard data. Session may have expired.');
      setPhase('login');
    }
    setDataLoading(false);
  }, []);

  useEffect(() => {
    if (phase === 'dashboard') loadDashboard();
  }, [phase, loadDashboard]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    setLoginLoading(true);
    try {
      const result = await saLogin(loginUsername.trim(), loginPassword);
      if (result.success) {
        setPhase('dashboard');
      } else {
        setLoginError(result.error || 'Login failed');
      }
    } finally {
      setLoginLoading(false);
    }
  };

  const handleLogout = async () => {
    await saLogout();
    setData(null);
    setSelectedAdmin(null);
    setPhase('login');
  };

  // ── Checking ───────────────────────────────────────────────────────────────
  if (phase === 'checking') {
    return (
      <div className="min-h-screen bg-[#FAF7F2] text-[#24140E] flex flex-col justify-center items-center p-4 font-sans">
        <div className="flex flex-col items-center space-y-3">
          <div className="w-10 h-10 rounded-full border-4 border-[#E0D5C7] border-t-[#E05615] animate-spin" />
          <p className="text-sm font-bold text-[#7A6B60]">Verificando sesión…</p>
        </div>
      </div>
    );
  }

  // ── Login ──────────────────────────────────────────────────────────────────
  if (phase === 'login') {
    return (
      <div className="min-h-screen bg-[#FAF7F2] text-[#24140E] flex flex-col justify-center items-center p-4 font-sans">
        <div className="max-w-md w-full bg-white rounded-3xl border border-[#E0D5C7] shadow-xl p-8 space-y-6">
          <div className="text-center space-y-2">
            <div className="w-16 h-16 bg-[#E05615]/10 rounded-2xl flex items-center justify-center mx-auto text-[#E05615] border border-[#E05615]/20 shadow-xs">
              <Shield className="w-8 h-8" />
            </div>
            <h1 className="text-2xl font-black font-serif text-[#24140E]">
              Master Control Panel
            </h1>
            <p className="text-xs text-[#7A6B60] leading-relaxed">
              ¡Aventura Española! Super-Admin overview of all sub-admins, rosters, assignments, and curriculum edits.
            </p>
          </div>

          <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-xs text-amber-900 flex items-start space-x-2">
            <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="leading-tight">
              <strong>Restricted Access:</strong> Master administrator credentials are verified server-side via environment variables.
            </div>
          </div>

          {loginError && (
            <div className="p-3 bg-rose-50 rounded-xl border border-rose-200 text-xs text-rose-800 flex items-start space-x-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{loginError}</span>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-[#4A3B32] mb-1">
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
                className="w-full px-4 py-2.5 rounded-xl border border-[#D5C7B5] bg-[#FAF7F2] text-sm focus:outline-none focus:ring-2 focus:ring-[#E05615]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#4A3B32] mb-1">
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
                className="w-full px-4 py-2.5 rounded-xl border border-[#D5C7B5] bg-[#FAF7F2] text-sm focus:outline-none focus:ring-2 focus:ring-[#E05615]"
              />
            </div>

            <button
              type="submit"
              disabled={loginLoading}
              className="w-full py-3 bg-[#E05615] hover:bg-[#C2410C] text-white rounded-xl font-bold text-sm shadow-md transition-all flex items-center justify-center space-x-2 disabled:opacity-50 cursor-pointer"
            >
              <Key className="w-4 h-4" />
              <span>{loginLoading ? 'Verifying...' : 'Sign In to Master Panel'}</span>
            </button>
          </form>

          <div className="pt-2 border-t border-[#EFE5D8] flex items-center justify-between">
            <button
              onClick={onExit}
              className="text-xs text-[#7A6B60] hover:text-[#24140E] font-bold flex items-center space-x-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Game</span>
            </button>
            <span className="text-[10px] text-[#A89A8E]">
              HMAC-SHA256 • HttpOnly
            </span>
          </div>
        </div>
      </div>
    );
  }

  // ── Dashboard ──────────────────────────────────────────────────────────────
  const totalAssignments = data ? data.admins.reduce((s, a) => s + a.assignments.length, 0) : 0;

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#24140E] flex flex-col font-sans">
      {/* Top Header */}
      <header className="bg-white border-b border-[#E0D5C7] sticky top-0 z-30 shadow-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center space-x-3">
            <div className="w-9 h-9 rounded-xl bg-[#E05615] text-white flex items-center justify-center shadow-xs">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-serif font-black text-base sm:text-lg text-[#24140E] leading-tight">
                Master Super-Admin Dashboard
              </h1>
              <p className="text-[11px] text-[#7A6B60]">
                All Sub-Admins, Rosters &amp; Activity Overview
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-2">
            <button
              onClick={loadDashboard}
              disabled={dataLoading}
              className="px-3 py-1.5 rounded-xl border border-[#D5C7B5] bg-white hover:bg-[#F2ECE1] text-[#24140E] text-xs font-bold flex items-center space-x-1.5 transition cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#E05615] ${dataLoading ? 'animate-spin' : ''}`} />
              <span>{dataLoading ? 'Refreshing...' : 'Refresh'}</span>
            </button>

            <button
              onClick={onExit}
              className="px-3.5 py-1.5 rounded-xl bg-[#E05615] hover:bg-[#C2410C] text-white text-xs font-bold flex items-center space-x-1.5 shadow-xs transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Game</span>
            </button>

            <button
              onClick={handleLogout}
              className="p-1.5 rounded-xl border border-[#D5C7B5] bg-white hover:bg-rose-50 text-rose-600 transition cursor-pointer"
              title="Sign Out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6 flex-1">
        {dataError && (
          <div className="p-4 bg-rose-50 rounded-2xl border border-rose-200 text-sm text-rose-800 flex items-center space-x-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{dataError}</span>
          </div>
        )}

        {dataLoading && !data && (
          <div className="py-20 text-center space-y-3">
            <div className="w-10 h-10 rounded-full border-4 border-[#E0D5C7] border-t-[#E05615] animate-spin mx-auto" />
            <p className="text-sm font-bold text-[#7A6B60]">Loading system activity…</p>
          </div>
        )}

        {data && !selectedAdmin && (
          <>
            {/* Summary Stats */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
              <div className="bg-white rounded-2xl border border-[#E0D5C7] p-4 shadow-xs">
                <div className="flex items-center justify-between text-[#7A6B60] text-xs font-bold mb-1">
                  <span>Sub-Admins</span>
                  <Shield className="w-4 h-4 text-[#E05615]" />
                </div>
                <div className="text-2xl font-black font-serif text-[#24140E]">{data.totalAdmins}</div>
              </div>

              <div className="bg-white rounded-2xl border border-[#E0D5C7] p-4 shadow-xs">
                <div className="flex items-center justify-between text-[#7A6B60] text-xs font-bold mb-1">
                  <span>Students</span>
                  <Users className="w-4 h-4 text-[#E05615]" />
                </div>
                <div className="text-2xl font-black font-serif text-[#24140E]">{data.totalPlayers}</div>
              </div>

              <div className="bg-white rounded-2xl border border-[#E0D5C7] p-4 shadow-xs">
                <div className="flex items-center justify-between text-[#7A6B60] text-xs font-bold mb-1">
                  <span>Unrostered</span>
                  <UserCheck className="w-4 h-4 text-amber-600" />
                </div>
                <div className="text-2xl font-black font-serif text-[#24140E]">{data.unrosteredStudents.length}</div>
              </div>

              <div className="bg-white rounded-2xl border border-[#E0D5C7] p-4 shadow-xs">
                <div className="flex items-center justify-between text-[#7A6B60] text-xs font-bold mb-1">
                  <span>Assignments</span>
                  <ClipboardList className="w-4 h-4 text-[#E05615]" />
                </div>
                <div className="text-2xl font-black font-serif text-[#24140E]">{totalAssignments}</div>
              </div>

              <div className="bg-white rounded-2xl border border-[#E0D5C7] p-4 shadow-xs col-span-2 sm:col-span-1">
                <div className="flex items-center justify-between text-[#7A6B60] text-xs font-bold mb-1">
                  <span>Last Synced</span>
                  <Clock className="w-4 h-4 text-emerald-600" />
                </div>
                <div className="text-lg font-black font-serif text-[#24140E]">
                  {new Date(data.generatedAt).toLocaleTimeString()}
                </div>
              </div>
            </div>

            {/* Sub-Admins Table */}
            <section className="bg-white rounded-2xl border border-[#E0D5C7] shadow-xs overflow-hidden">
              <div className="px-5 py-4 border-b border-[#EFE5D8] flex items-center justify-between">
                <div>
                  <h2 className="font-serif font-black text-base text-[#24140E]">
                    Sub-Admins (Profesores) — Activity Overview
                  </h2>
                  <p className="text-xs text-[#7A6B60]">
                    Click &ldquo;View Details&rdquo; on any instructor to inspect their roster, assignments, submissions, and curriculum edits.
                  </p>
                </div>
              </div>

              {data.admins.length === 0 ? (
                <div className="p-8 text-center text-sm text-[#7A6B60]">
                  No sub-admins registered yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="bg-[#FAF7F2] border-b border-[#E0D5C7] text-[11px] font-bold uppercase tracking-wider text-[#7A6B60]">
                        <th className="py-3 px-4">Instructor Email</th>
                        <th className="py-3 px-4">Name</th>
                        <th className="py-3 px-4 text-center">Roster</th>
                        <th className="py-3 px-4 text-center">Assignments</th>
                        <th className="py-3 px-4 text-center">Curriculum Edits</th>
                        <th className="py-3 px-4 text-center">Submissions</th>
                        <th className="py-3 px-4 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFE5D8]">
                      {data.admins.map((admin) => {
                        const subTotal = admin.assignments.reduce((s, a) => s + a.submissionCount, 0);
                        return (
                          <tr key={admin.email} className="hover:bg-[#FAF7F2]/70 transition-colors">
                            <td className="py-3 px-4 font-mono text-xs text-[#24140E]">{admin.email}</td>
                            <td className="py-3 px-4 font-semibold text-[#24140E]">{admin.displayName}</td>
                            <td className="py-3 px-4 text-center">
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#F2ECE1] text-[#4A3B32]">
                                {admin.rosterCount}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-center">
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#F2ECE1] text-[#4A3B32]">
                                {admin.assignments.length}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-center">
                              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold ${
                                admin.curriculumEditCount > 0
                                  ? 'bg-[#E05615]/15 text-[#C2410C]'
                                  : 'bg-[#F2ECE1] text-[#7A6B60]'
                              }`}>
                                {admin.curriculumEditCount}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-center">
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                                {subTotal}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right">
                              <button
                                onClick={() => setSelectedAdmin(admin)}
                                className="inline-flex items-center space-x-1 px-3 py-1.5 rounded-xl bg-[#FAF7F2] hover:bg-[#E05615] hover:text-white border border-[#D5C7B5] hover:border-[#E05615] text-xs font-bold text-[#24140E] transition cursor-pointer"
                              >
                                <span>View Details</span>
                                <ChevronRight className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Unrostered Students */}
            {data.unrosteredStudents.length > 0 && (
              <section className="bg-white rounded-2xl border border-[#E0D5C7] p-5 shadow-xs space-y-3">
                <div>
                  <h2 className="font-serif font-black text-base text-[#24140E]">
                    Unrostered Students ({data.unrosteredStudents.length})
                  </h2>
                  <p className="text-xs text-[#7A6B60]">
                    Registered students not assigned to any instructor&apos;s roster. They solve factory-default curriculum questions only.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {data.unrosteredStudents.map((s) => (
                    <div
                      key={s.email}
                      className="px-3 py-1.5 rounded-xl bg-[#FAF7F2] border border-[#E0D5C7] text-xs flex items-center space-x-2"
                    >
                      <span className="font-bold text-[#24140E]">{s.displayName || s.email}</span>
                      <span className="text-[#7A6B60] font-mono">{s.email}</span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Raw JSON Inspector */}
            <section className="bg-white rounded-2xl border border-[#E0D5C7] p-5 shadow-xs">
              <button
                onClick={() => setShowRaw((r) => !r)}
                className="px-3 py-1.5 rounded-xl border border-[#D5C7B5] bg-[#FAF7F2] hover:bg-[#F2ECE1] text-xs font-bold text-[#24140E] flex items-center space-x-1.5 cursor-pointer"
              >
                <FileCode className="w-3.5 h-3.5 text-[#E05615]" />
                <span>{showRaw ? 'Hide Raw JSON' : 'Show Raw JSON'}</span>
              </button>
              {showRaw && (
                <pre className="mt-3 p-4 rounded-xl bg-[#FAF7F2] border border-[#E0D5C7] text-[11px] font-mono text-[#4A3B32] overflow-x-auto max-h-96">
                  {JSON.stringify(data.raw, null, 2)}
                </pre>
              )}
            </section>
          </>
        )}

        {/* Sub-Admin Drilldown */}
        {data && selectedAdmin && (
          <div className="space-y-5">
            <button
              onClick={() => setSelectedAdmin(null)}
              className="px-3.5 py-2 rounded-xl border border-[#D5C7B5] bg-white hover:bg-[#F2ECE1] text-xs font-bold text-[#24140E] inline-flex items-center space-x-1.5 shadow-xs cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Overview</span>
            </button>

            <div className="bg-white rounded-2xl border border-[#E0D5C7] p-5 shadow-xs flex items-center space-x-4">
              <div className="w-12 h-12 rounded-2xl bg-[#E05615]/10 border border-[#E05615]/20 text-[#E05615] flex items-center justify-center">
                <Users className="w-6 h-6" />
              </div>
              <div>
                <h2 className="font-serif font-black text-lg text-[#24140E]">{selectedAdmin.displayName}</h2>
                <p className="text-xs font-mono text-[#7A6B60]">{selectedAdmin.email}</p>
              </div>
            </div>

            {/* Roster */}
            <section className="bg-white rounded-2xl border border-[#E0D5C7] p-5 shadow-xs space-y-3">
              <h3 className="font-serif font-black text-base text-[#24140E]">
                Teachership Roster ({selectedAdmin.rosterCount} students)
              </h3>
              {selectedAdmin.roster.length === 0 ? (
                <p className="text-xs text-[#7A6B60] italic">No students added to this instructor&apos;s roster yet.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {selectedAdmin.roster.map((email) => (
                    <span
                      key={email}
                      className="px-3 py-1 rounded-full bg-[#FAF7F2] border border-[#E0D5C7] text-xs font-mono text-[#4A3B32]"
                    >
                      {email}
                    </span>
                  ))}
                </div>
              )}
            </section>

            {/* Assignments & Submissions */}
            <section className="bg-white rounded-2xl border border-[#E0D5C7] p-5 shadow-xs space-y-4">
              <h3 className="font-serif font-black text-base text-[#24140E]">
                Assignments &amp; Tests ({selectedAdmin.assignments.length})
              </h3>
              {selectedAdmin.assignments.length === 0 ? (
                <p className="text-xs text-[#7A6B60] italic">No assignments created by this instructor.</p>
              ) : (
                <div className="space-y-3">
                  {selectedAdmin.assignments.map((a) => {
                    const subs = selectedAdmin.submissions[a.id] || {};
                    const submittedEmails = Object.keys(subs);
                    const notSubmitted = selectedAdmin.roster.filter((e) => !subs[e]);
                    return (
                      <div key={a.id} className="p-4 rounded-xl bg-[#FAF7F2] border border-[#E0D5C7] space-y-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="font-bold text-sm text-[#24140E]">{a.title}</div>
                            <div className="text-xs text-[#7A6B60]">
                              Type: <strong>{a.type}</strong> · Questions: <strong>{a.questionCount}</strong>
                              {a.startDate && ` · Start: ${new Date(a.startDate).toLocaleDateString()}`}
                              {a.deadline && ` · Due: ${new Date(a.deadline).toLocaleDateString()}`}
                            </div>
                          </div>
                          <div className="flex items-center space-x-2">
                            <span className="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>{a.submissionCount} submitted</span>
                            </span>
                            <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                              notSubmitted.length > 0
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : 'bg-[#F2ECE1] text-[#7A6B60]'
                            }`}>
                              {notSubmitted.length} pending
                            </span>
                          </div>
                        </div>

                        {submittedEmails.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="text-xs font-bold text-[#4A3B32]">Student Responses:</div>
                            {submittedEmails.map((studentEmail) => {
                              const sub = subs[studentEmail];
                              const results: any[] = sub?.questionResults || [];
                              const correct = results.filter((r: any) => r.isCorrect).length;
                              const total = results.length;
                              return (
                                <div
                                  key={studentEmail}
                                  className="px-3 py-2 rounded-lg bg-white border border-[#E0D5C7] flex flex-wrap items-center justify-between gap-2 text-xs"
                                >
                                  <div>
                                    <span className="font-mono font-bold text-[#24140E]">{studentEmail}</span>
                                    <span className="text-[#7A6B60] ml-2">
                                      {sub?.submittedAt ? new Date(sub.submittedAt).toLocaleString() : ''}
                                    </span>
                                  </div>
                                  {total > 0 && (
                                    <span className={`font-bold ${correct === total ? 'text-emerald-700' : 'text-rose-700'}`}>
                                      Score: {correct}/{total}
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {notSubmitted.length > 0 && selectedAdmin.rosterCount > 0 && (
                          <div className="text-xs text-[#7A6B60]">
                            <strong>Not submitted:</strong> {notSubmitted.join(', ')}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Curriculum Edits */}
            <section className="bg-white rounded-2xl border border-[#E0D5C7] p-5 shadow-xs space-y-3">
              <div className="flex items-center space-x-2">
                <BookOpen className="w-4 h-4 text-[#E05615]" />
                <h3 className="font-serif font-black text-base text-[#24140E]">
                  Curriculum Edits ({selectedAdmin.curriculumEditCount} cities modified)
                </h3>
              </div>
              {selectedAdmin.curriculumEditCount === 0 ? (
                <p className="text-xs text-[#7A6B60] italic">This instructor has not modified any curriculum questions.</p>
              ) : (
                <pre className="p-4 rounded-xl bg-[#FAF7F2] border border-[#E0D5C7] text-[11px] font-mono text-[#4A3B32] overflow-x-auto max-h-80">
                  {JSON.stringify(data.raw.curriculumByAdmin[selectedAdmin.email], null, 2)}
                </pre>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
};

export default SuperAdminScreen;

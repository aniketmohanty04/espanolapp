import { subscribeCloudSync } from '../services/cloudSync';
import { searchQuestions, emptyQuestionMessage, nextLevelNumber } from '../utils/curriculumChecks';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  City, 
  Level, 
  Question, 
  QuestionType, 
  DifficultyTier 
} from '../types';
import { 
  getActiveAdminSession,
  loginAdminServer,
  checkAdminSessionServer,
  verifyAdminSessionServer,
  clearAdminSession,
  logoutAdmin, 
  getLockoutRemainingSeconds,
  getAdminEmail
} from '../services/adminAuthService';
import { useIdleSessionTimeout } from '../hooks/useIdleSessionTimeout';
import { subscribeSubAdminChanges } from '../services/adminControlChannel';
import { speakSpanish as speakSpanishNative } from '../services/spanishSpeechService';
import { SpanishPronunciationModal } from './SpanishPronunciationModal';
import { paperQuestionIds, playableBoss, playableLevel } from '../data/spanishPractice/bank';
import { 
  getActiveCurriculum, 
  isCustomCurriculumActive, 
  saveQuestion, 
  deleteQuestion, 
  saveLevel, 
  deleteLevel, 
  resetCurriculumToDefaultCloud,
  resetLocalCurriculumCache,
  exportCurriculumJson, 
  importCurriculumJson,
  sanitizeText,
  validateQuestion,
  validateLevel,
  syncCurriculumToCloud,
  loadAdminOwnCurriculum,
  getFactoryDefaultCities,
  areJsonValuesEqual
} from '../services/adminCurriculumService';
import {
  AssignmentItem,
  AssignmentQuestion,
  AssignmentSubmission,
  AssignmentType,
  clearAdminRosterCache,
  clearLocalAssignmentsCache,
  deleteAssignmentFromCloud,
  saveLocalAssignments,
  sanitizeAssignment,
  syncAssignmentsToCloud,
  fetchAdminOwnAssignments,
  fetchAdminSubmissions,
  fetchAdminRoster,
  saveAdminRoster,
  RegisteredStudent,
  buildStudentPrefixIndex,
  queryStudentPrefixIndex,
  fetchRegisteredStudents
} from '../services/assignmentsService';
import { 
  Shield, 
  Lock, 
  Mail,
  LogOut, 
  ArrowLeft, 
  Plus, 
  Edit3, 
  Trash2, 
  RotateCcw, 
  Download, 
  Upload, 
  Search, 
  CheckCircle2, 
  AlertTriangle, 
  Volume2, 
  HelpCircle, 
  BookOpen, 
  Sparkles,
  Layers,
  Database,
  Eye,
  X,
  FileCode,
  Check,
  ClipboardList,
  Calendar,
  Clock,
  Users,
  XCircle
} from 'lucide-react';

interface AdminScreenProps {
  onBackToGame: () => void;
  onPortalLocked?: () => void;
  initialScreen?: 'admin-login' | 'admin-dashboard' | 'admin';
}

const RLS_SQL = `-- 1. Habilitar RLS en todas las tablas y revocar acceso directo al cliente
alter table public.player_progress enable row level security;
alter table public.gemini_rate_limits enable row level security;
revoke all on public.player_progress from anon, authenticated;

-- 2. Política estricta: solo el backend (service_role) opera sobre player_progress
drop policy if exists "Aislamiento de Jugador" on public.player_progress;
create policy "Aislamiento de Jugador" on public.player_progress
  for all
  using (auth.role() = 'service_role');

-- 3. Tabla para currículo personalizado y tareas (exclusivo para service_role / Admin)
create table if not exists public.curriculum_content (
  id text primary key default 'active_curriculum',
  data jsonb not null,
  updated_at timestamptz default now()
);

alter table public.curriculum_content enable row level security;
revoke all on public.curriculum_content from anon, authenticated;

create policy "Escritura exclusiva admin" on public.curriculum_content
  for all to service_role using (true);`;

export const AdminScreen: React.FC<AdminScreenProps> = ({ onBackToGame, onPortalLocked, initialScreen }) => {
  // Auth state — verifies Teacher Email & Password after URL ?key= unlocks the portal route
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [teacherEmailInput, setTeacherEmailInput] = useState<string>('');
  const [teacherPasswordInput, setTeacherPasswordInput] = useState<string>('');
  const [authError, setAuthError] = useState<string | null>(() => {
    if (typeof window !== 'undefined' && window.sessionStorage?.getItem('aventura_admin_revoked') === '1') {
      return 'Access revoked: Your admin access has been revoked.';
    }
    return null;
  });
  const [isSubmittingAuth, setIsSubmittingAuth] = useState<boolean>(false);
  const [lockoutSeconds, setLockoutSeconds] = useState<number>(getLockoutRemainingSeconds());

  const authRevision = useRef(0);

  // Check server session validity on mount
  useEffect(() => {
    let isMounted = true;
    const revision = authRevision.current;
    checkAdminSessionServer().then((status) => {
      if (!isMounted || authRevision.current !== revision) return;
      if (status === 'error') {
        setAuthError('Unable to verify your session right now. Please check your connection and try again.');
        return;
      }
      const valid = status === 'valid';
      setIsAuthenticated(valid);
      if (valid) {
        try { window.sessionStorage?.removeItem('aventura_admin_revoked'); } catch {}
      }
      if (!valid && initialScreen === 'admin-dashboard') {
        const wasRevoked = typeof window !== 'undefined' && window.sessionStorage?.getItem('aventura_admin_revoked') === '1';
        setAuthError(
          wasRevoked
            ? 'Access revoked: Your admin access has been revoked.'
            : 'Invalid credentials or insufficient privileges.'
        );
        if (typeof window !== 'undefined' && (window.location.pathname !== '/admin/login' || window.location.search.includes('key='))) {
          window.history.replaceState(null, '', '/admin/login');
        }
      } else if (!valid && typeof window !== 'undefined' && window.sessionStorage?.getItem('aventura_admin_revoked') === '1') {
        setAuthError('Access revoked: Your admin access has been revoked.');
      } else if (valid && typeof window !== 'undefined' && (window.location.pathname !== '/admin/dashboard' || window.location.search.includes('key='))) {
        window.history.replaceState(null, '', '/admin/dashboard');
      }
    });
    return () => { isMounted = false; };
  }, [initialScreen]);

  // Keep route pathname in sync with authentication state (never expose keys in URL query strings)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isAuthenticated) {
      try { window.sessionStorage?.removeItem('aventura_admin_revoked'); } catch {}
      if (window.location.pathname !== '/admin/dashboard' || window.location.search.includes('key=')) {
        window.history.replaceState(null, '', '/admin/dashboard');
      }
    } else {
      if (window.location.pathname !== '/admin/login' || window.location.search.includes('key=')) {
        window.history.replaceState(null, '', '/admin/login');
      }
    }
  }, [isAuthenticated]);

  // Navigation tab
  const [activeTab, setActiveTab] = useState<'questions' | 'levels' | 'tester' | 'assignments' | 'security'>('questions');

  const getCurrentAdminKey = () =>
    (getActiveAdminSession()?.email || getAdminEmail() || 'admin').trim().toLowerCase();

  // Assignments state (never seed from unscoped cache to prevent cross-role/account leakage)
  const [assignmentsList, setAssignmentsList] = useState<AssignmentItem[]>([]);
  const assignmentsListRef = useRef<AssignmentItem[]>(assignmentsList);
  assignmentsListRef.current = assignmentsList;
  const [editingAssignment, setEditingAssignment] = useState<AssignmentItem | null>(null);
  const [isNewAssignment, setIsNewAssignment] = useState<boolean>(false);
  const [assignmentErrors, setAssignmentErrors] = useState<string[]>([]);
  const [isSyncingAssignments, setIsSyncingAssignments] = useState<boolean>(false);
  const isSyncingAssignmentsRef = useRef<boolean>(false);
  const isPublishingLiveRef = useRef<boolean>(false);
  const curriculumMutationEpochRef = useRef<number>(0);
  const hasOpenEditModalRef = useRef<boolean>(false);
  const unsavedAssignments = useRef(false);
  const assignmentMutationEpochRef = useRef<number>(0);
  const [rosterLoaded, setRosterLoaded] = useState(false);
  const [curriculumLoaded, setCurriculumLoaded] = useState(false);
  const hasLoadedAssignmentsRef = useRef<boolean>(false);
  const rosterMutationEpochRef = useRef<number>(0);
  const submissionsEpochRef = useRef<number>(0);
  const [adminSubmissions, setAdminSubmissions] = useState<Record<string, Record<string, AssignmentSubmission>>>({});
  const adminSubmissionsRef = useRef<Record<string, Record<string, AssignmentSubmission>>>(adminSubmissions);
  adminSubmissionsRef.current = adminSubmissions;
  const [adminRoster, setAdminRoster] = useState<string[]>([]);
  const adminRosterRef = useRef<string[]>(adminRoster);
  adminRosterRef.current = adminRoster;
  const [rosterEmailInput, setRosterEmailInput] = useState<string>('');
  const [isSavingRoster, setIsSavingRoster] = useState<boolean>(false);
  const isSavingRosterRef = useRef<boolean>(false);
  const [viewingAssignmentSubmissions, setViewingAssignmentSubmissions] = useState<AssignmentItem | null>(null);
  const [registeredStudents, setRegisteredStudents] = useState<RegisteredStudent[]>([]);
  const [showRosterDropdown, setShowRosterDropdown] = useState<boolean>(false);

  const studentPrefixIndex = useMemo(
    () => buildStudentPrefixIndex(registeredStudents),
    [registeredStudents]
  );

  const rosterSuggestions = useMemo(() => {
    if (!rosterEmailInput.trim()) return registeredStudents.slice(0, 8);
    // Support comma-separated typing by matching the last token
    const lastToken = rosterEmailInput.split(/[,;\s]+/).pop() || '';
    return queryStudentPrefixIndex(studentPrefixIndex, lastToken, 8);
  }, [rosterEmailInput, studentPrefixIndex, registeredStudents]);

  useEffect(() => {
    if (!isAuthenticated) return;
    let isMounted = true;
    const adminKey = getCurrentAdminKey();
    const initialAsgEpoch = assignmentMutationEpochRef.current;
    const initialCurrEpoch = curriculumMutationEpochRef.current;
    const initialRosterEpoch = rosterMutationEpochRef.current;
    const initialSubEpoch = submissionsEpochRef.current;
    let initialRead = true;

    fetchAdminOwnAssignments(adminKey).then((res) => {
      if (isMounted && assignmentMutationEpochRef.current === initialAsgEpoch && res.success) {
        hasLoadedAssignmentsRef.current = true;
        setAssignmentsList(res.assignments);
      }
    });
    const canApplyCurriculum = () => isMounted && !isPublishingLiveRef.current && !hasOpenEditModalRef.current;
    loadAdminOwnCurriculum(adminKey, canApplyCurriculum).then((ownCities) => {
      if (
        isMounted &&
        ownCities &&
        curriculumMutationEpochRef.current === initialCurrEpoch &&
        !hasOpenEditModalRef.current
      ) {
        setCurriculumLoaded(true);
        setCities(ownCities);
        setHasCustomEdits(isCustomCurriculumActive());
      }
    });
    fetchAdminSubmissions().then((res) => {
      if (isMounted && initialRead && submissionsEpochRef.current === initialSubEpoch && res.success) {
        setAdminSubmissions(res.submissions);
      }
    });
    fetchAdminRoster(adminKey).then((res) => {
      if (isMounted && rosterMutationEpochRef.current === initialRosterEpoch && res.success) {
        setRosterLoaded(true);
        adminRosterRef.current = res.students;
        setAdminRoster(res.students);
      }
    });
    fetchRegisteredStudents().then((students) => {
      if (isMounted && initialRead && rosterMutationEpochRef.current === initialRosterEpoch && students) setRegisteredStudents(students);
    });

    const handleRevokedKickout = () => {
      isMounted = false;
      try { window.sessionStorage?.setItem('aventura_admin_revoked', '1'); } catch {}
      assignmentMutationEpochRef.current += 1;
      curriculumMutationEpochRef.current += 1;
      rosterMutationEpochRef.current += 1;
      submissionsEpochRef.current += 1;
      authRevision.current += 1;
      const exitingKey = adminKey;
      logoutAdmin();
      clearLocalAssignmentsCache('admin', exitingKey);
      clearAdminRosterCache(exitingKey);
      resetLocalCurriculumCache();
      setCities([...getActiveCurriculum()]);
      setHasCustomEdits(false);
      setRosterLoaded(false);
      setCurriculumLoaded(false);
      unsavedAssignments.current = false;
      hasLoadedAssignmentsRef.current = false;
      assignmentsListRef.current = [];
      setAssignmentsList([]);
      adminSubmissionsRef.current = {};
      setAdminSubmissions({});
      adminRosterRef.current = [];
      setAdminRoster([]);
      setRegisteredStudents([]);
      setEditingAssignment(null);
      setViewingAssignmentSubmissions(null);
      setEditingQuestion(null);
      setEditingLevel(null);
      setConfirmResetOpen(false);
      setIsAuthenticated(false);
      setAuthError('Access revoked: Your admin access has been revoked.');
      if (typeof window !== 'undefined' && window.location.pathname !== '/admin/login') {
        window.history.replaceState(null, '', '/admin/login');
      }
    };

    let isSyncingAdmin = false;
    const syncAdminData = async () => {
      if (!isMounted || isSyncingAdmin) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      isSyncingAdmin = true;
      const pollAsgEpoch = assignmentMutationEpochRef.current;
      const pollCurrEpoch = curriculumMutationEpochRef.current;
      const pollRosterEpoch = rosterMutationEpochRef.current;
      const pollSubEpoch = submissionsEpochRef.current;
      const activeKey = adminKey;
      try {
        const sessionStatus = await checkAdminSessionServer();
        if (!isMounted) return;
        if (sessionStatus === 'unauthorized' || (sessionStatus === 'valid' && getCurrentAdminKey() !== adminKey)) {
          handleRevokedKickout();
          return;
        }
        if (sessionStatus === 'error') {
          return;
        }
        initialRead = false;
        await Promise.all([
          !isSyncingAssignmentsRef.current && fetchAdminSubmissions().then((res) => {
            if (isMounted && submissionsEpochRef.current === pollSubEpoch && res.success) {
              setAdminSubmissions(res.submissions);
            }
          }),
          fetchRegisteredStudents().then((students) => {
            if (isMounted && students && pollRosterEpoch === rosterMutationEpochRef.current) setRegisteredStudents(students);
          }),
          !isSavingRosterRef.current && fetchAdminRoster(activeKey).then((res) => {
            if (isMounted && rosterMutationEpochRef.current === pollRosterEpoch && res.success) {
              setRosterLoaded(true);
              adminRosterRef.current = res.students;
              setAdminRoster(res.students);
            }
          }),
          !isSyncingAssignmentsRef.current && !unsavedAssignments.current && fetchAdminOwnAssignments(activeKey).then((res) => {
            if (isMounted && assignmentMutationEpochRef.current === pollAsgEpoch && res.success) {
              hasLoadedAssignmentsRef.current = true;
              setAssignmentsList(res.assignments);
            }
          }),
          loadAdminOwnCurriculum(adminKey, canApplyCurriculum).then((ownCities) => {
            if (
              isMounted &&
              ownCities &&
              curriculumMutationEpochRef.current === pollCurrEpoch &&
              !hasOpenEditModalRef.current
            ) {
              setCurriculumLoaded(true);
              setCities(ownCities);
              setHasCustomEdits(isCustomCurriculumActive());
            }
          })
        ]);
      } finally {
        isSyncingAdmin = false;
      }
    };

    // Advisory cross-tab notification; always re-verifies session with backend before acting
    const unsubscribeAdminControl = subscribeSubAdminChanges(
      getActiveAdminSession()?.email || null,
      async (evt) => {
        if (!isMounted) return;
        if (evt.action === 'revoked') {
          const status = await checkAdminSessionServer();
          if (isMounted && status === 'unauthorized') {
            handleRevokedKickout();
          }
        } else if (evt.action === 'updated') {
          void syncAdminData();
        }
      },
      checkAdminSessionServer
    );

    const stop = subscribeCloudSync(syncAdminData,
      ['assignments', 'roster', 'submissions', 'curriculum', 'subadmin']);
    return () => {
      isMounted = false;
      stop();
      unsubscribeAdminControl();
    };
  }, [isAuthenticated]);

  const rosterReady = () => {
    if (!rosterLoaded) setNotification({ message: 'Wait for your roster to load before changing it.', type: 'error' });
    return rosterLoaded;
  };

  const handleSelectSuggestedStudent = async (student: RegisteredStudent) => {
    setShowRosterDropdown(false);
    if (isSavingRosterRef.current || !rosterReady()) return;
    if (adminRosterRef.current.includes(student.email)) {
      setRosterEmailInput('');
      setNotification({ message: `${student.displayName} (${student.email}) is already in your roster.`, type: 'info' });
      return;
    }
    if (student.assignedToAdminEmail) {
      setRosterEmailInput('');
      setNotification({
        message: `${student.displayName} (${student.email}) is under ${student.assignedToAdminName || student.assignedToAdminEmail}.`,
        type: 'info'
      });
      return;
    }
    const adminKey = getCurrentAdminKey();
    const nextRoster = [...adminRosterRef.current, student.email];
    rosterMutationEpochRef.current += 1;
    isSavingRosterRef.current = true;
    setIsSavingRoster(true);
    try {
      const revision = authRevision.current;
      const res = await saveAdminRoster(adminKey, nextRoster);
      if (authRevision.current !== revision) return;
      if (res.success) {
        adminRosterRef.current = res.students;
        setAdminRoster(res.students);
        setRosterEmailInput('');
        void fetchRegisteredStudents().then(students => {
          if (students && authRevision.current === revision) setRegisteredStudents(students);
        });
        if (res.alreadyAssigned && res.alreadyAssigned.length > 0) {
          const conflict = res.alreadyAssigned[0];
          setNotification({
            message: `${conflict.email} is under ${conflict.adminName}.`,
            type: 'info'
          });
        } else {
          setNotification({
            message: `Added ${student.displayName} (${student.email}) to your teachership roster.`,
            type: 'success'
          });
        }
      } else {
        setNotification({
          message: res.error || 'Failed to add student to roster.',
          type: 'error'
        });
      }
    } finally {
      isSavingRosterRef.current = false;
      setIsSavingRoster(false);
    }
  };

  const handleAddRosterEmails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingRosterRef.current || !rosterReady()) return;
    const parts = rosterEmailInput
      .split(/[\s,;]+/)
      .map(s => s.trim().toLowerCase())
      .filter(s => s.includes('@'));
    if (parts.length === 0) {
      setNotification({ message: 'Enter at least one valid student email address.', type: 'error' });
      return;
    }
    const adminKey = getCurrentAdminKey();
    const nextRoster = Array.from(new Set([...adminRosterRef.current, ...parts]));
    rosterMutationEpochRef.current += 1;
    isSavingRosterRef.current = true;
    setIsSavingRoster(true);
    try {
      const revision = authRevision.current;
      const res = await saveAdminRoster(adminKey, nextRoster);
      if (authRevision.current !== revision) return;
      if (res.success) {
        adminRosterRef.current = res.students;
        setAdminRoster(res.students);
        setRosterEmailInput('');
        void fetchRegisteredStudents().then(students => {
          if (students && authRevision.current === revision) setRegisteredStudents(students);
        });
        if (res.alreadyAssigned && res.alreadyAssigned.length > 0) {
          const listText = res.alreadyAssigned
            .map(c => `${c.email} (under ${c.adminName})`)
            .join(', ');
          setNotification({
            message: `Already assigned to another instructor: ${listText}.`,
            type: 'info'
          });
        } else {
          setNotification({
            message: `Saved ${res.students.length} registered student(s) in your teachership roster.`,
            type: 'success'
          });
        }
      } else {
        setNotification({
          message: res.error || 'Failed to add student(s) to roster.',
          type: 'error'
        });
      }
    } finally {
      isSavingRosterRef.current = false;
      setIsSavingRoster(false);
    }
  };

  const handleRemoveRosterEmail = async (emailToRemove: string) => {
    if (isSavingRosterRef.current || !rosterReady()) return;
    const adminKey = getCurrentAdminKey();
    const nextRoster = adminRosterRef.current.filter(e => e !== emailToRemove);
    rosterMutationEpochRef.current += 1;
    isSavingRosterRef.current = true;
    setIsSavingRoster(true);
    try {
      const revision = authRevision.current;
      const res = await saveAdminRoster(adminKey, nextRoster);
      if (authRevision.current !== revision) return;
      if (res.success) {
        adminRosterRef.current = res.students;
        setAdminRoster(res.students);
        void fetchRegisteredStudents().then(students => {
          if (students && authRevision.current === revision) setRegisteredStudents(students);
        });
        setNotification({
          message: `Removed ${emailToRemove} from your teachership roster.`,
          type: 'info'
        });
      } else {
        setNotification({
          message: res.error || `Failed to remove ${emailToRemove} from roster.`,
          type: 'error'
        });
      }
    } finally {
      isSavingRosterRef.current = false;
      setIsSavingRoster(false);
    }
  };

  const handleRefreshSubmissions = async () => {
    const reqEpoch = submissionsEpochRef.current;
    const res = await fetchAdminSubmissions();
    if (res.success && submissionsEpochRef.current === reqEpoch) {
      setAdminSubmissions(res.submissions);
      setNotification({ message: 'Student submissions refreshed.', type: 'info' });
    } else if (!res.success) {
      setNotification({ message: 'Could not refresh submissions right now. Showing last synced data.', type: 'error' });
    }
  };

  const toLocalDateTimeInput = (iso: string): string => {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const handleOpenNewAssignment = () => {
    const now = new Date();
    const nextWeek = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    setEditingAssignment({
      id: 'assign-' + (globalThis.crypto?.randomUUID?.() ?? Date.now() + '-' + Math.random().toString(36).slice(2)),
      title: '',
      description: '',
      type: 'written',
      startDate: now.toISOString(),
      deadline: nextWeek.toISOString(),
      questions: [
        { id: `q-${Date.now()}`, prompt: '', type: 'written' }
      ],
      createdAt: now.toISOString()
    });
    setIsNewAssignment(true);
    setAssignmentErrors([]);
  };

  const handleEditAssignment = (item: AssignmentItem) => {
    setEditingAssignment(JSON.parse(JSON.stringify(item)));
    setIsNewAssignment(false);
    setAssignmentErrors([]);
  };

  const handleSaveAssignment = async () => {
    if (!editingAssignment || isSyncingAssignmentsRef.current) return;
    if (!hasLoadedAssignmentsRef.current) {
      setAssignmentErrors(['Assignments have not finished loading from the server. Please wait before saving.']);
      return;
    }

    const cleaned = sanitizeAssignment({
      ...editingAssignment,
      questions: editingAssignment.questions.map(q => ({
        ...q,
        options: q.type === 'mcq' ? (q.options || []).map(o => o.trim()).filter(Boolean) : undefined,
        correctAnswer: q.type === 'written' ? undefined : (q.correctAnswer || '').trim()
      }))
    });

    const errs: string[] = [];
    if (!cleaned.title.trim()) errs.push('Title is required.');
    if (!cleaned.startDate || isNaN(new Date(cleaned.startDate).getTime())) {
      errs.push('Valid start date & time is required.');
    }
    if (!cleaned.deadline || isNaN(new Date(cleaned.deadline).getTime())) {
      errs.push('Valid deadline date & time is required.');
    }
    if (
      cleaned.startDate &&
      cleaned.deadline &&
      new Date(cleaned.deadline).getTime() <= new Date(cleaned.startDate).getTime()
    ) {
      errs.push('Deadline must be after the Start Date.');
    }
    if (cleaned.questions.length === 0) {
      errs.push('Add at least one question or prompt.');
    }
    cleaned.questions.forEach((q, idx) => {
      if (!q.prompt.trim()) errs.push(`Question #${idx + 1} prompt is required.`);
      if (q.type === 'mcq') {
        const validOpts = (q.options || []).map(o => o.trim()).filter(Boolean);
        if (validOpts.length < 2) errs.push(`Question #${idx + 1} (MCQ) needs at least 2 options.`);
        if (!q.correctAnswer || !validOpts.includes(q.correctAnswer.trim())) {
          errs.push(`Question #${idx + 1} (MCQ) needs a valid correct answer matching one of the options.`);
        }
      }
      if (q.type === 'fill' && (!q.correctAnswer || !q.correctAnswer.trim())) {
        errs.push(`Question #${idx + 1} (Fill-in-the-Blank) needs a correct answer.`);
      }
    });

    if (errs.length > 0) {
      setAssignmentErrors(errs);
      return;
    }

    const adminKey = getCurrentAdminKey();
    assignmentMutationEpochRef.current += 1;
    const prevList = assignmentsListRef.current;
    const nextList = isNewAssignment
      ? [cleaned, ...prevList]
      : prevList.map(a => (a.id === cleaned.id ? cleaned : a));
    assignmentsListRef.current = nextList;
    setAssignmentsList(nextList);
    saveLocalAssignments(nextList, 'admin', adminKey);
    setEditingAssignment(null);
    setAssignmentErrors([]);

    isSyncingAssignmentsRef.current = true;
    setIsSyncingAssignments(true);
    try {
      const saveEpoch = assignmentMutationEpochRef.current;
      const syncRes = await syncAssignmentsToCloud(nextList);
      if (assignmentMutationEpochRef.current !== saveEpoch) return;
      unsavedAssignments.current = !syncRes.success;
      if (syncRes.warning) {
        setNotification({ message: syncRes.warning, type: 'error' });
      } else if (syncRes.success) {
        setNotification({ message: 'Assignment saved & published live to students!', type: 'success' });
      } else {
        setNotification({ message: `Saved locally, but cloud sync failed: ${syncRes.error || 'Unknown error'}`, type: 'error' });
      }
    } finally {
      isSyncingAssignmentsRef.current = false;
      setIsSyncingAssignments(false);
    }
  };

  const handleDeleteAssignment = async (id: string) => {
    if (isSyncingAssignmentsRef.current) return;
    if (typeof window !== 'undefined' && !window.confirm('Delete this assignment and its student submissions?')) {
      return;
    }
    const adminKey = getCurrentAdminKey();
    const deleteEpoch = (assignmentMutationEpochRef.current += 1);
    submissionsEpochRef.current += 1;
    const prevList = assignmentsListRef.current;
    const deletedIndex = prevList.findIndex(a => a.id === id);
    const deletedItem = deletedIndex >= 0 ? prevList[deletedIndex] : null;
    const deletedSub = adminSubmissionsRef.current[id];
    const nextList = prevList.filter(a => a.id !== id);
    assignmentsListRef.current = nextList;
    setAssignmentsList(nextList);
    saveLocalAssignments(nextList, 'admin', adminKey);
    setAdminSubmissions(prev => {
      if (!(id in prev)) return prev;
      const copy = { ...prev };
      delete copy[id];
      adminSubmissionsRef.current = copy;
      return copy;
    });
    if (viewingAssignmentSubmissions?.id === id) {
      setViewingAssignmentSubmissions(null);
    }

    isSyncingAssignmentsRef.current = true;
    setIsSyncingAssignments(true);
    try {
      const revision = authRevision.current;
      const delRes = await deleteAssignmentFromCloud(id);
      if (authRevision.current !== revision) return;
      if (delRes.success) {
        if (!unsavedAssignments.current && Array.isArray(delRes.assignments) && assignmentMutationEpochRef.current === deleteEpoch) {
          assignmentsListRef.current = delRes.assignments;
          saveLocalAssignments(delRes.assignments, 'admin', adminKey);
          setAssignmentsList(delRes.assignments);
        }
        setNotification(delRes.warning
          ? { message: delRes.warning, type: 'error' }
          : { message: 'Assignment deleted and synced to cloud.', type: 'info' });
      } else {
        if (deletedItem) {
          const currentList = assignmentsListRef.current;
          if (!currentList.some(a => a.id === deletedItem.id)) {
            const restored = [...currentList];
            const insertAt = Math.min(Math.max(deletedIndex, 0), restored.length);
            restored.splice(insertAt, 0, deletedItem);
            assignmentsListRef.current = restored;
            setAssignmentsList(restored);
            saveLocalAssignments(restored, 'admin', adminKey);
          }
        }
        if (deletedSub) {
          setAdminSubmissions(prev => {
            if (id in prev) return prev;
            const next = { ...prev, [id]: deletedSub };
            adminSubmissionsRef.current = next;
            return next;
          });
        }
        setNotification({ message: `Failed to delete assignment in cloud: ${delRes.error || 'Unknown error'}`, type: 'error' });
      }
    } finally {
      isSyncingAssignmentsRef.current = false;
      setIsSyncingAssignments(false);
    }
  };

  const handleSyncAssignmentsToCloud = async () => {
    if (isSyncingAssignmentsRef.current) return;
    if (!hasLoadedAssignmentsRef.current) {
      setNotification({
        message: 'Assignments are still loading from the server. Please wait before publishing.',
        type: 'info'
      });
      return;
    }
    const current = assignmentsListRef.current;
    isSyncingAssignmentsRef.current = true;
    setIsSyncingAssignments(true);
    try {
      const revision = authRevision.current;
      const res = await syncAssignmentsToCloud(current);
      if (authRevision.current !== revision) return;
      if (res.success) unsavedAssignments.current = false;
      if (res.warning) {
        setNotification({ message: res.warning, type: 'error' });
      } else if (res.success) {
        setNotification({ message: 'All assignments synced live to Supabase!', type: 'success' });
      } else {
        setNotification({ message: `Cloud sync failed: ${res.error || 'Unknown error'}`, type: 'error' });
      }
    } finally {
      isSyncingAssignmentsRef.current = false;
      setIsSyncingAssignments(false);
    }
  };

  // Curriculum data
  const [cities, setCities] = useState<City[]>(getFactoryDefaultCities);
  const [selectedCityId, setSelectedCityId] = useState<string>('madrid');
  const [selectedLevelId, setSelectedLevelId] = useState<string>('madrid-1');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [hasCustomEdits, setHasCustomEdits] = useState<boolean>(false);

  // Modals & form state
  const [editingQuestion, setEditingQuestion] = useState<Question | null>(null);
  const [isNewQuestion, setIsNewQuestion] = useState<boolean>(false);
  const [keywordsTouchedByTeacher, setKeywordsTouchedByTeacher] = useState<boolean>(false);
  const [questionFormErrors, setQuestionFormErrors] = useState<string[]>([]);

  const [editingLevel, setEditingLevel] = useState<Level | null>(null);
  const [isNewLevel, setIsNewLevel] = useState<boolean>(false);
  const [levelFormErrors, setLevelFormErrors] = useState<string[]>([]);

  const [confirmResetOpen, setConfirmResetOpen] = useState<boolean>(false);
  const [isPublishingLive, setIsPublishingLive] = useState<boolean>(false);
  const [notification, setNotification] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);

  const [pronunciationTargetQuestion, setPronunciationTargetQuestion] = useState<Question | null>(null);

  // Question Tester state
  const [testingQuestionId, setTestingQuestionId] = useState<string | null>(null);
  const [testerAnswer, setTesterAnswer] = useState<string>('');
  const [testerResult, setTesterResult] = useState<{ correct: boolean; message: string } | null>(null);

  const resetTester = () => {
    setTestingQuestionId(null);
    setTesterAnswer('');
    setTesterResult(null);
  };

  const fileInputRef = useRef<HTMLInputElement>(null);
  const questionModalContainerRef = useRef<HTMLDivElement>(null);
  const keywordsTouchedByTeacherRef = useRef<boolean>(false);
  React.useLayoutEffect(() => {
    hasOpenEditModalRef.current = Boolean(editingQuestion || editingLevel || editingAssignment || confirmResetOpen);
  }, [editingQuestion, editingLevel, editingAssignment, confirmResetOpen]);

  // Lockout countdown timer
  const wasLockedOutRef = useRef<boolean>(lockoutSeconds > 0);
  const isLockedOut = lockoutSeconds > 0;
  useEffect(() => {
    if (!isLockedOut) {
      if (wasLockedOutRef.current) {
        wasLockedOutRef.current = false;
        setAuthError(null);
      }
      return;
    }
    wasLockedOutRef.current = true;
    const interval = setInterval(() => {
      setLockoutSeconds(prev => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(interval);
  }, [isLockedOut]);

  // Flash notification timer
  useEffect(() => {
    if (!notification) return;
    const timer = setTimeout(() => setNotification(null), 4000);
    return () => clearTimeout(timer);
  }, [notification]);

  // Refresh active curriculum
  const refreshCurriculum = () => {
    const fresh = getActiveCurriculum();
    setCities([...fresh]);
    setHasCustomEdits(isCustomCurriculumActive());
  };

  const selectedCity = useMemo(() => {
    return cities.find(c => c.id === selectedCityId) || cities[0];
  }, [cities, selectedCityId]);

  const rawSelectedLevel = useMemo(() => {
    if (!selectedCity) return null;
    if (selectedLevelId === 'boss' && selectedCity.bossMission) {
      return {
        id: 'boss',
        cityId: selectedCity.id,
        levelNumber: 99,
        title: `👑 ${selectedCity.bossMission.title}`,
        subtitle: `${selectedCity.bossMission.characterName} • ${selectedCity.bossMission.characterRole}`,
        tier: 'hot' as DifficultyTier,
        syllabusTopic: 'Boss Mission',
        description: selectedCity.bossMission.scenario,
        questions: selectedCity.bossMission.questions || [],
        xpReward: selectedCity.bossMission.xpReward,
        coinReward: selectedCity.bossMission.coinReward
      } as Level;
    }
    return selectedCity.levels.find(l => l.id === selectedLevelId) || selectedCity.levels[0] || null;
  }, [selectedCity, selectedLevelId]);

  // Compose read-time Spanish I practice bank questions so Admin matches Student counts & order exactly
  // without persisting static practice bank copies into curr_admin::* snapshots.
  const selectedLevel = useMemo(() => {
    if (!selectedCity || !rawSelectedLevel) return null;
    if (rawSelectedLevel.id === 'boss' && selectedCity.bossMission) {
      return {
        ...rawSelectedLevel,
        questions: playableBoss(selectedCity.bossMission).questions
      };
    }
    return playableLevel(rawSelectedLevel);
  }, [selectedCity, rawSelectedLevel]);

  const savedQuestionIds = useMemo(
    () => new Set((rawSelectedLevel?.questions || []).map(q => q.id)),
    [rawSelectedLevel]
  );

  const selectedPaperQuestionIds = useMemo(() => {
    if (!selectedCity || !rawSelectedLevel) return new Set<string>();
    if (rawSelectedLevel.id === 'boss' && selectedCity.bossMission) {
      return paperQuestionIds(selectedCity.bossMission);
    }
    return paperQuestionIds(rawSelectedLevel);
  }, [selectedCity, rawSelectedLevel]);

  /**
   * Keeps question keywords synchronized when a teacher edits core question fields:
   * preserves any teacher-entered or already teacher-owned keywords, while clearing
   * inherited factory keywords on unedited default questions so stale hints never linger.
   */
  const updateEditingQuestionCore = (updater: (prev: Question) => Question) => {
    setEditingQuestion(prev => {
      if (!prev) return prev;
      const next = updater(prev);
      const hasTeacherOwnedHints =
        keywordsTouchedByTeacherRef.current ||
        keywordsTouchedByTeacher ||
        prev.vocabHintsSource === 'teacher';
      if (!hasTeacherOwnedHints) {
        return {
          ...next,
          vocabHintsSource: 'teacher',
          vocabularyHints: []
        };
      }
      return {
        ...next,
        vocabHintsSource: 'teacher'
      };
    });
  };

  // Teacher Email & Password Authentication (establishes HttpOnly session after URL ?key= portal gate)
  const handleTeacherLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingAuth || lockoutSeconds > 0) return;
    const revision = ++authRevision.current;
    setIsSubmittingAuth(true);
    setAuthError(null);

    const submittedPassword = teacherPasswordInput;
    setTeacherPasswordInput('');
    const result = await loginAdminServer(teacherEmailInput, submittedPassword);
    if (revision !== authRevision.current) return;
    setIsSubmittingAuth(false);

    if (result.success) {
      try { window.sessionStorage?.removeItem('aventura_admin_revoked'); } catch {}
      setIsAuthenticated(true);
      setTeacherPasswordInput('');
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', '/admin/dashboard');
      }
      setCities(getFactoryDefaultCities());
    } else if (result.portalRequired) {
      onPortalLocked?.();
      return;
    } else {
      setAuthError(result.error || 'Invalid credentials or insufficient privileges.');
      if (result.remainingSeconds) {
        setLockoutSeconds(result.remainingSeconds);
      }
    }
  };

  // Handle Logout (pass keepPortal = true on idle timeout so teacher can re-enter credentials without reopening link)
  const handleLogout = async (keepPortal = false) => {
    authRevision.current += 1;
    try {
      if (typeof window !== 'undefined') {
        await fetch(keepPortal ? '/api/admin/logout?scope=teacher' : '/api/admin/logout', {
          method: 'POST',
          signal: AbortSignal.timeout(15000),
          credentials: 'include'
        });
      }
    } catch {
      // ignore
    }
    assignmentMutationEpochRef.current += 1;
    curriculumMutationEpochRef.current += 1;
    rosterMutationEpochRef.current += 1;
    submissionsEpochRef.current += 1;
    const exitingKey = getCurrentAdminKey();
    clearAdminSession();
    clearLocalAssignmentsCache('admin', exitingKey);
    clearAdminRosterCache(exitingKey);
    resetLocalCurriculumCache();
    setCities([...getActiveCurriculum()]);
    setHasCustomEdits(false);
    setRosterLoaded(false);
    setCurriculumLoaded(false);
    unsavedAssignments.current = false;
    hasLoadedAssignmentsRef.current = false;
    assignmentsListRef.current = [];
    setAssignmentsList([]);
    adminSubmissionsRef.current = {};
    setAdminSubmissions({});
    adminRosterRef.current = [];
    setAdminRoster([]);
    setRegisteredStudents([]);
    setEditingAssignment(null);
    setViewingAssignmentSubmissions(null);
    setEditingQuestion(null);
    setEditingLevel(null);
    setConfirmResetOpen(false);
    setIsAuthenticated(false);
    setTeacherEmailInput('');
    setTeacherPasswordInput('');
    resetTester();
    setSearchQuery('');
    setRosterEmailInput('');
    setPronunciationTargetQuestion(null);
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', '/admin/login');
    }
    if (!keepPortal) {
      onPortalLocked?.();
    }
  };

  // Expire admin session after 4 minutes of inactivity
  useIdleSessionTimeout(isAuthenticated, 4 * 60 * 1000, () => {
    void handleLogout(true);
    setAuthError('Session expired after 4 minutes of inactivity. Please sign in again.');
  });

  const curriculumReady = () => {
    if (!curriculumLoaded) setNotification({ message: 'Wait for your curriculum to load before editing.', type: 'error' });
    return curriculumLoaded;
  };

  // Handle Revert to Factory Defaults
  const handleResetToDefaults = async () => {
    if (isPublishingLiveRef.current) return;
    curriculumMutationEpochRef.current += 1;
    setConfirmResetOpen(false);
    isPublishingLiveRef.current = true;
    setIsPublishingLive(true);
    try {
      const cloudRes = await resetCurriculumToDefaultCloud();
      refreshCurriculum();
      setNotification(
        cloudRes.success
          ? { message: '✓ Currículo restablecido a los valores oficiales de fábrica y sincronizado.', type: 'success' }
          : { message: `Cloud reset failed: ${cloudRes.error || 'Unknown error'}`, type: 'error' }
      );
    } finally {
      isPublishingLiveRef.current = false;
      setIsPublishingLive(false);
    }
  };

  // Handle Publish Live to Cloud
  const handlePublishLive = async () => {
    if (isPublishingLiveRef.current) return;
    if (!curriculumLoaded) {
      setNotification({ message: 'Wait for your curriculum to load before publishing.', type: 'error' });
      return;
    }
    const active = getActiveCurriculum();
    curriculumMutationEpochRef.current += 1;
    isPublishingLiveRef.current = true;
    setIsPublishingLive(true);
    try {
      if (areJsonValuesEqual(active, getFactoryDefaultCities())) {
        const resetRes = await resetCurriculumToDefaultCloud();
        refreshCurriculum();
        setNotification(
          resetRes.success
            ? { message: '✓ Curriculum matches factory defaults and cloud overrides were cleared.', type: 'success' }
            : { message: `Cloud reset failed: ${resetRes.error || 'Unknown error'}`, type: 'error' }
        );
        return;
      }
      const res = await syncCurriculumToCloud(active);
      if (res.success) {
        setNotification({
          message: '✓ Published live! All users will now see your updated curriculum.',
          type: 'success'
        });
      } else {
        setNotification({
          message: `Cloud sync failed: ${res.error || 'Unknown error'}`,
          type: 'error'
        });
      }
    } finally {
      isPublishingLiveRef.current = false;
      setIsPublishingLive(false);
    }
  };

  // Handle Export JSON
  const handleExportJson = () => {
    const jsonStr = exportCurriculumJson();
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aventura_curriculo_backup_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setNotification({
      message: '✓ Copia de seguridad del currículo descargada con éxito.',
      type: 'success'
    });
  };

  // Handle Import JSON
  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (isPublishingLiveRef.current) {
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    const revision = authRevision.current;
    const owner = getActiveAdminSession();
    const reader = new FileReader();
    reader.onerror = () => {
      setNotification({
        message: 'Failed to read the selected JSON file.',
        type: 'error'
      });
    };
    reader.onload = async (event) => {
      if (isPublishingLiveRef.current || revision !== authRevision.current || !owner ||
          getActiveAdminSession()?.email !== owner.email || !fileInputRef.current) return;
      const content = event.target?.result as string;
      const res = importCurriculumJson(content, { skipAutoSync: true });
      if (res.success) {
        curriculumMutationEpochRef.current += 1;
        setCurriculumLoaded(true);
        refreshCurriculum();
        isPublishingLiveRef.current = true;
        setIsPublishingLive(true);
        try {
          const cloudRes = await syncCurriculumToCloud(getActiveCurriculum());
          setNotification(
            cloudRes.success
              ? { message: '✓ Currículo importado y publicado en vivo.', type: 'success' }
              : { message: `Imported locally, cloud sync failed: ${cloudRes.error || 'Unknown error'}`, type: 'error' }
          );
        } finally {
          isPublishingLiveRef.current = false;
          setIsPublishingLive(false);
        }
      } else {
        setNotification({
          message: res.error || 'Error al importar currículo.',
          type: 'error'
        });
      }
    };
    reader.readAsText(file);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Speech synthesis for Spanish testing (es-ES / es-MX only, never English)
  const [spanishVariant, setSpanishVariant] = useState<'es-ES' | 'es-MX'>('es-ES');
  const speakSpanish = (text: string) => {
    if (!text.trim()) return;
    speakSpanishNative(text, { lang: spanishVariant, rate: 0.9 });
  };

  // Filtered questions
  const filteredQuestions = useMemo(
    () => searchQuestions(selectedLevel?.questions || [], searchQuery),
    [selectedLevel, searchQuery]
  );
  const [emptyTitle, emptyHint] = emptyQuestionMessage(Boolean(selectedLevel?.questions.length));

  // Save Question Action
  const handleSaveQuestionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingQuestion || !selectedCity || !selectedLevel) return;

    const rawHints = (editingQuestion.vocabularyHints || []).map(h => ({
      word: String(h?.word || '').trim(),
      translation: String(h?.translation || '').trim()
    }));
    const missingKeywordWord = rawHints.some(h => h.word.length === 0 && h.translation.length > 0);
    if (missingKeywordWord) {
      setQuestionFormErrors([
        'Each keyword row with an English meaning must also include the keyword word (or delete the row).'
      ]);
      questionModalContainerRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' });
      return;
    }

    const answerStr = Array.isArray(editingQuestion.correctAnswer)
      ? editingQuestion.correctAnswer[0] || ''
      : editingQuestion.correctAnswer;

    const syncedDialogue =
      editingQuestion.type === 'dialogue'
        ? {
            npcName: editingQuestion.dialogue?.npcName || 'Guía Sofía',
            npcRole: editingQuestion.dialogue?.npcRole || 'Conversación A1',
            prompt: editingQuestion.prompt,
            englishPrompt: editingQuestion.englishPrompt || editingQuestion.dialogue?.englishPrompt || '',
            choices:
              editingQuestion.dialogue &&
              Array.isArray(editingQuestion.dialogue.choices) &&
              editingQuestion.dialogue.choices.length > 0
                ? editingQuestion.dialogue.choices.map(c =>
                    c.isCorrect && answerStr.trim() ? { ...c, text: answerStr.trim() } : c
                  )
                : [
                    {
                      id: 'c1',
                      text: answerStr.trim(),
                      isCorrect: true,
                      npcResponse: editingQuestion.explanation,
                      explanation: editingQuestion.explanation
                    }
                  ]
          }
        : undefined;

    const preparedQuestion: Question = {
      ...editingQuestion,
      readingPassage:
        editingQuestion.readingPassage && editingQuestion.prompt.startsWith(editingQuestion.readingPassage)
          ? editingQuestion.readingPassage
          : undefined,
      dialogue: syncedDialogue,
      sentencePieces: editingQuestion.type === 'word-order' ? editingQuestion.sentencePieces : undefined,
      vocabHintsSource: 'teacher',
      vocabularyHints: rawHints.filter(h => h.word.length > 0)
    };

    const validation = validateQuestion(preparedQuestion);
    if (!validation.valid) {
      setQuestionFormErrors(validation.errors);
      questionModalContainerRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' });
      return;
    }

    if (isPublishingLiveRef.current || !curriculumReady()) return;
    curriculumMutationEpochRef.current += 1;
    const saveRes = saveQuestion(selectedCity.id, selectedLevel.id, preparedQuestion, { skipAutoSync: true });
    if (saveRes.valid) {
      resetTester();
      refreshCurriculum();
      setEditingQuestion(null);
      keywordsTouchedByTeacherRef.current = false;
      setKeywordsTouchedByTeacher(false);
      setQuestionFormErrors([]);
      isPublishingLiveRef.current = true;
      setIsPublishingLive(true);
      try {
        const syncRes = await syncCurriculumToCloud(getActiveCurriculum());
        if (syncRes.success) {
          setNotification({
            message: isNewQuestion
              ? '✓ Nueva pregunta añadida y publicada en vivo.'
              : '✓ Pregunta actualizada y sincronizada en vivo.',
            type: 'success'
          });
        } else {
          setNotification({
            message: `Saved locally, but cloud sync failed: ${syncRes.error || 'Unknown error'}`,
            type: 'error'
          });
        }
      } finally {
        isPublishingLiveRef.current = false;
        setIsPublishingLive(false);
      }
    } else {
      setQuestionFormErrors(saveRes.errors);
      questionModalContainerRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' });
    }
  };

  // Delete Question Action
  const handleDeleteQuestion = async (questionId: string) => {
    if (!selectedCity || !selectedLevel || isPublishingLiveRef.current || !curriculumReady()) return;
    if (!savedQuestionIds.has(questionId)) {
      setNotification({
        message: 'Built-in Spanish I practice bank questions cannot be deleted. Click Edit to customize this question for your students.',
        type: 'info'
      });
      return;
    }
    const isPracticeOverride = selectedPaperQuestionIds.has(questionId);
    const confirmMsg = isPracticeOverride
      ? 'Remove your override and restore the built-in Spanish I practice question?'
      : '¿Estás seguro de eliminar esta pregunta?';
    if (window.confirm(confirmMsg)) {
      curriculumMutationEpochRef.current += 1;
      const ok = deleteQuestion(selectedCity.id, selectedLevel.id, questionId, { skipAutoSync: true });
      if (ok) {
        refreshCurriculum();
        isPublishingLiveRef.current = true;
        setIsPublishingLive(true);
        try {
          const syncRes = await syncCurriculumToCloud(getActiveCurriculum());
          setNotification(
            syncRes.success
              ? { message: '✓ Pregunta eliminada y sincronizada en vivo.', type: 'info' }
              : { message: `Deleted locally, cloud sync failed: ${syncRes.error || 'Unknown error'}`, type: 'error' }
          );
        } finally {
          isPublishingLiveRef.current = false;
          setIsPublishingLive(false);
        }
      }
    }
  };

  // Save Level Action
  const handleSaveLevelSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLevel || !selectedCity || isPublishingLiveRef.current || !curriculumReady()) return;

    const validation = validateLevel(editingLevel);
    if (!validation.valid) {
      setLevelFormErrors(validation.errors);
      return;
    }

    curriculumMutationEpochRef.current += 1;
    const saveRes = saveLevel(selectedCity.id, editingLevel, { skipAutoSync: true });
    if (saveRes.valid) {
      refreshCurriculum();
      setSelectedLevelId(editingLevel.id);
      setEditingLevel(null);
      setLevelFormErrors([]);
      isPublishingLiveRef.current = true;
      setIsPublishingLive(true);
      try {
        const syncRes = await syncCurriculumToCloud(getActiveCurriculum());
        setNotification(
          syncRes.success
            ? { message: isNewLevel ? '✓ Nuevo nivel creado y publicado en vivo.' : '✓ Nivel actualizado y publicado en vivo.', type: 'success' }
            : { message: `Level saved locally, cloud sync failed: ${syncRes.error || 'Unknown error'}`, type: 'error' }
        );
      } finally {
        isPublishingLiveRef.current = false;
        setIsPublishingLive(false);
      }
    } else {
      setLevelFormErrors(saveRes.errors);
    }
  };

  // Delete Level Action
  const handleDeleteLevel = async (levelId: string) => {
    if (!selectedCity || isPublishingLiveRef.current || !curriculumReady()) return;
    if (selectedCity.levels.length <= 1) {
      alert('Una ciudad debe tener al menos un nivel.');
      return;
    }
    if (window.confirm('¿Estás seguro de eliminar este nivel y todas sus preguntas?')) {
      curriculumMutationEpochRef.current += 1;
      const ok = deleteLevel(selectedCity.id, levelId, { skipAutoSync: true });
      if (ok) {
        refreshCurriculum();
        const firstRemaining = selectedCity.levels.find(l => l.id !== levelId);
        if (firstRemaining) setSelectedLevelId(firstRemaining.id);
        isPublishingLiveRef.current = true;
        setIsPublishingLive(true);
        try {
          const syncRes = await syncCurriculumToCloud(getActiveCurriculum());
          setNotification(
            syncRes.success
              ? { message: '✓ Nivel eliminado y sincronizado en vivo.', type: 'info' }
              : { message: `Deleted locally, cloud sync failed: ${syncRes.error || 'Unknown error'}`, type: 'error' }
          );
        } finally {
          isPublishingLiveRef.current = false;
          setIsPublishingLive(false);
        }
      }
    }
  };

  /* =========================================================================
     RENDER: AUTHENTICATION GATE (IF NOT AUTHENTICATED)
     ========================================================================= */
  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-[#FAF7F2] text-[#24140E] flex flex-col justify-center items-center p-4">
        <div className="max-w-md w-full bg-white rounded-3xl border border-[#E0D5C7] shadow-xl p-8 space-y-6">
          <div className="text-center space-y-2">
            <div className="w-16 h-16 bg-[#E05615]/10 rounded-2xl flex items-center justify-center mx-auto text-[#E05615] border border-[#E05615]/20 shadow-xs">
              <Shield className="w-8 h-8" />
            </div>
            <h1 className="text-2xl font-black font-serif text-[#24140E]">
              Admin Portal
            </h1>
            <p className="text-xs text-[#7A6B60] leading-relaxed">
              Secure management of the ¡Aventura Española! A1 curriculum, questions, answers, and levels.
            </p>
          </div>

          <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-xs text-amber-900 flex items-start space-x-2">
            <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="leading-tight">
              <strong>Cryptographic Protection Active:</strong> Sign in with your individual Teacher Email and Password. Sessions expire automatically on inactivity or logout.
            </div>
          </div>

          {authError && (
            <div className="p-3 bg-rose-50 rounded-xl border border-rose-200 text-xs text-rose-800 flex items-start space-x-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{authError}</span>
            </div>
          )}

          <form onSubmit={handleTeacherLoginSubmit} className="space-y-4">
            <div>
              <label htmlFor="admin-teacher-email" className="block text-xs font-bold text-[#4A3B32] mb-1">
                Teacher Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#7A6B60] absolute left-3.5 top-3" />
                <input
                  id="admin-teacher-email"
                  name="email"
                  type="email"
                  required
                  autoComplete="username"
                  value={teacherEmailInput}
                  onChange={(e) => setTeacherEmailInput(e.target.value)}
                  disabled={lockoutSeconds > 0 || isSubmittingAuth}
                  placeholder="teacher@college.edu"
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-[#D5C7B5] bg-[#FAF7F2] text-sm focus:outline-none focus:ring-2 focus:ring-[#E05615]"
                />
              </div>
            </div>

            <div>
              <label htmlFor="admin-teacher-password" className="block text-xs font-bold text-[#4A3B32] mb-1">
                Teacher Password
              </label>
              <input
                id="admin-teacher-password"
                name="password"
                type="password"
                required
                autoComplete="current-password"
                value={teacherPasswordInput}
                onChange={(e) => setTeacherPasswordInput(e.target.value)}
                disabled={lockoutSeconds > 0 || isSubmittingAuth}
                placeholder="Enter your individual teacher password"
                className="w-full px-4 py-2.5 rounded-xl border border-[#D5C7B5] bg-[#FAF7F2] text-sm focus:outline-none focus:ring-2 focus:ring-[#E05615]"
              />
            </div>

            <button
              type="submit"
              disabled={lockoutSeconds > 0 || isSubmittingAuth}
              className="w-full py-3 bg-[#E05615] hover:bg-[#C2410C] text-white rounded-xl font-bold text-sm shadow-md transition-all flex items-center justify-center space-x-2 disabled:opacity-50 cursor-pointer"
            >
              <Lock className="w-4 h-4" />
              <span>
                {lockoutSeconds > 0
                  ? `Locked (${lockoutSeconds}s)`
                  : isSubmittingAuth
                  ? 'Signing In...'
                  : 'Sign In as Teacher'}
              </span>
            </button>
          </form>

          <div className="pt-2 border-t border-[#EFE5D8] flex items-center justify-between">
            <button
              onClick={onBackToGame}
              className="text-xs text-[#7A6B60] hover:text-[#24140E] font-bold flex items-center space-x-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Game</span>
            </button>

            <span className="text-[10px] text-[#A89A8E]">
              Server Key Verification • RLS Hardened
            </span>
          </div>
        </div>
      </div>
    );
  }

  /* =========================================================================
     RENDER: AUTHENTICATED ADMIN DASHBOARD
     ========================================================================= */
  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#24140E] flex flex-col font-sans">
      {/* Hidden File Input for JSON Import */}
      <input 
        type="file" 
        ref={fileInputRef} 
        onChange={handleImportFile} 
        accept=".json,application/json" 
        className="hidden" 
      />

      {/* Floating Notification */}
      {notification && (
        <div className={`fixed top-4 right-4 z-50 px-4 py-3 rounded-2xl shadow-lg border text-sm font-bold flex items-center space-x-2 transition-all ${
          notification.type === 'success' ? 'bg-emerald-50 text-emerald-900 border-emerald-300' :
          notification.type === 'error' ? 'bg-rose-50 text-rose-900 border-rose-300' :
          'bg-amber-50 text-amber-900 border-amber-300'
        }`}>
          {notification.type === 'success' ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <AlertTriangle className="w-4 h-4" />}
          <span>{notification.message}</span>
        </div>
      )}

      {/* Header Bar */}
      <header className="bg-white border-b border-[#E0D5C7] sticky top-0 z-30 shadow-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center space-x-3">
            <div className="w-9 h-9 rounded-xl bg-[#E05615] text-white flex items-center justify-center shadow-xs">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h1 className="font-serif font-black text-base sm:text-lg text-[#24140E] leading-tight">
                  Admin Dashboard
                </h1>
              </div>
              <p className="text-[11px] text-[#7A6B60]">
                Signed in as <span className="font-bold text-[#4A3B32]">{getActiveAdminSession()?.email || getAdminEmail()}</span>
              </p>
            </div>
          </div>

          {/* Quick Action Toolbar */}
          <div className="flex items-center space-x-2">
            <button
              onClick={handlePublishLive}
              disabled={isPublishingLive}
              className="px-3 py-1.5 rounded-xl bg-[#E05615] hover:bg-[#c8490e] text-white text-xs font-bold flex items-center space-x-1.5 transition cursor-pointer disabled:opacity-60 shadow-xs"
              title="Publish current curriculum changes live to all users"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{isPublishingLive ? 'Publishing...' : 'Publish Live'}</span>
            </button>

            <button
              onClick={() => setConfirmResetOpen(true)}
              disabled={isPublishingLive}
              className="px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50/70 hover:bg-rose-100 text-rose-800 text-xs font-bold flex items-center space-x-1.5 transition cursor-pointer disabled:opacity-50"
              title="Reset all curriculum to factory defaults"
            >
              <RotateCcw className="w-3.5 h-3.5 text-rose-600" />
              <span className="hidden sm:inline">Reset to Defaults</span>
            </button>

            <button
              onClick={handleExportJson}
              className="px-3 py-1.5 rounded-xl border border-[#D5C7B5] bg-white hover:bg-[#F2ECE1] text-[#24140E] text-xs font-bold flex items-center space-x-1.5 transition cursor-pointer"
              title="Download JSON backup"
            >
              <Download className="w-3.5 h-3.5 text-[#E05615]" />
              <span className="hidden sm:inline">Export JSON</span>
            </button>

            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={isPublishingLive}
              className="px-3 py-1.5 rounded-xl border border-[#D5C7B5] bg-white hover:bg-[#F2ECE1] text-[#24140E] text-xs font-bold flex items-center space-x-1.5 transition cursor-pointer disabled:opacity-50"
              title="Upload JSON backup"
            >
              <Upload className="w-3.5 h-3.5 text-blue-600" />
              <span className="hidden sm:inline">Import JSON</span>
            </button>

            <div className="h-6 w-px bg-[#E0D5C7] mx-1" />

            <button
              onClick={onBackToGame}
              className="px-3.5 py-1.5 rounded-xl bg-[#E05615] hover:bg-[#C2410C] text-white text-xs font-bold flex items-center space-x-1.5 shadow-xs transition cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Test in Game</span>
            </button>

            <button
              onClick={() => void handleLogout()}
              className="p-1.5 rounded-xl border border-[#D5C7B5] bg-white hover:bg-rose-50 text-rose-600 transition cursor-pointer"
              title="Sign Out of Admin Panel"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex space-x-1 overflow-x-auto border-t border-[#F2ECE1]">
          <button
            onClick={() => setActiveTab('questions')}
            className={`px-4 py-2.5 text-xs font-bold flex items-center space-x-2 border-b-2 transition cursor-pointer ${
              activeTab === 'questions'
                ? 'border-[#E05615] text-[#E05615] bg-[#FAF7F2]/60'
                : 'border-transparent text-[#6B584D] hover:text-[#24140E]'
            }`}
          >
            <Edit3 className="w-4 h-4" />
            <span>Question Manager ({selectedLevel?.questions.length || 0})</span>
          </button>

          <button
            onClick={() => setActiveTab('levels')}
            className={`px-4 py-2.5 text-xs font-bold flex items-center space-x-2 border-b-2 transition cursor-pointer ${
              activeTab === 'levels'
                ? 'border-[#E05615] text-[#E05615] bg-[#FAF7F2]/60'
                : 'border-transparent text-[#6B584D] hover:text-[#24140E]'
            }`}
          >
            <Layers className="w-4 h-4" />
            <span>City Levels ({selectedCity?.levels.length || 0})</span>
          </button>

          <button
            onClick={() => setActiveTab('tester')}
            className={`px-4 py-2.5 text-xs font-bold flex items-center space-x-2 border-b-2 transition cursor-pointer ${
              activeTab === 'tester'
                ? 'border-[#E05615] text-[#E05615] bg-[#FAF7F2]/60'
                : 'border-transparent text-[#6B584D] hover:text-[#24140E]'
            }`}
          >
            <Sparkles className="w-4 h-4 text-purple-600" />
            <span>Interactive Tester</span>
          </button>

          <button
            onClick={() => setActiveTab('assignments')}
            className={`px-4 py-2.5 text-xs font-bold flex items-center space-x-2 border-b-2 transition cursor-pointer ${
              activeTab === 'assignments'
                ? 'border-[#E05615] text-[#E05615] bg-[#FAF7F2]/60'
                : 'border-transparent text-[#6B584D] hover:text-[#24140E]'
            }`}
          >
            <ClipboardList className="w-4 h-4 text-[#E05615]" />
            <span>Assignments & Tests</span>
          </button>

          <button
            onClick={() => setActiveTab('security')}
            className={`px-4 py-2.5 text-xs font-bold flex items-center space-x-2 border-b-2 transition cursor-pointer ${
              activeTab === 'security'
                ? 'border-[#E05615] text-[#E05615] bg-[#FAF7F2]/60'
                : 'border-transparent text-[#6B584D] hover:text-[#24140E]'
            }`}
          >
            <Database className="w-4 h-4 text-emerald-600" />
            <span>Security & RLS Policies</span>
          </button>
        </div>
      </header>

      {/* Main Container */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 w-full grow">
        {/* =================================================================
           TAB 1: GESTIÓN DE PREGUNTAS Y RESPUESTAS
           ================================================================= */}
        {activeTab === 'questions' && (
          <div className="space-y-6">
            {/* Top Selector Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 bg-white p-4 rounded-2xl border border-[#E0D5C7] shadow-xs">
              <div className="sm:col-span-4">
                <label className="block text-[11px] font-bold text-[#6B584D] mb-1">
                  1. Select City (Module 1 to 5)
                </label>
                <select
                  value={selectedCityId}
                  onChange={(e) => {
                    resetTester();
                    setSelectedCityId(e.target.value);
                    const targetCity = cities.find(c => c.id === e.target.value);
                    if (targetCity && targetCity.levels.length > 0) {
                      setSelectedLevelId(targetCity.levels[0].id);
                    }
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-[#D5C7B5] bg-[#FAF7F2] text-xs font-bold text-[#24140E] focus:outline-none focus:ring-2 focus:ring-[#E05615]"
                >
                  {cities.map((c) => (
                    <option key={c.id} value={c.id}>
                      #{c.number} {c.name} ({c.region}) — Módulo {c.moduleIndex}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-5">
                <label className="block text-[11px] font-bold text-[#6B584D] mb-1">
                  2. Select Syllabus Level
                </label>
                <select
                  value={selectedLevelId}
                  onChange={(e) => { resetTester(); setSelectedLevelId(e.target.value); }}
                  className="w-full px-3 py-2 rounded-xl border border-[#D5C7B5] bg-[#FAF7F2] text-xs font-bold text-[#24140E] focus:outline-none focus:ring-2 focus:ring-[#E05615]"
                >
                  {selectedCity?.levels.map((lvl) => (
                    <option key={lvl.id} value={lvl.id}>
                      Nivel {lvl.levelNumber}: {lvl.title} [{lvl.syllabusTopic}] ({playableLevel(lvl).questions.length} preguntas)
                    </option>
                  ))}
                  {selectedCity?.bossMission && (
                    <option value="boss">
                      👑 Misión de Jefe: {selectedCity.bossMission.title} ({playableBoss(selectedCity.bossMission).questions.length} preguntas)
                    </option>
                  )}
                </select>
              </div>

              <div className="sm:col-span-3 flex items-end">
                <button
                  onClick={() => {
                    if (!curriculumReady()) return;
                    setIsNewQuestion(true);
                    keywordsTouchedByTeacherRef.current = false;
                    setKeywordsTouchedByTeacher(false);
                    setEditingQuestion({
                      id: `${selectedCity.id}-${selectedLevelId}-q${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
                      type: 'multiple-choice',
                      prompt: '',
                      englishPrompt: '',
                      audioText: '',
                      options: ['', '', '', ''],
                      correctAnswer: '',
                      explanation: '',
                      englishExplanation: '',
                      hints: [''],
                      vocabularyHints: [],
                      vocabHintsSource: 'teacher',
                      syllabusRef: selectedLevel?.syllabusTopic || 'M1.General',
                      difficulty: selectedLevel?.tier || 'easy'
                    });
                    setQuestionFormErrors([]);
                  }}
                  className="w-full py-2 bg-[#E05615] hover:bg-[#C2410C] text-white rounded-xl text-xs font-bold flex items-center justify-center space-x-1.5 shadow-xs transition cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Question</span>
                </button>
              </div>
            </div>

            {/* Level Information Banner */}
            {selectedLevel && (
              <div className="bg-[#FAF7F2] border border-[#E0D5C7] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex items-center space-x-2">
                    <span className="font-serif font-black text-sm text-[#24140E]">
                      {selectedLevel.title}
                    </span>
                    <span className="bg-orange-100 text-[#C2410C] text-[10px] font-bold px-2 py-0.5 rounded-md uppercase">
                      {selectedLevel.tier}
                    </span>
                  </div>
                  <p className="text-xs text-[#7A6B60]">
                    Sílabo A1: <strong className="text-[#24140E]">{selectedLevel.syllabusTopic}</strong> • Recompensa: {selectedLevel.xpReward} XP •{' '}
                    <strong className="text-[#24140E]">{selectedLevel.questions.length} questions</strong>
                    {(() => {
                      const extraCount = selectedLevel.questions.filter(
                        q => selectedPaperQuestionIds.has(q.id) && !savedQuestionIds.has(q.id)
                      ).length;
                      return extraCount > 0
                        ? ` (${selectedLevel.questions.length - extraCount} core + ${extraCount} practice bank)`
                        : '';
                    })()}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center rounded-xl border border-[#D5C7B5] bg-white p-0.5 text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() => setSpanishVariant('es-ES')}
                      className={`px-2 py-1 rounded-lg transition cursor-pointer ${
                        spanishVariant === 'es-ES' ? 'bg-[#E05615] text-white' : 'text-[#7A6B60] hover:text-[#24140E]'
                      }`}
                    >
                      ES España
                    </button>
                    <button
                      type="button"
                      onClick={() => setSpanishVariant('es-MX')}
                      className={`px-2 py-1 rounded-lg transition cursor-pointer ${
                        spanishVariant === 'es-MX' ? 'bg-[#E05615] text-white' : 'text-[#7A6B60] hover:text-[#24140E]'
                      }`}
                    >
                      MX México
                    </button>
                  </div>
                  <div className="relative w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 text-[#A89A8E] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Buscar preguntas o respuestas..."
                      className="w-full pl-8 pr-3 py-1.5 bg-white border border-[#D5C7B5] rounded-xl text-xs focus:outline-none focus:ring-1 focus:ring-[#E05615]"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Questions List */}
            <div className="space-y-3">
              {filteredQuestions.length === 0 ? (
                <div className="text-center py-12 bg-white rounded-2xl border border-dashed border-[#D5C7B5] space-y-2">
                  <p className="text-sm font-bold text-[#7A6B60]">{emptyTitle}</p>
                  <p className="text-xs text-[#A89A8E]">{emptyHint}</p>
                </div>
              ) : (
                filteredQuestions.map((q, idx) => {
                  const isPaperQuestion = selectedPaperQuestionIds.has(q.id);
                  const isSavedQuestion = savedQuestionIds.has(q.id);
                  const isBuiltInPractice = isPaperQuestion && !isSavedQuestion;
                  const isPracticeOverride = isPaperQuestion && isSavedQuestion;
                  return (
                  <div 
                    key={q.id}
                    className="bg-white rounded-2xl border border-[#E0D5C7] p-4 shadow-xs hover:border-[#E05615]/50 transition-all space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="w-6 h-6 rounded-lg bg-[#FAF7F2] border border-[#E0D5C7] flex items-center justify-center font-bold text-xs text-[#6B584D]">
                            {idx + 1}
                          </span>
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-blue-50 text-blue-700 border border-blue-200 uppercase">
                            {q.type}
                          </span>
                          {isBuiltInPractice && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-sky-50 text-sky-700 border border-sky-200 uppercase">
                              Practice Bank
                            </span>
                          )}
                          {isPracticeOverride && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-50 text-amber-800 border border-amber-200 uppercase">
                              Practice Override
                            </span>
                          )}
                          <span className="text-[10px] text-[#A89A8E] font-mono">
                            ID: {q.id}
                          </span>
                        </div>

                        <div className="pt-1">
                          <h4 className="font-bold text-sm text-[#24140E] flex flex-wrap items-center gap-2">
                            <span>{q.type === 'dialogue' && q.dialogue?.prompt ? q.dialogue.prompt : q.prompt}</span>
                            <button 
                              type="button"
                              onClick={() => speakSpanish(q.type === 'dialogue' && q.dialogue?.prompt ? q.dialogue.prompt : q.prompt)}
                              title={`Escuchar pregunta en español (${spanishVariant})`}
                              className="p-1 rounded-md text-[#E05615] hover:bg-orange-50 transition cursor-pointer"
                            >
                              <Volume2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setPronunciationTargetQuestion(q)}
                              title="Abrir reproductor de pronunciación (palabras / opciones / oración)"
                              className="px-2 py-0.5 rounded-md bg-[#FFF5D6] hover:bg-[#FDE68A] text-[#B45309] border border-[#F3B33D] text-[10px] font-bold inline-flex items-center space-x-1 transition cursor-pointer"
                            >
                              <Volume2 className="w-3 h-3" />
                              <span>Pronunciación</span>
                            </button>
                          </h4>
                          {q.englishPrompt && (
                            <p className="text-xs text-[#7A6B60] italic">
                              "{q.englishPrompt}"
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Action buttons */}
                      <div className="flex items-center space-x-1.5 shrink-0">
                        <button
                          onClick={() => {
                            setTestingQuestionId(q.id);
                            setTesterAnswer('');
                            setTesterResult(null);
                            setActiveTab('tester');
                          }}
                          className="p-1.5 rounded-lg border border-[#D5C7B5] bg-[#FAF7F2] hover:bg-purple-50 text-purple-700 transition cursor-pointer"
                          title="Probar en el probador interactivo"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>

                        <button
                          onClick={() => {
                            if (!curriculumReady()) return;
                            setIsNewQuestion(false);
                            const cloned: Question = JSON.parse(JSON.stringify(q));
                            if (cloned.type === 'dialogue' && cloned.dialogue?.prompt) {
                              cloned.prompt = cloned.dialogue.prompt;
                              if (cloned.dialogue.englishPrompt && !cloned.englishPrompt) {
                                cloned.englishPrompt = cloned.dialogue.englishPrompt;
                              }
                            }
                            const hasTeacherHints = Boolean(
                              cloned.vocabHintsSource === 'teacher' &&
                              Array.isArray(cloned.vocabularyHints) &&
                              cloned.vocabularyHints.length > 0
                            );
                            keywordsTouchedByTeacherRef.current = hasTeacherHints;
                            setKeywordsTouchedByTeacher(hasTeacherHints);
                            setEditingQuestion(cloned);
                            setQuestionFormErrors([]);
                          }}
                          className="p-1.5 rounded-lg border border-[#D5C7B5] bg-white hover:bg-amber-50 text-amber-700 transition cursor-pointer"
                          title="Editar pregunta"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>

                        <button
                          disabled={isPublishingLive || isBuiltInPractice}
                          onClick={() => handleDeleteQuestion(q.id)}
                          className="p-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-600 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                          title={
                            isBuiltInPractice
                              ? 'Built-in Spanish I practice bank question — click Edit to customize it'
                              : isPracticeOverride
                                ? 'Revert override to built-in practice question'
                                : 'Eliminar pregunta'
                          }
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Options Grid */}
                    {q.options && q.options.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                        {q.options.map((opt, optIdx) => {
                          const isCorrect = Array.isArray(q.correctAnswer)
                            ? q.correctAnswer.includes(opt)
                            : q.correctAnswer === opt;
                          return (
                            <div 
                              key={optIdx}
                              className={`px-3 py-1.5 rounded-xl border text-xs flex items-center justify-between ${
                                isCorrect 
                                  ? 'bg-emerald-50 border-emerald-300 text-emerald-950 font-bold' 
                                  : 'bg-[#FAF7F2] border-[#EADFCF] text-[#4A3B32]'
                              }`}
                            >
                              <span>{opt}</span>
                              {isCorrect && (
                                <span className="text-[10px] text-emerald-700 font-extrabold flex items-center space-x-1">
                                  <Check className="w-3 h-3" />
                                  <span>CORRECTA</span>
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Non multiple choice correct answer */}
                    {(!q.options || q.options.length === 0) && (
                      <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5 text-xs text-emerald-950">
                        <strong>Respuesta Correcta: </strong>
                        <span>{Array.isArray(q.correctAnswer) ? q.correctAnswer.join(' | ') : q.correctAnswer}</span>
                      </div>
                    )}

                    {/* Pedagogical Explanation Preview */}
                    <div className="bg-[#FAF7F2] rounded-xl p-2.5 text-xs text-[#52443B] space-y-0.5 border border-[#EFE5D8]">
                      <div>
                        <strong>💡 Explicación: </strong>
                        <span>{q.explanation}</span>
                      </div>
                      {q.englishExplanation && (
                        <div className="text-[11px] text-[#7A6B60]">
                          <strong>Regla de Gramática: </strong>
                          <span>{q.englishExplanation}</span>
                        </div>
                      )}
                      {q.vocabHintsSource === 'teacher' && (
                        <div className="text-[11px] text-[#6B584D] pt-1">
                          <strong>🔑 Keywords: </strong>
                          {Array.isArray(q.vocabularyHints) && q.vocabularyHints.length > 0
                            ? q.vocabularyHints
                                .map(h => (h.translation ? `${h.word} = ${h.translation}` : h.word))
                                .join(' · ')
                            : 'No keyword provided by teacher'}
                        </div>
                      )}
                    </div>
                  </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* =================================================================
           TAB 2: GESTIÓN DE NIVELES POR CIUDAD
           ================================================================= */}
        {activeTab === 'levels' && selectedCity && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-[#E0D5C7] shadow-xs">
              <div className="flex items-center space-x-3">
                <span className="text-2xl">{selectedCity.landmark}</span>
                <div>
                  <h3 className="font-serif font-black text-lg text-[#24140E]">
                    Levels in {selectedCity.name}
                  </h3>
                  <p className="text-xs text-[#7A6B60]">
                    Region: {selectedCity.region} • Module {selectedCity.moduleIndex} ({selectedCity.moduleName})
                  </p>
                </div>
              </div>

              <button
                onClick={() => {
                  if (!curriculumReady()) return;
                  const nextNum = nextLevelNumber(selectedCity.id, selectedCity.levels);
                  setIsNewLevel(true);
                  setEditingLevel({
                    id: `${selectedCity.id}-lvl-${nextNum}`,
                    cityId: selectedCity.id,
                    levelNumber: nextNum,
                    title: `Nivel ${nextNum}: Nuevo Desafío`,
                    subtitle: 'Vocabulario y gramática práctica',
                    tier: 'easy',
                    syllabusTopic: 'A1 Práctica',
                    description: 'Descripción del nuevo nivel.',
                    questions: [],
                    xpReward: 50,
                    coinReward: 50
                  });
                  setLevelFormErrors([]);
                }}
                className="px-4 py-2 bg-[#E05615] hover:bg-[#C2410C] text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 shadow-xs transition cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Add New Level</span>
              </button>
            </div>

            {/* Level Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {selectedCity.levels.map((lvl) => (
                <div 
                  key={lvl.id}
                  className="bg-white rounded-2xl border border-[#E0D5C7] p-5 shadow-xs hover:border-[#E05615]/50 transition-all flex flex-col justify-between space-y-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between">
                      <div>
                        <span className="text-[10px] font-black uppercase tracking-wider text-[#C2410C] bg-orange-50 px-2 py-0.5 rounded-md border border-orange-200">
                          Level {lvl.levelNumber} • {lvl.tier}
                        </span>
                        <h4 className="font-serif font-black text-base text-[#24140E] mt-1">
                          {lvl.title}
                        </h4>
                        <p className="text-xs text-[#7A6B60] italic">
                          {lvl.subtitle}
                        </p>
                      </div>

                      <div className="flex items-center space-x-1">
                        <button
                          onClick={() => {
                            if (!curriculumReady()) return;
                            setIsNewLevel(false);
                            setEditingLevel(JSON.parse(JSON.stringify(lvl)));
                            setLevelFormErrors([]);
                          }}
                          className="p-1.5 rounded-lg border border-[#D5C7B5] bg-white hover:bg-amber-50 text-amber-700 transition cursor-pointer"
                          title="Editar nivel"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>

                        <button
                          disabled={isPublishingLive}
                          onClick={() => handleDeleteLevel(lvl.id)}
                          className="p-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-600 transition cursor-pointer disabled:opacity-50"
                          title="Eliminar nivel"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <p className="text-xs text-[#4A3B32] leading-relaxed">
                      {lvl.description}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-[#EFE5D8] flex items-center justify-between text-xs">
                    <span className="font-bold text-[#E05615]">
                      Syllabus: {lvl.syllabusTopic}
                    </span>
                    <div className="flex items-center space-x-2 text-[#7A6B60]">
                      <span>{playableLevel(lvl).questions.length} questions</span>
                      <span>•</span>
                      <span>{lvl.xpReward} XP</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* =================================================================
           TAB 3: PROBADOR INTERACTIVO DE PREGUNTAS
           ================================================================= */}
        {activeTab === 'tester' && (
          <div className="max-w-2xl mx-auto space-y-6">
            <div className="bg-white p-6 rounded-3xl border border-[#E0D5C7] shadow-md space-y-4">
              <div className="flex items-center space-x-2 text-purple-700">
                <Sparkles className="w-5 h-5" />
                <h3 className="font-serif font-black text-lg text-[#24140E]">
                  Real-Time Question Tester
                </h3>
              </div>
              <p className="text-xs text-[#7A6B60]">
                Verify the student experience: audio playback, interactive options, and immediate pedagogical feedback.
              </p>

              {/* Selector */}
              <div>
                <label className="block text-xs font-bold text-[#4A3B32] mb-1">
                  Question to Test:
                </label>
                <select
                  value={testingQuestionId || ''}
                  onChange={(e) => {
                    setTestingQuestionId(e.target.value);
                    setTesterAnswer('');
                    setTesterResult(null);
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-[#D5C7B5] bg-[#FAF7F2] text-xs font-bold text-[#24140E]"
                >
                  <option value="">-- Choose a question from the current level --</option>
                  {selectedLevel?.questions.map((q, idx) => (
                    <option key={q.id} value={q.id}>
                      #{idx + 1}: {q.prompt.slice(0, 50)}... [{q.type}]
                    </option>
                  ))}
                </select>
              </div>

              {/* Active Question Preview */}
              {(() => {
                const q = selectedLevel?.questions.find(item => item.id === testingQuestionId);
                if (!q) return null;

                const checkSubmission = (ans: string) => {
                  const isCorrect = Array.isArray(q.correctAnswer)
                    ? q.correctAnswer.some(a => a.trim().toLowerCase() === ans.trim().toLowerCase())
                    : q.correctAnswer.trim().toLowerCase() === ans.trim().toLowerCase();

                  setTesterResult({
                    correct: isCorrect,
                    message: isCorrect ? '¡Correcto! Excelente dominio del español.' : 'Respuesta incorrecta. Revisa la explicación pedagógica.'
                  });
                };

                return (
                  <div className="pt-4 border-t border-[#EFE5D8] space-y-4">
                    <div className="p-4 bg-[#FAF7F2] rounded-2xl border border-[#E0D5C7] space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-black uppercase tracking-wider bg-orange-100 text-[#C2410C] px-2 py-0.5 rounded-md">
                          {q.type}
                        </span>
                        <div className="flex items-center space-x-1.5">
                          <button
                            type="button"
                            onClick={() => setSpanishVariant(v => v === 'es-ES' ? 'es-MX' : 'es-ES')}
                            className="px-2 py-1 bg-white border border-[#D5C7B5] text-[#4A3B32] rounded-lg text-[10px] font-bold cursor-pointer hover:bg-[#FAF7F2]"
                            title="Cambiar acento español (España / México)"
                          >
                            {spanishVariant === 'es-ES' ? 'ES España' : 'MX México'}
                          </button>
                          <button
                            type="button"
                            onClick={() => speakSpanish(q.prompt)}
                            className="px-2.5 py-1 bg-white hover:bg-orange-50 border border-[#D5C7B5] text-[#C2410C] rounded-lg text-xs font-bold flex items-center space-x-1 transition cursor-pointer"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                            <span>Escuchar</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setPronunciationTargetQuestion(q)}
                            className="px-2.5 py-1 bg-[#FFF5D6] hover:bg-[#FDE68A] border border-[#F3B33D] text-[#B45309] rounded-lg text-xs font-bold flex items-center space-x-1 transition cursor-pointer"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                            <span>Pronunciación</span>
                          </button>
                        </div>
                      </div>

                      <h4 className="font-serif font-black text-base text-[#24140E]">
                        {q.prompt}
                      </h4>
                      {q.englishPrompt && (
                        <p className="text-xs text-[#7A6B60] italic">
                          "{q.englishPrompt}"
                        </p>
                      )}
                    </div>

                    {/* Options or Text Input */}
                    {q.options && q.options.length > 0 ? (
                      <div className="space-y-2">
                        {q.options.map((opt, optIdx) => (
                          <button
                            key={optIdx}
                            onClick={() => {
                              setTesterAnswer(opt);
                              checkSubmission(opt);
                            }}
                            className={`w-full p-3 rounded-xl border text-xs font-bold text-left transition flex items-center justify-between cursor-pointer ${
                              testerAnswer === opt
                                ? 'border-[#E05615] bg-orange-50 text-[#E05615]'
                                : 'border-[#E0D5C7] bg-white hover:bg-[#FAF7F2] text-[#24140E]'
                            }`}
                          >
                            <span>{opt}</span>
                            {testerAnswer === opt && <Check className="w-4 h-4" />}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <input
                          type="text"
                          value={testerAnswer}
                          onChange={(e) => setTesterAnswer(e.target.value)}
                          placeholder="Escribe tu respuesta en español..."
                          className="w-full px-4 py-2.5 rounded-xl border border-[#D5C7B5] bg-white text-xs font-bold"
                        />
                        <button
                          onClick={() => checkSubmission(testerAnswer)}
                          className="w-full py-2.5 bg-[#E05615] text-white rounded-xl text-xs font-bold"
                        >
                          Validar Respuesta
                        </button>
                      </div>
                    )}

                    {/* Feedback Output */}
                    {testerResult && (
                      <div className={`p-4 rounded-2xl border text-xs space-y-2 ${
                        testerResult.correct 
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-950' 
                          : 'bg-rose-50 border-rose-300 text-rose-950'
                      }`}>
                        <div className="flex items-center space-x-1.5 font-black text-sm">
                          {testerResult.correct ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <AlertTriangle className="w-4 h-4 text-rose-600" />}
                          <span>{testerResult.message}</span>
                        </div>
                        <p><strong>💡 Explicación: </strong>{q.explanation}</p>
                        {q.englishExplanation && (
                          <p className="text-[11px] opacity-90"><strong>Regla: </strong>{q.englishExplanation}</p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        )}

        {/* =================================================================
           TAB 4: SEGURIDAD Y POLÍTICAS RLS DE SUPABASE
           ================================================================= */}
        {activeTab === 'security' && (
          <div className="space-y-6 max-w-4xl mx-auto">
            <div className="bg-white p-6 rounded-3xl border border-[#E0D5C7] shadow-xs space-y-4">
              <div className="flex items-center space-x-2 text-emerald-700">
                <Shield className="w-6 h-6" />
                <h3 className="font-serif font-black text-lg text-[#24140E]">
                  Security Audit &amp; RLS Policy Checklist
                </h3>
              </div>
              <p className="text-xs text-[#7A6B60] leading-relaxed">
                This panel implements the essential security guidelines for educational apps with a Supabase cloud backend.
              </p>

              {/* 5 Security Checkpoints Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                <div className="p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-2xl space-y-1">
                  <div className="flex items-center space-x-1.5 text-xs font-black text-emerald-900">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    <span>1. Row-Level Security (RLS)</span>
                  </div>
                  <p className="text-[11px] text-emerald-950 leading-tight">
                    Protected tables. Public anon keys cannot alter other users' records or modify the published curriculum.
                  </p>
                </div>

                <div className="p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-2xl space-y-1">
                  <div className="flex items-center space-x-1.5 text-xs font-black text-emerald-900">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    <span>2. Access Control &amp; URL Tampering Protection</span>
                  </div>
                  <p className="text-[11px] text-emerald-950 leading-tight">
                    Portal access restricted by server-signed HttpOnly JWT cookies. Tampering with URL IDs or routes is rejected.
                  </p>
                </div>

                <div className="p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-2xl space-y-1">
                  <div className="flex items-center space-x-1.5 text-xs font-black text-emerald-900">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    <span>3. No Hardcoded Secrets</span>
                  </div>
                  <p className="text-[11px] text-emerald-950 leading-tight">
                    Server-side PBKDF2-SHA256 verification and fail-closed environment variables (<code className="font-mono">ADMIN_SECRET_KEY</code>, <code className="font-mono">ADMIN_JWT_SECRET</code>).
                  </p>
                </div>

                <div className="p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-2xl space-y-1">
                  <div className="flex items-center space-x-1.5 text-xs font-black text-emerald-900">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    <span>4. Strict Anti-XSS Validation</span>
                  </div>
                  <p className="text-[11px] text-emerald-950 leading-tight">
                    HTML string sanitization, length checks, prototype-pollution filtering, and safe text rendering.
                  </p>
                </div>
              </div>
            </div>

            {/* SQL Snippet for Supabase Editor */}
            <div className="bg-[#24140E] text-white p-6 rounded-3xl border border-[#3E281C] shadow-lg space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-2">
                  <FileCode className="w-5 h-5 text-orange-400" />
                  <h4 className="font-mono text-sm font-bold text-orange-400">
                    supabase/admin_rls.sql — Recommended Policies
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(RLS_SQL);
                      setNotification({ message: '✓ SQL copiado al portapapeles', type: 'success' });
                    } catch {
                      setNotification({ message: 'Could not copy SQL to clipboard. Please copy it manually.', type: 'error' });
                    }
                  }}
                  className="px-3 py-1 bg-white/10 hover:bg-white/20 rounded-xl text-xs font-mono font-bold transition cursor-pointer"
                >
                  Copy SQL
                </button>
              </div>

              <pre className="text-xs font-mono bg-black/40 p-4 rounded-xl overflow-x-auto text-[#EADFCF] leading-relaxed">
                {RLS_SQL}
              </pre>
            </div>
          </div>
        )}

        {/* =================================================================
           TAB: ASSIGNMENTS & WORKSHEETS (TAREAS Y EXÁMENES)
           ================================================================= */}
        {activeTab === 'assignments' && (
          <div className="space-y-6">
            <div className="bg-white p-5 rounded-2xl border border-[#E0D5C7] shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="font-serif font-black text-lg text-[#24140E] flex items-center gap-2">
                  <ClipboardList className="w-5 h-5 text-[#E05615]" />
                  <span>Assignments, Worksheets & Surprise Tests</span>
                </h2>
                <p className="text-xs text-[#6B584D] mt-0.5">
                  Create Written, MCQ, Fill-in-the-Blank, or Surprise Test tasks with Start Date and Deadline. Changes publish live to students.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={handleRefreshSubmissions}
                  className="px-3.5 py-2 rounded-xl border border-[#E0D5C7] text-xs font-bold text-[#4A3528] hover:bg-[#FAF7F2] flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-[#E05615]" />
                  <span>Refresh Responses</span>
                </button>
                <button
                  onClick={handleSyncAssignmentsToCloud}
                  disabled={isSyncingAssignments}
                  className="px-3.5 py-2 rounded-xl border border-[#E0D5C7] text-xs font-bold text-[#4A3528] hover:bg-[#FAF7F2] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5 text-[#E05615]" />
                  <span>{isSyncingAssignments ? 'Syncing...' : 'Publish Live'}</span>
                </button>
                <button
                  onClick={handleOpenNewAssignment}
                  disabled={isSyncingAssignments}
                  className="px-4 py-2 rounded-xl bg-[#E05615] hover:bg-[#C2410C] text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" />
                  <span>New Assignment / Test</span>
                </button>
              </div>
            </div>

            {/* Teachership Roster (Per-Admin Student Emails) */}
            <div className="bg-white p-5 rounded-2xl border border-[#E0D5C7] shadow-xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-serif font-bold text-sm text-[#24140E] flex items-center gap-2">
                    <Users className="w-4 h-4 text-[#E05615]" />
                    <span>My Teachership Roster ({adminRoster.length} students)</span>
                  </h3>
                  <p className="text-[11px] text-[#6B584D]">
                    Add your students&apos; email IDs to track who submitted and who did not.
                  </p>
                </div>
              </div>
              <form onSubmit={handleAddRosterEmails} className="relative flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <input
                    type="text"
                    value={rosterEmailInput}
                    onFocus={() => setShowRosterDropdown(true)}
                    onBlur={() => setTimeout(() => setShowRosterDropdown(false), 180)}
                    onChange={(e) => {
                      setRosterEmailInput(e.target.value);
                      setShowRosterDropdown(true);
                    }}
                    placeholder="Type student name or email (e.g. aniket)..."
                    className="w-full px-3.5 py-2 rounded-xl border border-[#E0D5C7] text-xs focus:outline-hidden focus:border-[#E05615]"
                  />
                  {showRosterDropdown && rosterSuggestions.length > 0 && (
                    <div className="absolute left-0 right-0 top-full mt-1 z-40 bg-white border border-[#E0D5C7] rounded-xl shadow-lg max-h-56 overflow-y-auto divide-y divide-[#EFE5D8]">
                      {rosterSuggestions.map((s) => {
                        const alreadyAdded = adminRoster.includes(s.email);
                        return (
                          <button
                            key={s.email}
                            type="button"
                            disabled={isSavingRoster}
                            onMouseDown={(e) => {
                              e.preventDefault();
                            }}
                            onClick={() => {
                              void handleSelectSuggestedStudent(s);
                            }}
                            className="w-full px-3.5 py-2 text-left text-xs hover:bg-[#FAF7F2] flex items-center justify-between gap-2 cursor-pointer disabled:opacity-50"
                          >
                            <span className="truncate">
                              <strong className="text-[#24140E]">{s.displayName}</strong>
                              <span className="text-[#8C7A6B]"> — </span>
                              <span className="text-[#6B584D]">{s.email}</span>
                            </span>
                            {alreadyAdded ? (
                              <span className="text-[10px] font-bold text-emerald-700 shrink-0">✓ Added</span>
                            ) : s.assignedToAdminEmail ? (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 shrink-0 cursor-not-allowed">
                                Under {s.assignedToAdminName || s.assignedToAdminEmail}
                              </span>
                            ) : (
                              <span className="text-[10px] font-bold text-[#E05615] shrink-0">+ Add</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={isSavingRoster}
                  className="px-4 py-2 rounded-xl bg-[#24140E] hover:bg-[#3A2219] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {isSavingRoster ? 'Saving...' : '+ Add to My Roster'}
                </button>
              </form>
              {adminRoster.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {adminRoster.map((email) => (
                    <span
                      key={email}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#FAF7F2] border border-[#E0D5C7] text-[11px] font-semibold text-[#24140E]"
                    >
                      <span>{email}</span>
                      <button
                        type="button"
                        disabled={isSavingRoster}
                        onClick={() => handleRemoveRosterEmail(email)}
                        className="text-[#8C7A6B] hover:text-rose-600 cursor-pointer disabled:opacity-50"
                        title="Remove from roster"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {assignmentsList.length === 0 ? (
              <div className="bg-white p-10 rounded-2xl border border-dashed border-[#DFD2C0] text-center space-y-2">
                <ClipboardList className="w-10 h-10 text-[#C4B099] mx-auto" />
                <p className="text-sm font-bold text-[#24140E]">No assignments published yet</p>
                <p className="text-xs text-[#6B584D]">Click &ldquo;New Assignment / Test&rdquo; to post a worksheet or surprise test for students.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {assignmentsList.map((item) => {
                  const now = Date.now();
                  const start = new Date(item.startDate).getTime();
                  const end = new Date(item.deadline).getTime();
                  const statusLabel = now < start ? 'Upcoming' : now > end ? 'Closed' : 'Active Now';
                  const statusColor =
                    now < start
                      ? 'bg-amber-100 text-amber-800 border-amber-200'
                      : now > end
                        ? 'bg-stone-100 text-stone-600 border-stone-200'
                        : 'bg-emerald-100 text-emerald-800 border-emerald-200';
                  return (
                    <div key={item.id} className="bg-white p-5 rounded-2xl border border-[#E0D5C7] shadow-xs flex flex-col justify-between gap-4">
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-[#FFF4E8] text-[#C2410C] border border-[#FAD6B8]">
                              {item.type === 'surprise-test' ? '⚡ Surprise Test' : item.type.toUpperCase()}
                            </span>
                            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${statusColor}`}>
                              {statusLabel}
                            </span>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              disabled={isSyncingAssignments}
                              onClick={() => handleEditAssignment(item)}
                              className="p-1.5 rounded-lg text-[#6B584D] hover:bg-[#FAF7F2] hover:text-[#E05615] cursor-pointer disabled:opacity-50"
                              title="Edit assignment"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              disabled={isSyncingAssignments}
                              onClick={() => handleDeleteAssignment(item.id)}
                              className="p-1.5 rounded-lg text-[#6B584D] hover:bg-rose-50 hover:text-rose-600 cursor-pointer disabled:opacity-50"
                              title="Delete assignment"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                        <h3 className="font-serif font-bold text-base text-[#24140E]">{item.title}</h3>
                        {item.description && (
                          <p className="text-xs text-[#6B584D] line-clamp-2">{item.description}</p>
                        )}
                      </div>

                      <div className="pt-3 border-t border-[#EFE5D8] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6B584D]">
                        <span className="flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5 text-[#E05615]" />
                          Start: {new Date(item.startDate).toLocaleString()}
                        </span>
                        <span className="flex items-center gap-1 font-semibold text-[#9A3412]">
                          <Clock className="w-3.5 h-3.5" />
                          Due: {new Date(item.deadline).toLocaleString()}
                        </span>
                        <span className="font-bold text-[#24140E]">{item.questions.length} Qs</span>
                      </div>

                      <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                        {(() => {
                          const subsMap = adminSubmissions[item.id] || {};
                          const submittedCount = Object.keys(subsMap).length;
                          const missingCount = adminRoster.filter(email => !subsMap[email]).length;
                          return (
                            <>
                              <div className="flex items-center gap-2 text-[11px] font-bold">
                                <span className="text-emerald-700">{submittedCount} submitted</span>
                                {adminRoster.length > 0 && (
                                  <span className="text-rose-700">· {missingCount} not submitted</span>
                                )}
                              </div>
                              <button
                                onClick={() => {
                                  void handleRefreshSubmissions();
                                  setViewingAssignmentSubmissions(item);
                                }}
                                className="px-3 py-1.5 rounded-xl bg-[#FFF4E8] hover:bg-[#FFE8D1] text-[#C2410C] border border-[#FAD6B8] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>Responses &amp; Roster</span>
                              </button>
                            </>
                          );
                        })()}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>

      {/* =====================================================================
         MODAL: STUDENT SUBMISSIONS & TEACHERSHIP ROSTER
         ===================================================================== */}
      {viewingAssignmentSubmissions && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl border border-[#E0D5C7] shadow-2xl max-w-4xl w-full p-6 space-y-5 my-8 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#EFE5D8]">
              <div>
                <h3 className="font-serif font-black text-lg text-[#24140E]">
                  📊 Student Responses &amp; Roster
                </h3>
                <p className="text-xs text-[#6B584D]">{viewingAssignmentSubmissions.title}</p>
              </div>
              <button
                onClick={() => setViewingAssignmentSubmissions(null)}
                className="p-1 rounded-full text-[#7A6B60] hover:bg-[#FAF7F2] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {(() => {
              const subsMap = adminSubmissions[viewingAssignmentSubmissions.id] || {};
              const submittedList = Object.values(subsMap);
              const missingList = adminRoster.filter(email => !subsMap[email]);

              return (
                <div className="space-y-6">
                  {/* Not Submitted Yet (from this Admin's Teachership Roster) */}
                  <div className="p-4 rounded-2xl bg-rose-50/60 border border-rose-200 space-y-2">
                    <h4 className="text-xs font-black uppercase tracking-wider text-rose-900 flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 text-rose-600" />
                      <span>Did Not Submit Yet ({missingList.length} from your roster)</span>
                    </h4>
                    {adminRoster.length === 0 ? (
                      <p className="text-xs text-[#6B584D]">
                        Add student emails to &ldquo;My Teachership Roster&rdquo; to track who hasn&apos;t submitted yet.
                      </p>
                    ) : missingList.length === 0 ? (
                      <p className="text-xs font-bold text-emerald-700">
                        ✓ All students in your roster have submitted!
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {missingList.map(email => (
                          <span
                            key={email}
                            className="px-2.5 py-1 rounded-full bg-white border border-rose-200 text-xs font-bold text-rose-800"
                          >
                            {email}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Submitted Students & Per-Question Right/Wrong Breakdown */}
                  <div className="space-y-4">
                    <h4 className="text-xs font-black uppercase tracking-wider text-[#24140E]">
                      Submitted Responses ({submittedList.length})
                    </h4>

                    {submittedList.length === 0 ? (
                      <p className="text-xs text-[#6B584D] italic">No student submissions recorded yet.</p>
                    ) : (
                      submittedList.map((sub) => (
                        <div
                          key={sub.studentEmail || sub.submittedAt}
                          className="p-4 rounded-2xl bg-[#FAF7F2] border border-[#E0D5C7] space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#EFE5D8]">
                            <div>
                              <span className="font-bold text-sm text-[#24140E]">
                                {sub.studentName || sub.studentEmail}
                              </span>
                              {sub.studentEmail && (
                                <span className="ml-2 text-xs text-[#6B584D]">({sub.studentEmail})</span>
                              )}
                              <p className="text-[11px] text-[#7A6B60]">
                                Submitted: {new Date(sub.submittedAt).toLocaleString()}
                              </p>
                            </div>
                            {sub.autoTotal !== undefined && (
                              <span className="px-3 py-1 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300 text-xs font-black">
                                Auto-Score: {sub.autoScore} / {sub.autoTotal}
                              </span>
                            )}
                          </div>

                          <div className="space-y-2">
                            {viewingAssignmentSubmissions.questions.map((q, qIdx) => {
                              const given = sub.answers?.[q.id] || '';
                              const qRes = sub.questionResults?.[q.id];
                              const isAuto = (q.type === 'mcq' || q.type === 'fill') && q.correctAnswer;
                              const isCorrect = qRes
                                ? qRes.isCorrect
                                : isAuto
                                  ? Boolean(given.trim() && given.trim().toLowerCase() === (q.correctAnswer || '').trim().toLowerCase())
                                  : null;

                              return (
                                <div
                                  key={q.id}
                                  className={`p-3 rounded-xl border text-xs space-y-1 ${
                                    isCorrect === true
                                      ? 'bg-emerald-50/70 border-emerald-300'
                                      : isCorrect === false
                                        ? 'bg-rose-50/70 border-rose-300'
                                        : 'bg-white border-[#E0D5C7]'
                                  }`}
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-bold text-[#24140E]">
                                      Q{qIdx + 1}: {q.prompt}
                                    </span>
                                    {isCorrect === true && (
                                      <span className="inline-flex items-center gap-1 text-emerald-700 font-black">
                                        <CheckCircle2 className="w-3.5 h-3.5" /> Correct
                                      </span>
                                    )}
                                    {isCorrect === false && (
                                      <span className="inline-flex items-center gap-1 text-rose-700 font-black">
                                        <XCircle className="w-3.5 h-3.5" /> Wrong
                                      </span>
                                    )}
                                    {isCorrect === null && (
                                      <span className="text-[10px] font-bold text-[#6B584D]">Written</span>
                                    )}
                                  </div>
                                  <p className="text-[#4A3528]">
                                    <strong>Response:</strong> {given || <em className="text-[#8C7A6B]">No answer</em>}
                                  </p>
                                  {isCorrect === false && q.correctAnswer && (
                                    <p className="text-emerald-800 font-semibold">
                                      <strong>Expected:</strong> {q.correctAnswer}
                                    </p>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* =====================================================================
         MODAL: CREATE / EDIT ASSIGNMENT OR SURPRISE TEST
         ===================================================================== */}
      {editingAssignment && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl border border-[#E0D5C7] shadow-2xl max-w-3xl w-full p-6 space-y-4 my-8 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#EFE5D8]">
              <h3 className="font-serif font-black text-lg text-[#24140E]">
                {isNewAssignment ? '📝 Create Assignment / Surprise Test' : '✏️ Edit Assignment'}
              </h3>
              <button
                onClick={() => setEditingAssignment(null)}
                className="p-1 rounded-full text-[#7A6B60] hover:bg-[#FAF7F2] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {assignmentErrors.length > 0 && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 space-y-1">
                <strong className="block font-bold">Please fix the following:</strong>
                <ul className="list-disc pl-4 space-y-0.5">
                  {assignmentErrors.map((err, i) => <li key={i}>{err}</li>)}
                </ul>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-[#6B584D] mb-1">Title *</label>
                <input
                  type="text"
                  value={editingAssignment.title}
                  onChange={(e) => setEditingAssignment({ ...editingAssignment, title: e.target.value })}
                  placeholder="e.g., Week 2 Worksheet: Present Tense (-AR Verbs)"
                  className="w-full px-3.5 py-2 rounded-xl border border-[#E0D5C7] text-sm focus:outline-hidden focus:border-[#E05615]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-[#6B584D] mb-1">Assignment Format *</label>
                <select
                  value={editingAssignment.type}
                  onChange={(e) => {
                    const nextType = e.target.value as AssignmentType;
                    const qType = nextType === 'surprise-test' ? 'mcq' : nextType;
                    setEditingAssignment({
                      ...editingAssignment,
                      type: nextType,
                      questions: editingAssignment.questions.map(q => ({
                        ...q,
                        type: nextType === 'surprise-test' ? q.type : qType,
                        options: qType === 'mcq' && (!q.options || q.options.length < 2) ? ['', '', '', ''] : q.options
                      }))
                    });
                  }}
                  className="w-full px-3.5 py-2 rounded-xl border border-[#E0D5C7] text-sm bg-white focus:outline-hidden focus:border-[#E05615]"
                >
                  <option value="written">Written Assignment</option>
                  <option value="mcq">Multiple Choice (MCQ)</option>
                  <option value="fill">Fill-in-the-Blank</option>
                  <option value="surprise-test">⚡ Surprise Test (Mixed / Timed)</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-[#6B584D] mb-1">Start Date & Time *</label>
                  <input
                    type="datetime-local"
                    value={toLocalDateTimeInput(editingAssignment.startDate)}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val) setEditingAssignment({ ...editingAssignment, startDate: new Date(val).toISOString() });
                    }}
                    className="w-full px-2.5 py-2 rounded-xl border border-[#E0D5C7] text-xs focus:outline-hidden focus:border-[#E05615]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#6B584D] mb-1">Deadline *</label>
                  <input
                    type="datetime-local"
                    value={toLocalDateTimeInput(editingAssignment.deadline)}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val) setEditingAssignment({ ...editingAssignment, deadline: new Date(val).toISOString() });
                    }}
                    className="w-full px-2.5 py-2 rounded-xl border border-[#E0D5C7] text-xs focus:outline-hidden focus:border-[#E05615]"
                  />
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-[#6B584D] mb-1">Instructions / Description</label>
                <textarea
                  rows={2}
                  value={editingAssignment.description}
                  onChange={(e) => setEditingAssignment({ ...editingAssignment, description: e.target.value })}
                  placeholder="Instructions for students (e.g. Answer in complete Spanish sentences...)"
                  className="w-full px-3.5 py-2 rounded-xl border border-[#E0D5C7] text-sm focus:outline-hidden focus:border-[#E05615]"
                />
              </div>
            </div>

            <div className="space-y-3 pt-2 border-t border-[#EFE5D8]">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-black uppercase tracking-wider text-[#24140E]">
                  Questions ({editingAssignment.questions.length})
                </h4>
                <button
                  type="button"
                  onClick={() => {
                    const defaultQType: 'written' | 'mcq' | 'fill' =
                      editingAssignment.type === 'surprise-test' ? 'mcq' : editingAssignment.type;
                    const newQ: AssignmentQuestion = {
                      id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                      prompt: '',
                      type: defaultQType,
                      options: defaultQType === 'mcq' ? ['', '', '', ''] : undefined,
                      correctAnswer: ''
                    };
                    setEditingAssignment({
                      ...editingAssignment,
                      questions: [...editingAssignment.questions, newQ]
                    });
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#FFF4E8] text-[#C2410C] border border-[#FAD6B8] text-xs font-bold hover:bg-[#FFE8D1] flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Question</span>
                </button>
              </div>

              <div className="space-y-3">
                {editingAssignment.questions.map((q, idx) => (
                  <div key={q.id} className="p-3.5 rounded-2xl bg-[#FAF7F2] border border-[#E0D5C7] space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black text-[#24140E]">Question #{idx + 1}</span>
                      <div className="flex items-center gap-2">
                        {editingAssignment.type === 'surprise-test' && (
                          <select
                            value={q.type}
                            onChange={(e) => {
                              const nextQType = e.target.value as 'written' | 'mcq' | 'fill';
                              const updated = editingAssignment.questions.map((item, i) =>
                                i === idx
                                  ? {
                                      ...item,
                                      type: nextQType,
                                      options: nextQType === 'mcq' ? (item.options && item.options.length >= 2 ? item.options : ['', '', '', '']) : undefined
                                    }
                                  : item
                              );
                              setEditingAssignment({ ...editingAssignment, questions: updated });
                            }}
                            className="px-2 py-1 rounded-lg border border-[#E0D5C7] bg-white text-[11px] font-bold"
                          >
                            <option value="mcq">MCQ</option>
                            <option value="fill">Fill-in-the-Blank</option>
                            <option value="written">Written</option>
                          </select>
                        )}
                        {editingAssignment.questions.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingAssignment({
                                ...editingAssignment,
                                questions: editingAssignment.questions.filter((_, i) => i !== idx)
                              });
                            }}
                            className="p-1 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                            title="Remove question"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <input
                      type="text"
                      value={q.prompt}
                      onChange={(e) => {
                        const updated = editingAssignment.questions.map((item, i) =>
                          i === idx ? { ...item, prompt: e.target.value } : item
                        );
                        setEditingAssignment({ ...editingAssignment, questions: updated });
                      }}
                      placeholder={
                        q.type === 'fill'
                          ? 'e.g., Yo ___ (hablar) español todos los días.'
                          : 'Enter question prompt...'
                      }
                      className="w-full px-3 py-2 rounded-xl border border-[#E0D5C7] bg-white text-xs focus:outline-hidden focus:border-[#E05615]"
                    />

                    {q.type === 'mcq' && (
                      <div className="space-y-2">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {(q.options || ['', '', '', '']).map((opt, oIdx) => (
                            <input
                              key={oIdx}
                              type="text"
                              value={opt}
                              onChange={(e) => {
                                const nextOpts = [...(q.options || ['', '', '', ''])];
                                nextOpts[oIdx] = e.target.value;
                                const updated = editingAssignment.questions.map((item, i) =>
                                  i === idx ? { ...item, options: nextOpts } : item
                                );
                                setEditingAssignment({ ...editingAssignment, questions: updated });
                              }}
                              placeholder={`Option ${oIdx + 1}`}
                              className="px-3 py-1.5 rounded-lg border border-[#E0D5C7] bg-white text-xs"
                            />
                          ))}
                        </div>
                        <input
                          type="text"
                          value={q.correctAnswer || ''}
                          onChange={(e) => {
                            const updated = editingAssignment.questions.map((item, i) =>
                              i === idx ? { ...item, correctAnswer: e.target.value } : item
                            );
                            setEditingAssignment({ ...editingAssignment, questions: updated });
                          }}
                          placeholder="Exact correct option text"
                          className="w-full px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50/40 text-xs"
                        />
                      </div>
                    )}

                    {q.type === 'fill' && (
                      <input
                        type="text"
                        value={q.correctAnswer || ''}
                        onChange={(e) => {
                          const updated = editingAssignment.questions.map((item, i) =>
                            i === idx ? { ...item, correctAnswer: e.target.value } : item
                          );
                          setEditingAssignment({ ...editingAssignment, questions: updated });
                        }}
                        placeholder="Expected correct answer (auto-graded)"
                        className="w-full px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50/40 text-xs"
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#EFE5D8]">
              <button
                type="button"
                onClick={() => setEditingAssignment(null)}
                className="px-4 py-2 rounded-xl border border-[#E0D5C7] text-xs font-bold text-[#6B584D] hover:bg-[#FAF7F2] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSyncingAssignments}
                onClick={handleSaveAssignment}
                className="px-5 py-2 rounded-xl bg-[#E05615] hover:bg-[#C2410C] text-white text-xs font-bold shadow-sm cursor-pointer disabled:opacity-60"
              >
                {isSyncingAssignments ? 'Publishing...' : 'Save & Publish Live'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
         MODAL: EDITAR / AÑADIR PREGUNTA
         ===================================================================== */}
      {editingQuestion && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div
            ref={questionModalContainerRef}
            className="bg-white rounded-3xl border border-[#E0D5C7] shadow-2xl max-w-2xl w-full p-6 space-y-4 my-8 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#EFE5D8]">
              <h3 className="font-serif font-black text-lg text-[#24140E]">
                {isNewQuestion ? '➕ Add New Question' : '✏️ Edit Question'}
              </h3>
              <button 
                onClick={() => setEditingQuestion(null)}
                className="p-1 rounded-full text-[#7A6B60] hover:bg-[#FAF7F2] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {questionFormErrors.length > 0 && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 space-y-1">
                <strong className="block font-bold">Validation errors:</strong>
                <ul className="list-disc pl-4 space-y-0.5">
                  {questionFormErrors.map((err, i) => <li key={i}>{err}</li>)}
                </ul>
              </div>
            )}

            <form onSubmit={handleSaveQuestionSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#4A3B32] mb-1">Unique ID</label>
                  <input
                    type="text"
                    required
                    readOnly={!isNewQuestion}
                    value={editingQuestion.id}
                    onChange={(e) => {
                      if (!isNewQuestion) return;
                      const val = e.target.value;
                      setEditingQuestion(prev => (prev ? { ...prev, id: val } : prev));
                    }}
                    className={`w-full px-3 py-2 rounded-xl border border-[#D5C7B5] bg-[#FAF7F2] text-xs font-mono ${!isNewQuestion ? 'opacity-70 cursor-not-allowed' : ''}`}
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#4A3B32] mb-1">Question Type</label>
                  <select
                    value={editingQuestion.type}
                    onChange={(e) => {
                      const nextType = e.target.value as QuestionType;
                      updateEditingQuestionCore((prev) => {
                        const nextOptions =
                          nextType === 'multiple-choice' && (!prev.options || prev.options.length < 2)
                            ? ['', '', '', '']
                            : prev.options;
                        const hasValidMcqAnswer =
                          nextType !== 'multiple-choice' ||
                          (Array.isArray(prev.correctAnswer)
                            ? prev.correctAnswer.some(a => Boolean(a.trim()) && (nextOptions || []).includes(a))
                            : Boolean(prev.correctAnswer?.trim()) && (nextOptions || []).includes(prev.correctAnswer));
                        return {
                          ...prev,
                          type: nextType,
                          dialogue: nextType === 'dialogue' ? prev.dialogue : undefined,
                          sentencePieces: nextType === 'word-order' ? prev.sentencePieces : undefined,
                          options: nextOptions,
                          correctAnswer: hasValidMcqAnswer ? prev.correctAnswer : ''
                        };
                      });
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-[#D5C7B5] bg-[#FAF7F2] text-xs font-bold"
                  >
                    <option value="multiple-choice">Multiple Choice (multiple-choice)</option>
                    <option value="fill-blank">Fill in the Blank (fill-blank)</option>
                    <option value="word-order">Word Order (word-order)</option>
                    <option value="dialogue">Dialogue (dialogue)</option>
                    <option value="listening">Listening Comprehension (listening)</option>
                    <option value="speaking">Speaking &amp; Pronunciation (speaking)</option>
                    <option value="true-false">True / False (true-false)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#4A3B32] mb-1">
                  Spanish Prompt *
                </label>
                <textarea
                  rows={2}
                  required
                  value={editingQuestion.prompt}
                  onChange={(e) => {
                    const val = e.target.value;
                    updateEditingQuestionCore(prev => ({ ...prev, prompt: val }));
                  }}
                  placeholder="¿Cómo se saluda por la mañana en España?"
                  className="w-full px-3 py-2 rounded-xl border border-[#D5C7B5] bg-white text-xs font-medium focus:ring-1 focus:ring-[#E05615]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#4A3B32] mb-1">
                  English Translation or Hint (English Prompt)
                </label>
                <input
                  type="text"
                  value={editingQuestion.englishPrompt || ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEditingQuestion(prev => (prev ? { ...prev, englishPrompt: val } : prev));
                  }}
                  placeholder="How do you greet in the morning in Spain?"
                  className="w-full px-3 py-2 rounded-xl border border-[#D5C7B5] bg-white text-xs"
                />
              </div>

              {/* Multiple Choice Options Editor */}
              {editingQuestion.type === 'multiple-choice' && (
                <div className="space-y-2 bg-[#FAF7F2] p-3.5 rounded-2xl border border-[#E0D5C7]">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-[#4A3B32]">
                      Answer Options &amp; Correct Selection
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const cur = editingQuestion.options || [];
                        if (cur.length < 6) {
                          updateEditingQuestionCore(prev => ({ ...prev, options: [...(prev.options || []), ''] }));
                        }
                      }}
                      className="text-[11px] text-[#E05615] font-bold hover:underline"
                    >
                      + Add Option
                    </button>
                  </div>

                  {(editingQuestion.options || []).map((opt, idx) => {
                    const isCorrect = Array.isArray(editingQuestion.correctAnswer)
                      ? editingQuestion.correctAnswer.includes(opt)
                      : editingQuestion.correctAnswer === opt;

                    return (
                      <div key={idx} className="flex items-center space-x-2">
                        <input
                          type="radio"
                          name="correct_answer_radio"
                          checked={Boolean(opt.trim() && isCorrect)}
                          onChange={() => updateEditingQuestionCore(prev => ({ ...prev, correctAnswer: opt }))}
                          className="w-4 h-4 text-[#E05615] cursor-pointer"
                          title="Marcar como respuesta correcta"
                        />
                        <input
                          type="text"
                          required
                          value={opt}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateEditingQuestionCore(prev => {
                              const updated = [...(prev.options || [])];
                              const oldVal = updated[idx];
                              updated[idx] = val;
                              return {
                                ...prev,
                                options: updated,
                                correctAnswer: prev.correctAnswer === oldVal ? val : prev.correctAnswer
                              };
                            });
                          }}
                          placeholder={`Opción ${idx + 1}`}
                          className="flex-1 px-3 py-1.5 rounded-xl border border-[#D5C7B5] bg-white text-xs"
                        />
                        {(editingQuestion.options || []).length > 2 && (
                          <button
                            type="button"
                            onClick={() => {
                              updateEditingQuestionCore(prev => {
                                const opts = prev.options || [];
                                const removed = opts[idx];
                                const nextOpts = opts.filter((_, i) => i !== idx);
                                const nextCorrect = Array.isArray(prev.correctAnswer)
                                  ? prev.correctAnswer.filter(a => a !== removed)
                                  : prev.correctAnswer === removed
                                    ? ''
                                    : prev.correctAnswer;
                                return {
                                  ...prev,
                                  options: nextOpts,
                                  correctAnswer: Array.isArray(nextCorrect) && nextCorrect.length === 0 ? '' : nextCorrect
                                };
                              });
                            }}
                            className="p-1 text-rose-500 hover:bg-rose-50 rounded-lg cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Direct Correct Answer for non-multiple-choice */}
              {editingQuestion.type !== 'multiple-choice' && (
                <div>
                  <label className="block text-xs font-bold text-[#4A3B32] mb-1">
                    Correct Answer *
                  </label>
                  <input
                    type="text"
                    required
                    value={Array.isArray(editingQuestion.correctAnswer) ? editingQuestion.correctAnswer.join(', ') : editingQuestion.correctAnswer}
                    onChange={(e) => {
                      const val = e.target.value;
                      updateEditingQuestionCore(prev => ({ ...prev, correctAnswer: val }));
                    }}
                    placeholder="Exact expected answer"
                    className="w-full px-3 py-2 rounded-xl border border-[#D5C7B5] bg-white text-xs font-bold text-emerald-950"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-[#4A3B32] mb-1">
                  Pedagogical Explanation (Spanish) *
                </label>
                <textarea
                  rows={2}
                  required
                  value={editingQuestion.explanation}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEditingQuestion(prev => (prev ? { ...prev, explanation: val } : prev));
                  }}
                  placeholder="¡Buenos días! es el saludo habitual por la mañana..."
                  className="w-full px-3 py-2 rounded-xl border border-[#D5C7B5] bg-white text-xs focus:ring-1 focus:ring-[#E05615]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#4A3B32] mb-1">
                  Grammar Rule or English Note (English Explanation)
                </label>
                <input
                  type="text"
                  value={editingQuestion.englishExplanation || ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEditingQuestion(prev => (prev ? { ...prev, englishExplanation: val } : prev));
                  }}
                  placeholder="Buenos días is plural and uses 'buenos' matching 'días'..."
                  className="w-full px-3 py-2 rounded-xl border border-[#D5C7B5] bg-white text-xs"
                />
              </div>

              {/* Optional Teacher-Assigned Vocabulary Keywords */}
              <div className="space-y-2 bg-[#FAF7F2] p-3.5 rounded-2xl border border-[#E0D5C7]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <label className="block text-xs font-bold text-[#4A3B32]">
                      Vocabulary Keywords (Palabras clave)
                    </label>
                    <span className="text-[11px] text-[#7A6B60]">
                      Optional. Leave empty to show &ldquo;No keyword provided by teacher&rdquo; (no coins deducted) to students.
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {(editingQuestion.vocabularyHints || []).length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          keywordsTouchedByTeacherRef.current = true;
                          setKeywordsTouchedByTeacher(true);
                          setEditingQuestion(prev =>
                            prev
                              ? {
                                  ...prev,
                                  vocabHintsSource: 'teacher',
                                  vocabularyHints: []
                                }
                              : prev
                          );
                        }}
                        className="text-[11px] text-rose-600 font-bold hover:underline cursor-pointer"
                      >
                        Clear All
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        keywordsTouchedByTeacherRef.current = true;
                        setKeywordsTouchedByTeacher(true);
                        setEditingQuestion(prev => {
                          if (!prev) return prev;
                          const cur = prev.vocabularyHints || [];
                          if (cur.length >= 6) return prev;
                          return {
                            ...prev,
                            vocabHintsSource: 'teacher',
                            vocabularyHints: [...cur, { word: '', translation: '' }]
                          };
                        });
                      }}
                      className="text-[11px] text-[#E05615] font-bold hover:underline cursor-pointer"
                    >
                      + Add Keyword
                    </button>
                  </div>
                </div>

                {(!editingQuestion.vocabularyHints || editingQuestion.vocabularyHints.length === 0) ? (
                  <p className="text-[11px] italic text-[#7A6B60] bg-white px-3 py-2 rounded-xl border border-dashed border-[#D5C7B5]">
                    No keyword provided by teacher.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {editingQuestion.vocabularyHints.map((hint, hIdx) => (
                      <div key={hIdx} className="grid grid-cols-1 sm:grid-cols-11 gap-2 items-center">
                        <input
                          type="text"
                          value={hint.word}
                          onChange={(e) => {
                            const val = e.target.value;
                            keywordsTouchedByTeacherRef.current = true;
                            setKeywordsTouchedByTeacher(true);
                            setEditingQuestion(prev => {
                              if (!prev) return prev;
                              const nextHints = [...(prev.vocabularyHints || [])];
                              nextHints[hIdx] = { ...nextHints[hIdx], word: val };
                              return {
                                ...prev,
                                vocabHintsSource: 'teacher',
                                vocabularyHints: nextHints
                              };
                            });
                          }}
                          placeholder="Keyword / Spanish word (e.g. bien)"
                          className="sm:col-span-5 px-3 py-1.5 rounded-xl border border-[#D5C7B5] bg-white text-xs"
                        />
                        <input
                          type="text"
                          value={hint.translation}
                          onChange={(e) => {
                            const val = e.target.value;
                            keywordsTouchedByTeacherRef.current = true;
                            setKeywordsTouchedByTeacher(true);
                            setEditingQuestion(prev => {
                              if (!prev) return prev;
                              const nextHints = [...(prev.vocabularyHints || [])];
                              nextHints[hIdx] = { ...nextHints[hIdx], translation: val };
                              return {
                                ...prev,
                                vocabHintsSource: 'teacher',
                                vocabularyHints: nextHints
                              };
                            });
                          }}
                          placeholder="Meaning / hint (optional, e.g. well)"
                          className="sm:col-span-5 px-3 py-1.5 rounded-xl border border-[#D5C7B5] bg-white text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            keywordsTouchedByTeacherRef.current = true;
                            setKeywordsTouchedByTeacher(true);
                            setEditingQuestion(prev =>
                              prev
                                ? {
                                    ...prev,
                                    vocabHintsSource: 'teacher',
                                    vocabularyHints: (prev.vocabularyHints || []).filter((_, i) => i !== hIdx)
                                  }
                                : prev
                            );
                          }}
                          className="sm:col-span-1 p-1 text-rose-500 hover:bg-rose-50 rounded-lg cursor-pointer justify-self-end"
                          title="Remove keyword"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {questionFormErrors.length > 0 && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800">
                  <strong>Fix errors before saving:</strong> {questionFormErrors.join(' ')}
                </div>
              )}

              <div className="flex items-center justify-end space-x-2 pt-3 border-t border-[#EFE5D8]">
                <button
                  type="button"
                  onClick={() => setEditingQuestion(null)}
                  className="px-4 py-2 rounded-xl border border-[#D5C7B5] bg-white text-xs font-bold text-[#6B584D] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPublishingLive}
                  className="px-5 py-2 rounded-xl bg-[#E05615] hover:bg-[#C2410C] text-white text-xs font-bold shadow-xs transition cursor-pointer disabled:opacity-50"
                >
                  {isPublishingLive ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =====================================================================
         MODAL: EDITAR / AÑADIR NIVEL
         ===================================================================== */}
      {editingLevel && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-[#E0D5C7] shadow-2xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[#EFE5D8]">
              <h3 className="font-serif font-black text-lg text-[#24140E]">
                {isNewLevel ? '➕ Create New Level' : '✏️ Edit Level'}
              </h3>
              <button 
                onClick={() => setEditingLevel(null)}
                className="p-1 rounded-full text-[#7A6B60] hover:bg-[#FAF7F2] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {levelFormErrors.length > 0 && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 space-y-1">
                <strong className="block font-bold">Validation errors:</strong>
                <ul className="list-disc pl-4 space-y-0.5">
                  {levelFormErrors.map((err, i) => <li key={i}>{err}</li>)}
                </ul>
              </div>
            )}

            <form onSubmit={handleSaveLevelSubmit} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#4A3B32] mb-1">Level ID</label>
                  <input
                    type="text"
                    required
                    readOnly={!isNewLevel}
                    value={editingLevel.id}
                    onChange={(e) => {
                      if (!isNewLevel) return;
                      setEditingLevel({ ...editingLevel, id: e.target.value });
                    }}
                    className={`w-full px-3 py-2 rounded-xl border border-[#D5C7B5] bg-[#FAF7F2] text-xs font-mono ${!isNewLevel ? 'opacity-70 cursor-not-allowed' : ''}`}
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#4A3B32] mb-1">Level Number (1..N)</label>
                  <input
                    type="number"
                    required
                    min={1}
                    value={editingLevel.levelNumber}
                    onChange={(e) => setEditingLevel({ ...editingLevel, levelNumber: parseInt(e.target.value, 10) || 1 })}
                    className="w-full px-3 py-2 rounded-xl border border-[#D5C7B5] bg-white text-xs font-bold"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#4A3B32] mb-1">Level Title *</label>
                <input
                  type="text"
                  required
                  value={editingLevel.title}
                  onChange={(e) => setEditingLevel({ ...editingLevel, title: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#D5C7B5] bg-white text-xs font-bold"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#4A3B32] mb-1">Descriptive Subtitle</label>
                <input
                  type="text"
                  value={editingLevel.subtitle}
                  onChange={(e) => setEditingLevel({ ...editingLevel, subtitle: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#D5C7B5] bg-white text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#4A3B32] mb-1">Difficulty (Tier)</label>
                  <select
                    value={editingLevel.tier}
                    onChange={(e) => setEditingLevel({ ...editingLevel, tier: e.target.value as DifficultyTier })}
                    className="w-full px-3 py-2 rounded-xl border border-[#D5C7B5] bg-white text-xs font-bold"
                  >
                    <option value="easy">Beginner (easy)</option>
                    <option value="medium">Explorer (medium)</option>
                    <option value="tough">Adventurer (tough)</option>
                    <option value="hard">Master (hard)</option>
                    <option value="hot">Legend (hot)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#4A3B32] mb-1">XP Reward</label>
                  <input
                    type="number"
                    min={10}
                    max={1000}
                    value={editingLevel.xpReward}
                    onChange={(e) => setEditingLevel({ ...editingLevel, xpReward: parseInt(e.target.value, 10) || 50 })}
                    className="w-full px-3 py-2 rounded-xl border border-[#D5C7B5] bg-white text-xs font-bold"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#4A3B32] mb-1">A1 Syllabus Topic *</label>
                <input
                  type="text"
                  required
                  value={editingLevel.syllabusTopic}
                  onChange={(e) => setEditingLevel({ ...editingLevel, syllabusTopic: e.target.value })}
                  placeholder="e.g. Greetings & Introductions"
                  className="w-full px-3 py-2 rounded-xl border border-[#D5C7B5] bg-white text-xs font-bold text-[#E05615]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#4A3B32] mb-1">Challenge Description</label>
                <textarea
                  rows={2}
                  value={editingLevel.description}
                  onChange={(e) => setEditingLevel({ ...editingLevel, description: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#D5C7B5] bg-white text-xs"
                />
              </div>

              <div className="flex items-center justify-end space-x-2 pt-3 border-t border-[#EFE5D8]">
                <button
                  type="button"
                  onClick={() => setEditingLevel(null)}
                  className="px-4 py-2 rounded-xl border border-[#D5C7B5] bg-white text-xs font-bold text-[#6B584D] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPublishingLive}
                  className="px-5 py-2 rounded-xl bg-[#E05615] hover:bg-[#C2410C] text-white text-xs font-bold shadow-xs transition cursor-pointer disabled:opacity-50"
                >
                  {isPublishingLive ? 'Saving...' : 'Save Level'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =====================================================================
         MODAL: CONFIRMACIÓN DE RESTABLECER FÁBRICA
         ===================================================================== */}
      {confirmResetOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-rose-200 shadow-2xl max-w-md w-full p-6 space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center mx-auto">
              <RotateCcw className="w-6 h-6" />
            </div>

            <div className="text-center space-y-1">
              <h3 className="font-serif font-black text-lg text-[#24140E]">
                Reset to Factory Defaults?
              </h3>
              <p className="text-xs text-[#7A6B60] leading-relaxed">
                This action will remove all custom edits and immediately restore the original ¡Aventura Española! questions and levels.
              </p>
            </div>

            <div className="flex items-center space-x-2 pt-2">
              <button
                onClick={() => setConfirmResetOpen(false)}
                className="flex-1 py-2.5 rounded-xl border border-[#D5C7B5] bg-white text-xs font-bold text-[#6B584D] cursor-pointer"
              >
                Cancel
              </button>
              <button
                disabled={isPublishingLive}
                onClick={handleResetToDefaults}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-xs transition cursor-pointer disabled:opacity-50"
              >
                {isPublishingLive ? 'Resetting...' : 'Yes, Reset All'}
              </button>
            </div>
          </div>
        </div>
      )}
      <SpanishPronunciationModal
        isOpen={Boolean(pronunciationTargetQuestion)}
        onClose={() => setPronunciationTargetQuestion(null)}
        promptText={pronunciationTargetQuestion?.prompt || ''}
        choices={pronunciationTargetQuestion?.options || []}
        initialVariant={spanishVariant}
      />
    </div>
  );
};

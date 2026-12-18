import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bell,
  CalendarCheck2,
  CalendarClock,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  Columns2,
  Eye,
  EyeOff,
  FileAudio,
  FolderKanban,
  ImagePlus,
  Inbox,
  Lightbulb,
  Link2,
  Loader2,
  Mic,
  Paperclip,
  Plus,
  RectangleHorizontal,
  RefreshCw,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Square,
  Star,
  Tag,
  Target,
  User,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useAnotai } from '../../context/AnotaiContext';
import { useFinanceBills } from '../../hooks/useFinanceBills';
import { useGeminiKeyStatus } from '../../hooks/useGeminiKeyStatus';
import { SANDBOX_TEST_UID } from '../../utils/rbac';
import type {
  DashboardBlockConfig,
  DashboardBlockMaxItems,
  FinanceQualitativeStatus,
  RecordAttachment,
} from '../../types/anotai';
import {
  DASHBOARD_BLOCK_LABELS,
  EPISTEMIC_LABELS,
  FINANCE_STATUS_LABELS,
  OBJECTIVE_HORIZON_LABELS,
  PROJECT_MODE_LABELS,
  PROJECT_STATUS_LABELS,
  RECORD_TYPE_LABELS,
} from '../../types/anotai';
import {
  computeHabitStats,
  computeModerateAlerts,
  computeProjectOverallProgress,
  computeProjectTaskProgress,
  extractFirstSafeUrl,
  extractUrlHostname,
  formatTaskPeriodBadge,
  getNextPendingProjectTask,
  isHabitScheduledOnYmd,
  matchAutoRules,
  partitionRoutineItems,
  resolveProjectHorizon,
  sortWithFavoritesAndOrder,
  validateCaptureInput,
} from '../../utils/domain';
import {
  FEATURED_CHANGED_EVENT,
  FEATURED_STORAGE_KEY,
  getDefaultFeaturedEntries,
  parseStoredFeaturedEntries,
  resolveAutoFeaturedEntries,
  type FeaturedEntryRef,
} from '../../utils/featured';
import {
  createId,
  formatBytes,
  formatShortDate,
  formatTodayLong,
  getWeekdayShort,
  toYmd,
} from '../../utils/format';
import { FocusNowOverlay } from '../FocusNowOverlay';
import { MentionAutocompleteField } from '../MentionAutocompleteField';
import { RapidTriageModal } from '../RapidTriageModal';
import { TemporalProximityBadge } from '../TemporalProximityBadge';
import { extractMentionedRecordIds } from '../../utils/mentions';
import {
  drawAnotherResurfaceRecord,
  markResurfaceAction,
  resolveDailyResurfaceState,
} from '../../utils/resurfacing';
import { resolveTaskProximityYmd } from '../../utils/temporalProximity';
import {
  buildDaySummaryIndex,
  buildWeekRangeDays,
  formatCalendarRangeTitle,
  formatSelectedDayHeading,
  isWeekendYmd,
  shiftCalendarAnchor,
} from '../../utils/routineCalendar';
import { AreaIcon } from '../AreaIcon';

const MAX_CAPTURE_ATTACHMENT_BYTES = 4_000_000;

function formatRecordingClock(totalSeconds: number): string {
  const mm = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const ss = String(totalSeconds % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function isInteractiveClickTarget(target: EventTarget | null, boundary: HTMLElement | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const interactive = target.closest(
    'button, a, input, select, textarea, label, [role="button"], [role="link"]'
  );
  return Boolean(interactive && interactive !== boundary);
}

function getCardNavProps(onNavigate: () => void, label: string) {
  return {
    role: 'link' as const,
    tabIndex: 0,
    'aria-label': label,
    onClick: (e: React.MouseEvent<HTMLElement>) => {
      if (isInteractiveClickTarget(e.target, e.currentTarget)) return;
      onNavigate();
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onNavigate();
      }
    },
  };
}

const CLICKABLE_SECTION_CLASS =
  'cursor-pointer rounded-xl border border-transparent p-3 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] [@media(hover:hover)]:hover:border-[var(--border)] [@media(hover:hover)]:hover:bg-[var(--surface)]/60';

export function HomeView() {
  const {
    areas,
    projects,
    milestones,
    records,
    habits,
    habitLogs,
    rules,
    dashboardConfig,
    alertPreferences,
    dismissedAlertIds,
    conflicts,
    pendingConflictsCount,
    setActiveConflictId,
    createRecord,
    updateRecord,
    archiveRecord,
    toggleHabitLog,
    toggleDashboardBlock,
    toggleDashboardBlockColSpan,
    setDashboardBlockMaxItems,
    reorderDashboardBlock,
    resetDashboardConfig,
    dismissAlert,
    setActiveModule,
    openProjectWorkspace,
    openAreaDetail,
    setOpenRecordId,
    financeHookConfig,
    updateFinanceHookConfig,
    currentFinanceMonthKey,
    getMonthlyFinanceBridgeSummary,
    notify,
    openAiSettings,
  } = useAnotai();
  const { isAdmin, isTestMode, user, userProfile } = useAuth();
  const geminiKey = useGeminiKeyStatus(user?.uid);
  const aiBannerDismissKey = user?.uid ? `anotai_dismiss_ai_banner_v1_${user.uid}` : 'anotai_dismiss_ai_banner_v1';
  const [aiBannerDismissed, setAiBannerDismissed] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem(aiBannerDismissKey) === 'true';
    } catch {
      return false;
    }
  });
  const showAiBanner = !geminiKey.configured && !aiBannerDismissed;

  const currentFinanceSummary = useMemo(
    () => (isAdmin ? getMonthlyFinanceBridgeSummary(currentFinanceMonthKey) : null),
    [isAdmin, getMonthlyFinanceBridgeSummary, currentFinanceMonthKey]
  );

  const fmtBrlCompact = (val: number) =>
    new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: 'BRL',
      maximumFractionDigits: 0,
    }).format(val);

  const fmtBrlFull = (val: number) =>
    new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: 'BRL',
    }).format(val);

  const financeToneClass = (status: FinanceQualitativeStatus) => {
    if (status === 'folga') return 'text-[var(--status-ok)]';
    if (status === 'atencao') return 'text-[var(--status-alert)]';
    return 'text-[var(--foreground)]';
  };

  const todayYmd = useMemo(() => toYmd(), []);
  const billsUid = user?.uid || (isTestMode ? SANDBOX_TEST_UID : '');
  const { urgentBills, markBillAsPaid } = useFinanceBills({
    uid: billsUid,
    isTestMode,
    knownCoupleId: userProfile?.coupleId || null,
    todayYmd,
  });
  const urgentBillsTotal = useMemo(
    () => urgentBills.reduce((acc, item) => acc + item.bill.amount, 0),
    [urgentBills]
  );
  const [payingBillId, setPayingBillId] = useState<string | null>(null);
  const [quickText, setQuickText] = useState('');
  const [quickUrl, setQuickUrl] = useState('');
  const [showQuickLink, setShowQuickLink] = useState(false);
  const [ignoredDetectedUrl, setIgnoredDetectedUrl] = useState('');
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [quickAttachments, setQuickAttachments] = useState<RecordAttachment[]>([]);
  const [quickError, setQuickError] = useState('');
  const [isRecordingAudio, setIsRecordingAudio] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [editingProjectsCard, setEditingProjectsCard] = useState(false);
  const [weekAnchorYmd, setWeekAnchorYmd] = useState<string>(todayYmd);
  const [selectedCalendarYmd, setSelectedCalendarYmd] = useState<string>(todayYmd);
  const [resurfaceTick, setResurfaceTick] = useState(0);
  const [resurfaceBusy, setResurfaceBusy] = useState(false);
  const [focusModeOpen, setFocusModeOpen] = useState(false);
  const [rapidTriageOpen, setRapidTriageOpen] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<number | null>(null);
  const attachMenuRef = useRef<HTMLDivElement | null>(null);
  const audioFileInputRef = useRef<HTMLInputElement | null>(null);
  const docFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      if (recordingTimerRef.current !== null) {
        window.clearInterval(recordingTimerRef.current);
      }
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  useEffect(() => {
    if (!customizeOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCustomizeOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [customizeOpen]);

  useEffect(() => {
    if (!attachMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAttachMenuOpen(false);
    };
    const onPointerDown = (e: MouseEvent) => {
      if (attachMenuRef.current && !attachMenuRef.current.contains(e.target as Node)) {
        setAttachMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, [attachMenuOpen]);

  const featuredStorageKey = user?.uid
    ? `${FEATURED_STORAGE_KEY}_${user.uid}`
    : FEATURED_STORAGE_KEY;
  const [customFeatured, setCustomFeatured] = useState<FeaturedEntryRef[] | null>(() => {
    try {
      return parseStoredFeaturedEntries(window.localStorage.getItem(featuredStorageKey));
    } catch {
      return null;
    }
  });

  useEffect(() => {
    const syncFeatured = () => {
      try {
        setCustomFeatured(
          parseStoredFeaturedEntries(window.localStorage.getItem(featuredStorageKey))
        );
      } catch {
        setCustomFeatured(null);
      }
    };
    syncFeatured();
    window.addEventListener(FEATURED_CHANGED_EVENT, syncFeatured);
    window.addEventListener('storage', syncFeatured);
    return () => {
      window.removeEventListener(FEATURED_CHANGED_EVENT, syncFeatured);
      window.removeEventListener('storage', syncFeatured);
    };
  }, [featuredStorageKey]);

  const resolvedFeatured = useMemo(
    () =>
      resolveAutoFeaturedEntries({
        customEntries:
          customFeatured !== null ? customFeatured : getDefaultFeaturedEntries(projects),
        projects,
        areas,
        habits,
        records,
      }),
    [customFeatured, projects, areas, habits, records]
  );

  const activeAreas = useMemo(
    () => sortWithFavoritesAndOrder(areas.filter((a) => !a.archived), (a, b) => a.order - b.order),
    [areas]
  );

  const inboxItems = useMemo(
    () =>
      records.filter(
        (r) => r.recordType === 'entrada' && r.status !== 'arquivado' && r.archivedAt === null
      ),
    [records]
  );

  const libraryItems = useMemo(
    () =>
      records.filter(
        (r) => r.recordType !== 'entrada' && r.status !== 'arquivado' && r.archivedAt === null
      ),
    [records]
  );

  const featuredProjects = useMemo(
    () =>
      sortWithFavoritesAndOrder(
        projects.filter((p) => Boolean(p.isFavorite || p.isFeatured) && p.status !== 'arquivado'),
        (a, b) => {
          if (a.slug === 'politica-avare') return -1;
          if (b.slug === 'politica-avare') return 1;
          return a.createdAt.localeCompare(b.createdAt);
        }
      ),
    [projects]
  );

  const activeProjectsList = useMemo(
    () =>
      sortWithFavoritesAndOrder(
        projects.filter((p) => p.status === 'em_desenvolvimento'),
        (a, b) => a.createdAt.localeCompare(b.createdAt)
      ),
    [projects]
  );

  const activeProjectsCount = activeProjectsList.length;

  const activeHabits = useMemo(
    () => habits.filter((h) => !h.archived && !h.paused),
    [habits]
  );

  const scheduledHabitsToday = useMemo(
    () => activeHabits.filter((h) => isHabitScheduledOnYmd(h, todayYmd)),
    [activeHabits, todayYmd]
  );

  const doneHabitsToday = useMemo(
    () =>
      scheduledHabitsToday.filter((h) =>
        habitLogs.some((l) => l.habitId === h.id && l.date === todayYmd)
      ).length,
    [scheduledHabitsToday, habitLogs, todayYmd]
  );

  const routine = useMemo(
    () => partitionRoutineItems(records, todayYmd),
    [records, todayYmd]
  );

  const weekDays = useMemo(() => buildWeekRangeDays(weekAnchorYmd, 7), [weekAnchorYmd]);
  const weekSummaryByYmd = useMemo(
    () => buildDaySummaryIndex(weekDays, records, habits, habitLogs, 'all'),
    [weekDays, records, habits, habitLogs]
  );
  const selectedCalendarSummary = useMemo(() => {
    const existing = weekSummaryByYmd.get(selectedCalendarYmd);
    if (existing) return existing;
    return buildDaySummaryIndex([selectedCalendarYmd], records, habits, habitLogs, 'all').get(
      selectedCalendarYmd
    )!;
  }, [weekSummaryByYmd, selectedCalendarYmd, records, habits, habitLogs]);
  const selectedCalendarHabits = useMemo(
    () =>
      activeHabits.filter(
        (h) =>
          isHabitScheduledOnYmd(h, selectedCalendarYmd) ||
          habitLogs.some((l) => l.habitId === h.id && l.date === selectedCalendarYmd)
      ),
    [activeHabits, selectedCalendarYmd, habitLogs]
  );

  const moderateAlerts = useMemo(
    () =>
      computeModerateAlerts({
        prefs: alertPreferences,
        records,
        projects,
        milestones,
        todayYmd,
        dismissedIds: dismissedAlertIds,
      }),
    [alertPreferences, records, projects, milestones, todayYmd, dismissedAlertIds]
  );

  const liveRule = useMemo(
    () => matchAutoRules(quickText, rules)[0] ?? null,
    [quickText, rules]
  );

  const detectedUrl = useMemo(() => {
    if (quickUrl.trim()) return '';
    const found = extractFirstSafeUrl(quickText);
    if (!found || found === ignoredDetectedUrl) return '';
    return found;
  }, [quickText, quickUrl, ignoredDetectedUrl]);

  const areaById = useMemo(() => new Map(areas.map((a) => [a.id, a])), [areas]);
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const dailyResurface = useMemo(() => {
    void resurfaceTick;
    return resolveDailyResurfaceState({
      records,
      todayYmd,
      uid: user?.uid,
    });
  }, [records, todayYmd, user?.uid, resurfaceTick]);

  const appendLocalFile = (file: File) => {
    setQuickError('');
    if (file.size > MAX_CAPTURE_ATTACHMENT_BYTES) {
      setQuickError(`"${file.name}" excede o limite local de 4 MB por anexo.`);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const keepInline =
        typeof reader.result === 'string' &&
        (file.type.startsWith('image/') || file.type.startsWith('audio/'));
      setQuickAttachments((prev) => [
        ...prev,
        {
          id: createId('att'),
          name: file.name,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          dataUrl: keepInline ? (reader.result as string) : undefined,
          createdAt: new Date().toISOString(),
        },
      ]);
    };
    reader.readAsDataURL(file);
  };

  const handleQuickFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;
    Array.from(files).forEach(appendLocalFile);
    e.target.value = '';
  };

  const handleQuickPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.kind === 'file' && (item.type.startsWith('image/') || item.type.startsWith('audio/'))) {
        const file = item.getAsFile();
        if (file) {
          appendLocalFile(file);
        }
      }
    }
  };

  const handleToggleAudioRecording = async () => {
    setQuickError('');
    if (isRecordingAudio) {
      mediaRecorderRef.current?.stop();
      setIsRecordingAudio(false);
      if (recordingTimerRef.current !== null) {
        window.clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
      }
      return;
    }

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setQuickError('Gravação direta de áudio não disponível neste navegador. Use o botão Áudio para anexar um arquivo.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const preferredMime = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const mimeType = recorder.mimeType || preferredMime || 'audio/webm';
        const ext = mimeType.includes('mp4') ? 'm4a' : 'webm';
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        if (blob.size === 0) return;
        if (blob.size > MAX_CAPTURE_ATTACHMENT_BYTES) {
          setQuickError('A gravação excedeu o limite local de 4 MB.');
          return;
        }
        const now = new Date();
        const hh = String(now.getHours()).padStart(2, '0');
        const mm = String(now.getMinutes()).padStart(2, '0');
        const filename = `audio-${hh}h${mm}.${ext}`;
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result !== 'string') return;
          setQuickAttachments((prev) => [
            ...prev,
            {
              id: createId('att'),
              name: filename,
              mimeType,
              sizeBytes: blob.size,
              dataUrl: reader.result as string,
              createdAt: now.toISOString(),
            },
          ]);
        };
        reader.readAsDataURL(blob);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecordingSeconds(0);
      setIsRecordingAudio(true);
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setQuickError('Não foi possível acessar o microfone. Verifique a permissão ou anexe um arquivo de áudio.');
    }
  };

  const handleQuickSubmit = async (e?: React.FormEvent, applyRule = false) => {
    if (e) e.preventDefault();
    const resolvedUrl = quickUrl.trim() || detectedUrl;
    const check = validateCaptureInput({
      title: '',
      content: quickText,
      sourceUrl: resolvedUrl,
      attachmentCount: quickAttachments.length,
    });
    if (!check.valid) {
      setQuickError(
        check.errors.sourceUrl ??
          check.errors.title ??
          'Escreva algo, anexe um arquivo ou cole um link antes de capturar.'
      );
      return;
    }
    setQuickError('');
    const fallbackTitle =
      !quickText.trim() && !resolvedUrl && quickAttachments.length > 0
        ? quickAttachments[0].name
        : undefined;
    await createRecord({
      recordType: applyRule && liveRule?.recordType ? liveRule.recordType : 'entrada',
      title: fallbackTitle,
      content: quickText,
      sourceUrl: resolvedUrl,
      attachments: quickAttachments,
      areaIds: applyRule && liveRule?.areaId ? [liveRule.areaId] : [],
      projectId: applyRule && liveRule?.projectId ? liveRule.projectId : null,
      frontName: applyRule && liveRule?.frontName ? liveRule.frontName : null,
      epistemicType:
        applyRule && liveRule?.epistemicType ? liveRule.epistemicType : 'nao_definido',
      linkedRecordIds: extractMentionedRecordIds(quickText, records),
      tags:
        applyRule && liveRule
          ? liveRule.tags.map((label) => ({ label, dimension: 'assunto' }))
          : [],
    });
    setQuickText('');
    setQuickUrl('');
    setIgnoredDetectedUrl('');
    setShowQuickLink(false);
    setAttachMenuOpen(false);
    setQuickAttachments([]);
    notify(
      applyRule && liveRule
        ? `Capturado com regra "${liveRule.ruleName}".`
        : 'Capturado na Entrada.',
      'ok'
    );
  };

  const renderBlock = (block: DashboardBlockConfig): React.ReactNode => {
    const { id, colSpan } = block;
    const spanClass = colSpan === 2 ? 'lg:col-span-2' : 'lg:col-span-1';

    switch (id) {
      case 'captura':
        return (
          <form
            key={id}
            onSubmit={(e) => void handleQuickSubmit(e, false)}
            className={`${spanClass} flex h-full flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 transition-colors focus-within:border-[var(--border-strong)] sm:p-5`}
          >
            <label
              htmlFor="home-quick-capture"
              className="sr-only"
            >
              Captura direta para a Entrada
            </label>
            <MentionAutocompleteField
              id="home-quick-capture"
              multiline
              rows={2}
              value={quickText}
              onChangeValue={(nextVal) => {
                setQuickText(nextVal);
                if (quickError) setQuickError('');
                if (ignoredDetectedUrl && !nextVal.includes(ignoredDetectedUrl)) {
                  setIgnoredDetectedUrl('');
                }
              }}
              records={records}
              projects={projects}
              onPaste={handleQuickPaste}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleQuickSubmit(undefined, false);
                }
              }}
              placeholder="Escreva uma pauta, ideia, lembrete, use @ ou [[ para vincular..."
              className="min-h-[68px] w-full resize-y bg-transparent text-[15px] leading-relaxed text-[var(--foreground)] placeholder:text-[var(--muted-soft)] focus:outline-none"
            />

            {detectedUrl && !showQuickLink && (
              <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-[var(--muted)]">
                <span className="flex min-w-0 items-center gap-1.5">
                  <Link2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} aria-hidden="true" />
                  <span className="truncate">
                    Link detectado:{' '}
                    <span className="font-medium text-[var(--foreground)]">
                      {extractUrlHostname(detectedUrl)}
                    </span>
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setIgnoredDetectedUrl(detectedUrl)}
                  aria-label="Não salvar link detectado como fonte"
                  title="Ignorar link como fonte"
                  className="shrink-0 text-[var(--muted-soft)] hover:text-[var(--foreground)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {showQuickLink && (
              <div className="mt-2 flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-1.5">
                <Link2 className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" aria-hidden="true" />
                <input
                  type="url"
                  value={quickUrl}
                  onChange={(e) => {
                    setQuickUrl(e.target.value);
                    if (quickError) setQuickError('');
                  }}
                  placeholder="https://..."
                  aria-label="Link de referência manual"
                  className="w-full bg-transparent text-xs text-[var(--foreground)] placeholder:text-[var(--muted-soft)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    setQuickUrl('');
                    setShowQuickLink(false);
                  }}
                  aria-label="Remover campo de link"
                  className="text-[var(--muted-soft)] hover:text-[var(--foreground)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {quickAttachments.length > 0 && (
              <ul className="mt-3 flex flex-wrap gap-2.5">
                {quickAttachments.map((att) => {
                  const isImage =
                    att.mimeType.startsWith('image/') && att.dataUrl?.startsWith('data:image/');
                  const isAudio =
                    att.mimeType.startsWith('audio/') && att.dataUrl?.startsWith('data:audio/');
                  return (
                    <li
                      key={att.id}
                      className="group relative flex flex-col gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] p-2 text-xs"
                    >
                      <div className="flex items-center gap-2 pr-5">
                        {isImage ? (
                          <ImagePlus className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                        ) : isAudio ? (
                          <FileAudio className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                        ) : (
                          <Paperclip className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
                        )}
                        <span className="max-w-[180px] truncate font-medium text-[var(--foreground)]">
                          {att.name}
                        </span>
                        <span className="font-mono-tabular text-[11px] text-[var(--muted-soft)]">
                          {formatBytes(att.sizeBytes)}
                        </span>
                      </div>
                      {isImage && att.dataUrl && (
                        <img
                          src={att.dataUrl}
                          alt={att.name}
                          className="h-20 w-28 rounded object-cover"
                        />
                      )}
                      {isAudio && att.dataUrl && (
                        <audio controls preload="metadata" src={att.dataUrl} className="h-8 w-56" />
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setQuickAttachments((prev) => prev.filter((item) => item.id !== att.id))
                        }
                        aria-label={`Remover anexo "${att.name}"`}
                        className="absolute right-1.5 top-1.5 rounded p-0.5 text-[var(--muted-soft)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[var(--border)] pt-2.5">
              <div className="flex items-center gap-1 text-[var(--muted)]">
                {/* Hidden secondary inputs triggered from the "+" popover */}
                <input
                  ref={audioFileInputRef}
                  type="file"
                  accept="audio/*"
                  onChange={handleQuickFileChange}
                  className="sr-only"
                  aria-label="Enviar arquivo de áudio"
                />
                <input
                  ref={docFileInputRef}
                  type="file"
                  accept=".pdf,.txt,.md,.csv,.doc,.docx,.xls,.xlsx"
                  onChange={handleQuickFileChange}
                  className="sr-only"
                  aria-label="Anexar arquivo"
                />

                <label
                  title="Anexar imagem"
                  className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] sm:h-9 sm:w-9"
                >
                  <ImagePlus className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleQuickFileChange}
                    className="sr-only"
                    aria-label="Anexar imagem na captura rápida"
                  />
                </label>

                <button
                  type="button"
                  onClick={() => void handleToggleAudioRecording()}
                  aria-pressed={isRecordingAudio}
                  aria-label={isRecordingAudio ? 'Parar gravação de áudio' : 'Gravar áudio'}
                  title={isRecordingAudio ? 'Parar gravação' : 'Gravar áudio'}
                  className={`flex h-10 items-center justify-center rounded-lg transition-colors sm:h-9 ${
                    isRecordingAudio
                      ? 'gap-1.5 bg-[var(--status-alert-soft)] px-2.5 text-xs font-medium text-[var(--status-alert)]'
                      : 'w-10 hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] sm:w-9'
                  }`}
                >
                  {isRecordingAudio ? (
                    <>
                      <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                      <span className="font-mono-tabular">
                        {formatRecordingClock(recordingSeconds)}
                      </span>
                    </>
                  ) : (
                    <Mic className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
                  )}
                </button>

                {/* Desktop: all quick-capture icons inline on a single row */}
                <button
                  type="button"
                  onClick={() => audioFileInputRef.current?.click()}
                  aria-label="Enviar arquivo de áudio"
                  title="Enviar áudio"
                  className="hidden h-9 w-9 items-center justify-center rounded-lg transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] sm:inline-flex"
                >
                  <FileAudio className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => docFileInputRef.current?.click()}
                  aria-label="Anexar arquivo"
                  title="Anexar arquivo"
                  className="hidden h-9 w-9 items-center justify-center rounded-lg transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] sm:inline-flex"
                >
                  <Paperclip className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowQuickLink((v) => !v)}
                  aria-pressed={showQuickLink}
                  aria-label={showQuickLink ? 'Ocultar campo de link manual' : 'Link de fonte manual'}
                  title="Link de fonte manual"
                  className={`hidden h-9 w-9 items-center justify-center rounded-lg transition-colors sm:inline-flex ${
                    showQuickLink
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]'
                  }`}
                >
                  <Link2 className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
                </button>

                {/* Mobile only: compact "+" overflow menu to save horizontal space */}
                <div ref={attachMenuRef} className="relative sm:hidden">
                  <button
                    type="button"
                    onClick={() => setAttachMenuOpen((v) => !v)}
                    aria-expanded={attachMenuOpen}
                    aria-haspopup="menu"
                    aria-label="Mais opções de anexo"
                    title="Mais opções (áudio, arquivo, link manual)"
                    className={`flex h-10 w-10 items-center justify-center rounded-lg transition-colors ${
                      attachMenuOpen
                        ? 'bg-[var(--surface-subtle)] text-[var(--foreground)]'
                        : 'hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    <Plus className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden="true" />
                  </button>

                  {attachMenuOpen && (
                    <div
                      role="menu"
                      aria-label="Outras opções de captura"
                      className="absolute left-0 top-full z-30 mt-1.5 w-52 rounded-lg border border-[var(--border)] bg-[var(--surface)] py-1 text-xs text-[var(--foreground)] shadow-sm"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAttachMenuOpen(false);
                          audioFileInputRef.current?.click();
                        }}
                        className="flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-[var(--surface-subtle)]"
                      >
                        <FileAudio className="h-4 w-4 text-[var(--muted)]" strokeWidth={1.75} />
                        <span>Enviar áudio</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAttachMenuOpen(false);
                          docFileInputRef.current?.click();
                        }}
                        className="flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-[var(--surface-subtle)]"
                      >
                        <Paperclip className="h-4 w-4 text-[var(--muted)]" strokeWidth={1.75} />
                        <span>Anexar arquivo</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAttachMenuOpen(false);
                          setShowQuickLink(true);
                        }}
                        className="flex w-full items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-[var(--surface-subtle)]"
                      >
                        <Link2 className="h-4 w-4 text-[var(--muted)]" strokeWidth={1.75} />
                        <span>Link de fonte manual</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-3">
                <span className="hidden text-[11px] text-[var(--muted-soft)] sm:inline">
                  Ctrl+Enter
                </span>
                <button
                  type="submit"
                  aria-label="Enviar para Entrada"
                  title="Enviar para Entrada (Ctrl+Enter)"
                  className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-3.5 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] sm:h-9"
                >
                  <Send className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                  <span className="hidden sm:inline">Capturar</span>
                </button>
              </div>
            </div>

            {quickError && (
              <p className="mt-2.5 text-xs text-[var(--status-alert)]" role="alert">
                {quickError}
              </p>
            )}
            {liveRule && (
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2.5 text-xs text-[var(--muted)]">
                <span className="flex items-center gap-1.5">
                  <Tag className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                  Regra local:{' '}
                  <strong className="font-medium text-[var(--foreground)]">
                    {liveRule.ruleName}
                  </strong>
                  {liveRule.frontName ? ` · ${liveRule.frontName}` : ''}
                </span>
                <button
                  type="button"
                  onClick={(e) => void handleQuickSubmit(e, true)}
                  className="font-medium text-[var(--accent)] underline-offset-4 hover:underline"
                >
                  Salvar já classificado
                </button>
              </div>
            )}
          </form>
        );

      case 'resumo':
        return (
          <section
            key={id}
            aria-label="Resumo numérico"
            className={`${spanClass} flex h-full flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5`}
          >
            <div className="flex items-baseline justify-between gap-2 border-b border-[var(--border)] pb-2.5">
              <h2 className="font-display text-base font-semibold text-[var(--foreground)]">
                Resumo numérico
              </h2>
              <span className="text-xs text-[var(--muted)]">Visão rápida</span>
            </div>

            <div
              className={`mt-4 grid flex-1 grid-cols-2 content-center gap-4 ${
                colSpan === 2 ? 'lg:grid-cols-4' : ''
              }`}
            >
              <button
                type="button"
                onClick={() => setActiveModule('entrada')}
                className="group rounded-lg p-2 text-left transition-colors hover:bg-[var(--surface-subtle)]/70"
              >
                <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
                  <Inbox className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className="truncate">Aguardando triagem</span>
                </div>
                <p className="font-mono-tabular mt-1.5 text-2xl font-medium text-[var(--foreground)] group-hover:text-[var(--accent)]">
                  {inboxItems.length}
                </p>
              </button>

              <button
                type="button"
                onClick={() => setActiveModule('projetos')}
                className="group rounded-lg p-2 text-left transition-colors hover:bg-[var(--surface-subtle)]/70"
              >
                <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
                  <FolderKanban className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className="truncate">Projetos ativos</span>
                </div>
                <p className="font-mono-tabular mt-1.5 text-2xl font-medium text-[var(--foreground)] group-hover:text-[var(--accent)]">
                  {activeProjectsCount}
                </p>
              </button>

              <button
                type="button"
                onClick={() => setActiveModule('projetos')}
                className="group rounded-lg p-2 text-left transition-colors hover:bg-[var(--surface-subtle)]/70"
              >
                <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
                  <Star className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} aria-hidden="true" />
                  <span className="truncate">Em destaque</span>
                </div>
                <p className="font-mono-tabular mt-1.5 text-2xl font-medium text-[var(--foreground)] group-hover:text-[var(--accent)]">
                  {resolvedFeatured.length}
                </p>
              </button>

              <button
                type="button"
                onClick={() => setActiveModule('rotina')}
                className="group rounded-lg p-2 text-left transition-colors hover:bg-[var(--surface-subtle)]/70"
              >
                <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
                  <CalendarCheck2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className="truncate">Hábitos hoje</span>
                </div>
                <p className="font-mono-tabular mt-1.5 text-2xl font-medium text-[var(--foreground)] group-hover:text-[var(--accent)]">
                  {doneHabitsToday}/{scheduledHabitsToday.length}
                </p>
              </button>
            </div>
          </section>
        );

      case 'alertas': {
        const firstPendingConflict = conflicts.find((c) => c.status === 'pendente') ?? null;
        if (moderateAlerts.length === 0 && !firstPendingConflict) return null;
        return (
          <section
            key={id}
            aria-label="Lembretes moderados"
            className={`${spanClass} flex h-full flex-col rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5`}
          >
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5 text-xs text-[var(--muted)]">
              <span className="flex items-center gap-2 font-display text-base font-semibold text-[var(--foreground)]">
                <Bell className="h-4 w-4 text-[var(--status-warn)]" strokeWidth={1.75} aria-hidden="true" />
                Lembretes moderados
              </span>
              <button
                type="button"
                onClick={() => setActiveModule('configuracoes')}
                className="shrink-0 whitespace-nowrap text-xs text-[var(--muted)] hover:text-[var(--foreground)] hover:underline"
              >
                Ajustar limites
              </button>
            </div>
            <ul className="mt-1 divide-y divide-[var(--border)]">
              {firstPendingConflict && (
                <li className="flex flex-col justify-between gap-2 py-3 text-xs sm:flex-row sm:items-center">
                  <div className="min-w-0">
                    <p className="font-medium text-[var(--foreground)]">
                      {pendingConflictsCount === 1
                        ? '1 conflito de versão aguardando comparação'
                        : `${pendingConflictsCount} conflitos de versão aguardando comparação`}
                    </p>
                    <p className="mt-0.5 text-[var(--muted)]">
                      &ldquo;{firstPendingConflict.localSnapshot.title}&rdquo; · origem:{' '}
                      {firstPendingConflict.sourceLabel}. Nenhuma alteração foi sobrescrita.
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setActiveConflictId(firstPendingConflict.id)}
                      className="whitespace-nowrap font-medium text-[var(--accent)] hover:underline"
                    >
                      Resolver conflito
                    </button>
                  </div>
                </li>
              )}
              {moderateAlerts.map((alert) => (
                <li
                  key={alert.id}
                  className="flex flex-col justify-between gap-2 py-3 text-xs sm:flex-row sm:items-center"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-[var(--foreground)]">{alert.title}</p>
                    <p className="mt-0.5 text-[var(--muted)]">{alert.detail}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        if (alert.targetModule === 'projetos' && alert.targetId) {
                          openProjectWorkspace(alert.targetId);
                        } else {
                          setActiveModule(alert.targetModule);
                        }
                      }}
                      className="whitespace-nowrap font-medium text-[var(--accent)] hover:underline"
                    >
                      {alert.actionLabel}
                    </button>
                    <button
                      type="button"
                      onClick={() => void dismissAlert(alert.id)}
                      aria-label={`Dispensar lembrete: ${alert.title}`}
                      className="text-[var(--muted-soft)] hover:text-[var(--foreground)]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        );
      }

      case 'financas': {
        if (!isAdmin || !currentFinanceSummary || currentFinanceSummary.txCount === 0) {
          return null;
        }
        const showR$ = financeHookConfig.showMonetaryValues;
        return (
          <section
            key={id}
            {...getCardNavProps(
              () => setActiveModule('financeiro'),
              'Resumo financeiro do mês — abrir Painel Financeiro'
            )}
            className={`${spanClass} flex h-full cursor-pointer flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] [@media(hover:hover)]:hover:border-[var(--border-strong)] sm:p-5`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                <Wallet className="h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} aria-hidden="true" />
                <h2 className="font-display text-base font-semibold">
                  Resumo financeiro · <span className="font-mono-tabular">{currentFinanceSummary.monthKey}</span>
                </h2>
                <span
                  className={`text-xs font-semibold ${financeToneClass(
                    currentFinanceSummary.qualitativeStatus
                  )}`}
                >
                  · {FINANCE_STATUS_LABELS[currentFinanceSummary.qualitativeStatus]}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() =>
                    void updateFinanceHookConfig({ showMonetaryValues: !showR$ })
                  }
                  aria-label={showR$ ? 'Ocultar valores em reais' : 'Exibir valores em reais'}
                  className="inline-flex items-center gap-1 whitespace-nowrap text-xs text-[var(--muted)] hover:text-[var(--foreground)]"
                >
                  {showR$ ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                  <span>{showR$ ? 'Ocultar R$' : 'Mostrar R$'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveModule('financeiro')}
                  className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-[var(--accent)] hover:underline"
                >
                  Painel Financeiro
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div
              className={`mt-3 grid grid-cols-2 gap-4 border-t border-[var(--border)] pt-3.5 ${
                colSpan === 2 ? 'sm:grid-cols-4' : ''
              }`}
            >
              <div>
                <p className="text-[11px] text-[var(--muted)]">Entradas</p>
                <p className="font-mono-tabular mt-0.5 text-base font-medium text-[var(--foreground)]">
                  {showR$ ? fmtBrlCompact(currentFinanceSummary.incomeTotal) : 'R$ ••••'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[var(--muted)]">Saídas</p>
                <p className="font-mono-tabular mt-0.5 text-base font-medium text-[var(--foreground)]">
                  {showR$ ? fmtBrlCompact(currentFinanceSummary.expenseTotal) : 'R$ ••••'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[var(--muted)]">Saldo</p>
                <p
                  className={`font-mono-tabular mt-0.5 text-base font-medium ${
                    currentFinanceSummary.netTotal < 0
                      ? 'text-[var(--status-alert)]'
                      : 'text-[var(--status-ok)]'
                  }`}
                >
                  {showR$ ? fmtBrlCompact(currentFinanceSummary.netTotal) : 'R$ ••••'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[var(--muted)]">Taxa de poupança</p>
                <p className="font-mono-tabular mt-0.5 text-base font-medium text-[var(--foreground)]">
                  {currentFinanceSummary.savingsRatePct !== null
                    ? `${currentFinanceSummary.savingsRatePct}%`
                    : '—'}
                </p>
              </div>
            </div>

            {(currentFinanceSummary.budgetsExceeded.length > 0 ||
              currentFinanceSummary.upcomingDues.length > 0) && (
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-[var(--border)] pt-2.5 text-xs text-[var(--muted)]">
                {currentFinanceSummary.budgetsExceeded.length > 0 && (
                  <span className="text-[var(--status-alert)]">
                    Teto excedido:{' '}
                    {currentFinanceSummary.budgetsExceeded
                      .slice(0, 2)
                      .map((b) => b.cat)
                      .join(', ')}
                  </span>
                )}
                {currentFinanceSummary.upcomingDues.length > 0 && (
                  <span>
                    Próximo vencimento: {currentFinanceSummary.upcomingDues[0].label} (dia{' '}
                    <span className="font-mono-tabular">{currentFinanceSummary.upcomingDues[0].day}</span>)
                  </span>
                )}
              </div>
            )}
          </section>
        );
      }

      case 'hoje': {
        const rangeTitle = formatCalendarRangeTitle(weekAnchorYmd, '7d');
        const isViewingToday = selectedCalendarYmd === todayYmd;
        const selectedTasks = isViewingToday
          ? [
              ...routine.fixedToday,
              ...routine.flexibleToday,
              ...selectedCalendarSummary.completedActions,
            ]
          : [
              ...selectedCalendarSummary.fixedCommitments,
              ...selectedCalendarSummary.flexibleActions,
              ...selectedCalendarSummary.completedActions,
            ];
        const pendingSelectedCount = isViewingToday
          ? routine.fixedToday.length + routine.flexibleToday.length
          : selectedCalendarSummary.fixedCommitments.length +
            selectedCalendarSummary.flexibleActions.length;
        const doneHabitsForSelected = selectedCalendarSummary.habitsDoneIds.length;
        const totalHabitsForSelected = selectedCalendarSummary.habitsTotalCount;

        return (
          <section
            key={id}
            aria-label="O seu dia hoje"
            className={`${spanClass} flex h-full flex-col rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5`}
          >
            {/* Card header + week navigation */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                <div className="flex items-center gap-2">
                  <CalendarCheck2
                    className="h-4 w-4 shrink-0 text-[var(--accent)]"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <h2 className="font-display text-xl font-semibold text-[var(--foreground)]">
                    O seu dia hoje
                  </h2>
                </div>
                <span className="font-mono-tabular text-xs text-[var(--muted)]">
                  {rangeTitle}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setWeekAnchorYmd((prev) => shiftCalendarAnchor(prev, '7d', -1))}
                    aria-label="Semana anterior"
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                  >
                    <ChevronLeft className="h-4 w-4" strokeWidth={1.75} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setWeekAnchorYmd(todayYmd);
                      setSelectedCalendarYmd(todayYmd);
                    }}
                    className="min-h-[32px] rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
                  >
                    Hoje
                  </button>
                  <button
                    type="button"
                    onClick={() => setWeekAnchorYmd((prev) => shiftCalendarAnchor(prev, '7d', 1))}
                    aria-label="Próxima semana"
                    className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                  >
                    <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setActiveModule('rotina')}
                  className="inline-flex items-center gap-1 whitespace-nowrap pl-1 text-xs font-medium text-[var(--accent)] hover:underline"
                >
                  Abrir Tarefas e hábitos
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* 7-day calendar strip at top of card */}
            <div className="mt-3.5 grid grid-cols-7 gap-1 sm:gap-2">
              {weekDays.map((ymd) => {
                const s = weekSummaryByYmd.get(ymd)!;
                const isToday = ymd === todayYmd;
                const isSelected = ymd === selectedCalendarYmd;
                const isWeekend = isWeekendYmd(ymd);
                const combined = [
                  ...s.fixedCommitments,
                  ...s.flexibleActions,
                  ...s.completedActions,
                ];
                const dayNum = formatShortDate(ymd).slice(0, 2);
                const habitPct =
                  s.habitsTotalCount > 0 && s.habitsDoneIds.length > 0
                    ? Math.min(100, Math.round((s.habitsDoneIds.length / s.habitsTotalCount) * 100))
                    : 0;

                return (
                  <button
                    key={ymd}
                    type="button"
                    onClick={() => setSelectedCalendarYmd(ymd)}
                    aria-pressed={isSelected}
                    data-weekend={isWeekend ? 'true' : undefined}
                    aria-label={`${getWeekdayShort(ymd)}, ${formatShortDate(ymd)}: ${s.totalActionsCount} tarefas e ${s.habitsDoneIds.length} de ${s.habitsTotalCount} hábitos`}
                    className={`flex min-h-[72px] min-w-0 flex-col rounded-lg border p-1.5 text-left transition-colors sm:p-2 md:min-h-[126px] md:p-2.5 ${
                      isSelected
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50'
                        : isToday
                          ? `border-[var(--accent)]/60 ${
                              isWeekend
                                ? 'bg-[var(--weekend-surface)] hover:bg-[var(--surface-hover)]'
                                : 'bg-[var(--background)] hover:bg-[var(--surface-subtle)]'
                            }`
                          : isWeekend
                            ? 'border-[var(--border)] bg-[var(--weekend-surface)] hover:bg-[var(--surface-hover)]'
                            : 'border-[var(--border)] bg-[var(--background)] hover:bg-[var(--surface-subtle)]'
                    }`}
                  >
                    <div className="flex w-full items-baseline justify-between gap-1">
                      <span
                        className={`truncate text-[10px] uppercase tracking-wide ${
                          isWeekend
                            ? 'font-semibold text-[var(--foreground)]'
                            : 'font-medium text-[var(--muted)]'
                        }`}
                      >
                        {getWeekdayShort(ymd).slice(0, 3)}
                      </span>
                      <span
                        className={`font-mono-tabular shrink-0 text-xs font-semibold sm:text-sm ${
                          isToday ? 'text-[var(--accent)]' : 'text-[var(--foreground)]'
                        }`}
                      >
                        {dayNum}
                      </span>
                    </div>

                    <div className="mt-1.5 flex flex-col gap-0.5 md:hidden">
                      {s.totalActionsCount > 0 && (
                        <span className="font-mono-tabular text-[10px] text-[var(--accent)]">
                          {s.totalActionsCount}t
                        </span>
                      )}
                      {s.habitsTotalCount > 0 && s.habitsDoneIds.length > 0 && (
                        <span className="font-mono-tabular text-[10px] text-[var(--status-ok)]">
                          {s.habitsDoneIds.length}/{s.habitsTotalCount}
                        </span>
                      )}
                    </div>

                    <div className="mt-2 hidden w-full flex-1 space-y-1 overflow-hidden md:block">
                      {combined.slice(0, 3).map((rec) => {
                        const isFixed =
                          !rec.isFlexible &&
                          (rec.recordType === 'compromisso' || Boolean(rec.scheduledTime));
                        const done = rec.status === 'concluido';
                        const projName = rec.projectId
                          ? projectById.get(rec.projectId)?.name
                          : null;
                        return (
                          <div
                            key={rec.id}
                            title={projName ? `${projName}: ${rec.title}` : rec.title}
                            className={`truncate rounded px-1.5 py-0.5 text-[11px] leading-tight ${
                              done
                                ? 'bg-[var(--surface-subtle)] text-[var(--muted-soft)] line-through'
                                : isFixed
                                  ? 'border border-[var(--accent)]/35 bg-[var(--surface)] text-[var(--foreground)]'
                                  : 'bg-[var(--surface-subtle)] text-[var(--foreground)]'
                            }`}
                          >
                            {rec.scheduledTime ? (
                              <span className="font-mono-tabular">{rec.scheduledTime} </span>
                            ) : null}
                            {rec.title}
                            {projName ? (
                              <span className="ml-1 text-[10px] text-[var(--muted)]">
                                · {projName}
                              </span>
                            ) : null}
                          </div>
                        );
                      })}
                      {combined.length > 3 && (
                        <p className="font-mono-tabular px-1 text-[10px] text-[var(--muted)]">
                          +{combined.length - 3} mais
                        </p>
                      )}
                    </div>

                    {s.habitsTotalCount > 0 && (
                      <div className="mt-auto w-full space-y-1 pt-1.5">
                        <p className="font-mono-tabular hidden text-[10px] text-[var(--muted)] md:block">
                          {s.habitsDoneIds.length}/{s.habitsTotalCount} háb.
                        </p>
                        {habitPct > 0 && (
                          <div
                            className="h-1 w-full overflow-hidden rounded-full bg-[var(--border)]"
                            aria-hidden="true"
                          >
                            <div
                              className="h-full rounded-full bg-[var(--status-ok)] transition-[width] duration-200 ease-out"
                              style={{ width: `${habitPct}%` }}
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Selected day unified Tasks + Habits & Routine */}
            <div className="mt-4 border-t border-[var(--border)] pt-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex flex-wrap items-baseline gap-2">
                  <h3 className="text-sm font-semibold text-[var(--foreground)]">
                    {formatSelectedDayHeading(selectedCalendarYmd)}
                  </h3>
                  {isViewingToday && (
                    <span className="text-xs font-medium text-[var(--accent)]">
                      · Hoje
                    </span>
                  )}
                </div>
                <span className="font-mono-tabular text-xs text-[var(--muted)]">
                  {pendingSelectedCount} {pendingSelectedCount === 1 ? 'tarefa pendente' : 'tarefas pendentes'} ·{' '}
                  {doneHabitsForSelected}/{totalHabitsForSelected} hábitos
                </span>
              </div>

              <div
                className={`mt-4 grid grid-cols-1 gap-6 ${
                  colSpan === 2 ? 'lg:grid-cols-12' : ''
                }`}
              >
                <div className={colSpan === 2 ? 'lg:col-span-7' : ''}>
                  <div className="flex items-baseline justify-between gap-2 pb-1">
                    <h4 className="text-xs font-semibold text-[var(--muted)]">
                      Tarefas e compromissos
                    </h4>
                    <span className="font-mono-tabular text-xs text-[var(--muted-soft)]">
                      {selectedTasks.length}
                    </span>
                  </div>
                  {selectedTasks.length === 0 ? (
                    <p className="py-4 text-sm text-[var(--muted)]">
                      {isViewingToday
                        ? 'Sem tarefas planejadas para hoje.'
                        : 'Nenhuma tarefa agendada para este dia.'}
                    </p>
                  ) : (
                    <ul className="divide-y divide-[var(--border)]">
                      {selectedTasks.slice(0, 6).map((rec) => {
                        const isDone = rec.status === 'concluido';
                        const isFixed =
                          !rec.isFlexible &&
                          (rec.recordType === 'compromisso' || Boolean(rec.scheduledTime));
                        const periodBadge = formatTaskPeriodBadge(rec, selectedCalendarYmd);
                        const taskAreas = rec.areaIds
                          .map((areaId) => areaById.get(areaId)?.name)
                          .filter(Boolean)
                          .join(', ');
                        const taskProject = rec.projectId
                          ? projectById.get(rec.projectId)?.name
                          : null;
                        return (
                          <li key={rec.id} className="flex items-start justify-between gap-3 py-3">
                            <div className="flex min-w-0 items-start gap-3">
                              <button
                                type="button"
                                onClick={() =>
                                  void updateRecord(
                                    rec.id,
                                    { status: isDone ? 'ativo' : 'concluido' },
                                    'Atualizado pelo painel Início'
                                  ).then(() =>
                                    notify(isDone ? 'Tarefa reaberta.' : 'Concluído.', 'ok')
                                  )
                                }
                                aria-pressed={isDone}
                                aria-label={
                                  isDone ? `Reabrir "${rec.title}"` : `Concluir "${rec.title}"`
                                }
                                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors ${
                                  isDone
                                    ? 'border-[var(--status-ok)] bg-[var(--status-ok)] text-white'
                                    : 'border-[var(--border-strong)] hover:border-[var(--accent)]'
                                }`}
                              >
                                {isDone && <Check className="h-3.5 w-3.5" strokeWidth={2.4} />}
                              </button>
                              <div className="min-w-0">
                                <button
                                  type="button"
                                  onClick={() => setOpenRecordId(rec.id)}
                                  className={`text-left text-sm font-medium hover:text-[var(--accent)] ${
                                    isDone
                                      ? 'text-[var(--muted)] line-through'
                                      : 'text-[var(--foreground)]'
                                  }`}
                                >
                                  {rec.title}
                                </button>
                                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--muted)]">
                                  <span>
                                    {isFixed ? 'Horário fixo' : 'Tarefa flexível'}
                                    {taskAreas ? ` · ${taskAreas}` : ''}
                                  </span>
                                  {taskProject && (
                                    <span className="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--foreground)]">
                                      <FolderKanban
                                        className="h-2.5 w-2.5 shrink-0 text-[var(--accent)]"
                                        strokeWidth={1.75}
                                        aria-hidden="true"
                                      />
                                      <span className="max-w-[160px] truncate">{taskProject}</span>
                                    </span>
                                  )}
                                  {periodBadge && (
                                    <span className="font-mono-tabular text-[11px] text-[var(--muted-soft)]">
                                      · {periodBadge}
                                    </span>
                                  )}
                                  {rec.tags.map((t) => (
                                    <span
                                      key={t.label}
                                      className="text-[11px] text-[var(--muted-soft)]"
                                    >
                                      · #{t.label}
                                    </span>
                                  ))}
                                </p>
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <TemporalProximityBadge
                                targetYmd={resolveTaskProximityYmd(rec, todayYmd)}
                                todayYmd={todayYmd}
                                time={rec.scheduledTime}
                                mutedOnly={isDone}
                              />
                              {!resolveTaskProximityYmd(rec, todayYmd) && rec.scheduledTime && (
                                <span className="font-mono-tabular flex shrink-0 items-center gap-1 text-xs text-[var(--accent)]">
                                  <Clock className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                                  {rec.scheduledTime}
                                </span>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {isViewingToday && routine.carryoverFlexible.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveModule('rotina')}
                      className="mt-2 inline-flex items-center gap-1.5 text-xs text-[var(--muted)] hover:text-[var(--foreground)]"
                    >
                      <span>
                        <strong className="font-mono-tabular font-medium text-[var(--foreground)]">
                          {routine.carryoverFlexible.length}
                        </strong>{' '}
                        {routine.carryoverFlexible.length === 1
                          ? 'tarefa em aberto de dias anteriores'
                          : 'tarefas em aberto de dias anteriores'}
                      </span>
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  )}
                </div>

                <div
                  className={
                    colSpan === 2
                      ? 'lg:col-span-5 lg:border-l lg:border-[var(--border)] lg:pl-6'
                      : 'border-t border-[var(--border)] pt-4'
                  }
                >
                  <div className="flex items-baseline justify-between gap-2 pb-1">
                    <h4 className="text-xs font-semibold text-[var(--muted)]">
                      Hábitos e rotina
                    </h4>
                    <span className="font-mono-tabular text-xs text-[var(--muted-soft)]">
                      {doneHabitsForSelected}/{totalHabitsForSelected}
                    </span>
                  </div>
                  {selectedCalendarHabits.length === 0 ? (
                    <p className="py-4 text-sm text-[var(--muted)]">
                      {activeHabits.length > 0
                        ? 'Nenhum hábito programado para este dia.'
                        : 'Nenhum hábito ativo.'}
                    </p>
                  ) : (
                    <ul className="divide-y divide-[var(--border)]">
                      {selectedCalendarHabits.slice(0, 6).map((habit) => {
                        const stats = computeHabitStats(habit, habitLogs, selectedCalendarYmd);
                        const isDone = selectedCalendarSummary.habitsDoneIds.includes(habit.id);
                        return (
                          <li key={habit.id} className="flex items-center justify-between gap-3 py-3">
                            <button
                              type="button"
                              onClick={() => void toggleHabitLog(habit.id, selectedCalendarYmd)}
                              aria-pressed={isDone}
                              className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                            >
                              <span
                                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors ${
                                  isDone
                                    ? 'border-[var(--status-ok)] bg-[var(--status-ok)] text-white'
                                    : 'border-[var(--border-strong)] hover:border-[var(--accent)]'
                                }`}
                              >
                                {isDone && <Check className="h-3.5 w-3.5" strokeWidth={2.4} />}
                              </span>
                              <span
                                className={`truncate text-sm ${
                                  isDone
                                    ? 'text-[var(--muted)]'
                                    : 'font-medium text-[var(--foreground)]'
                                }`}
                              >
                                {habit.name}
                              </span>
                            </button>
                            <span className="font-mono-tabular shrink-0 text-xs text-[var(--muted-soft)]">
                              {stats.last7Count}/{stats.last7Target} sem
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          </section>
        );
      }

      case 'lembrar': {
        const { state: resurfaceState, record: resurfaceRec, eligibleCount } = dailyResurface;
        const resurfaceProject = resurfaceRec?.projectId
          ? projectById.get(resurfaceRec.projectId)
          : null;
        const resurfaceAction = resurfaceState.action;

        const handleKeepActive = () => {
          if (!resurfaceRec || resurfaceBusy) return;
          markResurfaceAction({
            uid: user?.uid,
            todayYmd,
            recordId: resurfaceRec.id,
            action: 'kept',
          });
          setResurfaceTick((t) => t + 1);
          notify('Nota mantida ativa. Próximo resgate em breve.', 'ok');
        };

        const handleConvertToTask = async () => {
          if (!resurfaceRec || resurfaceBusy) return;
          setResurfaceBusy(true);
          try {
            const created = await createRecord({
              recordType: 'tarefa',
              title: resurfaceRec.title,
              content: resurfaceRec.content,
              areaIds: resurfaceRec.areaIds,
              projectId: resurfaceRec.projectId,
              frontName: resurfaceRec.frontName,
              scheduledDate: todayYmd,
              isFlexible: true,
              linkedRecordIds: [resurfaceRec.id],
            });
            markResurfaceAction({
              uid: user?.uid,
              todayYmd,
              recordId: resurfaceRec.id,
              action: 'task',
            });
            setResurfaceTick((t) => t + 1);
            notify('Tarefa criada para hoje a partir da nota.', 'ok', {
              actionLabel: 'Abrir tarefa',
              onClick: () => setOpenRecordId(created.id),
            });
          } finally {
            setResurfaceBusy(false);
          }
        };

        const handleArchiveResurfaced = async () => {
          if (!resurfaceRec || resurfaceBusy) return;
          setResurfaceBusy(true);
          try {
            await archiveRecord(resurfaceRec.id, true);
            markResurfaceAction({
              uid: user?.uid,
              todayYmd,
              recordId: resurfaceRec.id,
              action: 'archived',
            });
            setResurfaceTick((t) => t + 1);
            notify('Nota arquivada.', 'ok');
          } finally {
            setResurfaceBusy(false);
          }
        };

        const handleDrawAnother = () => {
          if (resurfaceBusy || eligibleCount <= 1) return;
          drawAnotherResurfaceRecord({
            records,
            todayYmd,
            uid: user?.uid,
            currentRecordId: resurfaceRec?.id ?? null,
          });
          setResurfaceTick((t) => t + 1);
        };

        return (
          <section
            key={id}
            aria-label="Lembrar disso"
            className={`${spanClass} flex h-full flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5`}
          >
            <div>
              <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
                <div className="flex items-center gap-2">
                  <Lightbulb
                    className="h-4 w-4 shrink-0 text-[var(--accent)]"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <h2 className="font-display text-xl font-semibold">Lembrar disso</h2>
                </div>
                <div className="flex items-center gap-2">
                  {eligibleCount > 1 && resurfaceAction === null && (
                    <button
                      type="button"
                      onClick={handleDrawAnother}
                      title="Sortear outra nota antiga"
                      aria-label="Sortear outra nota antiga"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                    >
                      <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveModule('biblioteca')}
                    className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-[var(--accent)] hover:underline"
                  >
                    Biblioteca
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {resurfaceAction !== null ? (
                <div className="py-6">
                  <div className="flex items-start gap-2.5">
                    <Check
                      className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-ok)]"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-[var(--foreground)]">
                        {resurfaceAction === 'kept'
                          ? 'Nota mantida ativa.'
                          : resurfaceAction === 'task'
                            ? 'Transformada em tarefa para hoje.'
                            : 'Nota arquivada.'}
                      </p>
                      {resurfaceRec && (
                        <button
                          type="button"
                          onClick={() => setOpenRecordId(resurfaceRec.id)}
                          className="mt-1 block truncate text-left text-xs text-[var(--muted)] hover:text-[var(--accent)] hover:underline"
                        >
                          {resurfaceRec.title}
                        </button>
                      )}
                      <p className="mt-2 text-xs text-[var(--muted-soft)]">
                        Próximo resgate diário disponível amanhã.
                      </p>
                    </div>
                  </div>
                </div>
              ) : !resurfaceRec ? (
                <p className="py-6 text-sm leading-relaxed text-[var(--muted)]">
                  Notas e ideias não arquivadas com mais de 15 dias aparecerão aqui diariamente para
                  você revisar, transformar em tarefa ou arquivar.
                </p>
              ) : (
                <div className="pt-3.5">
                  <button
                    type="button"
                    onClick={() => setOpenRecordId(resurfaceRec.id)}
                    className="group block w-full text-left"
                  >
                    <h3 className="font-display text-lg font-semibold leading-snug text-[var(--foreground)] group-hover:text-[var(--accent)]">
                      {resurfaceRec.title}
                    </h3>
                    <p className="mt-1 text-xs text-[var(--muted)]">
                      {RECORD_TYPE_LABELS[resurfaceRec.recordType]}
                      {' · salva em '}
                      <span className="font-mono-tabular tabular-nums">
                        {formatShortDate(resurfaceRec.createdAt)}
                      </span>
                      {resurfaceProject ? ` · ${resurfaceProject.name}` : ''}
                    </p>
                    {resurfaceRec.content && resurfaceRec.content !== resurfaceRec.title && (
                      <p className="mt-2.5 line-clamp-3 text-sm leading-relaxed text-[var(--muted)]">
                        {resurfaceRec.content}
                      </p>
                    )}
                  </button>
                </div>
              )}
            </div>

            {resurfaceAction === null && resurfaceRec && (
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3">
                <button
                  type="button"
                  disabled={resurfaceBusy}
                  onClick={handleKeepActive}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5 text-[var(--status-ok)]" strokeWidth={1.75} />
                  <span>Manter ativa</span>
                </button>
                <button
                  type="button"
                  disabled={resurfaceBusy}
                  onClick={() => void handleConvertToTask()}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-medium text-[var(--accent)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-foreground)] disabled:opacity-50"
                >
                  <CheckSquare className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Transformar em tarefa</span>
                </button>
                <button
                  type="button"
                  disabled={resurfaceBusy}
                  onClick={() => void handleArchiveResurfaced()}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] disabled:opacity-50"
                >
                  <Archive className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Arquivar</span>
                </button>
              </div>
            )}
          </section>
        );
      }

      case 'entrada':
        return (
          <section
            key={id}
            {...getCardNavProps(
              () => setActiveModule('entrada'),
              'Entrada recente — abrir Entrada'
            )}
            className={`${spanClass} ${CLICKABLE_SECTION_CLASS} flex h-full flex-col`}
          >
            <div className="flex items-baseline justify-between gap-4 border-b border-[var(--border)] pb-3">
              <h2 className="font-display text-xl font-semibold">Entrada recente</h2>
              <button
                type="button"
                onClick={() => setActiveModule('entrada')}
                className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-[var(--accent)] hover:underline"
              >
                Abrir tudo
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            {inboxItems.length === 0 ? (
              <p className="py-8 text-sm text-[var(--muted)]">
                Caixa de entrada limpa. Use o campo de captura sempre que surgir uma nova ideia ou
                referência.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {inboxItems.slice(0, 5).map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => setOpenRecordId(item.id)}
                      className="group flex w-full flex-col gap-1 py-3.5 text-left transition-colors hover:bg-[var(--surface-subtle)]/60 sm:-mx-2 sm:rounded-lg sm:px-2"
                    >
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-sm font-medium text-[var(--foreground)] group-hover:text-[var(--accent)]">
                          {item.title}
                        </span>
                        <span className="font-mono-tabular shrink-0 text-xs text-[var(--muted-soft)]">
                          {item.attachments.length > 0
                            ? `${item.attachments.length} anexo${item.attachments.length > 1 ? 's' : ''} · `
                            : ''}
                          {formatShortDate(item.createdAt)}
                        </span>
                      </div>
                      {item.content && item.content !== item.title && (
                        <p className="line-clamp-2 text-xs leading-relaxed text-[var(--muted)]">
                          {item.content}
                        </p>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );

      case 'projetos_destaque': {
        const maxItems: DashboardBlockMaxItems =
          block.maxItems === 2 || block.maxItems === 4 || block.maxItems === 6
            ? block.maxItems
            : 4;
        const displayedProjects = featuredProjects.slice(0, maxItems);
        return (
          <section
            key={id}
            {...getCardNavProps(
              () => setActiveModule('projetos'),
              'Projetos em destaque — abrir Projetos'
            )}
            className={`${spanClass} ${CLICKABLE_SECTION_CLASS} flex h-full flex-col`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
              <h2 className="font-display text-xl font-semibold">Projetos em destaque</h2>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingProjectsCard((v) => !v)}
                  aria-expanded={editingProjectsCard}
                  aria-label="Editar card Projetos em destaque"
                  title="Configurar card (largura e quantidade)"
                  className={`inline-flex h-8 w-8 items-center justify-center rounded-md border transition-colors ${
                    editingProjectsCard
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border)] text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  onClick={() => setActiveModule('projetos')}
                  className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-[var(--accent)] hover:underline"
                >
                  Ver projetos
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {editingProjectsCard && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]/70 px-3 py-2 text-xs">
                <div className="flex items-center gap-1.5">
                  <span className="text-[var(--muted)]">Projetos exibidos:</span>
                  <div
                    role="group"
                    aria-label="Quantidade de projetos exibidos"
                    className="inline-flex items-center rounded-md border border-[var(--border)] bg-[var(--surface)] p-0.5"
                  >
                    {([2, 4, 6] as const).map((count) => (
                      <button
                        key={count}
                        type="button"
                        onClick={() =>
                          void setDashboardBlockMaxItems('projetos_destaque', count)
                        }
                        aria-pressed={maxItems === count}
                        className={`font-mono-tabular min-h-[26px] min-w-[28px] rounded px-2 text-xs font-medium transition-colors ${
                          maxItems === count
                            ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
                            : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                        }`}
                      >
                        {count}
                      </button>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void toggleDashboardBlockColSpan('projetos_destaque')}
                  className="font-mono-tabular inline-flex min-h-[28px] items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                >
                  {colSpan === 1 ? (
                    <>
                      <Columns2 className="h-3.5 w-3.5 text-[var(--muted)]" />
                      <span>1/2</span>
                    </>
                  ) : (
                    <>
                      <RectangleHorizontal className="h-3.5 w-3.5 text-[var(--accent)]" />
                      <span>1/1</span>
                    </>
                  )}
                </button>
              </div>
            )}

            {displayedProjects.length === 0 ? (
              <p className="py-8 text-sm text-[var(--muted)]">
                Nenhum projeto em destaque ainda. Crie um projeto em Projetos para acompanhar sua
                próxima tarefa aqui.
              </p>
            ) : (
              <div
                className={`mt-4 grid grid-cols-1 gap-3 ${
                  colSpan === 2 ? 'md:grid-cols-2' : ''
                }`}
              >
                {displayedProjects.map((proj) => {
                  const count = records.filter(
                    (r) =>
                      r.projectId === proj.id &&
                      r.status !== 'arquivado' &&
                      r.archivedAt === null
                  ).length;
                  const taskProg = computeProjectTaskProgress(proj.id, records);
                  const overallProg = computeProjectOverallProgress(proj, records, milestones);
                  const nextTask = getNextPendingProjectTask(proj.id, records);
                  const horizon = resolveProjectHorizon(proj);
                  return (
                    <button
                      key={proj.id}
                      type="button"
                      onClick={() => openProjectWorkspace(proj.id)}
                      className="group flex w-full flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 text-left transition-colors hover:border-[var(--border-strong)] sm:p-5"
                    >
                      <div>
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="inline-flex min-w-0 items-center gap-1.5">
                            {proj.isFavorite && (
                              <Star
                                className="h-3.5 w-3.5 shrink-0 fill-[var(--accent)] text-[var(--accent)]"
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                            )}
                            <h3 className="truncate font-display text-lg font-semibold text-[var(--foreground)] group-hover:text-[var(--accent)]">
                              {proj.name}
                            </h3>
                          </span>
                          <span className="text-xs text-[var(--muted)]">
                            {OBJECTIVE_HORIZON_LABELS[horizon]} · {PROJECT_MODE_LABELS[proj.mode]} ·{' '}
                            {PROJECT_STATUS_LABELS[proj.status]}
                          </span>
                        </div>
                        <p className="mt-1.5 text-sm leading-relaxed text-[var(--muted)]">
                          {proj.purpose}
                        </p>
                      </div>
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-t border-[var(--border)] pt-3 text-xs text-[var(--muted)]">
                        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                          <span className="truncate">
                            <strong className="font-medium text-[var(--foreground)]">
                              Próxima tarefa:
                            </strong>{' '}
                            {nextTask ? nextTask.title : 'Nenhuma tarefa pendente'}
                          </span>
                          {nextTask && resolveTaskProximityYmd(nextTask, todayYmd) && (
                            <TemporalProximityBadge
                              targetYmd={resolveTaskProximityYmd(nextTask, todayYmd)}
                              todayYmd={todayYmd}
                            />
                          )}
                        </span>
                        <span className="font-mono-tabular shrink-0 whitespace-nowrap text-[var(--muted-soft)]">
                          {overallProg.percent}% ·{' '}
                          {taskProg.total > 0 ? `${taskProg.completed}/${taskProg.total} tarefas · ` : ''}
                          {count} {count === 1 ? 'registro' : 'registros'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        );
      }

      case 'objetivos':
        return (
          <section
            key={id}
            {...getCardNavProps(
              () => setActiveModule('projetos'),
              'Projetos por horizonte — abrir Projetos'
            )}
            className={`${spanClass} ${CLICKABLE_SECTION_CLASS}`}
          >
            <div className="flex items-baseline justify-between gap-4 border-b border-[var(--border)] pb-3">
              <h2 className="font-display text-xl font-semibold">Projetos por horizonte</h2>
              <button
                type="button"
                onClick={() => setActiveModule('projetos')}
                className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-[var(--accent)] hover:underline"
              >
                Ver projetos
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            {activeProjectsList.length === 0 ? (
              <p className="py-6 text-sm text-[var(--muted)]">Nenhum projeto ativo no momento.</p>
            ) : (
              <div
                className={`mt-4 grid grid-cols-1 gap-3 ${
                  colSpan === 2 ? 'sm:grid-cols-2' : ''
                }`}
              >
                {activeProjectsList.slice(0, 4).map((proj) => {
                  const prog = computeProjectOverallProgress(proj, records, milestones);
                  const horizon = resolveProjectHorizon(proj);
                  return (
                    <button
                      key={proj.id}
                      type="button"
                      onClick={() => openProjectWorkspace(proj.id)}
                      className="group rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 text-left transition-colors hover:border-[var(--border-strong)]"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs text-[var(--muted)]">
                        <span>{OBJECTIVE_HORIZON_LABELS[horizon]}</span>
                        <TemporalProximityBadge
                          targetYmd={proj.targetDate}
                          todayYmd={todayYmd}
                          emptyLabel="Contínuo"
                          mutedOnly={proj.status === 'concluido' || proj.status === 'arquivado'}
                        />
                      </div>
                      <p className="mt-1 flex items-center gap-1.5 font-display text-base font-semibold text-[var(--foreground)] group-hover:text-[var(--accent)]">
                        {proj.isFavorite && (
                          <Star
                            className="h-3.5 w-3.5 shrink-0 fill-[var(--accent)] text-[var(--accent)]"
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                        )}
                        <span className="truncate">{proj.name}</span>
                      </p>
                      <div className="mt-3 flex items-center gap-3">
                        <div className="h-1 flex-1 overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                          <div
                            className="h-full rounded-full bg-[var(--accent)]"
                            style={{ width: `${prog.percent}%` }}
                          />
                        </div>
                        <span className="font-mono-tabular text-xs font-medium text-[var(--foreground)]">
                          {prog.percent}%
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        );

      case 'biblioteca':
        return (
          <section
            key={id}
            {...getCardNavProps(
              () => setActiveModule('biblioteca'),
              'Atualizados na Biblioteca — abrir Biblioteca'
            )}
            className={`${spanClass} ${CLICKABLE_SECTION_CLASS}`}
          >
            <div className="flex items-baseline justify-between gap-4 border-b border-[var(--border)] pb-3">
              <h2 className="font-display text-xl font-semibold">Atualizados na Biblioteca</h2>
              <button
                type="button"
                onClick={() => setActiveModule('biblioteca')}
                className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-[var(--accent)] hover:underline"
              >
                Explorar biblioteca
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            {libraryItems.length === 0 ? (
              <p className="py-6 text-sm text-[var(--muted)]">
                Sua biblioteca ainda está vazia. Registros classificados na Entrada aparecerão
                aqui.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {libraryItems.slice(0, 5).map((rec) => {
                  const firstArea = rec.areaIds[0] ? areaById.get(rec.areaIds[0]) : null;
                  return (
                    <li key={rec.id}>
                      <button
                        type="button"
                        onClick={() => setOpenRecordId(rec.id)}
                        className="group flex w-full flex-col justify-between gap-1.5 py-3.5 text-left sm:flex-row sm:items-baseline sm:gap-6"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-[var(--foreground)] group-hover:text-[var(--accent)]">
                            {rec.title}
                          </p>
                          <p className="mt-0.5 truncate text-xs text-[var(--muted)]">
                            {RECORD_TYPE_LABELS[rec.recordType]}
                            {rec.epistemicType !== 'nao_definido'
                              ? ` · ${EPISTEMIC_LABELS[rec.epistemicType]}`
                              : ''}
                            {firstArea ? ` · ${firstArea.name}` : ''}
                            {rec.frontName ? ` · ${rec.frontName}` : ''}
                          </p>
                        </div>
                        <span className="font-mono-tabular shrink-0 text-xs text-[var(--muted-soft)]">
                          v{rec.version} · {formatShortDate(rec.updatedAt)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );

      case 'areas':
        return (
          <section
            key={id}
            {...getCardNavProps(
              () => setActiveModule('areas'),
              'Áreas da vida — abrir Áreas da vida'
            )}
            className={`${spanClass} ${CLICKABLE_SECTION_CLASS}`}
          >
            <div className="flex items-baseline justify-between gap-4 border-b border-[var(--border)] pb-3">
              <h2 className="font-display text-xl font-semibold">Áreas da vida</h2>
              <button
                type="button"
                onClick={() => setActiveModule('areas')}
                className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-[var(--accent)] hover:underline"
              >
                Gerenciar áreas
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            {activeAreas.length === 0 ? (
              <p className="py-6 text-sm text-[var(--muted)]">
                Nenhuma área cadastrada ainda. Crie suas áreas em Áreas da vida para organizar
                projetos e anotações.
              </p>
            ) : (
              <div
                className={`mt-4 grid grid-cols-1 gap-x-8 divide-y divide-[var(--border)] sm:grid-cols-2 lg:gap-y-3 lg:divide-y-0 ${
                  colSpan === 2 ? 'lg:grid-cols-3' : 'lg:grid-cols-2'
                }`}
              >
                {activeAreas.map((area) => {
                  const recCount = records.filter(
                    (r) =>
                      r.areaIds.includes(area.id) &&
                      r.status !== 'arquivado' &&
                      r.archivedAt === null
                  ).length;
                  return (
                    <button
                      key={area.id}
                      type="button"
                      onClick={() => openAreaDetail(area.id)}
                      className="group flex items-center justify-between gap-3 py-3 text-left transition-colors lg:rounded-lg lg:border lg:border-[var(--border)] lg:bg-[var(--surface)] lg:px-4 lg:py-3.5 lg:hover:border-[var(--border-strong)]"
                    >
                      <span className="flex min-w-0 items-center gap-3">
                        <AreaIcon
                          icon={area.icon}
                          className="h-4 w-4 shrink-0 text-[var(--muted)] group-hover:text-[var(--accent)]"
                        />
                        <span className="truncate text-sm font-medium text-[var(--foreground)]">
                          {area.name}
                        </span>
                      </span>
                      <span className="font-mono-tabular shrink-0 text-xs text-[var(--muted-soft)]">
                        {recCount}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        );

      default:
        return null;
    }
  };

  const visibleBlocks = dashboardConfig.filter((b) => b.visible);

  return (
    <div className="space-y-6">
      {!focusModeOpen && (
        <>
          {/* Compact Single-Line Editorial Greeting + Quick Anti-Paralysis Actions */}
          <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
              <h1 className="font-display text-xl font-semibold tracking-tight text-[var(--foreground)] sm:text-2xl">
                Sua central pessoal
              </h1>
              <span aria-hidden="true" className="hidden text-xs text-[var(--border-strong)] sm:inline">
                ·
              </span>
              <p className="text-xs text-[var(--muted)]">{formatTodayLong()}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {inboxItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => setRapidTriageOpen(true)}
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
                >
                  <Inbox
                    className="h-3.5 w-3.5 text-[var(--accent)]"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span>Triagem rápida</span>
                  <span className="font-mono-tabular text-[var(--muted)] tabular-nums">
                    {inboxItems.length}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setFocusModeOpen(true)}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)]"
              >
                <Target className="h-3.5 w-3.5" strokeWidth={1.85} aria-hidden="true" />
                <span>Foco Agora</span>
              </button>
              <button
                type="button"
                onClick={() => setCustomizeOpen(true)}
                aria-label="Personalizar painel Início"
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-2 text-xs text-[var(--muted-soft)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                <span className="hidden sm:inline">Personalizar</span>
              </button>
            </div>
          </header>

          {showAiBanner && (
            <div
              role="region"
              aria-label="Aviso de ativação da Inteligência Artificial"
              onClick={() => openAiSettings()}
              className="group relative flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-4 text-xs transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--surface)] sm:p-4.5"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--accent)]">
                  <Sparkles className="h-4 w-4" strokeWidth={1.75} />
                </div>
                <div className="min-w-0">
                  <p className="font-medium text-[var(--foreground)]">
                    Ative a IA gratuita para categorizar gastos, resumir ideias e organizar suas tarefas — Toque para configurar em 1 min
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Dispensar aviso"
                onClick={(e) => {
                  e.stopPropagation();
                  setAiBannerDismissed(true);
                  try {
                    window.localStorage.setItem(aiBannerDismissKey, 'true');
                  } catch {}
                }}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--foreground)] transition-colors"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
          )}

          {isAdmin && urgentBills.length > 0 && (
            <section
              aria-label="Contas Próximas"
              className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
                <div className="flex min-w-0 items-center gap-2">
                  <CalendarClock
                    className="h-4 w-4 shrink-0 text-[var(--accent)]"
                    strokeWidth={1.85}
                    aria-hidden="true"
                  />
                  <h2 className="font-display text-base font-semibold text-[var(--foreground)]">
                    Contas Próximas
                  </h2>
                  <span className="font-mono-tabular text-xs text-[var(--muted)] tabular-nums">
                    · {urgentBills.length} {urgentBills.length === 1 ? 'pendente' : 'pendentes'} ·{' '}
                    {fmtBrlFull(urgentBillsTotal)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveModule('financeiro')}
                  className="inline-flex min-h-[36px] items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline"
                >
                  <span>Abrir Financeiro</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              <ul className="mt-1 divide-y divide-[var(--border)]">
                {urgentBills.map(({ bill }) => {
                  const busy = payingBillId === bill.id;
                  return (
                    <li
                      key={bill.id}
                      className="flex flex-col gap-2.5 py-3 first:pt-3 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-medium text-[var(--foreground)]">
                            {bill.description}
                          </span>
                          <span className="inline-flex shrink-0 items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muted)]">
                            {bill.isShared ? (
                              <>
                                <Users className="h-2.5 w-2.5" aria-hidden="true" />
                                <span>Casal</span>
                              </>
                            ) : (
                              <>
                                <User className="h-2.5 w-2.5" aria-hidden="true" />
                                <span>Pessoal</span>
                              </>
                            )}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                          <TemporalProximityBadge
                            targetYmd={bill.dueDate}
                            todayYmd={todayYmd}
                            billMode
                          />
                          {(bill.bank || bill.cat) && (
                            <span className="truncate text-[11px] text-[var(--muted)]">
                              {[bill.cat, bill.bank].filter(Boolean).join(' · ')}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-3 sm:shrink-0 sm:justify-end">
                        <span className="font-mono-tabular text-sm font-semibold text-[var(--foreground)] tabular-nums">
                          {fmtBrlFull(bill.amount)}
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setPayingBillId(bill.id);
                            void markBillAsPaid(bill)
                              .then(() => {
                                notify('Conta marcada como paga.', 'ok');
                              })
                              .catch((err) => {
                                notify(
                                  err instanceof Error
                                    ? err.message
                                    : 'Não foi possível marcar a conta como paga.',
                                  'alert'
                                );
                              })
                              .finally(() => {
                                setPayingBillId(null);
                              });
                          }}
                          className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] transition-colors disabled:opacity-50 [@media(hover:hover)]:hover:border-[var(--accent)] [@media(hover:hover)]:hover:text-[var(--accent)]"
                        >
                          {busy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Check className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                          )}
                          <span>Marcar como Pago</span>
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {visibleBlocks.length === 0 ? (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] py-12 text-center">
              <p className="text-sm text-[var(--muted)]">Todos os blocos do painel estão ocultos.</p>
              <button
                type="button"
                onClick={() => setCustomizeOpen(true)}
                className="mt-3 text-xs font-medium text-[var(--accent)] hover:underline"
              >
                Escolher blocos visíveis
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-2">
              {visibleBlocks.map((b) => renderBlock(b))}
            </div>
          )}
        </>
      )}

      {/* Dashboard customization dialog */}
      {customizeOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="customize-home-title"
          onClick={() => setCustomizeOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]"
          >
            <div className="flex shrink-0 items-center justify-between gap-4 border-b border-[var(--border)] px-6 py-4">
              <div>
                <h2 id="customize-home-title" className="font-display text-lg font-semibold">
                  Personalizar painel Início
                </h2>
                <p className="mt-0.5 text-xs text-[var(--muted)]">
                  Escolha quais blocos exibir, alterne entre meia largura (1/2) ou linha inteira (1/1) e ajuste a ordem.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCustomizeOpen(false)}
                aria-label="Fechar personalização do painel"
                className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <ul className="min-h-0 flex-1 divide-y divide-[var(--border)] overflow-y-auto px-6 py-1">
              {dashboardConfig
                .filter((b) => isAdmin || b.id !== 'financas')
                .map((block, idx, visibleConfigList) => {
                const info = DASHBOARD_BLOCK_LABELS[block.id];
                const isHalf = block.colSpan === 1;
                return (
                  <li
                    key={block.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs sm:flex-nowrap"
                  >
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-sm font-medium ${
                          block.visible
                            ? 'text-[var(--foreground)]'
                            : 'text-[var(--muted)] line-through'
                        }`}
                      >
                        {info.title}
                      </p>
                      <p className="mt-0.5 text-[var(--muted)]">{info.description}</p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1">
                      {block.id === 'projetos_destaque' && (
                        <div
                          role="group"
                          aria-label="Quantidade de projetos exibidos"
                          title="Quantidade de projetos exibidos"
                          className="inline-flex h-8 items-center rounded-md border border-[var(--border)] bg-[var(--background)] p-0.5"
                        >
                          {([2, 4, 6] as const).map((count) => {
                            const activeCount = (block.maxItems ?? 4) === count;
                            return (
                              <button
                                key={count}
                                type="button"
                                onClick={() =>
                                  void setDashboardBlockMaxItems(block.id, count)
                                }
                                aria-pressed={activeCount}
                                className={`font-mono-tabular flex h-6 min-w-[24px] items-center justify-center rounded px-1.5 text-[11px] font-medium transition-colors ${
                                  activeCount
                                    ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
                                    : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                                }`}
                              >
                                {count}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => void toggleDashboardBlockColSpan(block.id)}
                        aria-pressed={!isHalf}
                        aria-label={
                          isHalf
                            ? `${info.title}: meia largura (1/2). Alternar para linha inteira (1/1)`
                            : `${info.title}: linha inteira (1/1). Alternar para meia largura (1/2)`
                        }
                        title={
                          isHalf
                            ? 'Meia largura (1/2) no desktop — clique para linha inteira (1/1)'
                            : 'Linha inteira (1/1) no desktop — clique para meia largura (1/2)'
                        }
                        className="font-mono-tabular inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-[var(--border)] px-2 text-[11px] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
                      >
                        {isHalf ? (
                          <Columns2
                            className="h-3.5 w-3.5 text-[var(--muted)]"
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                        ) : (
                          <RectangleHorizontal
                            className="h-3.5 w-3.5 text-[var(--accent)]"
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                        )}
                        <span>{isHalf ? '1/2' : '1/1'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => void reorderDashboardBlock(block.id, 'up')}
                        aria-label={`Mover "${info.title}" para cima`}
                        className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === visibleConfigList.length - 1}
                        onClick={() => void reorderDashboardBlock(block.id, 'down')}
                        aria-label={`Mover "${info.title}" para baixo`}
                        className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleDashboardBlock(block.id)}
                        aria-pressed={block.visible}
                        aria-label={
                          block.visible ? `Ocultar "${info.title}"` : `Exibir "${info.title}"`
                        }
                        className={`flex h-8 w-8 items-center justify-center rounded-md border transition-colors ${
                          block.visible
                            ? 'border-[var(--border)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
                            : 'border-[var(--border)] text-[var(--muted-soft)] hover:text-[var(--foreground)]'
                        }`}
                      >
                        {block.visible ? (
                          <Eye className="h-3.5 w-3.5" />
                        ) : (
                          <EyeOff className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>

            <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-6 py-4">
              <button
                type="button"
                onClick={() => void resetDashboardConfig()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Restaurar padrão
              </button>
              <button
                type="button"
                onClick={() => setCustomizeOpen(false)}
                className="min-h-[38px] rounded-lg bg-[var(--accent)] px-4 py-1.5 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
              >
                Concluir
              </button>
            </div>
          </div>
        </div>
      )}

      <RapidTriageModal
        open={rapidTriageOpen}
        onClose={() => setRapidTriageOpen(false)}
      />

      <FocusNowOverlay
        open={focusModeOpen}
        onExit={() => setFocusModeOpen(false)}
      />
    </div>
  );
}

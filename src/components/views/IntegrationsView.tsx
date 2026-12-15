import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  Check,
  Clock,
  ExternalLink,
  FileText,
  FolderOpen,
  HardDrive,
  Loader2,
  Lock,
  LogOut,
  Mail,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Unlink,
  Upload,
  WifiOff,
} from 'lucide-react';
import { useAnotai } from '../../context/AnotaiContext';
import type {
  ExternalRef,
  IntegrationsTabId,
  KnowledgeRecord,
  RecordType,
} from '../../types/anotai';
import { RECORD_TYPE_LABELS } from '../../types/anotai';
import { useGoogleWorkspace } from '../../context/GoogleWorkspaceContext';
import { getWorkspaceAccessToken } from '../../services/googleAuth';
import {
  GoogleWorkspaceApiError,
  GoogleWorkspaceAuthExpiredError,
  createGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  fetchGmailMessageFull,
  listGoogleEventsAcrossCalendars,
  openGoogleDrivePicker,
  searchGmailMessagesManual,
  updateGoogleCalendarEvent,
} from '../../services/googleWorkspaceApi';
import {
  buildCalendarDateRange,
  buildGoogleCalendarEventPayload,
  detectCalendarConflicts,
  formatDriveMimeLabel,
  isCalendarExportBlocked,
  parseGoogleCalendarTiming,
  resolveSelectedCalendarIds,
  sanitizeExternalUrl,
  type GmailMessageParsed,
  type GoogleCalendarEventItem,
} from '../../utils/googleWorkspace';
import { isTaskRecordType } from '../../utils/domain';
import { formatBytes, formatDateTime, formatShortDate, toYmd } from '../../utils/format';
import { GoogleCalendarSelector } from '../GoogleCalendarSelector';
import { GoogleSignInButton } from '../GoogleSignInButton';
import { ConfirmDialog } from '../ConfirmDialog';

type CalendarWindowKey = '7_30' | '0_60' | '30_30';

const CALENDAR_WINDOWS: Record<
  CalendarWindowKey,
  { label: string; pastDays: number; futureDays: number }
> = {
  '7_30': { label: '7d atrás → 30d', pastDays: 7, futureDays: 30 },
  '0_60': { label: 'Hoje → 60d', pastDays: 0, futureDays: 60 },
  '30_30': { label: '30d atrás → 30d', pastDays: 30, futureDays: 30 },
};

const CONFLICT_FIELD_LABELS: Record<'title' | 'date' | 'time', string> = {
  title: 'Título',
  date: 'Data',
  time: 'Horário',
};

const GMAIL_DESTINATION_TYPES: RecordType[] = [
  'entrada',
  'referencia',
  'nota',
  'tarefa',
];

const GMAIL_QUERY_HINTS = [
  'audiência pública',
  'has:attachment',
  'newer_than:14d',
  'convite',
];

interface PendingConfirmation {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => Promise<void>;
}

function formatTimingSummary(dateYmd: string | null, timeHm: string | null | undefined): string {
  if (!dateYmd) return 'Sem data';
  const dateLabel = formatShortDate(dateYmd);
  if (timeHm && timeHm.trim()) return `${dateLabel} · ${timeHm.trim()}`;
  return `${dateLabel} · Dia inteiro`;
}

export function IntegrationsView() {
  const {
    isOnline,
    areas,
    projects,
    records,
    externalRefs,
    integrationsTab,
    setIntegrationsTab,
    setOpenRecordId,
    openProjectWorkspace,
    createRecord,
    updateRecord,
    saveExternalRef,
    deleteExternalRef,
    googleUser,
    googleRememberedEmail,
    isGoogleConnected,
    googleAuthLoading,
    connectGoogleWorkspace,
    disconnectGoogleWorkspace,
    handleGoogleAuthExpired,
    notify,
  } = useAnotai();

  const activeAreas = useMemo(() => areas.filter((a) => !a.archived), [areas]);
  const activeProjects = useMemo(
    () => projects.filter((p) => p.status !== 'arquivado'),
    [projects]
  );

  // Explicit confirmation modal controller (required before every Calendar write/delete & unlink)
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);

  const {
    googleCalendars,
    googleCalendarsLoaded,
    selectedCalendarIds,
    loadGoogleCalendars,
    silentRefreshBlocked,
    silentRefreshLoading,
    hasWorkspaceSession,
  } = useGoogleWorkspace();

  // Calendar state
  const [calendarWindow, setCalendarWindow] = useState<CalendarWindowKey>('7_30');
  const [calendarEvents, setCalendarEvents] = useState<GoogleCalendarEventItem[]>([]);
  const [calendarLoaded, setCalendarLoaded] = useState(false);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [calendarImportAreaId, setCalendarImportAreaId] = useState<string>('');
  const [calendarImportProjectId, setCalendarImportProjectId] = useState<string>('');
  const [targetWriteCalendarId, setTargetWriteCalendarId] = useState<string>('primary');
  const [eventCalendarById, setEventCalendarById] = useState<Record<string, string>>({});

  const writableCalendars = useMemo(
    () =>
      googleCalendars.filter(
        (c) => c.accessRole === 'owner' || c.accessRole === 'writer'
      ),
    [googleCalendars]
  );

  const effectiveWriteCalendarId = useMemo(() => {
    if (writableCalendars.some((c) => c.id === targetWriteCalendarId)) {
      return targetWriteCalendarId;
    }
    const primary = writableCalendars.find((c) => c.primary);
    return primary?.id ?? writableCalendars[0]?.id ?? 'primary';
  }, [writableCalendars, targetWriteCalendarId]);

  // Drive state
  const [driveAreaId, setDriveAreaId] = useState<string>('');
  const [driveProjectId, setDriveProjectId] = useState<string>('');
  const [driveCreateNote, setDriveCreateNote] = useState(true);
  const [driveFilterProjectId, setDriveFilterProjectId] = useState<string>('');
  const [drivePicking, setDrivePicking] = useState(false);

  // Gmail state (manual on-demand search only — never auto-runs)
  const [gmailQuery, setGmailQuery] = useState('');
  const [gmailResults, setGmailResults] = useState<GmailMessageParsed[]>([]);
  const [gmailSearched, setGmailSearched] = useState(false);
  const [gmailSearching, setGmailSearching] = useState(false);
  const [gmailSelectedId, setGmailSelectedId] = useState<string | null>(null);
  const [gmailSelectedFull, setGmailSelectedFull] = useState<GmailMessageParsed | null>(null);
  const [gmailLoadingMessage, setGmailLoadingMessage] = useState(false);
  const [gmailTargetType, setGmailTargetType] = useState<RecordType>('entrada');
  const [gmailAreaId, setGmailAreaId] = useState<string>('');
  const [gmailProjectId, setGmailProjectId] = useState<string>('');
  const [gmailCheckedDates, setGmailCheckedDates] = useState<Record<string, boolean>>({});
  const [gmailDateRecordType, setGmailDateRecordType] = useState<'compromisso' | 'acao'>(
    'compromisso'
  );
  const [gmailSaving, setGmailSaving] = useState(false);

  // Derived local references (always available offline from IndexedDB)
  const calendarRefs = useMemo(
    () => externalRefs.filter((r) => r.provider === 'google_calendar'),
    [externalRefs]
  );
  const driveRefs = useMemo(
    () => externalRefs.filter((r) => r.provider === 'google_drive'),
    [externalRefs]
  );
  const gmailRefs = useMemo(
    () => externalRefs.filter((r) => r.provider === 'gmail'),
    [externalRefs]
  );

  const filteredDriveRefs = useMemo(() => {
    if (!driveFilterProjectId) return driveRefs;
    if (driveFilterProjectId === '__none__') {
      return driveRefs.filter((r) => !r.projectId);
    }
    return driveRefs.filter((r) => r.projectId === driveFilterProjectId);
  }, [driveRefs, driveFilterProjectId]);

  const calendarRefByExternalId = useMemo(() => {
    const map = new Map<string, ExternalRef>();
    for (const ref of calendarRefs) map.set(ref.externalId, ref);
    return map;
  }, [calendarRefs]);

  const calendarRefByRecordId = useMemo(() => {
    const map = new Map<string, ExternalRef>();
    for (const ref of calendarRefs) {
      if (ref.recordId) map.set(ref.recordId, ref);
    }
    return map;
  }, [calendarRefs]);

  const gmailRefByExternalId = useMemo(() => {
    const map = new Map<string, ExternalRef>();
    for (const ref of gmailRefs) map.set(ref.externalId, ref);
    return map;
  }, [gmailRefs]);

  const projectNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of projects) map.set(p.id, p.name);
    return map;
  }, [projects]);

  const recordById = useMemo(() => {
    const map = new Map<string, KnowledgeRecord>();
    for (const r of records) map.set(r.id, r);
    return map;
  }, [records]);

  const localCommitments = useMemo(
    () =>
      records
        .filter(
          (r) =>
            isTaskRecordType(r.recordType) &&
            !r.isFlexible &&
            r.status !== 'arquivado' &&
            r.archivedAt === null
        )
        .sort((a, b) => {
          const da = a.scheduledDate ?? '9999-99-99';
          const db = b.scheduledDate ?? '9999-99-99';
          if (da !== db) return da.localeCompare(db);
          return (a.scheduledTime ?? '99:99').localeCompare(b.scheduledTime ?? '99:99');
        }),
    [records]
  );

  const calendarConflicts = useMemo(() => {
    if (calendarEvents.length === 0 || calendarRefs.length === 0) return [];
    const items: Array<{
      ref: ExternalRef;
      localRecord: KnowledgeRecord;
      remoteEvent: GoogleCalendarEventItem;
      changedFields: Array<'title' | 'date' | 'time'>;
      remoteDate: string;
      remoteTime: string | null;
    }> = [];
    for (const ev of calendarEvents) {
      const ref = calendarRefByExternalId.get(ev.id);
      if (!ref?.recordId) continue;
      const localRecord = recordById.get(ref.recordId);
      if (!localRecord || isCalendarExportBlocked(localRecord)) continue;
      const check = detectCalendarConflicts(localRecord, ev);
      if (check.hasConflict) {
        items.push({
          ref,
          localRecord,
          remoteEvent: ev,
          changedFields: check.changedFields,
          remoteDate: check.remoteDate,
          remoteTime: check.remoteTime,
        });
      }
    }
    return items;
  }, [calendarEvents, calendarRefs, calendarRefByExternalId, recordById]);

  const requireAccessToken = (): string | null => {
    if (!isOnline) {
      const msg = 'Você está offline. Reconecte à internet para consultar o Google.';
      setInlineError(msg);
      notify(msg, 'alert');
      return null;
    }
    const token = getWorkspaceAccessToken();
    if (!token || !isGoogleConnected) {
      const msg = 'Conecte sua conta Google para executar esta ação.';
      setInlineError(msg);
      notify(msg, 'alert');
      return null;
    }
    setInlineError(null);
    return token;
  };

  const handleApiError = (err: unknown, fallback: string) => {
    if (err instanceof GoogleWorkspaceAuthExpiredError) {
      setInlineError(err.message);
      handleGoogleAuthExpired();
      return;
    }
    const msg =
      err instanceof GoogleWorkspaceApiError || err instanceof Error
        ? err.message || fallback
        : fallback;
    setInlineError(msg);
    notify(msg, 'alert');
  };

  const runConfirmedAction = async () => {
    if (!pendingConfirm) return;
    const action = pendingConfirm.onConfirm;
    setPendingConfirm(null);
    await action();
  };

  const handleDisconnectClick = () => {
    setPendingConfirm({
      title: 'Desconectar conta Google',
      description:
        'O token de acesso em memória será limpo imediatamente. Seus compromissos, referências do Drive e e-mails já salvos no Anotaí continuarão disponíveis offline.',
      confirmLabel: 'Desconectar',
      onConfirm: async () => {
        setCalendarEvents([]);
        setCalendarLoaded(false);
        setGmailResults([]);
        setGmailSearched(false);
        setGmailSelectedId(null);
        setGmailSelectedFull(null);
        setInlineError(null);
        await disconnectGoogleWorkspace();
      },
    });
  };

  // -------------------------------------------------------------------------
  // Google Calendar handlers
  // -------------------------------------------------------------------------

  const handleLoadCalendarEvents = async () => {
    const token = requireAccessToken();
    if (!token) return;
    const win = CALENDAR_WINDOWS[calendarWindow];
    const { timeMin, timeMax } = buildCalendarDateRange(toYmd(), win.pastDays, win.futureDays);
    setCalendarLoading(true);
    try {
      const calendars = googleCalendarsLoaded ? googleCalendars : await loadGoogleCalendars();
      const effectiveIds = googleCalendarsLoaded
        ? selectedCalendarIds
        : resolveSelectedCalendarIds(
            calendars,
            selectedCalendarIds.length > 0 ? selectedCalendarIds : null
          );
      const selectedCals = calendars.filter((c) => effectiveIds.includes(c.id));

      if (calendars.length > 0 && selectedCals.length === 0) {
        const msg = 'Selecione ao menos uma agenda nos checkboxes acima para sincronizar eventos.';
        setInlineError(msg);
        notify(msg, 'alert');
        return;
      }

      const { events, failedCalendars } = await listGoogleEventsAcrossCalendars(token, {
        calendars: selectedCals,
        timeMin,
        timeMax,
        maxResultsPerCalendar: 50,
      });

      setCalendarEvents(events);
      setCalendarLoaded(true);
      setEventCalendarById((prev) => {
        const next = { ...prev };
        for (const ev of events) {
          if (ev.id && ev.calendarId) {
            next[ev.id] = ev.calendarId;
          }
        }
        return next;
      });

      if (failedCalendars.length > 0) {
        const names = failedCalendars.map((f) => f.summary).join(', ');
        setInlineError(`Não foi possível ler eventos de: ${names}.`);
      }

      notify(
        events.length === 0
          ? 'Nenhum evento encontrado no período para as agendas marcadas.'
          : `${events.length} ${events.length === 1 ? 'evento carregado' : 'eventos carregados'} de ${selectedCals.length || 1} ${selectedCals.length === 1 ? 'agenda' : 'agendas'}.`,
        'ok'
      );
    } catch (err) {
      handleApiError(err, 'Falha ao carregar eventos do Google Calendar.');
    } finally {
      setCalendarLoading(false);
    }
  };

  const handleImportCalendarEvent = async (ev: GoogleCalendarEventItem) => {
    const timing = parseGoogleCalendarTiming(ev);
    const title = (ev.summary || 'Evento do Google Calendar').trim();
    const contentParts: string[] = [];
    if (ev.calendarSummary) contentParts.push(`Agenda: ${ev.calendarSummary}`);
    if (ev.location?.trim()) contentParts.push(`Local: ${ev.location.trim()}`);
    if (ev.description?.trim()) contentParts.push(ev.description.trim());
    const safeLink = sanitizeExternalUrl(ev.htmlLink);
    const chosenProject = calendarImportProjectId || null;
    const chosenAreaIds = calendarImportAreaId
      ? [calendarImportAreaId]
      : chosenProject
        ? projects.find((p) => p.id === chosenProject)?.areaIds ?? []
        : [];
    const subtitle = [ev.calendarSummary, ev.location?.trim()].filter(Boolean).join(' · ') || undefined;

    setBusyAction(`import-ev-${ev.id}`);
    try {
      const created = await createRecord({
        recordType: 'tarefa',
        title,
        content: contentParts.join('\n\n'),
        areaIds: chosenAreaIds,
        projectId: chosenProject,
        isFlexible: false,
        scheduledDate: timing.scheduledDate,
        scheduledTime: timing.scheduledTime,
        sourceUrl: safeLink ?? '',
        sourceLabel: ev.calendarSummary ? `Google Calendar · ${ev.calendarSummary}` : 'Google Calendar',
        tags: [{ label: 'google-calendar', dimension: 'origem' }],
      });

      await saveExternalRef({
        provider: 'google_calendar',
        externalId: ev.id,
        title,
        subtitle,
        url: safeLink,
        eventStart: ev.start.dateTime || ev.start.date,
        eventEnd: ev.end.dateTime || ev.end.date,
        allDay: timing.allDay,
        etag: ev.etag,
        recordId: created.id,
        projectId: chosenProject,
        lastSyncedAt: new Date().toISOString(),
      });

      notify(`Compromisso "${title}" importado para sua rotina.`, 'ok');
    } finally {
      setBusyAction(null);
    }
  };

  const handleApplyRemoteCalendarConflict = async (
    ref: ExternalRef,
    localRecord: KnowledgeRecord,
    remoteEvent: GoogleCalendarEventItem
  ) => {
    const timing = parseGoogleCalendarTiming(remoteEvent);
    const nextTitle = (remoteEvent.summary || localRecord.title).trim();
    setBusyAction(`pull-ev-${remoteEvent.id}`);
    try {
      await updateRecord(
        localRecord.id,
        {
          title: nextTitle,
          scheduledDate: timing.scheduledDate,
          scheduledTime: timing.scheduledTime,
        },
        'Atualizado pelo Google Calendar'
      );
      await saveExternalRef({
        ...ref,
        title: nextTitle,
        subtitle: remoteEvent.location?.trim() || ref.subtitle,
        url: sanitizeExternalUrl(remoteEvent.htmlLink) ?? ref.url,
        eventStart: remoteEvent.start.dateTime || remoteEvent.start.date,
        eventEnd: remoteEvent.end.dateTime || remoteEvent.end.date,
        allDay: timing.allDay,
        etag: remoteEvent.etag,
        lastSyncedAt: new Date().toISOString(),
      });
      notify('Registro local atualizado com a versão do Calendar (histórico preservado).', 'ok');
    } finally {
      setBusyAction(null);
    }
  };

  const requestPushNewCalendarEvent = (rec: KnowledgeRecord) => {
    if (isCalendarExportBlocked(rec)) {
      notify('Registros marcados como Sensível são bloqueados de envio à agenda externa.', 'alert');
      return;
    }
    if (!requireAccessToken()) return;
    const targetId = effectiveWriteCalendarId;
    const targetName =
      writableCalendars.find((c) => c.id === targetId)?.summary || 'agenda principal';
    const timingText = formatTimingSummary(rec.scheduledDate || toYmd(), rec.scheduledTime);
    setPendingConfirm({
      title: 'Enviar compromisso ao Google Calendar',
      description: `Confirmar a criação do evento "${rec.title}" (${timingText}) na agenda "${targetName}"?`,
      confirmLabel: 'Criar no Calendar',
      onConfirm: async () => {
        const token = requireAccessToken();
        if (!token) return;
        setBusyAction(`push-rec-${rec.id}`);
        try {
          const payload = buildGoogleCalendarEventPayload(rec);
          const created = await createGoogleCalendarEvent(token, payload, targetId);
          const timing = parseGoogleCalendarTiming(created);
          setEventCalendarById((prev) => ({ ...prev, [created.id]: targetId }));
          await saveExternalRef({
            provider: 'google_calendar',
            externalId: created.id,
            title: created.summary || rec.title,
            subtitle: targetName,
            url: sanitizeExternalUrl(created.htmlLink),
            eventStart: created.start.dateTime || created.start.date,
            eventEnd: created.end.dateTime || created.end.date,
            allDay: timing.allDay,
            etag: created.etag,
            recordId: rec.id,
            projectId: rec.projectId,
            lastSyncedAt: new Date().toISOString(),
          });
          if (calendarLoaded) {
            setCalendarEvents((prev) =>
              [
                ...prev.filter((e) => e.id !== created.id),
                { ...created, calendarId: targetId, calendarSummary: targetName },
              ].sort((a, b) =>
                (a.start.dateTime || a.start.date || '').localeCompare(
                  b.start.dateTime || b.start.date || ''
                )
              )
            );
          }
          notify(`Evento "${rec.title}" criado no Google Calendar.`, 'ok');
        } catch (err) {
          handleApiError(err, 'Não foi possível criar o evento no Google Calendar.');
        } finally {
          setBusyAction(null);
        }
      },
    });
  };

  const requestUpdateRemoteCalendarEvent = (rec: KnowledgeRecord, ref: ExternalRef) => {
    if (isCalendarExportBlocked(rec)) {
      notify('Registros marcados como Sensível não podem ser enviados ao Google Calendar.', 'alert');
      return;
    }
    if (!requireAccessToken()) return;
    const calendarId = eventCalendarById[ref.externalId] || 'primary';
    const timingText = formatTimingSummary(rec.scheduledDate || toYmd(), rec.scheduledTime);
    setPendingConfirm({
      title: 'Atualizar evento no Google Calendar',
      description: `Confirmar a atualização do evento vinculado no Google Calendar para "${rec.title}" (${timingText})?`,
      confirmLabel: 'Atualizar no Calendar',
      onConfirm: async () => {
        const token = requireAccessToken();
        if (!token) return;
        setBusyAction(`update-rec-${rec.id}`);
        try {
          const payload = buildGoogleCalendarEventPayload(rec);
          const updated = await updateGoogleCalendarEvent(token, ref.externalId, payload, calendarId);
          const timing = parseGoogleCalendarTiming(updated);
          await saveExternalRef({
            ...ref,
            title: updated.summary || rec.title,
            url: sanitizeExternalUrl(updated.htmlLink) ?? ref.url,
            eventStart: updated.start.dateTime || updated.start.date,
            eventEnd: updated.end.dateTime || updated.end.date,
            allDay: timing.allDay,
            etag: updated.etag,
            projectId: rec.projectId,
            lastSyncedAt: new Date().toISOString(),
          });
          if (calendarLoaded) {
            setCalendarEvents((prev) =>
              prev.map((e) => (e.id === updated.id ? { ...e, ...updated } : e))
            );
          }
          notify(`Evento "${rec.title}" atualizado no Google Calendar.`, 'ok');
        } catch (err) {
          handleApiError(err, 'Não foi possível atualizar o evento no Google Calendar.');
        } finally {
          setBusyAction(null);
        }
      },
    });
  };

  const requestDeleteRemoteCalendarEvent = (rec: KnowledgeRecord, ref: ExternalRef) => {
    if (!requireAccessToken()) return;
    const calendarId = eventCalendarById[ref.externalId] || 'primary';
    setPendingConfirm({
      title: 'Remover evento do Google Calendar',
      description: `Esta ação apagará o evento "${ref.title}" do Google Calendar e removerá o vínculo. O compromisso salvo no Anotaí será mantido intacto.`,
      confirmLabel: 'Remover do Calendar',
      destructive: true,
      onConfirm: async () => {
        const token = requireAccessToken();
        if (!token) return;
        setBusyAction(`del-rec-${rec.id}`);
        try {
          await deleteGoogleCalendarEvent(token, ref.externalId, calendarId);
          await deleteExternalRef(ref.id);
          setCalendarEvents((prev) => prev.filter((e) => e.id !== ref.externalId));
          notify('Evento removido do Google Calendar; cópia local mantida.', 'ok');
        } catch (err) {
          handleApiError(err, 'Não foi possível remover o evento do Google Calendar.');
        } finally {
          setBusyAction(null);
        }
      },
    });
  };

  const requestUnlinkLocalRef = (ref: ExternalRef) => {
    const providerNote =
      ref.provider === 'google_drive'
        ? 'O arquivo original no Google Drive NÃO será apagado.'
        : ref.provider === 'gmail'
          ? 'A mensagem original no Gmail NÃO será apagada.'
          : 'O evento original no Google Calendar NÃO será apagado.';
    setPendingConfirm({
      title: 'Desvincular referência local',
      description: `Remover o vínculo "${ref.title}" do Anotaí? ${providerNote} Os registros locais já criados permanecem intactos.`,
      confirmLabel: 'Desvincular',
      onConfirm: async () => {
        await deleteExternalRef(ref.id);
        notify('Referência local desvinculada.', 'neutral');
      },
    });
  };

  // -------------------------------------------------------------------------
  // Google Drive selective Picker handler
  // -------------------------------------------------------------------------

  const handleOpenDrivePicker = async () => {
    const token = requireAccessToken();
    if (!token) return;
    setDrivePicking(true);
    try {
      const picked = await openGoogleDrivePicker(token);
      if (picked.length === 0) return;

      const chosenProject = driveProjectId || null;
      const chosenAreaIds = driveAreaId
        ? [driveAreaId]
        : chosenProject
          ? projects.find((p) => p.id === chosenProject)?.areaIds ?? []
          : [];

      for (const file of picked) {
        const safeUrl =
          sanitizeExternalUrl(file.url) ??
          `https://drive.google.com/file/d/${encodeURIComponent(file.id)}/view`;
        const mimeLabel = formatDriveMimeLabel(file.mimeType);
        const existingRef = driveRefs.find((r) => r.externalId === file.id);
        let linkedRecordId: string | null = existingRef?.recordId ?? null;

        if (driveCreateNote && !linkedRecordId) {
          const details = [
            `Tipo: ${mimeLabel}`,
            file.sizeBytes ? `Tamanho: ${formatBytes(file.sizeBytes)}` : null,
            'Referência vinculada seletivamente pelo Google Drive (arquivo mantido na origem, sem duplicação local).',
          ]
            .filter(Boolean)
            .join('\n');

          const rec = await createRecord({
            recordType: 'referencia',
            title: file.name,
            content: details,
            areaIds: chosenAreaIds,
            projectId: chosenProject,
            sourceUrl: safeUrl,
            sourceLabel: `Google Drive · ${mimeLabel}`,
            tags: [{ label: 'google-drive', dimension: 'origem' }],
          });
          linkedRecordId = rec.id;
        }

        await saveExternalRef({
          provider: 'google_drive',
          externalId: file.id,
          title: file.name,
          subtitle: mimeLabel,
          url: safeUrl,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
          recordId: linkedRecordId,
          projectId: chosenProject,
          lastSyncedAt: new Date().toISOString(),
        });
      }

      notify(
        `${picked.length} ${picked.length === 1 ? 'item vinculado' : 'itens vinculados'} do Google Drive.`,
        'ok'
      );
    } catch (err) {
      handleApiError(err, 'Não foi possível abrir o seletor do Google Drive.');
    } finally {
      setDrivePicking(false);
    }
  };

  // -------------------------------------------------------------------------
  // Gmail manual search & capture handlers
  // -------------------------------------------------------------------------

  const executeGmailSearch = async (queryText: string) => {
    const token = requireAccessToken();
    if (!token) return;
    setGmailSearching(true);
    setGmailSelectedId(null);
    setGmailSelectedFull(null);
    setGmailCheckedDates({});
    try {
      const results = await searchGmailMessagesManual(token, queryText, 12);
      setGmailResults(results);
      setGmailSearched(true);
      if (results.length === 0) {
        notify('Nenhuma mensagem encontrada para esta busca.', 'neutral');
      }
    } catch (err) {
      handleApiError(err, 'Falha ao buscar mensagens no Gmail.');
    } finally {
      setGmailSearching(false);
    }
  };

  const handleGmailSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void executeGmailSearch(gmailQuery);
  };

  const handleSelectGmailMessage = async (msg: GmailMessageParsed) => {
    const token = requireAccessToken();
    if (!token) return;
    setGmailSelectedId(msg.id);
    setGmailLoadingMessage(true);
    setGmailCheckedDates({});
    try {
      const full = await fetchGmailMessageFull(token, msg.id);
      setGmailSelectedFull(full);
      const initialChecks: Record<string, boolean> = {};
      for (const hit of full.extractedDates) {
        initialChecks[hit.ymd] = false;
      }
      setGmailCheckedDates(initialChecks);
    } catch (err) {
      handleApiError(err, 'Não foi possível carregar o conteúdo desta mensagem.');
    } finally {
      setGmailLoadingMessage(false);
    }
  };

  const handleSaveGmailMessage = async () => {
    if (!gmailSelectedFull) return;
    setGmailSaving(true);
    try {
      const chosenProject = gmailProjectId || null;
      const chosenAreaIds = gmailAreaId
        ? [gmailAreaId]
        : chosenProject
          ? projects.find((p) => p.id === chosenProject)?.areaIds ?? []
          : [];
      const headerBlock = [
        `De: ${gmailSelectedFull.from}`,
        `Recebido em: ${formatDateTime(gmailSelectedFull.dateIso)}`,
        '',
        gmailSelectedFull.bodyText,
      ].join('\n');

      const mainRecord = await createRecord({
        recordType: gmailTargetType,
        title: gmailSelectedFull.subject,
        content: headerBlock,
        areaIds: chosenAreaIds,
        projectId: chosenProject,
        sourceUrl: sanitizeExternalUrl(gmailSelectedFull.webUrl) ?? '',
        sourceLabel: 'Gmail',
        tags: [{ label: 'gmail', dimension: 'origem' }],
      });

      const selectedDates = gmailSelectedFull.extractedDates.filter(
        (hit) => gmailCheckedDates[hit.ymd]
      );

      for (const hit of selectedDates) {
        await createRecord({
          recordType: 'tarefa',
          title: `${gmailSelectedFull.subject} (${formatShortDate(hit.ymd)})`,
          content: `Data extraída do e-mail de ${gmailSelectedFull.from} (trecho: "${hit.matchedText}").\n\nRegistro principal: ${mainRecord.title}`,
          areaIds: chosenAreaIds,
          projectId: chosenProject,
          isFlexible: gmailDateRecordType === 'acao',
          scheduledDate: hit.ymd,
          sourceUrl: sanitizeExternalUrl(gmailSelectedFull.webUrl) ?? '',
          sourceLabel: 'Gmail · data extraída',
          tags: [{ label: 'gmail', dimension: 'origem' }],
        });
      }

      await saveExternalRef({
        provider: 'gmail',
        externalId: gmailSelectedFull.id,
        title: gmailSelectedFull.subject,
        subtitle: gmailSelectedFull.from,
        url: sanitizeExternalUrl(gmailSelectedFull.webUrl),
        sender: gmailSelectedFull.from,
        receivedAt: gmailSelectedFull.dateIso,
        extractedDates: gmailSelectedFull.extractedDates.map((h) => h.ymd),
        recordId: mainRecord.id,
        projectId: chosenProject,
        lastSyncedAt: new Date().toISOString(),
      });

      const extraText =
        selectedDates.length > 0
          ? ` + ${selectedDates.length} ${
              selectedDates.length === 1 ? 'data adicionada' : 'datas adicionadas'
            } à rotina.`
          : '.';
      notify(
        `Mensagem salva em ${RECORD_TYPE_LABELS[gmailTargetType]}${extraText}`,
        'ok'
      );
    } finally {
      setGmailSaving(false);
    }
  };

  const tabs: Array<{
    id: IntegrationsTabId;
    label: string;
    shortLabel: string;
    icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
    count: number;
  }> = [
    {
      id: 'calendar',
      label: 'Google Calendar',
      shortLabel: 'Calendar',
      icon: Calendar,
      count: calendarRefs.length,
    },
    {
      id: 'drive',
      label: 'Google Drive',
      shortLabel: 'Drive',
      icon: HardDrive,
      count: driveRefs.length,
    },
    {
      id: 'gmail',
      label: 'Gmail',
      shortLabel: 'Gmail',
      icon: Mail,
      count: gmailRefs.length,
    },
  ];

  return (
    <div className="space-y-8">
      {/* Page header */}
      <header className="space-y-2">
        <h1 className="font-display inline-block text-2xl font-semibold tracking-tight text-[var(--foreground)] sm:text-3xl">
          Integrações Google
        </h1>
        <p className="max-w-2xl text-sm leading-relaxed text-[var(--muted)]">
          Google Calendar, Drive seletivo e Gmail sob demanda. A conexão é opcional — o uso local e
          offline do Anotaí continua totalmente independente.
        </p>
      </header>

      {/* Connection card */}
      <section className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
        <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 text-xs font-medium text-[var(--muted)]">
              <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
              <span>Conexão opcional · menor privilégio</span>
            </div>
            {isGoogleConnected && googleUser ? (
              <div className="space-y-0.5">
                <p className="truncate text-sm font-semibold text-[var(--foreground)]">
                  {googleUser.displayName}
                  {googleUser.email && googleUser.displayName !== googleUser.email
                    ? ` · ${googleUser.email}`
                    : ''}
                </p>
                <p className="text-xs text-[var(--status-ok)]">
                  Sessão contínua ativa · renovação automática antes de expirar
                </p>
              </div>
            ) : (
              <div className="space-y-0.5">
                <p className="text-sm font-semibold text-[var(--foreground)]">
                  {hasWorkspaceSession && googleRememberedEmail
                    ? silentRefreshBlocked
                      ? `Reconexão necessária · ${googleRememberedEmail}`
                      : `Sessão em espera · ${googleRememberedEmail}`
                    : 'Nenhuma conta Google conectada'}
                </p>
                <p className="text-xs text-[var(--muted)]">
                  {!isOnline
                    ? 'Você está offline. Conecte-se à internet para sincronizar; seus vínculos salvos continuam visíveis abaixo.'
                    : hasWorkspaceSession && silentRefreshBlocked
                      ? 'O navegador bloqueou a renovação automática de sessão (comum no Safari iOS). Reconecte manualmente para continuar sincronizando.'
                      : hasWorkspaceSession && silentRefreshLoading
                        ? 'Renovando autorização em segundo plano...'
                        : hasWorkspaceSession && googleRememberedEmail
                          ? 'A sessão será renovada automaticamente assim que estiver ativa.'
                          : 'Conecte apenas quando quiser importar eventos, vincular arquivos do Drive ou capturar um e-mail específico.'}
                </p>
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            {isGoogleConnected ? (
              <button
                type="button"
                onClick={handleDisconnectClick}
                className="inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap rounded-lg border border-[var(--border)] px-3.5 py-2 text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
              >
                <LogOut className="h-4 w-4 text-[var(--muted)]" strokeWidth={1.75} />
                <span>Desconectar</span>
              </button>
            ) : !hasWorkspaceSession || silentRefreshBlocked ? (
              <GoogleSignInButton
                onClick={() => void connectGoogleWorkspace()}
                disabled={!isOnline}
                loading={googleAuthLoading}
                label={hasWorkspaceSession ? 'Reconectar com o Google' : 'Conectar com o Google'}
              />
            ) : (
              <span className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2 text-xs font-medium text-[var(--muted)]">
                <Loader2 className={`h-3.5 w-3.5 ${silentRefreshLoading ? 'animate-spin' : ''}`} />
                <span>{silentRefreshLoading ? 'Renovando sessão...' : 'Aguardando rede'}</span>
              </span>
            )}
          </div>
        </div>

        {/* Inline privacy boundaries strip — zero pills, hairline dividers */}
        <div className="grid grid-cols-1 divide-y divide-[var(--border)] border-t border-[var(--border)] bg-[var(--surface-subtle)]/55 text-xs text-[var(--muted)] md:grid-cols-3 md:divide-x md:divide-y-0">
          <div className="flex items-start gap-2.5 px-5 py-3">
            <Calendar className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
            <span>
              <strong className="font-medium text-[var(--foreground)]">Calendar</strong> ·
              Confirmação obrigatória em toda alteração; itens Sensível bloqueados.
            </span>
          </div>
          <div className="flex items-start gap-2.5 px-5 py-3">
            <HardDrive className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
            <span>
              <strong className="font-medium text-[var(--foreground)]">Drive</strong> · Acesso
              restrito apenas aos arquivos escolhidos no seletor oficial.
            </span>
          </div>
          <div className="flex items-start gap-2.5 px-5 py-3">
            <Mail className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
            <span>
              <strong className="font-medium text-[var(--foreground)]">Gmail</strong> · Somente
              busca manual sob demanda; zero varredura automática.
            </span>
          </div>
        </div>
      </section>

      {inlineError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-lg border border-[var(--status-alert)]/35 bg-[var(--status-alert-soft)] px-4 py-3 text-xs text-[var(--status-alert)]"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>{inlineError}</span>
          </div>
          <button
            type="button"
            onClick={() => setInlineError(null)}
            className="shrink-0 font-medium underline underline-offset-2 hover:opacity-80"
          >
            Dispensar
          </button>
        </div>
      )}

      {/* Underline Tab Switcher */}
      <div
        role="tablist"
        aria-label="Serviços do Google"
        className="flex items-center gap-4 overflow-x-auto border-b border-[var(--border)] sm:gap-6"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = integrationsTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setIntegrationsTab(tab.id);
                setInlineError(null);
              }}
              className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 pb-2.5 pt-1 text-sm font-medium transition-colors sm:gap-2 ${
                active
                  ? 'border-[var(--accent)] text-[var(--foreground)]'
                  : 'border-transparent text-[var(--muted)] hover:text-[var(--foreground)]'
              }`}
            >
              <Icon
                className={`h-4 w-4 ${active ? 'text-[var(--accent)]' : 'text-[var(--muted-soft)]'}`}
                strokeWidth={1.75}
              />
              <span className="sm:hidden">{tab.shortLabel}</span>
              <span className="hidden sm:inline">{tab.label}</span>
              <span className="font-mono-tabular text-xs text-[var(--muted-soft)]">
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* ================================================================= */}
      {/* TAB 1: GOOGLE CALENDAR                                            */}
      {/* ================================================================= */}
      {integrationsTab === 'calendar' && (
        <div role="tabpanel" className="space-y-8">
          {/* Controls bar */}
          <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:flex-1">
                <label className="block space-y-1 text-xs text-[var(--muted)]">
                  <span>Período da agenda</span>
                  <select
                    value={calendarWindow}
                    onChange={(e) => setCalendarWindow(e.target.value as CalendarWindowKey)}
                    className="h-10 w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 text-sm text-[var(--foreground)]"
                  >
                    {(Object.keys(CALENDAR_WINDOWS) as CalendarWindowKey[]).map((key) => (
                      <option key={key} value={key}>
                        {CALENDAR_WINDOWS[key].label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1 text-xs text-[var(--muted)]">
                  <span>Área padrão ao importar</span>
                  <select
                    value={calendarImportAreaId}
                    onChange={(e) => setCalendarImportAreaId(e.target.value)}
                    className="h-10 w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 text-sm text-[var(--foreground)]"
                  >
                    <option value="">Sem área fixa</option>
                    {activeAreas.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1 text-xs text-[var(--muted)]">
                  <span>Projeto padrão ao importar</span>
                  <select
                    value={calendarImportProjectId}
                    onChange={(e) => setCalendarImportProjectId(e.target.value)}
                    className="h-10 w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 text-sm text-[var(--foreground)]"
                  >
                    <option value="">Sem projeto</option>
                    {activeProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <button
                type="button"
                onClick={() => void handleLoadCalendarEvents()}
                disabled={!isGoogleConnected || !isOnline || calendarLoading}
                className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {calendarLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
                ) : (
                  <RefreshCw className="h-4 w-4" strokeWidth={1.75} />
                )}
                <span>{calendarLoaded ? 'Atualizar eventos' : 'Carregar eventos'}</span>
              </button>
            </div>
          </section>

          <GoogleCalendarSelector />

          {/* Detected Calendar conflicts — never silently overwritten */}
          {calendarConflicts.length > 0 && (
            <section className="space-y-3 rounded-xl border border-[var(--status-warn)]/45 bg-[var(--status-warn-soft)]/50 p-5">
              <div className="flex items-center gap-2">
                <AlertTriangle
                  className="h-4 w-4 text-[var(--status-warn)]"
                  strokeWidth={1.75}
                />
                <h2 className="font-display text-base font-semibold text-[var(--foreground)]">
                  Diferenças encontradas ({calendarConflicts.length})
                </h2>
              </div>
              <p className="text-xs text-[var(--muted)]">
                Nenhuma alteração foi sobrescrita automaticamente. Escolha qual versão manter para
                cada compromisso vinculado.
              </p>

              <div className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--surface)]">
                {calendarConflicts.map(
                  ({ ref, localRecord, remoteEvent, changedFields, remoteDate, remoteTime }) => (
                    <div key={ref.id} className="space-y-3 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
                        <span className="font-medium text-[var(--status-warn)]">
                          Campos diferentes:{' '}
                          {changedFields.map((f) => CONFLICT_FIELD_LABELS[f]).join(' · ')}
                        </span>
                        <button
                          type="button"
                          onClick={() => setOpenRecordId(localRecord.id)}
                          className="text-[var(--accent)] hover:underline"
                        >
                          Abrir registro
                        </button>
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="rounded-lg border border-[var(--border)] bg-[var(--background)] p-3">
                          <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--muted-soft)]">
                            No Anotaí
                          </p>
                          <p className="mt-1 text-sm font-medium text-[var(--foreground)]">
                            {localRecord.title}
                          </p>
                          <p className="font-mono-tabular mt-0.5 text-xs text-[var(--muted)]">
                            {formatTimingSummary(
                              localRecord.scheduledDate,
                              localRecord.scheduledTime
                            )}
                          </p>
                        </div>
                        <div className="rounded-lg border border-[var(--border)] bg-[var(--background)] p-3">
                          <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--muted-soft)]">
                            No Google Calendar
                          </p>
                          <p className="mt-1 text-sm font-medium text-[var(--foreground)]">
                            {remoteEvent.summary || '(Sem título)'}
                          </p>
                          <p className="font-mono-tabular mt-0.5 text-xs text-[var(--muted)]">
                            {formatTimingSummary(remoteDate, remoteTime)}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={busyAction === `pull-ev-${remoteEvent.id}`}
                          onClick={() =>
                            void handleApplyRemoteCalendarConflict(ref, localRecord, remoteEvent)
                          }
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-50"
                        >
                          <span>Usar versão do Calendar</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyAction === `update-rec-${localRecord.id}`}
                          onClick={() => requestUpdateRemoteCalendarEvent(localRecord, ref)}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
                        >
                          <Upload className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>Atualizar no Calendar</span>
                        </button>
                      </div>
                    </div>
                  )
                )}
              </div>
            </section>
          )}

          {/* Remote events list */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display inline-block text-lg font-semibold text-[var(--foreground)]">
                Eventos das agendas selecionadas
              </h2>
              {calendarLoaded && calendarEvents.length > 0 && (
                <span className="font-mono-tabular text-xs text-[var(--muted)]">
                  {calendarEvents.length}{' '}
                  {calendarEvents.length === 1 ? 'evento unificado' : 'eventos unificados'}
                </span>
              )}
            </div>

            {!isOnline ? (
              <div className="flex items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-6 text-sm text-[var(--muted)]">
                <WifiOff className="h-4 w-4 shrink-0 text-[var(--muted-soft)]" strokeWidth={1.75} />
                <span>Sem conexão com a internet. Os vínculos já salvos aparecem abaixo.</span>
              </div>
            ) : !isGoogleConnected ? (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-6 text-sm text-[var(--muted)]">
                Conecte sua conta Google acima para listar suas agendas e consultar eventos.
              </div>
            ) : !calendarLoaded ? (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-6 text-sm text-[var(--muted)]">
                Marque as agendas desejadas acima e clique em{' '}
                <strong className="font-medium text-[var(--foreground)]">Carregar eventos</strong>{' '}
                para consultar a janela selecionada.
              </div>
            ) : calendarEvents.length === 0 ? (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-6 text-sm text-[var(--muted)]">
                Nenhum evento encontrado neste período ({CALENDAR_WINDOWS[calendarWindow].label}) nas agendas marcadas.
              </div>
            ) : (
              <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                {calendarEvents.map((ev) => {
                  const timing = parseGoogleCalendarTiming(ev);
                  const existingRef = calendarRefByExternalId.get(ev.id);
                  const safeUrl = sanitizeExternalUrl(ev.htmlLink);
                  const isBusy = busyAction === `import-ev-${ev.id}`;
                  return (
                    <div
                      key={`${ev.calendarId ?? 'primary'}::${ev.id}`}
                      className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="truncate text-sm font-medium text-[var(--foreground)]">
                          {ev.summary || '(Sem título)'}
                        </p>
                        <p className="font-mono-tabular flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[var(--muted)]">
                          {ev.calendarSummary && (
                            <span className="inline-flex items-center gap-1.5 font-sans font-medium text-[var(--foreground)]/80">
                              <span
                                className="h-2 w-2 shrink-0 rounded-full"
                                style={{
                                  backgroundColor: ev.calendarBackgroundColor || 'var(--accent)',
                                }}
                                aria-hidden="true"
                              />
                              <span>{ev.calendarSummary}</span>
                              <span className="text-[var(--muted)]">·</span>
                            </span>
                          )}
                          <span>{formatShortDate(timing.scheduledDate)}</span>
                          {timing.allDay
                            ? ' · Dia inteiro'
                            : timing.scheduledTime
                              ? ` · ${timing.scheduledTime}${timing.endTime ? `–${timing.endTime}` : ''}`
                              : ''}
                          {ev.location ? ` · ${ev.location}` : ''}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        {safeUrl && (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                          >
                            <span>Abrir</span>
                            <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </a>
                        )}
                        {existingRef ? (
                          existingRef.recordId ? (
                            <button
                              type="button"
                              onClick={() => setOpenRecordId(existingRef.recordId)}
                              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1 text-xs font-medium text-[var(--status-ok)] transition-colors hover:bg-[var(--surface-subtle)]"
                            >
                              <Check className="h-3.5 w-3.5" strokeWidth={2} />
                              <span>Vinculado · abrir</span>
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs text-[var(--status-ok)]">
                              <Check className="h-3.5 w-3.5" strokeWidth={2} />
                              Vinculado
                            </span>
                          )
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleImportCalendarEvent(ev)}
                            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
                            ) : (
                              <Calendar className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                            )}
                            <span>Importar como compromisso</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Local commitments two-way export */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display inline-block text-lg font-semibold text-[var(--foreground)]">
                  Seus compromissos locais
                </h2>
                <p className="text-xs text-[var(--muted)]">
                  Toda criação, edição ou remoção na agenda exige sua confirmação
                </p>
              </div>
              {writableCalendars.length > 1 && (
                <label className="flex items-center gap-2 text-xs text-[var(--muted)]">
                  <span>Agenda de destino:</span>
                  <select
                    value={effectiveWriteCalendarId}
                    onChange={(e) => setTargetWriteCalendarId(e.target.value)}
                    className="h-9 rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 text-xs text-[var(--foreground)]"
                  >
                    {writableCalendars.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.summary}
                        {c.primary ? ' (Principal)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {localCommitments.length === 0 ? (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-6 text-sm text-[var(--muted)]">
                Nenhum compromisso com horário fixo ativo no Anotaí. Crie tarefas fixas em
                Tarefas e hábitos ou pela Captura rápida.
              </div>
            ) : (
              <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                {localCommitments.map((rec) => {
                  const blocked = isCalendarExportBlocked(rec);
                  const linkedRef = calendarRefByRecordId.get(rec.id);
                  const projectName = rec.projectId ? projectNameById.get(rec.projectId) : null;
                  const busy =
                    busyAction === `push-rec-${rec.id}` ||
                    busyAction === `update-rec-${rec.id}` ||
                    busyAction === `del-rec-${rec.id}`;
                  return (
                    <div
                      key={rec.id}
                      className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <button
                          type="button"
                          onClick={() => setOpenRecordId(rec.id)}
                          className="block max-w-full truncate text-left text-sm font-medium text-[var(--foreground)] hover:text-[var(--accent)]"
                        >
                          {rec.title}
                        </button>
                        <p className="font-mono-tabular text-xs text-[var(--muted)]">
                          {formatTimingSummary(rec.scheduledDate, rec.scheduledTime)}
                          {projectName ? ` · ${projectName}` : ''}
                          {linkedRef ? ' · Sincronizado com Calendar' : ''}
                        </p>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        {blocked ? (
                          <span className="inline-flex items-center gap-1.5 text-xs text-[var(--muted)]">
                            <Lock className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                            <span>Bloqueado por privacidade (Sensível)</span>
                          </span>
                        ) : linkedRef ? (
                          <>
                            <button
                              type="button"
                              disabled={!isGoogleConnected || !isOnline || busy}
                              onClick={() => requestUpdateRemoteCalendarEvent(rec, linkedRef)}
                              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              <Upload className="h-3.5 w-3.5" strokeWidth={1.75} />
                              <span>Atualizar no Calendar</span>
                            </button>
                            <button
                              type="button"
                              disabled={!isGoogleConnected || !isOnline || busy}
                              onClick={() => requestDeleteRemoteCalendarEvent(rec, linkedRef)}
                              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs font-medium text-[var(--status-alert)] transition-colors hover:bg-[var(--status-alert-soft)] disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                              <span>Remover do Calendar</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => requestUnlinkLocalRef(linkedRef)}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-md px-2 py-1 text-xs text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                              title="Desvincular somente no Anotaí"
                            >
                              <Unlink className="h-3.5 w-3.5" strokeWidth={1.75} />
                              <span>Desvincular</span>
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={!isGoogleConnected || !isOnline || busy}
                            onClick={() => requestPushNewCalendarEvent(rec)}
                            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {busy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
                            ) : (
                              <Upload className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                            )}
                            <span>Enviar ao Calendar</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Saved local Calendar references (always accessible offline) */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display inline-block text-lg font-semibold text-[var(--foreground)]">
                Vínculos salvos localmente
              </h2>
              <span className="font-mono-tabular text-xs text-[var(--muted)]">
                {calendarRefs.length}{' '}
                {calendarRefs.length === 1 ? 'referência' : 'referências'} · disponível offline
              </span>
            </div>

            {calendarRefs.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[var(--border)] px-5 py-5 text-sm text-[var(--muted)]">
                Nenhum evento do Google Calendar vinculado ainda.
              </p>
            ) : (
              <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                {calendarRefs.map((ref) => {
                  const safeUrl = sanitizeExternalUrl(ref.url);
                  const projectName = ref.projectId ? projectNameById.get(ref.projectId) : null;
                  return (
                    <div
                      key={ref.id}
                      className="flex flex-col gap-2.5 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="truncate text-sm font-medium text-[var(--foreground)]">
                          {ref.title}
                        </p>
                        <p className="font-mono-tabular text-xs text-[var(--muted)]">
                          {ref.eventStart ? formatShortDate(ref.eventStart) : 'Data externa'}
                          {projectName ? ` · ${projectName}` : ''}
                          {` · Sincronizado ${formatDateTime(ref.lastSyncedAt)}`}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        {ref.recordId && (
                          <button
                            type="button"
                            onClick={() => setOpenRecordId(ref.recordId)}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                          >
                            <span>Abrir registro</span>
                          </button>
                        )}
                        {safeUrl && (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-md px-2 py-1 text-xs text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                          >
                            <span>Abrir</span>
                            <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => requestUnlinkLocalRef(ref)}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-md px-2 py-1 text-xs text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--status-alert)]"
                        >
                          <Unlink className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>Desvincular</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: GOOGLE DRIVE (SELETIVO VIA PICKER)                         */}
      {/* ================================================================= */}
      {integrationsTab === 'drive' && (
        <div role="tabpanel" className="space-y-8">
          <section className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <div className="space-y-1">
              <h2 className="font-display inline-block text-lg font-semibold text-[var(--foreground)]">
                Seletor seletivo do Google Drive
              </h2>
              <p className="text-xs leading-relaxed text-[var(--muted)]">
                O Anotaí acessa apenas os arquivos e pastas que você selecionar explicitamente.
                Nenhum arquivo pesado é duplicado no banco local — salvamos apenas a referência e o
                link direto.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1 text-xs text-[var(--muted)]">
                <span>Vincular ao projeto (opcional)</span>
                <select
                  value={driveProjectId}
                  onChange={(e) => setDriveProjectId(e.target.value)}
                  className="h-10 w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 text-sm text-[var(--foreground)]"
                >
                  <option value="">Sem projeto</option>
                  {activeProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1 text-xs text-[var(--muted)]">
                <span>Área (opcional)</span>
                <select
                  value={driveAreaId}
                  onChange={(e) => setDriveAreaId(e.target.value)}
                  className="h-10 w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 text-sm text-[var(--foreground)]"
                >
                  <option value="">Sem área fixa</option>
                  {activeAreas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
              <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm text-[var(--foreground)]">
                <input
                  type="checkbox"
                  checked={driveCreateNote}
                  onChange={(e) => setDriveCreateNote(e.target.checked)}
                  className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--accent)]"
                />
                <span>Criar também nota de referência na Biblioteca</span>
              </label>

              <button
                type="button"
                onClick={() => void handleOpenDrivePicker()}
                disabled={!isGoogleConnected || !isOnline || drivePicking}
                className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {drivePicking ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
                ) : (
                  <FolderOpen className="h-4 w-4" strokeWidth={1.75} />
                )}
                <span>Selecionar arquivos no Drive</span>
              </button>
            </div>
          </section>

          {/* Linked Drive references — always visible offline */}
          <section className="space-y-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h2 className="font-display inline-block text-lg font-semibold text-[var(--foreground)]">
                  Arquivos e pastas vinculados
                </h2>
                <p className="font-mono-tabular mt-0.5 text-xs text-[var(--muted)]">
                  {filteredDriveRefs.length} de {driveRefs.length} · referências salvas offline
                </p>
              </div>
              {driveRefs.length > 0 && (
                <select
                  aria-label="Filtrar arquivos do Drive por projeto"
                  value={driveFilterProjectId}
                  onChange={(e) => setDriveFilterProjectId(e.target.value)}
                  className="h-9 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-xs text-[var(--foreground)]"
                >
                  <option value="">Todos os projetos</option>
                  <option value="__none__">Sem projeto</option>
                  {activeProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {filteredDriveRefs.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border)] px-5 py-7 text-sm text-[var(--muted)]">
                {driveRefs.length === 0
                  ? 'Nenhum arquivo do Google Drive vinculado. Conecte sua conta e use o seletor oficial para escolher apenas o que interessa.'
                  : 'Nenhum arquivo vinculado corresponde ao projeto filtrado.'}
              </div>
            ) : (
              <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                {filteredDriveRefs.map((ref) => {
                  const safeUrl = sanitizeExternalUrl(ref.url);
                  const mimeLabel = ref.subtitle || formatDriveMimeLabel(ref.mimeType);
                  const projectName = ref.projectId ? projectNameById.get(ref.projectId) : null;
                  return (
                    <div
                      key={ref.id}
                      className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <FileText
                          className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]"
                          strokeWidth={1.75}
                        />
                        <div className="min-w-0 space-y-0.5">
                          <p className="truncate text-sm font-medium text-[var(--foreground)]">
                            {ref.title}
                          </p>
                          <p className="font-mono-tabular text-xs text-[var(--muted)]">
                            {mimeLabel}
                            {ref.sizeBytes ? ` · ${formatBytes(ref.sizeBytes)}` : ''}
                            {projectName ? ` · ${projectName}` : ''}
                            {` · ${formatShortDate(ref.updatedAt)}`}
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        {ref.projectId && projectName && (
                          <button
                            type="button"
                            onClick={() => openProjectWorkspace(ref.projectId!)}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-md px-2 py-1 text-xs text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                          >
                            <span>Projeto</span>
                            <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </button>
                        )}
                        {ref.recordId && (
                          <button
                            type="button"
                            onClick={() => setOpenRecordId(ref.recordId)}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                          >
                            <span>Abrir registro</span>
                          </button>
                        )}
                        {safeUrl && (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                          >
                            <span>Abrir no Drive</span>
                            <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => requestUnlinkLocalRef(ref)}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-md px-2 py-1 text-xs text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--status-alert)]"
                        >
                          <Unlink className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>Desvincular</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 3: GMAIL (CAPTURA MANUAL SOB DEMANDA)                         */}
      {/* ================================================================= */}
      {integrationsTab === 'gmail' && (
        <div role="tabpanel" className="space-y-8">
          <section className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <div className="space-y-1">
              <h2 className="font-display inline-block text-lg font-semibold text-[var(--foreground)]">
                Busca manual no Gmail
              </h2>
              <p className="text-xs leading-relaxed text-[var(--muted)]">
                A caixa de entrada nunca é varrida automaticamente. Pesquise uma mensagem específica
                e decida o que salvar no Anotaí em texto simples seguro.
              </p>
            </div>

            <form
              onSubmit={handleGmailSearchSubmit}
              className="flex flex-col gap-2.5 sm:flex-row sm:items-center"
            >
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted-soft)]"
                  strokeWidth={1.75}
                />
                <input
                  type="text"
                  value={gmailQuery}
                  onChange={(e) => setGmailQuery(e.target.value)}
                  placeholder='Ex.: from:camaraavare, "audiência pública", newer_than:30d'
                  aria-label="Buscar mensagens no Gmail"
                  className="h-10 w-full rounded-lg border border-[var(--border)] bg-[var(--background)] pl-9 pr-3 text-sm text-[var(--foreground)] placeholder:text-[var(--muted-soft)]"
                />
              </div>
              <button
                type="submit"
                disabled={!isGoogleConnected || !isOnline || gmailSearching}
                className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {gmailSearching ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
                ) : (
                  <Search className="h-4 w-4" strokeWidth={1.75} />
                )}
                <span>Buscar no Gmail</span>
              </button>
            </form>

            {/* Plain-text query examples (zero pills) */}
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--muted-soft)]">
              <span>Exemplos:</span>
              {GMAIL_QUERY_HINTS.map((hint, idx) => (
                <React.Fragment key={hint}>
                  {idx > 0 && <span aria-hidden="true">·</span>}
                  <button
                    type="button"
                    onClick={() => setGmailQuery(hint)}
                    className="font-mono-tabular text-[var(--muted)] underline-offset-2 hover:text-[var(--accent)] hover:underline"
                  >
                    {hint}
                  </button>
                </React.Fragment>
              ))}
            </p>
          </section>

          {/* Search results & plain-text reader */}
          {!isGoogleConnected ? (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-6 text-sm text-[var(--muted)]">
              Conecte sua conta Google acima para pesquisar e capturar mensagens manualmente.
            </div>
          ) : gmailSearched ? (
            <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="space-y-2 lg:col-span-5">
                <h3 className="font-display inline-block text-base font-semibold text-[var(--foreground)]">
                  Resultados ({gmailResults.length})
                </h3>
                {gmailResults.length === 0 ? (
                  <p className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-5 text-sm text-[var(--muted)]">
                    Nenhuma mensagem encontrada para “{gmailQuery.trim() || 'todas'}”.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--border)] overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                    {gmailResults.map((msg) => {
                      const isSelected = gmailSelectedId === msg.id;
                      const alreadySaved = gmailRefByExternalId.has(msg.id);
                      return (
                        <button
                          key={msg.id}
                          type="button"
                          onClick={() => void handleSelectGmailMessage(msg)}
                          className={`block w-full px-4 py-3 text-left transition-colors ${
                            isSelected
                              ? 'bg-[var(--accent-soft)]/60'
                              : 'hover:bg-[var(--surface-subtle)]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="line-clamp-1 text-sm font-medium text-[var(--foreground)]">
                              {msg.subject}
                            </p>
                            {alreadySaved && (
                              <span className="shrink-0 text-[11px] font-medium text-[var(--status-ok)]">
                                Salvo
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 truncate text-xs text-[var(--muted)]">
                            {msg.from} ·{' '}
                            <span className="font-mono-tabular">
                              {formatDateTime(msg.dateIso)}
                            </span>
                          </p>
                          {msg.snippet && (
                            <p className="mt-1 line-clamp-2 text-xs text-[var(--muted-soft)]">
                              {msg.snippet}
                            </p>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="lg:col-span-7">
                {gmailLoadingMessage ? (
                  <div className="flex min-h-[240px] items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-sm text-[var(--muted)]">
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
                    <span>Carregando mensagem em texto simples...</span>
                  </div>
                ) : gmailSelectedFull ? (
                  <div className="space-y-5 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] pb-4">
                      <div className="min-w-0 space-y-1">
                        <h3 className="font-display text-base font-semibold text-[var(--foreground)]">
                          {gmailSelectedFull.subject}
                        </h3>
                        <p className="text-xs text-[var(--muted)]">
                          {gmailSelectedFull.from} ·{' '}
                          <span className="font-mono-tabular">
                            {formatDateTime(gmailSelectedFull.dateIso)}
                          </span>
                        </p>
                      </div>
                      {sanitizeExternalUrl(gmailSelectedFull.webUrl) && (
                        <a
                          href={sanitizeExternalUrl(gmailSelectedFull.webUrl)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                        >
                          <span>Abrir no Gmail</span>
                          <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </a>
                      )}
                    </div>

                    {/* Safe plain-text body (zero dangerouslySetInnerHTML) */}
                    <div className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-lg border border-[var(--border)] bg-[var(--background)] p-4 text-xs leading-relaxed text-[var(--foreground)]">
                      {gmailSelectedFull.bodyText || 'Mensagem sem conteúdo de texto.'}
                    </div>

                    {/* Extracted dates from Portuguese text */}
                    {gmailSelectedFull.extractedDates.length > 0 && (
                      <div className="space-y-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]/55 p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--foreground)]">
                            <Clock
                              className="h-3.5 w-3.5 text-[var(--accent)]"
                              strokeWidth={1.75}
                            />
                            <span>
                              Datas detectadas ({gmailSelectedFull.extractedDates.length})
                            </span>
                          </div>
                          <select
                            aria-label="Tipo de registro para datas selecionadas"
                            value={gmailDateRecordType}
                            onChange={(e) =>
                              setGmailDateRecordType(e.target.value as 'compromisso' | 'acao')
                            }
                            className="h-8 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs text-[var(--foreground)]"
                          >
                            <option value="compromisso">Criar como Compromisso</option>
                            <option value="acao">Criar como Ação flexível</option>
                          </select>
                        </div>
                        <div className="space-y-1.5">
                          {gmailSelectedFull.extractedDates.map((hit) => (
                            <label
                              key={hit.ymd}
                              className="flex cursor-pointer items-center gap-2.5 text-xs text-[var(--foreground)]"
                            >
                              <input
                                type="checkbox"
                                checked={Boolean(gmailCheckedDates[hit.ymd])}
                                onChange={(e) =>
                                  setGmailCheckedDates((prev) => ({
                                    ...prev,
                                    [hit.ymd]: e.target.checked,
                                  }))
                                }
                                className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--accent)]"
                              />
                              <span className="font-mono-tabular font-medium">
                                {formatShortDate(hit.ymd)}
                              </span>
                              <span className="text-[var(--muted)]">
                                · trecho “{hit.matchedText}”
                              </span>
                            </label>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Save destination */}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <label className="block space-y-1 text-xs text-[var(--muted)]">
                        <span>Salvar como</span>
                        <select
                          value={gmailTargetType}
                          onChange={(e) => setGmailTargetType(e.target.value as RecordType)}
                          className="h-10 w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 text-sm text-[var(--foreground)]"
                        >
                          {GMAIL_DESTINATION_TYPES.map((t) => (
                            <option key={t} value={t}>
                              {RECORD_TYPE_LABELS[t]}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="block space-y-1 text-xs text-[var(--muted)]">
                        <span>Área (opcional)</span>
                        <select
                          value={gmailAreaId}
                          onChange={(e) => setGmailAreaId(e.target.value)}
                          className="h-10 w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 text-sm text-[var(--foreground)]"
                        >
                          <option value="">Sem área</option>
                          {activeAreas.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="block space-y-1 text-xs text-[var(--muted)]">
                        <span>Projeto (opcional)</span>
                        <select
                          value={gmailProjectId}
                          onChange={(e) => setGmailProjectId(e.target.value)}
                          className="h-10 w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 text-sm text-[var(--foreground)]"
                        >
                          <option value="">Sem projeto</option>
                          {activeProjects.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={gmailSaving}
                        onClick={() => void handleSaveGmailMessage()}
                        className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
                      >
                        {gmailSaving ? (
                          <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
                        ) : (
                          <Check className="h-4 w-4" strokeWidth={2} />
                        )}
                        <span>Salvar no Anotaí</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex min-h-[200px] items-center justify-center rounded-xl border border-dashed border-[var(--border)] px-5 text-sm text-[var(--muted)]">
                    Selecione uma mensagem na lista para ler e salvar no Anotaí.
                  </div>
                )}
              </div>
            </section>
          ) : null}

          {/* Saved Gmail captures — always visible offline */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display inline-block text-lg font-semibold text-[var(--foreground)]">
                E-mails capturados
              </h2>
              <span className="font-mono-tabular text-xs text-[var(--muted)]">
                {gmailRefs.length} {gmailRefs.length === 1 ? 'mensagem' : 'mensagens'} · disponível
                offline
              </span>
            </div>

            {gmailRefs.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[var(--border)] px-5 py-6 text-sm text-[var(--muted)]">
                Nenhum e-mail capturado ainda. Quando precisar, pesquise uma mensagem específica e
                salve apenas o que for útil.
              </p>
            ) : (
              <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                {gmailRefs.map((ref) => {
                  const safeUrl = sanitizeExternalUrl(ref.url);
                  const projectName = ref.projectId ? projectNameById.get(ref.projectId) : null;
                  return (
                    <div
                      key={ref.id}
                      className="flex flex-col gap-2.5 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="truncate text-sm font-medium text-[var(--foreground)]">
                          {ref.title}
                        </p>
                        <p className="text-xs text-[var(--muted)]">
                          {ref.sender || ref.subtitle || 'Gmail'}
                          {ref.receivedAt ? (
                            <span className="font-mono-tabular">
                              {' '}
                              · {formatDateTime(ref.receivedAt)}
                            </span>
                          ) : null}
                          {projectName ? ` · ${projectName}` : ''}
                          {ref.extractedDates && ref.extractedDates.length > 0 ? (
                            <span className="font-mono-tabular">
                              {' '}
                              · {ref.extractedDates.length}{' '}
                              {ref.extractedDates.length === 1 ? 'data' : 'datas'}
                            </span>
                          ) : null}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        {ref.recordId && (
                          <button
                            type="button"
                            onClick={() => setOpenRecordId(ref.recordId)}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                          >
                            <span>Abrir registro</span>
                          </button>
                        )}
                        {safeUrl && (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-md px-2 py-1 text-xs text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                          >
                            <span>Abrir no Gmail</span>
                            <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => requestUnlinkLocalRef(ref)}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-md px-2 py-1 text-xs text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--status-alert)]"
                        >
                          <Unlink className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>Desvincular</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Mandatory explicit confirmation dialog for Calendar writes/deletes and unlinks */}
      <ConfirmDialog
        open={Boolean(pendingConfirm)}
        title={pendingConfirm?.title ?? ''}
        description={pendingConfirm?.description ?? ''}
        confirmLabel={pendingConfirm?.confirmLabel ?? 'Confirmar'}
        destructive={pendingConfirm?.destructive}
        onConfirm={() => void runConfirmedAction()}
        onCancel={() => setPendingConfirm(null)}
      />
    </div>
  );
}

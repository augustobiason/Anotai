import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FolderKanban,
  HardDrive,
  Mail,
  Pencil,
  Plus,
  RotateCcw,
  Star,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { CitedInSection } from '../CitedInSection';
import { ConfirmDialog } from '../ConfirmDialog';
import { MentionAutocompleteField } from '../MentionAutocompleteField';
import {
  SharedScopeSelector,
  type SharedScopeSelection,
} from '../SharedScopeSelector';
import { TemporalProximityBadge } from '../TemporalProximityBadge';
import { scrollToTop } from '../../utils/scrollReset';
import { useAnotai } from '../../context/AnotaiContext';
import { useAuth } from '../../context/AuthContext';
import { upsertSpaceProject } from '../../services/spaceModulesSync';
import { SANDBOX_TEST_UID } from '../../utils/rbac';
import type {
  KnowledgeRecord,
  ObjectiveHorizon,
  Project,
  ProjectMode,
  ProjectStatus,
} from '../../types/anotai';
import {
  EXTERNAL_PROVIDER_LABELS,
  OBJECTIVE_HORIZON_LABELS,
  PRIVACY_LABELS,
  PROJECT_MODE_LABELS,
  PROJECT_STATUS_LABELS,
  RECORD_TYPE_LABELS,
} from '../../types/anotai';
import {
  computeProjectOverallProgress,
  isSafeUrl,
  isTaskRecordType,
  resolveProjectHorizon,
  sortWithFavoritesAndOrder,
  validateProjectInput,
} from '../../utils/domain';
import { formatShortDate, toYmd } from '../../utils/format';
import { sanitizeExternalUrl } from '../../utils/googleWorkspace';
import { computeBacklinksForProject, extractMentionedRecordIds } from '../../utils/mentions';
import { resolveTaskProximityYmd } from '../../utils/temporalProximity';

export function ProjectsView() {
  const { user, isTestMode, coupleModeEnabled } = useAuth();
  const currentUid = isTestMode ? SANDBOX_TEST_UID : user?.uid || '';
  const currentDisplayName = user?.displayName || user?.email?.split('@')[0] || 'Você';
  const {
    projects,
    areas,
    records,
    externalRefs,
    selectedProjectId,
    setSelectedProjectId,
    openIntegrations,
    openQuickCapture,
    setOpenRecordId,
    createProject,
    updateProject,
    deleteProject,
    reorderProject,
    toggleFavoriteProject,
    createRecord,
    updateRecord,
    archiveRecord,
    reorderRoutineTask,
    toggleFavoriteRecord,
    notify,
  } = useAnotai();

  const [horizonFilter, setHorizonFilter] = useState<ObjectiveHorizon | 'todos'>('todos');
  const [statusFilter, setStatusFilter] = useState<ProjectStatus | 'todos'>('todos');
  const [areaFilter, setAreaFilter] = useState<string>('todas');
  const [activeFront, setActiveFront] = useState<string>('todas');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [completedAndArchivedOpen, setCompletedAndArchivedOpen] = useState(false);

  // Inline quick-add task form inside project
  const [taskTitle, setTaskTitle] = useState('');
  const [taskFront, setTaskFront] = useState('');
  const [taskDate, setTaskDate] = useState('');
  const [taskError, setTaskError] = useState('');

  // Project modal form
  const [formOpen, setFormOpen] = useState(false);
  const [editingProj, setEditingProj] = useState<Project | null>(null);
  const [name, setName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [areaIds, setAreaIds] = useState<string[]>([]);
  const [horizon, setHorizon] = useState<ObjectiveHorizon>('medio');
  const [targetDate, setTargetDate] = useState('');
  const [progressMode, setProgressMode] = useState<'auto' | 'manual'>('auto');
  const [manualProgress, setManualProgress] = useState(0);
  const [indicatorLabel, setIndicatorLabel] = useState('');
  const [mode, setMode] = useState<ProjectMode>('simples');
  const [status, setStatus] = useState<ProjectStatus>('em_desenvolvimento');
  const [frontsText, setFrontsText] = useState('');
  const [requiresEpistemicTag, setRequiresEpistemicTag] = useState(false);
  const [isFavorite, setIsFavorite] = useState(false);
  const [sharedScope, setSharedScope] = useState<SharedScopeSelection>({
    scope: 'private',
    spaceId: null,
    spaceName: null,
    spaceType: null,
  });
  const [error, setError] = useState('');

  const areaById = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);
  const activeAreas = useMemo(() => areas.filter((a) => !a.archived), [areas]);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId]
  );

  useEffect(() => {
    if (selectedProjectId) {
      scrollToTop();
    }
  }, [selectedProjectId]);

  const visibleProjects = useMemo(() => {
    const filtered = projects.filter((p) => {
      if (statusFilter === 'todos') {
        if (p.status === 'arquivado') return false;
      } else if (p.status !== statusFilter) {
        return false;
      }
      if (horizonFilter !== 'todos' && resolveProjectHorizon(p) !== horizonFilter) {
        return false;
      }
      if (areaFilter !== 'todas' && !p.areaIds.includes(areaFilter)) {
        return false;
      }
      return true;
    });
    return sortWithFavoritesAndOrder(filtered, (a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [projects, statusFilter, horizonFilter, areaFilter]);

  const visibleProjectIds = useMemo(
    () => visibleProjects.map((p) => p.id),
    [visibleProjects]
  );

  const activeProjectsCount = useMemo(
    () => projects.filter((p) => p.status !== 'arquivado').length,
    [projects]
  );

  const confirmDeleteProj = useMemo(
    () => (confirmDeleteId ? projects.find((p) => p.id === confirmDeleteId) ?? null : null),
    [confirmDeleteId, projects]
  );

  const selectedProjectBacklinks = useMemo(
    () =>
      selectedProject
        ? computeBacklinksForProject(selectedProject, records, projects)
        : [],
    [selectedProject, records, projects]
  );

  const openWorkspace = (id: string) => {
    setActiveFront('todas');
    setCompletedAndArchivedOpen(false);
    setTaskError('');
    setSelectedProjectId(id);
  };

  const openCreate = () => {
    setEditingProj(null);
    setName('');
    setPurpose('');
    setAreaIds(areaFilter !== 'todas' ? [areaFilter] : []);
    setHorizon(horizonFilter !== 'todos' ? horizonFilter : 'medio');
    setTargetDate('');
    setProgressMode('auto');
    setManualProgress(0);
    setIndicatorLabel('');
    setMode(horizonFilter === 'continuo' ? 'continuo' : 'simples');
    setStatus('em_desenvolvimento');
    setFrontsText('');
    setRequiresEpistemicTag(false);
    setIsFavorite(false);
    setSharedScope({ scope: 'private', spaceId: null, spaceName: null, spaceType: null });
    setError('');
    setFormOpen(true);
  };

  const openEdit = (proj: Project) => {
    setEditingProj(proj);
    setName(proj.name);
    setPurpose(proj.purpose);
    setAreaIds(proj.areaIds);
    setHorizon(resolveProjectHorizon(proj));
    setTargetDate(proj.targetDate ?? '');
    setProgressMode(proj.progressMode ?? 'auto');
    setManualProgress(proj.manualProgress ?? 0);
    setIndicatorLabel(proj.indicatorLabel ?? '');
    setMode(proj.mode);
    setStatus(proj.status);
    setFrontsText(proj.fronts.join(', '));
    setRequiresEpistemicTag(proj.requiresEpistemicTag);
    setIsFavorite(Boolean(proj.isFavorite || proj.isFeatured));
    setSharedScope({
      scope: proj.sharedScope || 'private',
      spaceId: proj.sharedSpaceId ?? null,
      spaceName: proj.sharedSpaceName ?? null,
      spaceType: proj.sharedSpaceType ?? null,
    });
    setError('');
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateProjectInput(name);
    if (!check.valid) {
      setError(check.errors.name ?? 'Nome inválido.');
      return;
    }
    const fronts = frontsText
      .split(',')
      .map((f) => f.trim())
      .filter(Boolean);

    const payload = {
      name,
      purpose,
      areaIds,
      objectiveId: null,
      horizon,
      targetDate: targetDate || null,
      progressMode,
      manualProgress,
      indicatorLabel,
      mode: horizon === 'continuo' && mode === 'simples' ? 'continuo' : mode,
      status,
      fronts,
      requiresEpistemicTag,
      isFeatured: isFavorite,
      isFavorite,
      sharedScope: sharedScope.scope,
      sharedSpaceId: sharedScope.spaceId,
      sharedSpaceName: sharedScope.spaceName,
      sharedSpaceType: sharedScope.spaceType,
    };

    let saved: Project | null = null;
    if (editingProj) {
      await updateProject(editingProj.id, payload);
      saved = { ...editingProj, ...payload };
    } else {
      saved = await createProject(payload);
    }

    if (
      saved &&
      sharedScope.scope !== 'private' &&
      sharedScope.spaceId &&
      currentUid
    ) {
      try {
        await upsertSpaceProject({
          spaceId: sharedScope.spaceId,
          uid: currentUid,
          displayName: currentDisplayName,
          isTestMode,
          project: {
            id: saved.id,
            name: saved.name,
            purpose: saved.purpose,
            status: saved.status,
            nextAction: saved.nextAction || '',
            targetDate: saved.targetDate || null,
            fronts: saved.fronts || [],
            notes: '',
            tasks: records
              .filter((r) => !r.deletedAt && r.projectId === saved!.id && isTaskRecordType(r.recordType))
              .slice(0, 100)
              .map((r) => ({ id: r.id, title: r.title, done: r.status === 'concluido' })),
          },
        });
        notify(`Projeto compartilhado com ${sharedScope.spaceName || 'o espaço'}.`, 'ok');
      } catch {
        notify('Projeto salvo localmente; erro ao sincronizar com o grupo.', 'alert');
      }
    }

    setFormOpen(false);
  };

  const handleQuickAddProjectTask = async (e: React.FormEvent, proj: Project) => {
    e.preventDefault();
    const clean = taskTitle.trim();
    if (!clean) {
      setTaskError('Informe o título da tarefa.');
      return;
    }
    setTaskError('');
    await createRecord({
      recordType: 'tarefa',
      title: clean,
      content: '',
      projectId: proj.id,
      areaIds: proj.areaIds.slice(0, 1),
      frontName: taskFront || null,
      scheduledDate: taskDate || null,
      linkedRecordIds: extractMentionedRecordIds(clean, records),
      isFlexible: true,
    });
    setTaskTitle('');
    setTaskFront('');
    setTaskDate('');
    notify(
      taskDate
        ? 'Tarefa adicionada ao projeto e agendada em O seu dia hoje e no Calendário.'
        : 'Tarefa adicionada em Tarefas Pendentes do projeto.',
      'ok'
    );
  };

  if (selectedProject) {
    const todayYmd = toYmd();
    const projectRecordsEverything = records.filter(
      (r) => r.projectId === selectedProject.id && !r.deletedAt
    );
    const projectRecordsActive = projectRecordsEverything.filter(
      (r) => r.status !== 'arquivado' && r.archivedAt === null
    );
    const matchesProjectFilters = (rec: (typeof records)[number]) => {
      if (activeFront !== 'todas' && rec.frontName !== activeFront) return false;
      return true;
    };

    const pendingProjectTasks = [...projectRecordsActive.filter(
      (r) => isTaskRecordType(r.recordType) && r.status !== 'concluido' && matchesProjectFilters(r)
    )].sort((a, b) => {
      const dateA = a.dueDate?.slice(0, 10) || resolveTaskProximityYmd(a, todayYmd);
      const dateB = b.dueDate?.slice(0, 10) || resolveTaskProximityYmd(b, todayYmd);
      const hasDateA = Boolean(dateA);
      const hasDateB = Boolean(dateB);

      // 1. Tarefas com data definida (dueDate / agendadas) em primeiro lugar
      if (hasDateA && !hasDateB) return -1;
      if (!hasDateA && hasDateB) return 1;

      // 2. Ambas com data: da mais próxima/atrasada para a mais distante
      if (dateA && dateB && dateA !== dateB) {
        return dateA.localeCompare(dateB);
      }

      // Se mesma data, horário agendado desempata
      const timeA = a.scheduledTime || '';
      const timeB = b.scheduledTime || '';
      if (timeA && timeB && timeA !== timeB) {
        return timeA.localeCompare(timeB);
      }
      if (timeA && !timeB) return -1;
      if (!timeA && timeB) return 1;

      // 3. Favoritos no topo dentro do mesmo patamar (mesma data ou ambas sem data)
      const favA = Boolean(a.isFavorite) ? 1 : 0;
      const favB = Boolean(b.isFavorite) ? 1 : 0;
      if (favA !== favB) return favB - favA;

      // 4. Ordem manual ou data de criação para itens no mesmo patamar
      const oa = typeof a.order === 'number' && Number.isFinite(a.order) ? a.order : Number.MAX_SAFE_INTEGER;
      const ob = typeof b.order === 'number' && Number.isFinite(b.order) ? b.order : Number.MAX_SAFE_INTEGER;
      if (oa !== ob) return oa - ob;

      return a.createdAt.localeCompare(b.createdAt);
    });

    const activeNotesAndRefs = sortWithFavoritesAndOrder(
      projectRecordsActive.filter(
        (r) => !isTaskRecordType(r.recordType) && matchesProjectFilters(r)
      ),
      (a, b) => b.updatedAt.localeCompare(a.updatedAt)
    );

    const completedOrArchivedTasks = projectRecordsEverything
      .filter(
        (r) =>
          isTaskRecordType(r.recordType) &&
          (r.status === 'concluido' || r.status === 'arquivado' || r.archivedAt !== null) &&
          matchesProjectFilters(r)
      )
      .slice()
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const archivedNotesAndRefs = projectRecordsEverything
      .filter(
        (r) =>
          !isTaskRecordType(r.recordType) &&
          (r.status === 'arquivado' || r.archivedAt !== null) &&
          matchesProjectFilters(r)
      )
      .slice()
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const completedAndArchivedTotal =
      completedOrArchivedTasks.length + archivedNotesAndRefs.length;

    const taskProg = computeProjectOverallProgress(selectedProject, records);
    const selectedHorizon = resolveProjectHorizon(selectedProject);
    const selectedIsFav = Boolean(selectedProject.isFavorite || selectedProject.isFeatured);
    const projectRefs = externalRefs.filter((r) => r.projectId === selectedProject.id);
    const areaNames = selectedProject.areaIds
      .map((id) => areaById.get(id))
      .filter(Boolean)
      .join(' · ');

    const orderedPendingTaskIds = pendingProjectTasks.map((t) => t.id);

    return (
      <div className="space-y-6">
        <div>
          <button
            type="button"
            onClick={() => {
              setSelectedProjectId(null);
              setActiveFront('todas');
              setCompletedAndArchivedOpen(false);
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--muted)] hover:text-[var(--foreground)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Voltar para Projetos
          </button>

          <div className="mt-4 flex flex-col justify-between gap-4 border-b border-[var(--border)] pb-5 sm:flex-row sm:items-end">
            <div className="max-w-3xl">
              <p className="text-xs text-[var(--muted)]">
                {OBJECTIVE_HORIZON_LABELS[selectedHorizon]} · {PROJECT_MODE_LABELS[selectedProject.mode]} ·{' '}
                {PROJECT_STATUS_LABELS[selectedProject.status]}
                {areaNames ? ` · ${areaNames}` : ''}
                {selectedProject.targetDate ? (
                  <>
                    {' · Meta: '}
                    <TemporalProximityBadge
                      targetYmd={selectedProject.targetDate}
                      todayYmd={todayYmd}
                      mutedOnly={
                        selectedProject.status === 'concluido' ||
                        selectedProject.status === 'arquivado'
                      }
                      className="inline-flex align-middle"
                    />
                  </>
                ) : (
                  ''
                )}
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <h1 className="font-display text-3xl font-semibold tracking-tight">
                  {selectedProject.name}
                </h1>
                {((selectedProject.sharedSpaceName &&
                  (coupleModeEnabled || selectedProject.sharedSpaceType !== 'couple')) ||
                  (coupleModeEnabled && selectedProject.sharedScope === 'couple')) && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-medium text-[var(--accent)]">
                    <Users className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span>{selectedProject.sharedSpaceName || 'Casal'}</span>
                  </span>
                )}
              </div>
              {selectedProject.purpose && (
                <p className="mt-2 text-[15px] leading-relaxed text-[var(--muted)]">
                  {selectedProject.purpose}
                </p>
              )}
              {selectedProject.indicatorLabel && (
                <p className="mt-2 text-xs text-[var(--muted)]">
                  Indicador:{' '}
                  <span className="font-medium text-[var(--foreground)]">
                    {selectedProject.indicatorLabel}
                  </span>
                </p>
              )}
              {(taskProg.total > 0 || taskProg.source === 'manual') && (
                <div className="mt-3 flex flex-wrap items-center gap-2.5 text-xs text-[var(--muted)]">
                  <div className="h-1.5 w-32 overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                    <div
                      className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-200 ease-out"
                      style={{ width: `${taskProg.percent}%` }}
                    />
                  </div>
                  <span className="font-mono-tabular font-medium text-[var(--foreground)] tabular-nums">
                    {taskProg.source === 'manual'
                      ? `${taskProg.percent}% (manual)`
                      : `${taskProg.completed}/${taskProg.total} tarefas (${taskProg.percent}%)`}
                  </span>
                </div>
              )}
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void toggleFavoriteProject(selectedProject.id)}
                aria-label={selectedIsFav ? 'Remover dos favoritos' : 'Marcar como favorito'}
                aria-pressed={selectedIsFav}
                className={`inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                  selectedIsFav
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border)] text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]'
                }`}
              >
                <Star className={`h-3.5 w-3.5 ${selectedIsFav ? 'fill-current' : ''}`} />
                {selectedIsFav ? 'Favorito' : 'Favoritar'}
              </button>
              <button
                type="button"
                onClick={() => openEdit(selectedProject)}
                className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--surface-subtle)]"
              >
                <Pencil className="h-3.5 w-3.5" />
                Editar
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteId(selectedProject.id)}
                aria-label={`Excluir projeto "${selectedProject.name}"`}
                className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-medium text-[var(--muted)] hover:border-[var(--status-alert)] hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Excluir
              </button>
              <button
                type="button"
                onClick={() =>
                  openQuickCapture({
                    recordType: 'tarefa',
                    areaIds: selectedProject.areaIds.slice(0, 1),
                    projectId: selectedProject.id,
                    frontName:
                      activeFront !== 'todas'
                        ? activeFront
                        : selectedProject.fronts[0] ?? null,
                  })
                }
                className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
              >
                <Plus className="h-3.5 w-3.5" />
                Nova tarefa
              </button>
            </div>
          </div>
        </div>

        {/* Optional Fronts */}
        {selectedProject.fronts.length > 0 && (
          <div className="overflow-x-auto pb-1">
            <div className="inline-flex items-center gap-1 rounded-lg bg-[var(--surface-subtle)] p-1">
              <button
                type="button"
                onClick={() => setActiveFront('todas')}
                className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  activeFront === 'todas'
                    ? 'bg-[var(--surface)] text-[var(--foreground)]'
                    : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                }`}
              >
                Todas as frentes ({
                  projectRecordsActive.filter(
                    (r) => isTaskRecordType(r.recordType) && r.status !== 'concluido'
                  ).length
                })
              </button>
              {selectedProject.fronts.map((front) => {
                const count = projectRecordsActive.filter(
                  (r) =>
                    isTaskRecordType(r.recordType) &&
                    r.status !== 'concluido' &&
                    r.frontName === front
                ).length;
                const active = activeFront === front;
                return (
                  <button
                    key={front}
                    type="button"
                    onClick={() => setActiveFront(front)}
                    className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'bg-[var(--surface)] text-[var(--foreground)]'
                        : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {front} ({count})
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* CARD 1: TAREFAS PENDENTES */}
        <section
          aria-label="Tarefas Pendentes"
          className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
            <div className="flex items-baseline gap-2.5">
              <h2 className="font-display text-lg font-semibold text-[var(--foreground)]">
                Tarefas Pendentes
              </h2>
              <span className="font-mono-tabular text-xs text-[var(--muted)] tabular-nums">
                {pendingProjectTasks.length}
              </span>
            </div>
            <button
              type="button"
              onClick={() =>
                openQuickCapture({
                  recordType: 'tarefa',
                  projectId: selectedProject.id,
                  areaIds: selectedProject.areaIds.slice(0, 1),
                  frontName: activeFront !== 'todas' ? activeFront : null,
                })
              }
              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline"
            >
              <Plus className="h-3.5 w-3.5" />
              Adicionar com detalhes
            </button>
          </div>

          {pendingProjectTasks.length === 0 ? (
            <p className="py-6 text-sm text-[var(--muted)]">
              Nenhuma tarefa pendente neste projeto{activeFront !== 'todas' ? ` na frente ${activeFront}` : ''}.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {pendingProjectTasks.map((rec, idx) => {
                const targetYmd = resolveTaskProximityYmd(rec, todayYmd);
                return (
                  <li
                    key={rec.id}
                    className="flex flex-col justify-between gap-3 py-3.5 sm:flex-row sm:items-center"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <button
                        type="button"
                        onClick={() =>
                          void updateRecord(
                            rec.id,
                            { status: 'concluido' },
                            'Tarefa concluída'
                          )
                        }
                        aria-label={`Concluir "${rec.title}"`}
                        className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border border-[var(--border-strong)] transition-colors hover:border-[var(--accent)]"
                      />
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => setOpenRecordId(rec.id)}
                          className="text-left text-sm font-medium text-[var(--foreground)] hover:text-[var(--accent)]"
                        >
                          {rec.title}
                        </button>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--muted)]">
                          <span>
                            {!rec.isFlexible &&
                            (rec.recordType === 'compromisso' || Boolean(rec.scheduledTime))
                              ? 'Horário fixo'
                              : 'Flexível'}
                            {rec.frontName ? ` · ${rec.frontName}` : ''}
                          </span>
                          {rec.tags.map((t) => (
                            <span
                              key={t.label}
                              className="text-[11px] text-[var(--muted-soft)]"
                            >
                              #{t.label}
                            </span>
                          ))}
                        </p>
                      </div>
                    </div>

                    <div className="ml-8 flex shrink-0 flex-wrap items-center gap-1.5 sm:ml-0">
                      <TemporalProximityBadge
                        targetYmd={targetYmd}
                        todayYmd={todayYmd}
                        time={rec.scheduledTime}
                        emptyLabel="Sem data"
                        className="mr-1"
                      />
                      <button
                        type="button"
                        onClick={() => void toggleFavoriteRecord(rec.id)}
                        aria-label={
                          rec.isFavorite
                            ? `Remover "${rec.title}" dos favoritos`
                            : `Favoritar "${rec.title}"`
                        }
                        aria-pressed={Boolean(rec.isFavorite)}
                        className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
                          rec.isFavorite
                            ? 'text-[var(--accent)]'
                            : 'text-[var(--muted)] hover:bg-[var(--surface-subtle)]'
                        }`}
                      >
                        <Star className={`h-3.5 w-3.5 ${rec.isFavorite ? 'fill-current' : ''}`} />
                      </button>
                      {pendingProjectTasks.length > 1 && (
                        <>
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() =>
                              void reorderRoutineTask(rec.id, 'up', orderedPendingTaskIds)
                            }
                            aria-label={`Mover tarefa "${rec.title}" para cima`}
                            className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === pendingProjectTasks.length - 1}
                            onClick={() =>
                              void reorderRoutineTask(rec.id, 'down', orderedPendingTaskIds)
                            }
                            aria-label={`Mover tarefa "${rec.title}" para baixo`}
                            className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {/* Compact Inline Quick-Add Task inside Card */}
          <form
            onSubmit={(e) => void handleQuickAddProjectTask(e, selectedProject)}
            className="mt-3 space-y-2.5 border-t border-[var(--border)] pt-3.5"
          >
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-end">
              <div
                className={
                  selectedProject.fronts.length > 0 ? 'sm:col-span-5' : 'sm:col-span-7'
                }
              >
                <label htmlFor="proj-task-title" className="mb-1 block text-[11px] text-[var(--muted)]">
                  Adicionar tarefa rápida
                </label>
                <MentionAutocompleteField
                  id="proj-task-title"
                  multiline={false}
                  value={taskTitle}
                  onChangeValue={(nextVal) => {
                    setTaskTitle(nextVal);
                    if (taskError) setTaskError('');
                  }}
                  records={records}
                  projects={projects}
                  excludeProjectId={selectedProject.id}
                  placeholder="Ex.: Publicar versão revisada"
                  className="min-h-[40px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-sm"
                />
              </div>
              {selectedProject.fronts.length > 0 && (
                <div className="sm:col-span-3">
                  <label htmlFor="proj-task-front" className="mb-1 block text-[11px] text-[var(--muted)]">
                    Frente
                  </label>
                  <select
                    id="proj-task-front"
                    value={taskFront}
                    onChange={(e) => setTaskFront(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs"
                  >
                    <option value="">Geral</option>
                    {selectedProject.fronts.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="sm:col-span-2">
                <label htmlFor="proj-task-date" className="mb-1 block text-[11px] text-[var(--muted)]">
                  Data (opcional)
                </label>
                <input
                  id="proj-task-date"
                  type="date"
                  value={taskDate}
                  onChange={(e) => setTaskDate(e.target.value)}
                  className="font-mono-tabular min-h-[40px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-xs tabular-nums"
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Adicionar
                </button>
              </div>
            </div>
            {taskError && (
              <p className="text-xs text-[var(--status-alert)]" role="alert">
                {taskError}
              </p>
            )}
          </form>
        </section>

        {/* CARD 2: NOTAS & REFERÊNCIAS */}
        <section
          aria-label="Notas e Referências"
          className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
            <div className="flex items-baseline gap-2.5">
              <h2 className="font-display text-lg font-semibold text-[var(--foreground)]">
                Notas & Referências
              </h2>
              <span className="font-mono-tabular text-xs text-[var(--muted)] tabular-nums">
                {activeNotesAndRefs.length + projectRefs.length}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  openQuickCapture({
                    recordType: 'nota',
                    areaIds: selectedProject.areaIds.slice(0, 1),
                    projectId: selectedProject.id,
                    frontName: activeFront !== 'todas' ? activeFront : null,
                  })
                }
                className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
              >
                <Plus className="h-3.5 w-3.5 text-[var(--accent)]" />
                Nova nota
              </button>
              <button
                type="button"
                onClick={() =>
                  openQuickCapture({
                    recordType: 'referencia',
                    areaIds: selectedProject.areaIds.slice(0, 1),
                    projectId: selectedProject.id,
                    frontName: activeFront !== 'todas' ? activeFront : null,
                  })
                }
                className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
              >
                <Plus className="h-3.5 w-3.5 text-[var(--accent)]" />
                Nova referência
              </button>
            </div>
          </div>

          {activeNotesAndRefs.length === 0 ? (
            <div className="py-6 text-center">
              <p className="text-sm text-[var(--muted)]">
                Nenhuma nota ou referência ativa neste projeto.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {activeNotesAndRefs.map((rec) => (
                <li key={rec.id} className="py-4">
                  <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
                    <button
                      type="button"
                      onClick={() => setOpenRecordId(rec.id)}
                      className="group min-w-0 flex-1 text-left"
                    >
                      <h3 className="font-display text-base font-semibold text-[var(--foreground)] group-hover:text-[var(--accent)]">
                        {rec.title}
                      </h3>
                      <p className="mt-1 text-xs text-[var(--muted)]">
                        <strong className="font-medium text-[var(--foreground)]">
                          {RECORD_TYPE_LABELS[rec.recordType]}
                        </strong>
                        {rec.frontName ? ` · ${rec.frontName}` : ''}
                        {rec.privacyLevel !== 'pessoal'
                          ? ` · ${PRIVACY_LABELS[rec.privacyLevel]}`
                          : ''}
                        {rec.sourceLabel ? ` · Fonte: ${rec.sourceLabel}` : ''}
                      </p>
                      {rec.content && rec.content !== rec.title && (
                        <p className="mt-2 max-w-3xl line-clamp-3 text-sm leading-relaxed text-[var(--muted)]">
                          {rec.content}
                        </p>
                      )}
                      {rec.tags.length > 0 && (
                        <p className="mt-2 text-xs text-[var(--muted-soft)]">
                          {rec.tags.map((t) => `#${t.label}`).join(' · ')}
                        </p>
                      )}
                    </button>

                    <div className="flex shrink-0 items-center gap-2 text-xs text-[var(--muted-soft)]">
                      {rec.sourceUrl && isSafeUrl(rec.sourceUrl) && (
                        <a
                          href={rec.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Abrir fonte de "${rec.title}"`}
                          className="flex h-7 w-7 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--accent)]"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                      <span className="font-mono-tabular tabular-nums">
                        v{rec.version} · {formatShortDate(rec.updatedAt)}
                      </span>
                      <button
                        type="button"
                        onClick={() => void toggleFavoriteRecord(rec.id)}
                        aria-label={
                          rec.isFavorite
                            ? `Remover "${rec.title}" dos favoritos`
                            : `Favoritar "${rec.title}"`
                        }
                        aria-pressed={Boolean(rec.isFavorite)}
                        className={`flex h-7 w-7 items-center justify-center rounded transition-colors ${
                          rec.isFavorite
                            ? 'text-[var(--accent)]'
                            : 'text-[var(--muted)] hover:bg-[var(--surface-subtle)]'
                        }`}
                      >
                        <Star className={`h-3.5 w-3.5 ${rec.isFavorite ? 'fill-current' : ''}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void archiveRecord(rec.id, true)}
                        aria-label={`Arquivar "${rec.title}"`}
                        title="Arquivar e mover para Concluídos & Arquivados"
                        className="flex h-7 w-7 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                      >
                        <Archive className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {/* Linked Google external references inside Notas & Referências */}
          <div className="mt-4 space-y-3 border-t border-[var(--border)] pt-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-baseline gap-2">
                <h3 className="text-xs font-semibold text-[var(--foreground)]">
                  Referências externas (Google)
                </h3>
                <span className="font-mono-tabular text-xs text-[var(--muted)] tabular-nums">
                  {projectRefs.length}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openIntegrations('drive')}
                  className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                >
                  <HardDrive className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                  <span>Vincular Drive</span>
                </button>
                <button
                  type="button"
                  onClick={() => openIntegrations('gmail')}
                  className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                >
                  <Mail className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                  <span>Capturar Gmail</span>
                </button>
                <button
                  type="button"
                  onClick={() => openIntegrations('calendar')}
                  className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                >
                  <Calendar className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                  <span>Calendar</span>
                </button>
              </div>
            </div>

            {projectRefs.length === 0 ? (
              <p className="text-xs text-[var(--muted)]">
                Nenhum arquivo do Drive, e-mail ou evento vinculado diretamente a este projeto.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {projectRefs.map((ref) => {
                  const safeUrl = sanitizeExternalUrl(ref.url);
                  return (
                    <li
                      key={ref.id}
                      className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-[var(--foreground)]">
                          {ref.title}
                        </p>
                        <p className="font-mono-tabular text-xs text-[var(--muted)] tabular-nums">
                          {EXTERNAL_PROVIDER_LABELS[ref.provider]}
                          {ref.subtitle ? ` · ${ref.subtitle}` : ''}
                          {` · ${formatShortDate(ref.updatedAt)}`}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {ref.recordId && (
                          <button
                            type="button"
                            onClick={() => setOpenRecordId(ref.recordId)}
                            className="text-xs font-medium text-[var(--accent)] hover:underline"
                          >
                            Abrir registro
                          </button>
                        )}
                        {safeUrl && (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs text-[var(--muted)] hover:text-[var(--foreground)]"
                          >
                            <span>Abrir</span>
                            <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
                          </a>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* CARD 3: CONCLUÍDOS & ARQUIVADOS (Recolhido por padrão) */}
        <section
          aria-label="Concluídos e Arquivados"
          className="rounded-xl border border-[var(--border)] bg-[var(--surface)]"
        >
          <button
            type="button"
            onClick={() => setCompletedAndArchivedOpen((prev) => !prev)}
            aria-expanded={completedAndArchivedOpen}
            className="flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--surface-subtle)]/50 sm:px-5"
          >
            <span className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--foreground)]">
              {completedAndArchivedOpen ? (
                <ChevronDown className="h-4 w-4 shrink-0 text-[var(--muted)]" strokeWidth={1.75} />
              ) : (
                <ChevronRight className="h-4 w-4 shrink-0 text-[var(--muted)]" strokeWidth={1.75} />
              )}
              <span>Concluídos & Arquivados</span>
              <span className="font-mono-tabular text-xs font-normal text-[var(--muted)] tabular-nums">
                ({completedAndArchivedTotal})
              </span>
            </span>
            <span className="text-xs font-medium text-[var(--muted)]">
              {completedAndArchivedOpen ? 'Recolher' : 'Expandir'}
            </span>
          </button>

          {completedAndArchivedOpen && (
            <div className="space-y-5 border-t border-[var(--border)] px-4 py-4 sm:px-5">
              {completedAndArchivedTotal === 0 ? (
                <p className="text-xs text-[var(--muted)]">
                  Nenhuma tarefa concluída ou nota/referência arquivada neste projeto.
                </p>
              ) : (
                <>
                  {completedOrArchivedTasks.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-[var(--muted)]">
                        Tarefas concluídas ou arquivadas ({completedOrArchivedTasks.length})
                      </p>
                      <ul className="divide-y divide-[var(--border)]">
                        {completedOrArchivedTasks.map((rec) => {
                          const targetYmd = resolveTaskProximityYmd(rec, todayYmd);
                          const isArchTask =
                            rec.status === 'arquivado' || rec.archivedAt !== null;
                          return (
                            <li
                              key={rec.id}
                              className="flex flex-col justify-between gap-2.5 py-3 sm:flex-row sm:items-center"
                            >
                              <div className="flex min-w-0 flex-1 items-start gap-3">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void updateRecord(
                                      rec.id,
                                      { status: 'ativo' },
                                      isArchTask ? 'Tarefa restaurada' : 'Tarefa reaberta'
                                    )
                                  }
                                  aria-label={`Reabrir "${rec.title}"`}
                                  title="Reabrir e mover para Tarefas Pendentes"
                                  className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border border-[var(--status-ok)] bg-[var(--status-ok)] text-white transition-opacity hover:opacity-85"
                                >
                                  <Check className="h-3.5 w-3.5" strokeWidth={2.4} />
                                </button>
                                <div className="min-w-0 flex-1">
                                  <button
                                    type="button"
                                    onClick={() => setOpenRecordId(rec.id)}
                                    className="text-left text-sm font-medium text-[var(--muted)] line-through hover:text-[var(--accent)]"
                                  >
                                    {rec.title}
                                  </button>
                                  <p className="mt-0.5 text-xs text-[var(--muted-soft)]">
                                    {isArchTask ? 'Arquivada' : 'Concluída'}
                                    {rec.frontName ? ` · ${rec.frontName}` : ''}
                                  </p>
                                </div>
                              </div>
                              <div className="ml-8 flex shrink-0 items-center gap-2.5 sm:ml-0">
                                {targetYmd && (
                                  <TemporalProximityBadge
                                    targetYmd={targetYmd}
                                    todayYmd={todayYmd}
                                    time={rec.scheduledTime}
                                    mutedOnly
                                  />
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    void updateRecord(
                                      rec.id,
                                      { status: 'ativo' },
                                      isArchTask ? 'Tarefa restaurada' : 'Tarefa reaberta'
                                    )
                                  }
                                  className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-xs font-medium text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                                >
                                  <RotateCcw className="h-3 w-3" strokeWidth={1.75} />
                                  <span>{isArchTask ? 'Restaurar' : 'Reabrir'}</span>
                                </button>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}

                  {archivedNotesAndRefs.length > 0 && (
                    <div
                      className={`space-y-2 ${
                        completedOrArchivedTasks.length > 0
                          ? 'border-t border-[var(--border)] pt-4'
                          : ''
                      }`}
                    >
                      <p className="text-xs font-semibold text-[var(--muted)]">
                        Notas & referências arquivadas ({archivedNotesAndRefs.length})
                      </p>
                      <ul className="divide-y divide-[var(--border)]">
                        {archivedNotesAndRefs.map((rec) => (
                          <li
                            key={rec.id}
                            className="flex flex-col justify-between gap-2.5 py-3 sm:flex-row sm:items-center"
                          >
                            <div className="min-w-0 flex-1">
                              <button
                                type="button"
                                onClick={() => setOpenRecordId(rec.id)}
                                className="text-left text-sm font-medium text-[var(--muted)] hover:text-[var(--accent)]"
                              >
                                {rec.title}
                              </button>
                              <p className="mt-0.5 text-xs text-[var(--muted-soft)]">
                                {RECORD_TYPE_LABELS[rec.recordType]}
                                {rec.frontName ? ` · ${rec.frontName}` : ''}
                                {` · Arquivada em `}
                                <span className="font-mono-tabular tabular-nums">
                                  {formatShortDate(rec.archivedAt ?? rec.updatedAt)}
                                </span>
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void archiveRecord(rec.id, false)}
                                className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-xs font-medium text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                              >
                                <RotateCcw className="h-3 w-3" strokeWidth={1.75} />
                                <span>Restaurar</span>
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </section>

        {selectedProjectBacklinks.length > 0 && (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
            <CitedInSection
              citations={selectedProjectBacklinks}
              onOpenRecord={setOpenRecordId}
              onOpenProject={openWorkspace}
              className="border-t-0 pt-0"
            />
          </div>
        )}

        {formOpen && (
          <ProjectFormModal
            editing={Boolean(editingProj)}
            editingProjectId={editingProj?.id ?? null}
            records={records}
            projects={projects}
            activeAreas={activeAreas}
            name={name}
            purpose={purpose}
            areaIds={areaIds}
            horizon={horizon}
            targetDate={targetDate}
            progressMode={progressMode}
            manualProgress={manualProgress}
            indicatorLabel={indicatorLabel}
            mode={mode}
            status={status}
            frontsText={frontsText}
            requiresEpistemicTag={requiresEpistemicTag}
            isFavorite={isFavorite}
            uid={currentUid}
            isTestMode={isTestMode}
            sharedScope={sharedScope}
            onSharedScopeChange={setSharedScope}
            error={error}
            onNameChange={(v) => {
              setName(v);
              if (error) setError('');
            }}
            onPurposeChange={setPurpose}
            onToggleArea={(id) =>
              setAreaIds((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
            }
            onHorizonChange={setHorizon}
            onTargetDateChange={setTargetDate}
            onProgressModeChange={setProgressMode}
            onManualProgressChange={setManualProgress}
            onIndicatorLabelChange={setIndicatorLabel}
            onModeChange={setMode}
            onStatusChange={setStatus}
            onFrontsTextChange={setFrontsText}
            onRequiresEpistemicChange={setRequiresEpistemicTag}
            onIsFavoriteChange={setIsFavorite}
            onSubmit={handleSave}
            onClose={() => setFormOpen(false)}
          />
        )}

        <ConfirmDialog
          open={Boolean(confirmDeleteProj)}
          title="Excluir projeto?"
          description={
            confirmDeleteProj
              ? `Tem certeza que deseja excluir o projeto "${confirmDeleteProj.name}"? Os registros e tarefas vinculados serão preservados sem vínculo com este projeto.`
              : ''
          }
          confirmLabel="Excluir projeto"
          destructive
          onConfirm={() => {
            if (confirmDeleteProj) {
              void deleteProject(confirmDeleteProj.id);
            }
            setConfirmDeleteId(null);
          }}
          onCancel={() => setConfirmDeleteId(null)}
        />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">Projetos</h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--muted)]">
            Objetivos e iniciativas reunidos por horizonte — do curto prazo ao contínuo, com progresso acompanhado pelas tarefas vinculadas.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex min-h-[40px] self-start items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)] sm:self-auto"
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={2} />
          Novo projeto
        </button>
      </header>

      {/* Active count + Area filter */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-4">
        <p className="font-mono-tabular text-xs font-medium text-[var(--muted)]">
          {activeProjectsCount} {activeProjectsCount === 1 ? 'projeto ativo' : 'projetos ativos'}
        </p>

        <div className="flex items-center gap-2">
          <label htmlFor="proj-area-filter" className="text-xs text-[var(--muted)]">
            Área:
          </label>
          <select
            id="proj-area-filter"
            value={areaFilter}
            onChange={(e) => setAreaFilter(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs text-[var(--foreground)]"
          >
            <option value="todas">Todas as áreas</option>
            {activeAreas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="space-y-6">
          {/* Horizon filter + Status filter */}
          <div className="flex flex-col gap-3">
            <div className="overflow-x-auto pb-1">
              <div
                role="tablist"
                aria-label="Filtrar por horizonte"
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--surface-subtle)] p-1"
              >
                {(
                  [
                    { id: 'todos', label: 'Todos' },
                    { id: 'curto', label: 'Curto prazo' },
                    { id: 'medio', label: 'Médio prazo' },
                    { id: 'longo', label: 'Longo prazo' },
                    { id: 'continuo', label: 'Contínuo' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={horizonFilter === opt.id}
                    onClick={() => setHorizonFilter(opt.id)}
                    className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                      horizonFilter === opt.id
                        ? 'bg-[var(--surface)] text-[var(--foreground)]'
                        : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto pb-1">
              <div className="inline-flex items-center gap-1 rounded-lg bg-[var(--surface-subtle)] p-1">
                {(
                  [
                    { id: 'todos', label: 'Ativos e pausados' },
                    { id: 'em_desenvolvimento', label: 'Em desenvolvimento' },
                    { id: 'aguardando', label: 'Aguardando' },
                    { id: 'pausado', label: 'Pausado' },
                    { id: 'concluido', label: 'Concluído' },
                    { id: 'arquivado', label: 'Arquivado' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setStatusFilter(opt.id)}
                    className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                      statusFilter === opt.id
                        ? 'bg-[var(--surface)] text-[var(--foreground)]'
                        : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {visibleProjects.length === 0 ? (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] py-12 text-center text-sm text-[var(--muted)]">
              Nenhum projeto encontrado nos filtros atuais.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {visibleProjects.map((proj, idx) => {
                const areaNames = proj.areaIds
                  .map((id) => areaById.get(id))
                  .filter(Boolean)
                  .join(' · ');
                const recCount = records.filter(
                  (r) => r.projectId === proj.id && r.status !== 'arquivado' && r.archivedAt === null
                ).length;
                const overallProg = computeProjectOverallProgress(proj, records);
                const projHorizon = resolveProjectHorizon(proj);
                const isFav = Boolean(proj.isFavorite || proj.isFeatured);

                return (
                  <div
                    key={proj.id}
                    className={`flex flex-col justify-between rounded-xl border bg-[var(--surface)] p-5 transition-colors hover:border-[var(--border-strong)] ${
                      isFav ? 'border-[var(--accent)]/40' : 'border-[var(--border)]'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => openWorkspace(proj.id)}
                          className="group min-w-0 flex-1 text-left"
                        >
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-[var(--muted)]">
                            <span>
                              {OBJECTIVE_HORIZON_LABELS[projHorizon]} ·{' '}
                              {PROJECT_STATUS_LABELS[proj.status]}
                            </span>
                            {proj.targetDate && (
                              <>
                                <span>· Meta:</span>
                                <TemporalProximityBadge
                                  targetYmd={proj.targetDate}
                                  mutedOnly={
                                    proj.status === 'concluido' || proj.status === 'arquivado'
                                  }
                                />
                              </>
                            )}
                            {((proj.sharedSpaceName &&
                              (coupleModeEnabled || proj.sharedSpaceType !== 'couple')) ||
                              (coupleModeEnabled && proj.sharedScope === 'couple')) && (
                              <span className="inline-flex items-center gap-1 rounded-md border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                                <Users className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                                <span>{proj.sharedSpaceName || 'Casal'}</span>
                              </span>
                            )}
                          </div>
                          <h2 className="mt-1 font-display text-xl font-semibold text-[var(--foreground)] group-hover:text-[var(--accent)]">
                            {proj.name}
                          </h2>
                        </button>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => void toggleFavoriteProject(proj.id)}
                            aria-label={
                              isFav
                                ? `Remover projeto "${proj.name}" dos favoritos`
                                : `Favoritar projeto "${proj.name}"`
                            }
                            aria-pressed={isFav}
                            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-colors ${
                              isFav
                                ? 'text-[var(--accent)]'
                                : 'text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]'
                            }`}
                          >
                            <Star className={`h-3.5 w-3.5 ${isFav ? 'fill-current' : ''}`} />
                          </button>
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => void reorderProject(proj.id, 'up', visibleProjectIds)}
                            aria-label={`Mover projeto "${proj.name}" para cima`}
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === visibleProjects.length - 1}
                            onClick={() => void reorderProject(proj.id, 'down', visibleProjectIds)}
                            aria-label={`Mover projeto "${proj.name}" para baixo`}
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(proj)}
                            aria-label={`Editar projeto "${proj.name}"`}
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(proj.id)}
                            aria-label={`Excluir projeto "${proj.name}"`}
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {proj.purpose && (
                        <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">
                          {proj.purpose}
                        </p>
                      )}

                      {proj.fronts.length > 0 && (
                        <p className="mt-3 text-xs text-[var(--muted-soft)]">
                          Frentes: {proj.fronts.join(' · ')}
                        </p>
                      )}

                      {(overallProg.total > 0 || overallProg.source === 'manual' || proj.indicatorLabel) && (
                        <div className="mt-3 space-y-1 text-xs text-[var(--muted)]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate">
                              {proj.indicatorLabel ||
                                (overallProg.source === 'manual'
                                  ? 'Progresso manual'
                                  : `${overallProg.completed}/${overallProg.total} tarefas`)}
                            </span>
                            <span className="font-mono-tabular shrink-0 text-[11px] font-medium text-[var(--foreground)]">
                              {overallProg.percent}%
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                            <div
                              className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-200 ease-out"
                              style={{ width: `${overallProg.percent}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="mt-5 flex items-baseline justify-between gap-4 border-t border-[var(--border)] pt-3 text-xs text-[var(--muted)]">
                      <span className="min-w-0 flex-1 truncate">
                        {areaNames || 'Sem área definida'}
                      </span>
                      <button
                        type="button"
                        onClick={() => openWorkspace(proj.id)}
                        className="font-mono-tabular shrink-0 whitespace-nowrap font-medium text-[var(--accent)] hover:underline"
                      >
                        Abrir ({recCount})
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
      </div>

      {formOpen && (
        <ProjectFormModal
          editing={Boolean(editingProj)}
          editingProjectId={editingProj?.id ?? null}
          records={records}
          projects={projects}
          activeAreas={activeAreas}
          name={name}
          purpose={purpose}
          areaIds={areaIds}
          horizon={horizon}
          targetDate={targetDate}
          progressMode={progressMode}
          manualProgress={manualProgress}
          indicatorLabel={indicatorLabel}
          mode={mode}
          status={status}
          frontsText={frontsText}
          requiresEpistemicTag={requiresEpistemicTag}
          isFavorite={isFavorite}
          uid={currentUid}
          isTestMode={isTestMode}
          sharedScope={sharedScope}
          onSharedScopeChange={setSharedScope}
          error={error}
          onNameChange={(v) => {
            setName(v);
            if (error) setError('');
          }}
          onPurposeChange={setPurpose}
          onToggleArea={(id) =>
            setAreaIds((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
          }
          onHorizonChange={setHorizon}
          onTargetDateChange={setTargetDate}
          onProgressModeChange={setProgressMode}
          onManualProgressChange={setManualProgress}
          onIndicatorLabelChange={setIndicatorLabel}
          onModeChange={setMode}
          onStatusChange={setStatus}
          onFrontsTextChange={setFrontsText}
          onRequiresEpistemicChange={setRequiresEpistemicTag}
          onIsFavoriteChange={setIsFavorite}
          onSubmit={handleSave}
          onClose={() => setFormOpen(false)}
        />
      )}

      <ConfirmDialog
        open={Boolean(confirmDeleteProj)}
        title="Excluir projeto?"
        description={
          confirmDeleteProj
            ? `Tem certeza que deseja excluir o projeto "${confirmDeleteProj.name}"? Os registros e tarefas vinculados serão preservados sem vínculo com este projeto.`
            : ''
        }
        confirmLabel="Excluir projeto"
        destructive
        onConfirm={() => {
          if (confirmDeleteProj) {
            void deleteProject(confirmDeleteProj.id);
          }
          setConfirmDeleteId(null);
        }}
        onCancel={() => setConfirmDeleteId(null)}
      />
    </div>
  );
}

interface ProjectFormModalProps {
  editing: boolean;
  editingProjectId: string | null;
  records: KnowledgeRecord[];
  projects: Project[];
  activeAreas: Array<{ id: string; name: string }>;
  name: string;
  purpose: string;
  areaIds: string[];
  horizon: ObjectiveHorizon;
  targetDate: string;
  progressMode: 'auto' | 'manual';
  manualProgress: number;
  indicatorLabel: string;
  mode: ProjectMode;
  status: ProjectStatus;
  frontsText: string;
  requiresEpistemicTag: boolean;
  isFavorite: boolean;
  uid: string;
  isTestMode: boolean;
  sharedScope: SharedScopeSelection;
  onSharedScopeChange: (next: SharedScopeSelection) => void;
  error: string;
  onNameChange: (v: string) => void;
  onPurposeChange: (v: string) => void;
  onToggleArea: (id: string) => void;
  onHorizonChange: (v: ObjectiveHorizon) => void;
  onTargetDateChange: (v: string) => void;
  onProgressModeChange: (v: 'auto' | 'manual') => void;
  onManualProgressChange: (v: number) => void;
  onIndicatorLabelChange: (v: string) => void;
  onModeChange: (v: ProjectMode) => void;
  onStatusChange: (v: ProjectStatus) => void;
  onFrontsTextChange: (v: string) => void;
  onRequiresEpistemicChange: (v: boolean) => void;
  onIsFavoriteChange: (v: boolean) => void;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}

function ProjectFormModal({
  editing,
  editingProjectId,
  records,
  projects,
  activeAreas,
  name,
  purpose,
  areaIds,
  horizon,
  targetDate,
  progressMode,
  manualProgress,
  indicatorLabel,
  mode,
  status,
  frontsText,
  requiresEpistemicTag,
  isFavorite,
  uid,
  isTestMode,
  sharedScope,
  onSharedScopeChange,
  error,
  onNameChange,
  onPurposeChange,
  onToggleArea,
  onHorizonChange,
  onTargetDateChange,
  onProgressModeChange,
  onManualProgressChange,
  onIndicatorLabelChange,
  onModeChange,
  onStatusChange,
  onFrontsTextChange,
  onRequiresEpistemicChange,
  onIsFavoriteChange,
  onSubmit,
  onClose,
}: ProjectFormModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-modal-title"
      onClick={onClose}
    >
      <form
        onSubmit={onSubmit}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6"
      >
        <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] pb-3">
          <h2 id="project-modal-title" className="font-display text-lg font-semibold">
            {editing ? 'Editar projeto' : 'Novo projeto'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar formulário de projeto"
            className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <div>
            <label htmlFor="proj-name" className="mb-1 block text-xs text-[var(--muted)]">
              Nome do projeto
            </label>
            <input
              id="proj-name"
              type="text"
              value={name}
              onChange={(e) => onNameChange(e.target.value)}
              placeholder="Ex.: Série de artigos sobre mobilidade"
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
            />
            {error && (
              <p className="mt-1 text-xs text-[var(--status-alert)]" role="alert">
                {error}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="proj-purpose" className="mb-1 block text-xs text-[var(--muted)]">
              Finalidade / Propósito
            </label>
            <MentionAutocompleteField
              id="proj-purpose"
              multiline
              rows={2}
              value={purpose}
              onChangeValue={onPurposeChange}
              records={records}
              projects={projects}
              excludeProjectId={editingProjectId}
              placeholder="Por que este projeto existe e o que busca alcançar? (use @ ou [[ para vincular)"
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="proj-horizon" className="mb-1 block text-xs text-[var(--muted)]">
                Horizonte
              </label>
              <select
                id="proj-horizon"
                value={horizon}
                onChange={(e) => onHorizonChange(e.target.value as ObjectiveHorizon)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
              >
                {(Object.keys(OBJECTIVE_HORIZON_LABELS) as ObjectiveHorizon[]).map((h) => (
                  <option key={h} value={h}>
                    {OBJECTIVE_HORIZON_LABELS[h]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="proj-status" className="mb-1 block text-xs text-[var(--muted)]">
                Situação
              </label>
              <select
                id="proj-status"
                value={status}
                onChange={(e) => onStatusChange(e.target.value as ProjectStatus)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
              >
                {(Object.keys(PROJECT_STATUS_LABELS) as ProjectStatus[]).map((s) => (
                  <option key={s} value={s}>
                    {PROJECT_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="proj-target-date" className="mb-1 block text-xs text-[var(--muted)]">
                Prazo-alvo (opcional)
              </label>
              <input
                id="proj-target-date"
                type="date"
                value={targetDate}
                onChange={(e) => onTargetDateChange(e.target.value)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="proj-mode" className="mb-1 block text-xs text-[var(--muted)]">
                Estrutura
              </label>
              <select
                id="proj-mode"
                value={mode}
                onChange={(e) => onModeChange(e.target.value as ProjectMode)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
              >
                {(['simples', 'complexo', 'continuo'] as ProjectMode[]).map((m) => (
                  <option key={m} value={m}>
                    {PROJECT_MODE_LABELS[m]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="proj-progress-mode" className="mb-1 block text-xs text-[var(--muted)]">
                Modo de progresso
              </label>
              <select
                id="proj-progress-mode"
                value={progressMode}
                onChange={(e) => onProgressModeChange(e.target.value as 'auto' | 'manual')}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
              >
                <option value="auto">Automático (por tarefas)</option>
                <option value="manual">Manual (percentual)</option>
              </select>
            </div>
          </div>

          {progressMode === 'manual' && (
            <div>
              <div className="mb-1 flex items-center justify-between text-xs text-[var(--muted)]">
                <label htmlFor="proj-manual-progress">Avanço manual</label>
                <span className="font-mono-tabular font-medium text-[var(--foreground)]">
                  {manualProgress}%
                </span>
              </div>
              <input
                id="proj-manual-progress"
                type="range"
                min={0}
                max={100}
                step={5}
                value={manualProgress}
                onChange={(e) => onManualProgressChange(Number(e.target.value))}
                className="w-full accent-[var(--accent)]"
              />
            </div>
          )}

          <div>
            <label htmlFor="proj-indicator" className="mb-1 block text-xs text-[var(--muted)]">
              Indicador de avanço (opcional)
            </label>
            <input
              id="proj-indicator"
              type="text"
              value={indicatorLabel}
              onChange={(e) => onIndicatorLabelChange(e.target.value)}
              placeholder="Ex.: 4 artigos publicados até junho"
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
            />
          </div>

          {mode !== 'simples' && (
            <div>
              <label htmlFor="proj-fronts" className="mb-1 block text-xs text-[var(--muted)]">
                Frentes de trabalho (separadas por vírgula)
              </label>
              <input
                id="proj-fronts"
                type="text"
                value={frontsText}
                onChange={(e) => onFrontsTextChange(e.target.value)}
                placeholder="Ex.: Pesquisa, Produção, Publicação, Histórico"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
              />
            </div>
          )}

          <fieldset>
            <legend className="mb-1.5 text-xs text-[var(--muted)]">
              Áreas relacionadas (pode escolher mais de uma)
            </legend>
            <div className="flex flex-wrap gap-1.5">
              {activeAreas.map((a) => {
                const active = areaIds.includes(a.id);
                return (
                  <button
                    key={a.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onToggleArea(a.id)}
                    className={`rounded-md border px-2.5 py-1 text-xs transition-colors ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                        : 'border-[var(--border)] text-[var(--muted)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {a.name}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="space-y-3 border-t border-[var(--border)] pt-3 text-xs">
            <SharedScopeSelector
              id="proj-shared-scope"
              uid={uid}
              isTestMode={isTestMode}
              value={sharedScope}
              onChange={onSharedScopeChange}
            />
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={isFavorite}
                onChange={(e) => onIsFavoriteChange(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              <span>Marcar como favorito (fixar no topo e em Em destaque)</span>
            </label>
          </div>
        </div>

        <div className="mt-6 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:bg-[var(--surface-subtle)]"
          >
            Cancelar
          </button>
          <button
            type="submit"
            className="min-h-[40px] rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
          >
            {editing ? 'Salvar projeto' : 'Criar projeto'}
          </button>
        </div>
      </form>
    </div>
  );
}

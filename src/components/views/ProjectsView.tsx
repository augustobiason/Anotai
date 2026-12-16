import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Calendar,
  Check,
  Compass,
  ExternalLink,
  FolderKanban,
  HardDrive,
  ListChecks,
  Mail,
  Pencil,
  Plus,
  Scale,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../ConfirmDialog';
import { useAnotai } from '../../context/AnotaiContext';
import type {
  EpistemicType,
  KnowledgeRecord,
  ObjectiveHorizon,
  Project,
  ProjectMode,
  ProjectStatus,
} from '../../types/anotai';
import {
  EPISTEMIC_LABELS,
  EXTERNAL_PROVIDER_LABELS,
  OBJECTIVE_HORIZON_LABELS,
  PRIVACY_LABELS,
  PROJECT_MODE_LABELS,
  PROJECT_STATUS_LABELS,
  RECORD_TYPE_LABELS,
} from '../../types/anotai';
import {
  computeEpistemicBreakdown,
  computeProjectOverallProgress,
  filterRecords,
  isSafeUrl,
  isTaskRecordType,
  resolveProjectHorizon,
  sortWithFavoritesAndOrder,
  validateProjectInput,
} from '../../utils/domain';
import { formatShortDate, toYmd } from '../../utils/format';
import { sanitizeExternalUrl } from '../../utils/googleWorkspace';

type WorkspaceSection = 'registros' | 'acoes' | 'notas' | 'referencias';

export function ProjectsView() {
  const {
    projects,
    areas,
    records,
    externalRefs,
    selectedProjectId,
    setSelectedProjectId,
    projectsInitialTab,
    setProjectsInitialTab,
    openProjectWorkspace,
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
    reorderRoutineTask,
    toggleFavoriteRecord,
    notify,
  } = useAnotai();

  const [tab, setTab] = useState<'projetos' | 'oportunidades'>(projectsInitialTab);
  const [horizonFilter, setHorizonFilter] = useState<ObjectiveHorizon | 'todos'>('todos');
  const [statusFilter, setStatusFilter] = useState<ProjectStatus | 'todos'>('todos');
  const [areaFilter, setAreaFilter] = useState<string>('todas');
  const [oppStatusFilter, setOppStatusFilter] = useState<
    'todas' | 'aguardando' | 'ativo' | 'concluido'
  >('todas');
  const [workspaceSection, setWorkspaceSection] = useState<WorkspaceSection>('registros');
  const [activeFront, setActiveFront] = useState<string>('todas');
  const [epistemicFilter, setEpistemicFilter] = useState<EpistemicType | 'todos'>('todos');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    setTab(projectsInitialTab);
  }, [projectsInitialTab]);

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
  const [error, setError] = useState('');

  const areaById = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const activeAreas = useMemo(() => areas.filter((a) => !a.archived), [areas]);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId]
  );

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

  const opportunities = useMemo(() => {
    const filtered = records.filter((r) => {
      if (r.recordType !== 'oportunidade' && !r.opportunityMeta) return false;
      if (r.status === 'arquivado' || r.archivedAt !== null) return false;
      if (oppStatusFilter !== 'todas' && r.status !== oppStatusFilter) return false;
      if (areaFilter !== 'todas' && !r.areaIds.includes(areaFilter)) return false;
      return true;
    });
    return sortWithFavoritesAndOrder(filtered, (a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [records, oppStatusFilter, areaFilter]);

  const activeProjectsCount = useMemo(
    () => projects.filter((p) => p.status !== 'arquivado').length,
    [projects]
  );

  const openOppCount = useMemo(
    () =>
      records.filter(
        (r) =>
          (r.recordType === 'oportunidade' || Boolean(r.opportunityMeta)) &&
          r.status !== 'arquivado' &&
          r.archivedAt === null
      ).length,
    [records]
  );

  const confirmDeleteProj = useMemo(
    () => (confirmDeleteId ? projects.find((p) => p.id === confirmDeleteId) ?? null : null),
    [confirmDeleteId, projects]
  );

  const openWorkspace = (id: string) => {
    setActiveFront('todas');
    setEpistemicFilter('todos');
    setWorkspaceSection('registros');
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
    };

    if (editingProj) {
      await updateProject(editingProj.id, payload);
    } else {
      await createProject(payload);
    }
    setFormOpen(false);
  };

  const handleConvertOppToAction = async (opp: KnowledgeRecord) => {
    const step = opp.opportunityMeta?.nextStep?.trim();
    await createRecord({
      recordType: 'tarefa',
      title: step ? `${step} (${opp.title})` : `Avaliar oportunidade: ${opp.title}`,
      content: opp.opportunityMeta?.decision
        ? `Decisão registrada: ${opp.opportunityMeta.decision}`
        : opp.content,
      areaIds: opp.areaIds,
      projectId: opp.projectId,
      frontName: opp.frontName,
      isFlexible: true,
      scheduledDate: toYmd(),
    });
    notify('Tarefa flexível criada em Tarefas de hoje.', 'ok');
  };

  const handleConvertOppToProject = async (opp: KnowledgeRecord) => {
    const created = await createProject({
      name: opp.title,
      purpose: opp.content || opp.opportunityMeta?.benefits || '',
      areaIds: opp.areaIds,
      horizon: 'medio',
      mode: 'simples',
      status: 'em_desenvolvimento',
      fronts: [],
      isFeatured: false,
      isFavorite: false,
      requiresEpistemicTag: false,
    });
    openProjectWorkspace(created.id);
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
      isFlexible: true,
    });
    setTaskTitle('');
    setTaskFront('');
    setTaskDate('');
    notify(
      taskDate
        ? 'Tarefa adicionada ao projeto e agendada em O seu dia hoje e no Calendário.'
        : 'Tarefa adicionada à aba Tarefas do projeto.',
      'ok'
    );
  };

  if (selectedProject) {
    const projectRecordsAll = records.filter(
      (r) => r.projectId === selectedProject.id && r.status !== 'arquivado' && r.archivedAt === null
    );
    const projectActions = sortWithFavoritesAndOrder(
      projectRecordsAll.filter((r) => isTaskRecordType(r.recordType)),
      (a, b) => {
        const da = a.scheduledDate ?? '9999-12-31';
        const db = b.scheduledDate ?? '9999-12-31';
        if (da !== db) return da.localeCompare(db);
        return a.createdAt.localeCompare(b.createdAt);
      }
    );
    const unscheduledProjectActions = projectActions.filter(
      (r) => !r.scheduledDate && !r.startDate && !r.endDate
    );
    const scheduledProjectActions = projectActions.filter(
      (r) => Boolean(r.scheduledDate || r.startDate || r.endDate)
    );
    const taskProg = computeProjectOverallProgress(selectedProject, records);
    const selectedHorizon = resolveProjectHorizon(selectedProject);
    const selectedIsFav = Boolean(selectedProject.isFavorite || selectedProject.isFeatured);

    const projectNotesAll = projectRecordsAll.filter((r) => r.recordType === 'nota');
    const projectReferencesAll = projectRecordsAll.filter((r) => r.recordType === 'referencia');
    const projectRefs = externalRefs.filter((r) => r.projectId === selectedProject.id);

    const filtered = filterRecords(records, {
      query: '',
      areaId: 'todas',
      projectId: selectedProject.id,
      frontName: activeFront,
      recordType: 'todos',
      epistemicType: epistemicFilter,
      privacyLevel: 'todos',
      tag: 'todas',
      includeArchived: false,
    });
    const filteredNotes = projectNotesAll.filter(
      (r) => activeFront === 'todas' || r.frontName === activeFront
    );
    const filteredReferences = projectReferencesAll.filter(
      (r) => activeFront === 'todas' || r.frontName === activeFront
    );
    const breakdown = computeEpistemicBreakdown(projectRecordsAll);
    const areaNames = selectedProject.areaIds
      .map((id) => areaById.get(id))
      .filter(Boolean)
      .join(' · ');

    const quickAddLabel =
      workspaceSection === 'acoes'
        ? 'Nova tarefa'
        : workspaceSection === 'notas'
          ? 'Nova nota'
          : workspaceSection === 'referencias'
            ? 'Nova referência'
            : 'Adicionar registro';

    const quickAddRecordType =
      workspaceSection === 'acoes'
        ? 'tarefa'
        : workspaceSection === 'notas'
          ? 'nota'
          : workspaceSection === 'referencias'
            ? 'referencia'
            : selectedProject.requiresEpistemicTag
              ? 'referencia'
              : 'nota';

    return (
      <div className="space-y-8">
        <div>
          <button
            type="button"
            onClick={() => {
              setSelectedProjectId(null);
              setActiveFront('todas');
              setEpistemicFilter('todos');
              setWorkspaceSection('registros');
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--muted)] hover:text-[var(--foreground)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Voltar para Projetos
          </button>

          <div className="mt-4 flex flex-col justify-between gap-4 border-b border-[var(--border)] pb-6 sm:flex-row sm:items-end">
            <div className="max-w-3xl">
              <p className="text-xs text-[var(--muted)]">
                {OBJECTIVE_HORIZON_LABELS[selectedHorizon]} · {PROJECT_MODE_LABELS[selectedProject.mode]} ·{' '}
                {PROJECT_STATUS_LABELS[selectedProject.status]}
                {areaNames ? ` · ${areaNames}` : ''}
                {selectedProject.targetDate ? (
                  <>
                    {' · Meta '}
                    <span className="font-mono-tabular">
                      {formatShortDate(selectedProject.targetDate)}
                    </span>
                  </>
                ) : (
                  ''
                )}
              </p>
              <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight">
                {selectedProject.name}
              </h1>
              {selectedProject.purpose && (
                <p className="mt-2 text-[15px] leading-relaxed text-[var(--muted)]">
                  {selectedProject.purpose}
                </p>
              )}
              {selectedProject.indicatorLabel && (
                <p className="mt-2 text-xs text-[var(--muted)]">
                  Indicador: <span className="font-medium text-[var(--foreground)]">{selectedProject.indicatorLabel}</span>
                </p>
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
                    recordType: quickAddRecordType,
                    areaIds: selectedProject.areaIds.slice(0, 1),
                    projectId: selectedProject.id,
                    frontName:
                      activeFront !== 'todas'
                        ? activeFront
                        : selectedProject.fronts[0] ?? null,
                    epistemicType: epistemicFilter !== 'todos' ? epistemicFilter : 'nao_definido',
                  })
                }
                className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
              >
                <Plus className="h-3.5 w-3.5" />
                {quickAddLabel}
              </button>
            </div>
          </div>
        </div>

        {/* Workspace primary section switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="max-w-full overflow-x-auto pb-1">
            <div
              role="tablist"
              aria-label="Seções do projeto"
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--surface-subtle)] p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={workspaceSection === 'registros'}
                onClick={() => setWorkspaceSection('registros')}
                className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  workspaceSection === 'registros'
                    ? 'bg-[var(--surface)] text-[var(--foreground)]'
                    : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                }`}
              >
                Registros ({projectRecordsAll.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={workspaceSection === 'acoes'}
                onClick={() => setWorkspaceSection('acoes')}
                className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  workspaceSection === 'acoes'
                    ? 'bg-[var(--surface)] text-[var(--foreground)]'
                    : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                }`}
              >
                Tarefas ({projectActions.filter((a) => a.status !== 'concluido').length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={workspaceSection === 'notas'}
                onClick={() => setWorkspaceSection('notas')}
                className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  workspaceSection === 'notas'
                    ? 'bg-[var(--surface)] text-[var(--foreground)]'
                    : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                }`}
              >
                Notas ({projectNotesAll.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={workspaceSection === 'referencias'}
                onClick={() => setWorkspaceSection('referencias')}
                className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  workspaceSection === 'referencias'
                    ? 'bg-[var(--surface)] text-[var(--foreground)]'
                    : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                }`}
              >
                Referências ({projectReferencesAll.length + projectRefs.length})
              </button>
            </div>
          </div>

          {(taskProg.total > 0 || taskProg.source === 'manual') && (
            <div className="flex items-center gap-2.5 text-xs text-[var(--muted)]">
              <div className="h-1.5 w-24 overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-200 ease-out"
                  style={{ width: `${taskProg.percent}%` }}
                />
              </div>
              <span className="font-mono-tabular font-medium text-[var(--foreground)]">
                {taskProg.source === 'manual'
                  ? `${taskProg.percent}% (manual)`
                  : `${taskProg.completed}/${taskProg.total} (${taskProg.percent}%)`}
              </span>
            </div>
          )}
        </div>

        {/* SECTION: REGISTROS */}
        {workspaceSection === 'registros' && (
          <div className="space-y-6">
            {/* Epistemic Rigor Strip — single-elevation hairline grid */}
            {selectedProject.requiresEpistemicTag && (
              <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--foreground)]">
                    <Scale className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                    <span>Distinção epistêmica dos registros</span>
                  </div>
                  {epistemicFilter !== 'todos' && (
                    <button
                      type="button"
                      onClick={() => setEpistemicFilter('todos')}
                      className="text-xs font-medium text-[var(--accent)] hover:underline"
                    >
                      Mostrar todas as naturezas
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] sm:grid-cols-5">
                  {breakdown.map((item, idx) => {
                    const active = epistemicFilter === item.type;
                    return (
                      <button
                        key={item.type}
                        type="button"
                        onClick={() =>
                          setEpistemicFilter((prev) => (prev === item.type ? 'todos' : item.type))
                        }
                        aria-pressed={active}
                        className={`border-[var(--border)] px-4 py-3 text-left transition-colors ${
                          idx > 0 ? 'sm:border-l' : ''
                        } ${idx % 2 === 1 ? 'border-l sm:border-l' : ''} ${
                          idx >= 2 ? 'border-t sm:border-t-0' : ''
                        } ${
                          active
                            ? 'bg-[var(--accent-soft)]'
                            : 'hover:bg-[var(--surface-subtle)]'
                        }`}
                      >
                        <p
                          className={`text-xs ${
                            active ? 'font-semibold text-[var(--accent)]' : 'text-[var(--muted)]'
                          }`}
                        >
                          {item.label}
                        </p>
                        <p
                          className={`font-mono-tabular mt-1 text-xl font-medium ${
                            active ? 'text-[var(--accent)]' : 'text-[var(--foreground)]'
                          }`}
                        >
                          {item.count}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Project Fronts Segmented Navigation */}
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
                    Todas as frentes ({projectRecordsAll.length})
                  </button>
                  {selectedProject.fronts.map((front) => {
                    const count = projectRecordsAll.filter((r) => r.frontName === front).length;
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

            {/* Records list */}
            <section>
              <div className="flex items-baseline justify-between border-b border-[var(--border)] pb-3">
                <h2 className="text-sm font-semibold">
                  {activeFront === 'todas' ? 'Registros do projeto' : activeFront}
                  {epistemicFilter !== 'todos' ? ` · ${EPISTEMIC_LABELS[epistemicFilter]}` : ''}
                </h2>
                <span className="font-mono-tabular text-xs text-[var(--muted)]">
                  {filtered.length} {filtered.length === 1 ? 'item' : 'itens'}
                </span>
              </div>

              {filtered.length === 0 ? (
                <div className="py-12 text-center">
                  <p className="text-sm text-[var(--muted)]">
                    Nenhum registro encontrado nesta combinação de frente e natureza.
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      openQuickCapture({
                        recordType: selectedProject.requiresEpistemicTag ? 'referencia' : 'nota',
                        areaIds: selectedProject.areaIds.slice(0, 1),
                        projectId: selectedProject.id,
                        frontName: activeFront !== 'todas' ? activeFront : null,
                        epistemicType: epistemicFilter !== 'todos' ? epistemicFilter : 'nao_definido',
                      })
                    }
                    className="mt-3 text-xs font-medium text-[var(--accent)] hover:underline"
                  >
                    Criar primeiro registro aqui
                  </button>
                </div>
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {filtered.map((rec) => (
                    <li key={rec.id} className="py-4">
                      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
                        <button
                          type="button"
                          onClick={() => setOpenRecordId(rec.id)}
                          className="group min-w-0 flex-1 text-left"
                        >
                          <h3 className="font-display text-lg font-medium text-[var(--foreground)] group-hover:text-[var(--accent)]">
                            {rec.title}
                          </h3>
                          <p className="mt-1 text-xs text-[var(--muted)]">
                            <strong className="font-medium text-[var(--foreground)]">
                              {rec.epistemicType !== 'nao_definido'
                                ? EPISTEMIC_LABELS[rec.epistemicType]
                                : RECORD_TYPE_LABELS[rec.recordType]}
                            </strong>
                            {rec.epistemicType !== 'nao_definido'
                              ? ` · ${RECORD_TYPE_LABELS[rec.recordType]}`
                              : ''}
                            {rec.frontName ? ` · ${rec.frontName}` : ''}
                            {rec.privacyLevel !== 'pessoal'
                              ? ` · ${PRIVACY_LABELS[rec.privacyLevel]}`
                              : ''}
                            {rec.sourceLabel ? ` · Fonte: ${rec.sourceLabel}` : ''}
                          </p>
                          {rec.content && rec.content !== rec.title && (
                            <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[var(--muted)]">
                              {rec.content}
                            </p>
                          )}
                          {rec.tags.length > 0 && (
                            <p className="mt-2 text-xs text-[var(--muted-soft)]">
                              {rec.tags.map((t) => t.label).join(' · ')}
                            </p>
                          )}
                        </button>

                        <div className="flex shrink-0 items-center gap-3 text-xs text-[var(--muted-soft)]">
                          {rec.sourceUrl && isSafeUrl(rec.sourceUrl) && (
                            <a
                              href={rec.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={`Abrir fonte de "${rec.title}"`}
                              className="text-[var(--muted)] hover:text-[var(--accent)]"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          )}
                          <span className="font-mono-tabular">
                            v{rec.version} · {formatShortDate(rec.updatedAt)}
                          </span>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}

        {/* SECTION: TAREFAS DO PROJETO */}
        {workspaceSection === 'acoes' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border)] pb-3">
              <div>
                <h2 className="font-display text-xl font-semibold">Tarefas do projeto</h2>
                <p className="mt-0.5 text-xs text-[var(--muted)]">
                  Tarefas sem data permanecem nesta aba do projeto. Tarefas com data aparecem
                  automaticamente em O seu dia hoje e no Calendário com a tag do projeto.
                </p>
              </div>
              <span className="font-mono-tabular text-xs font-medium text-[var(--foreground)]">
                {taskProg.total > 0
                  ? `${taskProg.completed} de ${taskProg.total} concluídas (${taskProg.percent}%)`
                  : '0 tarefas'}
              </span>
            </div>

            {projectActions.length === 0 ? (
              <div className="py-8 text-center">
                <p className="text-sm text-[var(--muted)]">
                  Nenhuma tarefa vinculada a este projeto ainda.
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                {unscheduledProjectActions.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-[var(--muted)]">
                      Tarefas do projeto (sem data definida · {unscheduledProjectActions.length})
                    </p>
                    <ul className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5">
                      {unscheduledProjectActions.map((rec, idx) => {
                        const done = rec.status === 'concluido';
                        const orderedIds = unscheduledProjectActions.map((a) => a.id);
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
                                    { status: done ? 'ativo' : 'concluido' },
                                    done ? 'Tarefa reaberta' : 'Tarefa concluída'
                                  )
                                }
                                aria-label={done ? `Reabrir "${rec.title}"` : `Concluir "${rec.title}"`}
                                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border ${
                                  done
                                    ? 'border-[var(--status-ok)] bg-[var(--status-ok)] text-white'
                                    : 'border-[var(--border-strong)] hover:border-[var(--accent)]'
                                }`}
                              >
                                {done && <Check className="h-3.5 w-3.5" strokeWidth={2.4} />}
                              </button>
                              <div className="min-w-0 flex-1">
                                <button
                                  type="button"
                                  onClick={() => setOpenRecordId(rec.id)}
                                  className={`text-left text-sm font-medium hover:text-[var(--accent)] ${
                                    done ? 'text-[var(--muted)] line-through' : 'text-[var(--foreground)]'
                                  }`}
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
                                      className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--muted)]"
                                    >
                                      #{t.label}
                                    </span>
                                  ))}
                                </p>
                              </div>
                            </div>
                            <div className="ml-8 flex shrink-0 items-center gap-1.5 sm:ml-0">
                              <span className="font-mono-tabular mr-1 text-xs text-[var(--muted-soft)]">
                                Sem data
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
                                className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
                                  rec.isFavorite
                                    ? 'text-[var(--accent)]'
                                    : 'text-[var(--muted)] hover:bg-[var(--surface-subtle)]'
                                }`}
                              >
                                <Star className={`h-3.5 w-3.5 ${rec.isFavorite ? 'fill-current' : ''}`} />
                              </button>
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => void reorderRoutineTask(rec.id, 'up', orderedIds)}
                                aria-label={`Mover tarefa "${rec.title}" para cima`}
                                className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === unscheduledProjectActions.length - 1}
                                onClick={() => void reorderRoutineTask(rec.id, 'down', orderedIds)}
                                aria-label={`Mover tarefa "${rec.title}" para baixo`}
                                className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {scheduledProjectActions.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-[var(--muted)]">
                      Agendadas em O seu dia hoje e no Calendário ({scheduledProjectActions.length})
                    </p>
                    <ul className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5">
                      {scheduledProjectActions.map((rec, idx) => {
                        const done = rec.status === 'concluido';
                        const orderedIds = scheduledProjectActions.map((a) => a.id);
                        const dateDisplay = rec.scheduledDate
                          ? formatShortDate(rec.scheduledDate)
                          : rec.startDate
                            ? formatShortDate(rec.startDate)
                            : rec.endDate
                              ? formatShortDate(rec.endDate)
                              : 'Agendada';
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
                                    { status: done ? 'ativo' : 'concluido' },
                                    done ? 'Tarefa reaberta' : 'Tarefa concluída'
                                  )
                                }
                                aria-label={done ? `Reabrir "${rec.title}"` : `Concluir "${rec.title}"`}
                                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border ${
                                  done
                                    ? 'border-[var(--status-ok)] bg-[var(--status-ok)] text-white'
                                    : 'border-[var(--border-strong)] hover:border-[var(--accent)]'
                                }`}
                              >
                                {done && <Check className="h-3.5 w-3.5" strokeWidth={2.4} />}
                              </button>
                              <div className="min-w-0 flex-1">
                                <button
                                  type="button"
                                  onClick={() => setOpenRecordId(rec.id)}
                                  className={`text-left text-sm font-medium hover:text-[var(--accent)] ${
                                    done ? 'text-[var(--muted)] line-through' : 'text-[var(--foreground)]'
                                  }`}
                                >
                                  {rec.title}
                                </button>
                                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--muted)]">
                                  <span className="rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--foreground)]">
                                    Calendário / Dia
                                  </span>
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
                                      className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--muted)]"
                                    >
                                      #{t.label}
                                    </span>
                                  ))}
                                </p>
                              </div>
                            </div>
                            <div className="ml-8 flex shrink-0 items-center gap-1.5 sm:ml-0">
                              <span className="font-mono-tabular mr-1 text-xs text-[var(--muted-soft)]">
                                {dateDisplay}
                                {rec.scheduledTime ? ` · ${rec.scheduledTime}` : ''}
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
                                className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
                                  rec.isFavorite
                                    ? 'text-[var(--accent)]'
                                    : 'text-[var(--muted)] hover:bg-[var(--surface-subtle)]'
                                }`}
                              >
                                <Star className={`h-3.5 w-3.5 ${rec.isFavorite ? 'fill-current' : ''}`} />
                              </button>
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => void reorderRoutineTask(rec.id, 'up', orderedIds)}
                                aria-label={`Mover tarefa "${rec.title}" para cima`}
                                className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === scheduledProjectActions.length - 1}
                                onClick={() => void reorderRoutineTask(rec.id, 'down', orderedIds)}
                                aria-label={`Mover tarefa "${rec.title}" para baixo`}
                                className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {/* Quick-add project task */}
            <form
              onSubmit={(e) => void handleQuickAddProjectTask(e, selectedProject)}
              className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
            >
              <p className="text-xs font-semibold text-[var(--foreground)]">
                Adicionar tarefa no projeto
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label htmlFor="proj-task-title" className="mb-1 block text-xs text-[var(--muted)]">
                    Título da tarefa
                  </label>
                  <input
                    id="proj-task-title"
                    type="text"
                    value={taskTitle}
                    onChange={(e) => {
                      setTaskTitle(e.target.value);
                      if (taskError) setTaskError('');
                    }}
                    placeholder="Ex.: Publicar versão revisada da coluna"
                    className="min-h-[42px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base sm:text-sm"
                  />
                </div>
                {selectedProject.fronts.length > 0 && (
                  <div>
                    <label htmlFor="proj-task-front" className="mb-1 block text-xs text-[var(--muted)]">
                      Frente (opcional)
                    </label>
                    <select
                      id="proj-task-front"
                      value={taskFront}
                      onChange={(e) => setTaskFront(e.target.value)}
                      className="min-h-[42px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base sm:text-xs"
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
                <div>
                  <label htmlFor="proj-task-date" className="mb-1 block text-xs text-[var(--muted)]">
                    Data planejada (opcional)
                  </label>
                  <input
                    id="proj-task-date"
                    type="date"
                    value={taskDate}
                    onChange={(e) => setTaskDate(e.target.value)}
                    className="min-h-[42px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base sm:text-xs"
                  />
                </div>
              </div>
              {taskError && (
                <p className="text-xs text-[var(--status-alert)]" role="alert">
                  {taskError}
                </p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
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
                  className="text-xs font-medium text-[var(--muted)] hover:text-[var(--foreground)] hover:underline"
                >
                  Abrir formulário completo (etiquetas e horário)
                </button>
                <button
                  type="submit"
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Adicionar tarefa
                </button>
              </div>
            </form>
          </div>
        )}

        {/* SECTION: NOTAS DO PROJETO */}
        {workspaceSection === 'notas' && (
          <div className="space-y-6">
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
                    Todas as frentes ({projectNotesAll.length})
                  </button>
                  {selectedProject.fronts.map((front) => {
                    const count = projectNotesAll.filter((r) => r.frontName === front).length;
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

            <section>
              <div className="flex items-baseline justify-between border-b border-[var(--border)] pb-3">
                <h2 className="text-sm font-semibold">
                  {activeFront === 'todas' ? 'Notas do projeto' : `Notas · ${activeFront}`}
                </h2>
                <span className="font-mono-tabular text-xs text-[var(--muted)]">
                  {filteredNotes.length} {filteredNotes.length === 1 ? 'nota' : 'notas'}
                </span>
              </div>

              {filteredNotes.length === 0 ? (
                <div className="py-12 text-center">
                  <p className="text-sm text-[var(--muted)]">
                    Nenhuma nota vinculada a este projeto nesta frente.
                  </p>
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
                    className="mt-3 text-xs font-medium text-[var(--accent)] hover:underline"
                  >
                    Criar primeira nota aqui
                  </button>
                </div>
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {filteredNotes.map((rec) => (
                    <li key={rec.id} className="py-4">
                      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
                        <button
                          type="button"
                          onClick={() => setOpenRecordId(rec.id)}
                          className="group min-w-0 flex-1 text-left"
                        >
                          <h3 className="font-display text-lg font-medium text-[var(--foreground)] group-hover:text-[var(--accent)]">
                            {rec.title}
                          </h3>
                          <p className="mt-1 text-xs text-[var(--muted)]">
                            <strong className="font-medium text-[var(--foreground)]">
                              {rec.epistemicType !== 'nao_definido'
                                ? EPISTEMIC_LABELS[rec.epistemicType]
                                : RECORD_TYPE_LABELS[rec.recordType]}
                            </strong>
                            {rec.frontName ? ` · ${rec.frontName}` : ''}
                            {rec.privacyLevel !== 'pessoal'
                              ? ` · ${PRIVACY_LABELS[rec.privacyLevel]}`
                              : ''}
                          </p>
                          {rec.content && rec.content !== rec.title && (
                            <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[var(--muted)]">
                              {rec.content}
                            </p>
                          )}
                          {rec.tags.length > 0 && (
                            <p className="mt-2 text-xs text-[var(--muted-soft)]">
                              {rec.tags.map((t) => t.label).join(' · ')}
                            </p>
                          )}
                        </button>

                        <div className="flex shrink-0 items-center gap-3 text-xs text-[var(--muted-soft)]">
                          <span className="font-mono-tabular">
                            v{rec.version} · {formatShortDate(rec.updatedAt)}
                          </span>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}

        {/* SECTION: REFERÊNCIAS DO PROJETO */}
        {workspaceSection === 'referencias' && (
          <div className="space-y-8">
            <div className="space-y-6">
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
                      Todas as frentes ({projectReferencesAll.length})
                    </button>
                    {selectedProject.fronts.map((front) => {
                      const count = projectReferencesAll.filter(
                        (r) => r.frontName === front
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

              <section>
                <div className="flex items-baseline justify-between border-b border-[var(--border)] pb-3">
                  <h2 className="text-sm font-semibold">
                    {activeFront === 'todas'
                      ? 'Referências do projeto'
                      : `Referências · ${activeFront}`}
                  </h2>
                  <span className="font-mono-tabular text-xs text-[var(--muted)]">
                    {filteredReferences.length}{' '}
                    {filteredReferences.length === 1 ? 'referência' : 'referências'}
                  </span>
                </div>

                {filteredReferences.length === 0 ? (
                  <div className="py-10 text-center">
                    <p className="text-sm text-[var(--muted)]">
                      Nenhuma referência registrada neste projeto nesta frente.
                    </p>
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
                      className="mt-3 text-xs font-medium text-[var(--accent)] hover:underline"
                    >
                      Criar primeira referência aqui
                    </button>
                  </div>
                ) : (
                  <ul className="divide-y divide-[var(--border)]">
                    {filteredReferences.map((rec) => (
                      <li key={rec.id} className="py-4">
                        <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
                          <button
                            type="button"
                            onClick={() => setOpenRecordId(rec.id)}
                            className="group min-w-0 flex-1 text-left"
                          >
                            <h3 className="font-display text-lg font-medium text-[var(--foreground)] group-hover:text-[var(--accent)]">
                              {rec.title}
                            </h3>
                            <p className="mt-1 text-xs text-[var(--muted)]">
                              <strong className="font-medium text-[var(--foreground)]">
                                {rec.epistemicType !== 'nao_definido'
                                  ? EPISTEMIC_LABELS[rec.epistemicType]
                                  : RECORD_TYPE_LABELS[rec.recordType]}
                              </strong>
                              {rec.frontName ? ` · ${rec.frontName}` : ''}
                              {rec.privacyLevel !== 'pessoal'
                                ? ` · ${PRIVACY_LABELS[rec.privacyLevel]}`
                                : ''}
                              {rec.sourceLabel ? ` · Fonte: ${rec.sourceLabel}` : ''}
                            </p>
                            {rec.content && rec.content !== rec.title && (
                              <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[var(--muted)]">
                                {rec.content}
                              </p>
                            )}
                            {rec.tags.length > 0 && (
                              <p className="mt-2 text-xs text-[var(--muted-soft)]">
                                {rec.tags.map((t) => t.label).join(' · ')}
                              </p>
                            )}
                          </button>

                          <div className="flex shrink-0 items-center gap-3 text-xs text-[var(--muted-soft)]">
                            {rec.sourceUrl && isSafeUrl(rec.sourceUrl) && (
                              <a
                                href={rec.sourceUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Abrir fonte de "${rec.title}"`}
                                className="text-[var(--muted)] hover:text-[var(--accent)]"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                            )}
                            <span className="font-mono-tabular">
                              v{rec.version} · {formatShortDate(rec.updatedAt)}
                            </span>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            {/* Linked Google external references (Drive, Gmail, Calendar) */}
            <section className="space-y-3 border-t border-[var(--border)] pt-6">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="font-display inline-block text-base font-semibold text-[var(--foreground)]">
                    Referências externas (Google)
                  </h2>
                  <p className="font-mono-tabular mt-0.5 text-xs text-[var(--muted)]">
                    {projectRefs.length}{' '}
                    {projectRefs.length === 1 ? 'vínculo salvo' : 'vínculos salvos'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openIntegrations('drive')}
                    className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                  >
                    <HardDrive className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                    <span>Vincular Drive</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openIntegrations('gmail')}
                    className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                  >
                    <Mail className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                    <span>Capturar Gmail</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openIntegrations('calendar')}
                    className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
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
                <ul className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                  {projectRefs.map((ref) => {
                    const safeUrl = sanitizeExternalUrl(ref.url);
                    return (
                      <li
                        key={ref.id}
                        className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-[var(--foreground)]">
                            {ref.title}
                          </p>
                          <p className="font-mono-tabular text-xs text-[var(--muted)]">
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
            </section>
          </div>
        )}

        {formOpen && (
          <ProjectFormModal
            editing={Boolean(editingProj)}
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
          <h1 className="font-display text-3xl font-semibold tracking-tight">
            {tab === 'projetos' ? 'Projetos' : 'Oportunidades'}
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--muted)]">
            {tab === 'projetos'
              ? 'Objetivos e iniciativas reunidos por horizonte — do curto prazo ao contínuo, com progresso acompanhado pelas tarefas vinculadas.'
              : 'Análise estruturada de convites, ideias promissoras e frentes possíveis — benefícios, condições, riscos e decisão.'}
          </p>
        </div>
        {tab === 'projetos' ? (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex min-h-[40px] self-start items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)] sm:self-auto"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2} />
            Novo projeto
          </button>
        ) : (
          <button
            type="button"
            onClick={() => openQuickCapture({ recordType: 'nota', opportunityMeta: {} })}
            className="inline-flex min-h-[40px] self-start items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)] sm:self-auto"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2} />
            Nova oportunidade
          </button>
        )}
      </header>

      {/* Primary tabs (Projetos vs Oportunidades) + Area filter */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-4">
        <div
          role="tablist"
          aria-label="Seções de Projetos"
          className="inline-flex items-center gap-1 rounded-lg bg-[var(--surface-subtle)] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'projetos'}
            onClick={() => {
              setTab('projetos');
              setProjectsInitialTab('projetos');
            }}
            className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
              tab === 'projetos'
                ? 'bg-[var(--surface)] text-[var(--foreground)]'
                : 'text-[var(--muted)] hover:text-[var(--foreground)]'
            }`}
          >
            Projetos ({activeProjectsCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'oportunidades'}
            onClick={() => {
              setTab('oportunidades');
              setProjectsInitialTab('oportunidades');
            }}
            className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
              tab === 'oportunidades'
                ? 'bg-[var(--surface)] text-[var(--foreground)]'
                : 'text-[var(--muted)] hover:text-[var(--foreground)]'
            }`}
          >
            Oportunidades ({openOppCount})
          </button>
        </div>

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

      {tab === 'projetos' ? (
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
                          <p className="text-xs text-[var(--muted)]">
                            {OBJECTIVE_HORIZON_LABELS[projHorizon]} · {PROJECT_STATUS_LABELS[proj.status]}
                            {proj.targetDate ? (
                              <>
                                {' · Meta '}
                                <span className="font-mono-tabular">
                                  {formatShortDate(proj.targetDate)}
                                </span>
                              </>
                            ) : (
                              ''
                            )}
                          </p>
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
      ) : (
        <div className="space-y-6">
          <div className="overflow-x-auto pb-1">
            <div className="inline-flex items-center gap-1 rounded-lg bg-[var(--surface-subtle)] p-1">
              {(
                [
                  { id: 'todas', label: 'Todas' },
                  { id: 'aguardando', label: 'Aguardando decisão' },
                  { id: 'ativo', label: 'Em andamento' },
                  { id: 'concluido', label: 'Concluídas' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setOppStatusFilter(opt.id)}
                  className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    oppStatusFilter === opt.id
                      ? 'bg-[var(--surface)] text-[var(--foreground)]'
                      : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {opportunities.length === 0 ? (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-6 py-12 text-center">
              <Compass
                className="mx-auto h-6 w-6 text-[var(--muted-soft)]"
                strokeWidth={1.6}
                aria-hidden="true"
              />
              <p className="mt-3 text-sm text-[var(--muted)]">
                Nenhuma oportunidade registrada neste filtro.
              </p>
              <button
                type="button"
                onClick={() => openQuickCapture({ recordType: 'nota', opportunityMeta: {} })}
                className="mt-3 text-xs font-medium text-[var(--accent)] hover:underline"
              >
                Registrar oportunidade
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {opportunities.map((opp) => {
                const areaNames = opp.areaIds
                  .map((id) => areaById.get(id))
                  .filter(Boolean)
                  .join(' · ');
                const proj = opp.projectId ? projectById.get(opp.projectId) : null;
                const meta = opp.opportunityMeta ?? {};
                const deadline = meta.deadline || opp.dueDate || null;

                return (
                  <article
                    key={opp.id}
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6"
                  >
                    <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                      <div className="min-w-0">
                        <p className="text-xs text-[var(--muted)]">
                          {opp.status === 'aguardando'
                            ? 'Aguardando decisão'
                            : opp.status === 'concluido'
                              ? 'Decisão concluída'
                              : 'Em andamento'}
                          {areaNames ? ` · ${areaNames}` : ''}
                          {proj ? ` · ${proj.name}` : ''}
                          {deadline ? (
                            <>
                              {' · Prazo '}
                              <span className="font-mono-tabular">
                                {formatShortDate(deadline)}
                              </span>
                            </>
                          ) : (
                            ''
                          )}
                        </p>
                        <button
                          type="button"
                          onClick={() => setOpenRecordId(opp.id)}
                          className="mt-1 text-left font-display text-xl font-semibold text-[var(--foreground)] hover:text-[var(--accent)]"
                        >
                          {opp.title}
                        </button>
                        {opp.content && (
                          <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--muted)]">
                            {opp.content}
                          </p>
                        )}
                      </div>
                      <span className="font-mono-tabular shrink-0 text-xs text-[var(--muted-soft)]">
                        {formatShortDate(opp.updatedAt)}
                      </span>
                    </div>

                    <div className="mt-5 grid grid-cols-1 border-y border-[var(--border)] text-xs sm:grid-cols-2">
                      <div className="py-3 sm:border-r sm:border-[var(--border)] sm:pr-4">
                        <p className="font-semibold text-[var(--foreground)]">Benefícios</p>
                        <p className="mt-1 leading-relaxed text-[var(--muted)]">
                          {meta.benefits || 'Ainda não detalhados.'}
                        </p>
                      </div>
                      <div className="border-t border-[var(--border)] py-3 sm:border-t-0 sm:pl-4">
                        <p className="font-semibold text-[var(--foreground)]">
                          Condições necessárias
                        </p>
                        <p className="mt-1 leading-relaxed text-[var(--muted)]">
                          {meta.conditions || 'Ainda não detalhadas.'}
                        </p>
                      </div>
                      <div className="border-t border-[var(--border)] py-3 sm:border-r sm:pr-4">
                        <p className="font-semibold text-[var(--foreground)]">
                          Riscos e limitações
                        </p>
                        <p className="mt-1 leading-relaxed text-[var(--muted)]">
                          {meta.risks || 'Ainda não avaliados.'}
                        </p>
                      </div>
                      <div className="border-t border-[var(--border)] py-3 sm:pl-4">
                        <p className="font-semibold text-[var(--foreground)]">
                          Decisão e próximo passo
                        </p>
                        <p className="mt-1 leading-relaxed text-[var(--muted)]">
                          {meta.decision ? `${meta.decision} ` : ''}
                          {meta.nextStep || (!meta.decision ? 'Definir ao editar.' : '')}
                        </p>
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => setOpenRecordId(opp.id)}
                        className="font-medium text-[var(--foreground)] underline-offset-4 hover:underline"
                      >
                        Editar análise completa
                      </button>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleConvertOppToAction(opp)}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                        >
                          <ListChecks className="h-3.5 w-3.5" strokeWidth={1.75} />
                          Criar tarefa hoje
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleConvertOppToProject(opp)}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                        >
                          <FolderKanban className="h-3.5 w-3.5" strokeWidth={1.75} />
                          Converter em projeto
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {formOpen && (
        <ProjectFormModal
          editing={Boolean(editingProj)}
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
            <textarea
              id="proj-purpose"
              rows={2}
              value={purpose}
              onChange={(e) => onPurposeChange(e.target.value)}
              placeholder="Por que este projeto existe e o que busca alcançar?"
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

          <div className="space-y-2 border-t border-[var(--border)] pt-3 text-xs">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={isFavorite}
                onChange={(e) => onIsFavoriteChange(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              <span>Marcar como favorito (fixar no topo e em Em destaque)</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={requiresEpistemicTag}
                onChange={(e) => onRequiresEpistemicChange(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              <span>
                Exibir painel de distinção epistêmica (classificação assistida por IA)
              </span>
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

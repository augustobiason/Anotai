import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Calendar,
  Check,
  ExternalLink,
  HardDrive,
  Layers,
  Mail,
  Pencil,
  Plus,
  Scale,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import { useAnotai } from '../../context/AnotaiContext';
import type {
  EpistemicType,
  Objective,
  Project,
  ProjectMode,
  ProjectStatus,
} from '../../types/anotai';
import {
  EPISTEMIC_LABELS,
  EXTERNAL_PROVIDER_LABELS,
  PRIVACY_LABELS,
  PROJECT_MODE_LABELS,
  PROJECT_STATUS_LABELS,
  RECORD_TYPE_LABELS,
} from '../../types/anotai';
import {
  computeEpistemicBreakdown,
  computeProjectMilestoneProgress,
  filterRecords,
  isSafeUrl,
  validateMilestoneInput,
  validateProjectInput,
} from '../../utils/domain';
import { formatShortDate } from '../../utils/format';
import { sanitizeExternalUrl } from '../../utils/googleWorkspace';

type WorkspaceSection = 'registros' | 'marcos' | 'acoes';

export function ProjectsView() {
  const {
    projects,
    areas,
    objectives,
    milestones,
    records,
    externalRefs,
    selectedProjectId,
    setSelectedProjectId,
    setActiveModule,
    openIntegrations,
    openQuickCapture,
    setOpenRecordId,
    createProject,
    updateProject,
    createMilestone,
    updateMilestone,
    reorderMilestone,
    deleteMilestone,
    updateRecord,
    notify,
  } = useAnotai();

  const [statusFilter, setStatusFilter] = useState<ProjectStatus | 'todos'>('todos');
  const [workspaceSection, setWorkspaceSection] = useState<WorkspaceSection>('registros');
  const [activeFront, setActiveFront] = useState<string>('todas');
  const [epistemicFilter, setEpistemicFilter] = useState<EpistemicType | 'todos'>('todos');

  // Milestone inline form
  const [msTitle, setMsTitle] = useState('');
  const [msDesc, setMsDesc] = useState('');
  const [msFront, setMsFront] = useState('');
  const [msDate, setMsDate] = useState('');
  const [msError, setMsError] = useState('');

  // Project modal form
  const [formOpen, setFormOpen] = useState(false);
  const [editingProj, setEditingProj] = useState<Project | null>(null);
  const [name, setName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [areaIds, setAreaIds] = useState<string[]>([]);
  const [objectiveId, setObjectiveId] = useState<string>('');
  const [mode, setMode] = useState<ProjectMode>('simples');
  const [status, setStatus] = useState<ProjectStatus>('em_desenvolvimento');
  const [nextAction, setNextAction] = useState('');
  const [frontsText, setFrontsText] = useState('');
  const [requiresEpistemicTag, setRequiresEpistemicTag] = useState(false);
  const [isFeatured, setIsFeatured] = useState(false);
  const [error, setError] = useState('');

  const areaById = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);
  const objectiveById = useMemo(() => new Map(objectives.map((o) => [o.id, o])), [objectives]);
  const activeAreas = useMemo(() => areas.filter((a) => !a.archived), [areas]);
  const activeObjectives = useMemo(
    () => objectives.filter((o) => o.status !== 'arquivado'),
    [objectives]
  );

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId]
  );

  const visibleProjects = useMemo(() => {
    return projects
      .filter((p) =>
        statusFilter === 'todos' ? p.status !== 'arquivado' : p.status === statusFilter
      )
      .sort((a, b) => {
        if (a.slug === 'politica-avare') return -1;
        if (b.slug === 'politica-avare') return 1;
        if (a.isFeatured !== b.isFeatured) return a.isFeatured ? -1 : 1;
        return a.createdAt.localeCompare(b.createdAt);
      });
  }, [projects, statusFilter]);

  const openWorkspace = (id: string) => {
    setActiveFront('todas');
    setEpistemicFilter('todos');
    setWorkspaceSection('registros');
    setMsError('');
    setSelectedProjectId(id);
  };

  const openCreate = () => {
    setEditingProj(null);
    setName('');
    setPurpose('');
    setAreaIds([]);
    setObjectiveId('');
    setMode('simples');
    setStatus('em_desenvolvimento');
    setNextAction('');
    setFrontsText('');
    setRequiresEpistemicTag(false);
    setIsFeatured(false);
    setError('');
    setFormOpen(true);
  };

  const openEdit = (proj: Project) => {
    setEditingProj(proj);
    setName(proj.name);
    setPurpose(proj.purpose);
    setAreaIds(proj.areaIds);
    setObjectiveId(proj.objectiveId ?? '');
    setMode(proj.mode);
    setStatus(proj.status);
    setNextAction(proj.nextAction);
    setFrontsText(proj.fronts.join(', '));
    setRequiresEpistemicTag(proj.requiresEpistemicTag);
    setIsFeatured(proj.isFeatured);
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
      objectiveId: objectiveId || null,
      mode,
      status,
      nextAction,
      fronts,
      requiresEpistemicTag,
      isFeatured,
    };

    if (editingProj) {
      await updateProject(editingProj.id, payload);
    } else {
      await createProject(payload);
    }
    setFormOpen(false);
  };

  const handleAddMilestone = async (e: React.FormEvent, projectId: string) => {
    e.preventDefault();
    const check = validateMilestoneInput(msTitle);
    if (!check.valid) {
      setMsError(check.errors.title ?? 'Informe o nome da etapa.');
      return;
    }
    setMsError('');
    await createMilestone({
      projectId,
      title: msTitle,
      description: msDesc,
      frontName: msFront || null,
      targetDate: msDate || null,
    });
    setMsTitle('');
    setMsDesc('');
    setMsFront('');
    setMsDate('');
  };

  if (selectedProject) {
    const projectRecordsAll = records.filter(
      (r) => r.projectId === selectedProject.id && r.status !== 'arquivado' && r.archivedAt === null
    );
    const projectActions = projectRecordsAll.filter(
      (r) => r.recordType === 'acao' || r.recordType === 'compromisso'
    );
    const projectMilestones = milestones
      .filter((m) => m.projectId === selectedProject.id)
      .sort((a, b) => a.order - b.order);
    const msProg = computeProjectMilestoneProgress(selectedProject.id, milestones);
    const linkedObjective = selectedProject.objectiveId
      ? objectiveById.get(selectedProject.objectiveId) ?? null
      : null;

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
    const breakdown = computeEpistemicBreakdown(projectRecordsAll);
    const areaNames = selectedProject.areaIds
      .map((id) => areaById.get(id))
      .filter(Boolean)
      .join(' · ');

    const supportsMilestones = selectedProject.mode !== 'simples' || projectMilestones.length > 0;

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
                {PROJECT_MODE_LABELS[selectedProject.mode]} ·{' '}
                {PROJECT_STATUS_LABELS[selectedProject.status]}
                {areaNames ? ` · ${areaNames}` : ''}
              </p>
              <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight">
                {selectedProject.name}
              </h1>
              {selectedProject.purpose && (
                <p className="mt-2 text-[15px] leading-relaxed text-[var(--muted)]">
                  {selectedProject.purpose}
                </p>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs">
                {selectedProject.nextAction && (
                  <p className="text-[var(--foreground)]">
                    <strong className="font-semibold">Próxima ação:</strong>{' '}
                    <span className="text-[var(--muted)]">{selectedProject.nextAction}</span>
                  </p>
                )}
                {linkedObjective && (
                  <button
                    type="button"
                    onClick={() => setActiveModule('objetivos')}
                    className="inline-flex items-start gap-1.5 text-left text-[var(--muted)] hover:text-[var(--accent)]"
                  >
                    <Target className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span>Objetivo: {linkedObjective.title}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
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
                onClick={() =>
                  openQuickCapture({
                    recordType:
                      workspaceSection === 'acoes'
                        ? 'acao'
                        : selectedProject.requiresEpistemicTag
                          ? 'referencia'
                          : 'nota',
                    areaIds: selectedProject.areaIds.slice(0, 1),
                    projectId: selectedProject.id,
                    frontName:
                      activeFront !== 'todas'
                        ? activeFront
                        : selectedProject.fronts[0] ?? null,
                    epistemicType:
                      epistemicFilter !== 'todos'
                        ? epistemicFilter
                        : selectedProject.requiresEpistemicTag
                          ? 'fato'
                          : 'nao_definido',
                  })
                }
                className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
              >
                <Plus className="h-3.5 w-3.5" />
                {workspaceSection === 'acoes' ? 'Nova ação' : 'Adicionar registro'}
              </button>
            </div>
          </div>
        </div>

        {/* Progressive complexity expansion banner for simple projects */}
        {selectedProject.mode === 'simples' && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)]/60 px-4 py-3 text-xs">
            <span className="flex items-center gap-2 text-[var(--muted)]">
              <Layers className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
              Projeto em modo simples. Quando precisar de etapas, marcos e frentes, expanda com um
              clique.
            </span>
            <button
              type="button"
              onClick={() => {
                void updateProject(selectedProject.id, { mode: 'complexo' }).then(() => {
                  setWorkspaceSection('marcos');
                  notify('Expandido para modo complexo com etapas e marcos.', 'ok');
                });
              }}
              className="font-medium text-[var(--accent)] underline-offset-4 hover:underline"
            >
              Expandir para modo complexo
            </button>
          </div>
        )}

        {/* Workspace primary section switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3">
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
            {supportsMilestones && (
              <button
                type="button"
                role="tab"
                aria-selected={workspaceSection === 'marcos'}
                onClick={() => setWorkspaceSection('marcos')}
                className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  workspaceSection === 'marcos'
                    ? 'bg-[var(--surface)] text-[var(--foreground)]'
                    : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                }`}
              >
                Etapas e marcos ({msProg.completed}/{msProg.total})
              </button>
            )}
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
              Ações ({projectActions.filter((a) => a.status !== 'concluido').length})
            </button>
          </div>

          {supportsMilestones && msProg.total > 0 && (
            <div className="flex items-center gap-2.5 text-xs text-[var(--muted)]">
              <div className="h-1.5 w-24 overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                <div
                  className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-200 ease-out"
                  style={{ width: `${msProg.percent}%` }}
                />
              </div>
              <span className="font-mono-tabular font-medium text-[var(--foreground)]">
                {msProg.percent}%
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

        {/* SECTION: ETAPAS E MARCOS */}
        {workspaceSection === 'marcos' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border)] pb-3">
              <div>
                <h2 className="font-display text-xl font-semibold">Etapas e marcos</h2>
                <p className="mt-0.5 text-xs text-[var(--muted)]">
                  Acompanhe o avanço por entregas concretas. Se este projeto estiver vinculado a um
                  objetivo automático, o progresso é atualizado junto.
                </p>
              </div>
              <span className="font-mono-tabular text-xs font-medium text-[var(--foreground)]">
                {msProg.completed} de {msProg.total} concluídas ({msProg.percent}%)
              </span>
            </div>

            {projectMilestones.length === 0 ? (
              <p className="py-6 text-sm text-[var(--muted)]">
                Nenhuma etapa cadastrada ainda. Adicione a primeira abaixo.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5">
                {projectMilestones.map((ms, idx) => (
                  <li
                    key={ms.id}
                    className="flex flex-col justify-between gap-3 py-4 sm:flex-row sm:items-start"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <button
                        type="button"
                        onClick={() =>
                          void updateMilestone(ms.id, { completed: !ms.completed }).then(() =>
                            notify(
                              ms.completed ? 'Etapa reaberta.' : 'Etapa concluída.',
                              'ok'
                            )
                          )
                        }
                        aria-pressed={ms.completed}
                        aria-label={
                          ms.completed ? `Reabrir etapa "${ms.title}"` : `Concluir etapa "${ms.title}"`
                        }
                        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors ${
                          ms.completed
                            ? 'border-[var(--status-ok)] bg-[var(--status-ok)] text-white'
                            : 'border-[var(--border-strong)] hover:border-[var(--accent)]'
                        }`}
                      >
                        {ms.completed && <Check className="h-3.5 w-3.5" strokeWidth={2.4} />}
                      </button>
                      <div className="min-w-0">
                        <p
                          className={`text-sm font-medium ${
                            ms.completed
                              ? 'text-[var(--muted)] line-through'
                              : 'text-[var(--foreground)]'
                          }`}
                        >
                          {ms.title}
                        </p>
                        {ms.description && (
                          <p className="mt-0.5 text-xs leading-relaxed text-[var(--muted)]">
                            {ms.description}
                          </p>
                        )}
                        <p className="mt-1 text-xs text-[var(--muted-soft)]">
                          {ms.frontName ? `${ms.frontName}` : 'Geral'}
                          {ms.targetDate ? (
                            <>
                              {' · Meta '}
                              <span className="font-mono-tabular">
                                {formatShortDate(ms.targetDate)}
                              </span>
                            </>
                          ) : (
                            ''
                          )}
                          {ms.completed && ms.completedAt ? (
                            <>
                              {' · Concluída em '}
                              <span className="font-mono-tabular">
                                {formatShortDate(ms.completedAt)}
                              </span>
                            </>
                          ) : (
                            ''
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="ml-8 flex shrink-0 items-center gap-1 sm:ml-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => void reorderMilestone(ms.id, 'up')}
                        aria-label={`Mover etapa "${ms.title}" para cima`}
                        className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === projectMilestones.length - 1}
                        onClick={() => void reorderMilestone(ms.id, 'down')}
                        aria-label={`Mover etapa "${ms.title}" para baixo`}
                        className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] disabled:opacity-30"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteMilestone(ms.id)}
                        aria-label={`Remover etapa "${ms.title}"`}
                        className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {/* Add milestone form */}
            <form
              onSubmit={(e) => void handleAddMilestone(e, selectedProject.id)}
              className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
            >
              <p className="text-xs font-semibold text-[var(--foreground)]">
                Adicionar etapa ou marco
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label htmlFor="ms-title" className="mb-1 block text-xs text-[var(--muted)]">
                    Título da etapa
                  </label>
                  <input
                    id="ms-title"
                    type="text"
                    value={msTitle}
                    onChange={(e) => {
                      setMsTitle(e.target.value);
                      if (msError) setMsError('');
                    }}
                    placeholder="Ex.: Publicar versão revisada da coluna"
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="ms-desc" className="mb-1 block text-xs text-[var(--muted)]">
                    Descrição curta (opcional)
                  </label>
                  <input
                    id="ms-desc"
                    type="text"
                    value={msDesc}
                    onChange={(e) => setMsDesc(e.target.value)}
                    placeholder="Critério de conclusão ou notas..."
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs"
                  />
                </div>
                {selectedProject.fronts.length > 0 && (
                  <div>
                    <label htmlFor="ms-front" className="mb-1 block text-xs text-[var(--muted)]">
                      Frente (opcional)
                    </label>
                    <select
                      id="ms-front"
                      value={msFront}
                      onChange={(e) => setMsFront(e.target.value)}
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs"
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
                  <label htmlFor="ms-date" className="mb-1 block text-xs text-[var(--muted)]">
                    Data-alvo (opcional)
                  </label>
                  <input
                    id="ms-date"
                    type="date"
                    value={msDate}
                    onChange={(e) => setMsDate(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs"
                  />
                </div>
              </div>
              {msError && (
                <p className="text-xs text-[var(--status-alert)]" role="alert">
                  {msError}
                </p>
              )}
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Adicionar etapa
                </button>
              </div>
            </form>
          </div>
        )}

        {/* SECTION: AÇÕES DO PROJETO */}
        {workspaceSection === 'acoes' && (
          <div className="space-y-4">
            <div className="flex items-baseline justify-between border-b border-[var(--border)] pb-3">
              <h2 className="font-display text-xl font-semibold">Ações e compromissos</h2>
              <span className="font-mono-tabular text-xs text-[var(--muted)]">
                {projectActions.length} {projectActions.length === 1 ? 'item' : 'itens'}
              </span>
            </div>
            {projectActions.length === 0 ? (
              <div className="py-10 text-center">
                <p className="text-sm text-[var(--muted)]">
                  Nenhuma ação vinculada a este projeto ainda.
                </p>
                <button
                  type="button"
                  onClick={() =>
                    openQuickCapture({
                      recordType: 'acao',
                      projectId: selectedProject.id,
                      areaIds: selectedProject.areaIds.slice(0, 1),
                    })
                  }
                  className="mt-3 text-xs font-medium text-[var(--accent)] hover:underline"
                >
                  Criar ação para este projeto
                </button>
              </div>
            ) : (
              <ul className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5">
                {projectActions.map((rec) => {
                  const done = rec.status === 'concluido';
                  return (
                    <li
                      key={rec.id}
                      className="flex items-center justify-between gap-3 py-3.5"
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <button
                          type="button"
                          onClick={() =>
                            void updateRecord(
                              rec.id,
                              { status: done ? 'ativo' : 'concluido' },
                              done ? 'Ação reaberta' : 'Ação concluída'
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
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => setOpenRecordId(rec.id)}
                            className={`text-left text-sm font-medium hover:text-[var(--accent)] ${
                              done ? 'text-[var(--muted)] line-through' : 'text-[var(--foreground)]'
                            }`}
                          >
                            {rec.title}
                          </button>
                          <p className="mt-0.5 text-xs text-[var(--muted)]">
                            {rec.recordType === 'compromisso' && !rec.isFlexible
                              ? 'Compromisso fixo'
                              : 'Flexível'}
                            {rec.frontName ? ` · ${rec.frontName}` : ''}
                          </p>
                        </div>
                      </div>
                      <span className="font-mono-tabular shrink-0 text-xs text-[var(--muted-soft)]">
                        {rec.scheduledDate ? formatShortDate(rec.scheduledDate) : 'Sem data'}
                        {rec.scheduledTime ? ` · ${rec.scheduledTime}` : ''}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {/* Linked Google external references (Drive, Gmail, Calendar) */}
        {(() => {
          const projectRefs = externalRefs.filter((r) => r.projectId === selectedProject.id);
          return (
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
          );
        })()}

        {formOpen && (
          <ProjectFormModal
            editing={Boolean(editingProj)}
            activeAreas={activeAreas}
            activeObjectives={activeObjectives}
            name={name}
            purpose={purpose}
            areaIds={areaIds}
            objectiveId={objectiveId}
            mode={mode}
            status={status}
            nextAction={nextAction}
            frontsText={frontsText}
            requiresEpistemicTag={requiresEpistemicTag}
            isFeatured={isFeatured}
            error={error}
            onNameChange={(v) => {
              setName(v);
              if (error) setError('');
            }}
            onPurposeChange={setPurpose}
            onToggleArea={(id) =>
              setAreaIds((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
            }
            onObjectiveIdChange={setObjectiveId}
            onModeChange={setMode}
            onStatusChange={setStatus}
            onNextActionChange={setNextAction}
            onFrontsTextChange={setFrontsText}
            onRequiresEpistemicChange={setRequiresEpistemicTag}
            onIsFeaturedChange={setIsFeatured}
            onSubmit={handleSave}
            onClose={() => setFormOpen(false)}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">Projetos</h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--muted)]">
            Acompanhamento proporcional à complexidade: projetos simples, estruturados com etapas e
            marcos ou iniciativas contínuas sem data artificial de conclusão.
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

      {/* Status filter */}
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

      {visibleProjects.length === 0 ? (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] py-12 text-center text-sm text-[var(--muted)]">
          Nenhum projeto nesta situação.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {visibleProjects.map((proj) => {
            const areaNames = proj.areaIds
              .map((id) => areaById.get(id))
              .filter(Boolean)
              .join(' · ');
            const recCount = records.filter(
              (r) => r.projectId === proj.id && r.status !== 'arquivado' && r.archivedAt === null
            ).length;
            const msProg = computeProjectMilestoneProgress(proj.id, milestones);

            return (
              <div
                key={proj.id}
                className="flex flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 transition-colors hover:border-[var(--border-strong)]"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => openWorkspace(proj.id)}
                      className="group text-left"
                    >
                      <p className="text-xs text-[var(--muted)]">
                        {PROJECT_MODE_LABELS[proj.mode]} · {PROJECT_STATUS_LABELS[proj.status]}
                      </p>
                      <h2 className="mt-1 font-display text-xl font-semibold text-[var(--foreground)] group-hover:text-[var(--accent)]">
                        {proj.name}
                      </h2>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(proj)}
                      aria-label={`Editar projeto "${proj.name}"`}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">{proj.purpose}</p>

                  {proj.fronts.length > 0 && (
                    <p className="mt-3 text-xs text-[var(--muted-soft)]">
                      Frentes: {proj.fronts.join(' · ')}
                    </p>
                  )}

                  {msProg.total > 0 && (
                    <div className="mt-3 flex items-center gap-3 text-xs text-[var(--muted)]">
                      <div className="h-1 flex-1 overflow-hidden rounded-full bg-[var(--surface-subtle)]">
                        <div
                          className="h-full rounded-full bg-[var(--accent)]"
                          style={{ width: `${msProg.percent}%` }}
                        />
                      </div>
                      <span className="font-mono-tabular shrink-0 text-[11px]">
                        {msProg.completed}/{msProg.total} etapas ({msProg.percent}%)
                      </span>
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

      {formOpen && (
        <ProjectFormModal
          editing={Boolean(editingProj)}
          activeAreas={activeAreas}
          activeObjectives={activeObjectives}
          name={name}
          purpose={purpose}
          areaIds={areaIds}
          objectiveId={objectiveId}
          mode={mode}
          status={status}
          nextAction={nextAction}
          frontsText={frontsText}
          requiresEpistemicTag={requiresEpistemicTag}
          isFeatured={isFeatured}
          error={error}
          onNameChange={(v) => {
            setName(v);
            if (error) setError('');
          }}
          onPurposeChange={setPurpose}
          onToggleArea={(id) =>
            setAreaIds((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
          }
          onObjectiveIdChange={setObjectiveId}
          onModeChange={setMode}
          onStatusChange={setStatus}
          onNextActionChange={setNextAction}
          onFrontsTextChange={setFrontsText}
          onRequiresEpistemicChange={setRequiresEpistemicTag}
          onIsFeaturedChange={setIsFeatured}
          onSubmit={handleSave}
          onClose={() => setFormOpen(false)}
        />
      )}
    </div>
  );
}

interface ProjectFormModalProps {
  editing: boolean;
  activeAreas: Array<{ id: string; name: string }>;
  activeObjectives: Objective[];
  name: string;
  purpose: string;
  areaIds: string[];
  objectiveId: string;
  mode: ProjectMode;
  status: ProjectStatus;
  nextAction: string;
  frontsText: string;
  requiresEpistemicTag: boolean;
  isFeatured: boolean;
  error: string;
  onNameChange: (v: string) => void;
  onPurposeChange: (v: string) => void;
  onToggleArea: (id: string) => void;
  onObjectiveIdChange: (v: string) => void;
  onModeChange: (v: ProjectMode) => void;
  onStatusChange: (v: ProjectStatus) => void;
  onNextActionChange: (v: string) => void;
  onFrontsTextChange: (v: string) => void;
  onRequiresEpistemicChange: (v: boolean) => void;
  onIsFeaturedChange: (v: boolean) => void;
  onSubmit: (e: React.FormEvent) => void;
  onClose: () => void;
}

function ProjectFormModal({
  editing,
  activeAreas,
  activeObjectives,
  name,
  purpose,
  areaIds,
  objectiveId,
  mode,
  status,
  nextAction,
  frontsText,
  requiresEpistemicTag,
  isFeatured,
  error,
  onNameChange,
  onPurposeChange,
  onToggleArea,
  onObjectiveIdChange,
  onModeChange,
  onStatusChange,
  onNextActionChange,
  onFrontsTextChange,
  onRequiresEpistemicChange,
  onIsFeaturedChange,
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
              Finalidade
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
          </div>

          <div>
            <label htmlFor="proj-objective" className="mb-1 block text-xs text-[var(--muted)]">
              Objetivo vinculado (opcional)
            </label>
            <select
              id="proj-objective"
              value={objectiveId}
              onChange={(e) => onObjectiveIdChange(e.target.value)}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
            >
              <option value="">Nenhum objetivo vinculado</option>
              {activeObjectives.map((obj) => (
                <option key={obj.id} value={obj.id}>
                  {obj.title}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="proj-next" className="mb-1 block text-xs text-[var(--muted)]">
              Próxima ação concreta
            </label>
            <input
              id="proj-next"
              type="text"
              value={nextAction}
              onChange={(e) => onNextActionChange(e.target.value)}
              placeholder="O que destrava o próximo avanço?"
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
                checked={isFeatured}
                onChange={(e) => onIsFeaturedChange(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              <span>Destacar no painel Início</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={requiresEpistemicTag}
                onChange={(e) => onRequiresEpistemicChange(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              <span>
                Exibir painel de distinção epistêmica (fato, interpretação, opinião, hipótese,
                proposta)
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

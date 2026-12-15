import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  FolderKanban,
  ListChecks,
  Pencil,
  Plus,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import { useAnotai } from '../../context/AnotaiContext';
import type {
  KnowledgeRecord,
  Objective,
  ObjectiveHorizon,
  ProjectStatus,
} from '../../types/anotai';
import {
  OBJECTIVE_HORIZON_LABELS,
  PROJECT_STATUS_LABELS,
} from '../../types/anotai';
import {
  computeObjectiveProgress,
  isTaskRecordType,
  validateObjectiveInput,
} from '../../utils/domain';
import { formatShortDate, toYmd } from '../../utils/format';
import { ConfirmDialog } from '../ConfirmDialog';

type ActiveTab = 'objetivos' | 'oportunidades';

export function ObjectivesView() {
  const {
    objectivesInitialTab,
    objectives,
    areas,
    projects,
    records,
    createObjective,
    updateObjective,
    deleteObjective,
    createProject,
    createRecord,
    updateRecord,
    openProjectWorkspace,
    setOpenRecordId,
    openQuickCapture,
    notify,
  } = useAnotai();

  const [tab, setTab] = useState<ActiveTab>(objectivesInitialTab);
  const [statusFilter, setStatusFilter] = useState<ProjectStatus | 'todos'>('todos');
  const [areaFilter, setAreaFilter] = useState<string>('todas');
  const [oppStatusFilter, setOppStatusFilter] = useState<'todas' | 'aguardando' | 'ativo' | 'concluido'>('todas');
  const [quickTitleByObj, setQuickTitleByObj] = useState<Record<string, string>>({});
  const [quickDateByObj, setQuickDateByObj] = useState<Record<string, string>>({});
  const [expandedTasksByObj, setExpandedTasksByObj] = useState<Record<string, boolean>>({});

  const [formOpen, setFormOpen] = useState(false);
  const [editingObj, setEditingObj] = useState<Objective | null>(null);
  const [title, setTitle] = useState('');
  const [purpose, setPurpose] = useState('');
  const [areaIds, setAreaIds] = useState<string[]>([]);
  const [horizon, setHorizon] = useState<ObjectiveHorizon>('medio');
  const [status, setStatus] = useState<ProjectStatus>('em_desenvolvimento');
  const [targetDate, setTargetDate] = useState('');
  const [progressMode, setProgressMode] = useState<'auto' | 'manual'>('auto');
  const [manualProgress, setManualProgress] = useState(0);
  const [indicatorLabel, setIndicatorLabel] = useState('');
  const [error, setError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    setTab(objectivesInitialTab);
  }, [objectivesInitialTab]);

  const activeAreas = useMemo(() => areas.filter((a) => !a.archived), [areas]);
  const areaById = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const visibleObjectives = useMemo(() => {
    return objectives.filter((obj) => {
      if (statusFilter === 'todos') {
        if (obj.status === 'arquivado') return false;
      } else if (obj.status !== statusFilter) {
        return false;
      }
      if (areaFilter !== 'todas' && !obj.areaIds.includes(areaFilter)) return false;
      return true;
    });
  }, [objectives, statusFilter, areaFilter]);

  const opportunities = useMemo(() => {
    return records
      .filter((r) => {
        if (r.recordType !== 'oportunidade' && !r.opportunityMeta) return false;
        if (r.status === 'arquivado' || r.archivedAt !== null) return false;
        if (oppStatusFilter !== 'todas' && r.status !== oppStatusFilter) return false;
        if (areaFilter !== 'todas' && !r.areaIds.includes(areaFilter)) return false;
        return true;
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [records, oppStatusFilter, areaFilter]);

  const openCreate = () => {
    setEditingObj(null);
    setTitle('');
    setPurpose('');
    setAreaIds(areaFilter !== 'todas' ? [areaFilter] : []);
    setHorizon('medio');
    setStatus('em_desenvolvimento');
    setTargetDate('');
    setProgressMode('auto');
    setManualProgress(0);
    setIndicatorLabel('');
    setError('');
    setFormOpen(true);
  };

  const openEdit = (obj: Objective) => {
    setEditingObj(obj);
    setTitle(obj.title);
    setPurpose(obj.purpose);
    setAreaIds(obj.areaIds);
    setHorizon(obj.horizon);
    setStatus(obj.status);
    setTargetDate(obj.targetDate ?? '');
    setProgressMode(obj.progressMode);
    setManualProgress(obj.manualProgress);
    setIndicatorLabel(obj.indicatorLabel);
    setError('');
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateObjectiveInput(title);
    if (!check.valid) {
      setError(check.errors.title ?? 'Informe um título válido.');
      return;
    }
    const payload = {
      title,
      purpose,
      areaIds,
      horizon,
      status,
      targetDate: targetDate || null,
      progressMode,
      manualProgress,
      indicatorLabel,
    };
    if (editingObj) {
      await updateObjective(editingObj.id, payload);
    } else {
      await createObjective(payload);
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

  const handleQuickAddObjectiveTask = async (e: React.FormEvent, obj: Objective) => {
    e.preventDefault();
    const clean = (quickTitleByObj[obj.id] ?? '').trim();
    if (!clean) return;
    const schedDate = quickDateByObj[obj.id] || null;
    await createRecord({
      recordType: 'tarefa',
      title: clean,
      content: '',
      objectiveId: obj.id,
      areaIds: obj.areaIds.slice(0, 1),
      scheduledDate: schedDate,
      isFlexible: true,
    });
    setQuickTitleByObj((prev) => ({ ...prev, [obj.id]: '' }));
    setQuickDateByObj((prev) => ({ ...prev, [obj.id]: '' }));
    notify('Tarefa adicionada ao objetivo.', 'ok');
  };

  const handleConvertOppToProject = async (opp: KnowledgeRecord) => {
    const created = await createProject({
      name: opp.title,
      purpose: opp.content || opp.opportunityMeta?.benefits || '',
      areaIds: opp.areaIds,
      mode: 'simples',
      status: 'em_desenvolvimento',
      fronts: [],
      isFeatured: false,
      requiresEpistemicTag: false,
    });
    openProjectWorkspace(created.id);
  };

  const confirmDeleteObj = confirmDeleteId
    ? objectives.find((o) => o.id === confirmDeleteId) ?? null
    : null;

  const activeObjCount = objectives.filter((o) => o.status === 'em_desenvolvimento').length;
  const openOppCount = records.filter(
    (r) =>
      (r.recordType === 'oportunidade' || Boolean(r.opportunityMeta)) &&
      r.status !== 'arquivado' &&
      r.archivedAt === null
  ).length;

  return (
    <div className="space-y-8">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">
            {tab === 'objetivos' ? 'Objetivos' : 'Oportunidades'}
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--muted)]">
            {tab === 'objetivos'
              ? 'Direções pessoais conectadas às áreas da vida e aos projetos ativos, com avanço acompanhado sem rigidez artificial.'
              : 'Análise estruturada de convites, ideias promissoras e frentes possíveis — benefícios, condições, riscos e decisão.'}
          </p>
        </div>
        {tab === 'objetivos' ? (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex min-h-[40px] self-start items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)] sm:self-auto"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2} />
            Novo objetivo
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

      {/* Primary module tabs + area filter */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-4">
        <div
          role="tablist"
          aria-label="Seções de Objetivos"
          className="inline-flex items-center gap-1 rounded-lg bg-[var(--surface-subtle)] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'objetivos'}
            onClick={() => setTab('objetivos')}
            className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
              tab === 'objetivos'
                ? 'bg-[var(--surface)] text-[var(--foreground)]'
                : 'text-[var(--muted)] hover:text-[var(--foreground)]'
            }`}
          >
            Objetivos ({activeObjCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'oportunidades'}
            onClick={() => setTab('oportunidades')}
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
          <label htmlFor="obj-area-filter" className="text-xs text-[var(--muted)]">
            Área:
          </label>
          <select
            id="obj-area-filter"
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

      {tab === 'objetivos' ? (
        <div className="space-y-6">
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

          {visibleObjectives.length === 0 ? (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-6 py-12 text-center">
              <Target
                className="mx-auto h-6 w-6 text-[var(--muted-soft)]"
                strokeWidth={1.6}
                aria-hidden="true"
              />
              <p className="mt-3 text-sm text-[var(--muted)]">
                Nenhum objetivo encontrado com os filtros atuais.
              </p>
              <button
                type="button"
                onClick={openCreate}
                className="mt-3 text-xs font-medium text-[var(--accent)] hover:underline"
              >
                Criar primeiro objetivo
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {visibleObjectives.map((obj) => {
                const prog = computeObjectiveProgress(obj, projects, records);
                const linkedProjects = projects.filter(
                  (p) => p.objectiveId === obj.id && p.status !== 'arquivado'
                );
                const directTasks = records
                  .filter(
                    (r) =>
                      r.objectiveId === obj.id &&
                      isTaskRecordType(r.recordType) &&
                      r.status !== 'arquivado' &&
                      r.archivedAt === null
                  )
                  .sort((a, b) => {
                    const oa = a.order ?? Number.MAX_SAFE_INTEGER;
                    const ob = b.order ?? Number.MAX_SAFE_INTEGER;
                    if (oa !== ob) return oa - ob;
                    return a.createdAt.localeCompare(b.createdAt);
                  });
                const areaNames = obj.areaIds
                  .map((id) => areaById.get(id))
                  .filter(Boolean)
                  .join(' · ');
                const tasksExpanded = Boolean(expandedTasksByObj[obj.id]);
                const completedDirectTasks = directTasks.filter(
                  (t) => t.status === 'concluido'
                ).length;

                return (
                  <article
                    key={obj.id}
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 transition-colors hover:border-[var(--border-strong)] sm:p-6"
                  >
                    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                      <div className="min-w-0 flex-1">
                        <p className="text-xs text-[var(--muted)]">
                          {OBJECTIVE_HORIZON_LABELS[obj.horizon]} ·{' '}
                          {PROJECT_STATUS_LABELS[obj.status]}
                          {areaNames ? ` · ${areaNames}` : ''}
                          {obj.targetDate ? (
                            <>
                              {' · Meta '}
                              <span className="font-mono-tabular">
                                {formatShortDate(obj.targetDate)}
                              </span>
                            </>
                          ) : (
                            ''
                          )}
                        </p>
                        <h2 className="mt-1 font-display text-xl font-semibold text-[var(--foreground)]">
                          {obj.title}
                        </h2>
                        {obj.purpose && (
                          <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--muted)]">
                            {obj.purpose}
                          </p>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEdit(obj)}
                          aria-label={`Editar objetivo "${obj.title}"`}
                          className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                        >
                          <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(obj.id)}
                          aria-label={`Excluir objetivo "${obj.title}"`}
                          className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </button>
                      </div>
                    </div>

                    {/* Progress indicator */}
                    <div className="mt-4 max-w-xl">
                      <div className="flex items-baseline justify-between gap-3 text-xs">
                        <span className="text-[var(--muted)]">
                          {obj.indicatorLabel ||
                            (prog.source === 'auto'
                              ? `Calculado por tarefas (${prog.completedTasks} de ${prog.totalTasks})`
                              : 'Acompanhamento manual')}
                        </span>
                        <span className="font-mono-tabular shrink-0 font-medium text-[var(--foreground)]">
                          {prog.percent}%
                        </span>
                      </div>
                      <div
                        className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]"
                        role="progressbar"
                        aria-valuenow={prog.percent}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-label={`Progresso de ${obj.title}`}
                      >
                        <div
                          className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-200 ease-out"
                          style={{ width: `${prog.percent}%` }}
                        />
                      </div>
                      {prog.source === 'auto' && prog.totalTasks > 0 && (
                        <p className="mt-1 text-[11px] text-[var(--muted-soft)]">
                          <span className="font-mono-tabular">
                            {prog.completedTasks}/{prog.totalTasks}
                          </span>{' '}
                          tarefas concluídas (diretas e de projetos vinculados)
                        </p>
                      )}
                    </div>

                    {/* Direct Objective Tasks (collapsed by default) */}
                    <div className="mt-4 border-t border-[var(--border)] pt-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedTasksByObj((prev) => ({
                              ...prev,
                              [obj.id]: !prev[obj.id],
                            }))
                          }
                          aria-expanded={tasksExpanded}
                          aria-controls={`obj-tasks-${obj.id}`}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--foreground)] hover:text-[var(--accent)]"
                        >
                          {tasksExpanded ? (
                            <ChevronDown
                              className="h-3.5 w-3.5 text-[var(--muted)]"
                              strokeWidth={1.75}
                            />
                          ) : (
                            <ChevronRight
                              className="h-3.5 w-3.5 text-[var(--muted)]"
                              strokeWidth={1.75}
                            />
                          )}
                          <span>
                            Tarefas diretas ({completedDirectTasks}/{directTasks.length})
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            openQuickCapture({
                              recordType: 'tarefa',
                              objectiveId: obj.id,
                              areaIds: obj.areaIds.slice(0, 1),
                            })
                          }
                          className="text-xs font-medium text-[var(--accent)] hover:underline"
                        >
                          + Detalhada
                        </button>
                      </div>

                      {tasksExpanded && (
                        <div id={`obj-tasks-${obj.id}`} className="mt-2.5 space-y-2.5">
                          {directTasks.length === 0 ? (
                            <p className="text-xs text-[var(--muted)]">
                              Nenhuma tarefa direta vinculada a este objetivo ainda.
                            </p>
                          ) : (
                            <ul className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5">
                              {directTasks.map((task) => {
                                const done = task.status === 'concluido';
                                return (
                                  <li
                                    key={task.id}
                                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                                  >
                                    <div className="flex min-w-0 flex-1 items-start gap-2.5">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void updateRecord(
                                            task.id,
                                            { status: done ? 'ativo' : 'concluido' },
                                            done ? 'Tarefa reaberta' : 'Tarefa concluída'
                                          )
                                        }
                                        aria-label={
                                          done ? `Reabrir "${task.title}"` : `Concluir "${task.title}"`
                                        }
                                        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                          done
                                            ? 'border-[var(--status-ok)] bg-[var(--status-ok)] text-white'
                                            : 'border-[var(--border-strong)] hover:border-[var(--accent)]'
                                        }`}
                                      >
                                        {done && <Check className="h-3 w-3" strokeWidth={2.5} />}
                                      </button>
                                      <div className="min-w-0">
                                        <button
                                          type="button"
                                          onClick={() => setOpenRecordId(task.id)}
                                          className={`text-left text-sm font-medium hover:text-[var(--accent)] ${
                                            done
                                              ? 'text-[var(--muted)] line-through'
                                              : 'text-[var(--foreground)]'
                                          }`}
                                        >
                                          {task.title}
                                        </button>
                                        {task.tags.length > 0 && (
                                          <p className="mt-0.5 flex flex-wrap gap-1.5 text-[11px] text-[var(--muted-soft)]">
                                            {task.tags.map((t) => (
                                              <span key={t.label}>#{t.label}</span>
                                            ))}
                                          </p>
                                        )}
                                      </div>
                                    </div>
                                    {task.scheduledDate && (
                                      <span className="font-mono-tabular shrink-0 text-[11px] text-[var(--muted-soft)]">
                                        {formatShortDate(task.scheduledDate)}
                                      </span>
                                    )}
                                  </li>
                                );
                              })}
                            </ul>
                          )}

                          <form
                            onSubmit={(e) => void handleQuickAddObjectiveTask(e, obj)}
                            className="flex flex-col gap-2 sm:flex-row sm:items-center"
                          >
                            <input
                              type="text"
                              value={quickTitleByObj[obj.id] ?? ''}
                              onChange={(e) =>
                                setQuickTitleByObj((prev) => ({
                                  ...prev,
                                  [obj.id]: e.target.value,
                                }))
                              }
                              placeholder="Adicionar tarefa direta neste objetivo..."
                              aria-label={`Nova tarefa direta para ${obj.title}`}
                              className="min-h-[40px] flex-1 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-base sm:text-xs"
                            />
                            <div className="flex items-center gap-2">
                              <input
                                type="date"
                                value={quickDateByObj[obj.id] ?? ''}
                                onChange={(e) =>
                                  setQuickDateByObj((prev) => ({
                                    ...prev,
                                    [obj.id]: e.target.value,
                                  }))
                                }
                                aria-label={`Data da tarefa para ${obj.title}`}
                                className="min-h-[40px] rounded-lg border border-[var(--border)] bg-[var(--background)] px-2.5 py-1.5 text-base sm:text-xs"
                              />
                              <button
                                type="submit"
                                className="inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                Tarefa
                              </button>
                            </div>
                          </form>
                        </div>
                      )}
                    </div>

                    {/* Linked projects */}
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3 text-xs">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[var(--muted)]">
                        {linkedProjects.length === 0 ? (
                          <span>Nenhum projeto vinculado ainda.</span>
                        ) : (
                          linkedProjects.map((proj) => (
                            <button
                              key={proj.id}
                              type="button"
                              onClick={() => openProjectWorkspace(proj.id)}
                              className="inline-flex items-center gap-1.5 font-medium text-[var(--foreground)] hover:text-[var(--accent)]"
                            >
                              <FolderKanban className="h-3.5 w-3.5 text-[var(--muted)]" strokeWidth={1.75} />
                              <span>{proj.name}</span>
                              <ArrowRight className="h-3 w-3 text-[var(--muted-soft)]" />
                            </button>
                          ))
                        )}
                      </div>
                      <span className="font-mono-tabular text-[11px] text-[var(--muted-soft)]">
                        Criado em {formatShortDate(obj.createdAt)}
                      </span>
                    </div>
                  </article>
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

                    {/* Hairline 2x2 structured evaluation matrix (zero nested boxes) */}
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

      {/* Objective Create/Edit Modal */}
      {formOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="obj-modal-title"
          onClick={() => setFormOpen(false)}
        >
          <form
            onSubmit={(e) => void handleSave(e)}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6"
          >
            <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] pb-3">
              <h2 id="obj-modal-title" className="font-display text-lg font-semibold">
                {editingObj ? 'Editar objetivo' : 'Novo objetivo'}
              </h2>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                aria-label="Fechar formulário de objetivo"
                className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              <div>
                <label htmlFor="obj-title" className="mb-1 block text-xs text-[var(--muted)]">
                  Título do objetivo
                </label>
                <input
                  id="obj-title"
                  type="text"
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="Ex.: Publicar dossiê semestral de políticas locais"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                />
                {error && (
                  <p className="mt-1 text-xs text-[var(--status-alert)]" role="alert">
                    {error}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="obj-purpose" className="mb-1 block text-xs text-[var(--muted)]">
                  Propósito
                </label>
                <textarea
                  id="obj-purpose"
                  rows={2}
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  placeholder="Por que este objetivo importa para você?"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label htmlFor="obj-horizon" className="mb-1 block text-xs text-[var(--muted)]">
                    Horizonte
                  </label>
                  <select
                    id="obj-horizon"
                    value={horizon}
                    onChange={(e) => setHorizon(e.target.value as ObjectiveHorizon)}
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
                  <label htmlFor="obj-status" className="mb-1 block text-xs text-[var(--muted)]">
                    Situação
                  </label>
                  <select
                    id="obj-status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as ProjectStatus)}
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
                  <label htmlFor="obj-date" className="mb-1 block text-xs text-[var(--muted)]">
                    Data-alvo (opcional)
                  </label>
                  <input
                    id="obj-date"
                    type="date"
                    value={targetDate}
                    onChange={(e) => setTargetDate(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="obj-indicator" className="mb-1 block text-xs text-[var(--muted)]">
                  Indicador de acompanhamento (opcional)
                </label>
                <input
                  id="obj-indicator"
                  type="text"
                  value={indicatorLabel}
                  onChange={(e) => setIndicatorLabel(e.target.value)}
                  placeholder="Ex.: 4 artigos publicados com base documental"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                />
              </div>

              <div className="space-y-2 border-t border-[var(--border)] pt-3">
                <label htmlFor="obj-prog-mode" className="block text-xs text-[var(--muted)]">
                  Cálculo do progresso
                </label>
                <select
                  id="obj-prog-mode"
                  value={progressMode}
                  onChange={(e) => setProgressMode(e.target.value as 'auto' | 'manual')}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm"
                >
                  <option value="auto">Automático (pelas tarefas do objetivo e projetos vinculados)</option>
                  <option value="manual">Manual (ajuste direto de 0% a 100%)</option>
                </select>
                {progressMode === 'manual' && (
                  <div className="flex items-center gap-3 pt-1">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={manualProgress}
                      onChange={(e) => setManualProgress(Number(e.target.value))}
                      aria-label="Percentual manual de progresso"
                      className="flex-1 accent-[var(--accent)]"
                    />
                    <span className="font-mono-tabular w-12 text-right text-xs font-medium">
                      {manualProgress}%
                    </span>
                  </div>
                )}
              </div>

              <fieldset>
                <legend className="mb-1.5 text-xs text-[var(--muted)]">
                  Áreas da vida relacionadas
                </legend>
                <div className="flex flex-wrap gap-1.5">
                  {activeAreas.map((a) => {
                    const active = areaIds.includes(a.id);
                    return (
                      <button
                        key={a.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          setAreaIds((p) =>
                            p.includes(a.id) ? p.filter((x) => x !== a.id) : [...p, a.id]
                          )
                        }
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
            </div>

            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="min-h-[40px] rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:bg-[var(--surface-subtle)]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="min-h-[40px] rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
              >
                {editingObj ? 'Salvar objetivo' : 'Criar objetivo'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmDeleteObj)}
        title="Excluir objetivo?"
        description={
          confirmDeleteObj
            ? `"${confirmDeleteObj.title}" será removido. Os projetos vinculados continuam salvos normalmente.`
            : ''
        }
        confirmLabel="Excluir"
        destructive
        onCancel={() => setConfirmDeleteId(null)}
        onConfirm={() => {
          if (confirmDeleteObj) void deleteObjective(confirmDeleteObj.id);
          setConfirmDeleteId(null);
        }}
      />
    </div>
  );
}

import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  CheckSquare,
  ChefHat,
  ExternalLink,
  FileAudio,
  FileText,
  ImagePlus,
  Inbox,
  Loader2,
  Lock,
  Paperclip,
  ShoppingCart,
  SkipForward,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAnotai } from '../context/AnotaiContext';
import { useAuth } from '../context/AuthContext';
import { useGeminiKeyStatus } from '../hooks/useGeminiKeyStatus';
import { auth, FIREBASE_CONFIGURED } from '../lib/firebase';
import {
  fetchPartnerLinkHint,
  loadShoppingContextForMealExport,
  sendIngredientsToShoppingList,
  upsertRecipeCloud,
} from '../modules/alimentacao/services/mealSync';
import { MealIdbStore } from '../modules/alimentacao/storage/mealIdbStore';
import {
  RECIPE_CATEGORIES,
  type MealRecipe,
  type MealRecipeIngredient,
} from '../modules/alimentacao/types/mealPlan';
import {
  buildRecipeId,
  cleanMealText,
  parseIngredientsMultiline,
} from '../modules/alimentacao/utils/mealHelpers';
import { resolveCoupleSpaceForShopping } from '../modules/financeiro/services/shoppingSync';
import type { ShoppingCategory } from '../modules/financeiro/types/shopping';
import {
  cleanDisplayShoppingName,
  createDefaultShoppingCategories,
} from '../modules/financeiro/utils/shoppingHelpers';
import {
  isGeminiKeyConfigError,
  requestAiParseRecipe,
} from '../services/aiClient';
import { isSafeUrl } from '../utils/domain';
import { getPendingInboxQueue, getQuickScheduleDates } from '../utils/focusTriage';
import { formatBytes, formatDateTime, formatShortDate, toYmd } from '../utils/format';

interface RapidTriageModalProps {
  open: boolean;
  onClose: () => void;
}

type DockMode = 'actions' | 'schedule' | 'shopping' | 'recipe';

interface TriageStats {
  today: number;
  scheduled: number;
  note: number;
  shopping: number;
  recipe: number;
  discarded: number;
}

function buildRecipeDraftFromRecord(record: {
  title: string;
  content: string;
  sourceUrl: string;
}): {
  title: string;
  ingredientsText: string;
  stepsText: string;
  notes: string;
  prepTime: string;
  servings: string;
} {
  const cleanTitle = cleanMealText(record.title || '', 200);
  const rawContent = String(record.content || '').trim();
  const safeUrl = record.sourceUrl && isSafeUrl(record.sourceUrl) ? record.sourceUrl.trim() : '';

  const fallbackTitle =
    cleanTitle ||
    cleanMealText(rawContent.split(/\r?\n/)[0] || '', 120) ||
    'Receita salva da Entrada';

  const notesParts: string[] = [];
  if (rawContent && rawContent !== cleanTitle) {
    notesParts.push(rawContent);
  }
  if (safeUrl && !rawContent.includes(safeUrl)) {
    notesParts.push(`Fonte: ${safeUrl}`);
  }

  return {
    title: fallbackTitle,
    ingredientsText: '',
    stepsText: '',
    notes: notesParts.join('\n\n').slice(0, 2000),
    prepTime: '',
    servings: '',
  };
}

export function RapidTriageModal({ open, onClose }: RapidTriageModalProps) {
  const {
    records,
    projects,
    areas,
    updateRecord,
    deleteRecord,
    notify,
    openAiSettings,
  } = useAnotai();
  const { user, userProfile, isTestMode, coupleModeEnabled } = useAuth();
  const keyStatus = useGeminiKeyStatus(user?.uid);
  const hasByokKey =
    keyStatus.source === 'device' || (keyStatus.source === 'env' && Boolean(keyStatus.maskedKey));

  const uid = user?.uid || '';
  const displayName =
    userProfile?.displayName || user?.displayName || user?.email || 'Usuário';

  const todayYmd = useMemo(() => toYmd(), []);
  const { tomorrowYmd, nextWeekYmd } = useMemo(
    () => getQuickScheduleDates(todayYmd),
    [todayYmd]
  );

  const [queueIds, setQueueIds] = useState<string[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [dockMode, setDockMode] = useState<DockMode>('actions');
  const [customDate, setCustomDate] = useState(tomorrowYmd);
  const [busy, setBusy] = useState(false);
  const [stats, setStats] = useState<TriageStats>({
    today: 0,
    scheduled: 0,
    note: 0,
    shopping: 0,
    recipe: 0,
    discarded: 0,
  });

  // Shared couple & shopping context loaded when modal opens
  const [coupleId, setCoupleId] = useState('');
  const [shoppingCategories, setShoppingCategories] = useState<ShoppingCategory[]>([]);
  const [loadingShoppingCtx, setLoadingShoppingCtx] = useState(false);

  // Shopping destination form state
  const [shoppingItemName, setShoppingItemName] = useState('');
  const [selectedShoppingCategoryId, setSelectedShoppingCategoryId] = useState('');
  const [shoppingError, setShoppingError] = useState('');

  // Recipe destination form state
  const [recipeTitle, setRecipeTitle] = useState('');
  const [recipeCategory, setRecipeCategory] = useState<string>(RECIPE_CATEGORIES[1]);
  const [recipePrepTime, setRecipePrepTime] = useState('');
  const [recipeServings, setRecipeServings] = useState('');
  const [recipeIngredientsText, setRecipeIngredientsText] = useState('');
  const [recipeStepsText, setRecipeStepsText] = useState('');
  const [recipeNotes, setRecipeNotes] = useState('');
  const [recipeAiLoading, setRecipeAiLoading] = useState(false);
  const [recipeError, setRecipeError] = useState('');
  const [recipeAiParsed, setRecipeAiParsed] = useState(false);

  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);
  const areaById = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);

  useEffect(() => {
    if (!open) return;
    const snapshot = getPendingInboxQueue(records).map((r) => r.id);
    setQueueIds(snapshot);
    setCurrentIndex(0);
    setDockMode('actions');
    setCustomDate(tomorrowYmd);
    setBusy(false);
    setShoppingError('');
    setRecipeError('');
    setRecipeAiParsed(false);
    setStats({ today: 0, scheduled: 0, note: 0, shopping: 0, recipe: 0, discarded: 0 });
    // Snapshot deliberately only when modal opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Load shopping categories and resolve coupleId when modal opens
  useEffect(() => {
    if (!open || !uid) return;
    let cancelled = false;
    setLoadingShoppingCtx(true);

    const loadContext = async () => {
      try {
        const [{ categories }, partnerLink] = await Promise.all([
          loadShoppingContextForMealExport(uid, isTestMode),
          isTestMode ? Promise.resolve(null) : fetchPartnerLinkHint(uid, false),
        ]);
        const resolvedCid = isTestMode
          ? 'couple_sandbox_casal'
          : (await resolveCoupleSpaceForShopping(uid, partnerLink, false)) || '';

        if (cancelled) return;
        const nextCats =
          categories.length > 0
            ? categories
            : createDefaultShoppingCategories(uid, resolvedCid);

        setCoupleId(resolvedCid);
        setShoppingCategories(nextCats);

        const preferred =
          nextCats.find((c) => c.id === 'cat_mercado') ||
          nextCats.find((c) => c.isShared) ||
          nextCats[0];
        setSelectedShoppingCategoryId((prev) =>
          prev && nextCats.some((c) => c.id === prev) ? prev : preferred?.id || ''
        );
      } catch {
        if (!cancelled) {
          const fallbackCats = createDefaultShoppingCategories(uid, '');
          setShoppingCategories(fallbackCats);
          setSelectedShoppingCategoryId((prev) => prev || fallbackCats[0]?.id || '');
        }
      } finally {
        if (!cancelled) setLoadingShoppingCtx(false);
      }
    };

    void loadContext();
    return () => {
      cancelled = true;
    };
  }, [open, uid, isTestMode]);

  const currentItem = useMemo(() => {
    if (!open || currentIndex >= queueIds.length) return null;
    const id = queueIds[currentIndex];
    const rec = records.find((r) => r.id === id);
    if (
      !rec ||
      rec.deletedAt ||
      rec.recordType !== 'entrada' ||
      rec.status === 'arquivado' ||
      rec.archivedAt !== null
    ) {
      return null;
    }
    return rec;
  }, [open, queueIds, currentIndex, records]);

  // If the current snapshot item was externally altered/removed while open, advance cleanly
  useEffect(() => {
    if (!open || currentIndex >= queueIds.length) return;
    if (!currentItem) {
      setCurrentIndex((prev) => prev + 1);
      setDockMode('actions');
    }
  }, [open, currentIndex, queueIds.length, currentItem]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (dockMode !== 'actions') {
          setDockMode('actions');
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, dockMode, onClose]);

  if (!open) return null;

  const total = queueIds.length;
  const isDone = total === 0 || currentIndex >= total;
  const processedCount = Math.min(currentIndex, total);
  const progressPct = total > 0 ? Math.round((processedCount / total) * 100) : 100;

  const advance = () => {
    setDockMode('actions');
    setShoppingError('');
    setRecipeError('');
    setRecipeAiParsed(false);
    setCurrentIndex((prev) => prev + 1);
  };

  const handleDoToday = async () => {
    if (!currentItem || busy) return;
    setBusy(true);
    try {
      await updateRecord(
        currentItem.id,
        {
          recordType: 'tarefa',
          status: 'ativo',
          scheduledDate: todayYmd,
          startDate: null,
          endDate: null,
          dueDate: todayYmd,
          isFlexible: true,
        },
        'Triagem rápida: Fazer Hoje'
      );
      setStats((s) => ({ ...s, today: s.today + 1 }));
      advance();
    } finally {
      setBusy(false);
    }
  };

  const handleSchedule = async (targetYmd: string) => {
    if (!currentItem || busy || !targetYmd) return;
    setBusy(true);
    try {
      await updateRecord(
        currentItem.id,
        {
          recordType: 'tarefa',
          status: 'ativo',
          scheduledDate: targetYmd,
          startDate: null,
          endDate: null,
          dueDate: targetYmd,
          isFlexible: true,
        },
        'Triagem rápida: Agendar'
      );
      setStats((s) => ({ ...s, scheduled: s.scheduled + 1 }));
      advance();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAsNote = async () => {
    if (!currentItem || busy) return;
    setBusy(true);
    try {
      await updateRecord(
        currentItem.id,
        {
          recordType: 'nota',
          status: 'ativo',
          scheduledDate: null,
          scheduledTime: null,
          startDate: null,
          endDate: null,
          dueDate: null,
        },
        'Triagem rápida: Guardar Nota'
      );
      setStats((s) => ({ ...s, note: s.note + 1 }));
      advance();
    } finally {
      setBusy(false);
    }
  };

  const handleOpenShoppingMode = () => {
    if (!currentItem || busy) return;
    if (currentItem.isLocked) {
      notify('Itens protegidos pelo cofre não podem ser enviados para a Lista de Compras.', 'neutral');
      return;
    }
    const rawCandidate =
      currentItem.title && currentItem.title.trim()
        ? currentItem.title
        : currentItem.content.split(/\r?\n/)[0] || '';
    setShoppingItemName(cleanDisplayShoppingName(rawCandidate));
    setShoppingError('');
    setDockMode('shopping');
  };

  const handleConfirmShopping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentItem || busy || !uid) return;

    const cleanName = cleanDisplayShoppingName(shoppingItemName);
    if (!cleanName) {
      setShoppingError('Informe o nome do item para adicionar à lista.');
      return;
    }

    const activeCategory =
      shoppingCategories.find((c) => c.id === selectedShoppingCategoryId) ||
      shoppingCategories[0];
    if (!activeCategory) {
      setShoppingError('Nenhuma lista de compras disponível no momento.');
      return;
    }

    setBusy(true);
    setShoppingError('');
    try {
      await sendIngredientsToShoppingList({
        uid,
        displayName,
        isTestMode,
        coupleId,
        category: activeCategory,
        ingredientNames: [cleanName],
      });
      await updateRecord(
        currentItem.id,
        {
          status: 'arquivado',
        },
        `Triagem rápida: Lista de Compras (${activeCategory.name})`
      );
      setStats((s) => ({ ...s, shopping: s.shopping + 1 }));
      notify(`"${cleanName}" enviado para ${activeCategory.name}.`, 'ok');
      advance();
    } catch (err) {
      setShoppingError(
        err instanceof Error
          ? err.message
          : 'Não foi possível enviar o item para a Lista de Compras.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleOpenRecipeMode = () => {
    if (!currentItem || busy) return;
    if (currentItem.isLocked) {
      notify('Itens protegidos pelo cofre não podem ser convertidos em receita.', 'neutral');
      return;
    }
    const draft = buildRecipeDraftFromRecord(currentItem);
    setRecipeTitle(draft.title);
    setRecipeCategory(RECIPE_CATEGORIES[1]);
    setRecipePrepTime(draft.prepTime);
    setRecipeServings(draft.servings);
    setRecipeIngredientsText(draft.ingredientsText);
    setRecipeStepsText(draft.stepsText);
    setRecipeNotes(draft.notes);
    setRecipeError('');
    setRecipeAiParsed(false);
    setDockMode('recipe');
  };

  const handleParseRecipeWithAi = async () => {
    if (!currentItem || recipeAiLoading || busy) return;
    const rawParts = [
      currentItem.title,
      currentItem.content && currentItem.content.trim() !== currentItem.title.trim()
        ? currentItem.content
        : '',
      currentItem.sourceUrl && isSafeUrl(currentItem.sourceUrl)
        ? `Fonte: ${currentItem.sourceUrl}`
        : '',
    ]
      .filter(Boolean)
      .join('\n\n')
      .trim();

    if (rawParts.length < 8) {
      setRecipeError('Este item tem pouco texto para organizar automaticamente com IA.');
      return;
    }

    setRecipeAiLoading(true);
    setRecipeError('');
    try {
      const parsed = await requestAiParseRecipe(rawParts);
      setRecipeTitle(parsed.title || recipeTitle);
      setRecipeCategory(parsed.category || RECIPE_CATEGORIES[1]);
      setRecipePrepTime(parsed.prepTime);
      setRecipeServings(parsed.servings);
      setRecipeIngredientsText(parsed.ingredients.join('\n'));
      setRecipeStepsText(parsed.steps.join('\n'));
      if (parsed.notes) {
        setRecipeNotes(parsed.notes);
      }
      setRecipeAiParsed(true);
    } catch (err) {
      if (isGeminiKeyConfigError(err)) {
        setRecipeError(
          'Cadastre sua chave da API Gemini em Configurações → Inteligência Artificial para organizar receitas com IA.'
        );
      } else {
        setRecipeError(
          err instanceof Error ? err.message : 'Não foi possível organizar a receita com IA.'
        );
      }
    } finally {
      setRecipeAiLoading(false);
    }
  };

  const handleConfirmRecipe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentItem || busy || !uid) return;

    const cleanTitle = cleanMealText(recipeTitle, 200);
    if (!cleanTitle) {
      setRecipeError('Informe o título da receita.');
      return;
    }

    const ingredients: MealRecipeIngredient[] = parseIngredientsMultiline(recipeIngredientsText);
    const steps = recipeStepsText
      .split(/\r?\n/)
      .map((line) => cleanMealText(line.replace(/^\d+[.)]\s*/, ''), 600))
      .filter(Boolean)
      .slice(0, 60);

    setBusy(true);
    setRecipeError('');
    try {
      const nowIso = new Date().toISOString();
      const store = new MealIdbStore(uid, isTestMode);
      await store.open();
      try {
        const loaded = await store.loadAll();
        const resolvedCid = coupleId || loaded.cachedCoupleId || '';
        const newRecipe: MealRecipe = {
          id: buildRecipeId(),
          ownerUid: uid,
          coupleId: resolvedCid,
          createdByName: cleanMealText(displayName, 120) || 'Usuário',
          title: cleanTitle,
          category: cleanMealText(recipeCategory, 60) || RECIPE_CATEGORIES[1],
          prepTime: cleanMealText(recipePrepTime, 60),
          servings: cleanMealText(recipeServings, 60),
          ingredients,
          steps,
          notes: String(recipeNotes || '').trim().slice(0, 2000),
          clientCreatedAt: nowIso,
          clientUpdatedAt: nowIso,
        };

        await store.saveRecipe(newRecipe);

        const canSyncCloud =
          !isTestMode &&
          FIREBASE_CONFIGURED &&
          Boolean(resolvedCid) &&
          auth.currentUser?.uid === uid &&
          Boolean(auth.currentUser.emailVerified) &&
          (typeof navigator === 'undefined' || navigator.onLine !== false);

        if (canSyncCloud) {
          try {
            await upsertRecipeCloud(uid, resolvedCid, newRecipe, isTestMode);
          } catch {
            const nextOps = [
              ...loaded.pendingOps.filter((o) => o.opKey !== `recipe::${newRecipe.id}`),
              {
                opKey: `recipe::${newRecipe.id}`,
                entity: 'recipe' as const,
                action: 'upsert' as const,
                docId: newRecipe.id,
                coupleId: resolvedCid,
                queuedAt: nowIso,
              },
            ];
            await store.savePendingOps(nextOps);
          }
        } else if (!isTestMode) {
          const nextOps = [
            ...loaded.pendingOps.filter((o) => o.opKey !== `recipe::${newRecipe.id}`),
            {
              opKey: `recipe::${newRecipe.id}`,
              entity: 'recipe' as const,
              action: 'upsert' as const,
              docId: newRecipe.id,
              coupleId: resolvedCid,
              queuedAt: nowIso,
            },
          ];
          await store.savePendingOps(nextOps);
        }
      } finally {
        store.close();
      }

      await updateRecord(
        currentItem.id,
        {
          status: 'arquivado',
        },
        'Triagem rápida: Receita'
      );
      setStats((s) => ({ ...s, recipe: s.recipe + 1 }));
      notify(`Receita "${cleanTitle}" salva em Alimentação.`, 'ok');
      advance();
    } catch (err) {
      setRecipeError(
        err instanceof Error ? err.message : 'Não foi possível salvar a receita agora.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDiscard = async () => {
    if (!currentItem || busy) return;
    setBusy(true);
    try {
      await deleteRecord(currentItem.id);
      setStats((s) => ({ ...s, discarded: s.discarded + 1 }));
      notify('Item descartado da Entrada.', 'neutral');
      advance();
    } finally {
      setBusy(false);
    }
  };

  const handleSkip = () => {
    if (busy || !currentItem) return;
    advance();
  };

  const itemProjectName = currentItem?.projectId
    ? projectById.get(currentItem.projectId) ?? null
    : null;
  const itemAreaName = currentItem?.areaIds[0]
    ? areaById.get(currentItem.areaIds[0]) ?? null
    : null;

  const summaryParts = [
    `${stats.today} para hoje`,
    `${stats.scheduled} agendada${stats.scheduled === 1 ? '' : 's'}`,
    `${stats.note} nota${stats.note === 1 ? '' : 's'}`,
    ...(stats.shopping > 0
      ? [`${stats.shopping} em compras`]
      : []),
    ...(stats.recipe > 0
      ? [`${stats.recipe} receita${stats.recipe === 1 ? '' : 's'}`]
      : []),
    `${stats.discarded} descartada${stats.discarded === 1 ? '' : 's'}`,
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="rapid-triage-title"
      className="fixed inset-0 z-[45] flex flex-col bg-[var(--background)] text-[var(--foreground)]"
    >
      {/* Top Focus Header */}
      <header className="shrink-0 border-b border-[var(--border)] bg-[var(--surface)]/90 backdrop-blur-sm">
        <div className="mx-auto flex min-h-[56px] w-full max-w-3xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <Inbox
              className="h-4 w-4 shrink-0 text-[var(--accent)]"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <h2
              id="rapid-triage-title"
              className="truncate font-display text-base font-semibold text-[var(--foreground)]"
            >
              Triagem rápida
            </h2>
            {!isDone && total > 0 && (
              <>
                <span aria-hidden="true" className="text-xs text-[var(--border-strong)]">
                  ·
                </span>
                <span className="font-mono-tabular whitespace-nowrap text-xs font-medium text-[var(--muted)] tabular-nums">
                  {currentIndex + 1} de {total}
                </span>
              </>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {!isDone && currentItem && (
              <button
                type="button"
                disabled={busy}
                onClick={handleSkip}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] disabled:opacity-50"
              >
                <SkipForward className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>Pular</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar triagem rápida"
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
            >
              <X className="h-5 w-5" strokeWidth={1.75} />
            </button>
          </div>
        </div>
        <div className="h-0.5 w-full bg-[var(--surface-subtle)]">
          <div
            className="h-full bg-[var(--accent)] transition-[width] duration-200 ease-out"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </header>

      {/* Center Single-Item Focus Stage */}
      <main className="flex flex-1 items-center justify-center overflow-y-auto px-4 py-6 sm:px-6 sm:py-10">
        {isDone ? (
          <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center sm:p-8">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--status-ok-soft)] text-[var(--status-ok)]">
              <CheckCircle2 className="h-6 w-6" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <h3 className="mt-4 font-display text-2xl font-semibold text-[var(--foreground)]">
              {total === 0 ? 'Caixa de Entrada vazia' : 'Triagem concluída'}
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">
              {total === 0
                ? 'Não há itens pendentes aguardando decisão na Entrada.'
                : 'Todos os itens desta sessão passaram por uma decisão clara.'}
            </p>

            {total > 0 && (
              <p className="font-mono-tabular mt-4 text-xs text-[var(--muted)] tabular-nums">
                {summaryParts.join(' · ')}
              </p>
            )}

            <button
              type="button"
              onClick={onClose}
              className="mt-6 inline-flex min-h-[48px] w-full items-center justify-center rounded-xl bg-[var(--accent)] px-5 py-3 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)]"
            >
              Concluir
            </button>
          </div>
        ) : currentItem ? (
          <article className="w-full max-w-xl rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-7">
            <p className="text-xs text-[var(--muted)]">
              <span className="font-mono-tabular tabular-nums">
                {formatDateTime(currentItem.createdAt)}
              </span>
              {itemAreaName ? ` · ${itemAreaName}` : ''}
              {itemProjectName ? ` · ${itemProjectName}` : ''}
              {currentItem.sourceLabel ? ` · ${currentItem.sourceLabel}` : ''}
            </p>

            <h3 className="mt-2 font-display text-xl font-semibold leading-snug text-[var(--foreground)] sm:text-2xl">
              {currentItem.title || 'Item sem título'}
            </h3>

            {currentItem.isLocked ? (
              <div className="mt-4 flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-3 text-xs text-[var(--muted)]">
                <Lock className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>
                  Conteúdo protegido pelo cofre. Você ainda pode agendar, guardar ou descartar.
                </span>
              </div>
            ) : (
              <>
                {currentItem.content &&
                  currentItem.content.trim() !== currentItem.title.trim() && (
                    <p className="mt-3 whitespace-pre-wrap text-base leading-relaxed text-[var(--muted)]">
                      {currentItem.content}
                    </p>
                  )}

                {currentItem.sourceUrl && isSafeUrl(currentItem.sourceUrl) && (
                  <a
                    href={currentItem.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-4 inline-flex min-h-[44px] max-w-full items-center gap-1.5 text-xs font-medium text-[var(--accent)] hover:underline"
                  >
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span className="truncate">{currentItem.sourceUrl}</span>
                  </a>
                )}

                {currentItem.attachments.length > 0 && (
                  <div className="mt-4 space-y-2 border-t border-[var(--border)] pt-3">
                    {currentItem.attachments.map((att) => {
                      const isImage =
                        att.mimeType.startsWith('image/') &&
                        att.dataUrl?.startsWith('data:image/');
                      const isAudio =
                        att.mimeType.startsWith('audio/') &&
                        att.dataUrl?.startsWith('data:audio/');
                      return (
                        <div
                          key={att.id}
                          className="rounded-xl border border-[var(--border)] bg-[var(--background)] p-2.5 text-xs"
                        >
                          <div className="flex items-center gap-2 text-[var(--muted)]">
                            {isImage ? (
                              <ImagePlus className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                            ) : isAudio ? (
                              <FileAudio className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
                            ) : (
                              <Paperclip className="h-3.5 w-3.5 shrink-0" />
                            )}
                            <span className="truncate font-medium text-[var(--foreground)]">
                              {att.name}
                            </span>
                            <span className="font-mono-tabular shrink-0 text-[var(--muted-soft)] tabular-nums">
                              {formatBytes(att.sizeBytes)}
                            </span>
                          </div>
                          {isImage && att.dataUrl && (
                            <img
                              src={att.dataUrl}
                              alt={att.name}
                              className="mt-2 max-h-48 w-full rounded-lg bg-[var(--surface-subtle)] object-contain"
                            />
                          )}
                          {isAudio && att.dataUrl && (
                            <audio
                              controls
                              preload="metadata"
                              src={att.dataUrl}
                              className="mt-2 h-9 w-full"
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {currentItem.tags.length > 0 && (
                  <p className="mt-4 text-xs text-[var(--muted-soft)]">
                    {currentItem.tags.map((t) => `#${t.label}`).join(' · ')}
                  </p>
                )}
              </>
            )}
          </article>
        ) : null}
      </main>

      {/* Thumb-Zone Bottom Action Dock */}
      {!isDone && currentItem && (
        <footer className="pb-safe shrink-0 border-t border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 sm:px-6 sm:py-4">
          <div className="mx-auto w-full max-w-xl">
            {dockMode === 'schedule' ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-[var(--foreground)]">
                    Agendar tarefa para quando?
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setDockMode('actions')}
                    className="min-h-[44px] px-2 text-xs font-medium text-[var(--muted)] hover:text-[var(--foreground)]"
                  >
                    Voltar
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSchedule(tomorrowYmd)}
                    className="flex min-h-[48px] items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--background)] px-4 py-2.5 text-left text-sm font-medium text-[var(--foreground)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-50"
                  >
                    <span>Amanhã</span>
                    <span className="font-mono-tabular text-xs text-[var(--muted)] tabular-nums">
                      {formatShortDate(tomorrowYmd)}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSchedule(nextWeekYmd)}
                    className="flex min-h-[48px] items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--background)] px-4 py-2.5 text-left text-sm font-medium text-[var(--foreground)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-50"
                  >
                    <span>Próxima semana</span>
                    <span className="font-mono-tabular text-xs text-[var(--muted)] tabular-nums">
                      {formatShortDate(nextWeekYmd)}
                    </span>
                  </button>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <label htmlFor="rapid-triage-date" className="sr-only">
                    Escolher data específica
                  </label>
                  <input
                    id="rapid-triage-date"
                    type="date"
                    value={customDate}
                    min={todayYmd}
                    onChange={(e) => setCustomDate(e.target.value)}
                    className="font-mono-tabular min-h-[48px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-base text-[var(--foreground)] tabular-nums sm:text-sm"
                  />
                  <button
                    type="button"
                    disabled={busy || !customDate}
                    onClick={() => void handleSchedule(customDate)}
                    className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    <CalendarDays className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                    <span>Confirmar data</span>
                  </button>
                </div>
              </div>
            ) : dockMode === 'shopping' ? (
              <form onSubmit={(e) => void handleConfirmShopping(e)} className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-[var(--foreground)]">
                    Enviar para qual lista de compras?
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setDockMode('actions')}
                    className="min-h-[44px] px-2 text-xs font-medium text-[var(--muted)] hover:text-[var(--foreground)]"
                  >
                    Voltar
                  </button>
                </div>

                <div>
                  <label htmlFor="rapid-triage-shopping-name" className="sr-only">
                    Nome do item
                  </label>
                  <input
                    id="rapid-triage-shopping-name"
                    type="text"
                    value={shoppingItemName}
                    onChange={(e) => setShoppingItemName(e.target.value)}
                    placeholder="Nome do item..."
                    maxLength={160}
                    className="min-h-[48px] w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-base text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none sm:text-sm"
                  />
                </div>

                {loadingShoppingCtx ? (
                  <p className="text-xs text-[var(--muted)]">Carregando listas de compras...</p>
                ) : (
                  <div className="grid max-h-36 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
                    {shoppingCategories.map((cat) => {
                      const active = selectedShoppingCategoryId === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setSelectedShoppingCategoryId(cat.id)}
                          className={`flex min-h-[44px] items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-medium transition-colors ${
                            active
                              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--foreground)]'
                              : 'border-[var(--border)] bg-[var(--background)] text-[var(--foreground)] hover:border-[var(--border-strong)]'
                          }`}
                        >
                          <span className="truncate">{cat.name}</span>
                          {coupleModeEnabled && (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[10px] text-[var(--muted)]">
                              {cat.isShared ? (
                                <>
                                  <Users className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                                  <span>Casal</span>
                                </>
                              ) : (
                                <>
                                  <Lock className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                                  <span>Pessoal</span>
                                </>
                              )}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                {shoppingError && (
                  <p className="rounded-xl border border-[var(--status-alert)] bg-[var(--status-alert-soft)] px-3 py-2 text-xs text-[var(--status-alert)]">
                    {shoppingError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={busy || loadingShoppingCtx || !shoppingItemName.trim()}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
                  ) : (
                    <ShoppingCart className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  )}
                  <span>{busy ? 'Enviando...' : 'Adicionar à Lista de Compras'}</span>
                </button>
              </form>
            ) : dockMode === 'recipe' ? (
              <form onSubmit={(e) => void handleConfirmRecipe(e)} className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-[var(--foreground)]">
                    Salvar em Alimentação / Receitas
                  </p>
                  <button
                    type="button"
                    disabled={busy || recipeAiLoading}
                    onClick={() => setDockMode('actions')}
                    className="min-h-[44px] px-2 text-xs font-medium text-[var(--muted)] hover:text-[var(--foreground)]"
                  >
                    Voltar
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label htmlFor="rapid-triage-recipe-title" className="sr-only">
                      Título da receita
                    </label>
                    <input
                      id="rapid-triage-recipe-title"
                      type="text"
                      value={recipeTitle}
                      onChange={(e) => setRecipeTitle(e.target.value)}
                      placeholder="Título da receita..."
                      maxLength={200}
                      className="min-h-[48px] w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-base text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none sm:text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="rapid-triage-recipe-category" className="sr-only">
                      Categoria da receita
                    </label>
                    <select
                      id="rapid-triage-recipe-category"
                      value={recipeCategory}
                      onChange={(e) => setRecipeCategory(e.target.value)}
                      className="min-h-[48px] w-full rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-base text-[var(--foreground)] focus:border-[var(--accent)] focus:outline-none sm:text-sm"
                    >
                      {RECIPE_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  {hasByokKey ? (
                    <button
                      type="button"
                      disabled={busy || recipeAiLoading}
                      onClick={() => void handleParseRecipeWithAi()}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-50"
                    >
                      {recipeAiLoading ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                      )}
                      <span>
                        {recipeAiLoading
                          ? 'Organizando...'
                          : recipeAiParsed
                            ? 'Reorganizar com IA'
                            : 'Organizar com IA'}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        openAiSettings();
                      }}
                      className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-medium text-[var(--muted)] hover:text-[var(--accent)] hover:underline"
                    >
                      <Sparkles className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>Configurar Gemini para extrair ingredientes automaticamente</span>
                    </button>
                  )}

                  {recipeAiParsed && (
                    <span className="text-xs font-medium text-[var(--status-ok)]">
                      Ingredientes e preparo preenchidos
                    </span>
                  )}
                </div>

                {recipeError && (
                  <p className="rounded-xl border border-[var(--status-alert)] bg-[var(--status-alert-soft)] px-3 py-2 text-xs text-[var(--status-alert)]">
                    {recipeError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={busy || recipeAiLoading || !recipeTitle.trim()}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
                  ) : (
                    <ChefHat className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  )}
                  <span>{busy ? 'Salvando...' : 'Salvar receita'}</span>
                </button>
              </form>
            ) : (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDoToday()}
                  className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-3 py-2.5 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  <CheckSquare className="h-4 w-4 shrink-0" strokeWidth={1.85} aria-hidden="true" />
                  <span className="whitespace-nowrap">Fazer Hoje</span>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setDockMode('schedule')}
                  className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2.5 text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-50"
                >
                  <CalendarDays
                    className="h-4 w-4 shrink-0 text-[var(--accent)]"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span className="whitespace-nowrap">Agendar</span>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSaveAsNote()}
                  className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2.5 text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-50"
                >
                  <FileText
                    className="h-4 w-4 shrink-0 text-[var(--muted)]"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span className="whitespace-nowrap">Guardar Nota</span>
                </button>

                <button
                  type="button"
                  disabled={busy || currentItem.isLocked}
                  onClick={handleOpenShoppingMode}
                  className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2.5 text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-50"
                >
                  <ShoppingCart
                    className="h-4 w-4 shrink-0 text-[var(--accent)]"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span className="whitespace-nowrap">Lista de Compras</span>
                </button>

                <button
                  type="button"
                  disabled={busy || currentItem.isLocked}
                  onClick={handleOpenRecipeMode}
                  className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2.5 text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-50"
                >
                  <ChefHat
                    className="h-4 w-4 shrink-0 text-[var(--accent)]"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                  <span className="whitespace-nowrap">Receita</span>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDiscard()}
                  className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl border border-[var(--status-alert)]/35 bg-[var(--background)] px-3 py-2.5 text-sm font-medium text-[var(--status-alert)] transition-colors hover:bg-[var(--status-alert-soft)] disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className="whitespace-nowrap">Descartar</span>
                </button>
              </div>
            )}
          </div>
        </footer>
      )}
    </div>
  );
}

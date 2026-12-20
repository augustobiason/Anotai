import React, { useEffect, useState } from 'react';
import { ClipboardPaste, Loader2, Sparkles, X } from 'lucide-react';
import { MissingGeminiKeyNotice } from '../../../components/MissingGeminiKeyNotice';
import { SheetDragHandle } from '../../../components/SheetDragHandle';
import {
  SharedScopeSelector,
  type SharedScopeSelection,
} from '../../../components/SharedScopeSelector';
import { useAuth } from '../../../context/AuthContext';
import { useGeminiKeyStatus } from '../../../hooks/useGeminiKeyStatus';
import { useSwipeToDismiss } from '../../../hooks/useSwipeToDismiss';
import { isGeminiKeyConfigError, requestAiParseRecipe } from '../../../services/aiClient';
import { SANDBOX_TEST_UID } from '../../../utils/rbac';
import type { SaveRecipeInput } from '../hooks/useMealPlanner';
import { RECIPE_CATEGORIES, type MealRecipe } from '../types/mealPlan';
import { formatIngredientDisplay, parseIngredientsMultiline } from '../utils/mealHelpers';

interface RecipeEditorModalProps {
  open: boolean;
  editingRecipe: MealRecipe | null;
  initialOpenAiPaste?: boolean;
  onClose: () => void;
  onSave: (input: SaveRecipeInput) => Promise<void>;
  onOpenAiSettings: () => void;
}

export const RecipeEditorModal: React.FC<RecipeEditorModalProps> = ({
  open,
  editingRecipe,
  initialOpenAiPaste = false,
  onClose,
  onSave,
  onOpenAiSettings,
}) => {
  const { user, isTestMode } = useAuth();
  const currentUid = isTestMode ? SANDBOX_TEST_UID : user?.uid || '';
  const keyStatus = useGeminiKeyStatus(user?.uid);
  const hasByokKey =
    keyStatus.source === 'device' || (keyStatus.source === 'env' && Boolean(keyStatus.maskedKey));
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<string>(RECIPE_CATEGORIES[1]);
  const [prepTime, setPrepTime] = useState('');
  const [servings, setServings] = useState('');
  const [ingredientsText, setIngredientsText] = useState('');
  const [stepsText, setStepsText] = useState('');
  const [notes, setNotes] = useState('');
  const [sharedScope, setSharedScope] = useState<SharedScopeSelection>({
    scope: 'private',
    spaceId: null,
    spaceName: null,
    spaceType: null,
  });

  const [showAiPaste, setShowAiPaste] = useState(false);
  const [rawPasteText, setRawPasteText] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiMissingKey, setAiMissingKey] = useState(false);
  const [aiReviewedNotice, setAiReviewedNotice] = useState(false);

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (!open) return;
    if (editingRecipe) {
      setTitle(editingRecipe.title);
      setCategory(editingRecipe.category || RECIPE_CATEGORIES[1]);
      setPrepTime(editingRecipe.prepTime || '');
      setServings(editingRecipe.servings || '');
      setIngredientsText(
        editingRecipe.ingredients.map((i) => formatIngredientDisplay(i)).join('\n')
      );
      setStepsText(editingRecipe.steps.join('\n'));
      setNotes(editingRecipe.notes || '');
      setSharedScope({
        scope:
          editingRecipe.sharedScope || (editingRecipe.coupleId ? 'couple' : 'private'),
        spaceId: editingRecipe.sharedSpaceId ?? null,
        spaceName: editingRecipe.sharedSpaceName ?? null,
        spaceType:
          editingRecipe.sharedScope === 'couple'
            ? 'couple'
            : editingRecipe.sharedSpaceId
              ? 'group'
              : null,
      });
      setShowAiPaste(false);
    } else {
      setTitle('');
      setCategory(RECIPE_CATEGORIES[1]);
      setPrepTime('');
      setServings('');
      setIngredientsText('');
      setStepsText('');
      setNotes('');
      setSharedScope({
        scope: 'private',
        spaceId: null,
        spaceName: null,
        spaceType: null,
      });
      setShowAiPaste(initialOpenAiPaste);
    }
    setRawPasteText('');
    setAiError('');
    setAiMissingKey(false);
    setAiReviewedNotice(false);
    setFormError('');
    setSaving(false);
  }, [editingRecipe, initialOpenAiPaste, open]);

  const swipe = useSwipeToDismiss({
    open,
    enabled: !saving && !aiLoading,
    onClose,
  });

  if (!open) return null;

  const handleExtractAi = async () => {
    setAiError('');
    setAiMissingKey(false);
    setAiLoading(true);
    try {
      const parsed = await requestAiParseRecipe(rawPasteText);
      setTitle(parsed.title);
      setCategory(parsed.category || RECIPE_CATEGORIES[1]);
      setPrepTime(parsed.prepTime);
      setServings(parsed.servings);
      setIngredientsText(parsed.ingredients.join('\n'));
      setStepsText(parsed.steps.join('\n'));
      if (parsed.notes) setNotes(parsed.notes);
      setAiReviewedNotice(true);
      setShowAiPaste(false);
    } catch (err) {
      if (isGeminiKeyConfigError(err)) {
        setAiMissingKey(true);
      }
      setAiError(err instanceof Error ? err.message : 'Não foi possível extrair a receita.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setFormError('Informe o título da receita.');
      return;
    }

    const ingredients = parseIngredientsMultiline(ingredientsText);
    const steps = stepsText
      .split(/\r?\n/)
      .map((line) => line.replace(/^\d+[.)]\s*/, '').trim())
      .filter(Boolean);

    setSaving(true);
    setFormError('');
    try {
      await onSave({
        id: editingRecipe?.id,
        title: trimmedTitle,
        category,
        prepTime: prepTime.trim(),
        servings: servings.trim(),
        ingredients,
        steps,
        notes: notes.trim(),
        sharedScope: sharedScope.scope,
        sharedSpaceId: sharedScope.spaceId,
        sharedSpaceName: sharedScope.spaceName,
      });
      onClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Não foi possível salvar a receita.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4"
      style={swipe.backdropStyle}
      onClick={() => {
        if (!saving && !aiLoading) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="recipe-editor-title"
    >
      <div
        className="flex max-h-[94vh] w-full flex-col overflow-hidden rounded-t-2xl border border-[var(--border)] bg-[var(--surface)] shadow-xl sm:max-w-2xl sm:rounded-2xl"
        style={swipe.sheetStyle}
        {...swipe.containerDragHandlers}
        onClick={(e) => e.stopPropagation()}
      >
        <SheetDragHandle dragHandlers={swipe.handleDragHandlers} hideClassName="sm:hidden" className="pt-3 !mt-0" />
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3.5 sm:px-5">
          <h2 id="recipe-editor-title" className="text-base font-semibold text-[var(--foreground)]">
            {editingRecipe ? 'Editar receita' : 'Nova receita'}
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAiPaste((v) => !v)}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                showAiPaste
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--foreground)] hover:border-[var(--border-strong)]'
              }`}
            >
              <ClipboardPaste className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>Colar receita/texto</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex h-10 w-10 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
              aria-label="Fechar"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
            {showAiPaste && (
              <div className="space-y-3 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-subtle)] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--foreground)]">
                    <Sparkles className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
                    <span>Colar texto ou mensagem com receita (Gemini BYOK)</span>
                  </div>
                </div>
                <textarea
                  rows={4}
                  value={rawPasteText}
                  onChange={(e) => setRawPasteText(e.target.value)}
                  placeholder="Cole aqui uma receita copiada de site, nota ou mensagem para organizar automaticamente os campos antes de salvar..."
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none sm:text-sm"
                />

                {!hasByokKey ? (
                  <MissingGeminiKeyNotice
                    title="Chave Gemini não configurada"
                    message="Cadastre sua chave da API Gemini em Configurações → Inteligência Artificial para organizar receitas automaticamente a partir do texto colado."
                    onConfigure={() => {
                      onClose();
                      onOpenAiSettings();
                    }}
                    compact
                  />
                ) : (
                  aiError &&
                  (aiMissingKey ? (
                    <MissingGeminiKeyNotice
                      message={aiError}
                      onConfigure={() => {
                        onClose();
                        onOpenAiSettings();
                      }}
                      compact
                    />
                  ) : (
                    <div className="rounded-lg border border-[var(--status-alert)] bg-[var(--status-alert-soft)] px-3 py-2 text-xs text-[var(--status-alert)]">
                      {aiError}
                    </div>
                  ))
                )}

                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAiPaste(false)}
                    className="min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)]"
                  >
                    Fechar painel
                  </button>
                  <button
                    type="button"
                    onClick={handleExtractAi}
                    disabled={aiLoading || !hasByokKey || rawPasteText.trim().length < 8}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    {aiLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" strokeWidth={1.75} />
                    )}
                    <span>{aiLoading ? 'Extraindo...' : 'Extrair para revisar'}</span>
                  </button>
                </div>
              </div>
            )}

            {aiReviewedNotice && (
              <div
                role="status"
                className="rounded-xl border border-[var(--border-strong)] bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--foreground)]"
              >
                Campos preenchidos com IA. Revise os ingredientes e o modo de preparo antes de salvar.
              </div>
            )}

            {formError && (
              <div className="rounded-xl border border-[var(--status-alert)] bg-[var(--status-alert-soft)] px-3 py-2 text-xs text-[var(--status-alert)]">
                {formError}
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--foreground)]">
                Título
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ex.: Frango grelhado com legumes assados"
                maxLength={200}
                className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none sm:text-sm"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--foreground)]">
                  Categoria
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--foreground)] focus:border-[var(--accent)] focus:outline-none sm:text-sm"
                >
                  {RECIPE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--foreground)]">
                  Tempo
                </label>
                <input
                  type="text"
                  value={prepTime}
                  onChange={(e) => setPrepTime(e.target.value)}
                  placeholder="Ex.: 30 min"
                  maxLength={60}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none sm:text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--foreground)]">
                  Porções
                </label>
                <input
                  type="text"
                  value={servings}
                  onChange={(e) => setServings(e.target.value)}
                  placeholder="Ex.: 2 porções"
                  maxLength={60}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none sm:text-sm"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--foreground)]">
                Ingredientes (um por linha)
              </label>
              <textarea
                rows={5}
                value={ingredientsText}
                onChange={(e) => setIngredientsText(e.target.value)}
                placeholder={'400 g filé de frango\n2 dentes alho\n1 colher de sopa azeite extra virgem'}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-base text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none sm:text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--foreground)]">
                Modo de preparo (um passo por linha)
              </label>
              <textarea
                rows={5}
                value={stepsText}
                onChange={(e) => setStepsText(e.target.value)}
                placeholder={'Tempere o frango com alho e sal.\nGrelhe em fogo médio até dourar dos dois lados.'}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-base text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none sm:text-sm"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--foreground)]">
                Notas (opcional)
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Substituições, dicas de conservação ou acompanhamentos..."
                maxLength={2000}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none sm:text-sm"
              />
            </div>

            <div className="border-t border-[var(--border)] pt-3">
              <SharedScopeSelector
                id="recipe-shared-scope"
                uid={currentUid}
                isTestMode={isTestMode}
                value={sharedScope}
                onChange={setSharedScope}
              />
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-4 py-3 sm:flex-row sm:justify-end sm:px-5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] rounded-xl bg-[var(--accent)] px-5 py-2 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {saving ? 'Salvando...' : editingRecipe ? 'Salvar alterações' : 'Salvar receita'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

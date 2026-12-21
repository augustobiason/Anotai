import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  Copy,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { useAnotai } from '../../../../context/AnotaiContext';
import { useFinance } from '../../context/FinanceContext';
import type { BankFormat, CustomRule, Modality, TxKind } from '../../types/finance';
import { CategoryIcon } from '../CategoryIcon';
import { CategoryPickerModal } from '../modals/CategoryPickerModal';
import {
  MODS,
  allCatsOf,
  applyRule,
  bankAbbr,
  bankTheme,
  catMetaOf,
  normRule,
} from '../../utils/financeRules';
import { dmy, safeHex } from '../../utils/format';

type FinanceSettingsTab = 'cats' | 'rules' | 'banks';

export const SettingsView: React.FC = () => {
  const {
    role,
    coupleId,
    coupleModeEnabled,
    isTestMode,
    allTransactions,
    configs,
    updateConfig,
    replaceTransactions,
    showToast,
  } = useFinance();
  const { openSettingsTab } = useAnotai();

  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab');
  const [subTab, setSubTab] = useState<FinanceSettingsTab>(
    initialTab === 'rules' || initialTab === 'banks' || initialTab === 'cats' ? initialTab : 'cats'
  );
  const [pickerCat, setPickerCat] = useState<{ group: 'out' | 'inn' | 'neu'; name: string } | null>(
    null
  );

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam === 'rules' || tabParam === 'banks' || tabParam === 'cats') {
      setSubTab(tabParam);
    }
  }, [searchParams]);

  const handleSelectSubTab = (next: FinanceSettingsTab) => {
    setSubTab(next);
    setSearchParams({ tab: next }, { replace: true });
  };

  // Category creation state
  const [newCatName, setNewCatName] = useState('');
  const [newCatGroup, setNewCatGroup] = useState<'out' | 'inn' | 'neu'>('out');

  // Rule creation / editing state
  const [editingRuleId, setEditingRuleId] = useState<number | null>(null);
  const [ruleKw, setRuleKw] = useState('');
  const [ruleBank, setRuleBank] = useState('');
  const [ruleFlow, setRuleFlow] = useState<'' | 'in' | 'out'>('');
  const [ruleCat, setRuleCat] = useState('');
  const [ruleKind, setRuleKind] = useState<TxKind>('');
  const [ruleMod, setRuleMod] = useState<Modality>('');
  const [ruleIgn, setRuleIgn] = useState<'' | 'sim' | 'nao'>('');
  const [ruleSimp, setRuleSimp] = useState('');
  const [ruleTag, setRuleTag] = useState('');
  const [ruleShare, setRuleShare] = useState<'' | 'casal' | 'privado'>('');

  // Bank format creation / editing state
  const [fmtName, setFmtName] = useState('');
  const [fmtAbbr, setFmtAbbr] = useState('');
  const [fmtMode, setFmtMode] = useState<BankFormat['mode']>('cols');
  const [fmtColor, setFmtColor] = useState('#A94A2A');
  const [editingBankId, setEditingBankId] = useState<number | null>(null);
  const [bankDraft, setBankDraft] = useState<BankFormat | null>(null);

  const allCats = useMemo(() => allCatsOf(configs.categorias), [configs.categorias]);
  const ruleBankSuggestions = useMemo(() => {
    const names = new Set<string>();
    configs.formatos.formats.forEach((f) => {
      if (f.name) names.add(f.name);
    });
    allTransactions.forEach((tx) => {
      if (tx.bank) names.add(tx.bank);
    });
    return [...names].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [configs.formatos.formats, allTransactions]);

  // --- Categories handlers ---
  const addCategory = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newCatName.trim();
    if (!name) return;
    if (allCats.includes(name)) {
      showToast('Já existe uma categoria com esse nome.');
      return;
    }
    const next = { ...configs.categorias };
    next[newCatGroup] = [...next[newCatGroup], name];
    if (newCatGroup === 'neu' && !next.excl.includes(name)) {
      next.excl = [...next.excl, name];
    }
    updateConfig('categorias', next);
    setNewCatName('');
    showToast(`Categoria "${name}" adicionada.`);
  };

  const saveCategoryStyleAndName = (
    group: 'out' | 'inn' | 'neu',
    oldName: string,
    color: string,
    icon: string,
    newName?: string
  ) => {
    const finalName = newName?.trim() || oldName;
    const isRename = finalName !== oldName;

    const nextMeta = { ...configs.categorias.meta };
    if (isRename) {
      delete nextMeta[oldName];
    }
    nextMeta[finalName] = { color, icon };

    const nextCfg = {
      ...configs.categorias,
      [group]: configs.categorias[group].map((c) => (c === oldName ? finalName : c)),
      excl: configs.categorias.excl.map((c) => (c === oldName ? finalName : c)),
      meta: nextMeta,
      ren: isRename
        ? { ...configs.categorias.ren, [oldName]: finalName }
        : configs.categorias.ren,
    };
    updateConfig('categorias', nextCfg);

    if (isRename) {
      if (configs.metas.tetos[oldName] !== undefined) {
        const nextTetos = { ...configs.metas.tetos };
        nextTetos[finalName] = nextTetos[oldName];
        delete nextTetos[oldName];
        updateConfig('metas', { ...configs.metas, tetos: nextTetos });
      }
      if (configs.economia.varCats && configs.economia.varCats.includes(oldName)) {
        updateConfig('economia', {
          ...configs.economia,
          varCats: configs.economia.varCats.map((c) => (c === oldName ? finalName : c)),
        });
      }
      const nextRules = configs.regras.rules.map((r) =>
        r.cat === oldName ? { ...r, cat: finalName } : r
      );
      updateConfig('regras', { ...configs.regras, rules: nextRules });

      const changedIds: number[] = [];
      const nextRows = allTransactions.map((tx) => {
        if (tx.cat === oldName) {
          changedIds.push(tx.id);
          return { ...tx, cat: finalName };
        }
        return tx;
      });
      if (changedIds.length > 0) {
        replaceTransactions(nextRows, changedIds);
      }
      showToast(`Categoria renomeada para "${finalName}" e atualizada.`);
    } else {
      showToast(`Estilo de "${finalName}" atualizado.`);
    }
  };

  const removeCategory = (group: 'out' | 'inn' | 'neu', name: string) => {
    const nextMeta = { ...configs.categorias.meta };
    delete nextMeta[name];
    const next = {
      ...configs.categorias,
      [group]: configs.categorias[group].filter((c) => c !== name),
      excl: configs.categorias.excl.filter((c) => c !== name),
      meta: nextMeta,
    };
    updateConfig('categorias', next);
    showToast(`Categoria "${name}" removida.`);
  };

  // --- Rules handlers ---
  const resetRuleForm = () => {
    setEditingRuleId(null);
    setRuleKw('');
    setRuleBank('');
    setRuleFlow('');
    setRuleCat('');
    setRuleKind('');
    setRuleMod('');
    setRuleIgn('');
    setRuleSimp('');
    setRuleTag('');
    setRuleShare('');
  };

  const startEditRule = (r: CustomRule) => {
    setEditingRuleId(r.id);
    setRuleKw(r.kw);
    setRuleBank(r.bank);
    setRuleFlow(r.flow || '');
    setRuleCat(r.cat);
    setRuleKind(r.kind);
    setRuleMod(r.mod);
    setRuleIgn(r.ign);
    setRuleSimp(r.simp);
    setRuleTag(r.tag);
    setRuleShare(r.share || '');
  };

  const cloneRule = (r: CustomRule) => {
    const copy: CustomRule = {
      ...r,
      id: Date.now(),
      kw: r.kw ? `${r.kw} (cópia)` : '',
    };
    updateConfig('regras', {
      ...configs.regras,
      rules: [...configs.regras.rules, copy],
    });
    startEditRule(copy);
    showToast('Regra duplicada para edição.');
  };

  const saveRule = (e: React.FormEvent) => {
    e.preventDefault();
    const hasCondition = Boolean(ruleKw.trim() || ruleBank.trim());
    if (!hasCondition) {
      showToast('Informe uma palavra-chave ou selecione um banco/conta como condição.');
      return;
    }
    const hasAction = Boolean(
      ruleCat || ruleKind || ruleMod || ruleIgn || ruleSimp.trim() || ruleTag.trim() || ruleShare
    );
    if (!hasAction) {
      showToast('Defina ao menos uma ação (categoria, modalidade, compartilhamento, etc.).');
      return;
    }

    const normalized: CustomRule = normRule(
      {
        id: editingRuleId ?? Date.now(),
        kw: ruleKw.trim(),
        bank: ruleBank.trim(),
        flow: ruleFlow,
        cat: ruleCat,
        kind: ruleKind,
        mod: ruleMod,
        ign: ruleIgn,
        simp: ruleSimp.trim(),
        tag: ruleTag.trim(),
        share: ruleShare,
      },
      configs.categorias.ren
    );

    if (editingRuleId !== null) {
      updateConfig('regras', {
        ...configs.regras,
        rules: configs.regras.rules.map((r) => (r.id === editingRuleId ? normalized : r)),
      });
      showToast('Regra automática atualizada.');
    } else {
      updateConfig('regras', {
        ...configs.regras,
        rules: [...configs.regras.rules, normalized],
      });
      showToast('Regra automática adicionada.');
    }
    resetRuleForm();
  };

  const deleteRule = (id: number) => {
    if (editingRuleId === id) resetRuleForm();
    updateConfig('regras', {
      ...configs.regras,
      rules: configs.regras.rules.filter((r) => r.id !== id),
    });
    showToast('Regra removida.');
  };

  const reapplyRules = () => {
    const snapshot = allTransactions;
    const defaultCid = coupleId || (isTestMode ? 'couple_sandbox_casal' : undefined);
    let changed = 0;
    const next = allTransactions.map((r) => {
      const copy = { ...r };
      if (applyRule(copy, configs.regras.rules, defaultCid)) changed++;
      return copy;
    });
    replaceTransactions(next);
    showToast(`Regras aplicadas em ${changed} lançamento(s).`, () =>
      replaceTransactions(snapshot)
    );
  };

  // --- Bank formats handlers ---
  const addBankFormat = (e: React.FormEvent) => {
    e.preventDefault();
    const name = fmtName.trim();
    if (!name) return;
    const created: BankFormat = {
      id: Date.now(),
      name,
      abbr: (fmtAbbr.trim() || bankAbbr(name)).toUpperCase().slice(0, 6),
      mode: fmtMode,
      cData: 'Data',
      cDesc: 'Descrição',
      cValor: 'Valor',
      cBank: '',
      cCat: '',
      inv: false,
      dec: ',',
      mod: '',
      color: safeHex(fmtColor, '#A94A2A'),
    };
    updateConfig('formatos', {
      ...configs.formatos,
      formats: [...configs.formatos.formats, created],
    });
    setFmtName('');
    setFmtAbbr('');
    showToast(`Banco "${name}" adicionado.`);
  };

  const startEditBank = (f: BankFormat) => {
    setEditingBankId(f.id);
    setBankDraft({
      ...f,
      abbr: f.abbr || bankAbbr(f.name, configs.formatos.formats),
      color: safeHex(f.color || bankTheme(f.name, configs.formatos.formats).bg, '#A94A2A'),
    });
  };

  const saveBankDraft = () => {
    if (!bankDraft || editingBankId === null) return;
    const oldFormat = configs.formatos.formats.find((f) => f.id === editingBankId);
    const nextName = bankDraft.name.trim();
    if (!nextName) {
      showToast('Informe o nome do banco.');
      return;
    }

    const updated: BankFormat = {
      ...bankDraft,
      name: nextName,
      abbr: (bankDraft.abbr?.trim() || bankAbbr(nextName)).toUpperCase().slice(0, 6),
      color: safeHex(bankDraft.color, '#A94A2A'),
    };

    updateConfig('formatos', {
      ...configs.formatos,
      formats: configs.formatos.formats.map((f) => (f.id === editingBankId ? updated : f)),
    });

    if (oldFormat && oldFormat.name !== nextName) {
      const changedIds: number[] = [];
      const nextRows = allTransactions.map((tx) => {
        if (tx.bank === oldFormat.name) {
          changedIds.push(tx.id);
          return { ...tx, bank: nextName };
        }
        return tx;
      });
      if (changedIds.length > 0) {
        replaceTransactions(nextRows, changedIds);
      }
    }

    setEditingBankId(null);
    setBankDraft(null);
    showToast(`Banco "${nextName}" salvo.`);
  };

  const moveFormat = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    const arr = [...configs.formatos.formats];
    if (nextIdx < 0 || nextIdx >= arr.length) return;
    const [item] = arr.splice(idx, 1);
    arr.splice(nextIdx, 0, item);
    updateConfig('formatos', { ...configs.formatos, formats: arr });
  };

  const removeFormat = (id: number) => {
    if (editingBankId === id) {
      setEditingBankId(null);
      setBankDraft(null);
    }
    updateConfig('formatos', {
      ...configs.formatos,
      formats: configs.formatos.formats.filter((f) => f.id !== id),
    });
    showToast('Formato de banco removido.');
  };

  const bankDates = useMemo(() => {
    const m: Record<string, { min: string; max: string; n: number }> = {};
    allTransactions.forEach((r) => {
      if (!r.bank) return;
      if (!m[r.bank]) m[r.bank] = { min: r.date, max: r.date, n: 0 };
      m[r.bank].n++;
      if (r.date < m[r.bank].min) m[r.bank].min = r.date;
      if (r.date > m[r.bank].max) m[r.bank].max = r.date;
    });
    return m;
  }, [allTransactions]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold tracking-tight">
            Ajustes do Financeiro
          </h2>
          <p className="mt-0.5 text-xs text-[var(--muted)]">
            Estrutura contábil exclusiva deste módulo: categorias, regras automáticas de extrato e
            bancos ou cartões.
          </p>
        </div>
        {role === 'admin' && (
          <button
            type="button"
            onClick={() => openSettingsTab('geral')}
            className="btn btn-secondary btn--sm shrink-0"
          >
            <span>Configurações gerais do Anotaí</span>
            <ArrowUpRight size={13} />
          </button>
        )}
      </div>

      <div className="seg overflow-x-auto">
        <button
          type="button"
          aria-pressed={subTab === 'cats'}
          onClick={() => handleSelectSubTab('cats')}
          className="whitespace-nowrap"
        >
          Categorias
        </button>
        <button
          type="button"
          aria-pressed={subTab === 'rules'}
          onClick={() => handleSelectSubTab('rules')}
          className="whitespace-nowrap"
        >
          Regras Automáticas ({configs.regras.rules.length})
        </button>
        <button
          type="button"
          aria-pressed={subTab === 'banks'}
          onClick={() => handleSelectSubTab('banks')}
          className="whitespace-nowrap"
        >
          Bancos / Contas ({configs.formatos.formats.length})
        </button>
      </div>

      {subTab === 'cats' && (
        <div className="space-y-4">
          <form onSubmit={addCategory} className="card flex flex-wrap items-end gap-3">
            <label className="flex-1 min-w-[180px] text-xs font-medium text-[var(--muted)]">
              Nova categoria
              <input
                type="text"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                placeholder="Ex: Pets"
                className="pf-input mt-1 w-full"
              />
            </label>
            <label className="w-44 text-xs font-medium text-[var(--muted)]">
              Grupo
              <select
                value={newCatGroup}
                onChange={(e) => setNewCatGroup(e.target.value as 'out' | 'inn' | 'neu')}
                className="pf-select mt-1 w-full"
              >
                <option value="out">Saídas</option>
                <option value="inn">Entradas</option>
                <option value="neu">Neutras</option>
              </select>
            </label>
            <button type="submit" className="btn btn-primary">
              <Plus size={14} />
              <span>Adicionar</span>
            </button>
          </form>

          {(
            [
              { key: 'out', title: 'Categorias de Saída' },
              { key: 'inn', title: 'Categorias de Entrada' },
              { key: 'neu', title: 'Movimentações Neutras' },
            ] as const
          ).map((grp) => (
            <div key={grp.key} className="card space-y-2.5">
              <h3 className="!m-0 !text-base">{grp.title}</h3>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {configs.categorias[grp.key].map((c) => {
                  const meta = catMetaOf(c, configs.categorias);
                  return (
                    <div
                      key={c}
                      className="flex items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-2"
                    >
                      <button
                        type="button"
                        onClick={() => setPickerCat({ group: grp.key, name: c })}
                        className="flex items-center gap-2 min-w-0 flex-1 text-left hover:opacity-80"
                        title="Editar nome, cor e ícone"
                      >
                        <span
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-white"
                          style={{ backgroundColor: meta.color }}
                        >
                          <CategoryIcon name={meta.icon} size={13} />
                        </span>
                        <span className="truncate text-xs font-medium">{c}</span>
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setPickerCat({ group: grp.key, name: c })}
                          className="icon-square-btn icon-square-btn--xs"
                          aria-label={`Editar ${c}`}
                          title="Editar nome, cor e ícone"
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeCategory(grp.key, c)}
                          className="icon-square-btn icon-square-btn--xs hover:text-[var(--status-alert)]"
                          aria-label={`Remover ${c}`}
                          title="Remover categoria"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {subTab === 'rules' && (
        <div className="space-y-4">
          <form onSubmit={saveRule} className="card space-y-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12 sm:items-end">
              <label className="text-xs font-medium text-[var(--muted)] sm:col-span-3">
                Descrição / palavra-chave (opcional)
                <input
                  type="text"
                  value={ruleKw}
                  onChange={(e) => setRuleKw(e.target.value)}
                  placeholder="Opcional (ex: ifood)"
                  className="pf-input mt-1 w-full"
                />
              </label>
              <label className="text-xs font-medium text-[var(--muted)] sm:col-span-3">
                Banco / Conta / Cartão
                <input
                  type="text"
                  list="rule-bank-options"
                  value={ruleBank}
                  onChange={(e) => setRuleBank(e.target.value)}
                  placeholder="Ex: Nubank"
                  className="pf-input mt-1 w-full"
                />
                <datalist id="rule-bank-options">
                  {ruleBankSuggestions.map((b) => (
                    <option key={b} value={b} />
                  ))}
                </datalist>
              </label>
              <label className="text-xs font-medium text-[var(--muted)] sm:col-span-2">
                Movimentação
                <select
                  value={ruleFlow}
                  onChange={(e) => setRuleFlow(e.target.value as '' | 'in' | 'out')}
                  className="pf-select mt-1 w-full"
                >
                  <option value="">Qualquer</option>
                  <option value="out">Saídas (-)</option>
                  <option value="in">Entradas (+)</option>
                </select>
              </label>
              <label className="text-xs font-medium text-[var(--muted)] sm:col-span-2">
                Categoria destino
                <select
                  value={ruleCat}
                  onChange={(e) => setRuleCat(e.target.value)}
                  className="pf-select mt-1 w-full"
                >
                  <option value="">Manter</option>
                  {allCats.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-medium text-[var(--muted)] sm:col-span-2">
                Tipo
                <select
                  value={ruleKind}
                  onChange={(e) => setRuleKind(e.target.value as TxKind)}
                  className="pf-select mt-1 w-full"
                >
                  <option value="">Manter</option>
                  <option value="fixa">Fixa</option>
                  <option value="variavel">Variável</option>
                </select>
              </label>

              <label className="text-xs font-medium text-[var(--muted)] sm:col-span-2">
                Pagamento
                <select
                  value={ruleMod}
                  onChange={(e) => setRuleMod(e.target.value as Modality)}
                  className="pf-select mt-1 w-full"
                >
                  {MODS.map((m) => (
                    <option key={m || 'none'} value={m}>
                      {m || 'Manter'}
                    </option>
                  ))}
                </select>
              </label>
              {coupleModeEnabled && (
                <label className="text-xs font-medium text-[var(--muted)] sm:col-span-2">
                  Compartilhamento
                  <select
                    value={ruleShare}
                    onChange={(e) => setRuleShare(e.target.value as '' | 'casal' | 'privado')}
                    className="pf-select mt-1 w-full"
                  >
                    <option value="">Manter</option>
                    <option value="casal">Casal</option>
                    <option value="privado">Privado</option>
                  </select>
                </label>
              )}
              <label className="text-xs font-medium text-[var(--muted)] sm:col-span-2">
                Ignorar gráficos
                <select
                  value={ruleIgn}
                  onChange={(e) => setRuleIgn(e.target.value as '' | 'sim' | 'nao')}
                  className="pf-select mt-1 w-full"
                >
                  <option value="">Manter</option>
                  <option value="nao">Não ignorar</option>
                  <option value="sim">Ignorar</option>
                </select>
              </label>
              <label className="text-xs font-medium text-[var(--muted)] sm:col-span-2">
                Simplificar texto
                <input
                  type="text"
                  value={ruleSimp}
                  onChange={(e) => setRuleSimp(e.target.value)}
                  placeholder="Ex: iFood"
                  className="pf-input mt-1 w-full"
                />
              </label>
              <label className="text-xs font-medium text-[var(--muted)] sm:col-span-2">
                Tag (#)
                <input
                  type="text"
                  value={ruleTag}
                  onChange={(e) => setRuleTag(e.target.value)}
                  placeholder="#delivery"
                  className="pf-input mt-1 w-full"
                />
              </label>
              <div className="flex gap-1.5 sm:col-span-2">
                <button type="submit" className="btn btn-primary min-h-[40px] flex-1">
                  {editingRuleId !== null ? <Check size={14} /> : <Plus size={14} />}
                  <span>{editingRuleId !== null ? 'Salvar' : 'Criar'}</span>
                </button>
                {editingRuleId !== null && (
                  <button
                    type="button"
                    onClick={resetRuleForm}
                    className="btn btn-secondary min-h-[40px] !px-2.5"
                    aria-label="Cancelar edição"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>
            <p className="text-[11px] text-[var(--muted)]">
              A palavra-chave é opcional: informe uma descrição, um banco/cartão ou ambos (com filtro opcional de saída/entrada) para definir padrões automáticos.
            </p>
          </form>

          <div className="card space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="!m-0 !text-base">Regras cadastradas</h3>
              <button type="button" onClick={reapplyRules} className="btn btn-secondary btn--sm">
                <RefreshCw size={13} />
                <span>Reaplicar em todos lançamentos</span>
              </button>
            </div>

            <div className="space-y-2">
              {configs.regras.rules.map((r) => {
                const ruleLabel = r.kw || r.bank || 'Regra';
                return (
                  <div
                    key={r.id}
                    className={`flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border px-3 py-2 text-xs ${
                      editingRuleId === r.id
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]/40'
                        : 'border-[var(--border)] bg-[var(--surface-subtle)]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      {r.kw ? (
                        <span className="font-mono-tabular font-semibold text-[var(--accent)]">
                          &ldquo;{r.kw}&rdquo;
                        </span>
                      ) : (
                        <span className="text-[var(--muted)]">Qualquer descrição</span>
                      )}
                      {r.bank && <span className="tag">{r.bank}</span>}
                      {r.flow === 'out' && <span className="tag">Saídas (-)</span>}
                      {r.flow === 'in' && <span className="tag">Entradas (+)</span>}
                      {r.cat && <span className="bdg on">{r.cat}</span>}
                      {r.kind && <span className="tag">{r.kind}</span>}
                      {r.mod && <span className="tag">{r.mod}</span>}
                      {coupleModeEnabled && r.share === 'casal' && <span className="bdg info">Casal</span>}
                      {r.share === 'privado' && <span className="tag">Privado</span>}
                      {r.ign === 'sim' && <span className="bdg warn">Ignorar</span>}
                      {r.simp && <span className="text-[var(--muted)]">-&gt; {r.simp}</span>}
                      {r.tag && <span className="tag">{r.tag}</span>}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEditRule(r)}
                        className="icon-square-btn icon-square-btn--xs"
                        title="Editar regra"
                        aria-label={`Editar regra ${ruleLabel}`}
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => cloneRule(r)}
                        className="icon-square-btn icon-square-btn--xs"
                        title="Duplicar regra"
                        aria-label={`Duplicar regra ${ruleLabel}`}
                      >
                        <Copy size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteRule(r.id)}
                        className="icon-square-btn icon-square-btn--xs hover:text-[var(--status-alert)]"
                        title="Remover regra"
                        aria-label={`Remover regra ${ruleLabel}`}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {subTab === 'banks' && (
        <div className="space-y-4">
          <form onSubmit={addBankFormat} className="card flex flex-wrap items-end gap-3">
            <label className="flex-1 min-w-[160px] text-xs font-medium text-[var(--muted)]">
              Nome do banco / cartão
              <input
                type="text"
                value={fmtName}
                onChange={(e) => setFmtName(e.target.value)}
                placeholder="Ex: Itaú"
                className="pf-input mt-1 w-full"
              />
            </label>
            <label className="w-28 text-xs font-medium text-[var(--muted)]">
              Sigla
              <input
                type="text"
                maxLength={6}
                value={fmtAbbr}
                onChange={(e) => setFmtAbbr(e.target.value.toUpperCase())}
                placeholder="ITA"
                className="pf-input mt-1 w-full font-mono-tabular uppercase"
              />
            </label>
            <label className="w-40 text-xs font-medium text-[var(--muted)]">
              Parser
              <select
                value={fmtMode}
                onChange={(e) => setFmtMode(e.target.value as BankFormat['mode'])}
                className="pf-select mt-1 w-full"
              >
                <option value="cols">Colunas CSV/TSV</option>
                <option value="sheet">Planilha Integral</option>
                <option value="bb">Extrato BB</option>
                <option value="amazon">Fatura Amazon</option>
              </select>
            </label>
            <label className="text-xs font-medium text-[var(--muted)]">
              Cor
              <input
                type="color"
                value={fmtColor}
                onChange={(e) => setFmtColor(e.target.value)}
                className="mt-1 block h-9 w-12 cursor-pointer rounded-[var(--radius-sm)] border border-[var(--border)] bg-transparent p-0.5"
              />
            </label>
            <button type="submit" className="btn btn-primary">
              <Plus size={14} />
              <span>Adicionar</span>
            </button>
          </form>

          <div className="space-y-2">
            {configs.formatos.formats.map((f, idx) => {
              const bt = bankTheme(f.name, configs.formatos.formats);
              const abbr = bankAbbr(f.name, configs.formatos.formats);
              const stats = bankDates[f.name];
              const isEditing = editingBankId === f.id && bankDraft !== null;

              return (
                <div key={f.id} className="card !p-3 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className="inline-flex h-8 min-w-[44px] items-center justify-center rounded-[var(--radius-sm)] px-2 font-mono-tabular text-xs font-bold"
                        style={{ backgroundColor: bt.bg, color: bt.fg }}
                      >
                        {abbr}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-sm">{f.name}</div>
                        <div className="text-xs text-[var(--muted)] tabular-nums">
                          Modo: {f.mode}
                          {f.closingDay ? ` · Fecha dia ${f.closingDay}` : ''}
                          {f.dueDay ? ` · Vence dia ${f.dueDay}` : ''}
                          {stats
                            ? ` · ${stats.n} lançamentos (${dmy(stats.min)} – ${dmy(stats.max)})`
                            : ' · Sem lançamentos ainda'}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => moveFormat(idx, -1)}
                        disabled={idx === 0}
                        className="icon-square-btn icon-square-btn--xs disabled:opacity-30"
                        aria-label={`Mover ${f.name} para cima`}
                      >
                        <ArrowUp size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveFormat(idx, 1)}
                        disabled={idx === configs.formatos.formats.length - 1}
                        className="icon-square-btn icon-square-btn--xs disabled:opacity-30"
                        aria-label={`Mover ${f.name} para baixo`}
                      >
                        <ArrowDown size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          isEditing ? (setEditingBankId(null), setBankDraft(null)) : startEditBank(f)
                        }
                        className="icon-square-btn icon-square-btn--xs"
                        aria-label={`Editar ${f.name}`}
                        title="Editar banco (nome, sigla, cor e parser)"
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeFormat(f.id)}
                        className="icon-square-btn icon-square-btn--xs hover:text-[var(--status-alert)]"
                        aria-label={`Excluir formato ${f.name}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {isEditing && bankDraft && (
                    <div className="grid grid-cols-1 gap-2.5 border-t border-[var(--border)] pt-3 sm:grid-cols-4">
                      <label className="text-xs font-medium text-[var(--muted)] sm:col-span-2">
                        Nome do banco
                        <input
                          type="text"
                          value={bankDraft.name}
                          onChange={(e) => setBankDraft({ ...bankDraft, name: e.target.value })}
                          className="pf-input mt-1 w-full"
                        />
                      </label>
                      <label className="text-xs font-medium text-[var(--muted)]">
                        Sigla
                        <input
                          type="text"
                          maxLength={6}
                          value={bankDraft.abbr || ''}
                          onChange={(e) =>
                            setBankDraft({ ...bankDraft, abbr: e.target.value.toUpperCase() })
                          }
                          className="pf-input mt-1 w-full font-mono-tabular uppercase"
                        />
                      </label>
                      <label className="text-xs font-medium text-[var(--muted)]">
                        Cor
                        <input
                          type="color"
                          value={safeHex(bankDraft.color, '#A94A2A')}
                          onChange={(e) => setBankDraft({ ...bankDraft, color: e.target.value })}
                          className="mt-1 block h-9 w-full cursor-pointer rounded-[var(--radius-sm)] border border-[var(--border)] bg-transparent p-0.5"
                        />
                      </label>

                      <label className="text-xs font-medium text-[var(--muted)]">
                        Parser
                        <select
                          value={bankDraft.mode}
                          onChange={(e) =>
                            setBankDraft({ ...bankDraft, mode: e.target.value as BankFormat['mode'] })
                          }
                          className="pf-select mt-1 w-full"
                        >
                          <option value="cols">Colunas CSV/TSV</option>
                          <option value="sheet">Planilha Integral</option>
                          <option value="bb">Extrato BB</option>
                          <option value="amazon">Fatura Amazon</option>
                        </select>
                      </label>
                      <label className="text-xs font-medium text-[var(--muted)]">
                        Decimal
                        <select
                          value={bankDraft.dec}
                          onChange={(e) =>
                            setBankDraft({ ...bankDraft, dec: e.target.value as BankFormat['dec'] })
                          }
                          className="pf-select mt-1 w-full"
                        >
                          <option value=",">Vírgula (1.234,56)</option>
                          <option value=".">Ponto (1234.56)</option>
                          <option value="auto">Automático</option>
                        </select>
                      </label>
                      <label className="text-xs font-medium text-[var(--muted)]">
                        Modalidade padrão
                        <select
                          value={bankDraft.mod}
                          onChange={(e) =>
                            setBankDraft({ ...bankDraft, mod: e.target.value as Modality })
                          }
                          className="pf-select mt-1 w-full"
                        >
                          {MODS.map((m) => (
                            <option key={m || 'none'} value={m}>
                              {m || 'Auto'}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="text-xs font-medium text-[var(--muted)]">
                        Dia fechamento (opcional)
                        <input
                          type="number"
                          min={1}
                          max={31}
                          value={bankDraft.closingDay ?? ''}
                          onChange={(e) => {
                            const n = Number(e.target.value);
                            setBankDraft({
                              ...bankDraft,
                              closingDay:
                                e.target.value.trim() && Number.isFinite(n)
                                  ? Math.max(1, Math.min(31, Math.round(n)))
                                  : undefined,
                            });
                          }}
                          placeholder="Ex: 5"
                          className="pf-input mt-1 w-full font-mono-tabular tabular-nums"
                        />
                      </label>
                      <label className="text-xs font-medium text-[var(--muted)]">
                        Dia vencimento (opcional)
                        <input
                          type="number"
                          min={1}
                          max={31}
                          value={bankDraft.dueDay ?? ''}
                          onChange={(e) => {
                            const n = Number(e.target.value);
                            setBankDraft({
                              ...bankDraft,
                              dueDay:
                                e.target.value.trim() && Number.isFinite(n)
                                  ? Math.max(1, Math.min(31, Math.round(n)))
                                  : undefined,
                            });
                          }}
                          placeholder="Ex: 12"
                          className="pf-input mt-1 w-full font-mono-tabular tabular-nums"
                        />
                      </label>
                      <label className="flex items-center gap-2 pt-5 text-xs font-medium text-[var(--foreground)] cursor-pointer sm:col-span-2">
                        <input
                          type="checkbox"
                          checked={bankDraft.inv}
                          onChange={(e) => setBankDraft({ ...bankDraft, inv: e.target.checked })}
                          className="h-4 w-4 accent-[var(--accent)]"
                        />
                        <span>Inverter sinal</span>
                      </label>

                      {bankDraft.mode === 'cols' && (
                        <>
                          <label className="text-xs font-medium text-[var(--muted)]">
                            Coluna Data
                            <input
                              type="text"
                              value={bankDraft.cData}
                              onChange={(e) => setBankDraft({ ...bankDraft, cData: e.target.value })}
                              className="pf-input mt-1 w-full"
                            />
                          </label>
                          <label className="text-xs font-medium text-[var(--muted)]">
                            Coluna Descrição
                            <input
                              type="text"
                              value={bankDraft.cDesc}
                              onChange={(e) => setBankDraft({ ...bankDraft, cDesc: e.target.value })}
                              className="pf-input mt-1 w-full"
                            />
                          </label>
                          <label className="text-xs font-medium text-[var(--muted)] sm:col-span-2">
                            Coluna Valor
                            <input
                              type="text"
                              value={bankDraft.cValor}
                              onChange={(e) =>
                                setBankDraft({ ...bankDraft, cValor: e.target.value })
                              }
                              className="pf-input mt-1 w-full"
                            />
                          </label>
                        </>
                      )}

                      <div className="sm:col-span-4 flex justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingBankId(null);
                            setBankDraft(null);
                          }}
                          className="btn btn-secondary btn--sm"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={saveBankDraft}
                          className="btn btn-primary btn--sm"
                        >
                          <Check size={13} />
                          <span>Salvar banco</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {pickerCat && (
        <CategoryPickerModal
          category={pickerCat.name}
          initialColor={catMetaOf(pickerCat.name, configs.categorias).color}
          initialIcon={catMetaOf(pickerCat.name, configs.categorias).icon}
          existingNames={allCats}
          onSave={(color, icon, newName) =>
            saveCategoryStyleAndName(pickerCat.group, pickerCat.name, color, icon, newName)
          }
          onClose={() => setPickerCat(null)}
        />
      )}
    </div>
  );
};

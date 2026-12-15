import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowDown,
  ArrowUp,
  Calendar,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FlaskConical,
  HardDrive,
  KeyRound,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Unlink,
  Unlock,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { GoogleCalendarSelector } from '../../../../components/GoogleCalendarSelector';
import { useAnotai } from '../../../../context/AnotaiContext';
import { useGoogleWorkspace } from '../../../../context/GoogleWorkspaceContext';
import { useGeminiKeyStatus } from '../../../../hooks/useGeminiKeyStatus';
import { getWorkspaceAccessToken } from '../../../../services/googleAuth';
import {
  downloadGoogleDriveFile,
  GoogleWorkspaceApiError,
  GoogleWorkspaceAuthExpiredError,
  openGoogleDrivePicker,
  type DriveFileSummary,
} from '../../../../services/googleWorkspaceApi';
import { sanitizeExternalUrl } from '../../../../utils/googleWorkspace';
import { useFinance } from '../../context/FinanceContext';
import type { BankFormat, CustomRule, Modality, ThemePreference, TxKind } from '../../types/finance';
import { CategoryIcon } from '../CategoryIcon';
import { CalendarBillingSyncModal } from '../modals/CalendarBillingSyncModal';
import { CategoryPickerModal } from '../modals/CategoryPickerModal';
import { DriveBackupPreviewModal } from '../modals/DriveBackupPreviewModal';
import {
  exportBackupJson,
  parseBackupFile,
  parseBackupText,
  type ParsedBackupPayload,
} from '../../utils/exporters';
import {
  FINANCE_DRIVE_FOLDER_NAME,
  listFinanceDriveFolderFiles,
  uploadFinanceBackupToDrive,
  uploadFinanceReportToDrive,
} from '../../services/googleFinanceWorkspace';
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

export const SettingsView: React.FC = () => {
  const {
    user,
    role,
    realRole,
    isTestMode,
    partnerLink,
    dbName,
    theme,
    setTheme,
    showTips,
    toggleShowTips,
    visibleFinanceTips,
    allFinanceTipsCount,
    restoreFinanceTips,
    allTransactions,
    configs,
    updateConfig,
    replaceTransactions,
    resetSandboxData,
    clearLocalCache,
    savePartnerLink,
    clearPartnerLink,
    syncNow,
    signOut,
    connectGoogleAccount,
    applyBackupPayload,
    googleUser,
    googleRememberedEmail,
    isGoogleConnected,
    googleAuthLoading,
    connectGoogleWorkspace,
    disconnectGoogleWorkspace,
    handleGoogleAuthExpired,
    previewRoleOverride,
    setPreviewRoleOverride,
    switchTestMode,
    showToast,
  } = useFinance();

  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab');
  const [subTab, setSubTab] = useState<'cats' | 'rules' | 'banks' | 'geral'>(
    initialTab === 'geral' || initialTab === 'rules' || initialTab === 'banks' || initialTab === 'cats'
      ? initialTab
      : 'cats'
  );
  const [pickerCat, setPickerCat] = useState<{ group: 'out' | 'inn' | 'neu'; name: string } | null>(null);

  const {
    vaultConfigured,
    isVaultUnlocked,
    encryptedGeminiKeyConfigured,
    openVaultModal,
    lockVault,
    syncEncryptedGeminiKey,
  } = useAnotai();
  const {
    silentRefreshBlocked,
    silentRefreshLoading,
    hasWorkspaceSession,
  } = useGoogleWorkspace();
  const geminiKey = useGeminiKeyStatus(user.uid);
  const [geminiDraft, setGeminiDraft] = useState(geminiKey.deviceKey);
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [savingGemini, setSavingGemini] = useState(false);

  useEffect(() => {
    setGeminiDraft(geminiKey.deviceKey);
  }, [geminiKey.deviceKey]);

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    const focusParam = searchParams.get('focus');
    if (
      tabParam === 'geral' ||
      tabParam === 'rules' ||
      tabParam === 'banks' ||
      tabParam === 'cats'
    ) {
      setSubTab(tabParam);
    } else if (focusParam === 'ia') {
      setSubTab('geral');
    }
    if (focusParam === 'ia') {
      const timer = window.setTimeout(() => {
        document.getElementById('finance-settings-ia')?.scrollIntoView({
          behavior: 'smooth',
          block: 'start',
        });
        (document.getElementById('finance-gemini-api-key-input') as HTMLInputElement | null)?.focus();
        setSearchParams({ tab: 'geral' }, { replace: true });
      }, 90);
      return () => window.clearTimeout(timer);
    }
  }, [searchParams, setSearchParams]);

  // Category creation state
  const [newCatName, setNewCatName] = useState('');
  const [newCatGroup, setNewCatGroup] = useState<'out' | 'inn' | 'neu'>('out');

  // Rule creation / editing state
  const [editingRuleId, setEditingRuleId] = useState<number | null>(null);
  const [ruleKw, setRuleKw] = useState('');
  const [ruleBank, setRuleBank] = useState('');
  const [ruleCat, setRuleCat] = useState('');
  const [ruleKind, setRuleKind] = useState<TxKind>('');
  const [ruleMod, setRuleMod] = useState<Modality>('');
  const [ruleIgn, setRuleIgn] = useState<'' | 'sim' | 'nao'>('');
  const [ruleSimp, setRuleSimp] = useState('');
  const [ruleTag, setRuleTag] = useState('');

  // Bank format creation / editing state
  const [fmtName, setFmtName] = useState('');
  const [fmtAbbr, setFmtAbbr] = useState('');
  const [fmtMode, setFmtMode] = useState<BankFormat['mode']>('cols');
  const [fmtColor, setFmtColor] = useState('#A94A2A');
  const [editingBankId, setEditingBankId] = useState<number | null>(null);
  const [bankDraft, setBankDraft] = useState<BankFormat | null>(null);

  // Partner link state
  const [partnerInput, setPartnerInput] = useState(partnerLink?.partnerEmail || '');
  const [linkingPartner, setLinkingPartner] = useState(false);

  // Google Workspace (Drive & Calendar) state
  const [driveBusy, setDriveBusy] = useState<string | null>(null);
  const [driveFolderFiles, setDriveFolderFiles] = useState<DriveFileSummary[]>([]);
  const [driveFolderUrl, setDriveFolderUrl] = useState<string | undefined>(undefined);
  const [workspaceError, setWorkspaceError] = useState('');
  const [pendingBackupPreview, setPendingBackupPreview] = useState<{
    fileName: string;
    sourceLabel: string;
    parsed: ParsedBackupPayload;
  } | null>(null);
  const [calendarSyncModalOpen, setCalendarSyncModalOpen] = useState(false);

  const backupInputRef = useRef<HTMLInputElement>(null);

  const allCats = useMemo(() => allCatsOf(configs.categorias), [configs.categorias]);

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
    setRuleCat('');
    setRuleKind('');
    setRuleMod('');
    setRuleIgn('');
    setRuleSimp('');
    setRuleTag('');
  };

  const startEditRule = (r: CustomRule) => {
    setEditingRuleId(r.id);
    setRuleKw(r.kw);
    setRuleBank(r.bank);
    setRuleCat(r.cat);
    setRuleKind(r.kind);
    setRuleMod(r.mod);
    setRuleIgn(r.ign);
    setRuleSimp(r.simp);
    setRuleTag(r.tag);
  };

  const cloneRule = (r: CustomRule) => {
    const copy: CustomRule = {
      ...r,
      id: Date.now(),
      kw: `${r.kw} (cópia)`,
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
    if (!ruleKw.trim()) {
      showToast('Informe uma palavra-chave para a regra.');
      return;
    }
    const normalized: CustomRule = normRule(
      {
        id: editingRuleId ?? Date.now(),
        kw: ruleKw.trim(),
        bank: ruleBank.trim(),
        cat: ruleCat,
        kind: ruleKind,
        mod: ruleMod,
        ign: ruleIgn,
        simp: ruleSimp.trim(),
        tag: ruleTag.trim(),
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
    let changed = 0;
    const next = allTransactions.map((r) => {
      const copy = { ...r };
      if (applyRule(copy, configs.regras.rules)) changed++;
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

  // --- Partner Link handler ---
  const handleSavePartner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partnerInput.trim()) return;
    setLinkingPartner(true);
    try {
      await savePartnerLink(partnerInput.trim());
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao vincular Casal.');
    } finally {
      setLinkingPartner(false);
    }
  };

  // --- Backup restore (with explicit confirmation preview modal) ---
  const handleRestoreBackup = async (file: File) => {
    try {
      const parsed = await parseBackupFile(file);
      setPendingBackupPreview({
        fileName: file.name,
        sourceLabel: 'Arquivo JSON local',
        parsed,
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao ler backup JSON.');
    } finally {
      if (backupInputRef.current) backupInputRef.current.value = '';
    }
  };

  // --- Google Drive Backup / Export / Restore ---
  const requireDriveToken = async (): Promise<string | null> => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setWorkspaceError('Sem conexão com a internet para acessar o Google Drive.');
      return null;
    }
    let token = getWorkspaceAccessToken();
    if (!token || !isGoogleConnected) {
      const ok = await connectGoogleWorkspace();
      if (!ok) return null;
      token = getWorkspaceAccessToken();
    }
    setWorkspaceError('');
    return token;
  };

  const handleDriveErr = (err: unknown, fallback: string) => {
    if (err instanceof GoogleWorkspaceAuthExpiredError) {
      handleGoogleAuthExpired();
      setWorkspaceError(err.message);
    } else {
      const msg =
        err instanceof GoogleWorkspaceApiError || err instanceof Error ? err.message : fallback;
      setWorkspaceError(msg);
      showToast(msg);
    }
  };

  const handleBackupToDrive = async () => {
    const token = await requireDriveToken();
    if (!token) return;
    setDriveBusy('backup');
    try {
      const { folder, file, uploadedAt } = await uploadFinanceBackupToDrive(token, {
        rows: allTransactions,
        configs,
        theme,
        knownFolderId: configs.interface.workspaceMeta?.driveFolderId,
      });
      if (folder.webViewLink) setDriveFolderUrl(sanitizeExternalUrl(folder.webViewLink));
      updateConfig('interface', {
        ...configs.interface,
        workspaceMeta: {
          ...(configs.interface.workspaceMeta ?? {}),
          driveFolderId: folder.id,
          driveFolderName: folder.name || FINANCE_DRIVE_FOLDER_NAME,
          lastDriveBackupAt: uploadedAt,
          lastDriveBackupFileId: file.id,
          lastDriveBackupName: file.name,
        },
      });
      setDriveFolderFiles((prev) => [file, ...prev.filter((f) => f.id !== file.id)].slice(0, 12));
      showToast(`Backup salvo em "${FINANCE_DRIVE_FOLDER_NAME}" no Google Drive.`);
    } catch (err) {
      handleDriveErr(err, 'Não foi possível salvar o backup no Google Drive.');
    } finally {
      setDriveBusy(null);
    }
  };

  const handleExportReportToDrive = async (format: 'csv' | 'xlsx') => {
    if (!allTransactions.length) {
      showToast('Não há lançamentos para exportar ao Drive.');
      return;
    }
    const token = await requireDriveToken();
    if (!token) return;
    setDriveBusy(`report-${format}`);
    try {
      const { folder, file } = await uploadFinanceReportToDrive(token, {
        rows: allTransactions,
        format,
        knownFolderId: configs.interface.workspaceMeta?.driveFolderId,
      });
      if (folder.webViewLink) setDriveFolderUrl(sanitizeExternalUrl(folder.webViewLink));
      updateConfig('interface', {
        ...configs.interface,
        workspaceMeta: {
          ...(configs.interface.workspaceMeta ?? {}),
          driveFolderId: folder.id,
          driveFolderName: folder.name || FINANCE_DRIVE_FOLDER_NAME,
        },
      });
      setDriveFolderFiles((prev) => [file, ...prev.filter((f) => f.id !== file.id)].slice(0, 12));
      showToast(`Relatório ${format.toUpperCase()} salvo no Google Drive (${file.name}).`);
    } catch (err) {
      handleDriveErr(err, `Não foi possível enviar o relatório ${format.toUpperCase()}.`);
    } finally {
      setDriveBusy(null);
    }
  };

  const handleLoadDriveBackupsList = async () => {
    const token = await requireDriveToken();
    if (!token) return;
    setDriveBusy('list');
    try {
      const { folder, files } = await listFinanceDriveFolderFiles(
        token,
        configs.interface.workspaceMeta?.driveFolderId
      );
      if (folder.webViewLink) setDriveFolderUrl(sanitizeExternalUrl(folder.webViewLink));
      setDriveFolderFiles(files);
      updateConfig('interface', {
        ...configs.interface,
        workspaceMeta: {
          ...(configs.interface.workspaceMeta ?? {}),
          driveFolderId: folder.id,
          driveFolderName: folder.name || FINANCE_DRIVE_FOLDER_NAME,
        },
      });
    } catch (err) {
      handleDriveErr(err, 'Não foi possível listar a pasta no Google Drive.');
    } finally {
      setDriveBusy(null);
    }
  };

  const handleRestoreFromDriveFile = async (file: { id: string; name: string; mimeType: string }) => {
    const token = await requireDriveToken();
    if (!token) return;
    setDriveBusy(`restore-${file.id}`);
    try {
      const downloaded = await downloadGoogleDriveFile(token, file.id, file.mimeType, file.name);
      const text = new TextDecoder('utf-8').decode(downloaded.buffer);
      const parsed = parseBackupText(text);
      setPendingBackupPreview({
        fileName: downloaded.resolvedName,
        sourceLabel: 'Google Drive',
        parsed,
      });
    } catch (err) {
      handleDriveErr(err, 'Não foi possível abrir este arquivo JSON do Drive.');
    } finally {
      setDriveBusy(null);
    }
  };

  const handlePickDriveBackup = async () => {
    const token = await requireDriveToken();
    if (!token) return;
    setDriveBusy('picker');
    try {
      const picked = await openGoogleDrivePicker(token, {
        multiselect: false,
        selectFolders: false,
        mimeTypes: ['application/json', 'text/plain'],
      });
      if (!picked.length) return;
      await handleRestoreFromDriveFile(picked[0]);
    } catch (err) {
      handleDriveErr(err, 'Não foi possível selecionar o arquivo no Google Drive.');
    } finally {
      setDriveBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="seg">
        <button type="button" aria-pressed={subTab === 'cats'} onClick={() => setSubTab('cats')}>
          Categorias
        </button>
        <button type="button" aria-pressed={subTab === 'rules'} onClick={() => setSubTab('rules')}>
          Regras ({configs.regras.rules.length})
        </button>
        <button type="button" aria-pressed={subTab === 'banks'} onClick={() => setSubTab('banks')}>
          Bancos ({configs.formatos.formats.length})
        </button>
        <button type="button" aria-pressed={subTab === 'geral'} onClick={() => setSubTab('geral')}>
          Geral e Conta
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
          <form onSubmit={saveRule} className="card grid grid-cols-1 gap-2.5 sm:grid-cols-12 sm:items-end">
            <label className="text-xs font-medium text-[var(--muted)] sm:col-span-3">
              Palavra-chave
              <input
                type="text"
                value={ruleKw}
                onChange={(e) => setRuleKw(e.target.value)}
                placeholder="Ex: ifood"
                className="pf-input mt-1 w-full"
              />
            </label>
            <label className="text-xs font-medium text-[var(--muted)] sm:col-span-2">
              Banco (opcional)
              <input
                type="text"
                value={ruleBank}
                onChange={(e) => setRuleBank(e.target.value)}
                placeholder="Nubank"
                className="pf-input mt-1 w-full"
              />
            </label>
            <label className="text-xs font-medium text-[var(--muted)] sm:col-span-3">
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

            <label className="text-xs font-medium text-[var(--muted)] sm:col-span-3">
              Modalidade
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
            <label className="text-xs font-medium text-[var(--muted)] sm:col-span-4">
              Simplificar descrição
              <input
                type="text"
                value={ruleSimp}
                onChange={(e) => setRuleSimp(e.target.value)}
                placeholder="Ex: iFood"
                className="pf-input mt-1 w-full"
              />
            </label>
            <label className="text-xs font-medium text-[var(--muted)] sm:col-span-3">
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
              <button type="submit" className="btn btn-primary flex-1">
                {editingRuleId !== null ? <Check size={14} /> : <Plus size={14} />}
                <span>{editingRuleId !== null ? 'Salvar' : 'Criar'}</span>
              </button>
              {editingRuleId !== null && (
                <button
                  type="button"
                  onClick={resetRuleForm}
                  className="btn btn-secondary !px-2.5"
                  aria-label="Cancelar edição"
                >
                  <X size={14} />
                </button>
              )}
            </div>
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
              {configs.regras.rules.map((r) => (
                <div
                  key={r.id}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border px-3 py-2 text-xs ${
                    editingRuleId === r.id
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)]/40'
                      : 'border-[var(--border)] bg-[var(--surface-subtle)]'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-tabular font-semibold text-[var(--accent)]">
                      "{r.kw}"
                    </span>
                    {r.bank && <span className="tag">{r.bank}</span>}
                    {r.cat && <span className="bdg on">{r.cat}</span>}
                    {r.kind && <span className="tag">{r.kind}</span>}
                    {r.mod && <span className="tag">{r.mod}</span>}
                    {r.ign === 'sim' && <span className="bdg warn">Ignorar</span>}
                    {r.simp && <span className="text-[var(--muted)]">→ {r.simp}</span>}
                    {r.tag && <span className="tag">{r.tag}</span>}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => startEditRule(r)}
                      className="icon-square-btn icon-square-btn--xs"
                      title="Editar regra"
                      aria-label={`Editar regra ${r.kw}`}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => cloneRule(r)}
                      className="icon-square-btn icon-square-btn--xs"
                      title="Duplicar regra"
                      aria-label={`Duplicar regra ${r.kw}`}
                    >
                      <Copy size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteRule(r.id)}
                      className="icon-square-btn icon-square-btn--xs hover:text-[var(--status-alert)]"
                      title="Remover regra"
                      aria-label={`Remover regra ${r.kw}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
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
                              onChange={(e) => setBankDraft({ ...bankDraft, cValor: e.target.value })}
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

      {subTab === 'geral' && (
        <div className="space-y-4">
          {/* Tema & Preferências */}
          <div className="card space-y-3">
            <h3 className="!m-0 !text-base">Aparência e Preferências</h3>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium">Tema da interface</div>
                <div className="text-xs text-[var(--muted)]">
                  Sincronizado com sua preferência local
                </div>
              </div>
              <div className="seg">
                {(
                  [
                    { id: 'light', label: 'Claro' },
                    { id: 'dark', label: 'Escuro' },
                    { id: 'auto', label: 'Sistema' },
                  ] as Array<{ id: ThemePreference; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={theme === opt.id}
                    onClick={() => setTheme(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
              <div>
                <div className="text-sm font-medium">Modo de dicas</div>
                <div className="text-xs text-[var(--muted)]">
                  Sincronizado com o Anotaí · orientações contextuais discretas no painel
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {allFinanceTipsCount > visibleFinanceTips.length && (
                  <button
                    type="button"
                    onClick={restoreFinanceTips}
                    className="btn btn-secondary btn--sm"
                  >
                    <RotateCcw size={13} />
                    <span>Reexibir dicas</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={toggleShowTips}
                  aria-pressed={showTips}
                  className="btn btn-secondary btn--sm"
                >
                  {showTips ? 'Ativado' : 'Ativar dicas'}
                </button>
              </div>
            </div>
          </div>

          {/* Chave da API Gemini (Client-Side + Sincronização Cifrada no Cofre) */}
          <div id="finance-settings-ia" className="card space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound size={16} className="text-[var(--accent)]" />
                <h3 className="!m-0 !text-base">Inteligência Artificial (Chave da API Gemini)</h3>
              </div>
              <span
                className={`font-mono-tabular text-xs font-medium ${
                  geminiKey.configured ? 'text-[var(--status-ok)]' : 'text-[var(--muted)]'
                }`}
              >
                {geminiKey.source === 'device'
                  ? `Ativa (${geminiKey.maskedKey})`
                  : geminiKey.source === 'env'
                    ? 'Ativa (ambiente)'
                    : encryptedGeminiKeyConfigured
                      ? 'Cifrada na nuvem'
                      : 'Não configurada'}
              </span>
            </div>
            <p className="text-xs text-[var(--muted)]">
              Usada no Lançamento Rápido com IA e no Assistente Financeiro diretamente do seu navegador. Com o cofre desbloqueado, a chave é cifrada (AES-256-GCM) e sincronizada na sua conta{role === 'admin' ? ', integrada com Configurações → IA do Anotaí' : ''}.
            </p>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (savingGemini) return;
                setSavingGemini(true);
                try {
                  const trimmed = geminiDraft.trim();
                  if (!trimmed) {
                    geminiKey.removeKey();
                    await syncEncryptedGeminiKey(null);
                    showToast('Chave da API Gemini removida deste dispositivo e da nuvem.');
                    return;
                  }
                  geminiKey.saveKey(trimmed);
                  const syncStatus = await syncEncryptedGeminiKey(trimmed);
                  if (syncStatus === 'cloud_encrypted') {
                    showToast('Chave salva e cifrada no cofre (AES-256-GCM) para sincronização.');
                  } else {
                    showToast(
                      vaultConfigured
                        ? 'Chave salva localmente. Desbloqueie o cofre para sincronizar na nuvem.'
                        : 'Chave salva localmente. Ative o cofre para sincronizar entre dispositivos.'
                    );
                  }
                } finally {
                  setSavingGemini(false);
                }
              }}
              className="flex flex-col gap-2 sm:flex-row sm:items-center"
            >
              <div className="relative min-w-0 flex-1">
                <label htmlFor="finance-gemini-api-key-input" className="sr-only">
                  Chave da API Gemini
                </label>
                <input
                  id="finance-gemini-api-key-input"
                  type={showGeminiKey ? 'text' : 'password'}
                  value={geminiDraft}
                  onChange={(e) => setGeminiDraft(e.target.value)}
                  placeholder="Cole sua chave do Google AI Studio (AIza...)"
                  autoComplete="off"
                  spellCheck={false}
                  className="pf-input w-full pr-10 font-mono-tabular"
                />
                <button
                  type="button"
                  onClick={() => setShowGeminiKey((v) => !v)}
                  aria-label={showGeminiKey ? 'Ocultar chave da API' : 'Mostrar chave da API'}
                  className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] md:right-1.5 md:h-8 md:w-8"
                >
                  {showGeminiKey ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                  type="submit"
                  disabled={savingGemini || geminiDraft.trim() === geminiKey.deviceKey || !geminiDraft.trim()}
                  className="btn btn-primary btn--sm min-h-[44px] sm:min-h-[36px]"
                >
                  <span>{savingGemini ? 'Salvando...' : 'Salvar chave'}</span>
                </button>
                {geminiKey.deviceKey && (
                  <button
                    type="button"
                    disabled={savingGemini}
                    onClick={async () => {
                      if (savingGemini) return;
                      setSavingGemini(true);
                      try {
                        geminiKey.removeKey();
                        setGeminiDraft('');
                        await syncEncryptedGeminiKey(null);
                        showToast('Chave da API Gemini removida deste dispositivo e da nuvem.');
                      } finally {
                        setSavingGemini(false);
                      }
                    }}
                    className="btn btn-secondary btn--sm min-h-[44px] sm:min-h-[36px]"
                  >
                    <span>Remover chave</span>
                  </button>
                )}
              </div>
            </form>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2.5 text-xs">
              <div className="flex items-start gap-2">
                {vaultConfigured && isVaultUnlocked ? (
                  <ShieldCheck size={14} className="mt-0.5 shrink-0 text-[var(--status-ok)]" />
                ) : (
                  <Lock size={14} className="mt-0.5 shrink-0 text-[var(--muted)]" />
                )}
                <span className="leading-relaxed text-[var(--muted)]">
                  {!vaultConfigured
                    ? 'Ative o cofre criptográfico (AES-256-GCM) para sincronizar sua chave Gemini entre dispositivos.'
                    : !isVaultUnlocked
                      ? encryptedGeminiKeyConfigured && !geminiKey.deviceKey
                        ? 'Existe uma chave Gemini cifrada na sua conta. Desbloqueie o cofre para importá-la neste dispositivo.'
                        : 'Cofre trancado. Desbloqueie para sincronizar ou atualizar a chave cifrada na nuvem.'
                      : encryptedGeminiKeyConfigured
                        ? 'Sincronização cifrada ativa (AES-256-GCM) via cofre para sua conta.'
                        : 'Cofre desbloqueado. Ao salvar sua chave, ela será cifrada e sincronizada automaticamente.'}
                </span>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {!vaultConfigured ? (
                  <button
                    type="button"
                    onClick={() => openVaultModal('setup')}
                    className="btn btn-secondary btn--sm min-h-[44px] sm:min-h-[34px]"
                  >
                    <Lock size={13} />
                    <span>Ativar cofre para sincronizar</span>
                  </button>
                ) : !isVaultUnlocked ? (
                  <button
                    type="button"
                    onClick={() => openVaultModal('unlock')}
                    className="btn btn-secondary btn--sm min-h-[44px] sm:min-h-[34px]"
                  >
                    <Unlock size={13} />
                    <span>
                      {encryptedGeminiKeyConfigured && !geminiKey.deviceKey
                        ? 'Desbloquear cofre e importar chave'
                        : 'Desbloquear cofre para sincronizar'}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void lockVault('Cofre trancado nesta sessão.')}
                    className="btn btn-secondary btn--sm min-h-[44px] sm:min-h-[34px]"
                  >
                    <Lock size={13} />
                    <span>Trancar cofre</span>
                  </button>
                )}
              </div>
            </div>

            <p className="text-[11px] text-[var(--muted)]">
              Obtenha sua chave em{' '}
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-[var(--accent)] underline-offset-4 hover:underline"
              >
                Google AI Studio
              </a>
              .
            </p>
          </div>

          {/* Conta & Armazenamento Local-First */}
          <div className="card space-y-3">
            <h3 className="!m-0 !text-base">Conta e Persistência Local-First</h3>
            <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
              <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
                <div className="text-[var(--muted)]">Usuário autenticado</div>
                <div className="mt-0.5 font-semibold text-sm">{user.displayName}</div>
                <div className="text-[var(--muted)] font-mono-tabular break-all">
                  {user.email || user.uid}
                </div>
              </div>
              <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
                <div className="text-[var(--muted)]">Banco IndexedDB ativo</div>
                <div className="mt-0.5 font-mono-tabular font-semibold text-sm break-all">
                  {dbName}
                </div>
                <div className="text-[var(--muted)]">
                  {isTestMode
                    ? 'Modo Sandbox ativo (100% isolado do Firestore)'
                    : 'Sincronização em segundo plano com Firestore'}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isTestMode && (
                <button
                  type="button"
                  onClick={() => void connectGoogleAccount()}
                  className="btn btn-primary btn--sm"
                >
                  <LogIn size={14} />
                  <span>Conectar Conta Google (Modo Produção)</span>
                </button>
              )}
              {!isTestMode && (
                <button
                  type="button"
                  onClick={() => void syncNow()}
                  className="btn btn-secondary btn--sm"
                >
                  <RefreshCw size={14} />
                  <span>Sincronizar com Firestore</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void signOut()}
                className="btn btn-secondary btn--sm"
              >
                <LogOut size={14} />
                <span>Encerrar sessão</span>
              </button>
            </div>

            {realRole === 'admin' && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3 text-xs">
                <div className="flex items-center gap-2 text-[var(--muted)]">
                  <FlaskConical size={14} className="text-[var(--accent)]" />
                  <span>Alternar ambiente (Admin):</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => switchTestMode(!isTestMode)}
                    className="btn btn-secondary btn--sm"
                  >
                    {isTestMode ? 'Sair do Modo de Teste' : 'Entrar em Modo Sandbox'}
                  </button>
                  {role === 'admin' ? (
                    <button
                      type="button"
                      onClick={() => setPreviewRoleOverride('finance_only')}
                      className="btn btn-secondary btn--sm"
                    >
                      Simular perfil Finance Only
                    </button>
                  ) : (
                    previewRoleOverride === 'finance_only' && (
                      <button
                        type="button"
                        onClick={() => setPreviewRoleOverride(null)}
                        className="btn btn-primary btn--sm"
                      >
                        Voltar ao perfil Admin
                      </button>
                    )
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Vínculo de Casal */}
          <div className="card space-y-3">
            <div className="flex items-center gap-2">
              <Users size={16} className="text-[var(--accent)]" />
              <h3 className="!m-0 !text-base">Compartilhamento Pontual (Casal)</h3>
            </div>
            <p className="text-xs text-[var(--muted)]">
              O painel opera sobre a sua base individual (<code className="font-mono-tabular">users/{user.uid}/financeiro</code>). Quando você vincular o e-mail ou UID cadastrado do Casal, poderá enviar lançamentos específicos divididos 50/50 (ou com valores editáveis) para validação.
            </p>

            {partnerLink ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2.5 text-xs">
                <div>
                  <div className="font-semibold text-sm">{partnerLink.partnerName}</div>
                  <div className="font-mono-tabular text-[var(--muted)]">
                    {partnerLink.partnerEmail || partnerLink.partnerUid}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void clearPartnerLink()}
                  className="btn btn-secondary btn--sm"
                >
                  <Unlink size={13} />
                  <span>Desvincular</span>
                </button>
              </div>
            ) : (
              <form onSubmit={(e) => void handleSavePartner(e)} className="flex flex-wrap items-end gap-2">
                <label className="flex-1 min-w-[210px] text-xs font-medium text-[var(--muted)]">
                  E-mail ou UID do Casal
                  <input
                    type="text"
                    value={partnerInput}
                    onChange={(e) => setPartnerInput(e.target.value)}
                    placeholder="casal@exemplo.com ou UID"
                    className="pf-input mt-1 w-full"
                  />
                </label>
                <button
                  type="submit"
                  disabled={linkingPartner || !partnerInput.trim()}
                  className="btn btn-primary btn--sm"
                >
                  <Users size={13} />
                  <span>{linkingPartner ? 'Vinculando...' : 'Vincular Casal'}</span>
                </button>
              </form>
            )}
          </div>

          {/* Google Workspace (Drive & Calendar) */}
          <div className="card space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <HardDrive size={16} className="text-[var(--accent)]" />
                <div>
                  <h3 className="!m-0 !text-base">Google Workspace (Drive e Agenda)</h3>
                  <p className="text-xs text-[var(--muted)]">
                    Conecte sua própria conta Google para salvar backups em &ldquo;{FINANCE_DRIVE_FOLDER_NAME}&rdquo;, importar extratos ou sincronizar vencimentos no Calendar.
                  </p>
                </div>
              </div>
              {isGoogleConnected && googleUser ? (
                <button
                  type="button"
                  onClick={() => void disconnectGoogleWorkspace()}
                  className="btn btn-secondary btn--sm"
                >
                  <LogOut size={13} />
                  <span>Desconectar Google</span>
                </button>
              ) : !hasWorkspaceSession || silentRefreshBlocked ? (
                <button
                  type="button"
                  disabled={googleAuthLoading}
                  onClick={() => void connectGoogleWorkspace()}
                  className="btn btn-primary btn--sm"
                >
                  {googleAuthLoading ? <Loader2 size={13} className="animate-spin" /> : <LogIn size={13} />}
                  <span>{hasWorkspaceSession ? 'Reconectar Google' : 'Conectar Google'}</span>
                </button>
              ) : (
                <span className="btn btn-secondary btn--sm opacity-75">
                  <Loader2 size={13} className={silentRefreshLoading ? 'animate-spin' : ''} />
                  <span>{silentRefreshLoading ? 'Renovando sessão...' : 'Sessão em espera'}</span>
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-xs">
              {isGoogleConnected && googleUser ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--status-ok)]">
                  <ShieldCheck size={14} />
                  <span>
                    Conectado como {googleUser.email || googleUser.displayName} · sessão contínua com renovação automática
                  </span>
                </span>
              ) : (
                <span className="text-[var(--muted)]">
                  {hasWorkspaceSession && silentRefreshBlocked
                    ? `O navegador bloqueou a renovação automática (${googleRememberedEmail || 'conta Google'}). Reconecte manualmente.`
                    : hasWorkspaceSession && googleRememberedEmail
                      ? `Renovação automática pendente (${googleRememberedEmail}).`
                      : 'Nenhuma conta Google conectada nesta aba.'}
                </span>
              )}
              {configs.interface.workspaceMeta?.lastDriveBackupAt && (
                <span className="font-mono-tabular text-[11px] text-[var(--muted)] tabular-nums">
                  Último backup Drive:{' '}
                  {dmy(configs.interface.workspaceMeta.lastDriveBackupAt.slice(0, 10))}
                </span>
              )}
            </div>

            {workspaceError && (
              <div className="rounded-[var(--radius-md)] border border-[var(--status-alert)] bg-[var(--status-alert-soft)] px-3 py-2 text-xs text-[var(--status-alert)]">
                {workspaceError}
              </div>
            )}

            <GoogleCalendarSelector
              title="Agendas sincronizadas (Google Calendar)"
              description="Marque as agendas da sua conta que o Financeiro deve consultar ao importar eventos com valores (R$)."
            />

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={driveBusy !== null}
                onClick={() => void handleBackupToDrive()}
                className="btn btn-secondary btn--sm"
              >
                {driveBusy === 'backup' ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                <span>Salvar Backup JSON no Drive</span>
              </button>
              <button
                type="button"
                disabled={driveBusy !== null}
                onClick={() => void handleExportReportToDrive('xlsx')}
                className="btn btn-secondary btn--sm"
              >
                {driveBusy === 'report-xlsx' ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <FileSpreadsheet size={14} />
                )}
                <span>Enviar Excel (.xlsx) ao Drive</span>
              </button>
              <button
                type="button"
                disabled={driveBusy !== null}
                onClick={() => void handleExportReportToDrive('csv')}
                className="btn btn-secondary btn--sm"
              >
                <Download size={14} />
                <span>Enviar CSV ao Drive</span>
              </button>
              <button
                type="button"
                disabled={driveBusy !== null}
                onClick={() => void handlePickDriveBackup()}
                className="btn btn-secondary btn--sm"
              >
                <HardDrive size={14} />
                <span>Restaurar Backup do Drive</span>
              </button>
              <button
                type="button"
                onClick={() => setCalendarSyncModalOpen(true)}
                className="btn btn-secondary btn--sm"
              >
                <Calendar size={14} />
                <span>Sincronizar vencimentos no Calendar</span>
              </button>
              <button
                type="button"
                disabled={driveBusy !== null}
                onClick={() => void handleLoadDriveBackupsList()}
                className="btn btn-secondary btn--sm"
              >
                <RefreshCw size={13} className={driveBusy === 'list' ? 'animate-spin' : ''} />
                <span>Listar backups da pasta</span>
              </button>
            </div>

            {driveFolderFiles.length > 0 && (
              <div className="space-y-1.5 border-t border-[var(--border)] pt-2.5">
                <div className="flex items-center justify-between text-xs font-medium text-[var(--muted)]">
                  <span>Arquivos recentes em &ldquo;{FINANCE_DRIVE_FOLDER_NAME}&rdquo;</span>
                  {driveFolderUrl && (
                    <a
                      href={driveFolderUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
                    >
                      <span>Abrir pasta</span>
                      <ExternalLink size={12} />
                    </a>
                  )}
                </div>
                <div className="space-y-1">
                  {driveFolderFiles.map((df) => {
                    const isJson =
                      df.name.toLowerCase().endsWith('.json') ||
                      df.mimeType === 'application/json';
                    const safeLink = sanitizeExternalUrl(df.webViewLink);
                    return (
                      <div
                        key={df.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1.5 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-medium">{df.name}</div>
                          {df.modifiedTime && (
                            <div className="font-mono-tabular text-[11px] text-[var(--muted)] tabular-nums">
                              Modificado em {dmy(df.modifiedTime.slice(0, 10))}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {isJson && (
                            <button
                              type="button"
                              disabled={driveBusy === `restore-${df.id}`}
                              onClick={() => void handleRestoreFromDriveFile(df)}
                              className="btn btn-secondary btn--xs"
                            >
                              {driveBusy === `restore-${df.id}` ? 'Abrindo...' : 'Pré-visualizar'}
                            </button>
                          )}
                          {safeLink && (
                            <a
                              href={safeLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="icon-square-btn icon-square-btn--xs"
                              aria-label={`Abrir ${df.name} no Google Drive`}
                            >
                              <ExternalLink size={13} />
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Backup e Manutenção */}
          <div className="card space-y-3">
            <h3 className="!m-0 !text-base">Backup Local e Manutenção</h3>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  exportBackupJson(allTransactions, configs, theme);
                  showToast('Backup JSON baixado.');
                }}
                className="btn btn-secondary btn--sm"
              >
                <Download size={14} />
                <span>Baixar Backup JSON</span>
              </button>
              <button
                type="button"
                onClick={() => backupInputRef.current?.click()}
                className="btn btn-secondary btn--sm"
              >
                <Upload size={14} />
                <span>Restaurar Backup JSON</span>
              </button>
              <input
                ref={backupInputRef}
                type="file"
                accept=".json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleRestoreBackup(f);
                }}
              />
              {isTestMode ? (
                <button
                  type="button"
                  onClick={() => void resetSandboxData()}
                  className="btn btn-secondary btn--sm"
                >
                  <RotateCcw size={14} />
                  <span>Restaurar dados Sandbox</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void clearLocalCache()}
                  className="btn btn-danger btn--sm"
                >
                  <Trash2 size={14} />
                  <span>Zerar IndexedDB Local</span>
                </button>
              )}
            </div>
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

      {pendingBackupPreview && (
        <DriveBackupPreviewModal
          fileName={pendingBackupPreview.fileName}
          sourceLabel={pendingBackupPreview.sourceLabel}
          parsed={pendingBackupPreview.parsed}
          existingTransactions={allTransactions}
          onApply={(mode) => {
            const res = applyBackupPayload(pendingBackupPreview.parsed, mode);
            setPendingBackupPreview(null);
            showToast(
              mode === 'merge'
                ? `${res.addedCount} lançamento(s) novo(s) mesclado(s).`
                : `Backup restaurado com ${res.totalCount} lançamento(s).`
            );
          }}
          onClose={() => setPendingBackupPreview(null)}
        />
      )}

      {calendarSyncModalOpen && (
        <CalendarBillingSyncModal onClose={() => setCalendarSyncModalOpen(false)} />
      )}
    </div>
  );
};

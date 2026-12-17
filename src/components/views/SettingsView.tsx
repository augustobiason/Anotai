import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Bell,
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  Copy,
  Cpu,
  Database,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FlaskConical,
  GitCompareArrows,
  KeyRound,
  Keyboard,
  Lightbulb,
  Loader2,
  Lock,
  LogOut,
  MessageSquareText,
  Monitor,
  Moon,
  Plug,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Trash2,
  Unlink,
  Unlock,
  Upload,
  Users,
  Wallet,
} from 'lucide-react';
import { useGeminiKeyStatus } from '../../hooks/useGeminiKeyStatus';
import { testGeminiApiKey } from '../../services/aiClient';
import {
  DEFAULT_GEMINI_MODEL_PRIORITY,
  GEMINI_MODEL_CATALOG,
  GEMINI_MODEL_PRIORITY_CHANGED_EVENT,
  getGeminiModelPriority,
  resetGeminiModelPriority,
  saveGeminiModelPriority,
} from '../../services/geminiKey';
import { CONTEXTUAL_TIPS } from '../../utils/tips';
import { useAuth } from '../../context/AuthContext';
import { useAnotai, type MergeBackupSummary } from '../../context/AnotaiContext';
import { useCloudSync } from '../../context/CloudSyncContext';
import { localRepo } from '../../db/indexedDb';
import {
  listUserProfilesForAdmin,
  lookupUserProfileByUid,
  updateUserRoleAsAdmin,
} from '../../services/financeService';
import {
  PARTNER_LINK_CHANGED_EVENT,
  clearOrResetFinanceStandalone,
  exportFinanceBackupStandalone,
  linkPartnerAccountStandalone,
  loadFinanceStoreSummary,
  restoreFinanceBackupStandalone,
  syncFinanceStandalone,
  unlinkPartnerAccountStandalone,
  type FinanceStoreSummary,
} from '../../modules/financeiro/services/unifiedFinanceSync';
import type { PartnerLink } from '../../modules/financeiro/types/finance';
import { POSTGRES_SCHEMA_SQL } from '../../data/postgresSchemaSql';
import type {
  AiAutonomyLevel,
  AnotaiBackupPayload,
  ModuleId,
  RecordType,
  ThemePreference,
  UserProfileDoc,
  UserRole,
} from '../../types/anotai';
import {
  DEFAULT_PARTNER_MODULES,
  PARTNER_ASSIGNABLE_MODULES,
  SANDBOX_TEST_UID,
  toAppPath,
} from '../../utils/rbac';
import {
  AI_AUTONOMY_LABELS,
  EPISTEMIC_LABELS,
  RECORD_TYPE_LABELS,
  SELECTABLE_RECORD_TYPES,
} from '../../types/anotai';
import { CONFLICT_FIELD_LABELS } from '../../utils/conflicts';
import { exportRecordsToCsv, exportRecordsToMarkdown } from '../../utils/domain';
import { downloadTextFile, formatDateTime, formatShortDate } from '../../utils/format';
import { ConfirmDialog } from '../ConfirmDialog';
import { PWAInstallButton } from '../PWAInstallButton';

export type SettingsTabId = 'geral' | 'ia' | 'dados' | 'acesso';

const SETTINGS_TABS: Array<{
  id: SettingsTabId;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  { id: 'geral', label: 'Geral & Aparência', icon: SlidersHorizontal },
  { id: 'ia', label: 'Inteligência Artificial', icon: Cpu },
  { id: 'dados', label: 'Sincronização & Dados', icon: Database },
  { id: 'acesso', label: 'Acesso & Casal', icon: Users },
];

const KEYBOARD_SHORTCUTS: Array<{ keys: string; description: string }> = [
  { keys: 'Ctrl / Cmd + K', description: 'Abrir busca global e comandos rápidos' },
  { keys: 'N', description: 'Abrir captura rápida (quando fora de campos de texto)' },
  { keys: 'Ctrl / Cmd + Enter', description: 'Salvar formulário ou captura rápida' },
  { keys: 'Esc', description: 'Fechar modais, gavetas ou menus abertos' },
];

function readTabFromLocation(): SettingsTabId | null {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get('tab');
  if (raw === 'geral' || raw === 'ia' || raw === 'dados' || raw === 'acesso') {
    return raw;
  }
  return null;
}

function parseBackupFileText(raw: string): AnotaiBackupPayload | null {
  const parsed = JSON.parse(raw) as Partial<AnotaiBackupPayload>;
  if (
    parsed.app !== 'Anotai' ||
    !Array.isArray(parsed.areas) ||
    !Array.isArray(parsed.projects) ||
    !Array.isArray(parsed.records)
  ) {
    return null;
  }
  const version: 1 | 2 | 3 | 4 | 5 | 6 =
    parsed.schemaVersion === 6
      ? 6
      : parsed.schemaVersion === 5
        ? 5
        : parsed.schemaVersion === 4
          ? 4
          : parsed.schemaVersion === 3
            ? 3
            : parsed.schemaVersion === 2
              ? 2
              : 1;
  return {
    schemaVersion: version,
    app: 'Anotai',
    exportedAt: parsed.exportedAt ?? new Date().toISOString(),
    deviceId: typeof parsed.deviceId === 'string' ? parsed.deviceId : undefined,
    deviceLabel: typeof parsed.deviceLabel === 'string' ? parsed.deviceLabel : undefined,
    includesDecryptedSensitive: Boolean(parsed.includesDecryptedSensitive),
    vaultMetadata: parsed.vaultMetadata !== undefined ? parsed.vaultMetadata : undefined,
    areas: parsed.areas,
    objectives: Array.isArray(parsed.objectives) ? parsed.objectives : undefined,
    projects: parsed.projects,
    milestones: Array.isArray(parsed.milestones) ? parsed.milestones : undefined,
    records: parsed.records,
    versions: Array.isArray(parsed.versions) ? parsed.versions : [],
    habits: Array.isArray(parsed.habits) ? parsed.habits : undefined,
    habitLogs: Array.isArray(parsed.habitLogs) ? parsed.habitLogs : undefined,
    rules: Array.isArray(parsed.rules) ? parsed.rules : [],
    externalRefs: Array.isArray(parsed.externalRefs) ? parsed.externalRefs : undefined,
    radarItems: Array.isArray(parsed.radarItems) ? parsed.radarItems : undefined,
    reviews: Array.isArray(parsed.reviews) ? parsed.reviews : undefined,
    financeSnapshots: Array.isArray(parsed.financeSnapshots)
      ? parsed.financeSnapshots
      : undefined,
    financeHookConfig: parsed.financeHookConfig,
    dashboardConfig: Array.isArray(parsed.dashboardConfig)
      ? parsed.dashboardConfig
      : undefined,
    alertPreferences: parsed.alertPreferences,
  };
}

export function SettingsView() {
  const { user, isAdmin, isTestMode, enterTestMode, exitTestMode } = useAuth();
  const {
    syncing,
    lastSyncedAt,
    lastSyncSummary,
    syncError,
    syncReviewIssues,
    dismissSyncReviewIssue,
    retrySyncIssues,
    autoSyncEnabled,
    setAutoSyncEnabled,
    unencryptedSensitiveCount,
    syncNow,
    signOutSafely,
  } = useCloudSync();
  const {
    theme,
    setTheme,
    areas,
    projects,
    records,
    rules,
    externalRefs,
    radarItems,
    aiAutonomyLevel,
    setAiAutonomyLevel,
    openAiAssistant,
    settingsFocusSection,
    clearSettingsFocusSection,
    isGoogleConnected,
    googleUser,
    openIntegrations,
    syncQueue,
    conflicts,
    setActiveConflictId,
    clearResolvedConflicts,
    clearSyncQueue,
    deviceLabel,
    updateDeviceLabel,
    vaultMetadata,
    vaultConfigured,
    isVaultUnlocked,
    vaultAutoLockMinutes,
    encryptedGeminiKeyConfigured,
    syncEncryptedGeminiKey,
    openVaultModal,
    lockVault,
    updateVaultAutoLock,
    alertPreferences,
    dismissedAlertIds,
    updateAlertPreferences,
    resetDismissedAlerts,
    createRule,
    toggleRule,
    deleteRule,
    buildBackupPayload,
    importBackupPayload,
    mergeBackupPayload,
    resetDemoData,
    notify,
  } = useAnotai();

  const [activeTab, setActiveTab] = useState<SettingsTabId>(() => {
    if (settingsFocusSection) return settingsFocusSection;
    return readTabFromLocation() ?? 'geral';
  });

  const selectTab = useCallback((tab: SettingsTabId) => {
    setActiveTab(tab);
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', toAppPath(`/configuracoes?tab=${tab}`));
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const urlTab = readTabFromLocation();
      if (urlTab) setActiveTab(urlTab);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (!settingsFocusSection) return;
    setActiveTab(settingsFocusSection);
    if (settingsFocusSection === 'ia') {
      const timer = window.setTimeout(() => {
        const sectionEl = document.getElementById('settings-ia');
        sectionEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        const inputEl = document.getElementById('gemini-api-key-input') as HTMLInputElement | null;
        inputEl?.focus();
        clearSettingsFocusSection();
      }, 80);
      return () => window.clearTimeout(timer);
    }
    clearSettingsFocusSection();
  }, [settingsFocusSection, clearSettingsFocusSection]);

  // --- Tab 1: Regras locais & dispositivo ---
  const [ruleName, setRuleName] = useState('');
  const [ruleKeywords, setRuleKeywords] = useState('');
  const [ruleAreaId, setRuleAreaId] = useState('');
  const [ruleProjectId, setRuleProjectId] = useState('');
  const [ruleRecordType, setRuleRecordType] = useState<RecordType | ''>('nota');
  const [ruleTags, setRuleTags] = useState('');
  const [ruleError, setRuleError] = useState('');

  const [deviceDraft, setDeviceDraft] = useState(deviceLabel);
  useEffect(() => {
    setDeviceDraft(deviceLabel);
  }, [deviceLabel]);

  // --- Tab 2: Gemini BYOK & Prioridade de Modelos ---
  const geminiKey = useGeminiKeyStatus(user?.uid);
  const [geminiDraft, setGeminiDraft] = useState(geminiKey.deviceKey);
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [savingGemini, setSavingGemini] = useState(false);
  const [testingGemini, setTestingGemini] = useState(false);
  const [testResult, setTestResult] = useState<{ valid: boolean; message: string } | null>(null);
  const [modelPriority, setModelPriority] = useState<string[]>(() =>
    getGeminiModelPriority(user?.uid)
  );

  useEffect(() => {
    setGeminiDraft(geminiKey.deviceKey);
  }, [geminiKey.deviceKey]);

  useEffect(() => {
    setModelPriority(getGeminiModelPriority(user?.uid));
    const onPriorityChanged = () => setModelPriority(getGeminiModelPriority(user?.uid));
    window.addEventListener(GEMINI_MODEL_PRIORITY_CHANGED_EVENT, onPriorityChanged);
    return () => window.removeEventListener(GEMINI_MODEL_PRIORITY_CHANGED_EVENT, onPriorityChanged);
  }, [user?.uid]);

  const moveModelPriority = (index: number, delta: -1 | 1) => {
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= modelPriority.length) return;
    const copy = [...modelPriority];
    const [item] = copy.splice(index, 1);
    copy.splice(nextIndex, 0, item);
    const saved = saveGeminiModelPriority(copy, user?.uid);
    setModelPriority(saved);
    const meta = GEMINI_MODEL_CATALOG.find((m) => m.id === saved[0]);
    notify(`Modelo principal definido para ${meta?.label ?? saved[0]}.`, 'ok');
  };

  const handleResetModelPriority = () => {
    const reset = resetGeminiModelPriority(user?.uid);
    setModelPriority(reset);
    notify('Ordem de prioridade dos modelos restaurada para o padrão.', 'ok');
  };

  // --- Tab 3: Sync unificado & Dados ---
  const [includeDecryptedJson, setIncludeDecryptedJson] = useState(false);
  useEffect(() => {
    if (!isVaultUnlocked && includeDecryptedJson) {
      setIncludeDecryptedJson(false);
    }
  }, [isVaultUnlocked, includeDecryptedJson]);

  const [showQueue, setShowQueue] = useState(false);
  const [confirmClearQueueOpen, setConfirmClearQueueOpen] = useState(false);
  const [mergeSummary, setMergeSummary] = useState<MergeBackupSummary | null>(null);
  const [showSql, setShowSql] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [importError, setImportError] = useState('');
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  const effectiveStorageUid = isTestMode ? SANDBOX_TEST_UID : user?.uid ?? '';
  const [financeSummary, setFinanceSummary] = useState<FinanceStoreSummary | null>(null);
  const [financeSyncing, setFinanceSyncing] = useState(false);
  const [financeActionMsg, setFinanceActionMsg] = useState('');
  const [confirmFinanceResetOpen, setConfirmFinanceResetOpen] = useState(false);
  const financeRestoreInputRef = useRef<HTMLInputElement>(null);

  // --- Tab 4: Casal ---
  const [partnerLink, setPartnerLink] = useState<PartnerLink | null>(null);
  const [partnerInput, setPartnerInput] = useState('');
  const [linkingPartner, setLinkingPartner] = useState(false);
  const [partnerError, setPartnerError] = useState('');

  const refreshFinanceSummary = useCallback(async () => {
    if (!effectiveStorageUid) {
      setFinanceSummary(null);
      setPartnerLink(null);
      return;
    }
    try {
      const summary = await loadFinanceStoreSummary(effectiveStorageUid, isTestMode);
      setFinanceSummary(summary);
      setPartnerLink(summary.partnerLink);
    } catch {
      // ignore read errors when offline/uninitialized
    }
  }, [effectiveStorageUid, isTestMode]);

  useEffect(() => {
    void refreshFinanceSummary();
    const onPartnerEvent = () => void refreshFinanceSummary();
    window.addEventListener(PARTNER_LINK_CHANGED_EVENT, onPartnerEvent);
    return () => window.removeEventListener(PARTNER_LINK_CHANGED_EVENT, onPartnerEvent);
  }, [refreshFinanceSummary]);

  const sensitiveCount = useMemo(
    () => records.filter((r) => r.privacyLevel === 'sensivel').length,
    [records]
  );
  const encryptedCount = useMemo(
    () => records.filter((r) => r.isEncrypted).length,
    [records]
  );
  const pendingConflicts = useMemo(
    () => conflicts.filter((c) => c.status === 'pendente'),
    [conflicts]
  );
  const resolvedConflicts = useMemo(
    () => conflicts.filter((c) => c.status === 'resolvido'),
    [conflicts]
  );

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const keywords = ruleKeywords
      .split(',')
      .map((k) => k.trim())
      .filter(Boolean);
    if (!ruleName.trim() || keywords.length === 0) {
      setRuleError('Informe um nome e pelo menos uma palavra-chave separada por vírgula.');
      return;
    }
    setRuleError('');
    await createRule({
      name: ruleName,
      keywords,
      enabled: true,
      suggestAreaId: ruleAreaId || null,
      suggestProjectId: ruleProjectId || null,
      suggestFrontName: null,
      suggestRecordType: ruleRecordType || null,
      suggestEpistemicType: null,
      suggestTags: ruleTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    });
    setRuleName('');
    setRuleKeywords('');
    setRuleAreaId('');
    setRuleProjectId('');
    setRuleTags('');
  };

  const handleExportJson = async () => {
    const payload = await buildBackupPayload({
      includeDecryptedSensitive: includeDecryptedJson && isVaultUnlocked,
    });
    const dateStamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(
      `anotai-backup-${dateStamp}.json`,
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8'
    );
    notify(
      payload.includesDecryptedSensitive
        ? 'Backup JSON v6 baixado (com itens sensíveis legíveis).'
        : 'Backup JSON v6 baixado (itens sensíveis mantidos criptografados).',
      'ok'
    );
  };

  const handleExportCsv = () => {
    const dateStamp = new Date().toISOString().slice(0, 10);
    const csv = exportRecordsToCsv(records, areas, projects);
    downloadTextFile(`anotai-biblioteca-${dateStamp}.csv`, csv, 'text/csv;charset=utf-8');
    notify('Biblioteca exportada em CSV.', 'ok');
  };

  const handleExportMarkdown = () => {
    const dateStamp = new Date().toISOString().slice(0, 10);
    const md = exportRecordsToMarkdown(records, areas, projects, formatShortDate(dateStamp));
    downloadTextFile(`anotai-biblioteca-${dateStamp}.md`, md, 'text/markdown;charset=utf-8');
    notify('Biblioteca exportada em Markdown.', 'ok');
  };

  const handleDownloadSql = () => {
    downloadTextFile('anotai-schema-postgresql.sql', POSTGRES_SCHEMA_SQL, 'text/sql;charset=utf-8');
    notify('Script SQL PostgreSQL baixado.', 'ok');
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(POSTGRES_SCHEMA_SQL);
      setCopiedSql(true);
      notify('Script SQL copiado para a área de transferência.', 'ok');
      window.setTimeout(() => setCopiedSql(false), 2000);
    } catch {
      notify('Não foi possível copiar automaticamente. Use o botão Baixar SQL.', 'alert');
    }
  };

  const handleMergeJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    setImportError('');
    setMergeSummary(null);
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = parseBackupFileText(String(reader.result));
        if (!parsed) {
          setImportError('Arquivo JSON incompatível com o formato de backup do Anotaí.');
          return;
        }
        const summary = await mergeBackupPayload(parsed, parsed.deviceLabel || file.name);
        setMergeSummary(summary);
      } catch {
        setImportError('Não foi possível ler o arquivo JSON para mesclagem.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    setImportError('');
    setMergeSummary(null);
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = parseBackupFileText(String(reader.result));
        if (!parsed) {
          setImportError('Arquivo JSON incompatível com o formato de backup do Anotaí.');
          return;
        }
        await importBackupPayload(parsed);
      } catch {
        setImportError('Não foi possível ler o JSON selecionado.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleSyncFinanceNow = async () => {
    if (!user || isTestMode || financeSyncing) return;
    setFinanceSyncing(true);
    setFinanceActionMsg('');
    try {
      const res = await syncFinanceStandalone(
        user.uid,
        user.email,
        user.displayName,
        isTestMode
      );
      setFinanceSummary(res);
      setPartnerLink(res.partnerLink);
      const details =
        res.pushedCount > 0 || res.pulledCount > 0
          ? `${res.pushedCount} enviado(s), ${res.pulledCount} recebido(s)`
          : 'base financeira atualizada';
      setFinanceActionMsg(`Financeiro sincronizado (${details}).`);
      notify(`Painel Financeiro sincronizado (${details}).`, 'ok');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Não foi possível sincronizar o Painel Financeiro.';
      setFinanceActionMsg(msg);
      notify(msg, 'alert');
    } finally {
      setFinanceSyncing(false);
    }
  };

  const handleExportFinanceBackup = async () => {
    if (!effectiveStorageUid) return;
    try {
      const financeTheme = theme === 'system' ? 'auto' : theme;
      const count = await exportFinanceBackupStandalone(
        effectiveStorageUid,
        isTestMode,
        financeTheme
      );
      notify(`Backup JSON do Financeiro exportado (${count} lançamento(s)).`, 'ok');
    } catch {
      notify('Não foi possível exportar o backup financeiro.', 'alert');
    }
  };

  const handleRestoreFinanceBackup = async (file: File) => {
    if (!effectiveStorageUid) return;
    try {
      const res = await restoreFinanceBackupStandalone(effectiveStorageUid, isTestMode, file);
      await refreshFinanceSummary();
      notify(`Backup do Financeiro restaurado (${res.totalCount} lançamento(s)).`, 'ok');
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Arquivo JSON incompatível com o Painel Financeiro.',
        'alert'
      );
    }
  };

  const handleSavePartner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveStorageUid || !partnerInput.trim() || linkingPartner) return;
    setLinkingPartner(true);
    setPartnerError('');
    try {
      const resolved = await linkPartnerAccountStandalone(
        effectiveStorageUid,
        partnerInput.trim(),
        isTestMode
      );
      setPartnerLink(resolved);
      setPartnerInput('');
      await refreshFinanceSummary();
      notify(`Casal vinculado: ${resolved.partnerName}.`, 'ok');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao vincular Casal.';
      setPartnerError(msg);
      notify(msg, 'alert');
    } finally {
      setLinkingPartner(false);
    }
  };

  const handleUnlinkPartner = async () => {
    if (!effectiveStorageUid) return;
    try {
      await unlinkPartnerAccountStandalone(effectiveStorageUid, isTestMode);
      setPartnerLink(null);
      await refreshFinanceSummary();
      notify('Vínculo do Casal removido.', 'neutral');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erro ao desvincular Casal.', 'alert');
    }
  };

  const financePendingCount =
    (financeSummary?.dirtyTxCount ?? 0) +
    (financeSummary?.deletedTxCount ?? 0) +
    (financeSummary?.dirtyConfigsCount ?? 0);

  return (
    <div className="max-w-4xl space-y-6">
      <header>
        <h1 className="font-display text-3xl font-semibold tracking-tight">Configurações</h1>
        <p className="mt-1.5 text-sm leading-relaxed text-[var(--muted)]">
          Preferências globais do Anotaí, inteligência artificial, sincronização unificada e gestão
          de acesso do casal.
        </p>
      </header>

      {/* 4 Abas Principais */}
      <nav
        aria-label="Seções de Configurações"
        className="grid grid-cols-2 gap-1.5 border-b border-[var(--border)] pb-2.5 sm:flex sm:items-center"
      >
        {SETTINGS_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => selectTab(tab.id)}
              aria-pressed={active}
              className={`inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors sm:shrink-0 sm:whitespace-nowrap ${
                active
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                  : 'border-transparent bg-[var(--surface-subtle)] text-[var(--muted)] hover:text-[var(--foreground)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* TAB 1: GERAL & APARÊNCIA */}
      {activeTab === 'geral' && (
        <div className="space-y-8">
          {/* Aparência */}
          <section className="space-y-4">
            <div>
              <h2 className="font-display text-lg font-semibold">Aparência</h2>
              <p className="mt-0.5 text-xs text-[var(--muted)]">
                Paleta editorial quente sincronizada em todo o Anotaí e no Painel Financeiro.
              </p>
            </div>
            <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-[var(--surface-subtle)] p-1">
              {(
                [
                  { id: 'light', label: 'Claro', icon: Sun },
                  { id: 'dark', label: 'Escuro', icon: Moon },
                  { id: 'system', label: 'Automático', icon: Monitor },
                ] as Array<{
                  id: ThemePreference;
                  label: string;
                  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
                }>
              ).map((opt) => {
                const Icon = opt.icon;
                const active = theme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setTheme(opt.id)}
                    aria-pressed={active}
                    className={`inline-flex min-h-[38px] items-center gap-2 whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'bg-[var(--surface)] text-[var(--foreground)]'
                        : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" strokeWidth={1.75} />
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Modo de dicas contextuais */}
          <TipsModeSettingsSection notify={notify} />

          {/* Preferências de exibição & Alertas moderados */}
          <section className="space-y-4 border-t border-[var(--border)] pt-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Bell className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                <div>
                  <h2 className="font-display text-lg font-semibold">
                    Preferências de exibição e alertas
                  </h2>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--muted)]">
                    Avisos discretos exibidos apenas no painel Início, com teto rígido para evitar
                    ruído. Atividades flexíveis nunca geram alerta de atraso.
                  </p>
                </div>
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={alertPreferences.enabled}
                  onChange={(e) => void updateAlertPreferences({ enabled: e.target.checked })}
                  className="accent-[var(--accent)]"
                />
                {alertPreferences.enabled ? 'Ativados' : 'Silenciados'}
              </label>
            </div>

            <div
              className={`space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5 ${
                alertPreferences.enabled ? '' : 'opacity-60'
              }`}
            >
              <div className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-2">
                <label className="flex items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      disabled={!alertPreferences.enabled}
                      checked={alertPreferences.showInboxAlert}
                      onChange={(e) =>
                        void updateAlertPreferences({ showInboxAlert: e.target.checked })
                      }
                      className="accent-[var(--accent)]"
                    />
                    <span>Triagem da Entrada a partir de</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      max={50}
                      disabled={!alertPreferences.enabled}
                      value={alertPreferences.inboxThreshold}
                      onChange={(e) =>
                        void updateAlertPreferences({
                          inboxThreshold: Math.max(1, Number(e.target.value) || 5),
                        })
                      }
                      aria-label="Quantidade mínima de itens na Entrada para alertar"
                      className="font-mono-tabular w-16 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-right text-xs tabular-nums"
                    />
                    <span className="text-[var(--muted)]">itens</span>
                  </span>
                </label>

                <label className="flex items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      disabled={!alertPreferences.enabled}
                      checked={alertPreferences.showUpcomingAlert}
                      onChange={(e) =>
                        void updateAlertPreferences({ showUpcomingAlert: e.target.checked })
                      }
                      className="accent-[var(--accent)]"
                    />
                    <span>Compromissos e marcos em até</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      max={30}
                      disabled={!alertPreferences.enabled}
                      value={alertPreferences.upcomingDays}
                      onChange={(e) =>
                        void updateAlertPreferences({
                          upcomingDays: Math.max(1, Number(e.target.value) || 4),
                        })
                      }
                      aria-label="Antecedência em dias para compromissos e marcos"
                      className="font-mono-tabular w-16 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-right text-xs tabular-nums"
                    />
                    <span className="text-[var(--muted)]">dias</span>
                  </span>
                </label>

                <label className="flex items-center justify-between gap-3 border-b border-[var(--border)] pb-3 sm:border-b-0 sm:pb-0">
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      disabled={!alertPreferences.enabled}
                      checked={alertPreferences.showStalledAlert}
                      onChange={(e) =>
                        void updateAlertPreferences({ showStalledAlert: e.target.checked })
                      }
                      className="accent-[var(--accent)]"
                    />
                    <span>Projeto ativo sem movimento há</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={3}
                      max={90}
                      disabled={!alertPreferences.enabled}
                      value={alertPreferences.stalledProjectDays}
                      onChange={(e) =>
                        void updateAlertPreferences({
                          stalledProjectDays: Math.max(3, Number(e.target.value) || 14),
                        })
                      }
                      aria-label="Dias sem atualização para lembrar de projeto"
                      className="font-mono-tabular w-16 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-right text-xs tabular-nums"
                    />
                    <span className="text-[var(--muted)]">dias</span>
                  </span>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3 text-xs">
                <label className="flex items-center gap-2 text-[var(--muted)]">
                  <span>Máximo simultâneo no painel Início:</span>
                  <select
                    disabled={!alertPreferences.enabled}
                    value={alertPreferences.maxVisible}
                    onChange={(e) =>
                      void updateAlertPreferences({ maxVisible: Number(e.target.value) })
                    }
                    className="font-mono-tabular rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)] tabular-nums"
                  >
                    {[1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        {n} {n === 1 ? 'lembrete' : 'lembretes'}
                      </option>
                    ))}
                  </select>
                </label>
                {dismissedAlertIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void resetDismissedAlerts()}
                    className="font-medium text-[var(--accent)] hover:underline"
                  >
                    Reexibir dispensados ({dismissedAlertIds.length})
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* Atalhos & Aplicativo offline */}
          <section className="space-y-4 border-t border-[var(--border)] pt-6">
            <div className="flex items-start gap-2.5">
              <Keyboard
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]"
                strokeWidth={1.75}
              />
              <div>
                <h2 className="font-display text-lg font-semibold">Atalhos e aplicativo</h2>
                <p className="mt-0.5 text-xs leading-relaxed text-[var(--muted)]">
                  Atalhos de teclado no computador, instalação como PWA no celular e identificação
                  deste aparelho.
                </p>
              </div>
            </div>

            <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4">
              {KEYBOARD_SHORTCUTS.map((sc) => (
                <div
                  key={sc.keys}
                  className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs"
                >
                  <span className="text-[var(--muted)]">{sc.description}</span>
                  <kbd className="font-mono-tabular rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--foreground)]">
                    {sc.keys}
                  </kbd>
                </div>
              ))}
            </div>

            <PWAInstallButton variant="card" />

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void updateDeviceLabel(deviceDraft);
              }}
              className="flex flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:flex-row sm:items-end"
            >
              <div className="min-w-0 flex-1">
                <label
                  htmlFor="device-label-input"
                  className="mb-1 flex items-center gap-1.5 text-xs text-[var(--muted)]"
                >
                  <Smartphone className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>
                    Nome deste dispositivo (identifica a origem nos backups e comparações de
                    conflito)
                  </span>
                </label>
                <input
                  id="device-label-input"
                  type="text"
                  value={deviceDraft}
                  onChange={(e) => setDeviceDraft(e.target.value)}
                  placeholder="Ex.: iPhone pessoal, Notebook de casa"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)]"
                />
              </div>
              <button
                type="submit"
                disabled={deviceDraft.trim() === deviceLabel || !deviceDraft.trim()}
                className="min-h-[38px] shrink-0 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)] disabled:opacity-45"
              >
                Salvar nome
              </button>
            </form>
          </section>

          {/* Regras automáticas locais (offline, sem IA externa) */}
          <section className="space-y-4 border-t border-[var(--border)] pt-6">
            <div>
              <h2 className="font-display text-lg font-semibold">Regras automáticas locais</h2>
              <p className="mt-0.5 text-xs text-[var(--muted)]">
                Sugerem área, projeto e tipo durante a captura na Entrada sem depender de internet ou
                IA externa. Sempre aguardam sua confirmação antes de classificar.
              </p>
            </div>

            <ul className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4">
              {rules.map((rule) => (
                <li
                  key={rule.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-sm font-medium ${
                        rule.enabled ? 'text-[var(--foreground)]' : 'text-[var(--muted)] line-through'
                      }`}
                    >
                      {rule.name}
                    </p>
                    <p className="mt-0.5 text-[var(--muted)]">
                      Palavras-chave: {rule.keywords.join(', ')}
                      {rule.suggestRecordType
                        ? ` · Sugere ${RECORD_TYPE_LABELS[rule.suggestRecordType]}`
                        : ''}
                      {rule.suggestEpistemicType && rule.suggestEpistemicType !== 'nao_definido'
                        ? ` · ${EPISTEMIC_LABELS[rule.suggestEpistemicType]}`
                        : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void toggleRule(rule.id)}
                      className="rounded-md border border-[var(--border)] px-2.5 py-1 text-xs font-medium hover:bg-[var(--surface-subtle)]"
                    >
                      {rule.enabled ? 'Desativar' : 'Ativar'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteRule(rule.id)}
                      aria-label={`Remover regra "${rule.name}"`}
                      className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--status-alert-soft)] hover:text-[var(--status-alert)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>

            <form
              onSubmit={(e) => void handleAddRule(e)}
              className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4"
            >
              <p className="text-xs font-semibold text-[var(--foreground)]">Adicionar nova regra</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="rule-name" className="mb-1 block text-xs text-[var(--muted)]">
                    Nome da regra
                  </label>
                  <input
                    id="rule-name"
                    type="text"
                    value={ruleName}
                    onChange={(e) => {
                      setRuleName(e.target.value);
                      if (ruleError) setRuleError('');
                    }}
                    placeholder="Ex.: Referências jurídicas"
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="rule-kw" className="mb-1 block text-xs text-[var(--muted)]">
                    Palavras-chave (separadas por vírgula)
                  </label>
                  <input
                    id="rule-kw"
                    type="text"
                    value={ruleKeywords}
                    onChange={(e) => {
                      setRuleKeywords(e.target.value);
                      if (ruleError) setRuleError('');
                    }}
                    placeholder="lei, decreto, portaria, tce"
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="rule-area" className="mb-1 block text-xs text-[var(--muted)]">
                    Sugerir área
                  </label>
                  <select
                    id="rule-area"
                    value={ruleAreaId}
                    onChange={(e) => setRuleAreaId(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs"
                  >
                    <option value="">Opcional</option>
                    {areas
                      .filter((a) => !a.archived)
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="rule-proj" className="mb-1 block text-xs text-[var(--muted)]">
                    Sugerir projeto
                  </label>
                  <select
                    id="rule-proj"
                    value={ruleProjectId}
                    onChange={(e) => setRuleProjectId(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs"
                  >
                    <option value="">Opcional</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="rule-type" className="mb-1 block text-xs text-[var(--muted)]">
                    Sugerir tipo
                  </label>
                  <select
                    id="rule-type"
                    value={ruleRecordType}
                    onChange={(e) => setRuleRecordType(e.target.value as RecordType | '')}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs"
                  >
                    <option value="">Manter Entrada</option>
                    {SELECTABLE_RECORD_TYPES.filter((t) => t !== 'entrada').map((t) => (
                      <option key={t} value={t}>
                        {RECORD_TYPE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="rule-tags" className="mb-1 block text-xs text-[var(--muted)]">
                    Sugerir etiquetas (separadas por vírgula)
                  </label>
                  <input
                    id="rule-tags"
                    type="text"
                    value={ruleTags}
                    onChange={(e) => setRuleTags(e.target.value)}
                    placeholder="Legislação, Fonte oficial"
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs"
                  />
                </div>
              </div>
              {ruleError && (
                <p className="text-xs text-[var(--status-alert)]" role="alert">
                  {ruleError}
                </p>
              )}
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-1.5 text-xs font-medium hover:bg-[var(--surface-hover)]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Salvar regra
                </button>
              </div>
            </form>
          </section>

          {/* Integrações Google */}
          <section className="space-y-3 border-t border-[var(--border)] pt-6">
            <div className="flex items-start gap-2.5">
              <Plug className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
              <div>
                <h2 className="font-display text-lg font-semibold">Integrações Google</h2>
                <p className="mt-0.5 text-xs leading-relaxed text-[var(--muted)]">
                  Conecte opcionalmente Google Calendar, Drive e Gmail sob demanda. A conexão desses
                  serviços é independente da sua conta individual de sincronização.
                </p>
              </div>
            </div>
            <div className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:flex-row sm:items-center">
              <div className="space-y-0.5 text-xs">
                <p className="text-sm font-medium text-[var(--foreground)]">
                  {isGoogleConnected && googleUser
                    ? `Conectado · ${googleUser.email || googleUser.displayName}`
                    : 'Não conectado · opcional'}
                </p>
                <p className="font-mono-tabular text-[var(--muted)] tabular-nums">
                  {externalRefs.length}{' '}
                  {externalRefs.length === 1
                    ? 'referência externa vinculada'
                    : 'referências externas vinculadas'}{' '}
                  · incluídas nos backups JSON
                </p>
              </div>
              <button
                type="button"
                onClick={() => openIntegrations('calendar')}
                className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)]"
              >
                <span>Abrir integrações</span>
                <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: INTELIGÊNCIA ARTIFICIAL */}
      {activeTab === 'ia' && (
        <div id="settings-ia" className="space-y-8">
          {/* Chave Gemini BYOK única */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <KeyRound
                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]"
                  strokeWidth={1.75}
                />
                <div>
                  <h2 className="font-display text-lg font-semibold">
                    Chave da API Gemini (BYOK única)
                  </h2>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--muted)]">
                    Configuração centralizada para o Anotaí, Painel Financeiro e Alimentação
                    Planejada. Execução direta do navegador sem intermediários; itens{' '}
                    <strong>Sensível</strong> nunca saem do aparelho.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => openAiAssistant()}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)]"
              >
                <MessageSquareText className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Abrir assistente</span>
              </button>
            </div>

            <div className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium text-[var(--muted)]">
                  Status neste dispositivo
                </p>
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

              {/* 1. Guia Rápido de Configuração */}
              <div className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs leading-relaxed text-[var(--foreground)]">
                <p className="font-semibold text-[var(--foreground)]">Guia de configuração da chave Gemini (4 passos):</p>
                <ol className="list-decimal space-y-1.5 pl-4 text-[var(--muted)]">
                  <li>
                    Clique em <strong className="text-[var(--foreground)]">&ldquo;Abrir Google AI Studio&rdquo;</strong> abaixo e entre com sua conta Google.
                  </li>
                  <li>
                    Clique em <strong className="text-[var(--foreground)]">&ldquo;Criar chave de API&rdquo;</strong> (<em className="text-[var(--foreground)]">Create API key</em>) e em seguida <strong className="text-[var(--foreground)]">&ldquo;Criar uma nova chave&rdquo;</strong>.
                  </li>
                  <li>
                    Dê um nome para a chave (ex.: <em className="text-[var(--foreground)]">Anotaí</em>), clique em <strong className="text-[var(--foreground)]">&ldquo;Escolha um projeto importado&rdquo;</strong> &rarr; <strong className="text-[var(--foreground)]">&ldquo;Criar projeto&rdquo;</strong> (digite um nome e confirme) e toque em <strong className="text-[var(--foreground)]">&ldquo;Criar chave&rdquo;</strong>.
                  </li>
                  <li>
                    Copie o código gerado (<code className="font-mono text-[var(--foreground)]">AIza...</code>), volte aqui e clique em <strong className="text-[var(--foreground)]">Colar</strong>.
                  </li>
                </ol>
                <div className="pt-2">
                  <a
                    href="https://aistudio.google.com/apikey"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)]"
                  >
                    <span>Abrir Google AI Studio</span>
                    <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </a>
                </div>
              </div>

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
                      setTestResult(null);
                      notify('Chave da API Gemini removida deste dispositivo e da nuvem.', 'neutral');
                      return;
                    }
                    geminiKey.saveKey(trimmed);
                    const syncStatus = await syncEncryptedGeminiKey(trimmed);
                    if (syncStatus === 'cloud_encrypted') {
                      notify(
                        'Chave da API Gemini salva e cifrada no cofre (AES-256-GCM) para sincronização.',
                        'ok'
                      );
                    } else {
                      notify(
                        vaultConfigured
                          ? 'Chave salva localmente. Desbloqueie o cofre para sincronizá-la na nuvem.'
                          : 'Chave salva localmente. Ative o cofre para sincronizá-la entre dispositivos.',
                        'ok'
                      );
                    }
                  } finally {
                    setSavingGemini(false);
                  }
                }}
                className="space-y-3"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="relative min-w-0 flex-1">
                    <label htmlFor="gemini-api-key-input" className="sr-only">
                      Chave da API Gemini
                    </label>
                    <input
                      id="gemini-api-key-input"
                      type={showGeminiKey ? 'text' : 'password'}
                      value={geminiDraft}
                      onChange={(e) => {
                        setGeminiDraft(e.target.value);
                        setTestResult(null);
                      }}
                      placeholder="Cole sua chave do Google AI Studio (AIza...)"
                      autoComplete="off"
                      spellCheck={false}
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] py-2 pl-3 pr-10 font-mono-tabular text-base text-[var(--foreground)] placeholder:font-sans placeholder:text-[var(--muted-soft)] sm:text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => setShowGeminiKey((v) => !v)}
                      aria-label={showGeminiKey ? 'Ocultar chave da API' : 'Mostrar chave da API'}
                      className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                    >
                      {showGeminiKey ? (
                        <EyeOff className="h-3.5 w-3.5" strokeWidth={1.75} />
                      ) : (
                        <Eye className="h-3.5 w-3.5" strokeWidth={1.75} />
                      )}
                    </button>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={savingGemini || testingGemini}
                      onClick={async () => {
                        try {
                          const text = await navigator.clipboard.readText();
                          if (text && text.trim()) {
                            const trimmed = text.trim();
                            setGeminiDraft(trimmed);
                            setTestResult(null);
                            notify('Chave colada da área de transferência.', 'neutral');
                            setTestingGemini(true);
                            const res = await testGeminiApiKey(trimmed);
                            setTestResult(res);
                          } else {
                            notify('A área de transferência está vazia ou inacessível.', 'neutral');
                          }
                        } catch {
                          notify('Não foi possível ler a área de transferência. Cole manualmente.', 'neutral');
                        } finally {
                          setTestingGemini(false);
                        }
                      }}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] sm:min-h-[38px]"
                    >
                      Colar
                    </button>
                    <button
                      type="button"
                      disabled={savingGemini || testingGemini || !geminiDraft.trim()}
                      onClick={async () => {
                        const trimmed = geminiDraft.trim();
                        if (!trimmed) return;
                        setTestingGemini(true);
                        setTestResult(null);
                        try {
                          const res = await testGeminiApiKey(trimmed);
                          setTestResult(res);
                        } catch (err) {
                          setTestResult({
                            valid: false,
                            message: err instanceof Error ? err.message : 'Chave inválida ou sem cota',
                          });
                        } finally {
                          setTestingGemini(false);
                        }
                      }}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-45 sm:min-h-[38px]"
                    >
                      {testingGemini ? <Loader2 size={13} className="animate-spin" /> : null}
                      <span>{testingGemini ? 'Testando...' : 'Testar chave'}</span>
                    </button>
                    <button
                      type="submit"
                      disabled={savingGemini || testingGemini || geminiDraft.trim() === geminiKey.deviceKey || !geminiDraft.trim()}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-45 sm:min-h-[38px]"
                    >
                      {savingGemini ? 'Salvando...' : 'Salvar chave'}
                    </button>
                    {geminiKey.deviceKey && (
                      <button
                        type="button"
                        disabled={savingGemini || testingGemini}
                        onClick={async () => {
                          if (savingGemini) return;
                          setSavingGemini(true);
                          try {
                            geminiKey.removeKey();
                            setGeminiDraft('');
                            setTestResult(null);
                            await syncEncryptedGeminiKey(null);
                            notify(
                              'Chave da API Gemini removida deste dispositivo e da nuvem.',
                              'neutral'
                            );
                          } finally {
                            setSavingGemini(false);
                          }
                        }}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-45 sm:min-h-[38px]"
                      >
                        Remover chave
                      </button>
                    )}
                  </div>
                </div>

                {testResult && (
                  <div
                    className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                      testResult.valid
                        ? 'border-[var(--status-ok)] bg-[var(--status-ok-soft)] text-[var(--status-ok)]'
                        : 'border-[var(--status-alert)] bg-[var(--status-alert-soft)] text-[var(--status-alert)]'
                    }`}
                  >
                    {testResult.valid ? 'Chave válida e conectada' : 'Chave inválida ou sem cota'}
                  </div>
                )}
              </form>
            </div>
          </section>

          {/* Sincronização criptografada via Cofre (AES-256-GCM) */}
          <section className="space-y-4 border-t border-[var(--border)] pt-6">
            <div className="flex items-start gap-2.5">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
              <div>
                <h2 className="font-display text-lg font-semibold">
                  Cofre criptográfico e sincronização da chave (AES-256-GCM)
                </h2>
                <p className="mt-0.5 text-xs leading-relaxed text-[var(--muted)]">
                  Sincroniza sua chave Gemini cifrada entre dispositivos e protege registros marcados
                  como <strong>Sensível</strong> antes da gravação local e em backups JSON.
                </p>
              </div>
            </div>

            <div className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
              <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                <div className="space-y-1 text-xs">
                  <p className="flex items-center gap-2 text-sm font-medium text-[var(--foreground)]">
                    {!vaultConfigured ? (
                      <>
                        <ShieldCheck className="h-4 w-4 text-[var(--muted)]" strokeWidth={1.75} />
                        <span>Cofre ainda não ativado</span>
                      </>
                    ) : isVaultUnlocked ? (
                      <>
                        <Unlock className="h-4 w-4 text-[var(--status-ok)]" strokeWidth={1.75} />
                        <span>Cofre ativo · desbloqueado nesta sessão</span>
                      </>
                    ) : (
                      <>
                        <Lock className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
                        <span>Cofre ativo · trancado</span>
                      </>
                    )}
                  </p>
                  <p className="text-[var(--muted)]">
                    {!vaultConfigured
                      ? 'Ative o cofre para sincronizar sua chave Gemini criptografada entre aparelhos.'
                      : !isVaultUnlocked
                        ? encryptedGeminiKeyConfigured && !geminiKey.deviceKey
                          ? 'Existe uma chave Gemini cifrada na conta. Desbloqueie para importar.'
                          : 'Desbloqueie para sincronizar atualizações da chave na nuvem.'
                        : encryptedGeminiKeyConfigured
                          ? 'Chave Gemini sincronizada com criptografia de ponta a ponta.'
                          : 'Cofre desbloqueado. Ao salvar uma chave acima, ela sincroniza automaticamente.'}
                  </p>
                  <p className="text-[var(--muted)]">
                    <span className="font-mono-tabular tabular-nums">{sensitiveCount}</span>{' '}
                    {sensitiveCount === 1 ? 'registro sensível' : 'registros sensíveis'}
                    {vaultConfigured && (
                      <>
                        {' · '}
                        <span className="font-mono-tabular tabular-nums">{encryptedCount}</span>{' '}
                        {encryptedCount === 1 ? 'criptografado' : 'criptografados'} em disco
                      </>
                    )}
                    {vaultMetadata && (
                      <>
                        {' · '}Ativado em{' '}
                        <span className="font-mono-tabular">
                          {formatShortDate(vaultMetadata.createdAt)}
                        </span>
                      </>
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {!vaultConfigured ? (
                    <button
                      type="button"
                      onClick={() => openVaultModal('setup')}
                      className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Ativar cofre
                    </button>
                  ) : (
                    <>
                      {isVaultUnlocked ? (
                        <button
                          type="button"
                          onClick={() => void lockVault('Cofre trancado.')}
                          className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border-strong)] bg-[var(--background)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                        >
                          <Lock className="h-3.5 w-3.5" />
                          Trancar agora
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openVaultModal('unlock')}
                          className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
                        >
                          <Unlock className="h-3.5 w-3.5" />
                          {encryptedGeminiKeyConfigured && !geminiKey.deviceKey
                            ? 'Desbloquear e importar chave'
                            : 'Desbloquear cofre'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openVaultModal('change-password')}
                        className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                      >
                        Trocar senha
                      </button>
                      <button
                        type="button"
                        onClick={() => openVaultModal('rotate-recovery')}
                        className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        Chave de recuperação
                      </button>
                    </>
                  )}
                </div>
              </div>

              {vaultConfigured && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3 text-xs text-[var(--muted)]">
                  <label className="flex items-center gap-2">
                    <span>Bloqueio automático por inatividade:</span>
                    <select
                      value={vaultAutoLockMinutes}
                      onChange={(e) => void updateVaultAutoLock(Number(e.target.value))}
                      aria-label="Tempo de bloqueio automático do cofre"
                      className="font-mono-tabular rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-xs text-[var(--foreground)] tabular-nums"
                    >
                      <option value={5}>5 minutos</option>
                      <option value={15}>15 minutos</option>
                      <option value={30}>30 minutos</option>
                      <option value={0}>Apenas manual</option>
                    </select>
                  </label>
                  {vaultMetadata && (
                    <span>
                      PBKDF2-SHA256 ·{' '}
                      <span className="font-mono-tabular tabular-nums">
                        {vaultMetadata.iterations.toLocaleString('pt-BR')}
                      </span>{' '}
                      iterações
                    </span>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* Prioridade de Modelos Gemini */}
          <section className="space-y-4 border-t border-[var(--border)] pt-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Cpu className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                <div>
                  <h2 className="font-display text-lg font-semibold">Prioridade de modelos</h2>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--muted)]">
                    Defina a ordem de preferência utilizada nas chamadas de IA. Se o modelo principal
                    atingir limite de cota ou indisponibilidade, o próximo da lista assume
                    automaticamente.
                  </p>
                </div>
              </div>
              {JSON.stringify(modelPriority) !== JSON.stringify(DEFAULT_GEMINI_MODEL_PRIORITY) && (
                <button
                  type="button"
                  onClick={handleResetModelPriority}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Restaurar padrão</span>
                </button>
              )}
            </div>

            <ol className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4">
              {modelPriority.map((modelId, idx) => {
                const info = GEMINI_MODEL_CATALOG.find((m) => m.id === modelId);
                return (
                  <li
                    key={modelId}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-tabular inline-flex h-5 w-5 items-center justify-center rounded-md bg-[var(--surface-subtle)] text-[11px] font-semibold text-[var(--foreground)] tabular-nums">
                          {idx + 1}
                        </span>
                        <span className="text-sm font-medium text-[var(--foreground)]">
                          {info?.label ?? modelId}
                        </span>
                        <span className="font-mono-tabular text-[11px] text-[var(--muted)]">
                          {modelId}
                        </span>
                        {idx === 0 && (
                          <span className="rounded-md bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                            Principal
                          </span>
                        )}
                      </div>
                      {info?.description && (
                        <p className="mt-1 pl-7 text-[var(--muted)]">{info.description}</p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveModelPriority(idx, -1)}
                        aria-label={`Subir prioridade de ${info?.label ?? modelId}`}
                        className="flex h-9 w-9 items-center justify-center rounded-md border border-[var(--border)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)] disabled:opacity-35"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === modelPriority.length - 1}
                        onClick={() => moveModelPriority(idx, 1)}
                        aria-label={`Descer prioridade de ${info?.label ?? modelId}`}
                        className="flex h-9 w-9 items-center justify-center rounded-md border border-[var(--border)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)] disabled:opacity-35"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>

          {/* Autonomia do Assistente */}
          <section className="space-y-4 border-t border-[var(--border)] pt-6">
            <div>
              <h2 className="font-display text-lg font-semibold">Autonomia do assistente</h2>
              <p className="mt-0.5 text-xs leading-relaxed text-[var(--muted)]">
                Registros <strong>Restrito</strong> e qualquer criação ou conversão exigem sua
                confirmação explícita.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {([1, 2, 3, 4] as AiAutonomyLevel[]).map((level) => {
                const meta = AI_AUTONOMY_LABELS[level];
                const active = aiAutonomyLevel === level;
                return (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      void setAiAutonomyLevel(level);
                      notify(`Autonomia da IA definida para ${meta.short}.`, 'ok');
                    }}
                    className={`rounded-xl border p-3.5 text-left transition-colors ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                        : 'border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)]'
                    }`}
                  >
                    <p
                      className={`text-xs font-semibold ${
                        active ? 'text-[var(--accent)]' : 'text-[var(--foreground)]'
                      }`}
                    >
                      {meta.title}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
                      {meta.description}
                    </p>
                  </button>
                );
              })}
            </div>

            <p className="text-xs text-[var(--muted)]">
              <span className="font-mono-tabular tabular-nums">{radarItems.length}</span>{' '}
              {radarItems.length === 1 ? 'item salvo no Radar' : 'itens salvos no Radar'} ·
              incluídos nos backups JSON.
            </p>
          </section>
        </div>
      )}

      {/* TAB 3: SINCRONIZAÇÃO & DADOS */}
      {activeTab === 'dados' && (
        <div className="space-y-8">
          {/* Status Unificado Firestore & IndexedDB (Anotaí + Financeiro) + Modo Sandbox */}
          <section className="space-y-4">
            <div className="flex items-start gap-2.5">
              <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
              <div>
                <h2 className="font-display text-lg font-semibold">
                  Sincronização unificada (Anotaí e Financeiro)
                </h2>
                <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-[var(--muted)]">
                  Status em tempo real do armazenamento local (IndexedDB) e nuvem (Firestore) para
                  sua base principal e seu livro financeiro isolado.
                </p>
              </div>
            </div>

            <div className="space-y-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
              {/* Cabeçalho de Conta / Sandbox */}
              {isTestMode ? (
                <div className="flex flex-col justify-between gap-4 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5 sm:flex-row sm:items-center">
                  <div className="min-w-0 space-y-1">
                    <p className="flex items-center gap-2 text-sm font-semibold text-[var(--foreground)]">
                      <FlaskConical className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
                      <span>Modo Sandbox ativo (100% local)</span>
                    </p>
                    <p className="text-xs leading-relaxed text-[var(--muted)]">
                      Leituras e escritas no Firestore ficam bloqueadas. Todos os dados de teste do
                      Anotaí, Financeiro, Compras e Alimentação ficam isolados em{' '}
                      <code className="font-mono-tabular">anotai_sandbox_db</code>.
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void exitTestMode()}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)]"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>Sair do Sandbox</span>
                    </button>
                  </div>
                </div>
              ) : (
                user && (
                  <div className="flex flex-col justify-between gap-3 border-b border-[var(--border)] pb-3.5 sm:flex-row sm:items-center">
                    <div className="min-w-0 space-y-0.5">
                      <p className="truncate text-sm font-semibold text-[var(--foreground)]">
                        {user.displayName}
                      </p>
                      <p className="font-mono-tabular truncate text-[11px] text-[var(--muted)]">
                        {user.email} · UID: {user.uid}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => enterTestMode()}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                        >
                          <FlaskConical className="h-3.5 w-3.5" />
                          <span>Entrar em Sandbox</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void signOutSafely()}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>Sair da conta</span>
                      </button>
                    </div>
                  </div>
                )
              )}

              {/* Grid 2 Colunas: Anotaí vs Painel Financeiro */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {/* Bloco Anotaí */}
                <div className="flex flex-col justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5 text-xs">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--foreground)]">
                        <Database className="h-3.5 w-3.5 text-[var(--accent)]" />
                        <span>Anotaí (Workspace)</span>
                      </span>
                      <span className="font-mono-tabular text-[11px] text-[var(--muted)] tabular-nums">
                        {syncQueue.length} na fila
                      </span>
                    </div>
                    <p className="font-mono-tabular truncate text-[11px] text-[var(--muted)]">
                      IDB: {localRepo.getActiveDbName() ?? 'desconectado'}
                    </p>
                    <p className="text-[var(--muted)]">
                      {isTestMode
                        ? 'Armazenamento temporário de teste'
                        : lastSyncedAt
                          ? `Último sync: ${formatDateTime(lastSyncedAt)}`
                          : 'Ainda não sincronizado neste dispositivo'}
                    </p>
                    {lastSyncSummary && !isTestMode && (
                      <p className="font-mono-tabular text-[11px] text-[var(--muted)] tabular-nums">
                        {lastSyncSummary.uploadedDocs + lastSyncSummary.updatedDocs} enviado(s) ·{' '}
                        {lastSyncSummary.pulledRecordsAdded +
                          lastSyncSummary.pulledRecordsUpdated +
                          lastSyncSummary.pulledOtherAdded}{' '}
                        recebido(s)
                      </p>
                    )}
                  </div>

                  {!isTestMode && (
                    <button
                      type="button"
                      onClick={() => void syncNow()}
                      disabled={syncing}
                      className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-60"
                    >
                      {syncing ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      <span>{syncing ? 'Sincronizando...' : 'Sincronizar Anotaí'}</span>
                    </button>
                  )}
                </div>

                {/* Bloco Painel Financeiro */}
                <div className="flex flex-col justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5 text-xs">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--foreground)]">
                        <Wallet className="h-3.5 w-3.5 text-[var(--accent)]" />
                        <span>Painel Financeiro</span>
                      </span>
                      <span className="font-mono-tabular text-[11px] text-[var(--muted)] tabular-nums">
                        {financePendingCount} pendência(s)
                      </span>
                    </div>
                    <p className="font-mono-tabular truncate text-[11px] text-[var(--muted)]">
                      IDB: {financeSummary?.dbName ?? localRepo.getActiveDbName() ?? 'desconectado'}
                    </p>
                    <p className="font-mono-tabular text-[var(--muted)] tabular-nums">
                      {financeSummary ? `${financeSummary.txCount} lançamento(s) locais` : 'Carregando...'}
                      {!isTestMode && financeSummary?.lastSyncedAt
                        ? ` · Último sync: ${financeSummary.lastSyncedAt}`
                        : ''}
                    </p>
                    {financeActionMsg && (
                      <p className="text-[11px] text-[var(--muted)]">{financeActionMsg}</p>
                    )}
                  </div>

                  {!isTestMode && (
                    <button
                      type="button"
                      onClick={() => void handleSyncFinanceNow()}
                      disabled={financeSyncing}
                      className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-60"
                    >
                      {financeSyncing ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      <span>{financeSyncing ? 'Sincronizando...' : 'Sincronizar Financeiro'}</span>
                    </button>
                  )}
                </div>
              </div>

              {!isTestMode && (
                <label className="flex cursor-pointer items-center justify-between gap-4 border-t border-[var(--border)] pt-3 text-xs">
                  <span className="text-[var(--foreground)]">
                    Sincronizar automaticamente o Anotaí em segundo plano quando houver conexão
                  </span>
                  <input
                    type="checkbox"
                    checked={autoSyncEnabled}
                    onChange={(e) => setAutoSyncEnabled(e.target.checked)}
                    className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                  />
                </label>
              )}

              {unencryptedSensitiveCount > 0 && !isTestMode && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--status-warn-soft)] px-3.5 py-2.5 text-xs text-[var(--status-warn)]">
                  <span>
                    {unencryptedSensitiveCount}{' '}
                    {unencryptedSensitiveCount === 1
                      ? 'registro sensível permanece apenas neste dispositivo'
                      : 'registros sensíveis permanecem apenas neste dispositivo'}{' '}
                    até você ativar o cofre criptográfico na aba Inteligência Artificial.
                  </span>
                </div>
              )}

              {syncError && (
                <p role="alert" className="text-xs text-[var(--status-alert)]">
                  {syncError}
                </p>
              )}
            </div>
          </section>

          {/* Fila Local e Resolução de Conflitos */}
          <section className="space-y-4 border-t border-[var(--border)] pt-6">
            <div className="flex items-start gap-2.5">
              <GitCompareArrows
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]"
                strokeWidth={1.75}
              />
              <div>
                <h2 className="font-display text-lg font-semibold">
                  Fila local e resolução de conflitos
                </h2>
                <p className="mt-0.5 text-xs leading-relaxed text-[var(--muted)]">
                  Ao sincronizar ou mesclar backups entre aparelhos, divergências no mesmo registro
                  abrem o comparador lado a lado — nenhuma versão é sobrescrita em silêncio.
                </p>
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
              {syncReviewIssues.length > 0 && (
                <div className="space-y-2.5 border-b border-[var(--border)] pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-[var(--status-warn)]">
                      <span className="font-mono-tabular tabular-nums">{syncReviewIssues.length}</span>{' '}
                      {syncReviewIssues.length === 1
                        ? 'item isolado sem travar a fila'
                        : 'itens isolados sem travar a fila'}
                    </p>
                    <button
                      type="button"
                      onClick={() => void retrySyncIssues()}
                      disabled={syncing}
                      className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--background)] px-3 py-1 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
                      <span>Tentar reenviar</span>
                    </button>
                  </div>
                  <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
                    {syncReviewIssues.map((issue) => (
                      <li
                        key={issue.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-[var(--foreground)]">
                            {issue.label}
                          </p>
                          <p className="mt-0.5 text-[var(--muted)]">
                            {issue.kind === 'conflict' ? 'Conflito entre aparelhos' : 'Falha pontual'} ·{' '}
                            {issue.message}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => dismissSyncReviewIssue(issue.id)}
                          className="inline-flex min-h-[32px] shrink-0 items-center rounded-lg border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--muted)] hover:text-[var(--foreground)]"
                        >
                          Dispensar
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {pendingConflicts.length === 0 ? (
                <p className="text-xs text-[var(--muted)]">
                  Nenhum conflito de registro pendente de revisão neste dispositivo.
                </p>
              ) : (
                <div className="space-y-2.5">
                  <p className="text-xs font-semibold text-[var(--status-warn)]">
                    <span className="font-mono-tabular tabular-nums">{pendingConflicts.length}</span>{' '}
                    {pendingConflicts.length === 1
                      ? 'conflito aguardando comparação'
                      : 'conflitos aguardando comparação'}
                  </p>
                  <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
                    {pendingConflicts.map((c) => (
                      <li
                        key={c.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-[var(--foreground)]">
                            {c.localSnapshot.title}
                          </p>
                          <p className="mt-0.5 text-[var(--muted)]">
                            Origem: {c.sourceLabel} ·{' '}
                            <span className="font-mono-tabular">
                              v{c.localVersion} vs v{c.incomingVersion}
                            </span>{' '}
                            · {c.changedFields.map((f) => CONFLICT_FIELD_LABELS[f]).join(', ')}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveConflictId(c.id)}
                          className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)]"
                        >
                          Comparar e resolver
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {resolvedConflicts.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3 text-xs text-[var(--muted)]">
                  <span>
                    <span className="font-mono-tabular tabular-nums">{resolvedConflicts.length}</span>{' '}
                    {resolvedConflicts.length === 1
                      ? 'conflito resolvido recentemente'
                      : 'conflitos resolvidos recentemente'}{' '}
                    (cópias preservadas no histórico de cada registro).
                  </span>
                  <button
                    type="button"
                    onClick={() => void clearResolvedConflicts()}
                    className="font-medium text-[var(--accent)] hover:underline"
                  >
                    Limpar lista de resolvidos
                  </button>
                </div>
              )}

              <div className="border-t border-[var(--border)] pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setShowQueue((prev) => !prev)}
                    aria-expanded={showQueue}
                    className="inline-flex items-center gap-1.5 font-medium text-[var(--foreground)] hover:text-[var(--accent)]"
                  >
                    {showQueue ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                    <span>
                      Fila local de alterações (
                      <span className="font-mono-tabular tabular-nums">{syncQueue.length}</span>)
                    </span>
                  </button>
                  {syncQueue.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setConfirmClearQueueOpen(true)}
                      className="text-[var(--muted)] hover:text-[var(--status-alert)]"
                    >
                      Limpar fila
                    </button>
                  )}
                </div>
                {showQueue && (
                  <div className="mt-3">
                    {syncQueue.length === 0 ? (
                      <p className="text-xs text-[var(--muted)]">
                        Nenhuma operação pendente na fila local.
                      </p>
                    ) : (
                      <ul className="max-h-52 divide-y divide-[var(--border)] overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 text-[11px]">
                        {syncQueue.slice(0, 40).map((item) => (
                          <li
                            key={item.id}
                            className="flex items-center justify-between gap-3 py-2 text-[var(--muted)]"
                          >
                            <span className="truncate">
                              <span className="font-medium capitalize text-[var(--foreground)]">
                                {item.operation === 'create'
                                  ? 'Criação'
                                  : item.operation === 'update'
                                    ? 'Edição'
                                    : 'Exclusão'}
                              </span>{' '}
                              · {item.summary || `${item.entityType} (${item.entityId})`}
                            </span>
                            <span className="font-mono-tabular shrink-0 text-[var(--muted-soft)]">
                              {formatDateTime(item.queuedAt)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Backup, Exportação & Manutenção */}
          <section className="space-y-4 border-t border-[var(--border)] pt-6">
            <div className="flex items-start gap-2.5">
              <Database className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
              <div>
                <h2 className="font-display text-lg font-semibold">
                  Backup, exportação e manutenção
                </h2>
                <p className="mt-0.5 text-xs leading-relaxed text-[var(--muted)]">
                  Exporte ou restaure sua base completa do Anotaí e do Painel Financeiro em formato
                  aberto e portável.
                </p>
              </div>
            </div>

            {/* Ações Anotaí */}
            <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
              <p className="text-xs font-semibold text-[var(--foreground)]">Anotaí (Notas, Projetos e Rotina)</p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleExportJson()}
                  className="inline-flex min-h-[38px] items-center gap-2 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--surface-subtle)]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Exportar backup JSON
                </button>

                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex min-h-[38px] items-center gap-2 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--surface-subtle)]"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Exportar CSV
                </button>

                <button
                  type="button"
                  onClick={handleExportMarkdown}
                  className="inline-flex min-h-[38px] items-center gap-2 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--surface-subtle)]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Exportar Markdown
                </button>

                <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg border border-[var(--accent)]/50 bg-[var(--accent-soft)] px-3.5 py-2 text-xs font-medium text-[var(--accent)] hover:opacity-90">
                  <GitCompareArrows className="h-3.5 w-3.5" />
                  Mesclar backup JSON
                  <input
                    type="file"
                    accept="application/json,.json"
                    onChange={handleMergeJson}
                    className="sr-only"
                    aria-label="Mesclar backup JSON e detectar conflitos"
                  />
                </label>

                <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--surface-subtle)]">
                  <Upload className="h-3.5 w-3.5" />
                  Substituir base (JSON)
                  <input
                    type="file"
                    accept="application/json,.json"
                    onChange={handleImportJson}
                    className="sr-only"
                    aria-label="Restaurar arquivo JSON de backup substituindo a base local"
                  />
                </label>

                <button
                  type="button"
                  onClick={() => setConfirmResetOpen(true)}
                  className="inline-flex min-h-[38px] items-center gap-2 whitespace-nowrap rounded-lg border border-[var(--border)] px-3.5 py-2 text-xs font-medium text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {isTestMode ? 'Restaurar dados Sandbox' : 'Zerar base local'}
                </button>
              </div>

              {vaultConfigured && (
                <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--muted)]">
                  <input
                    type="checkbox"
                    disabled={!isVaultUnlocked}
                    checked={includeDecryptedJson}
                    onChange={(e) => setIncludeDecryptedJson(e.target.checked)}
                    className="accent-[var(--accent)] disabled:opacity-45"
                  />
                  <span>
                    Incluir itens sensíveis descriptografados no JSON
                    {!isVaultUnlocked
                      ? ' (desbloqueie o cofre para habilitar; por padrão saem criptografados)'
                      : ' (atenção: gera arquivo legível fora do cofre)'}
                  </span>
                </label>
              )}

              {mergeSummary && (
                <div
                  role="status"
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-3 text-xs text-[var(--foreground)]"
                >
                  Mesclagem de <strong>{mergeSummary.sourceLabel}</strong>:{' '}
                  <span className="font-mono-tabular tabular-nums">
                    {mergeSummary.addedRecords}
                  </span>{' '}
                  novos registros ·{' '}
                  <span className="font-mono-tabular tabular-nums">
                    {mergeSummary.unchangedRecords}
                  </span>{' '}
                  idênticos ·{' '}
                  <span className="font-mono-tabular tabular-nums">
                    {mergeSummary.conflictCount}
                  </span>{' '}
                  {mergeSummary.conflictCount === 1 ? 'conflito detectado' : 'conflitos detectados'}
                  {mergeSummary.addedOther > 0
                    ? ` · ${mergeSummary.addedOther} outros itens adicionados`
                    : ''}
                  .
                </div>
              )}

              {importError && (
                <p className="text-xs text-[var(--status-alert)]" role="alert">
                  {importError}
                </p>
              )}
            </div>

            {/* Ações Financeiro */}
            <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
              <p className="text-xs font-semibold text-[var(--foreground)]">
                Painel Financeiro (Extrato e Regras Financeiras)
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleExportFinanceBackup()}
                  className="inline-flex min-h-[38px] items-center gap-2 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--surface-subtle)]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Baixar Backup JSON Financeiro
                </button>
                <button
                  type="button"
                  onClick={() => financeRestoreInputRef.current?.click()}
                  className="inline-flex min-h-[38px] items-center gap-2 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--surface-subtle)]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Restaurar Backup JSON Financeiro
                </button>
                <input
                  ref={financeRestoreInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleRestoreFinanceBackup(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => setConfirmFinanceResetOpen(true)}
                  className="inline-flex min-h-[38px] items-center gap-2 whitespace-nowrap rounded-lg border border-[var(--border)] px-3.5 py-2 text-xs font-medium text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--status-alert)]"
                >
                  {isTestMode ? <RotateCcw className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5" />}
                  {isTestMode ? 'Restaurar Sandbox Financeiro' : 'Zerar cache financeiro local'}
                </button>
              </div>
            </div>

            {/* Esquema SQL PostgreSQL */}
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-medium">Esquema SQL PostgreSQL (referência portável)</p>
                  <p className="text-xs text-[var(--muted)]">
                    Compatível com PostgreSQL integrado (Cloud SQL) e Supabase para migração futura.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowSql((p) => !p)}
                    className="rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--surface-subtle)]"
                  >
                    {showSql ? 'Ocultar SQL' : 'Visualizar SQL'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopySql()}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--surface-subtle)]"
                  >
                    {copiedSql ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedSql ? 'Copiado' : 'Copiar'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadSql}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--surface-subtle)]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Baixar .sql
                  </button>
                </div>
              </div>
              {showSql && (
                <pre className="font-mono-tabular mt-4 max-h-80 overflow-auto rounded-lg border border-[var(--border)] bg-[var(--background)] p-3.5 text-[11px] leading-relaxed text-[var(--foreground)]">
                  {POSTGRES_SCHEMA_SQL}
                </pre>
              )}
            </div>
          </section>
        </div>
      )}

      {/* TAB 4: ACESSO & CASAL */}
      {activeTab === 'acesso' && (
        <div className="space-y-8">
          {/* Vínculo de Casal (Financeiro, Compras e Alimentação) */}
          <section className="space-y-4">
            <div className="flex items-start gap-2.5">
              <Users className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
              <div>
                <h2 className="font-display text-lg font-semibold">Vínculo de Casal</h2>
                <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-[var(--muted)]">
                  Conecte a conta do parceiro por e-mail ou UID para habilitar divisão pontual 50/50
                  no Financeiro, categorias compartilhadas na Lista de Compras e cardápio/receitas
                  conjuntos na Alimentação Planejada.
                </p>
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
              {partnerLink ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-3 text-xs">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[var(--foreground)]">
                      {partnerLink.partnerName}
                    </p>
                    <p className="font-mono-tabular truncate text-[var(--muted)]">
                      {partnerLink.partnerEmail || partnerLink.partnerUid}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleUnlinkPartner()}
                    className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)]"
                  >
                    <Unlink className="h-3.5 w-3.5" />
                    <span>Desvincular</span>
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={(e) => void handleSavePartner(e)}
                  className="flex flex-col gap-2 sm:flex-row sm:items-end"
                >
                  <div className="min-w-0 flex-1">
                    <label
                      htmlFor="partner-link-input"
                      className="mb-1 block text-xs font-medium text-[var(--muted)]"
                    >
                      E-mail ou UID do Casal
                    </label>
                    <input
                      id="partner-link-input"
                      type="text"
                      value={partnerInput}
                      onChange={(e) => {
                        setPartnerInput(e.target.value);
                        if (partnerError) setPartnerError('');
                      }}
                      placeholder="casal@exemplo.com ou UID"
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={linkingPartner || !partnerInput.trim()}
                    className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    <Users className="h-3.5 w-3.5" />
                    <span>{linkingPartner ? 'Vinculando...' : 'Vincular Casal'}</span>
                  </button>
                </form>
              )}

              {partnerError && (
                <p role="alert" className="text-xs text-[var(--status-alert)]">
                  {partnerError}
                </p>
              )}
            </div>
          </section>

          {/* Gestão de Permissões do Parceiro */}
          {isAdmin && user && !isTestMode ? (
            <AdminRbacUsersSection currentUid={user.uid} notify={notify} />
          ) : (
            <section className="space-y-3 border-t border-[var(--border)] pt-6">
              <div className="flex items-start gap-2.5">
                <ShieldCheck
                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]"
                  strokeWidth={1.75}
                />
                <div>
                  <h2 className="font-display text-lg font-semibold">
                    Permissões de módulos do parceiro
                  </h2>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--muted)]">
                    {isTestMode
                      ? 'A gestão de contas na nuvem (Painel Financeiro, Compras e Alimentação) fica desativada durante o Modo Sandbox.'
                      : 'Disponível apenas para a conta administradora autenticada no Google.'}
                  </p>
                </div>
              </div>
            </section>
          )}
        </div>
      )}

      {/* Diálogos de Confirmação */}
      <ConfirmDialog
        open={confirmResetOpen}
        title={isTestMode ? 'Restaurar dados fictícios de teste?' : 'Zerar base local deste aparelho?'}
        description={
          isTestMode
            ? 'Esta ação substitui suas alterações temporárias no Sandbox pelos dados fictícios iniciais de demonstração.'
            : 'Esta ação remove os registros locais deste dispositivo e a configuração local do cofre, deixando o espaço 100% zerado. Faça um backup JSON antes se tiver anotações importantes.'
        }
        confirmLabel={isTestMode ? 'Restaurar teste' : 'Zerar base local'}
        destructive
        onCancel={() => setConfirmResetOpen(false)}
        onConfirm={() => {
          setConfirmResetOpen(false);
          void resetDemoData();
        }}
      />

      <ConfirmDialog
        open={confirmClearQueueOpen}
        title="Limpar fila local de alterações?"
        description="Remove o histórico de operações pendentes desta lista. Seus registros, histórico de versões e backups não serão alterados."
        confirmLabel="Limpar fila"
        destructive
        onCancel={() => setConfirmClearQueueOpen(false)}
        onConfirm={() => {
          setConfirmClearQueueOpen(false);
          void clearSyncQueue();
        }}
      />

      <ConfirmDialog
        open={confirmFinanceResetOpen}
        title={
          isTestMode ? 'Restaurar dados do Sandbox Financeiro?' : 'Zerar cache financeiro local?'
        }
        description={
          isTestMode
            ? 'Restaura os lançamentos e categorias iniciais de demonstração no IndexedDB do Sandbox.'
            : 'Remove transações e caches financeiros armazenados neste aparelho (sem apagar seus dados sincronizados na nuvem).'
        }
        confirmLabel={isTestMode ? 'Restaurar Sandbox' : 'Zerar cache'}
        destructive
        onCancel={() => setConfirmFinanceResetOpen(false)}
        onConfirm={() => {
          setConfirmFinanceResetOpen(false);
          if (!effectiveStorageUid) return;
          void clearOrResetFinanceStandalone(effectiveStorageUid, isTestMode)
            .then((summary) => {
              setFinanceSummary(summary);
              notify(
                isTestMode
                  ? 'Dados financeiros do Modo Sandbox restaurados.'
                  : 'Cache financeiro local zerado.',
                'ok'
              );
            })
            .catch(() => {
              notify('Não foi possível limpar os dados financeiros locais.', 'alert');
            });
        }}
      />
    </div>
  );
}

function TipsModeSettingsSection({
  notify,
}: {
  notify: (text: string, tone?: 'neutral' | 'ok' | 'alert') => void;
}) {
  const { showTips: enabled, toggleShowTips, dismissedTipIds, restoreAllTips } = useAnotai();
  const dismissedCount = dismissedTipIds.length;

  const handleToggle = () => {
    const next = toggleShowTips();
    notify(
      next
        ? 'Modo de dicas ativado em todas as páginas.'
        : 'Modo de dicas desativado.',
      'neutral'
    );
  };

  const handleResetAll = () => {
    restoreAllTips();
    notify('Todas as dicas foram restauradas.', 'ok');
  };

  return (
    <section className="space-y-4 border-t border-[var(--border)] pt-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <Lightbulb
            className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]"
            strokeWidth={1.75}
          />
          <div>
            <h2 className="font-display text-lg font-semibold">Modo de dicas</h2>
            <p className="mt-0.5 max-w-xl text-xs leading-relaxed text-[var(--muted)]">
              Quando ativado, exibe orientações contextuais discretas em cada página (também
              acessível pelo botão <strong>Dicas</strong> no topo).
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleToggle}
          aria-pressed={enabled}
          className={`min-h-[36px] shrink-0 whitespace-nowrap rounded-lg border px-3.5 py-1.5 text-xs font-medium transition-colors ${
            enabled
              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
              : 'border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
          }`}
        >
          {enabled ? 'Ativado' : 'Ativar dicas'}
        </button>
      </div>

      {dismissedCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-xs">
          <span className="text-[var(--muted)]">
            <span className="font-mono-tabular font-medium text-[var(--foreground)] tabular-nums">
              {dismissedCount}
            </span>{' '}
            de{' '}
            <span className="font-mono-tabular tabular-nums">{CONTEXTUAL_TIPS.length}</span> dicas
            marcadas como lidas.
          </span>
          <button
            type="button"
            onClick={handleResetAll}
            className="inline-flex items-center gap-1.5 font-medium text-[var(--accent)] hover:underline"
          >
            <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
            Reexibir todas as dicas
          </button>
        </div>
      )}
    </section>
  );
}

function AdminRbacUsersSection({
  currentUid,
  notify,
}: {
  currentUid: string;
  notify: (text: string, tone?: 'neutral' | 'ok' | 'alert') => void;
}) {
  const [profiles, setProfiles] = useState<UserProfileDoc[]>([]);
  const [loading, setLoading] = useState(false);
  const [lookupUid, setLookupUid] = useState('');
  const [updatingUid, setUpdatingUid] = useState<string | null>(null);
  const [error, setError] = useState('');

  const loadProfiles = async () => {
    setLoading(true);
    setError('');
    try {
      const list = await listUserProfilesForAdmin();
      setProfiles(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível listar os perfis.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadProfiles();
  }, []);

  const handleLookupUid = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = lookupUid.trim();
    if (!trimmed) return;
    setLoading(true);
    setError('');
    try {
      const found = await lookupUserProfileByUid(trimmed);
      if (!found) {
        setError('Nenhum perfil encontrado para este UID no Firestore.');
      } else {
        setProfiles((prev) => {
          const exists = prev.some((p) => p.ownerUid === found.ownerUid);
          return exists
            ? prev.map((p) => (p.ownerUid === found.ownerUid ? found : p))
            : [found, ...prev];
        });
        setLookupUid('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível consultar este UID.');
    } finally {
      setLoading(false);
    }
  };

  const handleToggleRole = async (profile: UserProfileDoc) => {
    if (profile.ownerUid === currentUid) {
      notify('Sua própria conta administradora permanece ativa.', 'neutral');
      return;
    }
    const nextRole: UserRole = profile.role === 'admin' ? 'finance_only' : 'admin';
    const nextModules = nextRole === 'admin' ? undefined : [...DEFAULT_PARTNER_MODULES];
    setUpdatingUid(profile.ownerUid);
    setError('');
    try {
      const savedModules = await updateUserRoleAsAdmin(profile.ownerUid, nextRole, nextModules);
      setProfiles((prev) =>
        prev.map((p) =>
          p.ownerUid === profile.ownerUid
            ? {
                ...p,
                role: nextRole,
                modules: savedModules,
              }
            : p
        )
      );
      notify(
        nextRole === 'admin'
          ? 'Acesso completo liberado em workspace isolado para esta conta.'
          : 'Conta configurada com acesso restrito aos módulos permitidos.',
        'ok'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível alterar o perfil.');
    } finally {
      setUpdatingUid(null);
    }
  };

  const handleTogglePartnerModule = async (profile: UserProfileDoc, modId: ModuleId) => {
    if (profile.ownerUid === currentUid || profile.role === 'admin') return;
    const currentSet = new Set<ModuleId>(profile.modules);
    if (currentSet.has(modId)) {
      if (currentSet.size <= 1) {
        notify('Mantenha pelo menos um módulo permitido para esta conta.', 'neutral');
        return;
      }
      currentSet.delete(modId);
    } else {
      currentSet.add(modId);
    }
    const nextModules = PARTNER_ASSIGNABLE_MODULES.map((m) => m.id).filter((id) =>
      currentSet.has(id)
    );
    setUpdatingUid(profile.ownerUid);
    setError('');
    try {
      const savedModules = await updateUserRoleAsAdmin(
        profile.ownerUid,
        'finance_only',
        nextModules
      );
      setProfiles((prev) =>
        prev.map((p) =>
          p.ownerUid === profile.ownerUid ? { ...p, modules: savedModules } : p
        )
      );
      notify('Permissões de módulos atualizadas.', 'ok');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível atualizar os módulos.');
    } finally {
      setUpdatingUid(null);
    }
  };

  return (
    <section className="space-y-4 border-t border-[var(--border)] pt-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <ShieldCheck
            className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]"
            strokeWidth={1.75}
          />
          <div>
            <h2 className="font-display text-lg font-semibold">
              Permissões do parceiro e isolamento multi-usuário
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[var(--muted)]">
              Controle quais módulos compartilhados (Financeiro, Compras e Alimentação) ficam
              liberados para o perfil restrito, mantendo cada usuário isolado em{' '}
              <span className="font-mono-tabular">users/&#123;uid&#125;</span>.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadProfiles()}
          disabled={loading}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)] disabled:opacity-60"
        >
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          Atualizar perfis
        </button>
      </div>

      <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <form onSubmit={(e) => void handleLookupUid(e)} className="flex flex-wrap gap-2">
          <input
            type="text"
            value={lookupUid}
            onChange={(e) => setLookupUid(e.target.value)}
            placeholder="Buscar conta por UID (opcional)"
            className="min-w-[220px] flex-1 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)] placeholder:text-[var(--muted)]"
          />
          <button
            type="submit"
            disabled={loading || !lookupUid.trim()}
            className="inline-flex min-h-[34px] items-center rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)] disabled:opacity-50"
          >
            Consultar UID
          </button>
        </form>

        {error && (
          <p role="alert" className="text-xs text-[var(--status-alert)]">
            {error}
          </p>
        )}

        {profiles.length === 0 ? (
          <p className="text-xs text-[var(--muted)]">
            Nenhum perfil adicional carregado ainda. Assim que outra pessoa entrar com o Google, ela
            receberá automaticamente o perfil restrito aos módulos compartilhados.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border)]">
            {profiles.map((p) => {
              const isSelf = p.ownerUid === currentUid;
              return (
                <div key={p.ownerUid} className="space-y-2.5 py-3 first:pt-1 last:pb-1">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <p className="truncate text-xs font-semibold text-[var(--foreground)]">
                        {p.displayName} {isSelf ? '(você)' : ''}
                      </p>
                      <p className="font-mono-tabular truncate text-[11px] text-[var(--muted)]">
                        {p.email || 'Sem e-mail registrado'} · UID: {p.ownerUid}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                          p.role === 'admin'
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                            : 'bg-[var(--surface-subtle)] text-[var(--muted)]'
                        }`}
                      >
                        {p.role === 'admin' ? 'Admin (Acesso total)' : 'Acesso restrito por módulos'}
                      </span>
                      {!isSelf && (
                        <button
                          type="button"
                          onClick={() => void handleToggleRole(p)}
                          disabled={updatingUid === p.ownerUid}
                          className="inline-flex min-h-[30px] items-center rounded-lg border border-[var(--border)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)] disabled:opacity-60"
                        >
                          {updatingUid === p.ownerUid
                            ? 'Salvando...'
                            : p.role === 'admin'
                              ? 'Restringir módulos'
                              : 'Liberar Anotaí isolado'}
                        </button>
                      )}
                    </div>
                  </div>
                  {!isSelf && p.role !== 'admin' && (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <span className="text-[11px] text-[var(--muted)]">Módulos liberados:</span>
                      {PARTNER_ASSIGNABLE_MODULES.map((mod) => {
                        const checked = p.modules.includes(mod.id);
                        return (
                          <button
                            key={mod.id}
                            type="button"
                            disabled={updatingUid === p.ownerUid}
                            onClick={() => void handleTogglePartnerModule(p, mod.id)}
                            aria-pressed={checked}
                            className={`inline-flex min-h-[28px] items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50 ${
                              checked
                                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                                : 'border-[var(--border)] bg-[var(--background)] text-[var(--muted)] hover:text-[var(--foreground)]'
                            }`}
                          >
                            {checked && <Check className="h-3 w-3" strokeWidth={2} />}
                            <span>{mod.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Bell,
  Bug,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  Compass,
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
  Layers,
  Lightbulb,
  Loader2,
  Lock,
  LogOut,
  MessageSquarePlus,
  MessageSquareText,
  Monitor,
  Moon,
  Plug,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  Unlink,
  Unlock,
  Upload,
  Wallet,
  X,
  XCircle,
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
  updateUserPermissionsAsAdmin,
} from '../../services/financeService';
import {
  subscribeAppFeedbackForAdmin,
  updateAppFeedbackStatus,
} from '../../services/feedbackService';
import { lookupUserByUsername } from '../../services/usernameService';
import {
  PARTNER_LINK_CHANGED_EVENT,
  clearOrResetFinanceStandalone,
  exportFinanceBackupStandalone,
  loadFinanceStoreSummary,
  restoreFinanceBackupStandalone,
  syncFinanceStandalone,
  type FinanceStoreSummary,
} from '../../modules/financeiro/services/unifiedFinanceSync';
import { POSTGRES_SCHEMA_SQL } from '../../data/postgresSchemaSql';
import type {
  AiAutonomyLevel,
  AnotaiBackupPayload,
  AppFeedbackItem,
  AppFeedbackStatus,
  AppFeedbackType,
  RecordType,
  ThemePreference,
  UserModulePermissions,
  UserProfileDoc,
} from '../../types/anotai';
import {
  PERMISSION_MODULE_ITEMS,
  SANDBOX_TEST_UID,
  countEnabledPermissions,
  isBootstrapAdminEmail,
  resolvePermissionsForProfile,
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

export type SettingsTabId = 'geral' | 'ia' | 'dados' | 'admin';

const BASE_SETTINGS_TABS: Array<{
  id: SettingsTabId;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  { id: 'geral', label: 'Geral & Aparência', icon: SlidersHorizontal },
  { id: 'ia', label: 'Inteligência Artificial', icon: Cpu },
  { id: 'dados', label: 'Sincronização & Dados', icon: Database },
];

const ADMIN_SETTINGS_TAB: {
  id: SettingsTabId;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
} = { id: 'admin', label: 'Admin & Permissões', icon: ShieldCheck };

const KEYBOARD_SHORTCUTS: Array<{ keys: string; description: string }> = [
  { keys: 'Ctrl / Cmd + K', description: 'Abrir busca global e comandos rápidos' },
  { keys: 'N', description: 'Abrir captura rápida (quando fora de campos de texto)' },
  { keys: 'Ctrl / Cmd + Enter', description: 'Salvar formulário ou captura rápida' },
  { keys: 'Esc', description: 'Fechar modais, gavetas ou menus abertos' },
];

function readTabFromLocation(): SettingsTabId | 'acesso_redirect' | null {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get('tab');
  if (raw === 'acesso') return 'acesso_redirect';
  if (raw === 'geral' || raw === 'ia' || raw === 'dados' || raw === 'admin') {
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
  const { user, isAdmin, isTestMode, enterTestMode, exitTestMode, refreshUserProfile } = useAuth();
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
    openProfile,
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

  const visibleTabs = useMemo(
    () => (isAdmin ? [...BASE_SETTINGS_TABS, ADMIN_SETTINGS_TAB] : BASE_SETTINGS_TABS),
    [isAdmin]
  );

  const [activeTab, setActiveTab] = useState<SettingsTabId>(() => {
    if (settingsFocusSection) {
      return settingsFocusSection === 'admin' && !isAdmin ? 'geral' : settingsFocusSection;
    }
    const urlTab = readTabFromLocation();
    if (!urlTab || urlTab === 'acesso_redirect') return 'geral';
    if (urlTab === 'admin' && !isAdmin) return 'geral';
    return urlTab;
  });

  const selectTab = useCallback(
    (tab: SettingsTabId) => {
      const safeTab: SettingsTabId = tab === 'admin' && !isAdmin ? 'geral' : tab;
      setActiveTab(safeTab);
      if (typeof window !== 'undefined') {
        window.history.replaceState({}, '', toAppPath(`/configuracoes?tab=${safeTab}`));
      }
    },
    [isAdmin]
  );

  // Redirect legacy ?tab=acesso directly to /perfil?section=grupos and enforce admin-only tab
  useEffect(() => {
    const urlTab = readTabFromLocation();
    if (urlTab === 'acesso_redirect') {
      openProfile('grupos');
      return;
    }
    if (activeTab === 'admin' && !isAdmin) {
      setActiveTab('geral');
      if (typeof window !== 'undefined') {
        window.history.replaceState({}, '', toAppPath('/configuracoes?tab=geral'));
      }
    }
  }, [activeTab, isAdmin, openProfile]);

  useEffect(() => {
    const onPopState = () => {
      const urlTab = readTabFromLocation();
      if (urlTab === 'acesso_redirect') {
        openProfile('grupos');
        return;
      }
      if (urlTab) {
        setActiveTab(urlTab === 'admin' && !isAdmin ? 'geral' : urlTab);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [isAdmin, openProfile]);

  useEffect(() => {
    if (!settingsFocusSection) return;
    if (settingsFocusSection === 'admin' && !isAdmin) {
      clearSettingsFocusSection();
      return;
    }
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
  }, [settingsFocusSection, isAdmin, clearSettingsFocusSection]);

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

  const refreshFinanceSummary = useCallback(async () => {
    if (!effectiveStorageUid) {
      setFinanceSummary(null);
      return;
    }
    try {
      const summary = await loadFinanceStoreSummary(effectiveStorageUid, isTestMode);
      setFinanceSummary(summary);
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

  const financePendingCount =
    (financeSummary?.dirtyTxCount ?? 0) +
    (financeSummary?.deletedTxCount ?? 0) +
    (financeSummary?.dirtyConfigsCount ?? 0);

  return (
    <div className="max-w-4xl space-y-6">
      <header>
        <h1 className="font-display text-3xl font-semibold tracking-tight">Configurações</h1>
        <p className="mt-1.5 text-sm leading-relaxed text-[var(--muted)]">
          Preferências globais do Anotaí, inteligência artificial e sincronização unificada.
          {isAdmin ? ' Controle de permissões disponível na aba Admin & Permissões.' : ''}
        </p>
      </header>

      {/* Atalho para a Página de Perfil (/perfil) */}
      <button
        type="button"
        onClick={() => openProfile('grupos')}
        className="group flex w-full items-center justify-between gap-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 text-left transition-colors hover:border-[var(--accent)]/50 hover:bg-[var(--surface-subtle)]/60"
      >
        <div className="flex min-w-0 items-center gap-3.5">
          {user?.photoURL ? (
            <img
              src={user.photoURL}
              alt={user.displayName || 'Perfil'}
              className="h-11 w-11 shrink-0 rounded-full border border-[var(--border)] object-cover"
            />
          ) : (
            <span
              aria-hidden="true"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--accent)]/25 bg-[var(--accent-soft)] text-sm font-semibold text-[var(--accent)]"
            >
              {(user?.displayName || 'AN')
                .trim()
                .split(/\s+/)
                .slice(0, 2)
                .map((p) => p[0])
                .join('')
                .toUpperCase()}
            </span>
          )}
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[var(--foreground)] group-hover:text-[var(--accent)]">
              {user?.displayName || (isTestMode ? 'Você (Sandbox)' : 'Minha conta')}
            </p>
            <p className="truncate text-xs text-[var(--muted)]">
              Abrir Perfil: @username, casal, amigos, grupos e áreas da vida
            </p>
          </div>
        </div>
        <ArrowUpRight
          className="h-4 w-4 shrink-0 text-[var(--muted)] transition-colors group-hover:text-[var(--accent)]"
          strokeWidth={1.75}
        />
      </button>

      {/* Abas Principais (Admin & Permissões visível exclusivamente para Admin Master) */}
      <nav
        aria-label="Seções de Configurações"
        className="grid grid-cols-2 gap-1.5 border-b border-[var(--border)] pb-2.5 sm:flex sm:flex-wrap sm:items-center"
      >
        {visibleTabs.map((tab) => {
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

      {/* TAB 4: ADMIN & PERMISSÕES (exclusiva para Admin Master) */}
      {isAdmin && activeTab === 'admin' && (
        <div className="space-y-8">
          {user && !isTestMode ? (
            <AdminPermissionsSection
              currentUid={user.uid}
              currentEmail={user.email}
              currentPhotoUrl={user.photoURL}
              isTestMode={false}
              notify={notify}
              onRefreshOwnProfile={() => void refreshUserProfile()}
            />
          ) : (
            <section className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <div className="flex items-start gap-2.5">
                <ShieldCheck
                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]"
                  strokeWidth={1.75}
                />
                <div>
                  <h2 className="font-display text-lg font-semibold">Admin &amp; Permissões</h2>
                  <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[var(--muted)]">
                    A gestão de permissões por módulo e status de Admin Master na nuvem fica
                    desativada durante o Modo Sandbox. Entre com sua conta administradora no Google
                    para gerenciar os usuários cadastrados.
                  </p>
                </div>
              </div>
            </section>
          )}

          <AdminFeedbackTriageSection isTestMode={isTestMode} notify={notify} />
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

function PermissionSwitch({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${
        checked
          ? 'border-[var(--accent)] bg-[var(--accent)]'
          : 'border-[var(--border-strong)] bg-[var(--surface-subtle)]'
      }`}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-150 ${
          checked ? 'translate-x-5' : 'translate-x-0.5'
        }`}
      />
    </button>
  );
}

function getAdminUserInitials(name: string, email?: string): string {
  const source = (name || email || 'AN').trim();
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length === 0) return 'AN';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
}

function AdminPermissionsSection({
  currentUid,
  currentEmail,
  currentPhotoUrl,
  isTestMode,
  onRefreshOwnProfile,
  notify,
}: {
  currentUid: string;
  currentEmail: string;
  currentPhotoUrl?: string | null;
  isTestMode: boolean;
  onRefreshOwnProfile: () => void;
  notify: (text: string, tone?: 'neutral' | 'ok' | 'alert') => void;
}) {
  const [profiles, setProfiles] = useState<UserProfileDoc[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedUids, setExpandedUids] = useState<Record<string, boolean>>({});
  const [updatingUid, setUpdatingUid] = useState<string | null>(null);
  const [error, setError] = useState('');

  const loadProfiles = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const list = await listUserProfilesForAdmin();
      list.sort((a, b) => {
        if (a.ownerUid === currentUid) return -1;
        if (b.ownerUid === currentUid) return 1;
        const aAdmin = Boolean(a.isAdmin);
        const bAdmin = Boolean(b.isAdmin);
        if (aAdmin !== bAdmin) return aAdmin ? -1 : 1;
        return a.displayName.localeCompare(b.displayName, 'pt-BR');
      });
      setProfiles(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível listar os usuários.');
    } finally {
      setLoading(false);
    }
  }, [currentUid]);

  useEffect(() => {
    void loadProfiles();
  }, [loadProfiles]);

  const filteredProfiles = useMemo(() => {
    const raw = searchQuery.trim().toLowerCase();
    if (!raw) return profiles;
    const strippedAt = raw.startsWith('@') ? raw.slice(1) : raw;
    return profiles.filter((p) => {
      const name = (p.displayName || '').toLowerCase();
      const username = (p.username || '').toLowerCase();
      const email = (p.email || '').toLowerCase();
      const uid = (p.ownerUid || '').toLowerCase();
      return (
        name.includes(raw) ||
        (strippedAt.length > 0 && username.includes(strippedAt)) ||
        email.includes(raw) ||
        uid.includes(raw)
      );
    });
  }, [profiles, searchQuery]);

  const toggleExpanded = (uid: string) => {
    setExpandedUids((prev) => ({
      ...prev,
      [uid]: !prev[uid],
    }));
  };

  const handleCloudLookup = async (rawQuery: string) => {
    const trimmed = rawQuery.trim();
    if (!trimmed) return;
    setLoading(true);
    setError('');
    try {
      let targetUid = trimmed;
      if (trimmed.startsWith('@') || (!trimmed.includes('@') && /^[a-z0-9._]{3,30}$/.test(trimmed))) {
        const foundUser = await lookupUserByUsername({
          rawUsername: trimmed,
          currentUid,
          isTestMode,
        });
        if (foundUser) {
          targetUid = foundUser.uid;
        } else if (trimmed.startsWith('@')) {
          setError('Nenhum usuário encontrado com este @username.');
          return;
        }
      }
      const found = await lookupUserProfileByUid(targetUid);
      if (!found) {
        setError('Nenhum perfil encontrado em users/{uid} para esta busca.');
      } else {
        setProfiles((prev) => {
          const exists = prev.some((p) => p.ownerUid === found.ownerUid);
          return exists
            ? prev.map((p) => (p.ownerUid === found.ownerUid ? found : p))
            : [found, ...prev];
        });
        setExpandedUids((prev) => ({ ...prev, [found.ownerUid]: true }));
        notify(`Perfil de ${found.displayName} carregado.`, 'ok');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível consultar este usuário.');
    } finally {
      setLoading(false);
    }
  };

  const handleToggleModulePermission = async (
    profile: UserProfileDoc,
    key: keyof UserModulePermissions
  ) => {
    if (updatingUid) return;
    const currentPerms = resolvePermissionsForProfile(profile);
    const nextValue = !currentPerms[key];
    const nextPerms: UserModulePermissions = {
      ...currentPerms,
      [key]: nextValue,
    };

    if (countEnabledPermissions(nextPerms) === 0) {
      notify('Mantenha pelo menos um módulo liberado para este usuário.', 'neutral');
      return;
    }

    const isSelfProtected =
      profile.ownerUid === currentUid &&
      (key === 'anotai' || isBootstrapAdminEmail(currentEmail, true));
    if (isSelfProtected && !nextValue && key === 'anotai') {
      notify('Mantenha o módulo Anotaí (Core) ativo na sua própria conta Admin.', 'neutral');
      return;
    }

    const nextIsAdmin = Boolean(profile.isAdmin);
    const prevSnapshot = profile;
    setUpdatingUid(profile.ownerUid);
    setError('');
    setProfiles((prev) =>
      prev.map((p) =>
        p.ownerUid === profile.ownerUid ? { ...p, permissions: nextPerms } : p
      )
    );

    try {
      const saved = await updateUserPermissionsAsAdmin(
        profile.ownerUid,
        nextIsAdmin,
        nextPerms
      );
      setProfiles((prev) =>
        prev.map((p) =>
          p.ownerUid === profile.ownerUid
            ? {
                ...p,
                isAdmin: saved.isAdmin,
                permissions: saved.permissions,
                role: saved.role,
                modules: saved.modules,
              }
            : p
        )
      );
      const modMeta = PERMISSION_MODULE_ITEMS.find((m) => m.key === key);
      notify(
        `${modMeta?.label || key} ${nextValue ? 'liberado' : 'bloqueado'} para ${profile.displayName}.`,
        'ok'
      );
      if (profile.ownerUid === currentUid) {
        onRefreshOwnProfile();
      }
    } catch (err) {
      setProfiles((prev) =>
        prev.map((p) => (p.ownerUid === profile.ownerUid ? prevSnapshot : p))
      );
      setError(err instanceof Error ? err.message : 'Não foi possível salvar a permissão.');
    } finally {
      setUpdatingUid(null);
    }
  };

  const handleToggleBetaTester = async (profile: UserProfileDoc) => {
    if (updatingUid) return;
    const currentPerms = resolvePermissionsForProfile(profile);
    const nextValue = !Boolean(currentPerms.betaTester);
    const nextPerms: UserModulePermissions = {
      ...currentPerms,
      betaTester: nextValue,
    };
    const nextIsAdmin = Boolean(profile.isAdmin);
    const prevSnapshot = profile;

    setUpdatingUid(profile.ownerUid);
    setError('');
    setProfiles((prev) =>
      prev.map((p) =>
        p.ownerUid === profile.ownerUid ? { ...p, permissions: nextPerms } : p
      )
    );

    try {
      const saved = await updateUserPermissionsAsAdmin(
        profile.ownerUid,
        nextIsAdmin,
        nextPerms
      );
      setProfiles((prev) =>
        prev.map((p) =>
          p.ownerUid === profile.ownerUid
            ? {
                ...p,
                isAdmin: saved.isAdmin,
                permissions: saved.permissions,
                role: saved.role,
                modules: saved.modules,
              }
            : p
        )
      );
      notify(
        `Modo Teste (Sugestões) ${nextValue ? 'ativado' : 'desativado'} para ${profile.displayName}.`,
        'ok'
      );
      if (profile.ownerUid === currentUid) {
        onRefreshOwnProfile();
      }
    } catch (err) {
      setProfiles((prev) =>
        prev.map((p) => (p.ownerUid === profile.ownerUid ? prevSnapshot : p))
      );
      setError(
        err instanceof Error ? err.message : 'Não foi possível alterar o Modo Teste do usuário.'
      );
    } finally {
      setUpdatingUid(null);
    }
  };

  const handleToggleAdminMaster = async (profile: UserProfileDoc) => {
    if (updatingUid) return;
    const isSelf = profile.ownerUid === currentUid;
    const isBootstrapTarget = isBootstrapAdminEmail(profile.email, true);
    if (isSelf || isBootstrapTarget) {
      notify('O acesso de Admin Master desta conta principal está protegido.', 'neutral');
      return;
    }

    const currentPerms = resolvePermissionsForProfile(profile);
    const nextIsAdmin = !Boolean(profile.isAdmin);
    const prevSnapshot = profile;

    setUpdatingUid(profile.ownerUid);
    setError('');
    setProfiles((prev) =>
      prev.map((p) =>
        p.ownerUid === profile.ownerUid ? { ...p, isAdmin: nextIsAdmin } : p
      )
    );

    try {
      const saved = await updateUserPermissionsAsAdmin(
        profile.ownerUid,
        nextIsAdmin,
        currentPerms
      );
      setProfiles((prev) =>
        prev.map((p) =>
          p.ownerUid === profile.ownerUid
            ? {
                ...p,
                isAdmin: saved.isAdmin,
                permissions: saved.permissions,
                role: saved.role,
                modules: saved.modules,
              }
            : p
        )
      );
      notify(
        nextIsAdmin
          ? `${profile.displayName} promovido a Admin Master.`
          : `Status de Admin Master removido de ${profile.displayName}.`,
        'ok'
      );
    } catch (err) {
      setProfiles((prev) =>
        prev.map((p) => (p.ownerUid === profile.ownerUid ? prevSnapshot : p))
      );
      setError(err instanceof Error ? err.message : 'Não foi possível alterar o status de Admin.');
    } finally {
      setUpdatingUid(null);
    }
  };

  const trimmedSearch = searchQuery.trim();
  const canTryCloudLookup =
    trimmedSearch.length >= 3 && !trimmedSearch.includes(' ') && filteredProfiles.length === 0;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <ShieldCheck
            className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent)]"
            strokeWidth={1.75}
          />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-lg font-semibold">Admin &amp; Permissões</h2>
              {profiles.length > 0 && (
                <span className="font-mono-tabular text-xs text-[var(--muted)] tabular-nums">
                  {trimmedSearch
                    ? `${filteredProfiles.length} de ${profiles.length}`
                    : `${profiles.length} ${profiles.length === 1 ? 'usuário' : 'usuários'}`}
                </span>
              )}
            </div>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[var(--muted)]">
              Clique em um usuário para expandir e configurar módulos, Modo Teste e privilégios de
              Admin Master.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadProfiles()}
          disabled={loading}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-60"
        >
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
          )}
          <span>Atualizar usuários</span>
        </button>
      </div>

      {/* Campo rápido de busca/filtro no topo da lista */}
      <div className="space-y-2">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--muted)]"
            strokeWidth={1.75}
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (error) setError('');
            }}
            placeholder="Filtrar por nome ou @username..."
            aria-label="Filtrar usuários por nome ou @username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] pr-10 pl-10 text-base text-[var(--foreground)] placeholder:text-[var(--muted)] focus:border-[var(--accent)] focus:outline-none sm:min-h-[40px] sm:text-xs"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setError('');
              }}
              aria-label="Limpar filtro de usuários"
              className="absolute top-1/2 right-2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          )}
        </div>

        {error && (
          <p role="alert" className="text-xs text-[var(--status-alert)]">
            {error}
          </p>
        )}
      </div>

      {loading && profiles.length === 0 ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] py-10 text-xs text-[var(--muted)]">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Carregando usuários cadastrados...</span>
        </div>
      ) : profiles.length === 0 ? (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center text-xs text-[var(--muted)]">
          Nenhum usuário encontrado. Assim que novas contas entrarem com o Google, elas aparecerão
          aqui para gerenciamento.
        </div>
      ) : filteredProfiles.length === 0 ? (
        <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
          <p className="text-xs text-[var(--muted)]">
            Nenhum usuário listado corresponde a &ldquo;{trimmedSearch}&rdquo;.
          </p>
          {canTryCloudLookup && (
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleCloudLookup(trimmedSearch)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-50"
            >
              <Search className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Consultar @username ou UID na nuvem</span>
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] divide-y divide-[var(--border)]">
          {filteredProfiles.map((p) => {
            const isSelf = p.ownerUid === currentUid;
            const isBootstrapTarget = isBootstrapAdminEmail(p.email, true);
            const perms = resolvePermissionsForProfile(p);
            const enabledCount = countEnabledPermissions(perms);
            const allEnabled = enabledCount === 4;
            const busy = updatingUid === p.ownerUid;
            const adminProtected = isSelf || isBootstrapTarget;
            const isExpanded = Boolean(expandedUids[p.ownerUid]);
            const panelId = `admin-user-panel-${p.ownerUid}`;
            const secondaryIdentifier = p.username
              ? `@${p.username}`
              : p.email || 'Sem e-mail registrado';

            return (
              <div key={p.ownerUid}>
                {/* Linha compacta clicável (Acordeão) */}
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  aria-controls={panelId}
                  onClick={() => toggleExpanded(p.ownerUid)}
                  className="flex min-h-[58px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:bg-[var(--surface-subtle)]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)]"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    {isSelf && currentPhotoUrl ? (
                      <img
                        src={currentPhotoUrl}
                        alt={p.displayName}
                        referrerPolicy="no-referrer"
                        className="h-9 w-9 shrink-0 rounded-full border border-[var(--border)] object-cover"
                      />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--accent)]/25 bg-[var(--accent-soft)] text-xs font-semibold text-[var(--accent)]"
                      >
                        {getAdminUserInitials(p.displayName, p.email)}
                      </span>
                    )}

                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-[var(--foreground)]">
                        {p.displayName}
                        {isSelf ? ' (você)' : ''}
                      </p>
                      <p className="font-mono-tabular truncate text-xs text-[var(--muted)]">
                        {secondaryIdentifier}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                    {p.isAdmin && (
                      <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-[var(--accent)]/35 bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                        <ShieldCheck className="h-3 w-3 shrink-0" strokeWidth={1.85} />
                        <span>Admin</span>
                      </span>
                    )}
                    {Boolean(perms.betaTester) && (
                      <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--muted)]">
                        <FlaskConical className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                        <span>Modo Teste</span>
                      </span>
                    )}
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-[var(--muted)] transition-transform duration-150 ${
                        isExpanded ? 'rotate-180' : ''
                      }`}
                      strokeWidth={1.75}
                    />
                  </div>
                </button>

                {/* Painel expansível de permissões (recolhido por padrão) */}
                {isExpanded && (
                  <div
                    id={panelId}
                    className="space-y-4 border-t border-[var(--border)] bg-[var(--surface-subtle)]/35 px-4 py-4"
                  >
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--muted)]">
                      {p.email && <span className="font-mono-tabular">{p.email}</span>}
                      {p.email && (
                        <span className="text-[var(--muted-soft)]" aria-hidden="true">
                          ·
                        </span>
                      )}
                      <span className="font-mono-tabular tabular-nums">UID: {p.ownerUid}</span>
                      <span className="text-[var(--muted-soft)]" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-medium text-[var(--foreground)] tabular-nums">
                        {allEnabled ? 'Acesso completo' : `${enabledCount}/4 módulos ativos`}
                      </span>
                    </div>

                    {/* Switches independentes por módulo + Modo Teste (Sugestões) */}
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {PERMISSION_MODULE_ITEMS.map((item) => {
                        const checked = Boolean(perms[item.key]);
                        const disableLast = checked && enabledCount <= 1;
                        const disableSelfCore = isSelf && item.key === 'anotai' && checked;
                        const isDisabled = busy || disableLast || disableSelfCore;

                        return (
                          <div
                            key={item.key}
                            className="flex min-h-[56px] items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-[var(--foreground)]">
                                {item.label}
                              </p>
                              <p className="mt-0.5 text-[11px] leading-snug text-[var(--muted)]">
                                {item.description}
                              </p>
                            </div>
                            <PermissionSwitch
                              checked={checked}
                              disabled={isDisabled}
                              label={`${item.label} para ${p.displayName}`}
                              onChange={() => void handleToggleModulePermission(p, item.key)}
                            />
                          </div>
                        );
                      })}

                      <div className="flex min-h-[56px] items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 sm:col-span-2">
                        <div className="min-w-0">
                          <p className="flex items-center gap-1.5 text-xs font-semibold text-[var(--foreground)]">
                            <MessageSquarePlus
                              className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]"
                              strokeWidth={1.75}
                            />
                            <span>Modo Teste (Sugestões)</span>
                          </p>
                          <p className="mt-0.5 text-[11px] leading-snug text-[var(--muted)]">
                            Exibe o botão discreto &ldquo;Sugerir melhoria&rdquo; com captura
                            automática de contexto para envio de relatórios.
                          </p>
                        </div>
                        <PermissionSwitch
                          checked={Boolean(perms.betaTester)}
                          disabled={busy}
                          label={`Modo Teste (Sugestões) para ${p.displayName}`}
                          onChange={() => void handleToggleBetaTester(p)}
                        />
                      </div>
                    </div>

                    {/* Switch de promoção / remoção de Admin Master */}
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[var(--foreground)]">
                          Privilégio de Admin Master
                        </p>
                        <p className="mt-0.5 text-[11px] text-[var(--muted)]">
                          {adminProtected
                            ? 'Seu acesso principal de Admin Master está protegido contra remoção acidental.'
                            : 'Permite visualizar esta aba e gerenciar permissões de outros usuários.'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <span className="text-xs font-medium text-[var(--muted)]">
                          {p.isAdmin ? 'Ativo' : 'Desativado'}
                        </span>
                        <PermissionSwitch
                          checked={Boolean(p.isAdmin)}
                          disabled={busy || adminProtected}
                          label={`Admin Master para ${p.displayName}`}
                          onChange={() => void handleToggleAdminMaster(p)}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

type FeedbackFilterTab = 'pending' | 'accepted' | 'all';

const FEEDBACK_TYPE_META: Record<
  AppFeedbackType,
  {
    label: string;
    icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  }
> = {
  improvement: { label: 'Melhoria', icon: Sparkles },
  bug: { label: 'Bug / Erro', icon: Bug },
  idea: { label: 'Nova Ideia', icon: Lightbulb },
};

const FEEDBACK_STATUS_LABEL: Record<AppFeedbackStatus, string> = {
  pending: 'Pendente',
  accepted: 'Acatado',
  done: 'Concluído',
  dismissed: 'Descartado',
};

function formatFeedbackTimestamp(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(parsed);
}

function AdminFeedbackTriageSection({
  isTestMode,
  notify,
}: {
  isTestMode: boolean;
  notify: (text: string, tone?: 'neutral' | 'ok' | 'alert') => void;
}) {
  const [items, setItems] = useState<AppFeedbackItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<FeedbackFilterTab>('pending');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setLoading(true);
    setError('');
    const unsub = subscribeAppFeedbackForAdmin(
      isTestMode,
      (nextItems) => {
        setItems(nextItems);
        setLoading(false);
      },
      (err) => {
        setError(err.message || 'Não foi possível carregar os relatórios.');
        setLoading(false);
      }
    );
    return () => unsub();
  }, [isTestMode]);

  const pendingCount = useMemo(
    () => items.filter((item) => item.status === 'pending').length,
    [items]
  );
  const acceptedCount = useMemo(
    () => items.filter((item) => item.status === 'accepted').length,
    [items]
  );

  const visibleItems = useMemo(() => {
    if (filter === 'pending') return items.filter((item) => item.status === 'pending');
    if (filter === 'accepted') return items.filter((item) => item.status === 'accepted');
    return items;
  }, [filter, items]);

  const handleSetStatus = async (item: AppFeedbackItem, nextStatus: AppFeedbackStatus) => {
    if (busyId || item.status === nextStatus) return;
    setBusyId(item.id);
    setError('');
    try {
      await updateAppFeedbackStatus(item.id, nextStatus, isTestMode);
      const label = FEEDBACK_STATUS_LABEL[nextStatus];
      notify(`Relatório marcado como ${label.toLowerCase()}.`, 'ok');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Não foi possível atualizar o status do relatório.'
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="space-y-4 border-t border-[var(--border)] pt-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <MessageSquarePlus
            className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent)]"
            strokeWidth={1.75}
          />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-lg font-semibold">
                Relatórios &amp; Sugestões de Teste
              </h2>
              <span className="font-mono-tabular text-xs font-medium text-[var(--muted)] tabular-nums">
                {pendingCount === 0
                  ? 'Nenhum pendente'
                  : pendingCount === 1
                    ? '1 pendente'
                    : `${pendingCount} pendentes`}
              </span>
            </div>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[var(--muted)]">
              Caixa de triagem em tempo real com sugestões, ideias e relatos enviados pelos
              usuários com Modo Teste ativo.
            </p>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Filtrar relatórios de teste"
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'pending'}
            onClick={() => setFilter('pending')}
            className={`min-h-[34px] whitespace-nowrap rounded-md px-3 py-1 text-xs font-medium transition-colors tabular-nums ${
              filter === 'pending'
                ? 'bg-[var(--surface)] text-[var(--foreground)] shadow-sm'
                : 'text-[var(--muted)] hover:text-[var(--foreground)]'
            }`}
          >
            Pendentes ({pendingCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'accepted'}
            onClick={() => setFilter('accepted')}
            className={`min-h-[34px] whitespace-nowrap rounded-md px-3 py-1 text-xs font-medium transition-colors tabular-nums ${
              filter === 'accepted'
                ? 'bg-[var(--surface)] text-[var(--foreground)] shadow-sm'
                : 'text-[var(--muted)] hover:text-[var(--foreground)]'
            }`}
          >
            Acatados ({acceptedCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'all'}
            onClick={() => setFilter('all')}
            className={`min-h-[34px] whitespace-nowrap rounded-md px-3 py-1 text-xs font-medium transition-colors tabular-nums ${
              filter === 'all'
                ? 'bg-[var(--surface)] text-[var(--foreground)] shadow-sm'
                : 'text-[var(--muted)] hover:text-[var(--foreground)]'
            }`}
          >
            Todos ({items.length})
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-xs text-[var(--status-alert)]">
          {error}
        </p>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] py-10 text-xs text-[var(--muted)]">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Carregando relatórios de teste...</span>
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center text-xs text-[var(--muted)]">
          {filter === 'pending'
            ? 'Nenhum relatório pendente de triagem no momento.'
            : filter === 'accepted'
              ? 'Nenhum relatório marcado como acatado até agora.'
              : 'Nenhum relatório de teste recebido ainda.'}
        </div>
      ) : (
        <div className="space-y-3">
          {visibleItems.map((item) => {
            const typeMeta = FEEDBACK_TYPE_META[item.type];
            const TypeIcon = typeMeta.icon;
            const busy = busyId === item.id;

            return (
              <article
                key={item.id}
                className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      <span className="font-semibold text-[var(--foreground)]">
                        {item.userName}
                      </span>
                      {item.username && (
                        <span className="font-mono-tabular text-[var(--muted)]">
                          @{item.username}
                        </span>
                      )}
                      <span className="text-[var(--muted-soft)]" aria-hidden="true">
                        ·
                      </span>
                      <span className="inline-flex items-center gap-1 font-medium text-[var(--accent)]">
                        <TypeIcon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
                        <span>{typeMeta.label}</span>
                      </span>
                      <span className="text-[var(--muted-soft)]" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono-tabular text-[11px] text-[var(--muted)] tabular-nums">
                        {formatFeedbackTimestamp(item.createdAtIso)}
                      </span>
                    </div>

                    {/* Context Origin Badge */}
                    <div className="inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-[11px] text-[var(--foreground)]">
                      <span className="inline-flex items-center gap-1 font-mono-tabular">
                        <Compass className="h-3 w-3 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                        <span>{item.route}</span>
                      </span>
                      <span className="text-[var(--muted-soft)]" aria-hidden="true">
                        ·
                      </span>
                      <span className="inline-flex items-center gap-1 font-medium">
                        <Layers className="h-3 w-3 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                        <span>{item.contextLabel}</span>
                      </span>
                      <span className="text-[var(--muted-soft)]" aria-hidden="true">
                        ·
                      </span>
                      <span className="inline-flex items-center gap-1 text-[var(--muted)]">
                        {item.deviceInfo === 'Mobile' ? (
                          <Smartphone className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                        ) : (
                          <Monitor className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                        )}
                        <span>{item.deviceInfo}</span>
                      </span>
                    </div>
                  </div>

                  <span
                    className={`text-xs font-medium ${
                      item.status === 'done'
                        ? 'text-[var(--status-ok)]'
                        : item.status === 'accepted'
                          ? 'text-[var(--accent)]'
                          : item.status === 'dismissed'
                            ? 'text-[var(--muted-soft)]'
                            : 'text-[var(--status-warn)]'
                    }`}
                  >
                    {FEEDBACK_STATUS_LABEL[item.status]}
                  </span>
                </div>

                <p className="whitespace-pre-wrap text-sm leading-relaxed text-[var(--foreground)]">
                  {item.message}
                </p>

                <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3">
                  <button
                    type="button"
                    disabled={busy || item.status === 'accepted'}
                    onClick={() => void handleSetStatus(item, 'accepted')}
                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                      item.status === 'accepted'
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border)] bg-[var(--background)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
                    }`}
                  >
                    <Check className="h-3.5 w-3.5" strokeWidth={1.85} />
                    <span>Acatar</span>
                  </button>

                  <button
                    type="button"
                    disabled={busy || item.status === 'done'}
                    onClick={() => void handleSetStatus(item, 'done')}
                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                      item.status === 'done'
                        ? 'border-[var(--status-ok)] bg-[var(--status-ok-soft)] text-[var(--status-ok)]'
                        : 'border-[var(--border)] bg-[var(--background)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
                    }`}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.85} />
                    <span>Concluído</span>
                  </button>

                  <button
                    type="button"
                    disabled={busy || item.status === 'dismissed'}
                    onClick={() => void handleSetStatus(item, 'dismissed')}
                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                      item.status === 'dismissed'
                        ? 'border-[var(--border-strong)] bg-[var(--surface-subtle)] text-[var(--muted)]'
                        : 'border-[var(--border)] bg-[var(--background)] text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    <XCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Descartar</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

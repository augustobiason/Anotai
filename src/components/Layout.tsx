import React, { useEffect, useState } from 'react';
import {
  BookMarked,
  CalendarCheck2,
  ClipboardList,
  Cloud,
  Compass,
  FlaskConical,
  FolderKanban,
  Home,
  Inbox,
  Lightbulb,
  Lock,
  LogOut,
  Menu,
  MessageSquareText,
  Moon,
  Pencil,
  Plug,
  Plus,
  Radar,
  RefreshCw,
  Search,
  Settings,
  Sun,
  Target,
  Unlock,
  Wallet,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useAnotai } from '../context/AnotaiContext';
import { useCloudSync } from '../context/CloudSyncContext';
import type { ModuleId } from '../types/anotai';
import {
  FEATURED_STORAGE_KEY,
  addFeaturedEntry,
  getDefaultFeaturedEntries,
  moveFeaturedEntry,
  parseStoredFeaturedEntries,
  removeFeaturedEntry,
  resolveFeaturedEntries,
  type FeaturedEntryRef,
} from '../utils/featured';
import { canAccessModule } from '../utils/rbac';
import { getAllTipsForModule } from '../utils/tips';
import { AreaIcon } from './AreaIcon';
import {
  ContextualTipsPopup,
  TIPS_DISMISSED_STORAGE_KEY,
  TIPS_MODE_STORAGE_KEY,
} from './ContextualTipsPopup';
import { FeaturedEditorModal } from './FeaturedEditorModal';
import { PWAInstallButton } from './PWAInstallButton';

interface NavItem {
  id: ModuleId;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  stage?: number;
  disabled?: boolean;
  badge?: string;
  tooltip?: string;
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'inicio', label: 'Início', icon: Home },
  { id: 'entrada', label: 'Entrada', icon: Inbox },
  { id: 'areas', label: 'Áreas da vida', icon: Compass },
  { id: 'objetivos', label: 'Objetivos', icon: Target },
  { id: 'projetos', label: 'Projetos', icon: FolderKanban },
  { id: 'rotina', label: 'Rotina e hábitos', icon: CalendarCheck2 },
  { id: 'biblioteca', label: 'Biblioteca', icon: BookMarked },
  { id: 'integracoes', label: 'Integrações', icon: Plug },
  { id: 'radar', label: 'Radar', icon: Radar },
  { id: 'revisoes', label: 'Revisões', icon: ClipboardList },
  { id: 'financeiro', label: 'Financeiro', icon: Wallet },
  { id: 'configuracoes', label: 'Configurações', icon: Settings },
];

const MODULE_TITLES: Record<ModuleId, string> = {
  inicio: 'Início',
  entrada: 'Entrada',
  areas: 'Áreas da vida',
  objetivos: 'Objetivos',
  projetos: 'Projetos',
  rotina: 'Rotina e hábitos',
  biblioteca: 'Biblioteca',
  integracoes: 'Integrações',
  radar: 'Radar',
  revisoes: 'Revisões',
  financeiro: 'Financeiro',
  configuracoes: 'Configurações',
};

interface LayoutProps {
  children: React.ReactNode;
}

export function Layout({ children }: LayoutProps) {
  const {
    activeModule,
    setActiveModule,
    selectedAreaId,
    selectedProjectId,
    setSelectedAreaId,
    setSelectedProjectId,
    areas,
    projects,
    inboxCount,
    externalRefs,
    pendingRadarCount,
    openAiAssistant,
    pendingConflictsCount,
    vaultConfigured,
    isVaultUnlocked,
    openVaultModal,
    lockVault,
    isOnline,
    resolvedTheme,
    toggleTheme,
    setSearchOpen,
    openQuickCapture,
    openProjectWorkspace,
    openAreaDetail,
    notify,
    toasts,
    dismissToast,
  } = useAnotai();
  const { firebaseConfigured, isTestMode, user, userProfile, isFinanceOnly } = useAuth();
  const { syncing, syncNow, signOutSafely } = useCloudSync();

  const [moreOpen, setMoreOpen] = useState(false);
  const [featuredEditorOpen, setFeaturedEditorOpen] = useState(false);

  const featuredStorageKey = user?.uid
    ? `${FEATURED_STORAGE_KEY}_${user.uid}`
    : FEATURED_STORAGE_KEY;

  // Editable "Em destaque" entries (persisted per-UID; null = not yet customized -> use default)
  const [customFeatured, setCustomFeatured] = useState<FeaturedEntryRef[] | null>(() => {
    try {
      return parseStoredFeaturedEntries(window.localStorage.getItem(featuredStorageKey));
    } catch {
      return null;
    }
  });

  useEffect(() => {
    try {
      setCustomFeatured(
        parseStoredFeaturedEntries(window.localStorage.getItem(featuredStorageKey))
      );
    } catch {
      setCustomFeatured(null);
    }
  }, [featuredStorageKey]);

  const activeFeaturedRefs =
    customFeatured !== null ? customFeatured : getDefaultFeaturedEntries(projects);

  const resolvedFeatured = resolveFeaturedEntries(activeFeaturedRefs, projects, areas);

  const persistFeatured = (next: FeaturedEntryRef[] | null) => {
    setCustomFeatured(next);
    try {
      if (next === null) {
        window.localStorage.removeItem(featuredStorageKey);
      } else {
        window.localStorage.setItem(featuredStorageKey, JSON.stringify(next));
      }
    } catch {
      // Ignore storage quota / private-mode errors
    }
  };

  // Guided contextual tips mode (persisted locally & synchronized with SettingsView)
  const [tipsEnabled, setTipsEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(TIPS_MODE_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const [dismissedTipIds, setDismissedTipIds] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem(TIPS_DISMISSED_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    const syncTipsFromStorage = () => {
      try {
        setTipsEnabled(window.localStorage.getItem(TIPS_MODE_STORAGE_KEY) === 'true');
        const raw = window.localStorage.getItem(TIPS_DISMISSED_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        setDismissedTipIds(
          Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []
        );
      } catch {
        // Ignore storage errors
      }
    };
    window.addEventListener('anotai-tips-changed', syncTipsFromStorage);
    return () => window.removeEventListener('anotai-tips-changed', syncTipsFromStorage);
  }, []);

  const setAndBroadcastTipsEnabled = (next: boolean) => {
    setTipsEnabled(next);
    try {
      window.localStorage.setItem(TIPS_MODE_STORAGE_KEY, String(next));
    } catch {
      // Ignore
    }
    window.dispatchEvent(new Event('anotai-tips-changed'));
  };

  const setAndBroadcastDismissedTips = (next: string[]) => {
    setDismissedTipIds(next);
    try {
      window.localStorage.setItem(TIPS_DISMISSED_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore
    }
    window.dispatchEvent(new Event('anotai-tips-changed'));
  };

  const handleToggleTipsMode = () => {
    const next = !tipsEnabled;
    setAndBroadcastTipsEnabled(next);
    notify(
      next
        ? 'Modo de dicas ativado. Pequenos avisos acompanham cada página.'
        : 'Modo de dicas desativado.',
      'neutral'
    );
  };

  const handleDismissTip = (tipId: string) => {
    if (dismissedTipIds.includes(tipId)) return;
    setAndBroadcastDismissedTips([...dismissedTipIds, tipId]);
  };

  const handleRestoreModuleTips = (module: ModuleId) => {
    const idsToRestore = new Set(getAllTipsForModule(module).map((t) => t.id));
    setAndBroadcastDismissedTips(dismissedTipIds.filter((id) => !idsToRestore.has(id)));
  };

  useEffect(() => {
    if (!moreOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [moreOpen]);

  const selectedArea = selectedAreaId ? areas.find((a) => a.id === selectedAreaId) : null;
  const selectedProject = selectedProjectId
    ? projects.find((p) => p.id === selectedProjectId)
    : null;

  const coreNav = NAV_ITEMS.filter((i) => !i.stage && i.id !== 'configuracoes');
  const plannedNav = NAV_ITEMS.filter((i) => Boolean(i.stage));
  const pinnedProjectIds = new Set(
    resolvedFeatured.filter((f) => f.kind === 'project').map((f) => f.id)
  );
  const pinnedAreaIds = new Set(
    resolvedFeatured.filter((f) => f.kind === 'area').map((f) => f.id)
  );

  // Delegate layout directly to the integrated Financeiro module shell (avoids double sidebars/headers)
  if (activeModule === 'financeiro' && (!userProfile || canAccessModule(userProfile, 'financeiro'))) {
    return <>{children}</>;
  }

  // Clean isolated shell for finance_only accounts (no Anotaí sidebar, mobile tab bar, capture, search, or AI drawer)
  if (isFinanceOnly) {
    return (
      <div className="flex min-h-screen flex-col bg-[var(--background)] text-[var(--foreground)]">
        <header className="sticky top-0 z-20 border-b border-[var(--border)] bg-[var(--background)]/95 backdrop-blur-sm">
          <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="font-display text-lg font-semibold tracking-tight text-[var(--foreground)]">
                Anotaí
              </span>
              <span className="text-[var(--muted-soft)]" aria-hidden="true">
                ·
              </span>
              <span className="truncate text-xs font-medium text-[var(--accent)]">Financeiro</span>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {user && (
                <div className="hidden text-right sm:block">
                  <p className="max-w-[180px] truncate text-xs font-medium text-[var(--foreground)]">
                    {user.displayName}
                  </p>
                  <p className="max-w-[180px] truncate text-[11px] text-[var(--muted)]">
                    {user.email}
                  </p>
                </div>
              )}
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={resolvedTheme === 'dark' ? 'Ativar modo claro' : 'Ativar modo escuro'}
                title={resolvedTheme === 'dark' ? 'Modo claro' : 'Modo escuro'}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]"
              >
                {resolvedTheme === 'dark' ? (
                  <Sun className="h-4 w-4" strokeWidth={1.75} />
                ) : (
                  <Moon className="h-4 w-4" strokeWidth={1.75} />
                )}
              </button>
              <button
                type="button"
                onClick={() => void signOutSafely()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
              >
                <LogOut className="h-3.5 w-3.5 text-[var(--muted)]" strokeWidth={1.75} />
                <span>Sair</span>
              </button>
            </div>
          </div>
        </header>

        {!isOnline && (
          <div
            role="status"
            className="flex items-center justify-center gap-2 border-b border-[var(--border)] bg-[var(--status-warn-soft)] px-4 py-1.5 text-xs text-[var(--status-warn)]"
          >
            <WifiOff className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span>Sem conexão — exibindo cópia local offline neste aparelho.</span>
          </div>
        )}

        <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-12 pt-6 sm:px-6 lg:px-8 lg:pt-8">
          {children}
        </main>

        {toasts.length > 0 && (
          <div
            aria-live="polite"
            className="pointer-events-none fixed bottom-6 right-4 z-30 flex flex-col gap-2 lg:right-6"
          >
            {toasts.map((toast) => (
              <div
                key={toast.id}
                className="pointer-events-auto flex items-center gap-3 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-2.5 text-xs font-medium text-[var(--foreground)]"
              >
                <span>{toast.text}</span>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  aria-label="Dispensar aviso"
                  className="text-[var(--muted)] hover:text-[var(--foreground)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  const testModeBanner = isTestMode ? (
    <div
      role="status"
      className="sticky top-0 z-40 flex h-9 shrink-0 items-center justify-between gap-3 border-b border-[var(--accent)]/25 bg-[var(--accent-soft)] px-4 text-xs text-[var(--foreground)] lg:px-6"
    >
      <span className="flex min-w-0 items-center gap-2 font-medium">
        <FlaskConical className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.85} />
        <span className="truncate">Modo de Teste · Dados fictícios locais</span>
      </span>
      <button
        type="button"
        onClick={() => void signOutSafely()}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[var(--accent)]/35 bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-foreground)]"
      >
        <LogOut className="h-3 w-3" strokeWidth={1.9} />
        <span>Sair do teste</span>
      </button>
    </div>
  ) : null;

  return (
    <div className="flex min-h-screen flex-col bg-[var(--background)] text-[var(--foreground)]">
      {testModeBanner}
      {/* Desktop Sidebar */}
      <aside
        className={`fixed left-0 z-30 hidden w-64 flex-col border-r border-[var(--border)] bg-[var(--surface-subtle)] lg:flex ${
          isTestMode ? 'bottom-0 top-9' : 'inset-y-0'
        }`}
      >
        <div className="flex h-14 items-center justify-between border-b border-[var(--border)] px-5">
          <button
            type="button"
            onClick={() => setActiveModule('inicio')}
            className="flex shrink-0 items-center whitespace-nowrap font-display text-xl font-semibold tracking-tight text-[var(--foreground)]"
          >
            Anotaí
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={resolvedTheme === 'dark' ? 'Ativar modo claro' : 'Ativar modo escuro'}
            title={resolvedTheme === 'dark' ? 'Modo claro' : 'Modo escuro'}
            className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          >
            {resolvedTheme === 'dark' ? (
              <Sun className="h-4 w-4" strokeWidth={1.75} />
            ) : (
              <Moon className="h-4 w-4" strokeWidth={1.75} />
            )}
          </button>
        </div>

        <div className="p-3">
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="flex w-full items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--foreground)]"
          >
            <span className="flex items-center gap-2">
              <Search className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>Buscar...</span>
            </span>
            <span className="font-mono-tabular text-[11px] text-[var(--muted-soft)]">Ctrl K</span>
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 pb-4" aria-label="Navegação principal">
          <ul className="space-y-0.5">
            {coreNav.map((item) => {
              const Icon = item.icon;
              const viewingPinnedProject =
                activeModule === 'projetos' &&
                selectedProjectId != null &&
                pinnedProjectIds.has(selectedProjectId);
              const viewingPinnedArea =
                activeModule === 'areas' &&
                selectedAreaId != null &&
                pinnedAreaIds.has(selectedAreaId);
              const isActive =
                !item.disabled &&
                activeModule === item.id &&
                !(item.id === 'projetos' && viewingPinnedProject) &&
                !(item.id === 'areas' && viewingPinnedArea);
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    disabled={item.disabled}
                    aria-disabled={item.disabled ? 'true' : undefined}
                    aria-current={isActive ? 'page' : undefined}
                    title={item.tooltip}
                    onClick={() => {
                      if (!item.disabled) setActiveModule(item.id);
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm transition-colors ${
                      item.disabled
                        ? 'cursor-not-allowed font-medium text-[var(--muted)] opacity-55'
                        : isActive
                          ? 'bg-[var(--surface)] font-semibold text-[var(--accent)]'
                          : 'font-medium text-[var(--foreground)] hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          isActive ? 'text-[var(--accent)]' : 'text-[var(--muted)]'
                        }`}
                        strokeWidth={1.75}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge && (
                      <span className="shrink-0 rounded-md border border-[var(--border)] bg-[var(--background)]/70 px-1.5 py-0.5 text-[10px] font-medium text-[var(--muted-soft)]">
                        {item.badge}
                      </span>
                    )}
                    {item.id === 'entrada' && inboxCount > 0 && (
                      <span className="font-mono-tabular text-xs text-[var(--muted)]">
                        {inboxCount}
                      </span>
                    )}
                    {item.id === 'integracoes' && externalRefs.length > 0 && (
                      <span className="font-mono-tabular text-xs text-[var(--muted)]">
                        {externalRefs.length}
                      </span>
                    )}
                    {item.id === 'radar' && pendingRadarCount > 0 && (
                      <span className="font-mono-tabular text-xs text-[var(--muted)]">
                        {pendingRadarCount}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="mt-6 border-t border-[var(--border)] pt-4">
            <div className="flex items-center justify-between px-3 pb-1.5">
              <p className="text-xs text-[var(--muted-soft)]">Em destaque</p>
              <button
                type="button"
                onClick={() => setFeaturedEditorOpen(true)}
                aria-label="Editar seção Em destaque"
                title="Adicionar, remover ou reordenar destaques"
                className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted-soft)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
              >
                <Pencil className="h-3 w-3" strokeWidth={1.75} />
              </button>
            </div>
            {resolvedFeatured.length === 0 ? (
              <button
                type="button"
                onClick={() => setFeaturedEditorOpen(true)}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs text-[var(--muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
              >
                <Plus className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.9} />
                <span>Adicionar destaque</span>
              </button>
            ) : (
              <ul className="space-y-0.5">
                {resolvedFeatured.map((entry) => {
                  const isEntryActive =
                    (entry.kind === 'project' &&
                      activeModule === 'projetos' &&
                      selectedProjectId === entry.id) ||
                    (entry.kind === 'area' &&
                      activeModule === 'areas' &&
                      selectedAreaId === entry.id);
                  return (
                    <li key={entry.key}>
                      <button
                        type="button"
                        onClick={() => {
                          if (entry.kind === 'project') openProjectWorkspace(entry.id);
                          else openAreaDetail(entry.id);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                          isEntryActive
                            ? 'bg-[var(--surface)] font-semibold text-[var(--accent)]'
                            : 'text-[var(--foreground)] hover:bg-[var(--surface-hover)]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          {entry.kind === 'area' && entry.areaIcon && (
                            <AreaIcon
                              icon={entry.areaIcon}
                              className={`h-3.5 w-3.5 shrink-0 ${
                                isEntryActive ? 'text-[var(--accent)]' : 'text-[var(--muted)]'
                              }`}
                            />
                          )}
                          <span className="truncate">{entry.label}</span>
                        </span>
                        <span className="font-mono-tabular shrink-0 text-[11px] text-[var(--muted-soft)]">
                          {entry.meta}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {plannedNav.length > 0 && (
            <div className="mt-6 border-t border-[var(--border)] pt-4">
              <p className="px-3 pb-1.5 text-xs text-[var(--muted-soft)]">Próximas etapas</p>
              <ul className="space-y-0.5">
                {plannedNav.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeModule === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => setActiveModule(item.id)}
                        aria-current={isActive ? 'page' : undefined}
                        className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm transition-colors ${
                          isActive
                            ? 'bg-[var(--surface)] font-medium text-[var(--foreground)]'
                            : 'text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 truncate">
                          <Icon className="h-4 w-4 shrink-0 opacity-75" strokeWidth={1.75} />
                          <span className="truncate">{item.label}</span>
                        </span>
                        <span className="font-mono-tabular text-[11px] text-[var(--muted-soft)]">
                          E{item.stage}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </nav>

        <div className="space-y-0.5 border-t border-[var(--border)] p-3">
          {vaultConfigured && (
            <button
              type="button"
              onClick={() => {
                if (isVaultUnlocked) {
                  void lockVault('Cofre trancado.');
                } else {
                  openVaultModal('unlock');
                }
              }}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm font-medium text-[var(--muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
            >
              <span className="flex items-center gap-2.5 truncate">
                {isVaultUnlocked ? (
                  <Unlock
                    className="h-4 w-4 shrink-0 text-[var(--accent)]"
                    strokeWidth={1.75}
                  />
                ) : (
                  <Lock className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                )}
                <span className="truncate">
                  {isVaultUnlocked ? 'Trancar cofre' : 'Cofre trancado'}
                </span>
              </span>
            </button>
          )}
          <PWAInstallButton variant="sidebar" />
          <button
            type="button"
            onClick={() => openAiAssistant()}
            className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-hover)]"
          >
            <MessageSquareText
              className="h-4 w-4 shrink-0 text-[var(--accent)]"
              strokeWidth={1.75}
            />
            <span className="truncate">Assistente IA</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveModule('configuracoes')}
            aria-current={activeModule === 'configuracoes' ? 'page' : undefined}
            className={`flex w-full items-center justify-between gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors ${
              activeModule === 'configuracoes'
                ? 'bg-[var(--surface)] font-semibold text-[var(--accent)]'
                : 'font-medium text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]'
            }`}
          >
            <span className="flex items-center gap-2.5 truncate">
              <Settings className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>Configurações</span>
            </span>
            {pendingConflictsCount > 0 && (
              <span
                className="font-mono-tabular text-xs font-medium text-[var(--status-warn)]"
                title={`${pendingConflictsCount} conflito(s) pendente(s)`}
              >
                {pendingConflictsCount}
              </span>
            )}
          </button>

          {(firebaseConfigured || isTestMode) && user && (
            <div className="mt-1 border-t border-[var(--border)] pt-2">
              <div className="flex items-center justify-between gap-1.5 rounded-lg px-2.5 py-1.5">
                <button
                  type="button"
                  onClick={() => setActiveModule('configuracoes')}
                  title={user.email || user.displayName}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="truncate text-xs font-medium text-[var(--foreground)]">
                    {user.displayName}
                  </p>
                  <p className="truncate text-[11px] text-[var(--muted-soft)]">
                    {isTestMode
                      ? 'Sem envio à nuvem'
                      : syncing
                        ? 'Sincronizando...'
                        : user.email}
                  </p>
                </button>
                {!isTestMode && (
                  <button
                    type="button"
                    onClick={() => void syncNow()}
                    disabled={syncing || !isOnline}
                    aria-label="Sincronizar com a nuvem"
                    title="Sincronizar agora"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${syncing ? 'animate-spin text-[var(--accent)]' : ''}`}
                      strokeWidth={1.75}
                    />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void signOutSafely()}
                  aria-label={isTestMode ? 'Sair do teste' : 'Sair da conta'}
                  title={isTestMode ? 'Sair do teste' : 'Sair da conta'}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                >
                  <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
                </button>
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex flex-1 flex-col lg:pl-64">
        {/* Desktop Top Header (14px height = 56px, clean 2-slot breadcrumb + 1 primary CTA) */}
        <header
          className={`sticky z-20 hidden h-14 items-center justify-between gap-8 border-b border-[var(--border)] bg-[var(--background)]/95 px-8 backdrop-blur-sm lg:flex ${
            isTestMode ? 'top-9' : 'top-0'
          }`}
        >
          <nav aria-label="Caminho atual" className="flex min-w-0 items-center gap-2 text-sm">
            <button
              type="button"
              onClick={() => {
                setSelectedAreaId(null);
                setSelectedProjectId(null);
              }}
              className={`whitespace-nowrap transition-colors ${
                selectedArea || selectedProject
                  ? 'text-[var(--muted)] hover:text-[var(--foreground)]'
                  : 'font-medium text-[var(--foreground)]'
              }`}
            >
              {MODULE_TITLES[activeModule]}
            </button>
            {selectedArea && (
              <>
                <span className="text-[var(--muted-soft)]" aria-hidden="true">
                  /
                </span>
                <span className="truncate font-medium text-[var(--foreground)]">
                  {selectedArea.name}
                </span>
              </>
            )}
            {selectedProject && (
              <>
                <span className="text-[var(--muted-soft)]" aria-hidden="true">
                  /
                </span>
                <span className="truncate font-medium text-[var(--foreground)]">
                  {selectedProject.name}
                </span>
              </>
            )}
          </nav>

          <div className="flex shrink-0 items-center gap-2.5">
            {!isOnline && (
              <span className="flex items-center gap-1.5 text-xs text-[var(--status-warn)] whitespace-nowrap">
                <WifiOff className="h-3.5 w-3.5" strokeWidth={1.75} />
                Modo offline
              </span>
            )}
            <button
              type="button"
              onClick={handleToggleTipsMode}
              aria-pressed={tipsEnabled}
              title={tipsEnabled ? 'Desativar modo de dicas' : 'Ativar modo de dicas contextuais'}
              className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                tipsEnabled
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border)] text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]'
              }`}
            >
              <Lightbulb className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>Dicas</span>
            </button>
            <button
              type="button"
              onClick={() => openQuickCapture()}
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)]"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
              Capturar
            </button>
          </div>
        </header>

        {/* Mobile Compact Top Bar (52px) */}
        <header
          className={`sticky z-20 flex h-[52px] items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--background)]/95 px-4 backdrop-blur-sm lg:hidden ${
            isTestMode ? 'top-9' : 'top-0'
          }`}
        >
          <button
            type="button"
            onClick={() => setActiveModule('inicio')}
            className="flex shrink-0 items-center whitespace-nowrap font-display text-lg font-semibold tracking-tight"
          >
            Anotaí
          </button>
          <span className="truncate text-xs font-medium text-[var(--muted)]">
            {selectedProject?.name ?? selectedArea?.name ?? MODULE_TITLES[activeModule]}
          </span>
          <div className="flex shrink-0 items-center gap-0.5">
            {vaultConfigured && (
              <button
                type="button"
                onClick={() => {
                  if (isVaultUnlocked) {
                    void lockVault('Cofre trancado.');
                  } else {
                    openVaultModal('unlock');
                  }
                }}
                aria-label={isVaultUnlocked ? 'Trancar cofre' : 'Desbloquear cofre'}
                className="flex h-11 w-10 items-center justify-center rounded-lg text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
              >
                {isVaultUnlocked ? (
                  <Unlock className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
                ) : (
                  <Lock className="h-4 w-4" strokeWidth={1.75} />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={handleToggleTipsMode}
              aria-pressed={tipsEnabled}
              aria-label={tipsEnabled ? 'Desativar modo de dicas' : 'Ativar modo de dicas'}
              className={`flex h-11 w-9 items-center justify-center rounded-lg transition-colors ${
                tipsEnabled
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
              }`}
            >
              <Lightbulb className="h-4 w-4" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Abrir busca global"
              className="flex h-11 w-9 items-center justify-center rounded-lg text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
            >
              <Search className="h-4 w-4" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={resolvedTheme === 'dark' ? 'Ativar modo claro' : 'Ativar modo escuro'}
              className="flex h-11 w-10 items-center justify-center rounded-lg text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
            >
              {resolvedTheme === 'dark' ? (
                <Sun className="h-4 w-4" strokeWidth={1.75} />
              ) : (
                <Moon className="h-4 w-4" strokeWidth={1.75} />
              )}
            </button>
          </div>
        </header>

        {/* Calm offline notice (desktop & mobile, zero pulse/telemetry) */}
        {!isOnline && (
          <div
            role="status"
            className="flex items-center justify-center gap-2 border-b border-[var(--border)] bg-[var(--status-warn-soft)] px-4 py-1.5 text-xs text-[var(--status-warn)]"
          >
            <WifiOff className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span>Sem conexão — trabalhando offline com salvamento local no dispositivo.</span>
          </div>
        )}

        {/* Viewport Content */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-24 pt-6 sm:px-6 lg:px-8 lg:pb-14 lg:pt-8">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar (64px; total fixed with 52px top = 116px ≈ 13.7% <= 15% cap) */}
      <nav
        aria-label="Navegação móvel"
        className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-md lg:hidden"
      >
        <div className="grid h-16 grid-cols-5 items-center">
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              setActiveModule('inicio');
            }}
            className={`flex h-full min-h-[44px] flex-col items-center justify-center gap-0.5 ${
              activeModule === 'inicio' ? 'text-[var(--accent)]' : 'text-[var(--muted)]'
            }`}
          >
            <Home className="h-5 w-5" strokeWidth={activeModule === 'inicio' ? 2.1 : 1.75} />
            <span className="text-[10px] font-medium">Início</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              setActiveModule('entrada');
            }}
            className={`relative flex h-full min-h-[44px] flex-col items-center justify-center gap-0.5 ${
              activeModule === 'entrada' ? 'text-[var(--accent)]' : 'text-[var(--muted)]'
            }`}
          >
            <Inbox className="h-5 w-5" strokeWidth={activeModule === 'entrada' ? 2.1 : 1.75} />
            <span className="text-[10px] font-medium">
              Entrada{inboxCount > 0 ? ` (${inboxCount})` : ''}
            </span>
          </button>

          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={() => openQuickCapture()}
              aria-label="Nova captura rápida"
              className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--accent-foreground)] transition-transform active:scale-95"
            >
              <Plus className="h-5 w-5" strokeWidth={2.2} />
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              setActiveModule('projetos');
            }}
            className={`flex h-full min-h-[44px] flex-col items-center justify-center gap-0.5 ${
              activeModule === 'projetos' ? 'text-[var(--accent)]' : 'text-[var(--muted)]'
            }`}
          >
            <FolderKanban
              className="h-5 w-5"
              strokeWidth={activeModule === 'projetos' ? 2.1 : 1.75}
            />
            <span className="text-[10px] font-medium">Projetos</span>
          </button>

          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-expanded={moreOpen}
            className={`flex h-full min-h-[44px] flex-col items-center justify-center gap-0.5 ${
              moreOpen ? 'text-[var(--accent)]' : 'text-[var(--muted)]'
            }`}
          >
            <Menu className="h-5 w-5" strokeWidth={1.75} />
            <span className="text-[10px] font-medium">Mais</span>
          </button>
        </div>
      </nav>

      {/* Mobile "Mais" Bottom Sheet */}
      {moreOpen && (
        <div
          className="fixed inset-0 z-40 flex items-end bg-black/50 backdrop-blur-[2px] lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Todos os módulos"
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="pb-safe w-full rounded-t-2xl border-t border-[var(--border)] bg-[var(--surface)] px-5 pb-6 pt-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)]" />
            <div className="flex items-center justify-between pb-3">
              <h2 className="font-display text-base font-semibold">Módulos do Anotaí</h2>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Fechar menu de módulos"
                className="flex h-10 w-10 items-center justify-center rounded-lg text-[var(--muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-[72vh] overflow-y-auto">
              <div className="mb-3 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]/60 p-3">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[var(--muted)]">Em destaque</span>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      setFeaturedEditorOpen(true);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)]"
                  >
                    <Pencil className="h-3 w-3" strokeWidth={1.75} />
                    Editar
                  </button>
                </div>
                {resolvedFeatured.length === 0 ? (
                  <p className="text-xs text-[var(--muted-soft)]">
                    Nenhum atalho fixado ainda.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {resolvedFeatured.map((entry) => (
                      <button
                        key={entry.key}
                        type="button"
                        onClick={() => {
                          setMoreOpen(false);
                          if (entry.kind === 'project') openProjectWorkspace(entry.id);
                          else openAreaDetail(entry.id);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)]"
                      >
                        {entry.kind === 'area' && entry.areaIcon && (
                          <AreaIcon
                            icon={entry.areaIcon}
                            className="h-3 w-3 text-[var(--accent)]"
                          />
                        )}
                        <span>{entry.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <ul className="divide-y divide-[var(--border)]">
              <li>
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    openAiAssistant();
                  }}
                  className="flex min-h-[48px] w-full items-center justify-between gap-3 py-2.5 text-left text-sm font-medium text-[var(--foreground)]"
                >
                  <span className="flex items-center gap-3">
                    <MessageSquareText
                      className="h-4 w-4 text-[var(--accent)]"
                      strokeWidth={1.75}
                    />
                    <span>Assistente IA</span>
                  </span>
                  <span className="text-xs text-[var(--muted)]">Abrir</span>
                </button>
              </li>
              {NAV_ITEMS.filter(
                (i) => i.id !== 'inicio' && i.id !== 'entrada' && i.id !== 'projetos'
              ).map((item) => {
                const Icon = item.icon;
                const isActive = !item.disabled && activeModule === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      disabled={item.disabled}
                      aria-disabled={item.disabled ? 'true' : undefined}
                      title={item.tooltip}
                      onClick={() => {
                        if (item.disabled) return;
                        setActiveModule(item.id);
                        setMoreOpen(false);
                      }}
                      className={`flex min-h-[48px] w-full items-center justify-between gap-3 py-2.5 text-left text-sm ${
                        item.disabled
                          ? 'cursor-not-allowed text-[var(--muted)] opacity-55'
                          : isActive
                            ? 'font-semibold text-[var(--accent)]'
                            : 'text-[var(--foreground)]'
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <Icon className="h-4 w-4 text-[var(--muted)]" strokeWidth={1.75} />
                        <span>{item.label}</span>
                      </span>
                      {item.badge && (
                        <span className="shrink-0 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muted-soft)]">
                          {item.badge}
                        </span>
                      )}
                      {item.id === 'integracoes' && externalRefs.length > 0 && (
                        <span className="font-mono-tabular text-xs text-[var(--muted)]">
                          {externalRefs.length}
                        </span>
                      )}
                      {item.id === 'radar' && pendingRadarCount > 0 && (
                        <span className="font-mono-tabular text-xs text-[var(--muted)]">
                          {pendingRadarCount}
                        </span>
                      )}
                      {item.stage && (
                        <span className="font-mono-tabular text-xs text-[var(--muted-soft)]">
                          Etapa {item.stage}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
              {(firebaseConfigured || isTestMode) && user && (
                <li>
                  <div className="flex min-h-[52px] items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-[var(--foreground)]">
                        {user.displayName}
                      </p>
                      <p className="truncate text-[11px] text-[var(--muted)]">
                        {isTestMode ? 'Dados fictícios locais (sem nuvem)' : user.email}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {!isTestMode && (
                        <button
                          type="button"
                          onClick={() => {
                            setMoreOpen(false);
                            void syncNow();
                          }}
                          disabled={syncing || !isOnline}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] disabled:opacity-50"
                        >
                          <Cloud className="h-3.5 w-3.5 text-[var(--accent)]" />
                          {syncing ? 'Sincronizando' : 'Sincronizar'}
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={isTestMode ? 'Sair do teste' : 'Sair da conta'}
                        onClick={() => {
                          setMoreOpen(false);
                          void signOutSafely();
                        }}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--muted)]"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        {isTestMode && <span>Sair do teste</span>}
                      </button>
                    </div>
                  </div>
                </li>
              )}
            </ul>
            </div>
          </div>
        </div>
      )}

      {/* Editable "Em destaque" modal */}
      {featuredEditorOpen && (
        <FeaturedEditorModal
          entries={activeFeaturedRefs}
          projects={projects}
          areas={areas}
          onAdd={(entry) => persistFeatured(addFeaturedEntry(activeFeaturedRefs, entry))}
          onRemove={(entry) => persistFeatured(removeFeaturedEntry(activeFeaturedRefs, entry))}
          onMove={(entry, dir) =>
            persistFeatured(moveFeaturedEntry(activeFeaturedRefs, entry, dir))
          }
          onResetDefault={() => {
            persistFeatured(null);
            notify('Destaques restaurados para o padrão.', 'neutral');
          }}
          onClose={() => setFeaturedEditorOpen(false)}
        />
      )}

      {/* Contextual Guided Tips Mode Pop-up */}
      <ContextualTipsPopup
        enabled={tipsEnabled}
        activeModule={activeModule}
        moduleTitle={MODULE_TITLES[activeModule]}
        dismissedIds={dismissedTipIds}
        onDismissTip={handleDismissTip}
        onRestoreModuleTips={handleRestoreModuleTips}
        onDisableMode={() => {
          setAndBroadcastTipsEnabled(false);
          notify('Modo de dicas desativado.', 'neutral');
        }}
        onNavigateModule={(mod) => setActiveModule(mod)}
      />

      {/* Subtle Toast Stack */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed bottom-20 right-4 z-30 flex flex-col gap-2 lg:bottom-6 lg:right-6"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className="pointer-events-auto flex items-center gap-3 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-2.5 text-xs font-medium text-[var(--foreground)]"
            >
              <span>{toast.text}</span>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                aria-label="Dispensar aviso"
                className="text-[var(--muted)] hover:text-[var(--foreground)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

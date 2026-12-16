import React, { useEffect, useState } from 'react';
import {
  BookMarked,
  CalendarCheck2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Cloud,
  CloudOff,
  Flame,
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
  RefreshCw,
  Search,
  Settings,
  ShoppingCart,
  Star,
  Sun,
  Unlock,
  UtensilsCrossed,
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
  notifyFeaturedChanged,
  parseStoredFeaturedEntries,
  removeFeaturedEntry,
  resolveAutoFeaturedEntries,
  type FeaturedEntryKind,
  type FeaturedEntryRef,
} from '../utils/featured';
import { canAccessModule, getAllowedPartnerModules } from '../utils/rbac';
import { AreaIcon } from './AreaIcon';
import { ContextualTipsPopup } from './ContextualTipsPopup';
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

interface NavGroup {
  id: 'fluxo_diario' | 'vida_casa' | 'direcao_acervo';
  label: string;
  collapsible?: boolean;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    id: 'fluxo_diario',
    label: 'Fluxo Diário',
    items: [
      { id: 'inicio', label: 'Início', icon: Home },
      { id: 'entrada', label: 'Entrada', icon: Inbox },
      { id: 'rotina', label: 'Tarefas e hábitos', icon: CalendarCheck2 },
    ],
  },
  {
    id: 'vida_casa',
    label: 'Vida & Casa',
    items: [
      { id: 'financeiro', label: 'Painel Financeiro', icon: Wallet },
      { id: 'compras', label: 'Compras', icon: ShoppingCart },
      { id: 'alimentacao', label: 'Alimentação', icon: UtensilsCrossed },
    ],
  },
  {
    id: 'direcao_acervo',
    label: 'Direção & Acervo',
    collapsible: true,
    items: [
      { id: 'projetos', label: 'Projetos', icon: FolderKanban },
      { id: 'acervo', label: 'Acervo', icon: BookMarked },
      { id: 'revisoes_radar', label: 'Revisões e Radar', icon: ClipboardList },
    ],
  },
];

export const NAV_ITEMS: NavItem[] = [
  ...NAV_GROUPS.flatMap((g) => g.items),
  { id: 'integracoes', label: 'Integrações', icon: Plug },
  { id: 'configuracoes', label: 'Configurações', icon: Settings },
];

const SIDEBAR_DIRECTION_OPEN_KEY = 'anotai_sidebar_dir_open_v1';

const PARTNER_MODULE_META: Record<
  string,
  { label: string; icon: React.ComponentType<{ className?: string; strokeWidth?: number }> }
> = {
  financeiro: { label: 'Painel Financeiro', icon: Wallet },
  compras: { label: 'Compras', icon: ShoppingCart },
  alimentacao: { label: 'Alimentação', icon: UtensilsCrossed },
};

const MODULE_TITLES: Record<ModuleId, string> = {
  inicio: 'Início',
  entrada: 'Entrada',
  areas: 'Acervo',
  objetivos: 'Projetos',
  projetos: 'Projetos',
  rotina: 'Tarefas e hábitos',
  biblioteca: 'Acervo',
  acervo: 'Acervo',
  integracoes: 'Integrações',
  radar: 'Revisões e Radar',
  revisoes: 'Revisões e Radar',
  revisoes_radar: 'Revisões e Radar',
  financeiro: 'Painel Financeiro',
  compras: 'Lista de Compras',
  alimentacao: 'Alimentação Planejada',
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
    habits,
    records,
    inboxCount,
    externalRefs,
    pendingRadarCount,
    openAiAssistant,
    pendingConflictsCount,
    syncQueueCount,
    vaultConfigured,
    isVaultUnlocked,
    openVaultModal,
    lockVault,
    isOnline,
    resolvedTheme,
    toggleTheme,
    showTips: tipsEnabled,
    setShowTips,
    toggleShowTips,
    dismissedTipIds,
    dismissTip: handleDismissTip,
    restoreModuleTips: handleRestoreModuleTips,
    setSearchOpen,
    setOpenRecordId,
    openQuickCapture,
    openProjectWorkspace,
    openAreaDetail,
    notify,
    toasts,
    dismissToast,
  } = useAnotai();
  const { firebaseConfigured, isTestMode, user, userProfile, isFinanceOnly } = useAuth();
  const { syncing, syncError, lastSyncedAt, syncNow, signOutSafely } = useCloudSync();

  const [moreOpen, setMoreOpen] = useState(false);
  const [featuredEditorOpen, setFeaturedEditorOpen] = useState(false);
  const [directionOpen, setDirectionOpen] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(SIDEBAR_DIRECTION_OPEN_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  const toggleDirectionOpen = () => {
    setDirectionOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_DIRECTION_OPEN_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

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

  useEffect(() => {
    const onRemoveFeatured = (e: Event) => {
      const detail = (e as CustomEvent<{ kind?: FeaturedEntryKind; id?: string }>).detail;
      if (!detail?.kind || !detail?.id) return;
      const target: FeaturedEntryRef = { kind: detail.kind, id: detail.id };
      setCustomFeatured((prev) => {
        const base = prev !== null ? prev : getDefaultFeaturedEntries(projects);
        const next = removeFeaturedEntry(base, target);
        if (next.length === base.length && prev !== null) return prev;
        try {
          window.localStorage.setItem(featuredStorageKey, JSON.stringify(next));
        } catch {
          // ignore
        }
        notifyFeaturedChanged();
        return next;
      });
    };
    window.addEventListener('anotai-featured-remove', onRemoveFeatured);
    return () => window.removeEventListener('anotai-featured-remove', onRemoveFeatured);
  }, [featuredStorageKey, projects]);

  const activeFeaturedRefs =
    customFeatured !== null ? customFeatured : getDefaultFeaturedEntries(projects);

  const resolvedFeatured = resolveAutoFeaturedEntries({
    customEntries: activeFeaturedRefs,
    projects,
    areas,
    habits,
    records,
  });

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
    notifyFeaturedChanged();
  };

  const handleToggleTipsMode = () => {
    const next = toggleShowTips();
    notify(
      next
        ? 'Modo de dicas ativado. Pequenos avisos acompanham cada página.'
        : 'Modo de dicas desativado.',
      'neutral'
    );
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

  // Clean isolated shell for non-admin partner accounts (only permitted modules top bar)
  if (isFinanceOnly) {
    const allowedPartnerModules = getAllowedPartnerModules(userProfile).filter(
      (id) => id === 'financeiro' || id === 'compras' || id === 'alimentacao'
    );

    return (
      <div className="flex min-h-screen flex-col bg-[var(--background)] text-[var(--foreground)]">
        <header className="sticky top-0 z-20 border-b border-[var(--border)] bg-[var(--background)]/95 backdrop-blur-sm">
          <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-4">
              <span className="shrink-0 font-display text-lg font-semibold tracking-tight text-[var(--foreground)]">
                Anotaí
              </span>
              {allowedPartnerModules.length > 0 && (
                <nav
                  aria-label="Módulos permitidos"
                  className="hidden items-center gap-1 sm:flex"
                >
                  {allowedPartnerModules.map((modId) => {
                    const meta = PARTNER_MODULE_META[modId];
                    if (!meta) return null;
                    const ModIcon = meta.icon;
                    const isActive = activeModule === modId;
                    return (
                      <button
                        key={modId}
                        type="button"
                        onClick={() => setActiveModule(modId)}
                        aria-current={isActive ? 'page' : undefined}
                        className={`inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs transition-colors ${
                          isActive
                            ? 'bg-[var(--surface)] font-semibold text-[var(--accent)] ring-1 ring-[var(--border)]'
                            : 'font-medium text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]'
                        }`}
                      >
                        <ModIcon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                        <span>{meta.label}</span>
                      </button>
                    );
                  })}
                </nav>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {user && (
                <div className="hidden text-right md:block">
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

          {allowedPartnerModules.length > 0 && (
            <nav
              aria-label="Módulos permitidos no celular"
              className="flex items-center gap-1 overflow-x-auto border-t border-[var(--border)] px-4 py-1.5 sm:hidden"
            >
              {allowedPartnerModules.map((modId) => {
                const meta = PARTNER_MODULE_META[modId];
                if (!meta) return null;
                const ModIcon = meta.icon;
                const isActive = activeModule === modId;
                return (
                  <button
                    key={modId}
                    type="button"
                    onClick={() => setActiveModule(modId)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs transition-colors ${
                      isActive
                        ? 'bg-[var(--surface)] font-semibold text-[var(--accent)] ring-1 ring-[var(--border)]'
                        : 'font-medium text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    <ModIcon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span>{meta.label}</span>
                  </button>
                );
              })}
            </nav>
          )}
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

        <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-12 pb-safe pt-6 sm:px-6 lg:px-8 lg:pt-8">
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

  const showSyncIndicator =
    firebaseConfigured && !isTestMode && Boolean(user) && userProfile?.role === 'admin';

  const syncChipMeta = (() => {
    if (!isOnline) {
      return {
        className: 'syncchip offline',
        label: 'Offline',
        shortLabel: 'Offline',
        title: 'Sem conexão com a internet. Alterações seguem salvas localmente.',
        icon: 'offline' as const,
      };
    }
    if (syncing) {
      return {
        className: 'syncchip syncing',
        label: 'Sincronizando...',
        shortLabel: 'Sync...',
        title: 'Sincronizando alterações com a nuvem...',
        icon: 'syncing' as const,
      };
    }
    if (syncError) {
      return {
        className: 'syncchip error',
        label: 'Erro de sync',
        shortLabel: 'Erro',
        title: syncError,
        icon: 'error' as const,
      };
    }
    if (syncQueueCount > 0) {
      return {
        className: 'syncchip',
        label: `${syncQueueCount} ${syncQueueCount === 1 ? 'pendente' : 'pendentes'}`,
        shortLabel: `${syncQueueCount} pend.`,
        title: `${syncQueueCount} alteração(ões) aguardando envio para a nuvem.`,
        icon: 'pending' as const,
      };
    }
    if (lastSyncedAt) {
      return {
        className: 'syncchip ok',
        label: 'Sincronizado',
        shortLabel: 'Sync',
        title: 'Tudo sincronizado com a nuvem. Clique para verificar agora.',
        icon: 'ok' as const,
      };
    }
    return {
      className: 'syncchip',
      label: 'Nuvem ativa',
      shortLabel: 'Nuvem',
      title: 'Clique para sincronizar com a nuvem.',
      icon: 'idle' as const,
    };
  })();

  const renderSyncChipIcon = (sizeClass = 'h-3 w-3') => {
    if (syncChipMeta.icon === 'offline') {
      return <WifiOff className={sizeClass} strokeWidth={1.85} aria-hidden="true" />;
    }
    if (syncChipMeta.icon === 'syncing') {
      return <RefreshCw className={`${sizeClass} animate-spin`} strokeWidth={1.85} aria-hidden="true" />;
    }
    if (syncChipMeta.icon === 'error') {
      return <CloudOff className={sizeClass} strokeWidth={1.85} aria-hidden="true" />;
    }
    return <Cloud className={sizeClass} strokeWidth={1.85} aria-hidden="true" />;
  };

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
          <div className="space-y-5">
            {NAV_GROUPS.map((group) => {
              const isCollapsed = group.collapsible && !directionOpen;
              return (
                <div key={group.id}>
                  {group.collapsible ? (
                    <button
                      type="button"
                      onClick={toggleDirectionOpen}
                      aria-expanded={directionOpen}
                      className="flex w-full items-center justify-between px-3 pb-1.5 text-xs font-medium text-[var(--muted-soft)] transition-colors hover:text-[var(--foreground)]"
                    >
                      <span>{group.label}</span>
                      {directionOpen ? (
                        <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.75} />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                      )}
                    </button>
                  ) : (
                    <p className="px-3 pb-1.5 text-xs font-medium text-[var(--muted-soft)]">
                      {group.label}
                    </p>
                  )}

                  {!isCollapsed && (
                    <ul className="space-y-0.5">
                      {group.items.map((item) => {
                        const Icon = item.icon;
                        const viewingPinnedProject =
                          activeModule === 'projetos' &&
                          selectedProjectId != null &&
                          pinnedProjectIds.has(selectedProjectId);
                        const viewingPinnedArea =
                          activeModule === 'acervo' &&
                          selectedAreaId != null &&
                          pinnedAreaIds.has(selectedAreaId);
                        const isActive =
                          !item.disabled &&
                          activeModule === item.id &&
                          !(item.id === 'projetos' && viewingPinnedProject) &&
                          !(item.id === 'acervo' && viewingPinnedArea);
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
                              {item.id === 'entrada' && inboxCount > 0 && (
                                <span className="font-mono-tabular text-xs text-[var(--muted)]">
                                  {inboxCount}
                                </span>
                              )}
                              {item.id === 'revisoes_radar' && pendingRadarCount > 0 && (
                                <span className="font-mono-tabular text-xs text-[var(--muted)]">
                                  {pendingRadarCount}
                                </span>
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>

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
                      activeModule === 'acervo' &&
                      selectedAreaId === entry.id) ||
                    (entry.kind === 'habit' && activeModule === 'rotina') ||
                    (entry.kind === 'module' &&
                      (entry.id === 'financeiro' ||
                        entry.id === 'compras' ||
                        entry.id === 'alimentacao') &&
                      activeModule === entry.id);
                  return (
                    <li key={entry.key}>
                      <button
                        type="button"
                        onClick={() => {
                          if (entry.kind === 'module') {
                            if (entry.id === 'financeiro') setActiveModule('financeiro');
                            else if (entry.id === 'compras') setActiveModule('compras');
                            else if (entry.id === 'alimentacao') setActiveModule('alimentacao');
                          } else if (entry.kind === 'project') {
                            openProjectWorkspace(entry.id);
                          } else if (entry.kind === 'area') {
                            openAreaDetail(entry.id);
                          } else if (entry.kind === 'habit') {
                            setActiveModule('rotina');
                          } else {
                            setOpenRecordId(entry.id);
                          }
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                          isEntryActive
                            ? 'bg-[var(--surface)] font-semibold text-[var(--accent)]'
                            : 'text-[var(--foreground)] hover:bg-[var(--surface-hover)]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          {entry.kind === 'module' && entry.id === 'financeiro' && (
                            <Wallet
                              className={`h-3.5 w-3.5 shrink-0 ${
                                isEntryActive ? 'text-[var(--accent)]' : 'text-[var(--muted)]'
                              }`}
                              strokeWidth={1.75}
                            />
                          )}
                          {entry.kind === 'module' && entry.id === 'compras' && (
                            <ShoppingCart
                              className={`h-3.5 w-3.5 shrink-0 ${
                                isEntryActive ? 'text-[var(--accent)]' : 'text-[var(--muted)]'
                              }`}
                              strokeWidth={1.75}
                            />
                          )}
                          {entry.kind === 'module' && entry.id === 'alimentacao' && (
                            <UtensilsCrossed
                              className={`h-3.5 w-3.5 shrink-0 ${
                                isEntryActive ? 'text-[var(--accent)]' : 'text-[var(--muted)]'
                              }`}
                              strokeWidth={1.75}
                            />
                          )}
                          {entry.kind === 'area' && entry.areaIcon && (
                            <AreaIcon
                              icon={entry.areaIcon}
                              className={`h-3.5 w-3.5 shrink-0 ${
                                isEntryActive ? 'text-[var(--accent)]' : 'text-[var(--muted)]'
                              }`}
                            />
                          )}
                          {entry.kind === 'project' && (
                            <FolderKanban
                              className={`h-3.5 w-3.5 shrink-0 ${
                                isEntryActive ? 'text-[var(--accent)]' : 'text-[var(--muted)]'
                              }`}
                              strokeWidth={1.75}
                            />
                          )}
                          {entry.kind === 'habit' && (
                            <Flame
                              className={`h-3.5 w-3.5 shrink-0 ${
                                isEntryActive ? 'text-[var(--accent)]' : 'text-[var(--muted)]'
                              }`}
                              strokeWidth={1.75}
                            />
                          )}
                          {entry.kind === 'record' && (
                            <CheckSquare
                              className={`h-3.5 w-3.5 shrink-0 ${
                                isEntryActive ? 'text-[var(--accent)]' : 'text-[var(--muted)]'
                              }`}
                              strokeWidth={1.75}
                            />
                          )}
                          <span className="truncate">{entry.label}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1">
                          {entry.isStarred && (
                            <Star
                              className="h-2.5 w-2.5 fill-current text-[var(--accent)]"
                              strokeWidth={1.75}
                              aria-hidden="true"
                            />
                          )}
                          <span className="font-mono-tabular text-[11px] text-[var(--muted-soft)]">
                            {entry.meta}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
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
            onClick={() => setActiveModule('integracoes')}
            aria-current={activeModule === 'integracoes' ? 'page' : undefined}
            className={`flex w-full items-center justify-between gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors ${
              activeModule === 'integracoes'
                ? 'bg-[var(--surface)] font-semibold text-[var(--accent)]'
                : 'font-medium text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]'
            }`}
          >
            <span className="flex items-center gap-2.5 truncate">
              <Plug className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>Integrações</span>
            </span>
            {externalRefs.length > 0 && (
              <span className="font-mono-tabular text-xs text-[var(--muted)]">
                {externalRefs.length}
              </span>
            )}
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
            {showSyncIndicator ? (
              <button
                type="button"
                onClick={() => void syncNow()}
                disabled={syncing || !isOnline}
                title={syncChipMeta.title}
                aria-label={`Status da sincronização: ${syncChipMeta.label}`}
                className={`${syncChipMeta.className} cursor-pointer whitespace-nowrap transition-opacity hover:opacity-85 disabled:cursor-default`}
              >
                {renderSyncChipIcon()}
                <span className="font-mono-tabular">{syncChipMeta.label}</span>
              </button>
            ) : (
              !isOnline && (
                <span className="flex items-center gap-1.5 whitespace-nowrap text-xs text-[var(--status-warn)]">
                  <WifiOff className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Modo offline
                </span>
              )
            )}
            <button
              type="button"
              onClick={() => openAiAssistant()}
              title="Abrir Assistente IA"
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
            >
              <MessageSquareText className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} aria-hidden="true" />
              <span>Assistente IA</span>
            </button>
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
          className={`sticky z-20 flex h-[52px] items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--background)]/95 px-4 backdrop-blur-sm lg:hidden ${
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
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--muted)]">
            {selectedProject?.name ?? selectedArea?.name ?? MODULE_TITLES[activeModule]}
          </span>
          <div className="flex shrink-0 items-center gap-0.5">
            {showSyncIndicator && (
              <button
                type="button"
                onClick={() => void syncNow()}
                disabled={syncing || !isOnline}
                title={syncChipMeta.title}
                aria-label={`Status da sincronização: ${syncChipMeta.label}`}
                className="flex min-h-[44px] items-center px-1"
              >
                <span className={`${syncChipMeta.className} font-mono-tabular whitespace-nowrap`}>
                  {renderSyncChipIcon()}
                  <span>{syncChipMeta.shortLabel}</span>
                </span>
              </button>
            )}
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
                className="flex h-11 w-9 items-center justify-center rounded-lg text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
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
              onClick={() => openAiAssistant()}
              aria-label="Abrir Assistente IA"
              className="flex h-11 w-9 items-center justify-center rounded-lg text-[var(--accent)] hover:bg-[var(--surface-subtle)]"
            >
              <MessageSquareText className="h-4 w-4" strokeWidth={1.75} />
            </button>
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
              className="flex h-11 w-9 items-center justify-center rounded-lg text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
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

        {/* Discrete sync alert/pending banner when online */}
        {showSyncIndicator && isOnline && (syncError || syncQueueCount > 0) && (
          <div
            role={syncError ? 'alert' : 'status'}
            className={`flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-1.5 text-xs sm:px-6 lg:px-8 ${
              syncError
                ? 'bg-[var(--status-alert-soft)] text-[var(--status-alert)]'
                : 'bg-[var(--status-warn-soft)] text-[var(--status-warn)]'
            }`}
          >
            <span className="flex min-w-0 items-center gap-2">
              {syncError ? (
                <CloudOff className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              ) : (
                <Cloud className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              )}
              <span className="truncate">
                {syncError ||
                  `${syncQueueCount} ${syncQueueCount === 1 ? 'alteração pendente' : 'alterações pendentes'} de envio para a nuvem.`}
              </span>
            </span>
            <button
              type="button"
              disabled={syncing}
              onClick={() => void syncNow()}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-current/25 bg-[var(--surface)]/85 px-2.5 py-0.5 text-[11px] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface)] disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`}
                strokeWidth={1.75}
              />
              <span>
                {syncing
                  ? 'Sincronizando...'
                  : syncError
                    ? 'Tentar novamente'
                    : 'Sincronizar agora'}
              </span>
            </button>
          </div>
        )}

        {/* Viewport Content */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-24 pt-6 sm:px-6 lg:px-8 lg:pb-14 lg:pt-8">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar (5 items: Início, Tarefas, +, Financeiro, Menu) */}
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
              setActiveModule('rotina');
            }}
            className={`flex h-full min-h-[44px] flex-col items-center justify-center gap-0.5 ${
              activeModule === 'rotina' ? 'text-[var(--accent)]' : 'text-[var(--muted)]'
            }`}
          >
            <CalendarCheck2
              className="h-5 w-5"
              strokeWidth={activeModule === 'rotina' ? 2.1 : 1.75}
            />
            <span className="text-[10px] font-medium">Tarefas</span>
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
              setActiveModule('financeiro');
            }}
            className={`flex h-full min-h-[44px] flex-col items-center justify-center gap-0.5 ${
              activeModule === 'financeiro' ? 'text-[var(--accent)]' : 'text-[var(--muted)]'
            }`}
          >
            <Wallet
              className="h-5 w-5"
              strokeWidth={activeModule === 'financeiro' ? 2.1 : 1.75}
            />
            <span className="text-[10px] font-medium">Financeiro</span>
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
            <span className="text-[10px] font-medium">Menu</span>
          </button>
        </div>
      </nav>

      {/* Mobile "Menu" Bottom Sheet */}
      {moreOpen && (
        <div
          className="fixed inset-0 z-40 flex items-end bg-black/50 backdrop-blur-[2px] lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Menu do Anotaí"
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="pb-safe w-full rounded-t-2xl border-t border-[var(--border)] bg-[var(--surface)] px-5 pb-6 pt-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--border-strong)]" />
            <div className="flex items-center justify-between pb-3">
              <h2 className="font-display text-base font-semibold">Menu do Anotaí</h2>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Fechar menu de módulos"
                className="flex h-10 w-10 items-center justify-center rounded-lg text-[var(--muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-[75vh] space-y-4 overflow-y-auto pr-0.5">
              {/* Em destaque / Favoritos at the top */}
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]/60 p-3">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[var(--muted)]">
                    Favoritos e Em destaque
                  </span>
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
                          if (entry.kind === 'module') {
                            if (entry.id === 'financeiro') setActiveModule('financeiro');
                            else if (entry.id === 'compras') setActiveModule('compras');
                            else if (entry.id === 'alimentacao') setActiveModule('alimentacao');
                          } else if (entry.kind === 'project') {
                            openProjectWorkspace(entry.id);
                          } else if (entry.kind === 'area') {
                            openAreaDetail(entry.id);
                          } else if (entry.kind === 'habit') {
                            setActiveModule('rotina');
                          } else {
                            setOpenRecordId(entry.id);
                          }
                        }}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--foreground)]"
                      >
                        {entry.kind === 'module' && entry.id === 'financeiro' && (
                          <Wallet className="h-3 w-3 text-[var(--accent)]" strokeWidth={1.75} />
                        )}
                        {entry.kind === 'module' && entry.id === 'compras' && (
                          <ShoppingCart
                            className="h-3 w-3 text-[var(--accent)]"
                            strokeWidth={1.75}
                          />
                        )}
                        {entry.kind === 'module' && entry.id === 'alimentacao' && (
                          <UtensilsCrossed
                            className="h-3 w-3 text-[var(--accent)]"
                            strokeWidth={1.75}
                          />
                        )}
                        {entry.kind === 'area' && entry.areaIcon && (
                          <AreaIcon
                            icon={entry.areaIcon}
                            className="h-3 w-3 text-[var(--accent)]"
                          />
                        )}
                        {entry.kind === 'project' && (
                          <FolderKanban className="h-3 w-3 text-[var(--accent)]" strokeWidth={1.75} />
                        )}
                        {entry.kind === 'habit' && (
                          <Flame className="h-3 w-3 text-[var(--accent)]" strokeWidth={1.75} />
                        )}
                        {entry.kind === 'record' && (
                          <CheckSquare className="h-3 w-3 text-[var(--accent)]" strokeWidth={1.75} />
                        )}
                        <span>{entry.label}</span>
                        {entry.isStarred && (
                          <Star
                            className="h-2.5 w-2.5 fill-current text-[var(--accent)]"
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* 3 Navigation Blocks */}
              {NAV_GROUPS.map((group) => (
                <section key={group.id} className="space-y-1">
                  <p className="text-[11px] font-medium text-[var(--muted-soft)]">{group.label}</p>
                  <ul className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--background)] px-3">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const isActive = !item.disabled && activeModule === item.id;
                      return (
                        <li key={item.id}>
                          <button
                            type="button"
                            disabled={item.disabled}
                            onClick={() => {
                              if (item.disabled) return;
                              setActiveModule(item.id);
                              setMoreOpen(false);
                            }}
                            className={`flex min-h-[46px] w-full items-center justify-between gap-3 py-2 text-left text-sm ${
                              isActive
                                ? 'font-semibold text-[var(--accent)]'
                                : 'text-[var(--foreground)]'
                            }`}
                          >
                            <span className="flex items-center gap-3">
                              <Icon
                                className={`h-4 w-4 ${isActive ? 'text-[var(--accent)]' : 'text-[var(--muted)]'}`}
                                strokeWidth={1.75}
                              />
                              <span>{item.label}</span>
                            </span>
                            {item.id === 'entrada' && inboxCount > 0 && (
                              <span className="font-mono-tabular text-xs text-[var(--muted)]">
                                {inboxCount}
                              </span>
                            )}
                            {item.id === 'revisoes_radar' && pendingRadarCount > 0 && (
                              <span className="font-mono-tabular text-xs text-[var(--muted)]">
                                {pendingRadarCount}
                              </span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}

              {/* Integrações & Configurações */}
              <section className="space-y-1">
                <p className="text-[11px] font-medium text-[var(--muted-soft)]">Sistema</p>
                <ul className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--background)] px-3">
                  <li>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveModule('integracoes');
                        setMoreOpen(false);
                      }}
                      className={`flex min-h-[46px] w-full items-center justify-between gap-3 py-2 text-left text-sm ${
                        activeModule === 'integracoes'
                          ? 'font-semibold text-[var(--accent)]'
                          : 'text-[var(--foreground)]'
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <Plug
                          className={`h-4 w-4 ${
                            activeModule === 'integracoes'
                              ? 'text-[var(--accent)]'
                              : 'text-[var(--muted)]'
                          }`}
                          strokeWidth={1.75}
                        />
                        <span>Integrações</span>
                      </span>
                      {externalRefs.length > 0 && (
                        <span className="font-mono-tabular text-xs text-[var(--muted)]">
                          {externalRefs.length}
                        </span>
                      )}
                    </button>
                  </li>
                  <li>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveModule('configuracoes');
                        setMoreOpen(false);
                      }}
                      className={`flex min-h-[46px] w-full items-center justify-between gap-3 py-2 text-left text-sm ${
                        activeModule === 'configuracoes'
                          ? 'font-semibold text-[var(--accent)]'
                          : 'text-[var(--foreground)]'
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <Settings
                          className={`h-4 w-4 ${
                            activeModule === 'configuracoes'
                              ? 'text-[var(--accent)]'
                              : 'text-[var(--muted)]'
                          }`}
                          strokeWidth={1.75}
                        />
                        <span>Configurações</span>
                      </span>
                      {pendingConflictsCount > 0 && (
                        <span className="font-mono-tabular text-xs font-medium text-[var(--status-warn)]">
                          {pendingConflictsCount}
                        </span>
                      )}
                    </button>
                  </li>
                </ul>
              </section>

              {(firebaseConfigured || isTestMode) && user && (
                <div className="flex min-h-[52px] items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2.5">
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
              )}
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
          habits={habits}
          records={records}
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
          setShowTips(false);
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

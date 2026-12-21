import React, { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  BarChart3,
  Bot,
  FlaskConical,
  Layers,
  LayoutDashboard,
  List,
  Menu,
  Moon,
  Plus,
  Search,
  Settings,
  ShoppingCart,
  Sparkles,
  Sun,
  Target,
  UtensilsCrossed,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { useAnotai as useHostAnotai } from '../../../context/AnotaiContext';
import { FirstUseTour } from '../../../components/FirstUseTour';
import { SheetDragHandle } from '../../../components/SheetDragHandle';
import { SidebarUserFooter } from '../../../components/shell/SidebarUserFooter';
import { UnifiedHeader, type SyncChipInfo } from '../../../components/shell/UnifiedHeader';
import { useSidebarCollapsed } from '../../../components/shell/useSidebarCollapsed';
import { useSwipeToDismiss } from '../../../hooks/useSwipeToDismiss';
import type { ModuleId } from '../../../types/anotai';
import { canAccessModule, getAllowedPartnerModules } from '../../../utils/rbac';
import { isTourSeen, markTourSeen, type TourModuleId } from '../../../utils/tours';
import { useFinance } from '../context/FinanceContext';
import type { AnalysisPeriod } from '../types/finance';
import { smartDefaultAP } from '../utils/analytics';
import { AnalysisPeriodNotice, AnalysisPeriodPopover } from './AnalysisPeriodPopover';
import { FinanceTipsPopup } from './FinanceTipCard';
import { scrollToTop } from '../../../utils/scrollReset';

export interface FinanceOutletContext {
  ap: AnalysisPeriod;
  setAp: (next: AnalysisPeriod) => void;
  openEntryModal: (defaultTab?: 'manual' | 'ai' | 'file' | 'paste') => void;
  openSearch: () => void;
}

const ROUTE_TITLES: Record<string, string> = {
  '/financeiro': 'Painel Financeiro',
  '/financeiro/lancamentos': 'Lançamentos',
  '/financeiro/metas': 'Metas de orçamento',
  '/financeiro/comparativo': 'Comparativo mensal',
  '/financeiro/insights': 'Insights e assinaturas',
  '/financeiro/divisoes': 'Divisões & Grupos',
  '/financeiro/ia': 'Assistente de IA',
  '/financeiro/configuracoes': 'Ajustes do Financeiro',
};

const PARTNER_TOP_BAR_LABELS: Partial<
  Record<ModuleId, { label: string; icon: React.ComponentType<{ size?: number; className?: string }> }>
> = {
  financeiro: { label: 'Painel Financeiro', icon: Wallet },
  compras: { label: 'Compras', icon: ShoppingCart },
  alimentacao: { label: 'Alimentação', icon: UtensilsCrossed },
};

interface ShellProps {
  onOpenEntryModal: (defaultTab?: 'manual' | 'ai' | 'file' | 'paste') => void;
}

export const Shell: React.FC<ShellProps> = ({ onOpenEntryModal }) => {
  const {
    user,
    role,
    isTestMode,
    isDark,
    toggleTheme,
    showTips,
    toggleShowTips,
    allTransactions,
    syncStatus,
    syncNow,
    navigateToAnotai,
    signOut,
    toast,
    dismissToast,
  } = useFinance();

  const { user: authUser, userProfile } = useAuth();
  const { openAiAssistant, setActiveModule, openQuickCapture, openProfile } = useHostAnotai();
  const canGoBackToAnotai = canAccessModule(userProfile, 'inicio');
  const allowedPartnerModules = getAllowedPartnerModules(userProfile).filter(
    (mod) => mod === 'financeiro' || mod === 'compras' || mod === 'alimentacao'
  );
  const showPartnerTopModules = !canGoBackToAnotai && allowedPartnerModules.length > 1;

  const location = useLocation();
  const navigate = useNavigate();

  // Scroll to top on every financial route change
  useEffect(() => {
    scrollToTop();
  }, [location.pathname]);

  const [ap, setAp] = useState<AnalysisPeriod>(() => smartDefaultAP(allTransactions));
  const [sidebarCollapsed, toggleSidebarCollapsed] = useSidebarCollapsed();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [drawerSearch, setDrawerSearch] = useState('');
  const [tourOpen, setTourOpen] = useState(false);

  const mobileMenuSwipe = useSwipeToDismiss({
    open: mobileMenuOpen,
    onClose: () => setMobileMenuOpen(false),
  });

  useEffect(() => {
    if (!isTourSeen('financeiro')) {
      setTourOpen(true);
    }
  }, []);

  const handleCloseTour = (id: TourModuleId) => {
    markTourSeen(id);
    setTourOpen(false);
  };

  useEffect(() => {
    setAp((prev) => {
      if (!allTransactions.length) return smartDefaultAP([]);
      const hasAnyInPrev = allTransactions.some(
        (r) => (!prev.d0 || r.date >= prev.d0) && (!prev.d1 || r.date <= prev.d1)
      );
      return hasAnyInPrev ? prev : smartDefaultAP(allTransactions);
    });
  }, [user.uid, isTestMode, allTransactions]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        navigate('/financeiro/lancamentos?focus=search');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);

  const currentPath = location.pathname.replace(/\/+$/, '') || '/financeiro';
  const pageTitle = ROUTE_TITLES[currentPath] || 'Painel Financeiro';

  const openSearch = () => {
    navigate('/financeiro/lancamentos?focus=search');
  };

  const navItems = [
    { to: '/financeiro', label: 'Painel Financeiro', icon: LayoutDashboard, end: true },
    {
      to: '/financeiro/lancamentos',
      label: 'Lançamentos',
      icon: List,
      badge: allTransactions.length,
    },
    { to: '/financeiro/metas', label: 'Metas de orçamento', icon: Target },
    { to: '/financeiro/comparativo', label: 'Comparativo mensal', icon: BarChart3 },
    { to: '/financeiro/insights', label: 'Insights e assinaturas', icon: Sparkles },
    { to: '/financeiro/divisoes', label: 'Divisões & Grupos', icon: Layers },
    { to: '/financeiro/ia', label: 'Assistente de IA', icon: Bot },
  ];

  const syncChip: SyncChipInfo = (() => {
    const visible = !isTestMode;
    const disabled = syncStatus.state === 'syncing';
    const onClick = () => void syncNow();
    if (syncStatus.state === 'offline') {
      return {
        visible,
        state: 'offline',
        label: 'Offline',
        shortLabel: 'Offline',
        title: `${syncStatus.message} · Alterações seguem salvas localmente.`,
        disabled,
        onClick,
      };
    }
    if (syncStatus.state === 'syncing') {
      return {
        visible,
        state: 'syncing',
        label: 'Sincronizando...',
        shortLabel: 'Sync...',
        title: 'Sincronizando alterações com a nuvem...',
        disabled,
        onClick,
      };
    }
    if (syncStatus.state === 'error') {
      return {
        visible,
        state: 'error',
        label: 'Erro de sync',
        shortLabel: 'Erro',
        title: syncStatus.message,
        disabled,
        onClick,
      };
    }
    if (syncStatus.state === 'ok') {
      return {
        visible,
        state: 'ok',
        label: 'Sincronizado',
        shortLabel: 'Sync',
        title: `${syncStatus.message} · Clique para sincronizar e mesclar agora`,
        disabled,
        onClick,
      };
    }
    return {
      visible,
      state: 'idle',
      label: 'Nuvem ativa',
      shortLabel: 'Nuvem',
      title: `${syncStatus.message} · Clique para sincronizar com a nuvem.`,
      disabled,
      onClick,
    };
  })();

  return (
    <div className="anotai-shell">
      {/* Desktop Sidebar */}
      <aside className="anotai-sidebar" aria-label="Menu do módulo financeiro">
        <div className="sidebar-header">
          <div className="sidebar-brand">
            <span>Painel Financeiro</span>
          </div>
          <button
            type="button"
            onClick={toggleTheme}
            className="icon-square-btn"
            title={isDark ? 'Mudar para tema claro' : 'Mudar para tema escuro'}
            aria-label="Alternar tema"
          >
            {isDark ? <Sun size={16} /> : <Moon size={16} />}
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-3 py-3">
          {/* RBAC RoleGuard: Exibe <- Anotaí se o usuário tiver permissão Anotaí (Core) */}
          {canGoBackToAnotai && (
            <button
              type="button"
              onClick={navigateToAnotai}
              className="anotai-back-btn"
              title="Voltar para o ecossistema principal Anotaí"
            >
              <ArrowLeft size={15} className="text-[var(--accent)]" />
              <span>Anotaí</span>
            </button>
          )}

          {isTestMode && (
            <div
              className="bdg warn w-full justify-center py-1.5"
              title="Conectado ao banco anotai_sandbox_db sem gravação no Firestore"
            >
              <FlaskConical size={13} />
              <span>Preview Local</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => onOpenEntryModal('manual')}
            className="btn btn-primary w-full justify-center"
          >
            <Plus size={15} />
            <span>Novo lançamento</span>
          </button>

          <button
            type="button"
            onClick={openSearch}
            className="flex w-full items-center justify-between rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs text-[var(--muted)] hover:border-[var(--border-strong)] hover:text-[var(--foreground)]"
          >
            <span className="flex items-center gap-2">
              <Search size={13} />
              Buscar lançamentos
            </span>
            <kbd className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono-tabular text-[10px]">
              Ctrl K
            </kbd>
          </button>

          <nav className="flex flex-col gap-1 pt-1" aria-label="Navegação Financeira">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) => `nav-btn ${isActive ? 'is-active' : ''}`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon size={16} className="shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {typeof item.badge === 'number' && (
                    <span className="rounded-[var(--radius-sm)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono-tabular text-[11px] text-[var(--muted)] tabular-nums">
                      {item.badge}
                    </span>
                  )}
                </NavLink>
              );
            })}
          </nav>

          <div className="mt-auto space-y-2 border-t border-[var(--border)] pt-3">
            <NavLink
              to="/financeiro/configuracoes"
              className={({ isActive }) => `nav-btn ${isActive ? 'is-active' : ''}`}
            >
              <span className="flex items-center gap-2.5">
                <Settings size={16} />
                <span>Ajustes do Financeiro</span>
              </span>
            </NavLink>

            <SidebarUserFooter
              displayName={user.displayName}
              email={user.email}
              photoURL={authUser?.photoURL}
              isTestMode={isTestMode}
              syncChip={syncChip}
              onSyncNow={!isTestMode ? () => void syncNow() : undefined}
              onSignOut={() => void signOut()}
              onOpenProfile={() => openProfile('grupos')}
            />
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="anotai-main-col">
        <UnifiedHeader
          hasTopBanner={false}
          sidebarCollapsed={sidebarCollapsed}
          onToggleSidebar={toggleSidebarCollapsed}
          desktopLeft={
            <div className="flex min-w-0 items-center gap-3">
              <nav aria-label="Caminho atual" className="flex min-w-0 items-center gap-2 text-sm">
                {currentPath === '/financeiro' ? (
                  <span className="truncate font-medium text-[var(--foreground)]">
                    Painel Financeiro
                  </span>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => navigate('/financeiro')}
                      className="whitespace-nowrap text-[var(--muted)] transition-colors hover:text-[var(--foreground)]"
                    >
                      Painel Financeiro
                    </button>
                    <span className="text-[var(--muted-soft)]" aria-hidden="true">
                      /
                    </span>
                    <span className="truncate font-medium text-[var(--foreground)]">
                      {pageTitle}
                    </span>
                  </>
                )}
              </nav>
              {isTestMode && (
                <span className="bdg warn shrink-0">
                  <FlaskConical size={12} />
                  Preview Local
                </span>
              )}
            </div>
          }
          desktopExtraRight={
            <>
              {showPartnerTopModules && (
                <nav
                  aria-label="Módulos permitidos"
                  className="flex items-center gap-1 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] p-0.5"
                >
                  {allowedPartnerModules.map((modId) => {
                    const meta = PARTNER_TOP_BAR_LABELS[modId];
                    if (!meta) return null;
                    const ModIcon = meta.icon;
                    const isActive = modId === 'financeiro';
                    return (
                      <button
                        key={modId}
                        type="button"
                        onClick={() => setActiveModule(modId)}
                        aria-current={isActive ? 'page' : undefined}
                        className={`inline-flex min-h-[30px] items-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                          isActive
                            ? 'bg-[var(--surface)] font-semibold text-[var(--accent)] shadow-[var(--sh)]'
                            : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                        }`}
                      >
                        <ModIcon size={13} />
                        <span>{meta.label}</span>
                      </button>
                    );
                  })}
                </nav>
              )}
              <AnalysisPeriodPopover ap={ap} onChange={setAp} allRows={allTransactions} />
            </>
          }
          mobileBrandSlot={
            role === 'admin' ? (
              <button
                type="button"
                onClick={navigateToAnotai}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs font-semibold text-[var(--foreground)]"
                aria-label="Voltar ao Anotaí"
              >
                <ArrowLeft size={13} className="text-[var(--accent)]" />
                <span>Anotaí</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate('/financeiro')}
                className="flex shrink-0 items-center whitespace-nowrap font-display text-lg font-semibold tracking-tight"
              >
                Anotaí
              </button>
            )
          }
          mobileTitle={pageTitle}
          syncChip={syncChip}
          isOnline={syncStatus.state !== 'offline'}
          showAiButton={role === 'admin'}
          onOpenAi={() => openAiAssistant()}
          tipsEnabled={showTips}
          onToggleTips={toggleShowTips}
          onOpenTour={() => setTourOpen(true)}
          tourLabel="Ver guia rápido do Painel Financeiro"
          primaryAction={{
            label: 'Novo lançamento',
            onClick: () => onOpenEntryModal('manual'),
          }}
          onOpenSearch={openSearch}
          searchLabel="Buscar lançamentos"
          isDark={isDark}
          onToggleTheme={toggleTheme}
        />

        {/* Partner Mobile Top Module Switcher */}
        {showPartnerTopModules && (
          <nav
            aria-label="Módulos permitidos"
            className="flex items-center gap-1.5 overflow-x-auto border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2 lg:hidden"
          >
            {allowedPartnerModules.map((modId) => {
              const meta = PARTNER_TOP_BAR_LABELS[modId];
              if (!meta) return null;
              const ModIcon = meta.icon;
              const isActive = modId === 'financeiro';
              return (
                <button
                  key={modId}
                  type="button"
                  onClick={() => setActiveModule(modId)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-[var(--radius-md)] border px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                    isActive
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                      : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--muted)] hover:text-[var(--foreground)]'
                  }`}
                >
                  <ModIcon size={14} />
                  <span>{meta.label}</span>
                </button>
              );
            })}
          </nav>
        )}

        {/* Mobile Period Strip */}
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 lg:hidden">
          <span className="text-[11px] font-medium text-[var(--muted)] truncate">
            Período de análise
          </span>
          <AnalysisPeriodPopover ap={ap} onChange={setAp} allRows={allTransactions} />
        </div>

        {/* Main View Area */}
        <main className="anotai-main">
          <AnalysisPeriodNotice ap={ap} />
          <Outlet
            context={
              {
                ap,
                setAp,
                openEntryModal: onOpenEntryModal,
                openSearch,
              } satisfies FinanceOutletContext
            }
          />
        </main>
      </div>

      {/* Mobile Bottom Nav (Safe Area Aware) */}
      <nav className="anotai-mobile-nav pb-safe" aria-label="Navegação rápida mobile">
        <div className="mobile-nav-grid">
          <NavLink
            to="/financeiro"
            end
            className={({ isActive }) =>
              `flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
                isActive ? 'text-[var(--accent)] font-semibold' : 'text-[var(--muted)]'
              }`
            }
          >
            <LayoutDashboard size={18} />
            <span className="truncate max-w-[68px]">Painel Financeiro</span>
          </NavLink>

          <NavLink
            to="/financeiro/lancamentos"
            className={({ isActive }) =>
              `flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                isActive ? 'text-[var(--accent)] font-semibold' : 'text-[var(--muted)]'
              }`
            }
          >
            <List size={18} />
            <span>Extrato</span>
          </NavLink>

          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={() => onOpenEntryModal('manual')}
              className="flex h-11 w-11 items-center justify-center rounded-[var(--radius-md)] bg-[var(--accent)] text-[var(--accent-foreground)] shadow-[var(--shadow-popover)] hover:bg-[var(--accent-hover)]"
              aria-label="Novo lançamento"
            >
              <Plus size={20} />
            </button>
          </div>

          <NavLink
            to="/financeiro/metas"
            className={({ isActive }) =>
              `flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                isActive ? 'text-[var(--accent)] font-semibold' : 'text-[var(--muted)]'
              }`
            }
          >
            <Target size={18} />
            <span>Metas</span>
          </NavLink>

          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-[var(--muted)]"
          >
            <Menu size={18} />
            <span>Menu</span>
          </button>
        </div>
      </nav>

      {/* Mobile Bottom Sheet Menu Drawer (Safe Area Aware) */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-black/50 backdrop-blur-[2px]"
          style={mobileMenuSwipe.backdropStyle}
          onClick={() => setMobileMenuOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Menu de navegação"
        >
          <div
            className="w-full rounded-t-[var(--radius-sheet)] border-t border-[var(--border)] bg-[var(--surface)] p-4 pb-safe shadow-[var(--shadow-popover)]"
            style={mobileMenuSwipe.sheetStyle}
            {...mobileMenuSwipe.containerDragHandlers}
            onClick={(e) => e.stopPropagation()}
          >
            <SheetDragHandle dragHandlers={mobileMenuSwipe.handleDragHandlers} hideClassName="lg:hidden" className="-mt-1 pb-2 pt-1" />
            <div className="mb-3 flex items-center justify-between">
              <span className="font-display text-base font-semibold">Menu Painel Financeiro</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="icon-square-btn"
                aria-label="Fechar menu"
              >
                <X size={18} />
              </button>
            </div>

            {role === 'admin' && (
              <div className="mb-3 flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    navigateToAnotai();
                  }}
                  className="anotai-back-btn flex-1"
                >
                  <ArrowLeft size={15} className="text-[var(--accent)]" />
                  <span>Anotaí (Início)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    openQuickCapture();
                  }}
                  className="btn btn-secondary btn--sm shrink-0"
                >
                  <Plus size={14} />
                  <span>Captura Anotaí</span>
                </button>
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const q = drawerSearch.trim();
                setMobileMenuOpen(false);
                setDrawerSearch('');
                navigate(
                  q
                    ? `/financeiro/lancamentos?q=${encodeURIComponent(q)}&focus=search`
                    : '/financeiro/lancamentos?focus=search'
                );
              }}
              className="mb-3 flex items-center gap-1.5"
            >
              <div className="relative min-w-0 flex-1">
                <Search
                  size={15}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"
                />
                <input
                  type="search"
                  value={drawerSearch}
                  onChange={(e) => setDrawerSearch(e.target.value)}
                  placeholder="Buscar lançamento..."
                  aria-label="Buscar lançamento no menu"
                  className="pf-input w-full !py-1.5 !pl-8"
                />
              </div>
              <button type="submit" className="btn btn-primary btn--sm shrink-0">
                Buscar
              </button>
            </form>

            <div className="grid grid-cols-2 gap-2">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    onClick={() => setMobileMenuOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-2 rounded-[var(--radius-md)] border px-3 py-2.5 text-sm font-medium ${
                        isActive
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                          : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--foreground)]'
                      }`
                    }
                  >
                    <Icon size={16} />
                    <span className="truncate">{item.label}</span>
                  </NavLink>
                );
              })}
              <NavLink
                to="/financeiro/configuracoes"
                onClick={() => setMobileMenuOpen(false)}
                className={({ isActive }) =>
                  `flex items-center gap-2 rounded-[var(--radius-md)] border px-3 py-2.5 text-sm font-medium ${
                    isActive
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                      : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--foreground)]'
                  }`
                }
              >
                <Settings size={16} />
                <span>Ajustes do Financeiro</span>
              </NavLink>
            </div>

            <div className="mt-4 border-t border-[var(--border)] pt-3">
              <SidebarUserFooter
                displayName={user.displayName}
                email={user.email}
                photoURL={authUser?.photoURL}
                isTestMode={isTestMode}
                syncChip={syncChip}
                onSyncNow={
                  !isTestMode
                    ? () => {
                        setMobileMenuOpen(false);
                        void syncNow();
                      }
                    : undefined
                }
                onSignOut={() => {
                  setMobileMenuOpen(false);
                  void signOut();
                }}
                onOpenProfile={() => {
                  setMobileMenuOpen(false);
                  openProfile('grupos');
                }}
              />
            </div>
          </div>
        </div>
      )}

      <FirstUseTour
        tourId="financeiro"
        open={tourOpen}
        sidebarCollapsed={sidebarCollapsed}
        onComplete={handleCloseTour}
        onSkip={handleCloseTour}
      />

      {!tourOpen && (
        <FinanceTipsPopup
          currentPath={currentPath}
          pageTitle={pageTitle}
          sidebarCollapsed={sidebarCollapsed}
        />
      )}

      {/* Global Toast */}
      {toast && (
        <div
          className="fixed bottom-20 left-1/2 z-50 flex max-w-[92vw] -translate-x-1/2 items-center gap-3 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--foreground)] px-4 py-2.5 text-sm text-[var(--background)] shadow-[var(--shadow-popover)] lg:bottom-6"
          role="status"
          aria-live="polite"
        >
          <span className="truncate">{toast.message}</span>
          {toast.undo && (
            <button
              type="button"
              onClick={() => {
                toast.undo?.();
                dismissToast();
              }}
              className="shrink-0 font-semibold text-[var(--heading-accent)] hover:underline"
            >
              Desfazer
            </button>
          )}
          <button
            type="button"
            onClick={dismissToast}
            className="shrink-0 opacity-75 hover:opacity-100"
            aria-label="Fechar aviso"
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  BarChart3,
  Bot,
  Cloud,
  CloudOff,
  FlaskConical,
  LayoutDashboard,
  Lightbulb,
  List,
  LogOut,
  Menu,
  Moon,
  PanelLeft,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShoppingCart,
  Sparkles,
  Sun,
  Target,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useFinance } from '../context/FinanceContext';
import type { AnalysisPeriod } from '../types/finance';
import { smartDefaultAP } from '../utils/analytics';
import { AnalysisPeriodNotice, AnalysisPeriodPopover } from './AnalysisPeriodPopover';
import { FinanceTipsPopup } from './FinanceTipCard';

export interface FinanceOutletContext {
  ap: AnalysisPeriod;
  setAp: (next: AnalysisPeriod) => void;
  openEntryModal: (defaultTab?: 'manual' | 'ai' | 'file' | 'paste') => void;
  openSearch: () => void;
}

const ROUTE_TITLES: Record<string, string> = {
  '/financeiro': 'Visão geral',
  '/financeiro/lancamentos': 'Lançamentos',
  '/financeiro/metas': 'Metas de orçamento',
  '/financeiro/comparativo': 'Comparativo mensal',
  '/financeiro/insights': 'Insights e assinaturas',
  '/financeiro/ia': 'Assistente de IA',
  '/financeiro/compras': 'Lista de Compras',
  '/financeiro/alimentacao': 'Alimentação Planejada',
  '/financeiro/configuracoes': 'Configurações',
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

  const location = useLocation();
  const navigate = useNavigate();

  const [ap, setAp] = useState<AnalysisPeriod>(() => smartDefaultAP(allTransactions));
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [drawerSearch, setDrawerSearch] = useState('');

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
    document.body.classList.toggle('sidebar-collapsed', sidebarCollapsed);
    return () => {
      document.body.classList.remove('sidebar-collapsed');
    };
  }, [sidebarCollapsed]);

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
  const isOverviewOrShopping =
    currentPath === '/financeiro' ||
    currentPath === '/financeiro/compras' ||
    currentPath === '/financeiro/alimentacao';
  const isNonLedgerSubroute =
    currentPath === '/financeiro/compras' ||
    currentPath === '/financeiro/alimentacao';

  const openSearch = () => {
    navigate('/financeiro/lancamentos?focus=search');
  };

  const navItems = [
    { to: '/financeiro', label: 'Visão geral', icon: LayoutDashboard, end: true },
    { to: '/financeiro/compras', label: 'Lista de compras', icon: ShoppingCart },
    { to: '/financeiro/alimentacao', label: 'Alimentação', icon: UtensilsCrossed },
    {
      to: '/financeiro/lancamentos',
      label: 'Lançamentos',
      icon: List,
      badge: allTransactions.length,
    },
    { to: '/financeiro/metas', label: 'Metas de orçamento', icon: Target },
    { to: '/financeiro/comparativo', label: 'Comparativo mensal', icon: BarChart3 },
    { to: '/financeiro/insights', label: 'Insights e assinaturas', icon: Sparkles },
    { to: '/financeiro/ia', label: 'Assistente de IA', icon: Bot },
  ];

  const syncChipClass =
    syncStatus.state === 'ok'
      ? 'syncchip ok'
      : syncStatus.state === 'syncing'
        ? 'syncchip syncing'
        : syncStatus.state === 'error' || syncStatus.state === 'offline'
          ? 'syncchip error'
          : 'syncchip';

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
          {/* RBAC RoleGuard: Exibe <- Anotaí EXCLUSIVAMENTE se role === 'admin' */}
          {role === 'admin' && (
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
              <span>Modo Sandbox</span>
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
                <span>Configurações</span>
              </span>
            </NavLink>

            <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-semibold text-[var(--foreground)]">
                    {user.displayName}
                  </div>
                  {user.email && (
                    <div className="truncate text-[11px] text-[var(--muted)]">{user.email}</div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void signOut()}
                  className="icon-square-btn icon-square-btn--sm"
                  title="Encerrar sessão"
                  aria-label="Sair da conta"
                >
                  <LogOut size={14} />
                </button>
              </div>
              <div className="mt-2 flex items-center justify-between gap-1">
                <span className={syncChipClass} title={syncStatus.message}>
                  {isTestMode ? (
                    <FlaskConical size={11} />
                  ) : syncStatus.state === 'offline' || syncStatus.state === 'error' ? (
                    <CloudOff size={11} />
                  ) : (
                    <Cloud size={11} />
                  )}
                  <span className="truncate max-w-[140px]">
                    {isTestMode ? 'Sandbox Local' : syncStatus.message}
                  </span>
                </span>
                {!isTestMode && (
                  <button
                    type="button"
                    onClick={() => void syncNow()}
                    className="icon-square-btn icon-square-btn--xs"
                    title="Sincronizar agora"
                    aria-label="Sincronizar com Firestore"
                  >
                    <RefreshCw
                      size={12}
                      className={syncStatus.state === 'syncing' ? 'animate-spin' : ''}
                    />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="anotai-main-col">
        {/* Desktop Top Header */}
        <header className="anotai-header-desktop">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              className="icon-square-btn"
              title={sidebarCollapsed ? 'Expandir barra lateral' : 'Recolher barra lateral'}
              aria-label="Alternar barra lateral"
            >
              <PanelLeft size={16} />
            </button>
            <span className="font-display text-lg font-semibold tracking-tight text-[var(--foreground)] truncate">
              {pageTitle}
            </span>
            {isTestMode && (
              <span className="bdg warn shrink-0">
                <FlaskConical size={12} />
                Modo Sandbox
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={toggleShowTips}
              aria-pressed={showTips}
              title={showTips ? 'Desativar modo de dicas' : 'Ativar modo de dicas contextuais'}
              className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-md)] border px-3 py-1.5 text-xs font-medium transition-colors ${
                showTips
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)]'
              }`}
            >
              <Lightbulb size={14} strokeWidth={1.75} aria-hidden="true" />
              <span>Dicas</span>
            </button>
            {!isNonLedgerSubroute && (
              <AnalysisPeriodPopover ap={ap} onChange={setAp} allRows={allTransactions} />
            )}
          </div>
        </header>

        {/* Mobile Top Header */}
        <header className="anotai-header-mobile">
          <div className="flex items-center gap-2 min-w-0">
            {role === 'admin' && (
              <button
                type="button"
                onClick={navigateToAnotai}
                className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs font-semibold text-[var(--foreground)]"
                aria-label="Voltar ao Anotaí"
              >
                <ArrowLeft size={13} className="text-[var(--accent)]" />
                <span>Anotaí</span>
              </button>
            )}
            <span className="font-display text-base font-semibold truncate">{pageTitle}</span>
            {isTestMode && (
              <span className="bdg warn !text-[10px] !px-1.5 shrink-0">
                <FlaskConical size={10} />
                Modo Sandbox
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={toggleShowTips}
              aria-pressed={showTips}
              aria-label={showTips ? 'Desativar modo de dicas' : 'Ativar modo de dicas'}
              title={showTips ? 'Desativar modo de dicas' : 'Ativar modo de dicas'}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-md)] transition-colors ${
                showTips
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]'
              }`}
            >
              <Lightbulb size={17} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-md)] text-[var(--muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
              aria-label="Alternar tema"
            >
              {isDark ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            {role === 'finance_only' && (
              <button
                type="button"
                onClick={() => void signOut()}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-md)] text-[var(--muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
                aria-label="Sair da conta"
                title="Sair"
              >
                <LogOut size={17} />
              </button>
            )}
          </div>
        </header>

        {/* Mobile Period Strip */}
        {!isNonLedgerSubroute && (
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 lg:hidden">
            <span className="text-[11px] font-medium text-[var(--muted)] truncate">
              Período de análise
            </span>
            <AnalysisPeriodPopover ap={ap} onChange={setAp} allRows={allTransactions} />
          </div>
        )}

        {/* Main View Area */}
        <main className="anotai-main">
          {isOverviewOrShopping && (
            <div className="mb-4 flex items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
              <nav
                aria-label="Subnavegação do painel financeiro"
                className="seg max-w-full overflow-x-auto"
              >
                <NavLink
                  to="/financeiro"
                  end
                  className={({ isActive }) =>
                    `inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-[var(--radius-sm)] px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                      isActive
                        ? 'bg-[var(--surface)] font-semibold text-[var(--foreground)] shadow-[var(--sh)]'
                        : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                    }`
                  }
                >
                  <LayoutDashboard size={14} />
                  <span>Visão Geral</span>
                </NavLink>
                <NavLink
                  to="/financeiro/compras"
                  className={({ isActive }) =>
                    `inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-[var(--radius-sm)] px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                      isActive
                        ? 'bg-[var(--surface)] font-semibold text-[var(--foreground)] shadow-[var(--sh)]'
                        : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                    }`
                  }
                >
                  <ShoppingCart size={14} />
                  <span>Lista de Compras</span>
                </NavLink>
                <NavLink
                  to="/financeiro/alimentacao"
                  className={({ isActive }) =>
                    `inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 rounded-[var(--radius-sm)] px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                      isActive
                        ? 'bg-[var(--surface)] font-semibold text-[var(--foreground)] shadow-[var(--sh)]'
                        : 'text-[var(--muted)] hover:text-[var(--foreground)]'
                    }`
                  }
                >
                  <UtensilsCrossed size={14} />
                  <span>Alimentação</span>
                </NavLink>
              </nav>
            </div>
          )}
          {!isNonLedgerSubroute && <AnalysisPeriodNotice ap={ap} />}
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
              `flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                isActive ? 'text-[var(--accent)] font-semibold' : 'text-[var(--muted)]'
              }`
            }
          >
            <LayoutDashboard size={18} />
            <span>Início</span>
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
          onClick={() => setMobileMenuOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Menu de navegação"
        >
          <div
            className="w-full rounded-t-[var(--radius-sheet)] border-t border-[var(--border)] bg-[var(--surface)] p-4 pb-safe shadow-[var(--shadow-popover)]"
            onClick={(e) => e.stopPropagation()}
          >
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
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  navigateToAnotai();
                }}
                className="anotai-back-btn mb-3"
              >
                <ArrowLeft size={15} className="text-[var(--accent)]" />
                <span>Anotaí (Início)</span>
              </button>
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
                <span>Configurações</span>
              </NavLink>
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-[var(--border)] pt-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold">{user.displayName}</div>
                <div className="truncate text-xs text-[var(--muted)]">{syncStatus.message}</div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  void signOut();
                }}
                className="btn btn-secondary btn--sm"
              >
                <LogOut size={14} />
                <span>Sair</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <FinanceTipsPopup
        currentPath={currentPath}
        pageTitle={pageTitle}
        sidebarCollapsed={sidebarCollapsed}
      />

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

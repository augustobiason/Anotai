import React, { useEffect } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { GoogleWorkspaceProvider } from './context/GoogleWorkspaceContext';
import { AnotaiProvider, useAnotai } from './context/AnotaiContext';
import { CloudSyncProvider } from './context/CloudSyncContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthGateView } from './components/AuthGateView';
import { Layout } from './components/Layout';
import { RoleGuard } from './components/RoleGuard';
import { QuickCaptureModal } from './components/QuickCaptureModal';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { RecordDetailDrawer } from './components/RecordDetailDrawer';
import { VaultModal } from './components/VaultModal';
import { ConflictResolverModal } from './components/ConflictResolverModal';
import { AiAssistantDrawer } from './components/AiAssistantDrawer';
import { HomeView } from './components/views/HomeView';
import { InboxView } from './components/views/InboxView';
import { AreasView } from './components/views/AreasView';
import { ObjectivesView } from './components/views/ObjectivesView';
import { ProjectsView } from './components/views/ProjectsView';
import { RoutineView } from './components/views/RoutineView';
import { LibraryView } from './components/views/LibraryView';
import { IntegrationsView } from './components/views/IntegrationsView';
import { RadarView } from './components/views/RadarView';
import { SettingsView } from './components/views/SettingsView';
import { ReviewsView } from './components/views/ReviewsView';
import { FinanceiroView } from './components/views/FinanceiroView';
import {
  buildRecordInputFromShare,
  consumePendingQuickExpense,
  consumePendingSharePayload,
  parseShareTargetUrl,
  stashPendingQuickExpense,
  stashPendingSharePayload,
} from './utils/shareTarget';
import {
  parseQuickExpenseParams,
  type PendingQuickExpense,
} from './modules/financeiro/utils/quickGastoParser';
import { getRouterBasename, stripAppBase, toAppPath, canAccessModule } from './utils/rbac';

function AnotaiShell() {
  const { firebaseConfigured, authReady, profileReady, user, userProfile, isFinanceOnly } =
    useAuth();
  const { activeModule, setActiveModule, isLoading, createRecord, notify } = useAnotai();

  // Capture incoming Web Share Target & ?gasto= quick-expense params immediately and normalize browser URL
  useEffect(() => {
    const quickExpense = parseQuickExpenseParams(window.location.search);
    if (quickExpense) {
      stashPendingQuickExpense(quickExpense);
      window.history.replaceState({}, '', toAppPath('/financeiro'));
      return;
    }
    const parsed = parseShareTargetUrl(
      stripAppBase(window.location.pathname),
      window.location.search
    );
    if (parsed) {
      stashPendingSharePayload(parsed);
      window.history.replaceState({}, '', toAppPath('/'));
    }
  }, []);

  const isAuthenticated = authReady && (!firebaseConfigured || Boolean(user));
  const hasWorkspaceAccess = isAuthenticated && profileReady;

  useEffect(() => {
    if (!hasWorkspaceAccess || isLoading || !userProfile) return;

    // Route ?gasto= quick expense to Financeiro for any authorized Financeiro user (admin or finance_only)
    if (canAccessModule(userProfile, 'financeiro')) {
      const pendingExpense = window.sessionStorage.getItem('anotai_pending_quick_expense');
      if (pendingExpense) {
        if (activeModule !== 'financeiro') {
          setActiveModule('financeiro');
        }
        return;
      }
    } else {
      consumePendingQuickExpense<PendingQuickExpense>();
    }

    if (!canAccessModule(userProfile, 'entrada')) {
      // Discard any pending share payload if signed-in account cannot access personal Inbox
      consumePendingSharePayload();
      return;
    }
    const pending = consumePendingSharePayload();
    if (!pending) return;

    void createRecord(buildRecordInputFromShare(pending))
      .then(() => {
        setActiveModule('entrada');
        notify('Conteúdo compartilhado salvo diretamente na Entrada.', 'ok');
      })
      .catch(() => {
        notify('Não foi possível salvar o compartilhamento recebido.', 'alert');
      });
  }, [hasWorkspaceAccess, isLoading, userProfile, activeModule, createRecord, setActiveModule, notify]);

  if (!authReady || (Boolean(user) && !profileReady)) {
    return (
      <div
        className="flex min-h-screen items-center justify-center bg-[var(--background)] text-[var(--foreground)]"
        aria-busy="true"
        aria-label="Verificando acesso"
      >
        <div className="space-y-2 text-center">
          <p className="font-display text-2xl font-semibold tracking-tight">Anotaí</p>
          <p className="text-xs text-[var(--muted)]">
            Validando sessão e permissões da conta...
          </p>
        </div>
      </div>
    );
  }

  if (firebaseConfigured && !user) {
    return <AuthGateView />;
  }

  const renderModuleView = () => {
    switch (activeModule) {
      case 'inicio':
        return <HomeView />;
      case 'entrada':
        return <InboxView />;
      case 'areas':
        return <AreasView />;
      case 'objetivos':
        return <ObjectivesView />;
      case 'projetos':
        return <ProjectsView />;
      case 'rotina':
        return <RoutineView />;
      case 'biblioteca':
        return <LibraryView />;
      case 'integracoes':
        return <IntegrationsView />;
      case 'configuracoes':
        return <SettingsView />;
      case 'radar':
        return <RadarView />;
      case 'revisoes':
        return <ReviewsView />;
      case 'financeiro':
        return <FinanceiroView />;
      default:
        return isFinanceOnly ? <FinanceiroView /> : <HomeView />;
    }
  };

  const renderContent = () => {
    if (isLoading) {
      return (
        <div className="space-y-6" aria-busy="true" aria-label="Carregando base local">
          <div className="h-9 w-56 animate-pulse rounded-md bg-[var(--surface-subtle)]" />
          <div className="h-28 w-full animate-pulse rounded-xl bg-[var(--surface-subtle)]" />
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-20 animate-pulse rounded-lg bg-[var(--surface-subtle)]"
              />
            ))}
          </div>
        </div>
      );
    }

    return <RoleGuard requiredModule={activeModule}>{renderModuleView()}</RoleGuard>;
  };

  return (
    <Layout>
      {renderContent()}
      {!isFinanceOnly && activeModule !== 'financeiro' && (
        <>
          <QuickCaptureModal />
          <GlobalSearchModal />
          <RecordDetailDrawer />
          <AiAssistantDrawer />
          <ConflictResolverModal />
        </>
      )}
      {hasWorkspaceAccess && !isLoading && <VaultModal />}
    </Layout>
  );
}

export default function App() {
  const routerBasename = getRouterBasename();
  return (
    <ErrorBoundary>
      <BrowserRouter basename={routerBasename || undefined}>
        <AuthProvider>
          <GoogleWorkspaceProvider>
            <AnotaiProvider>
              <CloudSyncProvider>
                <AnotaiShell />
              </CloudSyncProvider>
            </AnotaiProvider>
          </GoogleWorkspaceProvider>
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  );
}

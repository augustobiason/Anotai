import React, { Suspense, lazy, useEffect, useState } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { GoogleWorkspaceProvider } from './context/GoogleWorkspaceContext';
import { AnotaiProvider, useAnotai } from './context/AnotaiContext';
import { CloudSyncProvider } from './context/CloudSyncContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthGateView } from './components/AuthGateView';
import { Layout } from './components/Layout';
import { RoleGuard } from './components/RoleGuard';
import { HomeView } from './components/views/HomeView';
import { InstantCaptureView } from './components/InstantCaptureView';
import {
  buildRecordInputFromShare,
  consumePendingDirectText,
  consumePendingQuickExpense,
  consumePendingSharePayload,
  isInstantCaptureUrl,
  parseDirectTextCaptureUrl,
  parseShareTargetUrl,
  stashPendingDirectText,
  stashPendingQuickExpense,
  stashPendingSharePayload,
} from './utils/shareTarget';
import {
  parseQuickExpenseParams,
  type PendingQuickExpense,
} from './modules/financeiro/utils/quickGastoParser';
import { getRouterBasename, stripAppBase, toAppPath, canAccessModule } from './utils/rbac';

const InboxView = lazy(() =>
  import('./components/views/InboxView').then((m) => ({ default: m.InboxView }))
);
const AreasView = lazy(() =>
  import('./components/views/AreasView').then((m) => ({ default: m.AreasView }))
);
const ObjectivesView = lazy(() =>
  import('./components/views/ObjectivesView').then((m) => ({ default: m.ObjectivesView }))
);
const ProjectsView = lazy(() =>
  import('./components/views/ProjectsView').then((m) => ({ default: m.ProjectsView }))
);
const RoutineView = lazy(() =>
  import('./components/views/RoutineView').then((m) => ({ default: m.RoutineView }))
);
const LibraryView = lazy(() =>
  import('./components/views/LibraryView').then((m) => ({ default: m.LibraryView }))
);
const IntegrationsView = lazy(() =>
  import('./components/views/IntegrationsView').then((m) => ({ default: m.IntegrationsView }))
);
const RadarView = lazy(() =>
  import('./components/views/RadarView').then((m) => ({ default: m.RadarView }))
);
const SettingsView = lazy(() =>
  import('./components/views/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const ReviewsView = lazy(() =>
  import('./components/views/ReviewsView').then((m) => ({ default: m.ReviewsView }))
);
const FinanceiroView = lazy(() =>
  import('./components/views/FinanceiroView').then((m) => ({ default: m.FinanceiroView }))
);
const AlimentacaoView = lazy(() =>
  import('./modules/alimentacao/AlimentacaoView').then((m) => ({ default: m.AlimentacaoView }))
);

const QuickCaptureModal = lazy(() =>
  import('./components/QuickCaptureModal').then((m) => ({ default: m.QuickCaptureModal }))
);
const GlobalSearchModal = lazy(() =>
  import('./components/GlobalSearchModal').then((m) => ({ default: m.GlobalSearchModal }))
);
const RecordDetailDrawer = lazy(() =>
  import('./components/RecordDetailDrawer').then((m) => ({ default: m.RecordDetailDrawer }))
);
const AiAssistantDrawer = lazy(() =>
  import('./components/AiAssistantDrawer').then((m) => ({ default: m.AiAssistantDrawer }))
);
const ConflictResolverModal = lazy(() =>
  import('./components/ConflictResolverModal').then((m) => ({ default: m.ConflictResolverModal }))
);
const VaultModal = lazy(() =>
  import('./components/VaultModal').then((m) => ({ default: m.VaultModal }))
);

function ViewLoadingSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Carregando módulo">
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

function AnotaiShell() {
  const { firebaseConfigured, authReady, profileReady, user, userProfile, isFinanceOnly } =
    useAuth();
  const { activeModule, setActiveModule, isLoading, createRecord, notify } = useAnotai();

  // Capture incoming Web Share Target, ?texto=, & ?gasto= params immediately and normalize browser URL
  useEffect(() => {
    const quickExpense = parseQuickExpenseParams(window.location.search);
    if (quickExpense) {
      stashPendingQuickExpense(quickExpense);
      window.history.replaceState({}, '', toAppPath('/financeiro'));
      return;
    }

    const directText = parseDirectTextCaptureUrl(window.location.search);
    if (directText) {
      stashPendingDirectText(directText);
      window.history.replaceState({}, '', toAppPath('/'));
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
      // Discard any pending share or direct-text payload if signed-in account cannot access personal Inbox
      consumePendingSharePayload();
      consumePendingDirectText();
      return;
    }

    const directText = consumePendingDirectText();
    if (directText) {
      void createRecord({
        recordType: 'entrada',
        privacyLevel: 'pessoal',
        title: '',
        content: directText,
        tags: [{ label: 'captura-rapida', dimension: 'origem' }],
      })
        .then(() => {
          setActiveModule('entrada');
          notify('Anotação salva diretamente na Caixa de Entrada.', 'ok');
        })
        .catch(() => {
          notify('Não foi possível salvar a anotação recebida.', 'alert');
        });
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
      case 'alimentacao':
        return <AlimentacaoView onToast={(msg) => notify(msg, 'ok')} />;
      default:
        return isFinanceOnly ? <FinanceiroView /> : <HomeView />;
    }
  };

  const renderContent = () => {
    if (isLoading) {
      return <ViewLoadingSkeleton />;
    }

    return (
      <RoleGuard requiredModule={activeModule}>
        <Suspense fallback={<ViewLoadingSkeleton />}>{renderModuleView()}</Suspense>
      </RoleGuard>
    );
  };

  return (
    <Layout>
      {renderContent()}
      {!isFinanceOnly && activeModule !== 'financeiro' && (
        <Suspense fallback={null}>
          <QuickCaptureModal />
          <GlobalSearchModal />
          <RecordDetailDrawer />
          <AiAssistantDrawer />
          <ConflictResolverModal />
        </Suspense>
      )}
      {hasWorkspaceAccess && !isLoading && (
        <Suspense fallback={null}>
          <VaultModal />
        </Suspense>
      )}
    </Layout>
  );
}

export default function App() {
  const [instantCaptureMode, setInstantCaptureMode] = useState<boolean>(() =>
    typeof window !== 'undefined' && isInstantCaptureUrl(window.location.search)
  );
  const routerBasename = getRouterBasename();

  if (instantCaptureMode) {
    return (
      <ErrorBoundary>
        <InstantCaptureView
          onOpenFullApp={() => {
            window.history.replaceState({}, '', toAppPath('/'));
            setInstantCaptureMode(false);
          }}
        />
      </ErrorBoundary>
    );
  }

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

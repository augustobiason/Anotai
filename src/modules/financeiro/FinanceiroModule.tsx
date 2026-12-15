import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { consumePendingQuickExpense, QUICK_EXPENSE_EVENT } from '../../utils/shareTarget';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FinanceProvider, useFinance } from './context/FinanceContext';
import { Shell } from './components/Shell';
import type { EntryModalInitialDraft } from './components/modals/EntryModal';
import {
  buildQuickExpenseDraft,
  type PendingQuickExpense,
} from './utils/quickGastoParser';
import { OverviewView } from './components/views/OverviewView';

const EntryModal = lazy(() =>
  import('./components/modals/EntryModal').then((m) => ({ default: m.EntryModal }))
);
const TransactionsView = lazy(() =>
  import('./components/views/TransactionsView').then((m) => ({ default: m.TransactionsView }))
);
const BudgetsView = lazy(() =>
  import('./components/views/BudgetsView').then((m) => ({ default: m.BudgetsView }))
);
const ComparisonView = lazy(() =>
  import('./components/views/ComparisonView').then((m) => ({ default: m.ComparisonView }))
);
const InsightsView = lazy(() =>
  import('./components/views/InsightsView').then((m) => ({ default: m.InsightsView }))
);
const AssistantView = lazy(() =>
  import('./components/views/AssistantView').then((m) => ({ default: m.AssistantView }))
);
const SettingsView = lazy(() =>
  import('./components/views/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const ShoppingListView = lazy(() =>
  import('./components/views/ShoppingListView').then((m) => ({ default: m.ShoppingListView }))
);
const AlimentacaoView = lazy(() =>
  import('../alimentacao/AlimentacaoView').then((m) => ({ default: m.AlimentacaoView }))
);

const TabFallback: React.FC = () => (
  <div className="flex min-h-[200px] items-center justify-center text-sm text-[var(--muted)]">
    Carregando...
  </div>
);

const FinanceiroRoutes: React.FC = () => {
  const { ready, configs, showToast } = useFinance();
  const [entryModalTab, setEntryModalTab] = useState<'manual' | 'ai' | 'file' | 'paste' | null>(null);
  const [entryInitialDraft, setEntryInitialDraft] = useState<EntryModalInitialDraft | null>(null);

  useEffect(() => {
    if (!ready) return;
    const consumeQuickExpense = () => {
      const pending = consumePendingQuickExpense<PendingQuickExpense>();
      if (!pending) return;
      setEntryInitialDraft(buildQuickExpenseDraft(pending, configs));
      setEntryModalTab('ai');
    };
    consumeQuickExpense();
    window.addEventListener(QUICK_EXPENSE_EVENT, consumeQuickExpense);
    return () => window.removeEventListener(QUICK_EXPENSE_EVENT, consumeQuickExpense);
  }, [ready, configs]);

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--background)] p-6 text-sm text-[var(--muted)]">
        Carregando módulo financeiro...
      </div>
    );
  }

  return (
    <>
      <Routes>
        <Route
          path="/financeiro"
          element={
            <Shell
              onOpenEntryModal={(tab = 'manual') => {
                setEntryInitialDraft(null);
                setEntryModalTab(tab);
              }}
            />
          }
        >
          <Route index element={<OverviewView />} />
          <Route
            path="lancamentos"
            element={
              <Suspense fallback={<TabFallback />}>
                <TransactionsView />
              </Suspense>
            }
          />
          <Route
            path="metas"
            element={
              <Suspense fallback={<TabFallback />}>
                <BudgetsView />
              </Suspense>
            }
          />
          <Route
            path="comparativo"
            element={
              <Suspense fallback={<TabFallback />}>
                <ComparisonView />
              </Suspense>
            }
          />
          <Route
            path="insights"
            element={
              <Suspense fallback={<TabFallback />}>
                <InsightsView />
              </Suspense>
            }
          />
          <Route
            path="ia"
            element={
              <Suspense fallback={<TabFallback />}>
                <AssistantView />
              </Suspense>
            }
          />
          <Route
            path="compras"
            element={
              <Suspense fallback={<TabFallback />}>
                <ShoppingListView />
              </Suspense>
            }
          />
          <Route
            path="alimentacao"
            element={
              <Suspense fallback={<TabFallback />}>
                <AlimentacaoView onToast={showToast} embeddedInFinance />
              </Suspense>
            }
          />
          <Route
            path="configuracoes"
            element={
              <Suspense fallback={<TabFallback />}>
                <SettingsView />
              </Suspense>
            }
          />
        </Route>
        <Route path="*" element={<Navigate to="/financeiro" replace />} />
      </Routes>

      {entryModalTab && (
        <Suspense fallback={null}>
          <EntryModal
            initialTab={entryModalTab}
            initialDraft={entryInitialDraft}
            onClose={() => {
              setEntryModalTab(null);
              setEntryInitialDraft(null);
            }}
          />
        </Suspense>
      )}
    </>
  );
};

export const FinanceiroModule: React.FC = () => {
  return (
    <ErrorBoundary>
      <FinanceProvider>
        <FinanceiroRoutes />
      </FinanceProvider>
    </ErrorBoundary>
  );
};

import React, { useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { consumePendingQuickExpense, QUICK_EXPENSE_EVENT } from '../../utils/shareTarget';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FinanceProvider, useFinance } from './context/FinanceContext';
import { Shell } from './components/Shell';
import { EntryModal, type EntryModalInitialDraft } from './components/modals/EntryModal';
import {
  buildQuickExpenseDraft,
  type PendingQuickExpense,
} from './utils/quickGastoParser';
import { OverviewView } from './components/views/OverviewView';
import { TransactionsView } from './components/views/TransactionsView';
import { BudgetsView } from './components/views/BudgetsView';
import { ComparisonView } from './components/views/ComparisonView';
import { InsightsView } from './components/views/InsightsView';
import { AssistantView } from './components/views/AssistantView';
import { SettingsView } from './components/views/SettingsView';
import { ShoppingListView } from './components/views/ShoppingListView';

const FinanceiroRoutes: React.FC = () => {
  const { ready, configs } = useFinance();
  const [entryModalTab, setEntryModalTab] = useState<'ai' | 'file' | 'paste' | null>(null);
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
              onOpenEntryModal={(tab = 'ai') => {
                setEntryInitialDraft(null);
                setEntryModalTab(tab);
              }}
            />
          }
        >
          <Route index element={<OverviewView />} />
          <Route path="lancamentos" element={<TransactionsView />} />
          <Route path="metas" element={<BudgetsView />} />
          <Route path="comparativo" element={<ComparisonView />} />
          <Route path="insights" element={<InsightsView />} />
          <Route path="ia" element={<AssistantView />} />
          <Route path="compras" element={<ShoppingListView />} />
          <Route path="configuracoes" element={<SettingsView />} />
        </Route>
        <Route path="*" element={<Navigate to="/financeiro" replace />} />
      </Routes>

      {entryModalTab && (
        <EntryModal
          initialTab={entryModalTab}
          initialDraft={entryInitialDraft}
          onClose={() => {
            setEntryModalTab(null);
            setEntryInitialDraft(null);
          }}
        />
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

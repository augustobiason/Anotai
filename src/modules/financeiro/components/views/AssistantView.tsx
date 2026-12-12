import React, { useMemo, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Bot, Loader2, Send, Trash2 } from 'lucide-react';
import { useFinance } from '../../context/FinanceContext';
import type { ChatMessage } from '../../types/finance';
import type { FinanceOutletContext } from '../Shell';
import { apMatch, buildFinancialContext, isExcludedRow, mdToSafeHtml } from '../../utils/analytics';

const QUICK_PROMPTS = [
  'Onde posso economizar mais este mês?',
  'Resuma meus gastos por categoria no período.',
  'Quais assinaturas estão pesando mais no orçamento?',
  'Quais são os maiores desvios ou gastos atípicos do período?',
];

export const AssistantView: React.FC = () => {
  const { allTransactions, configs, isTestMode } = useFinance();
  const { ap } = useOutletContext<FinanceOutletContext>();

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const listEndRef = useRef<HTMLDivElement>(null);

  const ignoreNeutral = configs.interface.ignoreNeutral !== false;
  const shownRows = useMemo(
    () =>
      allTransactions.filter(
        (r) => apMatch(r, ap) && !isExcludedRow(r, configs.categorias, ignoreNeutral)
      ),
    [allTransactions, ap, configs.categorias, ignoreNeutral]
  );

  const sendMessage = async (textOverride?: string) => {
    const prompt = (textOverride ?? input).trim();
    if (!prompt || loading) return;

    const nextUserMsg: ChatMessage = { role: 'user', text: prompt };
    const nextHistory = [...messages, nextUserMsg];
    setMessages(nextHistory);
    if (!textOverride) setInput('');
    setLoading(true);
    setError('');

    try {
      const financialContext = buildFinancialContext({
        allRows: allTransactions,
        shownRows,
        ap,
        catCfg: configs.categorias,
        budCfg: configs.metas,
        subsCfg: configs.assinaturas,
        ignoreNeutral,
        isTestMode,
      });

      const res = await fetch('/api/gemini/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          financialContext,
          history: nextHistory.slice(-12),
        }),
      });
      const json = (await res.json()) as { text?: string; error?: string };
      if (!res.ok) throw new Error(json.error || 'Erro ao consultar assistente de IA.');
      setMessages([...nextHistory, { role: 'model', text: json.text || '' }]);
      setTimeout(() => listEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro de conexão com o assistente.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="card box-border flex min-h-[68vh] w-full max-w-full min-w-0 flex-col justify-between gap-3 overflow-x-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-[var(--accent-soft)] text-[var(--accent)]">
            <Bot size={18} />
          </div>
          <div className="min-w-0">
            <h2 className="!m-0 !bg-none !p-0 truncate text-base font-semibold">
              Assistente Financeiro
            </h2>
            <p className="truncate text-xs text-[var(--muted)] tabular-nums">
              Contexto ativo: {shownRows.length} lançamento(s) no período
            </p>
          </div>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setMessages([]);
              setError('');
            }}
            className="btn btn-secondary btn--sm shrink-0"
          >
            <Trash2 size={13} />
            <span>Limpar conversa</span>
          </button>
        )}
      </div>

      {/* Chat Messages */}
      <div className="min-w-0 flex-1 space-y-3 overflow-y-auto overflow-x-hidden py-2">
        {messages.length === 0 ? (
          <div className="space-y-4 py-4 sm:py-6 min-w-0">
            <p className="text-sm text-[var(--muted)]">
              Faça perguntas sobre seus gastos, metas, assinaturas ou peça planos práticos de economia com base no período selecionado.
            </p>
            <div className="flex flex-wrap gap-2">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void sendMessage(q)}
                  className="btn btn-secondary btn--sm max-w-full text-left whitespace-normal"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m, idx) => (
            <div
              key={idx}
              className={`flex min-w-0 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`min-w-0 max-w-[92%] overflow-hidden rounded-[var(--radius-lg)] px-3.5 py-2.5 text-sm sm:max-w-[78%] sm:px-4 ${
                  m.role === 'user'
                    ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
                    : 'border border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--foreground)]'
                }`}
              >
                {m.role === 'user' ? (
                  <p className="m-0 whitespace-pre-wrap break-words">{m.text}</p>
                ) : (
                  <div
                    className="chat-md tabular-nums"
                    dangerouslySetInnerHTML={{ __html: mdToSafeHtml(m.text) }}
                  />
                )}
              </div>
            </div>
          ))
        )}
        {loading && (
          <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
            <Loader2 size={14} className="animate-spin text-[var(--accent)]" />
            <span>Analisando seus dados financeiros...</span>
          </div>
        )}
        {error && (
          <div className="rounded-[var(--radius-md)] border border-[var(--status-alert)] bg-[var(--status-alert-soft)] px-3 py-2 text-xs text-[var(--status-alert)] break-words">
            {error}
          </div>
        )}
        <div ref={listEndRef} />
      </div>

      {/* Input Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage();
        }}
        className="flex w-full min-w-0 items-center gap-2 border-t border-[var(--border)] pt-3"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Pergunte sobre lançamentos, metas ou economia..."
          className="pf-input min-w-0 flex-1"
          disabled={loading}
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="btn btn-primary shrink-0 !px-3"
          aria-label="Enviar mensagem"
        >
          <Send size={15} />
          <span className="hidden sm:inline">Enviar</span>
        </button>
      </form>
    </div>
  );
};

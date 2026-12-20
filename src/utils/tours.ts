import type { ModuleId } from '../types/anotai';

export type TourModuleId =
  | 'inicio'
  | 'entrada'
  | 'projetos'
  | 'rotina'
  | 'compras'
  | 'alimentacao'
  | 'financeiro';

export type TourIconName =
  | 'home'
  | 'inbox'
  | 'folder'
  | 'check'
  | 'shopping'
  | 'utensils'
  | 'wallet'
  | 'sparkles'
  | 'target'
  | 'calendar'
  | 'link'
  | 'zap';

export interface TourStep {
  id: string;
  title: string;
  body: string;
  icon: TourIconName;
}

export interface FirstUseTourDef {
  id: TourModuleId;
  moduleLabel: string;
  steps: TourStep[];
}

export const SEEN_TOURS_STORAGE_KEY = 'seen_tours';
export const TOURS_CHANGED_EVENT = 'anotai-tours-changed';

export const TOUR_MODULE_IDS: readonly TourModuleId[] = [
  'inicio',
  'entrada',
  'projetos',
  'rotina',
  'compras',
  'alimentacao',
  'financeiro',
];

export const MODULE_TOURS: Record<TourModuleId, FirstUseTourDef> = {
  inicio: {
    id: 'inicio',
    moduleLabel: 'Início',
    steps: [
      {
        id: 'inicio-1',
        title: 'Resumo direto do seu dia',
        body: 'Veja tarefas pendentes, contas vencendo nos próximos 3 dias e atalhos para o que exige ação agora.',
        icon: 'home',
      },
      {
        id: 'inicio-2',
        title: 'Modo Foco Agora',
        body: 'Use o botão "Foco Agora" no topo para ocultar distrações e executar apenas a próxima tarefa prioritária.',
        icon: 'target',
      },
      {
        id: 'inicio-3',
        title: 'Resgate e captura rápida',
        body: 'O card "Lembrar disso" resgata ideias antigas. Para anotar algo em segundos, toque no botão "+" na barra.',
        icon: 'zap',
      },
    ],
  },
  entrada: {
    id: 'entrada',
    moduleLabel: 'Entrada',
    steps: [
      {
        id: 'entrada-1',
        title: 'Capture sem decidir na hora',
        body: 'Jogue ideias, links, áudios e tarefas rápidas aqui sem perder tempo classificando durante o dia.',
        icon: 'inbox',
      },
      {
        id: 'entrada-2',
        title: 'Triagem rápida anti-acúmulo',
        body: 'Toque em "Triagem rápida" para decidir um item por vez: fazer hoje, agendar, guardar nota ou descartar.',
        icon: 'zap',
      },
      {
        id: 'entrada-3',
        title: 'Envio direto para Compras e Receitas',
        body: 'Na barra de ações de cada item você manda ingredientes para a Lista de Compras ou salva links como Receita.',
        icon: 'shopping',
      },
    ],
  },
  projetos: {
    id: 'projetos',
    moduleLabel: 'Projetos',
    steps: [
      {
        id: 'projetos-1',
        title: 'Organize por frentes ativas',
        body: 'Agrupe notas, tarefas e referências em cada projeto. Os contadores das abas mostram apenas projetos ativos.',
        icon: 'folder',
      },
      {
        id: 'projetos-2',
        title: 'Conecte ideias com @ ou [[',
        body: 'Nos campos de texto, digite @ ou [[ para vincular outras notas, tarefas ou projetos e criar backlinks.',
        icon: 'link',
      },
    ],
  },
  rotina: {
    id: 'rotina',
    moduleLabel: 'Tarefas e Hábitos',
    steps: [
      {
        id: 'rotina-1',
        title: 'Prazos claros contra cegueira temporal',
        body: 'Todas as tarefas exibem etiquetas relativas de urgência para destacar rapidamente o que está atrasado ou vence hoje.',
        icon: 'calendar',
      },
      {
        id: 'rotina-2',
        title: 'Constância nos hábitos',
        body: 'Marque seus hábitos diários com um toque e acompanhe a sequência sem culpa quando precisar ajustar o ritmo.',
        icon: 'check',
      },
    ],
  },
  compras: {
    id: 'compras',
    moduleLabel: 'Compras',
    steps: [
      {
        id: 'compras-1',
        title: 'Listas pessoais e do casal',
        body: 'Adicione itens por categoria. Categorias compartilhadas sincronizam em tempo real entre vocês.',
        icon: 'shopping',
      },
      {
        id: 'compras-2',
        title: 'Marque no mercado com facilidade',
        body: 'Toque em um item para riscar durante a compra e use a limpeza rápida para arquivar os itens concluídos.',
        icon: 'check',
      },
    ],
  },
  alimentacao: {
    id: 'alimentacao',
    moduleLabel: 'Alimentação',
    steps: [
      {
        id: 'alimentacao-1',
        title: 'Cardápio semanal simples',
        body: 'Planeje café, almoço e jantar da semana com suas receitas salvas ou anotações livres.',
        icon: 'utensils',
      },
      {
        id: 'alimentacao-2',
        title: 'Organize receitas com IA',
        body: 'Cole um texto ou link de receita e use a chave Gemini configurada para estruturar ingredientes e modo de preparo.',
        icon: 'sparkles',
      },
      {
        id: 'alimentacao-3',
        title: 'Ingredientes direto para Compras',
        body: 'Abra qualquer receita ou semana e envie os ingredientes necessários direto para a Lista de Compras.',
        icon: 'shopping',
      },
    ],
  },
  financeiro: {
    id: 'financeiro',
    moduleLabel: 'Painel Financeiro',
    steps: [
      {
        id: 'financeiro-1',
        title: 'Visão rápida de saldo e vencimentos',
        body: 'Acompanhe entradas, saídas e contas próximas no período escolhido no topo da tela.',
        icon: 'wallet',
      },
      {
        id: 'financeiro-2',
        title: 'Divisão 50/50 com o casal',
        body: 'Ao compartilhar um lançamento ou seleção em lote, o app sugere 50/50 e permite ajustar o percentual antes de salvar.',
        icon: 'calendar',
      },
      {
        id: 'financeiro-3',
        title: 'Importe e categorize em segundos',
        body: 'Use "+" para registrar manualmente, importar extratos (CSV, OFX, Excel) ou lançar em texto livre com IA.',
        icon: 'sparkles',
      },
    ],
  },
};

export function resolveTourIdForModule(moduleId: ModuleId): TourModuleId | null {
  if ((TOUR_MODULE_IDS as readonly string[]).includes(moduleId)) {
    return moduleId as TourModuleId;
  }
  return null;
}

export function getSeenTours(storage?: Pick<Storage, 'getItem'> | null): TourModuleId[] {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  if (!target) return [];
  try {
    const raw = target.getItem(SEEN_TOURS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const validSet = new Set<string>(TOUR_MODULE_IDS);
    const seen = new Set<TourModuleId>();
    for (const item of parsed) {
      if (typeof item === 'string' && validSet.has(item)) {
        seen.add(item as TourModuleId);
      }
    }
    return Array.from(seen);
  } catch {
    return [];
  }
}

export function isTourSeen(
  tourId: TourModuleId,
  storage?: Pick<Storage, 'getItem'> | null
): boolean {
  return getSeenTours(storage).includes(tourId);
}

export function markTourSeen(
  tourId: TourModuleId,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null
): TourModuleId[] {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  const current = getSeenTours(target);
  if (current.includes(tourId)) return current;
  const next = [...current, tourId];
  if (target) {
    try {
      target.setItem(SEEN_TOURS_STORAGE_KEY, JSON.stringify(next));
      if (typeof window !== 'undefined' && target === window.localStorage) {
        window.dispatchEvent(new CustomEvent(TOURS_CHANGED_EVENT, { detail: { tourId } }));
      }
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }
  return next;
}

export function resetSeenTours(
  storage?: Pick<Storage, 'removeItem'> | null
): void {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? window.localStorage
        : null;
  if (!target) return;
  try {
    target.removeItem(SEEN_TOURS_STORAGE_KEY);
    if (typeof window !== 'undefined' && target === window.localStorage) {
      window.dispatchEvent(new CustomEvent(TOURS_CHANGED_EVENT));
    }
  } catch {
    // Ignore storage errors
  }
}

import type { ModuleId, UserRole } from '../types/anotai';

export type TipKind = 'dica' | 'atencao';
export type TipRoleScope = 'all' | 'admin';

export const TIPS_MODE_STORAGE_KEY = 'anotai_tips_mode_v1';
export const TIPS_DISMISSED_STORAGE_KEY = 'anotai_tips_dismissed_v1';
export const TIPS_CHANGED_EVENT = 'anotai-tips-changed';

export interface ContextualTip {
  id: string;
  module: ModuleId;
  kind: TipKind;
  title: string;
  body: string;
  actionLabel?: string;
  targetModule?: ModuleId;
  roleScope?: TipRoleScope;
  subroutes?: string[];
}

export const ALL_MODULE_IDS: ModuleId[] = [
  'inicio',
  'entrada',
  'areas',
  'projetos',
  'rotina',
  'biblioteca',
  'acervo',
  'integracoes',
  'radar',
  'revisoes',
  'revisoes_radar',
  'financeiro',
  'compras',
  'alimentacao',
  'configuracoes',
];

export const CONTEXTUAL_TIPS: ContextualTip[] = [
  // Início
  {
    id: 'inicio-captura',
    module: 'inicio',
    kind: 'dica',
    title: 'Ative o Foco Agora quando travar',
    body: 'Toque em "Foco Agora" no topo para ocultar os blocos da tela e concluir apenas a próxima prioridade.',
  },
  {
    id: 'inicio-personalizar',
    module: 'inicio',
    kind: 'dica',
    title: 'Fique de olho nas Contas Próximas',
    body: 'O radar financeiro aparece aqui automaticamente quando há contas atrasadas ou vencendo em até 3 dias.',
  },
  {
    id: 'inicio-destaque',
    module: 'inicio',
    kind: 'dica',
    title: 'Resgate ideias com Lembrar disso',
    body: 'Use o card diário para manter ativa uma nota antiga, arquivá-la ou puxar a próxima ação direto para hoje.',
  },

  // Entrada
  {
    id: 'entrada-triagem',
    module: 'entrada',
    kind: 'dica',
    title: 'Use a Triagem rápida (1 item por vez)',
    body: 'Toque em "Triagem rápida" para decidir rápido: fazer hoje, agendar, guardar nota, enviar para Compras ou salvar como Receita.',
  },
  {
    id: 'entrada-sensivel',
    module: 'entrada',
    kind: 'atencao',
    title: 'Proteja capturas confidenciais',
    body: 'Marque itens privados como Sensível. Eles ficam fora da IA e são criptografados pelo cofre na nuvem.',
    actionLabel: 'Abrir Configurações',
    targetModule: 'configuracoes',
  },

  // Áreas da vida
  {
    id: 'areas-papel',
    module: 'areas',
    kind: 'dica',
    title: 'Áreas contínuas vs. Projetos com prazo',
    body: 'Use Áreas para frentes permanentes (Saúde, Finanças, Trabalho). Tudo que tem fim definido vai em Projetos.',
    actionLabel: 'Ir para Projetos',
    targetModule: 'projetos',
  },
  {
    id: 'areas-icones',
    module: 'areas',
    kind: 'dica',
    title: 'Identificação visual rápida',
    body: 'Edite o ícone de cada área para reconhecê-la rápido nos filtros e no menu de favoritos.',
  },

  // Projetos
  {
    id: 'projetos-horizontes',
    module: 'projetos',
    kind: 'dica',
    title: 'Conecte notas e projetos com @ ou [[',
    body: 'Digite @ ou [[ nos textos para vincular projetos, tarefas ou notas. O rodapé mostra onde cada item foi citado.',
  },
  {
    id: 'projetos-proxima-acao',
    module: 'projetos',
    kind: 'dica',
    title: 'Mantenha uma próxima ação clara',
    body: 'Os contadores das abas consideram apenas projetos ativos. Defina sempre o próximo passo concreto para retomar sem atrito.',
  },

  // Tarefas e hábitos
  {
    id: 'rotina-sem-culpa',
    module: 'rotina',
    kind: 'dica',
    title: 'Leia as etiquetas de urgência',
    body: 'Use os selos de prazo para priorizar o que está atrasado ou vence hoje; reserve Horário fixo só para compromissos com hora marcada.',
  },
  {
    id: 'rotina-calendario',
    module: 'rotina',
    kind: 'dica',
    title: 'Alterne a visão no calendário',
    body: 'Troque entre Semana, 2 semanas, Mês e Ano para planejar entregas e marcar hábitos com um toque no dia.',
  },
  {
    id: 'rotina-habitos-pausa',
    module: 'rotina',
    kind: 'atencao',
    title: 'Pause hábitos em semanas atípicas',
    body: 'Durante viagens ou imprevistos, pause o hábito para preservar sua frequência sem perder o ritmo.',
  },

  // Biblioteca
  {
    id: 'biblioteca-busca',
    module: 'biblioteca',
    kind: 'dica',
    title: 'Busque com Ctrl K e destile com IA',
    body: 'A busca global ignora acentos. Dentro de qualquer nota, use "Destilar com IA" para resumir em até 3 tópicos e gerar tarefas.',
  },
  {
    id: 'biblioteca-versoes',
    module: 'biblioteca',
    kind: 'dica',
    title: 'Recupere versões anteriores',
    body: 'Cada edição fica salva no histórico do registro — abra a aba Histórico para revisar ou restaurar quando precisar.',
  },

  // Integrações
  {
    id: 'integracoes-seletivo',
    module: 'integracoes',
    kind: 'dica',
    title: 'Importe apenas o que você escolher',
    body: 'Selecione manualmente quais eventos, arquivos do Drive ou e-mails viram registros — nada é importado sem confirmação.',
  },
  {
    id: 'integracoes-privacidade',
    module: 'integracoes',
    kind: 'atencao',
    title: 'Integrações independentes da sua conta',
    body: 'Desconectar Calendar, Drive ou Gmail não afeta sua sincronização do Anotaí. Itens sensíveis nunca vão ao Calendar.',
  },

  // Radar
  {
    id: 'radar-curadoria',
    module: 'radar',
    kind: 'dica',
    title: 'Decisões sempre sob seu controle',
    body: 'O Radar destaca projetos parados e conexões úteis. Você escolhe aceitar, converter em ação ou descartar.',
  },
  {
    id: 'radar-privacidade',
    module: 'radar',
    kind: 'atencao',
    title: 'Privacidade automática na IA',
    body: 'Registros marcados como Sensível são bloqueados automaticamente antes de qualquer análise assistida por IA.',
  },

  // Revisões
  {
    id: 'revisoes-ritmo',
    module: 'revisoes',
    kind: 'dica',
    title: 'Revisão semanal em 5 minutos',
    body: 'Esvazie a Entrada, revise o que avançou e escolha até 3 prioridades realistas para a próxima semana.',
  },
  {
    id: 'revisoes-financas',
    module: 'revisoes',
    kind: 'atencao',
    title: 'Resumo financeiro protegido',
    body: 'As revisões mostram apenas o panorama macro do mês. Valores em reais ficam ocultos por padrão ao exportar.',
  },

  // Financeiro (Painel Financeiro)
  {
    id: 'financeiro-escopo',
    module: 'financeiro',
    kind: 'dica',
    subroutes: ['/financeiro', '/financeiro/lancamentos', '/financeiro/metas'],
    title: 'Compartilhamento 50/50 em tempo real',
    body: 'Ao ativar o compartilhamento (individual ou em lote), o app sugere 50/50 e deixa ajustar o percentual antes de confirmar.',
  },
  {
    id: 'financeiro-lancamento-contas',
    module: 'financeiro',
    kind: 'dica',
    subroutes: ['/financeiro', '/financeiro/lancamentos'],
    title: 'Registre ou importe em segundos',
    body: 'Toque em Novo lançamento para anotar manualmente, importar CSV/OFX/Excel ou lançar por texto com IA.',
  },
  {
    id: 'financeiro-compras-listas',
    module: 'financeiro',
    kind: 'dica',
    subroutes: ['/financeiro/compras'],
    title: 'Listas do casal e individuais',
    body: 'Separe itens compartilhados de compras pessoais. Tudo funciona como checklist rápido, sem afetar o saldo.',
  },
  {
    id: 'financeiro-regras-tags',
    module: 'financeiro',
    kind: 'dica',
    subroutes: ['/financeiro/lancamentos', '/financeiro/configuracoes', '/financeiro/insights'],
    title: 'Automatize com regras por palavra-chave',
    body: 'Em Ajustes do Financeiro, crie regras para categorizar extratos e aplicar divisão 50/50 automaticamente.',
  },
  {
    id: 'financeiro-ia-extrato',
    module: 'financeiro',
    kind: 'dica',
    subroutes: ['/financeiro/ia'],
    title: 'Pergunte sobre seus gastos com IA',
    body: 'Analise tendências, parcelas e categorias do período selecionado usando sua chave Gemini configurada.',
  },
  {
    id: 'financeiro-fechamento-revisoes',
    module: 'financeiro',
    kind: 'dica',
    roleScope: 'admin',
    subroutes: ['/financeiro', '/financeiro/comparativo'],
    title: 'Contas sincronizadas com o Início',
    body: 'Contas a vencer em até 3 dias e o fechamento do mês aparecem automaticamente na tela Início e nas Revisões.',
  },
  {
    id: 'financeiro-alimentacao-cardapio',
    module: 'financeiro',
    kind: 'dica',
    subroutes: ['/financeiro/alimentacao'],
    title: 'Planeje só os dias que precisar',
    body: 'Combine receitas salvas e notas rápidas (ex.: marmita ou sobra) sem alertas em dias em branco.',
  },
  {
    id: 'financeiro-alimentacao-compras',
    module: 'financeiro',
    kind: 'dica',
    subroutes: ['/financeiro/alimentacao'],
    title: 'Envie ingredientes direto para Compras',
    body: 'Desmarque o que já tem em casa e mande o restante direto para a categoria desejada da Lista de Compras.',
  },

  // Lista de Compras (Anotaí)
  {
    id: 'compras-listas-escopo',
    module: 'compras',
    kind: 'dica',
    title: 'Sincronização em tempo real com o casal',
    body: 'Categorias compartilhadas (Mercado, Casa, Feira) atualizam na hora para ambos; listas pessoais ficam só com você.',
  },
  {
    id: 'compras-integracao-cardapio',
    module: 'compras',
    kind: 'dica',
    title: 'Abasteça direto da Entrada ou Receitas',
    body: 'Mande itens direto da Entrada ou de qualquer receita em Alimentação sem digitar tudo de novo.',
    actionLabel: 'Abrir Alimentação',
    targetModule: 'alimentacao',
  },

  // Alimentação Planejada (Anotaí)
  {
    id: 'alimentacao-cardapio-flexivel',
    module: 'alimentacao',
    kind: 'dica',
    title: 'Copie a semana anterior em 1 toque',
    body: 'Preencha só as refeições desejadas, mova entre dias e repita o cardápio da semana passada quando facilitar.',
  },
  {
    id: 'alimentacao-modo-cozinha',
    module: 'alimentacao',
    kind: 'dica',
    title: 'Cozinhe sem distrações no celular',
    body: 'Abra uma receita e ative o Modo Cozinha para riscar ingredientes e ler os passos em texto ampliado.',
  },
  {
    id: 'alimentacao-ia-lista-compras',
    module: 'alimentacao',
    kind: 'dica',
    title: 'Estruture receitas coladas com IA',
    body: 'Use "Colar receita/texto" com sua chave Gemini para separar ingredientes e preparo e enviar direto às compras.',
    actionLabel: 'Abrir Compras',
    targetModule: 'compras',
  },

  // Configurações
  {
    id: 'config-cofre',
    module: 'configuracoes',
    kind: 'atencao',
    title: 'Salve sua chave de recuperação',
    body: 'Ao ativar o cofre criptográfico (AES-256-GCM), guarde a chave de recuperação em local seguro fora do aparelho.',
  },
  {
    id: 'config-nuvem',
    module: 'configuracoes',
    kind: 'dica',
    title: 'Exporte backups quando quiser',
    body: 'Mesmo com nuvem ativa, você pode baixar sua base em JSON, CSV ou Markdown direto em Configurações.',
  },
];

function isTipAllowedForRole(tip: ContextualTip, role: UserRole): boolean {
  if (tip.roleScope === 'admin' && role !== 'admin') return false;
  return true;
}

function matchesModuleTip(tipModule: ModuleId, targetModule: ModuleId): boolean {
  if (targetModule === 'acervo') {
    return tipModule === 'acervo' || tipModule === 'biblioteca' || tipModule === 'areas';
  }
  if (targetModule === 'revisoes_radar') {
    return tipModule === 'revisoes_radar' || tipModule === 'revisoes' || tipModule === 'radar';
  }
  return tipModule === targetModule;
}

/** Returns the tips for a module that have not been dismissed by the user. */
export function getVisibleTipsForModule(
  module: ModuleId,
  dismissedIds: ReadonlySet<string> | string[],
  role: UserRole = 'admin'
): ContextualTip[] {
  const dismissed = dismissedIds instanceof Set ? dismissedIds : new Set(dismissedIds);
  return CONTEXTUAL_TIPS.filter(
    (tip) => matchesModuleTip(tip.module, module) && isTipAllowedForRole(tip, role) && !dismissed.has(tip.id)
  );
}

/** Returns all tips authored for a given module regardless of dismissal. */
export function getAllTipsForModule(module: ModuleId, role: UserRole = 'admin'): ContextualTip[] {
  return CONTEXTUAL_TIPS.filter(
    (tip) => matchesModuleTip(tip.module, module) && isTipAllowedForRole(tip, role)
  );
}

function matchesFinanceSubroute(tip: ContextualTip, normalizedSubroute: string): boolean {
  if (!tip.subroutes || tip.subroutes.length === 0) return true;
  return tip.subroutes.includes(normalizedSubroute);
}

/** Returns Painel Financeiro tips scoped to a subroute and role (un-dismissed). */
export function getFinanceTipsForSubroute(
  subroute: string,
  dismissedIds: ReadonlySet<string> | string[],
  role: UserRole = 'admin'
): ContextualTip[] {
  const normalized = subroute.replace(/\/+$/, '') || '/financeiro';
  const dismissed = dismissedIds instanceof Set ? dismissedIds : new Set(dismissedIds);
  return CONTEXTUAL_TIPS.filter(
    (tip) =>
      tip.module === 'financeiro' &&
      isTipAllowedForRole(tip, role) &&
      matchesFinanceSubroute(tip, normalized) &&
      !dismissed.has(tip.id)
  );
}

/** Returns all Painel Financeiro tips scoped to a subroute and role. */
export function getAllFinanceTipsForSubroute(
  subroute: string,
  role: UserRole = 'admin'
): ContextualTip[] {
  const normalized = subroute.replace(/\/+$/, '') || '/financeiro';
  return CONTEXTUAL_TIPS.filter(
    (tip) =>
      tip.module === 'financeiro' &&
      isTipAllowedForRole(tip, role) &&
      matchesFinanceSubroute(tip, normalized)
  );
}

/** Steps safely forward/backward through a list of tips without out-of-range indexes. */
export function stepTipIndex(currentIndex: number, length: number, delta: -1 | 1): number {
  if (length <= 0) return 0;
  const clamped = Math.max(0, Math.min(currentIndex, length - 1));
  return (clamped + delta + length) % length;
}

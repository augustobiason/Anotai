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
    title: 'Comece sempre pela captura rápida',
    body: 'Não precisa decidir área, projeto ou tipo na hora. Solte ideias, links, imagens ou áudios aqui — tudo cai com segurança na Entrada para triagem depois.',
  },
  {
    id: 'inicio-personalizar',
    module: 'inicio',
    kind: 'dica',
    title: 'Simplifique sua tela inicial',
    body: 'Use o botão discreto Personalizar no topo para ocultar blocos que você não consulta todo dia ou reordenar o que prefere ver primeiro.',
  },
  {
    id: 'inicio-destaque',
    module: 'inicio',
    kind: 'dica',
    title: 'Marque favoritos com a estrela',
    body: 'Qualquer projeto, área, hábito ou registro marcado com estrela fica fixado no topo e aparece automaticamente na seção Em destaque do menu e da tela Início.',
  },

  // Entrada
  {
    id: 'entrada-triagem',
    module: 'entrada',
    kind: 'dica',
    title: 'Entrada é passagem, não arquivo',
    body: 'Passe por aqui em poucos minutos por dia para transformar cada item em Tarefa, Nota ou Referência e vinculá-lo a uma área ou projeto.',
  },
  {
    id: 'entrada-sensivel',
    module: 'entrada',
    kind: 'atencao',
    title: 'Cuidado com informações sensíveis',
    body: 'Se uma captura tiver dados confidenciais, marque a privacidade como Sensível. Itens sensíveis nunca são enviados ao Assistente IA e só sobem para a nuvem criptografados pelo cofre.',
    actionLabel: 'Ver cofre em Configurações',
    targetModule: 'configuracoes',
  },

  // Áreas da vida
  {
    id: 'areas-papel',
    module: 'areas',
    kind: 'dica',
    title: 'Áreas não têm data de término',
    body: 'Use Áreas da vida para grandes esferas contínuas (ex.: Saúde, Trabalho, Finanças, Política). Coisas com início, meio e fim funcionam melhor dentro de Projetos.',
    actionLabel: 'Ir para Projetos',
    targetModule: 'projetos',
  },
  {
    id: 'areas-icones',
    module: 'areas',
    kind: 'dica',
    title: 'Personalize com 42 ícones',
    body: 'Ao criar ou editar uma área, use a busca ou as categorias do seletor de ícones para identificá-la rapidamente no painel e na lista de destaques.',
  },

  // Projetos (unificados com Horizontes e Oportunidades)
  {
    id: 'projetos-horizontes',
    module: 'projetos',
    kind: 'dica',
    title: 'Organize projetos por horizonte de prazo',
    body: 'Use as abas Curto, Médio, Longo prazo e Contínuo para equilibrar entregas imediatas e frentes duradouras. Tarefas sem data ficam no projeto; tarefas com data vão para o dia e o calendário.',
  },
  {
    id: 'projetos-proxima-acao',
    module: 'projetos',
    kind: 'dica',
    title: 'Defina sempre uma próxima ação concreta',
    body: 'Mesmo em projetos complexos com várias frentes, manter uma próxima ação clara evita a sensação de travamento quando você volta ao projeto dias depois.',
  },
  {
    id: 'projetos-oportunidades',
    module: 'projetos',
    kind: 'atencao',
    title: 'Separe oportunidades de compromissos',
    body: 'Convites, propostas e editais podem ficar na aba Oportunidades com benefícios, riscos e prazo, antes de virarem projetos que consomem sua rotina.',
  },

  // Tarefas e hábitos
  {
    id: 'rotina-sem-culpa',
    module: 'rotina',
    kind: 'dica',
    title: 'Tarefas flexíveis nunca viram "atrasadas"',
    body: 'Marque Horário fixo apenas para compromissos com hora definida. O restante fica em Tarefas de hoje como tarefa flexível — incluindo tarefas que duram vários dias.',
  },
  {
    id: 'rotina-calendario',
    module: 'rotina',
    kind: 'dica',
    title: 'Explore o calendário em 4 escalas',
    body: 'Na aba Calendário de Tarefas e hábitos, alterne entre Semana, 2 semanas, Mês e Ano. Clique em qualquer dia para marcar hábitos ou incluir uma tarefa nessa data.',
  },
  {
    id: 'rotina-habitos-pausa',
    module: 'rotina',
    kind: 'atencao',
    title: 'Pause hábitos sem penalidade',
    body: 'Em semanas atípicas ou viagens, use o botão Pausar em Hábitos e rotina. A contagem foca em frequência real (7 e 30 dias), sem zerar sua evolução por um dia fora.',
  },

  // Biblioteca
  {
    id: 'biblioteca-busca',
    module: 'biblioteca',
    kind: 'dica',
    title: 'Use Ctrl K para achar qualquer coisa',
    body: 'A busca global funciona em qualquer página e ignora acentos. Na Biblioteca, combine filtros de área, projeto, tipo e camada epistêmica para montar recortes precisos.',
  },
  {
    id: 'biblioteca-versoes',
    module: 'biblioteca',
    kind: 'dica',
    title: 'Histórico automático de versões',
    body: 'Ao abrir um registro, você pode consultar e restaurar versões anteriores na aba de histórico — nada se perde ao reescrever uma nota importante.',
  },

  // Integrações
  {
    id: 'integracoes-seletivo',
    module: 'integracoes',
    kind: 'dica',
    title: 'Importação sempre seletiva e sob demanda',
    body: 'O Anotaí não suga sua caixa de entrada inteira nem altera seus arquivos do Drive. Você escolhe exatamente quais eventos, documentos ou e-mails viram referência.',
  },
  {
    id: 'integracoes-privacidade',
    module: 'integracoes',
    kind: 'atencao',
    title: 'Conexão independente do login',
    body: 'Conectar ou desconectar Calendar, Drive e Gmail não encerra sua conta individual de sincronização do Anotaí. Registros sensíveis nunca são enviados ao Google Calendar.',
  },

  // Radar
  {
    id: 'radar-curadoria',
    module: 'radar',
    kind: 'dica',
    title: 'Sugestões para você decidir',
    body: 'O Radar aponta conexões entre notas, projetos sem atualização e possíveis pautas. Nada é criado sozinho: você aceita, converte em registro ou descarta com um clique.',
  },
  {
    id: 'radar-privacidade',
    module: 'radar',
    kind: 'atencao',
    title: 'O que a IA analisa (e o que não vê)',
    body: 'Análises assistidas por IA usam apenas registros Pessoais e Restritos. Qualquer item marcado como Sensível é bloqueado automaticamente.',
  },

  // Revisões
  {
    id: 'revisoes-ritmo',
    module: 'revisoes',
    kind: 'dica',
    title: 'Fechamento rápido toda semana',
    body: 'Use a revisão semanal para conferir marcos concluídos, esvaziar a Entrada e escolher até 3 prioridades leves para a semana seguinte.',
  },
  {
    id: 'revisoes-financas',
    module: 'revisoes',
    kind: 'atencao',
    title: 'Finanças apenas como visão macro',
    body: 'Registre somente indicadores resumidos do mês (status, taxa de poupança ou reserva). Valores monetários ficam ocultos por padrão nas exportações em Markdown.',
  },

  // Financeiro (Painel Financeiro)
  {
    id: 'financeiro-escopo',
    module: 'financeiro',
    kind: 'dica',
    subroutes: ['/financeiro', '/financeiro/lancamentos', '/financeiro/metas'],
    title: 'Escopo: Individual vs. Compartilhado',
    body: 'Lançamentos marcados como Compartilhado (ex.: cartão dividido ou contas da casa) ficam visíveis para ambos os membros vinculados; lançamentos Individuais permanecem restritos exclusivamente à sua conta.',
  },
  {
    id: 'financeiro-lancamento-contas',
    module: 'financeiro',
    kind: 'dica',
    subroutes: ['/financeiro', '/financeiro/lancamentos'],
    title: 'Lançamento rápido e contas',
    body: 'Registre entradas, saídas ou investimentos em Novo lançamento e selecione a conta ou cartão correto (ex.: BB, Santander, Nubank Compartilhado ou VR/VA) para manter o saldo real atualizado.',
  },
  {
    id: 'financeiro-compras-listas',
    module: 'financeiro',
    kind: 'dica',
    subroutes: ['/financeiro/compras'],
    title: 'Listas compartilhadas e privadas',
    body: 'Alterne entre múltiplas listas para o casal ou só suas. Os itens funcionam apenas como checklist de previsão, sem valores monetários nem impacto no saldo financeiro.',
  },
  {
    id: 'financeiro-regras-tags',
    module: 'financeiro',
    kind: 'dica',
    subroutes: ['/financeiro/lancamentos', '/financeiro/configuracoes', '/financeiro/insights'],
    title: 'Regras automáticas e tags',
    body: 'Configure regras por palavra-chave para categorizar ou adicionar #tags automaticamente a lançamentos recorrentes e reaplicar em todo o extrato quando precisar.',
  },
  {
    id: 'financeiro-ia-extrato',
    module: 'financeiro',
    kind: 'dica',
    subroutes: ['/financeiro/ia', '/financeiro/configuracoes'],
    title: 'Consultas inteligentes sob demanda',
    body: 'No Assistente de IA, analise gastos por categoria, parcelamentos e tendências do período selecionado. Sua chave Gemini pode sincronizar criptografada com o cofre.',
  },
  {
    id: 'financeiro-fechamento-revisoes',
    module: 'financeiro',
    kind: 'dica',
    roleScope: 'admin',
    subroutes: ['/financeiro', '/financeiro/comparativo'],
    title: 'Fechamento e Revisões do Anotaí',
    body: 'Os dados consolidados neste painel alimentam automaticamente o resumo financeiro nas Revisões semanais e mensais do Anotaí, mantendo seus fechamentos sincronizados.',
  },
  {
    id: 'financeiro-alimentacao-cardapio',
    module: 'financeiro',
    kind: 'dica',
    subroutes: ['/financeiro/alimentacao'],
    title: 'Cardápio semanal sem rigidez',
    body: 'Ative café, almoço, lanche ou jantar apenas nos dias em que quiser planejar, alternando entre receitas salvas e anotações livres como marmita ou sobra.',
  },
  {
    id: 'financeiro-alimentacao-compras',
    module: 'financeiro',
    kind: 'dica',
    subroutes: ['/financeiro/alimentacao'],
    title: 'Envie direto para a Lista de Compras',
    body: 'Use o botão de envio no cardápio da semana ou dentro de uma receita, desmarque o que já tem em casa e escolha a categoria destino sem envolver valores financeiros.',
  },

  // Lista de Compras (Anotaí)
  {
    id: 'compras-listas-escopo',
    module: 'compras',
    kind: 'dica',
    title: 'Listas compartilhadas e privadas por categoria',
    body: 'Alterne entre categorias sincronizadas com o casal (Mercado, Casa, Feira) e listas individuais (Pessoal, Farmácia). Os itens são apenas checklist, sem valores ou impacto no saldo financeiro.',
  },
  {
    id: 'compras-integracao-cardapio',
    module: 'compras',
    kind: 'dica',
    title: 'Receba ingredientes do Cardápio e Receitas',
    body: 'Ao planejar sua semana em Alimentação, envie os ingredientes faltantes direto para a categoria desejada aqui na Lista de Compras com apenas um toque.',
    actionLabel: 'Abrir Alimentação',
    targetModule: 'alimentacao',
  },

  // Alimentação Planejada (Anotaí)
  {
    id: 'alimentacao-cardapio-flexivel',
    module: 'alimentacao',
    kind: 'dica',
    title: 'Planeje apenas os dias desejados',
    body: 'O cardápio de domingo a sábado não gera alertas em dias vazios. Você pode duplicar ou mover refeições entre dias e copiar a semana anterior em um toque.',
  },
  {
    id: 'alimentacao-modo-cozinha',
    module: 'alimentacao',
    kind: 'dica',
    title: 'Modo Cozinha e filtro pelo que há em casa',
    body: 'No caderno de receitas, filtre pelos ingredientes disponíveis na despensa e ative o Modo Cozinha para marcar ingredientes e ler os passos em fonte maior no celular.',
  },
  {
    id: 'alimentacao-ia-lista-compras',
    module: 'alimentacao',
    kind: 'dica',
    title: 'Cole receitas com IA e abasteça as compras',
    body: 'Use "Colar receita/texto" para estruturar receitas com sua chave Gemini antes de salvar e envie os ingredientes faltantes direto para qualquer categoria da Lista de Compras.',
    actionLabel: 'Abrir Lista de Compras',
    targetModule: 'compras',
  },

  // Configurações
  {
    id: 'config-cofre',
    module: 'configuracoes',
    kind: 'atencao',
    title: 'Guarde sua chave de recuperação do cofre',
    body: 'Se ativar a criptografia local (AES-256-GCM) para registros sensíveis, anote a chave de recuperação em local seguro. Sem a senha ou a chave, não é possível recuperar os dados.',
  },
  {
    id: 'config-nuvem',
    module: 'configuracoes',
    kind: 'dica',
    title: 'Nuvem + backups manuais juntos',
    body: 'Mesmo com a sincronização em nuvem ativa, você pode exportar sua base completa em JSON, CSV ou Markdown a qualquer momento. Conflitos entre dispositivos abrem comparação lado a lado.',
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

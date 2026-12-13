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
}

export const ALL_MODULE_IDS: ModuleId[] = [
  'inicio',
  'entrada',
  'areas',
  'objetivos',
  'projetos',
  'rotina',
  'biblioteca',
  'integracoes',
  'radar',
  'revisoes',
  'financeiro',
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
    title: 'Fixe seus atalhos em "Em destaque"',
    body: 'No menu lateral, clique no ícone de lápis ao lado de "Em destaque" para adicionar, remover ou reordenar os projetos e áreas que você mais acessa.',
  },

  // Entrada
  {
    id: 'entrada-triagem',
    module: 'entrada',
    kind: 'dica',
    title: 'Entrada é passagem, não arquivo',
    body: 'Passe por aqui em poucos minutos por dia para transformar cada item em Nota, Ação, Ideia, Decisão ou Oportunidade e vinculá-lo a uma área ou projeto.',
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

  // Objetivos
  {
    id: 'objetivos-progresso',
    module: 'objetivos',
    kind: 'dica',
    title: 'Conecte projetos a um objetivo',
    body: 'No modo automático, o progresso do objetivo acompanha os marcos concluídos dos projetos vinculados. Se preferir, alterne para progresso manual.',
  },
  {
    id: 'objetivos-oportunidades',
    module: 'objetivos',
    kind: 'atencao',
    title: 'Separe oportunidades de compromissos',
    body: 'Convites, propostas e editais podem ficar na aba Oportunidades com benefícios, riscos e prazo, antes de virarem projetos que consomem sua rotina.',
  },

  // Projetos
  {
    id: 'projetos-proxima-acao',
    module: 'projetos',
    kind: 'dica',
    title: 'Defina sempre uma próxima ação concreta',
    body: 'Mesmo em projetos complexos com várias frentes, manter uma próxima ação clara evita a sensação de travamento quando você volta ao projeto dias depois.',
  },
  {
    id: 'projetos-epistemico',
    module: 'projetos',
    kind: 'atencao',
    title: 'Separe fato, opinião e hipótese',
    body: 'Em projetos editoriais ou de pesquisa, classifique o registro como Fato comprovado, Interpretação, Hipótese ou Proposta para não misturar apuração com suposição.',
  },

  // Rotina e hábitos
  {
    id: 'rotina-sem-culpa',
    module: 'rotina',
    kind: 'dica',
    title: 'Atividades flexíveis nunca viram "atrasadas"',
    body: 'Use Compromisso fixo apenas para o que tem hora marcada. O restante pode ser Atividade flexível: se o dia apertar, você decide com calma o que trazer para hoje.',
  },
  {
    id: 'rotina-calendario',
    module: 'rotina',
    kind: 'dica',
    title: 'Explore o calendário em 4 escalas',
    body: 'Na aba Calendário, alterne entre Semana, 2 semanas, Mês e Ano. Clique em qualquer dia para marcar hábitos ou incluir uma atividade diretamente naquela data.',
  },
  {
    id: 'rotina-habitos-pausa',
    module: 'rotina',
    kind: 'atencao',
    title: 'Pause hábitos sem penalidade',
    body: 'Em semanas atípicas ou viagens, use o botão Pausar no hábito. A contagem foca em frequência real (7 e 30 dias), sem zerar sua evolução por um dia fora.',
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

  // Financeiro
  {
    id: 'financeiro-escopo',
    module: 'financeiro',
    kind: 'dica',
    title: 'Escopo: Individual vs. Compartilhado',
    body: 'Lançamentos marcados como Compartilhado (ex.: cartão dividido ou contas da casa) ficam visíveis para ambos os membros vinculados; lançamentos Individuais permanecem restritos exclusivamente à sua conta.',
  },
  {
    id: 'financeiro-lancamento-contas',
    module: 'financeiro',
    kind: 'dica',
    title: 'Lançamento rápido e contas',
    body: 'Registre entradas, saídas ou investimentos em Novo lançamento e selecione a conta ou cartão correto (ex.: BB, Santander, Nubank Compartilhado ou VR/VA) para manter o saldo real atualizado.',
  },
  {
    id: 'financeiro-regras-tags',
    module: 'financeiro',
    kind: 'dica',
    title: 'Regras automáticas e tags',
    body: 'Configure regras por palavra-chave para categorizar ou adicionar #tags automaticamente a lançamentos recorrentes e reaplicar em todo o extrato quando precisar.',
  },
  {
    id: 'financeiro-fechamento-revisoes',
    module: 'financeiro',
    kind: 'dica',
    roleScope: 'admin',
    title: 'Fechamento e Revisões do Anotaí',
    body: 'Os dados consolidados neste painel alimentam automaticamente o resumo financeiro nas Revisões semanais e mensais do Anotaí, mantendo seus fechamentos sincronizados.',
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

/** Returns the tips for a module that have not been dismissed by the user. */
export function getVisibleTipsForModule(
  module: ModuleId,
  dismissedIds: ReadonlySet<string> | string[],
  role: UserRole = 'admin'
): ContextualTip[] {
  const dismissed = dismissedIds instanceof Set ? dismissedIds : new Set(dismissedIds);
  return CONTEXTUAL_TIPS.filter(
    (tip) => tip.module === module && isTipAllowedForRole(tip, role) && !dismissed.has(tip.id)
  );
}

/** Returns all tips authored for a given module regardless of dismissal. */
export function getAllTipsForModule(module: ModuleId, role: UserRole = 'admin'): ContextualTip[] {
  return CONTEXTUAL_TIPS.filter((tip) => tip.module === module && isTipAllowedForRole(tip, role));
}

/** Steps safely forward/backward through a list of tips without out-of-range indexes. */
export function stepTipIndex(currentIndex: number, length: number, delta: -1 | 1): number {
  if (length <= 0) return 0;
  const clamped = Math.max(0, Math.min(currentIndex, length - 1));
  return (clamped + delta + length) % length;
}

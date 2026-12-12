import type {
  KnowledgeRecord,
  LifeArea,
  Objective,
  Project,
  RadarItem,
} from '../types/anotai';
import { EPISTEMIC_LABELS, RECORD_TYPE_LABELS } from '../types/anotai';
import { createId, parseFlexibleDate } from './format';

export interface SanitizedAiRecord {
  id: string;
  title: string;
  content: string;
  recordType: KnowledgeRecord['recordType'];
  recordTypeLabel: string;
  status: KnowledgeRecord['status'];
  epistemicType: KnowledgeRecord['epistemicType'];
  epistemicLabel: string;
  privacyLevel: 'pessoal' | 'restrito';
  areaIds: string[];
  projectId: string | null;
  frontName: string | null;
  tags: string[];
  sourceLabel: string;
  sourceUrl: string;
  scheduledDate: string | null;
  updatedAt: string;
}

export interface AiPartitionResult {
  eligible: KnowledgeRecord[];
  blockedSensitiveCount: number;
  pendingRestricted: KnowledgeRecord[];
}

/**
 * Hard privacy boundary: records marked as Sensível or currently locked in the vault
 * MUST NEVER leave the device or be sent to any AI endpoint.
 */
export function isAiBlockedRecord(record: Pick<KnowledgeRecord, 'privacyLevel' | 'isLocked'>): boolean {
  return record.privacyLevel === 'sensivel' || Boolean(record.isLocked);
}

/**
 * Records marked as Restrito are excluded by default and require explicit user confirmation
 * before being included in an AI request.
 */
export function isAiRestrictedRecord(
  record: Pick<KnowledgeRecord, 'privacyLevel' | 'isLocked'>
): boolean {
  return !isAiBlockedRecord(record) && record.privacyLevel === 'restrito';
}

export function partitionRecordsForAi(
  records: KnowledgeRecord[],
  allowedRestrictedIds: ReadonlySet<string> = new Set()
): AiPartitionResult {
  const eligible: KnowledgeRecord[] = [];
  const pendingRestricted: KnowledgeRecord[] = [];
  let blockedSensitiveCount = 0;

  for (const rec of records) {
    if (isAiBlockedRecord(rec)) {
      blockedSensitiveCount += 1;
      continue;
    }
    if (rec.privacyLevel === 'restrito' && !allowedRestrictedIds.has(rec.id)) {
      pendingRestricted.push(rec);
      continue;
    }
    eligible.push(rec);
  }

  return { eligible, blockedSensitiveCount, pendingRestricted };
}

export interface AiScopeEntry {
  token: string;
  kind: 'project' | 'area';
  id: string;
  label: string;
}

export function toggleAiScope(current: string[], token: string): string[] {
  const clean = token.trim();
  if (!clean || clean === 'all') return [];
  const unique = Array.from(new Set(current));
  if (unique.includes(clean)) {
    return unique.filter((item) => item !== clean);
  }
  return [...unique, clean];
}

export function filterRecordsByAiScopes(
  records: KnowledgeRecord[],
  scopes: string[]
): KnowledgeRecord[] {
  const active = records.filter((r) => r.status !== 'arquivado' && r.archivedAt === null);
  if (scopes.length === 0) return active;

  const projectIds = new Set<string>();
  const areaIds = new Set<string>();
  for (const scope of scopes) {
    if (scope.startsWith('project:')) {
      const id = scope.slice(8).trim();
      if (id) projectIds.add(id);
    } else if (scope.startsWith('area:')) {
      const id = scope.slice(5).trim();
      if (id) areaIds.add(id);
    }
  }

  return active.filter(
    (r) =>
      (r.projectId !== null && projectIds.has(r.projectId)) ||
      r.areaIds.some((id) => areaIds.has(id))
  );
}

export function resolveAiScopeEntries(
  scopes: string[],
  areas: LifeArea[],
  projects: Project[]
): AiScopeEntry[] {
  const areaMap = new Map(areas.map((a) => [a.id, a]));
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const seen = new Set<string>();
  const entries: AiScopeEntry[] = [];

  for (const scope of scopes) {
    if (seen.has(scope)) continue;
    seen.add(scope);
    if (scope.startsWith('project:')) {
      const id = scope.slice(8).trim();
      const proj = projectMap.get(id);
      if (proj) {
        entries.push({ token: scope, kind: 'project', id, label: proj.name });
      }
    } else if (scope.startsWith('area:')) {
      const id = scope.slice(5).trim();
      const area = areaMap.get(id);
      if (area) {
        entries.push({ token: scope, kind: 'area', id, label: area.name });
      }
    }
  }

  return entries;
}

export function formatAiScopeLabel(
  scopes: string[],
  areas: LifeArea[],
  projects: Project[]
): string {
  const entries = resolveAiScopeEntries(scopes, areas, projects);
  if (entries.length === 0) return 'Toda a base permitida';
  if (entries.length === 1) {
    const only = entries[0];
    return only.kind === 'project' ? `Projeto: ${only.label}` : `Área: ${only.label}`;
  }

  const parts = entries.map((e) =>
    e.kind === 'project' ? `Projeto: ${e.label}` : `Área: ${e.label}`
  );
  const full = parts.join(' + ');
  if (full.length <= 120) return full;

  let acc = '';
  let included = 0;
  for (let i = 0; i < parts.length; i += 1) {
    const remainingAfter = parts.length - (i + 1);
    const suffix = remainingAfter > 0 ? ` (+${remainingAfter})` : '';
    const next = acc ? `${acc} + ${parts[i]}` : parts[i];
    if (next.length + suffix.length <= 120) {
      acc = next;
      included = i + 1;
    } else {
      break;
    }
  }

  if (included === 0) {
    return `${parts[0].slice(0, 112).trim()}... (+${parts.length - 1})`;
  }
  const leftover = parts.length - included;
  return leftover > 0 ? `${acc} (+${leftover})` : acc;
}

function truncateSafe(value: string, maxChars: number): string {
  const clean = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(0, maxChars - 3)).trim()}...`;
}

/**
 * Strips inline attachment payloads and encrypted envelopes before sending a record
 * to the server-side Gemini proxy. Throws immediately if a Sensível or locked record slips in.
 */
export function sanitizeRecordForAiPayload(
  record: KnowledgeRecord,
  maxContentChars = 900
): SanitizedAiRecord {
  if (isAiBlockedRecord(record)) {
    throw new Error(
      'Bloqueio de privacidade: registros marcados como Sensível ou trancados nunca podem ser enviados à IA.'
    );
  }

  return {
    id: record.id,
    title: truncateSafe(record.title, 160),
    content: truncateSafe(record.content, maxContentChars),
    recordType: record.recordType,
    recordTypeLabel: RECORD_TYPE_LABELS[record.recordType],
    status: record.status,
    epistemicType: record.epistemicType,
    epistemicLabel: EPISTEMIC_LABELS[record.epistemicType],
    privacyLevel: record.privacyLevel === 'restrito' ? 'restrito' : 'pessoal',
    areaIds: record.areaIds.slice(0, 6),
    projectId: record.projectId,
    frontName: record.frontName ? truncateSafe(record.frontName, 80) : null,
    tags: record.tags.slice(0, 10).map((t) => truncateSafe(t.label, 40)),
    sourceLabel: truncateSafe(record.sourceLabel, 100),
    sourceUrl: /^https?:\/\//i.test(record.sourceUrl.trim())
      ? truncateSafe(record.sourceUrl.trim(), 240)
      : '',
    scheduledDate: record.scheduledDate,
    updatedAt: record.updatedAt,
  };
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  if (!denom || !Number.isFinite(denom)) return 0;
  return dot / denom;
}

export function scoreToMatchTier(score: number): 'Alta' | 'Média' | 'Relacionada' {
  if (score >= 0.72) return 'Alta';
  if (score >= 0.56) return 'Média';
  return 'Relacionada';
}

/**
 * Pure deterministic offline Radar checks (works 100% without internet or Gemini key).
 * Never inspects contents of Sensível/locked records.
 */
export function generateLocalRadarSignals(params: {
  records: KnowledgeRecord[];
  projects: Project[];
  objectives: Objective[];
  areas: LifeArea[];
  existingRadarItems: RadarItem[];
  now?: Date;
}): RadarItem[] {
  const { records, projects, existingRadarItems } = params;
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();

  const existingTitles = new Set(
    existingRadarItems
      .filter((item) => item.status !== 'ignorada')
      .map((item) => item.title.trim().toLowerCase())
  );

  const visibleActive = records.filter(
    (r) => r.status !== 'arquivado' && r.archivedAt === null && !isAiBlockedRecord(r)
  );

  const generated: RadarItem[] = [];
  const pushIfNew = (item: Omit<RadarItem, 'id' | 'createdAt' | 'updatedAt'>) => {
    const key = item.title.trim().toLowerCase();
    if (existingTitles.has(key)) return;
    existingTitles.add(key);
    generated.push({
      ...item,
      id: createId('rad'),
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  };

  // 1. Editorial project requiring epistemic classification with unclassified items
  for (const proj of projects) {
    if (proj.status === 'arquivado' || !proj.requiresEpistemicTag) continue;
    const missing = visibleActive.filter(
      (r) =>
        r.projectId === proj.id &&
        r.recordType !== 'compromisso' &&
        r.epistemicType === 'nao_definido'
    );
    if (missing.length > 0) {
      pushIfNew({
        title: `Classificar natureza editorial em ${proj.name}`,
        summary: `${missing.length} ${
          missing.length === 1 ? 'registro ativo está' : 'registros ativos estão'
        } sem distinção entre fato, interpretação, opinião, hipótese ou proposta.`,
        justification:
          'Verificação local baseada na regra editorial do projeto (distinção obrigatória de natureza da informação).',
        category: 'manutencao',
        priority: 'alta',
        epistemicType: 'fato',
        status: 'pendente',
        origin: 'local',
        sourceRecordIds: missing.slice(0, 4).map((r) => r.id),
        areaIds: proj.areaIds.slice(0, 2),
        projectId: proj.id,
        suggestedRecordType: 'acao',
        convertedRecordId: null,
      });
    }
  }

  // 2. Pending hypotheses ready for documentary verification
  const hypotheses = visibleActive.filter((r) => r.epistemicType === 'hipotese');
  if (hypotheses.length > 0) {
    const first = hypotheses[0];
    pushIfNew({
      title: `Verificar hipótese aberta: ${first.title.slice(0, 56)}`,
      summary:
        hypotheses.length > 1
          ? `Você mantém ${hypotheses.length} hipóteses em aberto aguardando checagem documental.`
          : 'Há uma hipótese registrada que pode evoluir para fato comprovado ou ser descartada após apuração.',
      justification:
        'Sinal local: separar e checar hipóteses evita misturá-las a afirmações documentadas em futuras publicações.',
      category: 'pauta',
      priority: 'media',
      epistemicType: 'proposta',
      status: 'pendente',
      origin: 'local',
      sourceRecordIds: hypotheses.slice(0, 3).map((r) => r.id),
      areaIds: first.areaIds.slice(0, 2),
      projectId: first.projectId,
      suggestedRecordType: 'acao',
      convertedRecordId: null,
    });
  }

  // 3. Opportunities waiting > 10 days without update
  const tenDaysMs = 10 * 24 * 60 * 60 * 1000;
  const staleOpps = visibleActive.filter((r) => {
    if (r.recordType !== 'oportunidade' || r.status !== 'aguardando') return false;
    const ts = parseFlexibleDate(r.updatedAt)?.getTime() ?? now.getTime();
    return now.getTime() - ts >= tenDaysMs;
  });
  if (staleOpps.length > 0) {
    const opp = staleOpps[0];
    pushIfNew({
      title: `Reavaliar oportunidade aguardando resposta`,
      summary: `"${opp.title}" está em análise há mais de 10 dias. Vale registrar uma decisão ou definir o próximo passo.`,
      justification:
        'Verificação local pela data de última atualização da oportunidade na matriz de comparação.',
      category: 'oportunidade',
      priority: 'media',
      epistemicType: 'fato',
      status: 'pendente',
      origin: 'local',
      sourceRecordIds: staleOpps.slice(0, 3).map((r) => r.id),
      areaIds: opp.areaIds.slice(0, 2),
      projectId: opp.projectId,
      suggestedRecordType: 'decisao',
      convertedRecordId: null,
    });
  }

  // 4. Active projects missing a concrete nextAction
  for (const proj of projects) {
    if (proj.status !== 'em_desenvolvimento') continue;
    if (!proj.nextAction.trim()) {
      pushIfNew({
        title: `Definir próxima ação para ${proj.name}`,
        summary: 'Este projeto está em desenvolvimento, mas não tem um próximo passo explícito registrado.',
        justification: 'Sinal local: projetos ativos com próxima ação clara reduzem atrito ao retomar o trabalho.',
        category: 'lacuna',
        priority: 'baixa',
        epistemicType: 'proposta',
        status: 'pendente',
        origin: 'local',
        sourceRecordIds: [],
        areaIds: proj.areaIds.slice(0, 2),
        projectId: proj.id,
        suggestedRecordType: 'acao',
        convertedRecordId: null,
      });
    }
  }

  // 5. Inbox items ready for triage (>= 3 items)
  const pendingInbox = visibleActive.filter((r) => r.recordType === 'entrada');
  if (pendingInbox.length >= 3) {
    pushIfNew({
      title: `Sessão breve de triagem (${pendingInbox.length} itens na Entrada)`,
      summary:
        'Organizar capturas recentes em notas, ações ou referências facilita conexões com seus projetos ativos.',
      justification: `Sinal local: foram encontrados ${pendingInbox.length} registros não classificados na Entrada.`,
      category: 'manutencao',
      priority: pendingInbox.length >= 6 ? 'alta' : 'baixa',
      epistemicType: 'fato',
      status: 'pendente',
      origin: 'local',
      sourceRecordIds: pendingInbox.slice(0, 4).map((r) => r.id),
      areaIds: [],
      projectId: null,
      suggestedRecordType: 'acao',
      convertedRecordId: null,
    });
  }

  return generated;
}

import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  AiAssistStructuredResponse,
  AiAutonomyLevel,
  AiSearchMatch,
  AiTriageSuggestion,
  LifeArea,
  Objective,
  Project,
  RadarCategory,
  RadarPriority,
  RecordType,
} from '../types/anotai';
import { cosineSimilarity, scoreToMatchTier, type SanitizedAiRecord } from '../utils/aiPrivacy';
import { normalizeRecordType } from '../utils/domain';
import {
  getGeminiModelPriority,
  getResolvedGeminiApiKey,
  hasGeminiApiKey,
  InvalidGeminiKeyError,
  isGeminiKeyConfigError,
  isInvalidGeminiKeyError,
  isMissingGeminiKeyError,
  isServerAiConfigured,
  isStaticHostedApp,
  MissingGeminiKeyError,
  probeServerAiStatus,
} from './geminiKey';

export {
  hasGeminiApiKey,
  InvalidGeminiKeyError,
  isGeminiKeyConfigError,
  isInvalidGeminiKeyError,
  isMissingGeminiKeyError,
  MissingGeminiKeyError,
};

export const TEXT_MODEL = 'gemini-4-hydrogen';
export const EMBEDDING_MODEL = 'gemini-embedding-2';

const MAX_RECORDS_PER_REQUEST = 80;
const MAX_TEXT_CHARS = 1200;
const MAX_EMBED_CACHE = 400;

export interface AiServerStatus {
  configured: boolean;
  source: 'device' | 'env' | 'none';
  textModel: string;
  embeddingModel: string;
}

export interface AiRadarCandidate {
  title: string;
  summary: string;
  justification: string;
  category: RadarCategory;
  priority: RadarPriority;
  epistemicType: 'fato' | 'interpretacao' | 'hipotese' | 'proposta';
  sourceRecordIds: string[];
  areaIds: string[];
  projectId: string | null;
  suggestedRecordType: Exclude<RecordType, 'entrada' | 'compromisso'>;
}

export interface AiChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface AiReviewDraftResponse {
  highlights: string;
  blockers: string;
  learnings: string;
  decisions: string;
  nextPriorities: string[];
}

export interface FinanceQuickEntryItem {
  date: string;
  desc: string;
  cat: string;
  amount: number;
  val: number;
  tipo: 'out' | 'in' | 'neutral';
  bank: string;
  mod: string;
  splitAmbos: boolean;
}

interface NormalizedRecord {
  id: string;
  title: string;
  content: string;
  recordType: string;
  recordTypeLabel?: string;
  status?: string;
  epistemicType?: string;
  epistemicLabel?: string;
  privacyLevel?: string;
  areaIds?: string[];
  projectId?: string | null;
  frontName?: string | null;
  tags?: string[];
  sourceLabel?: string;
  sourceUrl?: string;
  scheduledDate?: string | null;
  updatedAt?: string;
}

const VALID_TRIAGE_TYPES = new Set<AiTriageSuggestion['recordType']>([
  'tarefa',
  'acao',
  'ideia',
  'nota',
  'referencia',
  'decisao',
  'compromisso',
]);
const VALID_EPISTEMIC = new Set([
  'nao_definido',
  'fato',
  'interpretacao',
  'opiniao',
  'hipotese',
  'proposta',
]);
const VALID_RADAR_CATEGORIES = new Set<RadarCategory>([
  'conexao',
  'lacuna',
  'pauta',
  'manutencao',
  'proximo_passo',
]);
const VALID_RADAR_PRIORITIES = new Set<RadarPriority>(['alta', 'media', 'baixa']);
const VALID_RADAR_EPISTEMIC = new Set<AiRadarCandidate['epistemicType']>([
  'fato',
  'interpretacao',
  'hipotese',
  'proposta',
]);
const VALID_DRAFT_KINDS = new Set(['nota', 'tarefa', 'referencia', 'acao', 'decisao', 'ideia']);
const VALID_CONVERT_TYPES = new Set<AiRadarCandidate['suggestedRecordType']>([
  'tarefa',
  'acao',
  'ideia',
  'nota',
  'referencia',
  'decisao',
]);

const embeddingCache = new Map<string, number[]>();

function cacheEmbedding(key: string, vector: number[]): void {
  if (embeddingCache.size >= MAX_EMBED_CACHE) {
    const firstKey = embeddingCache.keys().next().value;
    if (firstKey) embeddingCache.delete(firstKey);
  }
  embeddingCache.set(key, vector);
}

function cleanStr(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

/**
 * Hard client-side privacy boundary before sending directly to Google Gemini:
 * rejects any payload containing Sensível, locked, or encrypted records.
 */
export function containsBlockedRecord(records: unknown[]): boolean {
  for (const item of records) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { privacyLevel?: unknown; isLocked?: unknown; encryptedPayload?: unknown };
    if (
      rec.privacyLevel === 'sensivel' ||
      rec.isLocked === true ||
      Boolean(rec.encryptedPayload)
    ) {
      return true;
    }
  }
  return false;
}

function assertNoBlockedRecords(records: unknown[], contextMsg?: string): void {
  if (containsBlockedRecord(records)) {
    throw new Error(
      contextMsg ||
        'Bloqueio de privacidade: registros marcados como Sensível ou trancados nunca podem ser enviados à IA.'
    );
  }
}

function normalizeRecords(raw: unknown): NormalizedRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, MAX_RECORDS_PER_REQUEST)
    .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object')
    .map((r) => ({
      id: cleanStr(r.id, 80),
      title: cleanStr(r.title, 180),
      content: cleanStr(r.content, MAX_TEXT_CHARS),
      recordType: cleanStr(r.recordType, 32),
      recordTypeLabel: cleanStr(r.recordTypeLabel, 40),
      status: cleanStr(r.status, 24),
      epistemicType: cleanStr(r.epistemicType, 24),
      epistemicLabel: cleanStr(r.epistemicLabel, 40),
      privacyLevel: r.privacyLevel === 'restrito' ? 'restrito' : 'pessoal',
      areaIds: Array.isArray(r.areaIds)
        ? r.areaIds.filter((a): a is string => typeof a === 'string').slice(0, 6)
        : [],
      projectId: typeof r.projectId === 'string' ? cleanStr(r.projectId, 80) : null,
      frontName: typeof r.frontName === 'string' ? cleanStr(r.frontName, 80) : null,
      tags: Array.isArray(r.tags)
        ? r.tags.filter((t): t is string => typeof t === 'string').slice(0, 10)
        : [],
      sourceLabel: cleanStr(r.sourceLabel, 100),
      sourceUrl:
        typeof r.sourceUrl === 'string' && /^https?:\/\//i.test(r.sourceUrl.trim())
          ? cleanStr(r.sourceUrl, 240)
          : '',
      scheduledDate: typeof r.scheduledDate === 'string' ? cleanStr(r.scheduledDate, 20) : null,
      updatedAt: cleanStr(r.updatedAt, 40),
    }))
    .filter((r) => r.id.length > 0);
}

function ensureOnline(): void {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error(
      'Você está offline. As funções essenciais e sinais locais continuam disponíveis sem internet.'
    );
  }
}

function getClientOrThrow(): GoogleGenAI {
  const { apiKey } = getResolvedGeminiApiKey();
  if (!apiKey) {
    throw new MissingGeminiKeyError();
  }
  return new GoogleGenAI({ apiKey });
}

function parseGeminiJson<T>(rawText: string | undefined): T {
  const trimmed = (rawText || '').trim();
  if (!trimmed) return {} as T;
  const unwrapped = trimmed.startsWith('```')
    ? trimmed.replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim()
    : trimmed;
  try {
    return JSON.parse(unwrapped) as T;
  } catch {
    const startIdx = unwrapped.indexOf('{');
    const endIdx = unwrapped.lastIndexOf('}');
    if (startIdx >= 0 && endIdx > startIdx) {
      return JSON.parse(unwrapped.slice(startIdx, endIdx + 1)) as T;
    }
    throw new Error('A resposta da IA veio em formato inesperado. Tente novamente.');
  }
}

async function withTransientRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const statusRaw =
      err && typeof err === 'object' && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
        ? (err as { status: number }).status
        : 0;
    const rawMsg = err instanceof Error ? err.message : '';
    const isTransient = statusRaw === 503 || statusRaw === 502 || /unavailable|overloaded/i.test(rawMsg);
    if (!isTransient) throw err;
    await new Promise((resolve) => setTimeout(resolve, 1200));
    return fn();
  }
}

type GenerateContentParamsWithoutModel = Omit<
  Parameters<GoogleGenAI['models']['generateContent']>[0],
  'model'
>;

function modelSupportsThinkingLevel(modelId: string): boolean {
  const normalized = modelId.trim().toLowerCase();
  if (normalized.startsWith('gemini-2.5-') || normalized.startsWith('gemini-2.0-') || normalized.startsWith('gemini-1.')) {
    return false;
  }
  return true;
}

function buildParamsForModel(
  params: GenerateContentParamsWithoutModel,
  modelId: string,
  stripThinking = false
): Parameters<GoogleGenAI['models']['generateContent']>[0] {
  const rawConfig = params.config;
  if (!rawConfig || typeof rawConfig !== 'object') {
    return { ...params, model: modelId };
  }
  const hasThinking = 'thinkingConfig' in rawConfig && Boolean(rawConfig.thinkingConfig);
  if (!hasThinking) {
    return { ...params, model: modelId };
  }
  if (stripThinking || !modelSupportsThinkingLevel(modelId)) {
    const restConfig = { ...rawConfig };
    delete (restConfig as { thinkingConfig?: unknown }).thinkingConfig;
    return { ...params, model: modelId, config: restConfig };
  }
  return { ...params, model: modelId };
}

function isThinkingConfigError(err: unknown): boolean {
  const rawMessage = err instanceof Error ? err.message : String(err ?? '');
  return /thinking|thinking_?level|thinking_?budget|unknown name/i.test(rawMessage);
}

function shouldFallbackToNextModel(err: unknown): boolean {
  const statusRaw =
    err && typeof err === 'object' && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : 0;
  const rawMessage = err instanceof Error ? err.message : String(err ?? '');
  if (
    statusRaw === 401 ||
    statusRaw === 403 ||
    /api[_\s]?key|api_key_invalid|permission|unauthenticated/i.test(rawMessage)
  ) {
    return false;
  }
  return (
    statusRaw === 404 ||
    statusRaw === 400 ||
    statusRaw === 429 ||
    statusRaw === 500 ||
    statusRaw === 502 ||
    statusRaw === 503 ||
    /not found|not supported|unsupported|invalid argument|quota|rate|resource_exhausted|unavailable|overloaded|thinking/i.test(
      rawMessage
    )
  );
}

async function generateTextWithModelPriority(
  ai: GoogleGenAI,
  params: GenerateContentParamsWithoutModel
) {
  const priority = getGeminiModelPriority();
  const candidates = priority.length > 0 ? priority : [TEXT_MODEL];
  let lastError: unknown;
  for (let i = 0; i < candidates.length; i += 1) {
    const modelId = candidates[i];
    try {
      return await withTransientRetry(() =>
        ai.models.generateContent(buildParamsForModel(params, modelId, false))
      );
    } catch (err) {
      if (isThinkingConfigError(err) && modelSupportsThinkingLevel(modelId)) {
        try {
          return await withTransientRetry(() =>
            ai.models.generateContent(buildParamsForModel(params, modelId, true))
          );
        } catch (retryErr) {
          lastError = retryErr;
          if (i < candidates.length - 1 && shouldFallbackToNextModel(retryErr)) {
            continue;
          }
          throw retryErr;
        }
      }
      lastError = err;
      if (i < candidates.length - 1 && shouldFallbackToNextModel(err)) {
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

function mapGeminiClientError(err: unknown): Error {
  if (isMissingGeminiKeyError(err) || isInvalidGeminiKeyError(err)) {
    return err;
  }

  const statusRaw =
    err && typeof err === 'object' && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : 0;
  const rawMessage = err instanceof Error ? err.message : String(err ?? '');

  if (statusRaw === 429 || /quota|rate|resource_exhausted/i.test(rawMessage)) {
    return new Error('Limite temporário da API Gemini atingido. Tente novamente em instantes.');
  }

  if (
    statusRaw === 401 ||
    statusRaw === 403 ||
    /api[_\s]?key|api_key_invalid|permission|unauthenticated/i.test(rawMessage)
  ) {
    return new InvalidGeminiKeyError();
  }

  if (statusRaw === 404 || /not found|models\//i.test(rawMessage)) {
    return new Error(
      'Nenhum modelo Gemini disponível respondeu para esta chave. Verifique a prioridade de modelos em Configurações → Inteligência Artificial.'
    );
  }

  if (statusRaw === 400 || /invalid_argument|invalid argument|unsupported/i.test(rawMessage)) {
    return new Error(
      'O modelo Gemini recusou os parâmetros da requisição. Tente novamente ou ajuste a prioridade de modelos em Configurações → Inteligência Artificial.'
    );
  }

  if (statusRaw === 503 || /unavailable|overloaded/i.test(rawMessage)) {
    return new Error(
      'O serviço Gemini está temporariamente sobrecarregado. Tente novamente em alguns segundos; os recursos locais seguem funcionando.'
    );
  }

  if (/formato inesperado|json/i.test(rawMessage) && !(err instanceof SyntaxError)) {
    return err instanceof Error ? err : new Error(rawMessage);
  }

  if (err instanceof SyntaxError) {
    return new Error('A resposta da IA veio em formato inesperado. Tente novamente.');
  }

  if (/failed to fetch|networkerror|load failed|fetch/i.test(rawMessage)) {
    return new Error(
      'Não foi possível conectar diretamente à API do Gemini. Verifique sua conexão e tente novamente.'
    );
  }

  return new Error(
    'A camada de IA não pôde concluir a análise agora. Os recursos locais seguem funcionando normalmente.'
  );
}

async function shouldUseServerProxy(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof fetch !== 'function' || isStaticHostedApp()) {
    return false;
  }
  if (getResolvedGeminiApiKey().apiKey) {
    return false;
  }
  if (isServerAiConfigured()) {
    return true;
  }
  return probeServerAiStatus();
}

async function postServerAi<T>(endpoint: string, body: unknown): Promise<T> {
  ensureOnline();
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    const message =
      typeof data?.error === 'string' && data.error.trim()
        ? data.error.trim()
        : 'A camada de IA não pôde concluir a análise agora.';
    if (res.status === 503 && /GEMINI_API_KEY/i.test(message)) {
      throw new MissingGeminiKeyError(message);
    }
    throw new Error(message);
  }
  return data;
}

export async function fetchAiStatus(): Promise<AiServerStatus> {
  const { apiKey, source } = getResolvedGeminiApiKey();
  const primaryModel = getGeminiModelPriority()[0] ?? TEXT_MODEL;
  if (apiKey) {
    return {
      configured: true,
      source,
      textModel: primaryModel,
      embeddingModel: EMBEDDING_MODEL,
    };
  }
  const serverOk = await probeServerAiStatus();
  return {
    configured: serverOk,
    source: serverOk ? 'env' : 'none',
    textModel: primaryModel,
    embeddingModel: EMBEDDING_MODEL,
  };
}

export async function requestAiTriage(payload: {
  record: SanitizedAiRecord;
  areas: Array<Pick<LifeArea, 'id' | 'name' | 'description'>>;
  projects: Array<Pick<Project, 'id' | 'name' | 'fronts' | 'requiresEpistemicTag'>>;
}): Promise<AiTriageSuggestion> {
  assertNoBlockedRecords([payload.record]);

  if (await shouldUseServerProxy()) {
    const data = await postServerAi<AiTriageSuggestion>('/api/ai/classify', payload);
    return {
      ...data,
      recordType: normalizeRecordType(data.recordType) as AiTriageSuggestion['recordType'],
    };
  }

  const ai = getClientOrThrow();
  ensureOnline();

  const [record] = normalizeRecords([payload.record]);
  if (!record) {
    throw new Error('Registro vazio ou sem identificador.');
  }

  const areas = (payload.areas ?? []).slice(0, 30).map((a) => ({
    id: cleanStr(a.id, 60),
    name: cleanStr(a.name, 100),
    description: cleanStr(a.description, 160),
  }));
  const projects = (payload.projects ?? []).slice(0, 30).map((p) => ({
    id: cleanStr(p.id, 60),
    name: cleanStr(p.name, 100),
    fronts: Array.isArray(p.fronts) ? p.fronts.slice(0, 10) : [],
    requiresEpistemicTag: Boolean(p.requiresEpistemicTag),
  }));

  const validAreaIds = new Set(areas.map((a) => a.id));
  const projectMap = new Map(projects.map((p) => [p.id, p]));

  try {
    const response = await generateTextWithModelPriority(ai, {
      contents: JSON.stringify({
          registro: {
            titulo: record.title,
            conteudo: record.content,
            fonte: record.sourceLabel,
            url: record.sourceUrl,
          },
          areasDisponiveis: areas,
          projetosDisponiveis: projects,
        }),
        config: {
          systemInstruction:
            'Você é o motor de triagem editorial do Anotaí (em português do Brasil, tom sóbrio, sem emojis). ' +
            'Analise o registro e sugira classificação sem alterar ou inventar fatos. ' +
            'Use estritamente os IDs de área e projeto fornecidos (ou string vazia se nenhum se aplicar). ' +
            'Para projetos com requiresEpistemicTag=true (ex.: Política Avaré), diferencie rigorosamente fato, interpretacao, opiniao, hipotese ou proposta. ' +
            'Se não houver evidência documental no texto, nunca marque como fato — prefira interpretacao, hipotese ou nao_definido.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              recordType: {
                type: Type.STRING,
                description: 'Um de: tarefa, nota, referencia',
              },
              areaId: {
                type: Type.STRING,
                description: 'ID exato de uma área disponível ou string vazia',
              },
              projectId: {
                type: Type.STRING,
                description: 'ID exato de um projeto disponível ou string vazia',
              },
              frontName: {
                type: Type.STRING,
                description: 'Nome exato de uma frente do projeto selecionado ou string vazia',
              },
              epistemicType: {
                type: Type.STRING,
                description: 'Um de: nao_definido, fato, interpretacao, opiniao, hipotese, proposta',
              },
              tags: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'De 1 a 3 etiquetas curtas em português, sem emojis',
              },
              summary: {
                type: Type.STRING,
                description: 'Resumo objetivo em 1 frase curta',
              },
              justification: {
                type: Type.STRING,
                description: 'Justificativa clara em 1 ou 2 frases para o usuário aprovar ou descartar',
              },
            },
            required: [
              'recordType',
              'areaId',
              'projectId',
              'frontName',
              'epistemicType',
              'tags',
              'summary',
              'justification',
            ],
          },
        },
    });

    const parsed = parseGeminiJson<Record<string, unknown>>(response.text);
    const rawType = cleanStr(parsed.recordType, 32) as AiTriageSuggestion['recordType'];
    const rawEpistemic = cleanStr(parsed.epistemicType, 32);
    const areaId =
      typeof parsed.areaId === 'string' && validAreaIds.has(parsed.areaId)
        ? parsed.areaId
        : null;
    const projectId =
      typeof parsed.projectId === 'string' && projectMap.has(parsed.projectId)
        ? parsed.projectId
        : null;
    const targetProj = projectId ? projectMap.get(projectId) : null;
    const frontName =
      targetProj && typeof parsed.frontName === 'string' && targetProj.fronts.includes(parsed.frontName)
        ? parsed.frontName
        : null;

    return {
      recordType: normalizeRecordType(
        VALID_TRIAGE_TYPES.has(rawType) ? rawType : 'nota'
      ) as AiTriageSuggestion['recordType'],
      areaId,
      projectId,
      frontName,
      epistemicType: VALID_EPISTEMIC.has(rawEpistemic)
        ? (rawEpistemic as AiTriageSuggestion['epistemicType'])
        : 'nao_definido',
      tags: Array.isArray(parsed.tags)
        ? parsed.tags
            .filter((t): t is string => typeof t === 'string')
            .map((t) => cleanStr(t, 36))
            .filter(Boolean)
            .slice(0, 4)
        : [],
      summary: cleanStr(parsed.summary, 240),
      justification: cleanStr(parsed.justification, 420),
    };
  } catch (err) {
    throw mapGeminiClientError(err);
  }
}

export async function requestAiSemanticSearch(payload: {
  query: string;
  records: SanitizedAiRecord[];
  limit?: number;
}): Promise<{ matches: AiSearchMatch[] }> {
  assertNoBlockedRecords(
    payload.records,
    'Bloqueio de privacidade: registros marcados como Sensível ou trancados não podem ser indexados pela IA.'
  );

  const query = cleanStr(payload.query, 280);
  if (!query || query.length < 2) {
    throw new Error('Digite ao menos 2 caracteres para a busca contextual.');
  }

  if (await shouldUseServerProxy()) {
    return postServerAi<{ matches: AiSearchMatch[] }>('/api/ai/search', payload);
  }

  const ai = getClientOrThrow();
  ensureOnline();

  const records = normalizeRecords(payload.records).slice(0, MAX_RECORDS_PER_REQUEST);
  const limit = Math.max(1, Math.min(20, Number(payload.limit) || 10));
  if (records.length === 0) {
    return { matches: [] };
  }

  try {
    const missing: Array<{ cacheKey: string; text: string }> = [];
    for (const rec of records) {
      const cacheKey = `${rec.id}:${rec.updatedAt || '0'}`;
      if (!embeddingCache.has(cacheKey)) {
        const text = [
          rec.title,
          rec.recordTypeLabel || rec.recordType,
          rec.frontName || '',
          rec.tags?.join(', ') || '',
          rec.sourceLabel || '',
          rec.content.slice(0, 600),
        ]
          .filter(Boolean)
          .join(' — ');
        missing.push({ cacheKey, text });
      }
    }

    const queryEmbedRes = await withTransientRetry(() =>
      ai.models.embedContent({
        model: EMBEDDING_MODEL,
        contents: [query],
      })
    );
    const queryVec = queryEmbedRes.embeddings?.[0]?.values ?? [];
    if (queryVec.length === 0) {
      throw new Error('Não foi possível gerar o vetor da consulta.');
    }

    for (let i = 0; i < missing.length; i += 20) {
      const batch = missing.slice(i, i + 20);
      const batchRes = await withTransientRetry(() =>
        ai.models.embedContent({
          model: EMBEDDING_MODEL,
          contents: batch.map((b) => b.text),
        })
      );
      const vectors = batchRes.embeddings ?? [];
      for (let j = 0; j < batch.length; j += 1) {
        const vec = vectors[j]?.values;
        if (vec && vec.length > 0) {
          cacheEmbedding(batch[j].cacheKey, vec);
        }
      }
    }

    const matches: AiSearchMatch[] = records
      .map((rec) => {
        const vec = embeddingCache.get(`${rec.id}:${rec.updatedAt || '0'}`);
        const score = vec ? cosineSimilarity(queryVec, vec) : 0;
        return { recordId: rec.id, score };
      })
      .filter((x) => x.score >= 0.42)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((x) => ({
        recordId: x.recordId,
        tier: scoreToMatchTier(x.score),
      }));

    return { matches };
  } catch (err) {
    throw mapGeminiClientError(err);
  }
}

export async function requestAiAssist(payload: {
  question: string;
  autonomyLevel: AiAutonomyLevel;
  scopeLabel: string;
  history: AiChatTurn[];
  records: SanitizedAiRecord[];
  areas: Array<Pick<LifeArea, 'id' | 'name'>>;
  projects: Array<Pick<Project, 'id' | 'name' | 'fronts' | 'nextAction' | 'status'>>;
  objectives: Array<Pick<Objective, 'id' | 'title' | 'horizon' | 'status'>>;
}): Promise<AiAssistStructuredResponse> {
  assertNoBlockedRecords(
    payload.records,
    'Bloqueio de privacidade: registros marcados como Sensível ou trancados não podem ser enviados ao assistente.'
  );

  const question = cleanStr(payload.question, 1200);
  if (!question) {
    throw new Error('Escreva uma pergunta ou pedido para o assistente.');
  }

  if (await shouldUseServerProxy()) {
    const data = await postServerAi<AiAssistStructuredResponse>('/api/ai/assist', payload);
    return {
      ...data,
      draftActions: Array.isArray(data.draftActions)
        ? data.draftActions.map((d) => ({
            ...d,
            kind: normalizeRecordType(d.kind) as AiAssistStructuredResponse['draftActions'][number]['kind'],
          }))
        : [],
    };
  }

  const ai = getClientOrThrow();
  ensureOnline();

  const autonomyRaw = Number(payload.autonomyLevel);
  const autonomyLevel: AiAutonomyLevel =
    autonomyRaw === 1 || autonomyRaw === 2 || autonomyRaw === 3 || autonomyRaw === 4
      ? autonomyRaw
      : 2;
  const scopeLabel = cleanStr(payload.scopeLabel, 120) || 'Toda a base permitida';
  const records = normalizeRecords(payload.records).slice(0, 60);
  const validRecordIds = new Set(records.map((r) => r.id));

  const areas = (payload.areas ?? []).slice(0, 30).map((a) => ({
    id: cleanStr(a.id, 60),
    name: cleanStr(a.name, 100),
  }));
  const validAreaIds = new Set(areas.map((a) => a.id));

  const projects = (payload.projects ?? []).slice(0, 30).map((p) => ({
    id: cleanStr(p.id, 60),
    name: cleanStr(p.name, 100),
    fronts: Array.isArray(p.fronts) ? p.fronts.slice(0, 10) : [],
    nextAction: cleanStr(p.nextAction, 180),
    status: cleanStr(p.status, 30),
  }));
  const projectMap = new Map(projects.map((p) => [p.id, p]));

  const objectives = (payload.objectives ?? []).slice(0, 20).map((o) => ({
    id: cleanStr(o.id, 60),
    title: cleanStr(o.title, 160),
    horizon: cleanStr(o.horizon, 30),
    status: cleanStr(o.status, 30),
  }));

  const history = (payload.history ?? [])
    .slice(-8)
    .map((h) => ({
      role: h.role === 'assistant' ? 'assistant' : 'user',
      text: cleanStr(h.text, 500),
    }))
    .filter((h) => h.text.length > 0);

  const autonomyRules: Record<AiAutonomyLevel, string> = {
    1: 'Nível 1 (Leitura e consulta): responda e resuma com base nos registros citados. Retorne suggestions como lista curta vazia ou apenas perguntas de esclarecimento, e draftActions SEMPRE vazio [].',
    2: 'Nível 2 (Sugestão com justificativa): responda e apresente sugestões justificadas em suggestions. Retorne draftActions SEMPRE vazio [].',
    3: 'Nível 3 (Preparação assistida): além da resposta, você pode preparar até 2 rascunhos objetivos em draftActions para o usuário revisar e aprovar antes de salvar.',
    4: 'Nível 4 (Execução autorizada mediante confirmação): você pode preparar até 3 ações concretas prontas em draftActions para execução após confirmação explícita do usuário.',
  };

  try {
    const response = await generateTextWithModelPriority(ai, {
      contents: JSON.stringify({
          escopo: scopeLabel,
          historicoRecente: history,
          perguntaAtual: question,
          areas,
          projetos: projects,
          objetivos: objectives,
          registrosPermitidos: records.map((r) => ({
            id: r.id,
            titulo: r.title,
            tipo: r.recordTypeLabel || r.recordType,
            natureza: r.epistemicLabel || r.epistemicType,
            status: r.status,
            projetoId: r.projectId,
            frente: r.frontName,
            tags: r.tags,
            fonte: r.sourceLabel,
            data: r.scheduledDate || r.updatedAt?.slice(0, 10),
            conteudo: r.content,
          })),
        }),
        config: {
          systemInstruction:
            'Você é o assistente pessoal editorial do aplicativo Anotaí. Responda SEMPRE em português do Brasil, em tom calmo, claro, sóbrio e sem emojis. ' +
            'REGRAS EPISTÊMICAS OBRIGATÓRIAS: ' +
            '1) Nunca misture fato com interpretação ou hipótese. Preencha separadamente: facts (somente afirmações diretamente amparadas nos registrosPermitidos, com sourceRecordIds exatos!), interpretations (leitura contextual), hypotheses (possibilidades que exigem verificação), suggestions (próximos passos). ' +
            '2) Se não houver registro suficiente para afirmar um fato, diga claramente no summary e deixe facts vazio ou apenas com o que existe. Nunca invente IDs de registros. ' +
            '3) Registros marcados como Sensível são excluídos por privacidade antes de chegar aqui; nunca especule sobre eles. ' +
            `4) ${autonomyRules[autonomyLevel]} ` +
            '5) SUGESTÃO SUTIL: Quando pertinente ao contexto da conversa, sugira de forma sutil e discreta (em exatamente uma frase curta no final do summary, sem insistência) alguma funcionalidade útil do Anotaí que possa ajudar o usuário naquele fluxo (como vincular notas a um projeto, definir frentes, agendar na rotina, usar o radar, a busca global ou o cofre). Se não for pertinente, não force sugestão.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: {
                type: Type.STRING,
                description:
                  'Síntese direta respondendo à pergunta (2 a 4 frases, sem emojis). Quando pertinente, encerre com 1 frase curta e sutil sugerindo uma funcionalidade útil do Anotaí para apoiar o fluxo.',
              },
              facts: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    text: { type: Type.STRING },
                    sourceRecordIds: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                  },
                  required: ['text', 'sourceRecordIds'],
                },
              },
              interpretations: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              hypotheses: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              suggestions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              draftActions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    kind: {
                      type: Type.STRING,
                      description: 'Um de: tarefa, nota, referencia',
                    },
                    title: { type: Type.STRING },
                    content: { type: Type.STRING },
                    areaId: { type: Type.STRING },
                    projectId: { type: Type.STRING },
                    frontName: { type: Type.STRING },
                    epistemicType: { type: Type.STRING },
                    justification: { type: Type.STRING },
                  },
                  required: [
                    'kind',
                    'title',
                    'content',
                    'areaId',
                    'projectId',
                    'frontName',
                    'epistemicType',
                    'justification',
                  ],
                },
              },
            },
            required: [
              'summary',
              'facts',
              'interpretations',
              'hypotheses',
              'suggestions',
              'draftActions',
            ],
          },
        },
    });

    const parsed = parseGeminiJson<Record<string, unknown>>(response.text);
    const rawFacts = Array.isArray(parsed.facts) ? parsed.facts : [];
    const facts = rawFacts
      .filter((f): f is Record<string, unknown> => Boolean(f) && typeof f === 'object')
      .map((f) => ({
        text: cleanStr(f.text, 400),
        sourceRecordIds: Array.isArray(f.sourceRecordIds)
          ? f.sourceRecordIds
              .filter((id): id is string => typeof id === 'string' && validRecordIds.has(id))
              .slice(0, 5)
          : [],
      }))
      .filter((f) => f.text.length > 0)
      .slice(0, 8);

    const cleanList = (val: unknown, max: number) =>
      Array.isArray(val)
        ? val
            .filter((x): x is string => typeof x === 'string')
            .map((x) => cleanStr(x, 380))
            .filter(Boolean)
            .slice(0, max)
        : [];

    const maxDrafts = autonomyLevel >= 4 ? 3 : autonomyLevel === 3 ? 2 : 0;
    const rawDrafts = maxDrafts > 0 && Array.isArray(parsed.draftActions) ? parsed.draftActions : [];
    const draftActions = rawDrafts
      .filter((d): d is Record<string, unknown> => Boolean(d) && typeof d === 'object')
      .map((d) => {
        const kind = cleanStr(d.kind, 24);
        const pid =
          typeof d.projectId === 'string' && projectMap.has(d.projectId) ? d.projectId : null;
        const proj = pid ? projectMap.get(pid) : null;
        const fn =
          proj && typeof d.frontName === 'string' && proj.fronts.includes(d.frontName)
            ? d.frontName
            : null;
        const ep = cleanStr(d.epistemicType, 24);
        return {
          kind: normalizeRecordType(
            VALID_DRAFT_KINDS.has(kind) ? kind : 'nota'
          ) as AiAssistStructuredResponse['draftActions'][number]['kind'],
          title: cleanStr(d.title, 140),
          content: cleanStr(d.content, 900),
          areaId:
            typeof d.areaId === 'string' && validAreaIds.has(d.areaId) ? d.areaId : null,
          projectId: pid,
          frontName: fn,
          epistemicType: (VALID_EPISTEMIC.has(ep) ? ep : 'nao_definido') as AiAssistStructuredResponse['draftActions'][number]['epistemicType'],
          justification: cleanStr(d.justification, 280),
        };
      })
      .filter((d) => d.title.length > 0)
      .slice(0, maxDrafts);

    return {
      summary: cleanStr(parsed.summary, 900),
      facts,
      interpretations: cleanList(parsed.interpretations, 6),
      hypotheses: cleanList(parsed.hypotheses, 6),
      suggestions: autonomyLevel === 1 ? [] : cleanList(parsed.suggestions, 6),
      draftActions,
    };
  } catch (err) {
    throw mapGeminiClientError(err);
  }
}

export async function requestAiRadarSuggestions(payload: {
  records: SanitizedAiRecord[];
  areas: Array<Pick<LifeArea, 'id' | 'name'>>;
  projects: Array<Pick<Project, 'id' | 'name' | 'status' | 'nextAction' | 'requiresEpistemicTag' | 'areaIds'>>;
  objectives: Array<Pick<Objective, 'id' | 'title' | 'horizon' | 'status'>>;
  existingTitles: string[];
}): Promise<{ items: AiRadarCandidate[] }> {
  assertNoBlockedRecords(
    payload.records,
    'Bloqueio de privacidade: registros marcados como Sensível ou trancados não podem ser analisados pelo Radar de IA.'
  );

  if (await shouldUseServerProxy()) {
    const data = await postServerAi<{ items: AiRadarCandidate[] }>('/api/ai/radar', payload);
    return {
      items: Array.isArray(data.items)
        ? data.items.map((it) => ({
            ...it,
            suggestedRecordType: normalizeRecordType(
              it.suggestedRecordType
            ) as AiRadarCandidate['suggestedRecordType'],
          }))
        : [],
    };
  }

  const ai = getClientOrThrow();
  ensureOnline();

  const records = normalizeRecords(payload.records).slice(0, 60);
  const validRecordIds = new Set(records.map((r) => r.id));
  const areas = (payload.areas ?? []).slice(0, 30).map((a) => ({
    id: cleanStr(a.id, 60),
    name: cleanStr(a.name, 100),
  }));
  const validAreaIds = new Set(areas.map((a) => a.id));
  const projects = (payload.projects ?? []).slice(0, 30).map((p) => ({
    id: cleanStr(p.id, 60),
    name: cleanStr(p.name, 100),
    status: cleanStr(p.status, 30),
    nextAction: cleanStr(p.nextAction, 180),
    requiresEpistemicTag: Boolean(p.requiresEpistemicTag),
  }));
  const validProjectIds = new Set(projects.map((p) => p.id));
  const existingTitles = (payload.existingTitles ?? [])
    .filter((t): t is string => typeof t === 'string')
    .map((t) => cleanStr(t, 140))
    .slice(0, 40);

  try {
    const response = await generateTextWithModelPriority(ai, {
      contents: JSON.stringify({
          sugestoesJaExistentesEvitarRepeticao: existingTitles,
          areas,
          projetos: projects,
          registros: records.map((r) => ({
            id: r.id,
            titulo: r.title,
            tipo: r.recordTypeLabel || r.recordType,
            natureza: r.epistemicLabel || r.epistemicType,
            status: r.status,
            projetoId: r.projectId,
            areaIds: r.areaIds,
            frente: r.frontName,
            atualizado: r.updatedAt?.slice(0, 10),
            conteudo: r.content.slice(0, 450),
          })),
        }),
        config: {
          systemInstruction:
            'Você é o módulo Radar do aplicativo pessoal Anotaí (em português do Brasil, tom editorial calmo e sóbrio, ZERO emojis, ZERO pontuações numéricas artificiais). ' +
            'Gere de 2 a 4 sugestões realmente úteis: conexões não óbvias entre registros, lacunas em projetos ativos, desdobramentos de pautas (ex.: Política Avaré) ou próximos passos. ' +
            'Não repita títulos em sugestoesJaExistentesEvitarRepeticao. ' +
            'Cite apenas sourceRecordIds reais da entrada e classifique cada item rigorosamente em epistemicType (fato, interpretacao, hipotese ou proposta).',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    summary: { type: Type.STRING },
                    justification: { type: Type.STRING },
                    category: {
                      type: Type.STRING,
                      description: 'Um de: conexao, lacuna, pauta, manutencao, proximo_passo',
                    },
                    priority: {
                      type: Type.STRING,
                      description: 'Um de: alta, media, baixa',
                    },
                    epistemicType: {
                      type: Type.STRING,
                      description: 'Um de: fato, interpretacao, hipotese, proposta',
                    },
                    sourceRecordIds: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    areaIds: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    projectId: { type: Type.STRING },
                    suggestedRecordType: {
                      type: Type.STRING,
                      description: 'Um de: tarefa, nota, referencia',
                    },
                  },
                  required: [
                    'title',
                    'summary',
                    'justification',
                    'category',
                    'priority',
                    'epistemicType',
                    'sourceRecordIds',
                    'areaIds',
                    'projectId',
                    'suggestedRecordType',
                  ],
                },
              },
            },
            required: ['items'],
          },
        },
    });

    const parsed = parseGeminiJson<Record<string, unknown>>(response.text);
    const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
    const items: AiRadarCandidate[] = rawItems
      .filter((it): it is Record<string, unknown> => Boolean(it) && typeof it === 'object')
      .map((it) => {
        const cat = cleanStr(it.category, 24) as RadarCategory;
        const prio = cleanStr(it.priority, 16) as RadarPriority;
        const ep = cleanStr(it.epistemicType, 24) as AiRadarCandidate['epistemicType'];
        const sugType = cleanStr(it.suggestedRecordType, 24) as AiRadarCandidate['suggestedRecordType'];
        return {
          title: cleanStr(it.title, 140),
          summary: cleanStr(it.summary, 360),
          justification: cleanStr(it.justification, 360),
          category: VALID_RADAR_CATEGORIES.has(cat) ? cat : 'conexao',
          priority: VALID_RADAR_PRIORITIES.has(prio) ? prio : 'media',
          epistemicType: VALID_RADAR_EPISTEMIC.has(ep) ? ep : 'proposta',
          sourceRecordIds: Array.isArray(it.sourceRecordIds)
            ? it.sourceRecordIds
                .filter((id): id is string => typeof id === 'string' && validRecordIds.has(id))
                .slice(0, 5)
            : [],
          areaIds: Array.isArray(it.areaIds)
            ? it.areaIds
                .filter((id): id is string => typeof id === 'string' && validAreaIds.has(id))
                .slice(0, 3)
            : [],
          projectId:
            typeof it.projectId === 'string' && validProjectIds.has(it.projectId)
              ? it.projectId
              : null,
          suggestedRecordType: normalizeRecordType(
            VALID_CONVERT_TYPES.has(sugType) ? sugType : 'nota'
          ) as AiRadarCandidate['suggestedRecordType'],
        };
      })
      .filter((it) => it.title.length > 0 && it.summary.length > 0)
      .slice(0, 5);

    return { items };
  } catch (err) {
    throw mapGeminiClientError(err);
  }
}

export async function requestAiReviewDraft(payload: {
  periodType: 'semanal' | 'mensal';
  periodLabel: string;
  metrics: Record<string, number | string>;
  objectives: Array<{ title: string; progress: number; status: string }>;
  records: SanitizedAiRecord[];
}): Promise<AiReviewDraftResponse> {
  assertNoBlockedRecords(payload.records);

  if (await shouldUseServerProxy()) {
    return postServerAi<AiReviewDraftResponse>('/api/ai/review-draft', payload);
  }

  const ai = getClientOrThrow();
  ensureOnline();

  const periodType = payload.periodType === 'mensal' ? 'mensal' : 'semanal';
  const periodLabel =
    cleanStr(payload.periodLabel, 80) || (periodType === 'mensal' ? 'Mês atual' : 'Semana atual');
  const records = normalizeRecords(payload.records).slice(0, 60);
  const metrics = payload.metrics && typeof payload.metrics === 'object' ? payload.metrics : {};
  const objectives = (payload.objectives ?? []).slice(0, 15).map((o) => ({
    title: cleanStr(o.title, 140),
    progress: typeof o.progress === 'number' ? Math.round(o.progress) : 0,
    status: cleanStr(o.status, 30),
  }));

  try {
    const response = await generateTextWithModelPriority(ai, {
      contents: JSON.stringify({
          tipoRevisao: periodType,
          periodo: periodLabel,
          metricasConsolidadas: metrics,
          objetivos: objectives,
          registrosDoPeriodo: records.map((r) => ({
            titulo: r.title,
            tipo: r.recordTypeLabel || r.recordType,
            status: r.status,
            natureza: r.epistemicLabel || r.epistemicType,
            frente: r.frontName,
            conteudo: r.content.slice(0, 320),
          })),
        }),
        config: {
          systemInstruction:
            'Você redige rascunhos calmos, sóbrios e objetivos para a revisão pessoal do aplicativo Anotaí, em português do Brasil e sem emojis. ' +
            'Nunca adote tom punitivo nem invente conquistas ou fatos ausentes dos dados. ' +
            'Considere que atividades flexíveis em aberto NÃO são atrasos e que registros Sensíveis foram excluídos antes do envio. ' +
            'Entregue textos concisos em primeira pessoa ou estilo editorial de caderno, prontos para o usuário revisar e editar.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              highlights: {
                type: Type.STRING,
                description: 'Principais avanços observados nos dados (2 a 4 linhas).',
              },
              blockers: {
                type: Type.STRING,
                description: 'Pendências em aberto ou pontos que merecem atenção calma (2 a 3 linhas).',
              },
              learnings: {
                type: Type.STRING,
                description: 'Aprendizados e padrões notados no período (2 a 3 linhas).',
              },
              decisions: {
                type: Type.STRING,
                description: 'Decisões registradas ou que aguardam definição (1 a 3 linhas).',
              },
              nextPriorities: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Lista de 3 a 4 prioridades concretas e realistas para o próximo período.',
              },
            },
            required: ['highlights', 'blockers', 'learnings', 'decisions', 'nextPriorities'],
          },
        },
    });

    const parsed = parseGeminiJson<Record<string, unknown>>(response.text);
    return {
      highlights: cleanStr(parsed.highlights, 900),
      blockers: cleanStr(parsed.blockers, 700),
      learnings: cleanStr(parsed.learnings, 700),
      decisions: cleanStr(parsed.decisions, 700),
      nextPriorities: Array.isArray(parsed.nextPriorities)
        ? parsed.nextPriorities
            .filter((p): p is string => typeof p === 'string')
            .map((p) => cleanStr(p, 160))
            .filter(Boolean)
            .slice(0, 5)
        : [],
    };
  } catch (err) {
    throw mapGeminiClientError(err);
  }
}

export async function requestFinanceQuickEntryAi(payload: {
  text: string;
  today: string;
  yesterday: string;
  banks: string[];
  catsOut: string[];
  catsIn: string[];
  catsNeutral: string[];
}): Promise<{ items: FinanceQuickEntryItem[] }> {
  const text = cleanStr(payload.text, 4000);
  if (!text) {
    throw new Error('Informe um texto descrevendo os lançamentos.');
  }

  if (await shouldUseServerProxy()) {
    return postServerAi<{ items: FinanceQuickEntryItem[] }>('/api/gemini/quick-entry', payload);
  }

  const ai = getClientOrThrow();
  ensureOnline();

  const today = /^\d{4}-\d{2}-\d{2}$/.test(payload.today)
    ? payload.today
    : new Date().toISOString().slice(0, 10);
  const yesterday = /^\d{4}-\d{2}-\d{2}$/.test(payload.yesterday) ? payload.yesterday : today;
  const banks = (payload.banks ?? []).slice(0, 30);
  const catsOut = (payload.catsOut ?? []).slice(0, 50);
  const catsIn = (payload.catsIn ?? []).slice(0, 30);
  const catsNeutral = (payload.catsNeutral ?? []).slice(0, 30);

  try {
    const response = await generateTextWithModelPriority(ai, {
      contents: JSON.stringify({
          textoUsuario: text,
          hoje: today,
          ontem: yesterday,
          bancosConhecidos: banks,
          categoriasDespesa: catsOut,
          categoriasReceita: catsIn,
          categoriasNeutras: catsNeutral,
        }),
        config: {
          systemInstruction:
            'Extraia lançamentos financeiros pessoais a partir do texto livre em português do Brasil. ' +
            'Retorne apenas JSON válido no schema solicitado. ' +
            'Use "hoje" quando nenhuma data for informada e "ontem" quando mencionado ontem. ' +
            'Para despesas use tipo="out"; para salários/recebimentos/reembolsos use tipo="in"; ' +
            'para transferências entre contas próprias ou investimentos neutros use tipo="neutral". ' +
            'O campo amount deve ser sempre positivo (valor absoluto). ' +
            'Escolha a categoria mais aderente nas listas fornecidas. ' +
            'Em mod use apenas "Crédito", "Débito", "Dinheiro", "Pix", "Benefício" ou "" quando incerto. ' +
            'Defina splitAmbos=true somente quando o texto indicar divisão com parceiro(a)/casal.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    date: { type: Type.STRING, description: 'Data YYYY-MM-DD' },
                    desc: { type: Type.STRING, description: 'Descrição curta e clara do lançamento' },
                    amount: { type: Type.NUMBER, description: 'Valor absoluto positivo em BRL' },
                    tipo: { type: Type.STRING, description: 'out, in ou neutral' },
                    cat: { type: Type.STRING, description: 'Categoria sugerida da lista' },
                    bank: { type: Type.STRING, description: 'Nome do banco ou cartão, se informado' },
                    mod: { type: Type.STRING, description: 'Crédito, Débito, Dinheiro, Pix, Benefício ou vazio' },
                    splitAmbos: { type: Type.BOOLEAN, description: 'True se dividido entre o casal' },
                  },
                  required: ['date', 'desc', 'amount', 'tipo', 'cat', 'bank', 'mod', 'splitAmbos'],
                },
              },
            },
            required: ['items'],
          },
        },
    });

    const parsed = parseGeminiJson<{ items?: unknown[] }>(response.text);
    const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
    const validMods = new Set(['Crédito', 'Débito', 'Dinheiro', 'Pix', 'Benefício']);
    const items: FinanceQuickEntryItem[] = rawItems
      .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object')
      .slice(0, 25)
      .map((it) => {
        const tipo: FinanceQuickEntryItem['tipo'] =
          it.tipo === 'in' || it.tipo === 'neutral' || it.tipo === 'out' ? it.tipo : 'out';
        const absAmount = Math.round(Math.abs(Number(it.amount) || 0) * 100) / 100;
        const signedVal = tipo === 'out' ? -absAmount : absAmount;
        const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(String(it.date || ''))
          ? String(it.date)
          : today;
        const modStr = typeof it.mod === 'string' && validMods.has(it.mod) ? it.mod : '';
        return {
          date: dateStr,
          desc: cleanStr(it.desc, 180) || 'Lançamento',
          cat: cleanStr(it.cat, 80),
          amount: absAmount,
          val: signedVal,
          tipo,
          bank: cleanStr(it.bank, 80),
          mod: modStr,
          splitAmbos: Boolean(it.splitAmbos),
        };
      })
      .filter((it) => it.amount > 0);

    return { items };
  } catch (err) {
    throw mapGeminiClientError(err);
  }
}

export async function requestFinanceChatAi(payload: {
  financialContext: string;
  history: Array<{ role: 'user' | 'model'; text: string }>;
}): Promise<{ text: string }> {
  const history = (payload.history ?? [])
    .slice(-16)
    .map((m) => ({
      role: m.role === 'model' ? ('model' as const) : ('user' as const),
      text: cleanStr(m.text, 4000),
    }))
    .filter((m) => m.text.length > 0);

  if (history.length === 0) {
    throw new Error('Envie uma pergunta válida.');
  }

  if (await shouldUseServerProxy()) {
    return postServerAi<{ text: string }>('/api/gemini/chat', {
      financialContext: payload.financialContext,
      history,
    });
  }

  const ai = getClientOrThrow();
  ensureOnline();

  const financialContext =
    typeof payload.financialContext === 'string' ? payload.financialContext.slice(0, 24000) : '';

  try {
    const response = await generateTextWithModelPriority(ai, {
      contents: history.map((m) => ({
          role: m.role,
          parts: [{ text: m.text }],
        })),
        config: {
          systemInstruction:
            'Você é o assistente financeiro pessoal do módulo Financeiro do Anotaí. ' +
            'Responda sempre em português do Brasil, de forma objetiva, clara, respeitosa e sem emojis. ' +
            'Baseie todas as análises, totais, categorias e recomendações exclusivamente no contexto financeiro fornecido abaixo. ' +
            'Nunca invente lançamentos ou números ausentes do contexto. ' +
            'Quando pertinente ao contexto da conversa, encerre com uma frase curta e sutil sugerindo alguma funcionalidade útil do Painel Financeiro ou do Anotaí para apoiar o fluxo (como Metas de orçamento, Comparativo mensal, Radar de assinaturas ou regras de categorias).\n\n' +
            `=== CONTEXTO FINANCEIRO ===\n${financialContext}`,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
    });

    return { text: (response.text || '').trim() };
  } catch (err) {
    throw mapGeminiClientError(err);
  }
}

export interface ParsedAiRecipe {
  title: string;
  category: string;
  prepTime: string;
  servings: string;
  ingredients: string[];
  steps: string[];
  notes: string;
}

const VALID_RECIPE_CATEGORIES = new Set([
  'Café e Lanches',
  'Almoço / Jantar',
  'Saladas e Acompanhamentos',
  'Sopas e Caldos',
  'Massas',
  'Doces e Sobremesas',
  'Outro',
]);

export async function requestAiParseRecipe(rawText: string): Promise<ParsedAiRecipe> {
  const trimmed = typeof rawText === 'string' ? rawText.trim().slice(0, 12000) : '';
  if (!trimmed || trimmed.length < 8) {
    throw new Error('Cole o texto da receita com ingredientes ou modo de preparo.');
  }

  const ai = getClientOrThrow();
  ensureOnline();

  try {
    const response = await generateTextWithModelPriority(ai, {
      contents: JSON.stringify({
          textoReceita: trimmed,
          categoriasPermitidas: Array.from(VALID_RECIPE_CATEGORIES),
        }),
        config: {
          systemInstruction:
            'Extraia e organize uma receita culinária em português do Brasil a partir do texto colado. ' +
            'Use tom limpo, objetivo e ZERO emojis. ' +
            'Se alguma informação (como tempo ou rendimento) não estiver no texto, retorne string vazia "". ' +
            'Escolha category exatamente entre categoriasPermitidas.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING, description: 'Título claro da receita' },
              category: { type: Type.STRING, description: 'Uma das categoriasPermitidas' },
              prepTime: { type: Type.STRING, description: 'Tempo estimado, ex: 30 min' },
              servings: { type: Type.STRING, description: 'Rendimento, ex: 4 porções' },
              ingredients: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Lista limpa de ingredientes, um item por string (ex: 200 g de farinha de trigo)',
              },
              steps: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Passos claros e ordenados do modo de preparo, sem numeração duplicada',
              },
              notes: {
                type: Type.STRING,
                description: 'Dicas de preparo, substituições ou observações do texto',
              },
            },
            required: ['title', 'category', 'prepTime', 'servings', 'ingredients', 'steps', 'notes'],
          },
        },
    });

    const parsed = parseGeminiJson<Record<string, unknown>>(response.text);
    const rawCat = cleanStr(parsed.category, 60);
    const category = VALID_RECIPE_CATEGORIES.has(rawCat) ? rawCat : 'Almoço / Jantar';

    return {
      title: cleanStr(parsed.title, 200) || 'Receita importada',
      category,
      prepTime: cleanStr(parsed.prepTime, 60),
      servings: cleanStr(parsed.servings, 60),
      ingredients: Array.isArray(parsed.ingredients)
        ? parsed.ingredients
            .filter((x): x is string => typeof x === 'string')
            .map((x) => cleanStr(x, 180))
            .filter(Boolean)
            .slice(0, 80)
        : [],
      steps: Array.isArray(parsed.steps)
        ? parsed.steps
            .filter((x): x is string => typeof x === 'string')
            .map((x) => cleanStr(x, 600).replace(/^\d+[.)]\s*/, ''))
            .filter(Boolean)
            .slice(0, 60)
        : [],
      notes: cleanStr(parsed.notes, 1000),
    };
  } catch (err) {
    throw mapGeminiClientError(err);
  }
}

export interface FinanceCategorizeInputItem {
  id: string;
  desc: string;
  bank?: string;
  val: number;
  mod?: string;
}

export interface FinanceCategorizeSuggestion {
  id: string;
  cat: string;
}

function normalizeCategoryLookup(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export async function requestFinanceCategorizeAi(payload: {
  items: FinanceCategorizeInputItem[];
  catsOut: string[];
  catsIn: string[];
  catsNeutral: string[];
}): Promise<{ suggestions: FinanceCategorizeSuggestion[] }> {
  const cleanItems = (payload.items ?? [])
    .map((it) => ({
      id: cleanStr(it.id, 80),
      desc: cleanStr(it.desc, 220),
      bank: cleanStr(it.bank || '', 60),
      val: Number.isFinite(Number(it.val)) ? Number(it.val) : -1,
      mod: cleanStr(it.mod || '', 40),
    }))
    .filter((it) => it.id && it.desc);

  if (cleanItems.length === 0) {
    return { suggestions: [] };
  }

  const catsOut = (payload.catsOut ?? []).map((c) => cleanStr(c, 80)).filter(Boolean).slice(0, 60);
  const catsIn = (payload.catsIn ?? []).map((c) => cleanStr(c, 80)).filter(Boolean).slice(0, 40);
  const catsNeutral = (payload.catsNeutral ?? []).map((c) => cleanStr(c, 80)).filter(Boolean).slice(0, 40);

  const canonicalMap = new Map<string, string>();
  [...catsOut, ...catsIn, ...catsNeutral].forEach((c) => {
    const key = normalizeCategoryLookup(c);
    if (key && !canonicalMap.has(key)) canonicalMap.set(key, c);
  });

  if (canonicalMap.size === 0) {
    return { suggestions: [] };
  }

  const useProxy = await shouldUseServerProxy();
  const CHUNK_SIZE = 35;
  const allSuggestions: FinanceCategorizeSuggestion[] = [];

  for (let offset = 0; offset < cleanItems.length; offset += CHUNK_SIZE) {
    const chunk = cleanItems.slice(offset, offset + CHUNK_SIZE);

    if (useProxy) {
      const res = await postServerAi<{ suggestions: FinanceCategorizeSuggestion[] }>(
        '/api/gemini/categorize-transactions',
        {
          items: chunk,
          catsOut,
          catsIn,
          catsNeutral,
        }
      );
      for (const s of res.suggestions || []) {
        const canonical = canonicalMap.get(normalizeCategoryLookup(cleanStr(s.cat, 80))) || '';
        if (s.id && canonical) {
          allSuggestions.push({ id: s.id, cat: canonical });
        }
      }
      continue;
    }

    const ai = getClientOrThrow();
    ensureOnline();

    try {
      const response = await generateTextWithModelPriority(ai, {
        contents: JSON.stringify({
          lancamentos: chunk.map((it) => ({
            id: it.id,
            descricao: it.desc,
            banco: it.bank,
            fluxo: it.val < 0 ? 'saida' : 'entrada',
            modalidade: it.mod,
          })),
          categoriasSaida: catsOut,
          categoriasEntrada: catsIn,
          categoriasNeutras: catsNeutral,
        }),
        config: {
          systemInstruction:
            'Você é o classificador contábil do módulo Financeiro do Anotaí (em português do Brasil). ' +
            'Analise a descrição, banco, modalidade e fluxo (saída ou entrada) de cada lançamento e escolha EXATAMENTE UMA categoria entre as listas fornecidas. ' +
            'Para lançamentos com fluxo="saida", priorize categoriasSaida (ou categoriasNeutras se for transferência entre contas próprias / pagamento de fatura / investimento). ' +
            'Para lançamentos com fluxo="entrada", priorize categoriasEntrada (ou categoriasNeutras). ' +
            'Evite escolher "Outros" se houver outra categoria específica compatível (como Alimentação, Transporte, Mercado, Saúde, Lazer e Entretenimento, Moradia e Contas, Educação, Serviços/Assinaturas). ' +
            'Se realmente não houver pista alguma na descrição, retorne string vazia "". Nunca invente nomes de categorias fora das listas.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              suggestions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING, description: 'ID exato do lançamento' },
                    cat: { type: Type.STRING, description: 'Nome exato de uma categoria cadastrada ou string vazia' },
                  },
                  required: ['id', 'cat'],
                },
              },
            },
            required: ['suggestions'],
          },
        },
      });

      const parsed = parseGeminiJson<{ suggestions?: unknown[] }>(response.text);
      const rawList = Array.isArray(parsed.suggestions) ? parsed.suggestions : [];
      for (const entry of rawList) {
        if (!entry || typeof entry !== 'object') continue;
        const rec = entry as Record<string, unknown>;
        const id = cleanStr(rec.id, 80);
        const rawCat = cleanStr(rec.cat, 80);
        const canonical = canonicalMap.get(normalizeCategoryLookup(rawCat)) || '';
        if (id && canonical) {
          allSuggestions.push({ id, cat: canonical });
        }
      }
    } catch (err) {
      throw mapGeminiClientError(err);
    }
  }

  return { suggestions: allSuggestions };
}

export async function testGeminiApiKey(apiKeyRaw: string): Promise<{ valid: boolean; message: string }> {
  const apiKey = String(apiKeyRaw || '').trim();
  if (!apiKey) {
    return { valid: false, message: 'Chave vazia.' };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { valid: false, message: 'Sem conexão com a internet.' };
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await generateTextWithModelPriority(ai, {
      contents: 'Responda apenas: ok',
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });
    if (typeof response.text === 'string' && response.text.trim().length > 0) {
      return { valid: true, message: 'Chave válida e conectada' };
    }
    return { valid: false, message: 'O modelo respondeu vazio. Tente novamente.' };
  } catch (err) {
    const mapped = mapGeminiClientError(err);
    if (isInvalidGeminiKeyError(mapped)) {
      return { valid: false, message: 'Chave inválida ou sem permissão.' };
    }
    return { valid: false, message: mapped.message };
  }
}

export interface AiDistilledTaskSuggestion {
  title: string;
  reason: string;
}

export interface AiDistillationResult {
  keyPoints: string[];
  suggestedTasks: AiDistilledTaskSuggestion[];
}

export async function requestAiDistillNote(payload: {
  record: SanitizedAiRecord;
  projectName?: string | null;
}): Promise<AiDistillationResult> {
  assertNoBlockedRecords([payload.record]);

  const rawTitle = cleanStr(payload.record.title, 220);
  const rawContent = cleanStr(payload.record.content, 6000);
  const sourceLabel = cleanStr(payload.record.sourceLabel || '', 120);
  const projectName = cleanStr(payload.projectName || '', 120);

  if (!rawTitle && !rawContent) {
    throw new Error('Adicione título ou conteúdo na nota antes de destilar com IA.');
  }

  if (await shouldUseServerProxy()) {
    return postServerAi<AiDistillationResult>('/api/ai/distill', {
      record: payload.record,
      projectName: projectName || null,
    });
  }

  const ai = getClientOrThrow();
  ensureOnline();

  try {
    const response = await generateTextWithModelPriority(ai, {
      contents: JSON.stringify({
        titulo: rawTitle,
        conteudo: rawContent,
        fonte: sourceLabel,
        projeto: projectName,
      }),
      config: {
        systemInstruction:
          'Você é um assistente de síntese do Anotaí (em português do Brasil, tom objetivo, claro e ZERO emojis). ' +
          'Destile a nota/registro em até 3 tópicos-chave curtos e diretos que capturem a essência do texto, sem inventar informações. ' +
          'Além disso, identifique eventuais próximas ações concretas presentes no conteúdo e sugira até 4 tarefas acionáveis (com título curto começando por verbo no infinitivo e motivo breve). ' +
          'Se o texto for apenas conceitual ou de referência sem ações claras, retorne suggestedTasks como lista vazia [].',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            keyPoints: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Até 3 tópicos-chave objetivos resumindo a nota, sem emojis',
            },
            suggestedTasks: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: {
                    type: Type.STRING,
                    description: 'Título curto e acionável da tarefa',
                  },
                  reason: {
                    type: Type.STRING,
                    description: 'Breve contexto ou por que surgiu dessa nota',
                  },
                },
                required: ['title', 'reason'],
              },
              description: 'Lista opcional de até 4 tarefas acionáveis sugeridas a partir do texto',
            },
          },
          required: ['keyPoints', 'suggestedTasks'],
        },
      },
    });

    const parsed = parseGeminiJson<{
      keyPoints?: unknown[];
      suggestedTasks?: unknown[];
    }>(response.text);

    const keyPoints = (Array.isArray(parsed.keyPoints) ? parsed.keyPoints : [])
      .filter((x): x is string => typeof x === 'string')
      .map((x) => cleanStr(x, 240))
      .filter(Boolean)
      .slice(0, 3);

    const suggestedTasks = (Array.isArray(parsed.suggestedTasks) ? parsed.suggestedTasks : [])
      .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object')
      .map((x) => ({
        title: cleanStr(x.title, 160),
        reason: cleanStr(x.reason, 220),
      }))
      .filter((x) => x.title.length > 0)
      .slice(0, 4);

    return { keyPoints, suggestedTasks };
  } catch (err) {
    throw mapGeminiClientError(err);
  }
}
export type VoiceCapturedKind = 'tarefa' | 'compra' | 'gasto' | 'nota';

export interface VoiceCapturedItem {
  kind: VoiceCapturedKind;
  title: string;
  content: string;
  scheduledDate: string | null;
  scheduledTime: string | null;
  amount: number | null;
}

export interface VoiceCaptureParseResult {
  transcript: string;
  items: VoiceCapturedItem[];
}

const VALID_VOICE_KINDS = new Set<VoiceCapturedKind>(['tarefa', 'compra', 'gasto', 'nota']);
const YMD_RX = /^\d{4}-\d{2}-\d{2}$/;
const HM_RX = /^\d{2}:\d{2}$/;

export function normalizeVoiceCapturedItems(rawItems: unknown): VoiceCapturedItem[] {
  if (!Array.isArray(rawItems)) return [];
  const results: VoiceCapturedItem[] = [];
  for (const raw of rawItems.slice(0, 12)) {
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    const rawKind = cleanStr(obj.kind, 20).toLowerCase() as VoiceCapturedKind;
    const kind: VoiceCapturedKind = VALID_VOICE_KINDS.has(rawKind) ? rawKind : 'nota';
    const title = cleanStr(obj.title, 180);
    if (!title) continue;
    const content = cleanStr(obj.content, 600);
    const rawDate = typeof obj.scheduledDate === 'string' ? obj.scheduledDate.trim() : '';
    const scheduledDate = YMD_RX.test(rawDate) ? rawDate : null;
    const rawTime = typeof obj.scheduledTime === 'string' ? obj.scheduledTime.trim() : '';
    const scheduledTime = HM_RX.test(rawTime) ? rawTime : null;

    let amount: number | null = null;
    if (typeof obj.amount === 'number' && Number.isFinite(obj.amount) && obj.amount > 0) {
      amount = Math.round(obj.amount * 100) / 100;
    } else if (typeof obj.amount === 'string') {
      const cleaned = obj.amount.replace(/[^\d.,]/g, '');
      const normalized = cleaned.includes(',')
        ? cleaned.replace(/\./g, '').replace(',', '.')
        : cleaned;
      const parsedNum = Number(normalized);
      if (Number.isFinite(parsedNum) && parsedNum > 0) {
        amount = Math.round(parsedNum * 100) / 100;
      }
    }

    results.push({
      kind,
      title,
      content,
      scheduledDate: kind === 'tarefa' || kind === 'gasto' ? scheduledDate : null,
      scheduledTime: kind === 'tarefa' ? scheduledTime : null,
      amount: kind === 'gasto' ? amount : null,
    });
  }
  return results;
}

export async function requestAiParseVoiceCapture(payload: {
  audioBase64: string;
  mimeType: string;
  todayYmd: string;
  weekdayLabel?: string;
}): Promise<VoiceCaptureParseResult> {
  if (!payload.audioBase64 || !payload.mimeType) {
    throw new Error('Nenhum áudio foi capturado para análise.');
  }
  const ai = getClientOrThrow();
  ensureOnline();

  const todayYmd = YMD_RX.test(payload.todayYmd) ? payload.todayYmd : new Date().toISOString().slice(0, 10);
  const weekday = cleanStr(payload.weekdayLabel || '', 40);

  try {
    const response = await generateTextWithModelPriority(ai, {
      contents: [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType: payload.mimeType,
                data: payload.audioBase64,
              },
            },
            {
              text:
                `Data local atual: ${todayYmd}${weekday ? ` (${weekday})` : ''}.\n` +
                'Transcreva exatamente o que foi falado em português do Brasil e extraia cada intenção separada em items.',
            },
          ],
        },
      ],
      config: {
        systemInstruction:
          'Você é o extrator de voz do aplicativo Anotaí (português do Brasil, ZERO emojis). ' +
          'Transcreva o áudio com fidelidade em "transcript" e divida a fala em itens estruturados em "items", classificando cada um em:\n' +
          '- "tarefa": ação, lembrete, compromisso ou conta a pagar no futuro (resolva expressões relativas como "hoje", "amanhã", "segunda" em YYYY-MM-DD usando a data local fornecida; extraia horário em HH:mm se citado).\n' +
          '- "compra": produto ou item para Lista de Compras (título limpo e curto, ex.: "Café", "Leite integral").\n' +
          '- "gasto": despesa JÁ realizada com valor em reais (extraia o número positivo em "amount", ex.: 45.00; título curto do gasto, ex.: "Almoço"; se não houver data, use a data de hoje).\n' +
          '- "nota": ideia, observação, reflexão ou informação solta que não seja tarefa, compra nem gasto.\n' +
          'Não invente itens nem valores que não estejam no áudio. Retorne JSON válido.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            transcript: {
              type: Type.STRING,
              description: 'Transcrição fiel em português do que foi falado no áudio.',
            },
            items: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  kind: {
                    type: Type.STRING,
                    description: 'Um de: tarefa, compra, gasto, nota',
                  },
                  title: {
                    type: Type.STRING,
                    description: 'Título curto, limpo e direto do item (sem emojis).',
                  },
                  content: {
                    type: Type.STRING,
                    description: 'Detalhe complementar opcional ou string vazia.',
                  },
                  scheduledDate: {
                    type: Type.STRING,
                    description: 'Data no formato YYYY-MM-DD se aplicável, ou string vazia.',
                  },
                  scheduledTime: {
                    type: Type.STRING,
                    description: 'Horário HH:mm se mencionado, ou string vazia.',
                  },
                  amount: {
                    type: Type.NUMBER,
                    description: 'Valor em reais (> 0) quando kind for "gasto", ou 0 caso contrário.',
                  },
                },
                required: ['kind', 'title', 'content', 'scheduledDate', 'scheduledTime', 'amount'],
              },
            },
          },
          required: ['transcript', 'items'],
        },
      },
    });

    const parsed = parseGeminiJson<{ transcript?: unknown; items?: unknown }>(response.text);
    const transcript = cleanStr(parsed.transcript, 1500);
    const items = normalizeVoiceCapturedItems(parsed.items);

    if (!transcript && items.length === 0) {
      throw new Error('Não consegui entender nenhuma frase no áudio. Tente falar mais perto do microfone.');
    }

    return {
      transcript,
      items: items.length > 0 ? items : [{
        kind: 'nota',
        title: transcript.slice(0, 100),
        content: transcript,
        scheduledDate: null,
        scheduledTime: null,
        amount: null,
      }],
    };
  } catch (err) {
    throw mapGeminiClientError(err);
  }
}

export interface VoiceConversationTurnResult {
  transcript: string;
  reply: string;
}

export async function requestAiVoiceConversationTurn(payload: {
  audioBase64: string;
  mimeType: string;
  todayYmd: string;
  history: AiChatTurn[];
  contextSummary: {
    scopeLabel: string;
    tasksToday: Array<{ title: string; time?: string | null; status?: string }>;
    habitsToday: Array<{ name: string; done: boolean }>;
    projects: Array<{ name: string; status: string; nextAction?: string }>;
    financeSummary?: {
      monthLabel: string;
      income: number;
      expenses: number;
      pendingInboxCount: number;
      pendingInboxTotal: number;
      recentExpenses: Array<{ desc: string; amount: number; date: string }>;
    } | null;
    notes: SanitizedAiRecord[];
  };
}): Promise<VoiceConversationTurnResult> {
  assertNoBlockedRecords(
    payload.contextSummary.notes,
    'Bloqueio de privacidade: registros marcados como Sensível ou trancados nunca podem ser enviados à IA.'
  );
  if (!payload.audioBase64 || !payload.mimeType) {
    throw new Error('Nenhum áudio foi capturado.');
  }

  const ai = getClientOrThrow();
  ensureOnline();

  const safeNotes = normalizeRecords(payload.contextSummary.notes)
    .slice(0, 35)
    .map((r) => ({
      titulo: r.title,
      tipo: r.recordTypeLabel || r.recordType,
      status: r.status,
      data: r.scheduledDate || r.updatedAt?.slice(0, 10),
      conteudo: r.content.slice(0, 350),
    }));

  const safeHistory = (payload.history ?? [])
    .slice(-10)
    .map((h) => ({
      papel: h.role === 'assistant' ? 'assistente' : 'usuario',
      texto: cleanStr(h.text, 500),
    }))
    .filter((h) => h.texto.length > 0);

  const contextJson = JSON.stringify({
    dataAtual: payload.todayYmd,
    escopo: cleanStr(payload.contextSummary.scopeLabel, 120),
    historicoConversa: safeHistory,
    tarefasHoje: payload.contextSummary.tasksToday.slice(0, 20),
    habitosHoje: payload.contextSummary.habitsToday.slice(0, 15),
    projetosAtivos: payload.contextSummary.projects.slice(0, 15),
    resumoFinanceiro: payload.contextSummary.financeSummary ?? null,
    notasPermitidas: safeNotes,
  });

  try {
    const response = await generateTextWithModelPriority(ai, {
      contents: [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType: payload.mimeType,
                data: payload.audioBase64,
              },
            },
            {
              text:
                `Contexto atual do usuário no Anotaí:\n${contextJson}\n\n` +
                'Transcreva o que o usuário acabou de falar e responda de forma natural para ser lida em voz alta.',
            },
          ],
        },
      ],
      config: {
        systemInstruction:
          'Você é o assistente de voz do aplicativo pessoal Anotaí, conversando em português do Brasil. ' +
          'Seu tom é calmo, direto, prestativo e natural — como uma conversa falada curta e objetiva. ' +
          'REGRAS PARA RESPOSTA EM VOZ: ' +
          '1) Responda em texto corrido puro (SEM markdown, SEM asteriscos, SEM listas com traços, SEM emojis, SEM URLs). ' +
          '2) Seja conciso: normalmente 1 a 4 frases curtas fáceis de ouvir. ' +
          '3) Baseie-se exclusivamente nos dados fornecidos em tarefasHoje, habitosHoje, projetosAtivos, resumoFinanceiro e notasPermitidas. Nunca invente valores, tarefas ou fatos. ' +
          '4) Registros Sensíveis nunca são enviados para você; não especule sobre eles. ' +
          '5) Se a fala estiver inaudível ou vazia, peça educadamente para repetir.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            transcript: {
              type: Type.STRING,
              description: 'Transcrição fiel em português do áudio do usuário.',
            },
            reply: {
              type: Type.STRING,
              description: 'Resposta conversacional em português puro (sem markdown nem emojis), pronta para leitura em voz alta.',
            },
          },
          required: ['transcript', 'reply'],
        },
      },
    });

    const parsed = parseGeminiJson<{ transcript?: unknown; reply?: unknown }>(response.text);
    const transcript = cleanStr(parsed.transcript, 1200);
    const reply = cleanStr(parsed.reply, 1200);

    if (!reply) {
      throw new Error('Não consegui formular uma resposta agora. Pode repetir?');
    }

    return {
      transcript: transcript || '(Áudio enviado)',
      reply,
    };
  } catch (err) {
    throw mapGeminiClientError(err);
  }
}

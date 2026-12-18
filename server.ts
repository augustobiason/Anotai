import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const TEXT_MODEL = 'gemini-4-hydrogen';
const EMBEDDING_MODEL = 'gemini-embedding-2';
const MAX_RECORDS_PER_REQUEST = 80;
const MAX_TEXT_CHARS = 1200;

interface IncomingRecord {
  id: string;
  title: string;
  content: string;
  recordType: string;
  recordTypeLabel?: string;
  status?: string;
  epistemicType?: string;
  epistemicLabel?: string;
  privacyLevel?: string;
  isLocked?: boolean;
  areaIds?: string[];
  projectId?: string | null;
  frontName?: string | null;
  tags?: string[];
  sourceLabel?: string;
  sourceUrl?: string;
  scheduledDate?: string | null;
  updatedAt?: string;
}

// Shared server-side Gemini SDK client (API key never exposed to client)
function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Lightweight in-memory per-IP rate limiter for /api/ai/*
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 40;

function aiRateLimit(req: Request, res: Response, next: NextFunction): void {
  const ip = req.ip || req.socket.remoteAddress || 'local';
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    next();
    return;
  }
  if (bucket.count >= RATE_LIMIT_MAX) {
    res.status(429).json({
      error: 'Muitas solicitações de IA em pouco tempo. Aguarde alguns segundos e tente novamente.',
    });
    return;
  }
  bucket.count += 1;
  next();
}

// Server-side double privacy guard: reject any payload containing Sensível or locked records
function containsBlockedRecord(records: unknown[]): boolean {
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

function cleanStr(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function normalizeRecords(raw: unknown): IncomingRecord[] {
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

function cosineSimilarity(a: number[], b: number[]): number {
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
  return denom ? dot / denom : 0;
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const statusRaw =
    err && typeof err === 'object' && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : 500;
  const rawMessage = err instanceof Error ? err.message : '';
  if (statusRaw === 429 || /quota|rate/i.test(rawMessage)) {
    return {
      status: 429,
      message: 'Limite temporário da API Gemini atingido. Tente novamente em instantes.',
    };
  }
  if (statusRaw === 401 || statusRaw === 403 || /api key|permission/i.test(rawMessage)) {
    return {
      status: 503,
      message: 'Não foi possível autenticar com a API Gemini. Verifique a chave GEMINI_API_KEY no servidor.',
    };
  }
  if (statusRaw === 503 || /unavailable|overloaded/i.test(rawMessage)) {
    return {
      status: 503,
      message: 'O serviço Gemini está temporariamente sobrecarregado. Tente novamente em alguns segundos; os recursos locais seguem funcionando.',
    };
  }
  return {
    status: statusRaw >= 400 && statusRaw < 600 ? statusRaw : 502,
    message: 'A camada de IA não pôde concluir a análise agora. Os recursos locais seguem funcionando normalmente.',
  };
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

// Short-lived in-memory embedding cache keyed by `${record.id}:${record.updatedAt}`
const embeddingCache = new Map<string, number[]>();
const MAX_EMBED_CACHE = 400;

function cacheEmbedding(key: string, vector: number[]): void {
  if (embeddingCache.size >= MAX_EMBED_CACHE) {
    const firstKey = embeddingCache.keys().next().value;
    if (firstKey) embeddingCache.delete(firstKey);
  }
  embeddingCache.set(key, vector);
}

const VALID_TRIAGE_TYPES = new Set([
  'tarefa',
  'acao',
  'ideia',
  'nota',
  'referencia',
  'decisao',
  'oportunidade',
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
const VALID_RADAR_CATEGORIES = new Set([
  'conexao',
  'lacuna',
  'pauta',
  'oportunidade',
  'manutencao',
  'proximo_passo',
]);
const VALID_RADAR_PRIORITIES = new Set(['alta', 'media', 'baixa']);
const VALID_RADAR_EPISTEMIC = new Set(['fato', 'interpretacao', 'hipotese', 'proposta']);
const VALID_DRAFT_KINDS = new Set(['nota', 'tarefa', 'referencia', 'acao', 'decisao', 'oportunidade', 'ideia']);
const VALID_CONVERT_TYPES = new Set(['tarefa', 'acao', 'ideia', 'nota', 'referencia', 'decisao', 'oportunidade']);

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/ai/status', (_req, res) => {
    const configured = Boolean(getAiClient());
    res.json({
      configured,
      textModel: TEXT_MODEL,
      embeddingModel: EMBEDDING_MODEL,
    });
  });

  // 1. Smart triage suggestion for an inbox / knowledge record
  app.post('/api/ai/classify', aiRateLimit, async (req, res) => {
    const body = req.body as Record<string, unknown> | null;
    if (!body || typeof body !== 'object' || !body.record || typeof body.record !== 'object') {
      res.status(400).json({ error: 'Registro inválido para sugestão de triagem.' });
      return;
    }
    if (containsBlockedRecord([body.record])) {
      res.status(403).json({
        error: 'Bloqueio de privacidade: registros marcados como Sensível ou trancados não podem ser enviados à IA.',
      });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'A chave GEMINI_API_KEY não está configurada no servidor. Configure-a em Secrets ou utilize as regras locais de triagem.',
      });
      return;
    }

    const [record] = normalizeRecords([body.record]);
    if (!record) {
      res.status(400).json({ error: 'Registro vazio ou sem identificador.' });
      return;
    }

    const areas = Array.isArray(body.areas)
      ? body.areas
          .slice(0, 30)
          .filter((a): a is Record<string, unknown> => Boolean(a) && typeof a === 'object')
          .map((a) => ({
            id: cleanStr(a.id, 60),
            name: cleanStr(a.name, 100),
            description: cleanStr(a.description, 160),
          }))
      : [];
    const projects = Array.isArray(body.projects)
      ? body.projects
          .slice(0, 30)
          .filter((p): p is Record<string, unknown> => Boolean(p) && typeof p === 'object')
          .map((p) => ({
            id: cleanStr(p.id, 60),
            name: cleanStr(p.name, 100),
            fronts: Array.isArray(p.fronts)
              ? p.fronts.filter((f): f is string => typeof f === 'string').slice(0, 10)
              : [],
            requiresEpistemicTag: Boolean(p.requiresEpistemicTag),
          }))
      : [];

    const validAreaIds = new Set(areas.map((a) => a.id));
    const projectMap = new Map(projects.map((p) => [p.id, p]));

    try {
      const response = await withTransientRetry(() =>
        ai.models.generateContent({
        model: TEXT_MODEL,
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
                description: 'Um de: acao, ideia, nota, referencia, decisao, oportunidade, compromisso',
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
      }));

      const parsed = JSON.parse(response.text || '{}') as Record<string, unknown>;
      const rawType = cleanStr(parsed.recordType, 32);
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

      res.json({
        recordType: VALID_TRIAGE_TYPES.has(rawType) ? rawType : 'nota',
        areaId,
        projectId,
        frontName,
        epistemicType: VALID_EPISTEMIC.has(rawEpistemic) ? rawEpistemic : 'nao_definido',
        tags: Array.isArray(parsed.tags)
          ? parsed.tags
              .filter((t): t is string => typeof t === 'string')
              .map((t) => cleanStr(t, 36))
              .filter(Boolean)
              .slice(0, 4)
          : [],
        summary: cleanStr(parsed.summary, 240),
        justification: cleanStr(parsed.justification, 420),
      });
    } catch (err) {
      const mapped = formatGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // 2. Contextual / semantic search via gemini-embedding-2
  app.post('/api/ai/search', aiRateLimit, async (req, res) => {
    const body = req.body as Record<string, unknown> | null;
    const query = cleanStr(body?.query, 280);
    if (!query || query.length < 2) {
      res.status(400).json({ error: 'Digite ao menos 2 caracteres para a busca contextual.' });
      return;
    }
    if (!Array.isArray(body?.records)) {
      res.status(400).json({ error: 'Lista de registros inválida.' });
      return;
    }
    if (containsBlockedRecord(body.records)) {
      res.status(403).json({
        error: 'Bloqueio de privacidade: registros marcados como Sensível ou trancados não podem ser indexados pela IA.',
      });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'A chave GEMINI_API_KEY não está configurada no servidor. Use a busca textual offline ou configure a chave em Secrets.',
      });
      return;
    }

    const records = normalizeRecords(body.records).slice(0, 60);
    const limit = Math.max(1, Math.min(20, Number(body?.limit) || 10));
    if (records.length === 0) {
      res.json({ matches: [] });
      return;
    }

    try {
      const missing: Array<{ record: IncomingRecord; cacheKey: string; text: string }> = [];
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
          missing.push({ record: rec, cacheKey, text });
        }
      }

      const queryEmbedRes = await ai.models.embedContent({
        model: EMBEDDING_MODEL,
        contents: [query],
      });
      const queryVec = queryEmbedRes.embeddings?.[0]?.values ?? [];
      if (queryVec.length === 0) {
        res.status(502).json({ error: 'Não foi possível gerar o vetor da consulta.' });
        return;
      }

      // Batch missing document embeddings (up to 20 per call)
      for (let i = 0; i < missing.length; i += 20) {
        const batch = missing.slice(i, i + 20);
        const batchRes = await ai.models.embedContent({
          model: EMBEDDING_MODEL,
          contents: batch.map((b) => b.text),
        });
        const vectors = batchRes.embeddings ?? [];
        for (let j = 0; j < batch.length; j += 1) {
          const vec = vectors[j]?.values;
          if (vec && vec.length > 0) {
            cacheEmbedding(batch[j].cacheKey, vec);
          }
        }
      }

      const scored = records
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
          tier: x.score >= 0.72 ? 'Alta' : x.score >= 0.56 ? 'Média' : 'Relacionada',
        }));

      res.json({ matches: scored });
    } catch (err) {
      const mapped = formatGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // 3. Cross-cutting contextual assistant with strict epistemic separation & 4 autonomy levels
  app.post('/api/ai/assist', aiRateLimit, async (req, res) => {
    const body = req.body as Record<string, unknown> | null;
    const question = cleanStr(body?.question, 1200);
    if (!question) {
      res.status(400).json({ error: 'Escreva uma pergunta ou pedido para o assistente.' });
      return;
    }
    if (!Array.isArray(body?.records)) {
      res.status(400).json({ error: 'Base de contexto inválida.' });
      return;
    }
    if (containsBlockedRecord(body.records)) {
      res.status(403).json({
        error: 'Bloqueio de privacidade: registros marcados como Sensível ou trancados não podem ser enviados ao assistente.',
      });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'A chave GEMINI_API_KEY não está configurada no servidor. Configure-a em Secrets para consultar o assistente Gemini.',
      });
      return;
    }

    const autonomyRaw = Number(body?.autonomyLevel);
    const autonomyLevel =
      autonomyRaw === 1 || autonomyRaw === 2 || autonomyRaw === 3 || autonomyRaw === 4
        ? autonomyRaw
        : 2;
    const scopeLabel = cleanStr(body?.scopeLabel, 120) || 'Toda a base permitida';
    const records = normalizeRecords(body.records).slice(0, 60);
    const validRecordIds = new Set(records.map((r) => r.id));

    const areas = Array.isArray(body?.areas)
      ? body.areas
          .slice(0, 30)
          .filter((a): a is Record<string, unknown> => Boolean(a) && typeof a === 'object')
          .map((a) => ({ id: cleanStr(a.id, 60), name: cleanStr(a.name, 100) }))
      : [];
    const validAreaIds = new Set(areas.map((a) => a.id));

    const projects = Array.isArray(body?.projects)
      ? body.projects
          .slice(0, 30)
          .filter((p): p is Record<string, unknown> => Boolean(p) && typeof p === 'object')
          .map((p) => ({
            id: cleanStr(p.id, 60),
            name: cleanStr(p.name, 100),
            fronts: Array.isArray(p.fronts)
              ? p.fronts.filter((f): f is string => typeof f === 'string').slice(0, 10)
              : [],
            nextAction: cleanStr(p.nextAction, 180),
            status: cleanStr(p.status, 30),
          }))
      : [];
    const projectMap = new Map(projects.map((p) => [p.id, p]));

    const objectives = Array.isArray(body?.objectives)
      ? body.objectives
          .slice(0, 20)
          .filter((o): o is Record<string, unknown> => Boolean(o) && typeof o === 'object')
          .map((o) => ({
            id: cleanStr(o.id, 60),
            title: cleanStr(o.title, 160),
            horizon: cleanStr(o.horizon, 30),
            status: cleanStr(o.status, 30),
          }))
      : [];

    const history = Array.isArray(body?.history)
      ? body.history
          .slice(-8)
          .filter((h): h is Record<string, unknown> => Boolean(h) && typeof h === 'object')
          .map((h) => ({
            role: h.role === 'assistant' ? 'assistant' : 'user',
            text: cleanStr(h.text, 500),
          }))
          .filter((h) => h.text.length > 0)
      : [];

    const autonomyRules: Record<number, string> = {
      1: 'Nível 1 (Leitura e consulta): responda e resuma com base nos registros citados. Retorne suggestions como lista curta vazia ou apenas perguntas de esclarecimento, e draftActions SEMPRE vazio [].',
      2: 'Nível 2 (Sugestão com justificativa): responda e apresente sugestões justificadas em suggestions. Retorne draftActions SEMPRE vazio [].',
      3: 'Nível 3 (Preparação assistida): além da resposta, você pode preparar até 2 rascunhos objetivos em draftActions para o usuário revisar e aprovar antes de salvar.',
      4: 'Nível 4 (Execução autorizada mediante confirmação): você pode preparar até 3 ações concretas prontas em draftActions para execução após confirmação explícita do usuário.',
    };

    try {
      const response = await withTransientRetry(() =>
        ai.models.generateContent({
        model: TEXT_MODEL,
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
                      description: 'Um de: nota, acao, decisao, oportunidade, ideia',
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
      }));

      const parsed = JSON.parse(response.text || '{}') as Record<string, unknown>;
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
            kind: VALID_DRAFT_KINDS.has(kind) ? kind : 'nota',
            title: cleanStr(d.title, 140),
            content: cleanStr(d.content, 900),
            areaId:
              typeof d.areaId === 'string' && validAreaIds.has(d.areaId) ? d.areaId : null,
            projectId: pid,
            frontName: fn,
            epistemicType: VALID_EPISTEMIC.has(ep) ? ep : 'nao_definido',
            justification: cleanStr(d.justification, 280),
          };
        })
        .filter((d) => d.title.length > 0)
        .slice(0, maxDrafts);

      res.json({
        summary: cleanStr(parsed.summary, 900),
        facts,
        interpretations: cleanList(parsed.interpretations, 6),
        hypotheses: cleanList(parsed.hypotheses, 6),
        suggestions: autonomyLevel === 1 ? [] : cleanList(parsed.suggestions, 6),
        draftActions,
      });
    } catch (err) {
      const mapped = formatGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // 4. Proactive Radar suggestions grounded strictly in permitted local records
  app.post('/api/ai/radar', aiRateLimit, async (req, res) => {
    const body = req.body as Record<string, unknown> | null;
    if (!body || !Array.isArray(body.records)) {
      res.status(400).json({ error: 'Base inválida para análise do Radar.' });
      return;
    }
    if (containsBlockedRecord(body.records)) {
      res.status(403).json({
        error: 'Bloqueio de privacidade: registros marcados como Sensível ou trancados não podem ser analisados pelo Radar de IA.',
      });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'A chave GEMINI_API_KEY não está configurada no servidor. Use "Verificar sinais locais" offline ou configure a chave em Secrets.',
      });
      return;
    }

    const records = normalizeRecords(body.records).slice(0, 60);
    const validRecordIds = new Set(records.map((r) => r.id));
    const areas = Array.isArray(body.areas)
      ? body.areas
          .slice(0, 30)
          .filter((a): a is Record<string, unknown> => Boolean(a) && typeof a === 'object')
          .map((a) => ({ id: cleanStr(a.id, 60), name: cleanStr(a.name, 100) }))
      : [];
    const validAreaIds = new Set(areas.map((a) => a.id));
    const projects = Array.isArray(body.projects)
      ? body.projects
          .slice(0, 30)
          .filter((p): p is Record<string, unknown> => Boolean(p) && typeof p === 'object')
          .map((p) => ({
            id: cleanStr(p.id, 60),
            name: cleanStr(p.name, 100),
            status: cleanStr(p.status, 30),
            nextAction: cleanStr(p.nextAction, 180),
            requiresEpistemicTag: Boolean(p.requiresEpistemicTag),
          }))
      : [];
    const validProjectIds = new Set(projects.map((p) => p.id));
    const existingTitles = Array.isArray(body.existingTitles)
      ? body.existingTitles
          .filter((t): t is string => typeof t === 'string')
          .map((t) => cleanStr(t, 140))
          .slice(0, 40)
      : [];

    try {
      const response = await withTransientRetry(() =>
        ai.models.generateContent({
        model: TEXT_MODEL,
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
                      description: 'Um de: conexao, lacuna, pauta, oportunidade, manutencao, proximo_passo',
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
                      description: 'Um de: acao, ideia, nota, referencia, decisao, oportunidade',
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
      }));

      const parsed = JSON.parse(response.text || '{}') as Record<string, unknown>;
      const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
      const items = rawItems
        .filter((it): it is Record<string, unknown> => Boolean(it) && typeof it === 'object')
        .map((it) => {
          const cat = cleanStr(it.category, 24);
          const prio = cleanStr(it.priority, 16);
          const ep = cleanStr(it.epistemicType, 24);
          const sugType = cleanStr(it.suggestedRecordType, 24);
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
            suggestedRecordType: VALID_CONVERT_TYPES.has(sugType) ? sugType : 'ideia',
          };
        })
        .filter((it) => it.title.length > 0 && it.summary.length > 0)
        .slice(0, 5);

      res.json({ items });
    } catch (err) {
      const mapped = formatGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // 5. Optional AI draft for weekly / monthly reviews (strictly blocks Sensível)
  app.post('/api/ai/review-draft', aiRateLimit, async (req, res) => {
    const body = req.body as Record<string, unknown> | null;
    if (!body || !Array.isArray(body.records)) {
      res.status(400).json({ error: 'Contexto inválido para rascunho de revisão.' });
      return;
    }
    if (containsBlockedRecord(body.records)) {
      res.status(403).json({
        error: 'Bloqueio de privacidade: registros marcados como Sensível ou trancados não podem ser enviados à IA.',
      });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'A chave GEMINI_API_KEY não está configurada no servidor. Preencha sua revisão manualmente ou configure a chave em Secrets.',
      });
      return;
    }

    const periodType = body.periodType === 'mensal' ? 'mensal' : 'semanal';
    const periodLabel = cleanStr(body.periodLabel, 80) || (periodType === 'mensal' ? 'Mês atual' : 'Semana atual');
    const records = normalizeRecords(body.records).slice(0, 60);
    const metrics = body.metrics && typeof body.metrics === 'object' ? body.metrics : {};
    const objectives = Array.isArray(body.objectives)
      ? body.objectives
          .slice(0, 15)
          .filter((o): o is Record<string, unknown> => Boolean(o) && typeof o === 'object')
          .map((o) => ({
            title: cleanStr(o.title, 140),
            progress: typeof o.progress === 'number' ? Math.round(o.progress) : 0,
            status: cleanStr(o.status, 30),
          }))
      : [];

    try {
      const response = await withTransientRetry(() =>
        ai.models.generateContent({
          model: TEXT_MODEL,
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
        })
      );

      const parsed = JSON.parse(response.text || '{}') as Record<string, unknown>;
      res.json({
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
      });
    } catch (err) {
      const mapped = formatGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // 6. Financeiro: Quick Entry AI parsing
  app.post('/api/gemini/quick-entry', aiRateLimit, async (req, res) => {
    const body = req.body as Record<string, unknown> | null;
    const text = cleanStr(body?.text, 4000);
    if (!body || !text) {
      res.status(400).json({ error: 'Informe um texto descrevendo os lançamentos.' });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'A chave GEMINI_API_KEY não está configurada no servidor. Configure-a em Secrets ou importe via arquivo/extrato.',
      });
      return;
    }

    const today = /^\d{4}-\d{2}-\d{2}$/.test(String(body.today || ''))
      ? String(body.today)
      : new Date().toISOString().slice(0, 10);
    const yesterday = /^\d{4}-\d{2}-\d{2}$/.test(String(body.yesterday || ''))
      ? String(body.yesterday)
      : today;
    const banks = Array.isArray(body.banks)
      ? body.banks.filter((b): b is string => typeof b === 'string').slice(0, 30)
      : [];
    const catsOut = Array.isArray(body.catsOut)
      ? body.catsOut.filter((c): c is string => typeof c === 'string').slice(0, 50)
      : [];
    const catsIn = Array.isArray(body.catsIn)
      ? body.catsIn.filter((c): c is string => typeof c === 'string').slice(0, 30)
      : [];
    const catsNeutral = Array.isArray(body.catsNeutral)
      ? body.catsNeutral.filter((c): c is string => typeof c === 'string').slice(0, 30)
      : [];

    try {
      const response = await withTransientRetry(() =>
        ai.models.generateContent({
          model: TEXT_MODEL,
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
        })
      );

      const parsed = JSON.parse(response.text || '{}') as { items?: unknown[] };
      const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
      const validMods = new Set(['Crédito', 'Débito', 'Dinheiro', 'Pix', 'Benefício']);
      const items = rawItems
        .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object')
        .slice(0, 25)
        .map((it) => {
          const tipo =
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

      res.json({ items });
    } catch (err) {
      const mapped = formatGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // 7. Financeiro: Contextual Financial Assistant Chat
  app.post('/api/gemini/chat', aiRateLimit, async (req, res) => {
    const body = req.body as Record<string, unknown> | null;
    if (!body || !Array.isArray(body.history) || body.history.length === 0) {
      res.status(400).json({ error: 'Histórico da conversa inválido.' });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'A chave GEMINI_API_KEY não está configurada no servidor. Configure-a em Secrets para usar o assistente.',
      });
      return;
    }

    const financialContext =
      typeof body.financialContext === 'string' ? body.financialContext.slice(0, 24000) : '';
    const history = body.history
      .slice(-16)
      .filter((m): m is Record<string, unknown> => Boolean(m) && typeof m === 'object')
      .map((m) => ({
        role: m.role === 'model' ? ('model' as const) : ('user' as const),
        text: cleanStr(m.text, 4000),
      }))
      .filter((m) => m.text.length > 0);

    if (history.length === 0) {
      res.status(400).json({ error: 'Envie uma pergunta válida.' });
      return;
    }

    try {
      const response = await withTransientRetry(() =>
        ai.models.generateContent({
          model: TEXT_MODEL,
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
        })
      );

      res.json({ text: (response.text || '').trim() });
    } catch (err) {
      const mapped = formatGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // 8. Financeiro: Batch transaction categorization with Gemini
  app.post('/api/gemini/categorize-transactions', aiRateLimit, async (req, res) => {
    const body = req.body as Record<string, unknown> | null;
    if (!body || !Array.isArray(body.items) || body.items.length === 0) {
      res.status(400).json({ error: 'Envie os lançamentos para categorização.' });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'A chave GEMINI_API_KEY não está configurada no servidor. Cadastre sua chave nas Configurações.',
      });
      return;
    }

    const items = body.items
      .slice(0, 40)
      .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object')
      .map((it) => ({
        id: cleanStr(it.id, 80),
        desc: cleanStr(it.desc, 220),
        bank: cleanStr(it.bank, 60),
        val: Number.isFinite(Number(it.val)) ? Number(it.val) : -1,
        mod: cleanStr(it.mod, 40),
      }))
      .filter((it) => it.id && it.desc);

    if (items.length === 0) {
      res.json({ suggestions: [] });
      return;
    }

    const catsOut = Array.isArray(body.catsOut)
      ? body.catsOut.filter((c): c is string => typeof c === 'string').slice(0, 60)
      : [];
    const catsIn = Array.isArray(body.catsIn)
      ? body.catsIn.filter((c): c is string => typeof c === 'string').slice(0, 40)
      : [];
    const catsNeutral = Array.isArray(body.catsNeutral)
      ? body.catsNeutral.filter((c): c is string => typeof c === 'string').slice(0, 40)
      : [];

    try {
      const response = await withTransientRetry(() =>
        ai.models.generateContent({
          model: TEXT_MODEL,
          contents: JSON.stringify({
            lancamentos: items.map((it) => ({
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
              'Analise a descrição, banco, modalidade e fluxo de cada lançamento e escolha EXATAMENTE UMA categoria entre as listas fornecidas. ' +
              'Para fluxo="saida", priorize categoriasSaida (ou categoriasNeutras). ' +
              'Para fluxo="entrada", priorize categoriasEntrada (ou categoriasNeutras). ' +
              'Se não houver pista suficiente, retorne string vazia "". Nunca invente categorias fora das listas.',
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
                      id: { type: Type.STRING },
                      cat: { type: Type.STRING },
                    },
                    required: ['id', 'cat'],
                  },
                },
              },
              required: ['suggestions'],
            },
          },
        })
      );

      const parsed = JSON.parse(response.text || '{}') as { suggestions?: unknown[] };
      const suggestions = (Array.isArray(parsed.suggestions) ? parsed.suggestions : [])
        .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object')
        .map((x) => ({
          id: cleanStr(x.id, 80),
          cat: cleanStr(x.cat, 80),
        }))
        .filter((x) => x.id && x.cat);

      res.json({ suggestions });
    } catch (err) {
      const mapped = formatGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.post('/api/ai/distill', aiRateLimit, async (req, res) => {
    const body = req.body as Record<string, unknown> | null;
    if (!body || typeof body !== 'object' || !body.record || typeof body.record !== 'object') {
      res.status(400).json({ error: 'Registro inválido para destilação.' });
      return;
    }
    if (containsBlockedRecord([body.record])) {
      res.status(403).json({
        error: 'Bloqueio de privacidade: registros marcados como Sensível ou trancados não podem ser enviados à IA.',
      });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error: 'A chave GEMINI_API_KEY não está configurada no servidor.',
      });
      return;
    }

    const rawRec = body.record as Record<string, unknown>;
    const rawTitle = cleanStr(rawRec.title, 220);
    const rawContent = cleanStr(rawRec.content, 6000);
    const sourceLabel = cleanStr(rawRec.sourceLabel, 120);
    const projectName = cleanStr(body.projectName, 120);

    if (!rawTitle && !rawContent) {
      res.status(400).json({ error: 'Adicione título ou conteúdo na nota antes de destilar.' });
      return;
    }

    try {
      const response = await withTransientRetry(() =>
        ai.models.generateContent({
          model: TEXT_MODEL,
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
                },
                suggestedTasks: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      title: { type: Type.STRING },
                      reason: { type: Type.STRING },
                    },
                    required: ['title', 'reason'],
                  },
                },
              },
              required: ['keyPoints', 'suggestedTasks'],
            },
          },
        })
      );

      const parsed = JSON.parse(response.text || '{}') as {
        keyPoints?: unknown[];
        suggestedTasks?: unknown[];
      };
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

      res.json({ keyPoints, suggestedTasks });
    } catch (err) {
      const mapped = formatGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // Return JSON 404 for unknown /api/* paths
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Rota de API não encontrada.' });
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');

  if (isProd && fs.existsSync(distDir)) {
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        // HMR WebSocket is disabled inside the AI Studio preview proxy
        hmr: false,
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Anotaí server running at http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Anotaí server:', err);
  process.exit(1);
});

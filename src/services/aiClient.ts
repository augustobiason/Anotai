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
import type { SanitizedAiRecord } from '../utils/aiPrivacy';

export interface AiServerStatus {
  configured: boolean;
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

async function parseJsonResponse<T>(res: Response): Promise<T> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    const serverMsg =
      body && typeof body === 'object' && 'error' in body && typeof (body as { error?: unknown }).error === 'string'
        ? (body as { error: string }).error
        : `Falha na comunicação com o servidor de IA (HTTP ${res.status}).`;
    throw new Error(serverMsg);
  }
  return body as T;
}

function ensureOnline(): void {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error(
      'Você está offline. As funções essenciais e sinais locais continuam disponíveis sem internet.'
    );
  }
}

export async function fetchAiStatus(): Promise<AiServerStatus> {
  const res = await fetch('/api/ai/status', { method: 'GET' });
  return parseJsonResponse<AiServerStatus>(res);
}

export async function requestAiTriage(payload: {
  record: SanitizedAiRecord;
  areas: Array<Pick<LifeArea, 'id' | 'name' | 'description'>>;
  projects: Array<Pick<Project, 'id' | 'name' | 'fronts' | 'requiresEpistemicTag'>>;
}): Promise<AiTriageSuggestion> {
  ensureOnline();
  const res = await fetch('/api/ai/classify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<AiTriageSuggestion>(res);
}

export async function requestAiSemanticSearch(payload: {
  query: string;
  records: SanitizedAiRecord[];
  limit?: number;
}): Promise<{ matches: AiSearchMatch[] }> {
  ensureOnline();
  const res = await fetch('/api/ai/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{ matches: AiSearchMatch[] }>(res);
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
  ensureOnline();
  const res = await fetch('/api/ai/assist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<AiAssistStructuredResponse>(res);
}

export async function requestAiRadarSuggestions(payload: {
  records: SanitizedAiRecord[];
  areas: Array<Pick<LifeArea, 'id' | 'name'>>;
  projects: Array<Pick<Project, 'id' | 'name' | 'status' | 'nextAction' | 'requiresEpistemicTag' | 'areaIds'>>;
  objectives: Array<Pick<Objective, 'id' | 'title' | 'horizon' | 'status'>>;
  existingTitles: string[];
}): Promise<{ items: AiRadarCandidate[] }> {
  ensureOnline();
  const res = await fetch('/api/ai/radar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{ items: AiRadarCandidate[] }>(res);
}

export interface AiReviewDraftResponse {
  highlights: string;
  blockers: string;
  learnings: string;
  decisions: string;
  nextPriorities: string[];
}

export async function requestAiReviewDraft(payload: {
  periodType: 'semanal' | 'mensal';
  periodLabel: string;
  metrics: Record<string, number | string>;
  objectives: Array<{ title: string; progress: number; status: string }>;
  records: SanitizedAiRecord[];
}): Promise<AiReviewDraftResponse> {
  ensureOnline();
  const res = await fetch('/api/ai/review-draft', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<AiReviewDraftResponse>(res);
}


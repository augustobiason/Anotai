import type { KnowledgeRecord, Project } from '../types/anotai';
import { PROJECT_STATUS_LABELS, RECORD_TYPE_LABELS } from '../types/anotai';
import { isTaskRecordType, normalizeText } from './domain';

export type MentionItemKind = 'project' | 'task' | 'note';

export interface MentionCandidate {
  kind: MentionItemKind;
  id: string;
  title: string;
  subtitle: string;
  searchText: string;
  isFavorite?: boolean;
  updatedAt: string;
}

export interface MentionTrigger {
  trigger: '@' | '[[';
  startIndex: number;
  endIndex: number;
  query: string;
}

export interface BacklinkCitation {
  kind: MentionItemKind;
  id: string;
  title: string;
  subtitle: string;
  excerpt: string;
  updatedAt: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function findActiveMentionTrigger(
  text: string,
  caretIndex: number | null | undefined
): MentionTrigger | null {
  if (!text || caretIndex === null || caretIndex === undefined || caretIndex < 0) {
    return null;
  }
  const safeCaret = Math.min(caretIndex, text.length);
  const beforeCaret = text.slice(0, safeCaret);

  // 1. Check wiki-link trigger "[["
  const bracketIdx = beforeCaret.lastIndexOf('[[');
  if (bracketIdx !== -1) {
    const afterBracket = beforeCaret.slice(bracketIdx + 2);
    if (
      !afterBracket.includes(']]') &&
      !afterBracket.includes('\n') &&
      afterBracket.length <= 48
    ) {
      return {
        trigger: '[[',
        startIndex: bracketIdx,
        endIndex: safeCaret,
        query: afterBracket,
      };
    }
  }

  // 2. Check "@" mention trigger (must be at start or preceded by whitespace / opening punctuation)
  const atMatch = beforeCaret.match(/(?:^|[\s(\["'])@([^\n@\[\]]{0,40})$/);
  if (atMatch) {
    const query = atMatch[1];
    const spaceCount = (query.match(/\s/g) || []).length;
    if (spaceCount <= 3) {
      return {
        trigger: '@',
        startIndex: safeCaret - query.length - 1,
        endIndex: safeCaret,
        query,
      };
    }
  }

  return null;
}

export function applyMentionInsertion(
  text: string,
  trigger: MentionTrigger,
  candidateTitle: string
): { nextValue: string; nextCaretIndex: number } {
  const before = text.slice(0, trigger.startIndex);
  let after = text.slice(trigger.endIndex);
  if (after.startsWith(']]')) {
    after = after.slice(2);
  }
  const token = `[[${candidateTitle.trim()}]]`;
  const needsTrailingSpace =
    after.length === 0 || !/^[\s.,;:!?)\]]/.test(after[0]);
  const inserted = needsTrailingSpace ? `${token} ` : token;
  return {
    nextValue: `${before}${inserted}${after}`,
    nextCaretIndex: before.length + inserted.length,
  };
}

export function buildMentionCandidates(opts: {
  records: KnowledgeRecord[];
  projects: Project[];
  excludeRecordId?: string | null;
  excludeProjectId?: string | null;
}): MentionCandidate[] {
  const { records, projects, excludeRecordId, excludeProjectId } = opts;
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const items: MentionCandidate[] = [];

  for (const proj of projects) {
    if (proj.deletedAt || proj.status === 'arquivado') continue;
    if (excludeProjectId && proj.id === excludeProjectId) continue;
    const title = proj.name.trim();
    if (!title) continue;
    const subtitle = `Projeto · ${PROJECT_STATUS_LABELS[proj.status]}`;
    items.push({
      kind: 'project',
      id: proj.id,
      title,
      subtitle,
      searchText: normalizeText(`${title} ${proj.purpose}`),
      isFavorite: Boolean(proj.isFavorite || proj.isFeatured),
      updatedAt: proj.updatedAt,
    });
  }

  for (const rec of records) {
    if (rec.deletedAt || rec.status === 'arquivado' || rec.archivedAt !== null || rec.isLocked) {
      continue;
    }
    if (excludeRecordId && rec.id === excludeRecordId) continue;
    const title = rec.title.trim();
    if (!title) continue;
    const isTask = isTaskRecordType(rec.recordType);
    const projName = rec.projectId ? projectMap.get(rec.projectId)?.name : null;
    const kind: MentionItemKind = isTask ? 'task' : 'note';
    const typeLabel = isTask ? 'Tarefa' : RECORD_TYPE_LABELS[rec.recordType];
    const subtitle = projName ? `${typeLabel} · ${projName}` : typeLabel;
    items.push({
      kind,
      id: rec.id,
      title,
      subtitle,
      searchText: normalizeText(`${title} ${projName ?? ''}`),
      isFavorite: Boolean(rec.isFavorite),
      updatedAt: rec.updatedAt,
    });
  }

  return items;
}

export function filterMentionCandidates(
  candidates: MentionCandidate[],
  rawQuery: string,
  limit = 8
): MentionCandidate[] {
  const q = normalizeText(rawQuery);
  if (!q) {
    return [...candidates]
      .sort((a, b) => {
        const favA = a.isFavorite ? 1 : 0;
        const favB = b.isFavorite ? 1 : 0;
        if (favA !== favB) return favB - favA;
        return b.updatedAt.localeCompare(a.updatedAt);
      })
      .slice(0, limit);
  }

  const scored: Array<{ item: MentionCandidate; score: number }> = [];
  for (const item of candidates) {
    const normTitle = normalizeText(item.title);
    if (normTitle === q) {
      scored.push({ item, score: 100 });
    } else if (normTitle.startsWith(q)) {
      scored.push({ item, score: 80 });
    } else if (normTitle.includes(q)) {
      scored.push({ item, score: 60 });
    } else if (item.searchText.includes(q)) {
      scored.push({ item, score: 30 });
    }
  }

  return scored
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const favA = a.item.isFavorite ? 1 : 0;
      const favB = b.item.isFavorite ? 1 : 0;
      if (favA !== favB) return favB - favA;
      return b.item.updatedAt.localeCompare(a.item.updatedAt);
    })
    .slice(0, limit)
    .map((x) => x.item);
}

const WIKI_LINK_RE = /\[\[([^\[\]\n]{1,200})\]\]/g;

export function extractWikiLinkTokens(text: string): string[] {
  if (!text) return [];
  const tokens: string[] = [];
  for (const match of text.matchAll(WIKI_LINK_RE)) {
    const inner = match[1]?.trim();
    if (inner) tokens.push(inner);
  }
  return tokens;
}

export function textMentionsTitle(text: string, targetTitle: string): boolean {
  const normTarget = normalizeText(targetTitle);
  if (!normTarget || !text) return false;

  const wikiTokens = extractWikiLinkTokens(text);
  for (const token of wikiTokens) {
    if (normalizeText(token) === normTarget) {
      return true;
    }
  }

  if (normTarget.length >= 3) {
    const normText = normalizeText(text);
    const atRegex = new RegExp(
      `(?:^|[^a-z0-9])${escapeRegExp(`@${normTarget}`)}(?=$|[^a-z0-9])`
    );
    if (atRegex.test(normText)) {
      return true;
    }
  }

  return false;
}

function buildCitationExcerpt(rawText: string, targetTitle: string): string {
  const clean = rawText.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const normTarget = normalizeText(targetTitle);
  const lowerClean = normalizeText(clean);
  const bracketNeedle = `[[${normTarget}]]`;
  const atNeedle = `@${normTarget}`;
  let idx = lowerClean.indexOf(bracketNeedle);
  if (idx === -1 && normTarget.length >= 3) {
    idx = lowerClean.indexOf(atNeedle);
  }
  if (idx === -1) {
    return clean.length > 120 ? `${clean.slice(0, 117)}...` : clean;
  }
  const start = Math.max(0, idx - 40);
  const end = Math.min(clean.length, idx + normTarget.length + 64);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < clean.length ? '...' : '';
  return `${prefix}${clean.slice(start, end).trim()}${suffix}`;
}

function computeBacklinksForTarget(opts: {
  targetTitle: string;
  excludeRecordId?: string | null;
  excludeProjectId?: string | null;
  records: KnowledgeRecord[];
  projects: Project[];
}): BacklinkCitation[] {
  const { targetTitle, excludeRecordId, excludeProjectId, records, projects } = opts;
  const cleanTarget = targetTitle.trim();
  if (!cleanTarget) return [];

  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const citations: BacklinkCitation[] = [];

  for (const proj of projects) {
    if (proj.deletedAt || proj.status === 'arquivado') continue;
    if (excludeProjectId && proj.id === excludeProjectId) continue;
    const combined = [proj.name, proj.purpose, proj.nextAction].filter(Boolean).join('\n');
    if (textMentionsTitle(combined, cleanTarget)) {
      citations.push({
        kind: 'project',
        id: proj.id,
        title: proj.name,
        subtitle: `Projeto · ${PROJECT_STATUS_LABELS[proj.status]}`,
        excerpt: buildCitationExcerpt(proj.purpose || proj.nextAction || proj.name, cleanTarget),
        updatedAt: proj.updatedAt,
      });
    }
  }

  for (const rec of records) {
    if (rec.deletedAt || rec.status === 'arquivado' || rec.archivedAt !== null || rec.isLocked) {
      continue;
    }
    if (excludeRecordId && rec.id === excludeRecordId) continue;
    const combined = [rec.title, rec.content].filter(Boolean).join('\n');
    if (textMentionsTitle(combined, cleanTarget)) {
      const isTask = isTaskRecordType(rec.recordType);
      const projName = rec.projectId ? projectMap.get(rec.projectId)?.name : null;
      const typeLabel = isTask ? 'Tarefa' : RECORD_TYPE_LABELS[rec.recordType];
      citations.push({
        kind: isTask ? 'task' : 'note',
        id: rec.id,
        title: rec.title,
        subtitle: projName ? `${typeLabel} · ${projName}` : typeLabel,
        excerpt: buildCitationExcerpt(rec.content || rec.title, cleanTarget),
        updatedAt: rec.updatedAt,
      });
    }
  }

  return citations.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function computeBacklinksForRecord(
  record: Pick<KnowledgeRecord, 'id' | 'title'>,
  records: KnowledgeRecord[],
  projects: Project[]
): BacklinkCitation[] {
  return computeBacklinksForTarget({
    targetTitle: record.title,
    excludeRecordId: record.id,
    records,
    projects,
  });
}

export function computeBacklinksForProject(
  project: Pick<Project, 'id' | 'name'>,
  records: KnowledgeRecord[],
  projects: Project[]
): BacklinkCitation[] {
  return computeBacklinksForTarget({
    targetTitle: project.name,
    excludeProjectId: project.id,
    records,
    projects,
  });
}

export function extractMentionedRecordIds(
  text: string,
  records: KnowledgeRecord[],
  excludeRecordId?: string | null
): string[] {
  if (!text) return [];
  const ids: string[] = [];
  for (const rec of records) {
    if (rec.deletedAt || rec.status === 'arquivado' || rec.archivedAt !== null || rec.isLocked) {
      continue;
    }
    if (excludeRecordId && rec.id === excludeRecordId) continue;
    if (textMentionsTitle(text, rec.title)) {
      ids.push(rec.id);
    }
  }
  return Array.from(new Set(ids));
}

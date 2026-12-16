import type { AreaIconKey, Habit, KnowledgeRecord, LifeArea, Project } from '../types/anotai';
import { RECORD_TYPE_LABELS } from '../types/anotai';

export type FeaturedEntryKind = 'project' | 'area' | 'habit' | 'record' | 'module';

export interface FeaturedEntryRef {
  kind: FeaturedEntryKind;
  id: string;
}

export interface ResolvedFeaturedEntry {
  key: string;
  kind: FeaturedEntryKind;
  id: string;
  label: string;
  meta: string;
  isStarred?: boolean;
  areaIcon?: AreaIconKey;
}

export const FEATURED_STORAGE_KEY = 'anotai_sidebar_featured_v1';
export const FEATURED_CHANGED_EVENT = 'anotai-featured-changed';

export function featuredKey(entry: FeaturedEntryRef): string {
  return `${entry.kind}:${entry.id}`;
}

/**
 * Default initial sidebar featured entries when the user has not customized the list yet.
 * Preserves "Política Avaré" if present; otherwise falls back to the first featured active project.
 */
export function getDefaultFeaturedEntries(projects: Project[]): FeaturedEntryRef[] {
  const active = projects.filter((p) => p.status !== 'arquivado');
  const politica = active.find((p) => p.slug === 'politica-avare');
  if (politica) {
    return [{ kind: 'project', id: politica.id }];
  }
  const firstFeatured = active.find((p) => p.isFavorite || p.isFeatured);
  if (firstFeatured) {
    return [{ kind: 'project', id: firstFeatured.id }];
  }
  return [];
}

/** Parses stored JSON safely, ignoring malformed entries. */
export function parseStoredFeaturedEntries(raw: string | null): FeaturedEntryRef[] | null {
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const seen = new Set<string>();
    const clean: FeaturedEntryRef[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const kind = (item as { kind?: unknown }).kind;
      const id = (item as { id?: unknown }).id;
      if (typeof id !== 'string' || !id.trim()) continue;
      const trimmedId = id.trim();
      if (
        kind !== 'project' &&
        kind !== 'area' &&
        kind !== 'habit' &&
        kind !== 'record' &&
        !(
          kind === 'module' &&
          (trimmedId === 'financeiro' ||
            trimmedId === 'compras' ||
            trimmedId === 'alimentacao')
        )
      ) {
        continue;
      }
      const ref: FeaturedEntryRef = { kind, id: trimmedId };
      const k = featuredKey(ref);
      if (seen.has(k)) continue;
      seen.add(k);
      clean.push(ref);
    }
    return clean;
  } catch {
    return null;
  }
}

export function notifyFeaturedChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(FEATURED_CHANGED_EVENT));
  }
}

export function removeFeaturedKeyFromStorage(kind: FeaturedEntryKind, id: string): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(FEATURED_STORAGE_KEY);
    const parsed = parseStoredFeaturedEntries(raw);
    if (!parsed) return;
    const next = removeFeaturedEntry(parsed, { kind, id });
    if (next.length !== parsed.length) {
      window.localStorage.setItem(FEATURED_STORAGE_KEY, JSON.stringify(next));
      notifyFeaturedChanged();
    }
  } catch {
    // ignore storage errors
  }
}

/** Resolves valid non-archived entries against current projects, life areas, habits, records, and pinnable modules. */
export function resolveFeaturedEntries(
  entries: FeaturedEntryRef[],
  projects: Project[],
  areas: LifeArea[],
  habits: Habit[] = [],
  records: KnowledgeRecord[] = []
): ResolvedFeaturedEntry[] {
  const projectMap = new Map(projects.filter((p) => p.status !== 'arquivado').map((p) => [p.id, p]));
  const areaMap = new Map(areas.filter((a) => !a.archived).map((a) => [a.id, a]));
  const habitMap = new Map(habits.filter((h) => !h.archived).map((h) => [h.id, h]));
  const recordMap = new Map(
    records
      .filter((r) => r.status !== 'arquivado' && r.archivedAt === null)
      .map((r) => [r.id, r])
  );
  const result: ResolvedFeaturedEntry[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    const k = featuredKey(entry);
    if (seen.has(k)) continue;
    if (entry.kind === 'module') {
      if (
        entry.id !== 'financeiro' &&
        entry.id !== 'compras' &&
        entry.id !== 'alimentacao'
      ) {
        continue;
      }
      seen.add(k);
      result.push({
        key: k,
        kind: 'module',
        id: entry.id,
        label:
          entry.id === 'alimentacao'
            ? 'Alimentação Planejada'
            : entry.id === 'compras'
              ? 'Lista de Compras'
              : 'Painel Financeiro',
        meta: 'Módulo',
      });
    } else if (entry.kind === 'project') {
      const proj = projectMap.get(entry.id);
      if (!proj) continue;
      seen.add(k);
      const frontsCount = proj.fronts.length;
      result.push({
        key: k,
        kind: 'project',
        id: proj.id,
        label: proj.name,
        meta:
          frontsCount > 0
            ? `${frontsCount} ${frontsCount === 1 ? 'frente' : 'frentes'}`
            : 'Projeto',
        isStarred: Boolean(proj.isFavorite || proj.isFeatured),
      });
    } else if (entry.kind === 'area') {
      const area = areaMap.get(entry.id);
      if (!area) continue;
      seen.add(k);
      result.push({
        key: k,
        kind: 'area',
        id: area.id,
        label: area.name,
        meta: 'Área',
        isStarred: Boolean(area.isFavorite),
        areaIcon: area.icon,
      });
    } else if (entry.kind === 'habit') {
      const habit = habitMap.get(entry.id);
      if (!habit) continue;
      seen.add(k);
      result.push({
        key: k,
        kind: 'habit',
        id: habit.id,
        label: habit.name,
        meta: 'Hábito',
        isStarred: Boolean(habit.isFavorite),
      });
    } else {
      const rec = recordMap.get(entry.id);
      if (!rec) continue;
      seen.add(k);
      result.push({
        key: k,
        kind: 'record',
        id: rec.id,
        label: rec.title || 'Sem título',
        meta: RECORD_TYPE_LABELS[rec.recordType] ?? 'Registro',
        isStarred: Boolean(rec.isFavorite),
      });
    }
  }
  return result;
}

/**
 * Merges manually pinned shortcuts (from sidebar customization) with all items marked as Favorite (Star)
 * across Projects, Life Areas, Habits, and Records so favorites automatically appear in "Em destaque".
 */
export function resolveAutoFeaturedEntries(params: {
  customEntries: FeaturedEntryRef[];
  projects: Project[];
  areas: LifeArea[];
  habits: Habit[];
  records: KnowledgeRecord[];
}): ResolvedFeaturedEntry[] {
  const { customEntries, projects, areas, habits, records } = params;
  const combinedRefs: FeaturedEntryRef[] = [...customEntries];

  const orderedProjects = [...projects]
    .filter((p) => p.status !== 'arquivado' && Boolean(p.isFavorite || p.isFeatured))
    .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));
  for (const p of orderedProjects) {
    combinedRefs.push({ kind: 'project', id: p.id });
  }

  const orderedAreas = [...areas]
    .filter((a) => !a.archived && Boolean(a.isFavorite))
    .sort((a, b) => a.order - b.order);
  for (const a of orderedAreas) {
    combinedRefs.push({ kind: 'area', id: a.id });
  }

  const orderedHabits = [...habits]
    .filter((h) => !h.archived && Boolean(h.isFavorite))
    .sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER));
  for (const h of orderedHabits) {
    combinedRefs.push({ kind: 'habit', id: h.id });
  }

  const orderedRecords = [...records]
    .filter((r) => r.status !== 'arquivado' && r.archivedAt === null && Boolean(r.isFavorite))
    .sort((a, b) => {
      const oa = a.order ?? Number.MAX_SAFE_INTEGER;
      const ob = b.order ?? Number.MAX_SAFE_INTEGER;
      if (oa !== ob) return oa - ob;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  for (const r of orderedRecords) {
    combinedRefs.push({ kind: 'record', id: r.id });
  }

  return resolveFeaturedEntries(combinedRefs, projects, areas, habits, records);
}

/** Adds an entry if it is not already pinned. */
export function addFeaturedEntry(
  entries: FeaturedEntryRef[],
  target: FeaturedEntryRef
): FeaturedEntryRef[] {
  const k = featuredKey(target);
  if (entries.some((e) => featuredKey(e) === k)) return entries;
  return [...entries, target];
}

/** Removes an entry from the pinned list. */
export function removeFeaturedEntry(
  entries: FeaturedEntryRef[],
  target: FeaturedEntryRef
): FeaturedEntryRef[] {
  const k = featuredKey(target);
  return entries.filter((e) => featuredKey(e) !== k);
}

/** Moves a pinned entry up (-1) or down (+1), safely clamped at boundaries. */
export function moveFeaturedEntry(
  entries: FeaturedEntryRef[],
  target: FeaturedEntryRef,
  direction: -1 | 1
): FeaturedEntryRef[] {
  const k = featuredKey(target);
  const idx = entries.findIndex((e) => featuredKey(e) === k);
  if (idx < 0) return entries;
  const nextIdx = idx + direction;
  if (nextIdx < 0 || nextIdx >= entries.length) return entries;
  const copy = [...entries];
  const [moved] = copy.splice(idx, 1);
  copy.splice(nextIdx, 0, moved);
  return copy;
}

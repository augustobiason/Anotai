import type { AreaIconKey, LifeArea, Project } from '../types/anotai';

export type FeaturedEntryKind = 'project' | 'area' | 'module';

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
  areaIcon?: AreaIconKey;
}

export const FEATURED_STORAGE_KEY = 'anotai_sidebar_featured_v1';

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
  const firstFeatured = active.find((p) => p.isFeatured);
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
        !(kind === 'module' && (trimmedId === 'financeiro' || trimmedId === 'alimentacao'))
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

/** Resolves valid non-archived entries against current projects, life areas, and pinnable modules. */
export function resolveFeaturedEntries(
  entries: FeaturedEntryRef[],
  projects: Project[],
  areas: LifeArea[]
): ResolvedFeaturedEntry[] {
  const projectMap = new Map(projects.filter((p) => p.status !== 'arquivado').map((p) => [p.id, p]));
  const areaMap = new Map(areas.filter((a) => !a.archived).map((a) => [a.id, a]));
  const result: ResolvedFeaturedEntry[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    const k = featuredKey(entry);
    if (seen.has(k)) continue;
    if (entry.kind === 'module') {
      if (entry.id !== 'financeiro' && entry.id !== 'alimentacao') continue;
      seen.add(k);
      result.push({
        key: k,
        kind: 'module',
        id: entry.id,
        label: entry.id === 'alimentacao' ? 'Alimentação Planejada' : 'Painel Financeiro',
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
      });
    } else {
      const area = areaMap.get(entry.id);
      if (!area) continue;
      seen.add(k);
      result.push({
        key: k,
        kind: 'area',
        id: area.id,
        label: area.name,
        meta: 'Área',
        areaIcon: area.icon,
      });
    }
  }
  return result;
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

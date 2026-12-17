import type {
  ConflictFieldKey,
  KnowledgeRecord,
  RecordVersion,
  RecordVersionSnapshot,
  SyncConflict,
} from '../types/anotai';
import { createId } from './format';

export const CONFLICT_FIELD_LABELS: Record<ConflictFieldKey, string> = {
  title: 'Título',
  content: 'Conteúdo',
  recordType: 'Tipo',
  status: 'Status',
  epistemicType: 'Natureza epistêmica',
  privacyLevel: 'Privacidade',
  areaIds: 'Áreas',
  projectId: 'Projeto',
  frontName: 'Frente',
  tags: 'Etiquetas',
  sourceUrl: 'Link de fonte',
  sourceLabel: 'Nome da fonte',
  scheduledDate: 'Data na rotina',
};

function toSnapshot(
  rec: KnowledgeRecord
): RecordVersionSnapshot & { scheduledDate: string | null } {
  return {
    recordType: rec.recordType,
    title: rec.title,
    content: rec.content,
    areaIds: [...rec.areaIds],
    projectId: rec.projectId,
    frontName: rec.frontName,
    status: rec.status,
    epistemicType: rec.epistemicType,
    privacyLevel: rec.privacyLevel,
    tags: rec.tags.map((t) => ({ ...t })),
    sourceUrl: rec.sourceUrl,
    sourceLabel: rec.sourceLabel,
    scheduledDate: rec.scheduledDate,
    isEncrypted: rec.isEncrypted,
    encryptedPayload: rec.encryptedPayload ?? null,
  };
}

function sortedString(arr: string[]): string {
  return [...arr].sort().join('|');
}

function tagsSignature(rec: KnowledgeRecord): string {
  return rec.tags
    .map((t) => `${t.dimension}:${t.label.trim().toLowerCase()}`)
    .sort()
    .join('|');
}

export function diffRecordFields(
  local: KnowledgeRecord,
  incoming: KnowledgeRecord
): ConflictFieldKey[] {
  const changed: ConflictFieldKey[] = [];

  // Compare encrypted payloads if either side is locked ciphertext
  if (local.isLocked || incoming.isLocked || (local.isEncrypted && incoming.isEncrypted && local.title === incoming.title && !local.content && !incoming.content)) {
    const lCipher = local.encryptedPayload?.ciphertext ?? '';
    const rCipher = incoming.encryptedPayload?.ciphertext ?? '';
    if (lCipher !== rCipher) {
      changed.push('content');
    }
  } else {
    if (local.title.trim() !== incoming.title.trim()) changed.push('title');
    if (local.content.trim() !== incoming.content.trim()) changed.push('content');
    if (local.sourceUrl.trim() !== incoming.sourceUrl.trim()) changed.push('sourceUrl');
    if (local.sourceLabel.trim() !== incoming.sourceLabel.trim()) changed.push('sourceLabel');
  }

  if (local.recordType !== incoming.recordType) changed.push('recordType');
  if (local.status !== incoming.status) changed.push('status');
  if (local.epistemicType !== incoming.epistemicType) changed.push('epistemicType');
  if (local.privacyLevel !== incoming.privacyLevel) changed.push('privacyLevel');
  if (sortedString(local.areaIds) !== sortedString(incoming.areaIds)) changed.push('areaIds');
  if ((local.projectId ?? null) !== (incoming.projectId ?? null)) changed.push('projectId');
  if ((local.frontName ?? null) !== (incoming.frontName ?? null)) changed.push('frontName');
  if (tagsSignature(local) !== tagsSignature(incoming)) changed.push('tags');
  if ((local.scheduledDate ?? null) !== (incoming.scheduledDate ?? null)) {
    changed.push('scheduledDate');
  }

  return changed;
}

export interface ConflictDetectionOptions {
  /** Record IDs with unsynced local mutations queued in sync_queue. */
  dirtyRecordIds?: ReadonlySet<string>;
  /** Base version before local offline mutations, keyed by recordId. */
  dirtyBaseVersions?: ReadonlyMap<string, number>;
  /** Timestamp of the last verified cloud sync for this account. */
  lastSyncedAt?: string | null;
  /** Current device ID to distinguish remote edits cleanly. */
  currentDeviceId?: string;
}

export function parseTimestampMs(val: string | number | null | undefined): number {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : 0;
  }
  if (!val || typeof val !== 'string') return 0;
  const ms = Date.parse(val);
  return Number.isFinite(ms) ? ms : 0;
}

export function effectiveEntityTimestampMs(entity: {
  updatedAt?: string | null;
  createdAt?: string | null;
  deletedAt?: number | null;
}): number {
  return Math.max(
    parseTimestampMs(entity.updatedAt),
    parseTimestampMs(entity.createdAt),
    typeof entity.deletedAt === 'number' && Number.isFinite(entity.deletedAt) ? entity.deletedAt : 0
  );
}

export function compareIsoTimestamps(
  a: string | null | undefined,
  b: string | null | undefined
): -1 | 0 | 1 {
  const ma = parseTimestampMs(a);
  const mb = parseTimestampMs(b);
  if (ma > mb) return 1;
  if (ma < mb) return -1;
  return 0;
}

export interface ConflictDetectionReport {
  toAdd: KnowledgeRecord[];
  /** Records untouched locally whose remote updatedAt is strictly newer -> fast-forward safely. */
  toFastForward: Array<{ local: KnowledgeRecord; incoming: KnowledgeRecord }>;
  unchangedCount: number;
  conflicts: SyncConflict[];
}

/**
 * Compares incoming records (from backup JSON or Firestore cloud sync) against local
 * records WITHOUT ever silently overwriting divergent changes.
 *
 * Respects `deletedAt` tombstones so stale offline caches never resurrect deleted items.
 */
export function detectRecordConflicts(
  localRecords: KnowledgeRecord[],
  incomingRecords: KnowledgeRecord[],
  sourceLabel: string,
  nowIso: string = new Date().toISOString(),
  options?: ConflictDetectionOptions
): ConflictDetectionReport {
  const localById = new Map(localRecords.map((r) => [r.id, r]));
  const toAdd: KnowledgeRecord[] = [];
  const toFastForward: Array<{ local: KnowledgeRecord; incoming: KnowledgeRecord }> = [];
  const conflicts: SyncConflict[] = [];
  let unchangedCount = 0;

  const hasCloudContext = options?.dirtyRecordIds !== undefined;
  const lastSyncMs = parseTimestampMs(options?.lastSyncedAt);

  for (const incoming of incomingRecords) {
    const local = localById.get(incoming.id);
    if (!local) {
      toAdd.push(incoming);
      continue;
    }

    const localDeleted = Boolean(local.deletedAt);
    const incomingDeleted = Boolean(incoming.deletedAt);
    const localMs = effectiveEntityTimestampMs(local);
    const incomingMs = effectiveEntityTimestampMs(incoming);
    const isDirtyLocally = Boolean(options?.dirtyRecordIds?.has(local.id));
    const editedSinceLastSync = lastSyncMs > 0 && localMs > lastSyncMs;
    const localTouched = isDirtyLocally || editedSinceLastSync;

    if (localDeleted !== incomingDeleted) {
      if (localDeleted && !incomingDeleted) {
        // Local tombstone stays deleted unless remote was explicitly edited/restored strictly later without local touch
        if (hasCloudContext && !localTouched && incomingMs > localMs) {
          toFastForward.push({ local, incoming });
        } else {
          unchangedCount += 1;
        }
        continue;
      }
      if (!localDeleted && incomingDeleted) {
        // Remote tombstone propagates unless local was genuinely edited AFTER the remote deletion
        if (hasCloudContext && localTouched && localMs > incomingMs) {
          conflicts.push({
            id: createId('conf'),
            recordId: local.id,
            sourceLabel,
            detectedAt: nowIso,
            localVersion: local.version,
            localUpdatedAt: local.updatedAt,
            incomingVersion: incoming.version,
            incomingUpdatedAt: incoming.updatedAt,
            changedFields: diffRecordFields(local, incoming),
            localSnapshot: toSnapshot(local),
            incomingSnapshot: toSnapshot(incoming),
            status: 'pendente',
          });
        } else {
          toFastForward.push({ local, incoming });
        }
        continue;
      }
    }

    if (localDeleted && incomingDeleted) {
      unchangedCount += 1;
      continue;
    }

    const changedFields = diffRecordFields(local, incoming);
    if (changedFields.length === 0) {
      unchangedCount += 1;
      continue;
    }

    if (hasCloudContext) {
      const baseVer = options?.dirtyBaseVersions?.get(local.id) ?? local.version;

      // Case 1: Local was NOT touched since last sync, and remote is strictly newer -> safe fast-forward
      if (!localTouched && incomingMs > localMs) {
        toFastForward.push({ local, incoming });
        continue;
      }

      // Case 2: Local WAS edited offline, while remote stayed at/before lastSyncedAt with no version advance
      // -> local is cleanly ahead and will be pushed without spurious conflict.
      if (
        localTouched &&
        lastSyncMs > 0 &&
        incomingMs <= lastSyncMs &&
        localMs > incomingMs &&
        incoming.version <= baseVer
      ) {
        unchangedCount += 1;
        continue;
      }
    }

    conflicts.push({
      id: createId('conf'),
      recordId: local.id,
      sourceLabel,
      detectedAt: nowIso,
      localVersion: local.version,
      localUpdatedAt: local.updatedAt,
      incomingVersion: incoming.version,
      incomingUpdatedAt: incoming.updatedAt,
      changedFields,
      localSnapshot: toSnapshot(local),
      incomingSnapshot: toSnapshot(incoming),
      status: 'pendente',
    });
  }

  return { toAdd, toFastForward, unchangedCount, conflicts };
}

export interface EntityMergeResult<
  T extends { id: string; updatedAt?: string; createdAt?: string; deletedAt?: number | null },
> {
  toAdd: T[];
  toUpdate: T[];
  divergentIds: string[];
}

/**
 * Timestamp-aware merge planner for non-record entities (areas, projects, objectives,
 * milestones, habits, habitLogs, rules, reviews, finance snapshots, radar items, external refs).
 * Respects `deletedAt` tombstones and never silently overwrites divergent offline edits.
 */
export function planTimestampEntityMerge<
  T extends { id: string; updatedAt?: string; createdAt?: string; deletedAt?: number | null },
>(
  localItems: T[],
  incomingItems: T[],
  isSameContent: (a: T, b: T) => boolean,
  options?: {
    dirtyIds?: ReadonlySet<string>;
    lastSyncedAt?: string | null;
  }
): EntityMergeResult<T> {
  const localById = new Map(localItems.map((item) => [item.id, item]));
  const toAdd: T[] = [];
  const toUpdate: T[] = [];
  const divergentIds: string[] = [];
  const hasCloudContext = options?.dirtyIds !== undefined;
  const lastSyncMs = parseTimestampMs(options?.lastSyncedAt);

  for (const incoming of incomingItems) {
    const local = localById.get(incoming.id);
    if (!local) {
      toAdd.push(incoming);
      continue;
    }

    const localDeleted = Boolean(local.deletedAt);
    const incomingDeleted = Boolean(incoming.deletedAt);
    const localMs = effectiveEntityTimestampMs(local);
    const incomingMs = effectiveEntityTimestampMs(incoming);
    const isDirty = Boolean(options?.dirtyIds?.has(local.id));
    const editedLocallySinceSync = lastSyncMs > 0 && localMs > lastSyncMs;
    const localTouched = isDirty || editedLocallySinceSync;

    if (localDeleted !== incomingDeleted) {
      if (localDeleted && !incomingDeleted) {
        if (hasCloudContext && !localTouched && incomingMs > localMs) {
          toUpdate.push(incoming);
        }
        continue;
      }
      if (!localDeleted && incomingDeleted) {
        if (hasCloudContext && localTouched && localMs > incomingMs) {
          divergentIds.push(local.id);
        } else {
          toUpdate.push(incoming);
        }
        continue;
      }
    }

    if (localDeleted && incomingDeleted) {
      continue;
    }

    if (isSameContent(local, incoming)) {
      continue;
    }

    if (!hasCloudContext) {
      // Manual JSON backup merge: preserve existing local items without silent overwrite
      continue;
    }

    if (!localTouched && incomingMs > localMs) {
      toUpdate.push(incoming);
      continue;
    }

    if (localTouched && lastSyncMs > 0 && incomingMs <= lastSyncMs && localMs > incomingMs) {
      // Local is cleanly ahead of remote; keep local so push updates remote
      continue;
    }

    // Both sides changed (or ambiguous base) -> preserve local and block overwrite
    divergentIds.push(local.id);
  }

  return { toAdd, toUpdate, divergentIds };
}

export interface DiffLine {
  kind: 'same' | 'local' | 'incoming';
  text: string;
}

/**
 * Simple deterministic line-by-line diff for side-by-side editorial review.
 */
export function buildConflictLineDiff(
  localText: string,
  incomingText: string
): DiffLine[] {
  const localLines = localText.replace(/\r\n/g, '\n').split('\n');
  const incomingLines = incomingText.replace(/\r\n/g, '\n').split('\n');
  const incomingSet = new Set(incomingLines);
  const localSet = new Set(localLines);

  const out: DiffLine[] = [];
  const maxLen = Math.max(localLines.length, incomingLines.length);

  for (let i = 0; i < maxLen; i += 1) {
    const l = localLines[i];
    const r = incomingLines[i];
    if (l !== undefined && r !== undefined && l === r) {
      out.push({ kind: 'same', text: l });
      continue;
    }
    if (l !== undefined) {
      out.push({ kind: incomingSet.has(l) && r === undefined ? 'same' : 'local', text: l });
    }
    if (r !== undefined) {
      out.push({ kind: localSet.has(r) && l === undefined ? 'same' : 'incoming', text: r });
    }
  }

  return out;
}

export interface CustomMergeInput {
  title: string;
  content: string;
  metadataFrom: 'local' | 'remoto';
  combineTags: boolean;
}

/**
 * Resolves a conflict cleanly: increments version beyond both sides and creates
 * immutable RecordVersion snapshots marked with `isConflictSnapshot: true` so
 * neither version is ever lost.
 */
export function buildMergedRecord(
  local: KnowledgeRecord,
  conflict: SyncConflict,
  choice: 'local' | 'remoto' | 'mesclado',
  custom?: CustomMergeInput,
  nowIso: string = new Date().toISOString()
): {
  resolvedRecord: KnowledgeRecord;
  historySnapshots: RecordVersion[];
  resolvedConflict: SyncConflict;
} {
  const nextVersion = Math.max(local.version, conflict.incomingVersion) + 1;

  const stripSched = (
    snap: RecordVersionSnapshot & { scheduledDate: string | null }
  ): RecordVersionSnapshot => ({
    recordType: snap.recordType,
    title: snap.title,
    content: snap.content,
    areaIds: [...snap.areaIds],
    projectId: snap.projectId,
    frontName: snap.frontName,
    status: snap.status,
    epistemicType: snap.epistemicType,
    privacyLevel: snap.privacyLevel,
    tags: snap.tags.map((t) => ({ ...t })),
    sourceUrl: snap.sourceUrl,
    sourceLabel: snap.sourceLabel,
    isEncrypted: snap.isEncrypted,
    encryptedPayload: snap.encryptedPayload ?? null,
  });

  const historySnapshots: RecordVersion[] = [];
  let resolvedRecord: KnowledgeRecord;

  if (choice === 'local') {
    historySnapshots.push({
      id: createId('ver'),
      recordId: local.id,
      version: conflict.incomingVersion,
      reason: `Conflito preservado (${conflict.sourceLabel}) — mantida versão local`,
      isConflictSnapshot: true,
      conflictSource: conflict.sourceLabel,
      snapshot: stripSched(conflict.incomingSnapshot),
      createdAt: nowIso,
    });
    resolvedRecord = {
      ...local,
      version: nextVersion,
      updatedAt: nowIso,
    };
  } else if (choice === 'remoto') {
    historySnapshots.push({
      id: createId('ver'),
      recordId: local.id,
      version: local.version,
      reason: `Conflito preservado (versão local anterior) — aplicada versão de ${conflict.sourceLabel}`,
      isConflictSnapshot: true,
      conflictSource: 'Este dispositivo',
      snapshot: stripSched(conflict.localSnapshot),
      createdAt: nowIso,
    });
    const inc = conflict.incomingSnapshot;
    resolvedRecord = {
      ...local,
      recordType: inc.recordType,
      title: inc.title,
      content: inc.content,
      areaIds: [...inc.areaIds],
      projectId: inc.projectId,
      frontName: inc.frontName,
      status: inc.status,
      epistemicType: inc.epistemicType,
      privacyLevel: inc.privacyLevel,
      tags: inc.tags.map((t) => ({ ...t })),
      sourceUrl: inc.sourceUrl,
      sourceLabel: inc.sourceLabel,
      scheduledDate: inc.scheduledDate,
      isEncrypted: inc.isEncrypted,
      encryptedPayload: inc.encryptedPayload ?? null,
      archivedAt: inc.status === 'arquivado' ? local.archivedAt ?? nowIso : null,
      version: nextVersion,
      updatedAt: nowIso,
    };
  } else {
    // Mesclado: preserve BOTH local and incoming snapshots in version history
    historySnapshots.push(
      {
        id: createId('ver'),
        recordId: local.id,
        version: local.version,
        reason: `Conflito mesclado — cópia local anterior`,
        isConflictSnapshot: true,
        conflictSource: 'Este dispositivo',
        snapshot: stripSched(conflict.localSnapshot),
        createdAt: nowIso,
      },
      {
        id: createId('ver'),
        recordId: local.id,
        version: conflict.incomingVersion,
        reason: `Conflito mesclado — cópia recebida (${conflict.sourceLabel})`,
        isConflictSnapshot: true,
        conflictSource: conflict.sourceLabel,
        snapshot: stripSched(conflict.incomingSnapshot),
        createdAt: nowIso,
      }
    );

    const metaSource =
      custom?.metadataFrom === 'remoto'
        ? conflict.incomingSnapshot
        : conflict.localSnapshot;

    let mergedTags = metaSource.tags.map((t) => ({ ...t }));
    if (custom?.combineTags) {
      const seen = new Set(mergedTags.map((t) => t.label.trim().toLowerCase()));
      const other =
        custom.metadataFrom === 'remoto'
          ? conflict.localSnapshot.tags
          : conflict.incomingSnapshot.tags;
      for (const tag of other) {
        const key = tag.label.trim().toLowerCase();
        if (key && !seen.has(key)) {
          seen.add(key);
          mergedTags.push({ ...tag });
        }
      }
    }

    const nextTitle = (custom?.title ?? local.title).trim() || local.title;
    const nextContent = (custom?.content ?? local.content).trim();

    resolvedRecord = {
      ...local,
      recordType: metaSource.recordType,
      title: nextTitle,
      content: nextContent,
      areaIds: [...metaSource.areaIds],
      projectId: metaSource.projectId,
      frontName: metaSource.frontName,
      status: metaSource.status,
      epistemicType: metaSource.epistemicType,
      privacyLevel: metaSource.privacyLevel,
      tags: mergedTags,
      sourceUrl: metaSource.sourceUrl,
      sourceLabel: metaSource.sourceLabel,
      scheduledDate: metaSource.scheduledDate,
      archivedAt:
        metaSource.status === 'arquivado' ? local.archivedAt ?? nowIso : null,
      version: nextVersion,
      updatedAt: nowIso,
    };
  }

  return {
    resolvedRecord,
    historySnapshots,
    resolvedConflict: {
      ...conflict,
      status: 'resolvido',
      resolution: choice,
      resolvedAt: nowIso,
    },
  };
}

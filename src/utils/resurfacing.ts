import type { KnowledgeRecord } from '../types/anotai';
import { isTaskRecordType } from './domain';
import { shiftYmd } from './format';

export const RESURFACE_STORAGE_KEY_PREFIX = 'anotai_resurface_v1';
export const RESURFACE_MIN_AGE_DAYS = 15;
export const RESURFACE_COOLDOWN_DAYS = 15;

export type ResurfaceActionKind = 'kept' | 'task' | 'archived';

export interface StoredResurfaceState {
  ymd: string;
  recordId: string | null;
  action: ResurfaceActionKind | null;
  cooldowns: Record<string, string>;
}

export interface ResurfaceStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ResolvedDailyResurface {
  state: StoredResurfaceState;
  record: KnowledgeRecord | null;
  eligibleCount: number;
}

export function getResurfaceStorageKey(uid?: string | null): string {
  return uid ? `${RESURFACE_STORAGE_KEY_PREFIX}_${uid}` : RESURFACE_STORAGE_KEY_PREFIX;
}

function getDefaultStorage(): ResurfaceStorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore storage access errors
  }
  return null;
}

function parseYmdUtcMs(ymd: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

export function daysBetweenYmd(startYmd: string, endYmd: string): number {
  const startMs = parseYmdUtcMs(startYmd);
  const endMs = parseYmdUtcMs(endYmd);
  if (startMs === null || endMs === null) return 0;
  return Math.floor((endMs - startMs) / 86_400_000);
}

export function extractRecordCreatedYmd(createdAt: string): string | null {
  if (!createdAt) return null;
  const prefix = createdAt.slice(0, 10);
  if (parseYmdUtcMs(prefix) !== null) return prefix;
  const parsed = new Date(createdAt);
  if (Number.isNaN(parsed.getTime())) return null;
  const y = parsed.getUTCFullYear();
  const m = String(parsed.getUTCMonth() + 1).padStart(2, '0');
  const d = String(parsed.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isResurfaceEligibleRecord(
  record: KnowledgeRecord,
  todayYmd: string,
  cooldownsById?: Record<string, string>
): boolean {
  if (record.deletedAt) return false;
  if (record.status === 'arquivado' || record.archivedAt !== null) return false;
  if (record.isLocked) return false;
  if (isTaskRecordType(record.recordType) || record.recordType === 'entrada') return false;
  if (!record.title.trim() && !record.content.trim()) return false;

  const createdYmd = extractRecordCreatedYmd(record.createdAt);
  if (!createdYmd) return false;
  if (daysBetweenYmd(createdYmd, todayYmd) <= RESURFACE_MIN_AGE_DAYS) return false;

  const cooldownUntil = cooldownsById?.[record.id];
  if (cooldownUntil && cooldownUntil > todayYmd) return false;

  return true;
}

export function getResurfaceEligibleRecords(
  records: KnowledgeRecord[],
  todayYmd: string,
  cooldownsById?: Record<string, string>
): KnowledgeRecord[] {
  return records
    .filter((rec) => isResurfaceEligibleRecord(rec, todayYmd, cooldownsById))
    .sort((a, b) => {
      const cmp = a.createdAt.localeCompare(b.createdAt);
      return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
    });
}

function pruneExpiredCooldowns(
  cooldowns: Record<string, string> | undefined,
  todayYmd: string
): Record<string, string> {
  const next: Record<string, string> = {};
  if (!cooldowns) return next;
  for (const [id, untilYmd] of Object.entries(cooldowns)) {
    if (typeof untilYmd === 'string' && untilYmd > todayYmd) {
      next[id] = untilYmd;
    }
  }
  return next;
}

function readStoredResurfaceState(
  key: string,
  todayYmd: string,
  storage: ResurfaceStorageLike | null
): StoredResurfaceState | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredResurfaceState> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    const action =
      parsed.action === 'kept' || parsed.action === 'task' || parsed.action === 'archived'
        ? parsed.action
        : null;
    return {
      ymd: typeof parsed.ymd === 'string' ? parsed.ymd : '',
      recordId: typeof parsed.recordId === 'string' ? parsed.recordId : null,
      action,
      cooldowns: pruneExpiredCooldowns(
        parsed.cooldowns && typeof parsed.cooldowns === 'object'
          ? (parsed.cooldowns as Record<string, string>)
          : undefined,
        todayYmd
      ),
    };
  } catch {
    return null;
  }
}

function writeStoredResurfaceState(
  key: string,
  state: StoredResurfaceState,
  storage: ResurfaceStorageLike | null
): void {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}

function fnv1aHash(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function resolveDailyResurfaceState(opts: {
  records: KnowledgeRecord[];
  todayYmd: string;
  uid?: string | null;
  storage?: ResurfaceStorageLike | null;
}): ResolvedDailyResurface {
  const { records, todayYmd, uid } = opts;
  const storage = opts.storage === undefined ? getDefaultStorage() : opts.storage;
  const key = getResurfaceStorageKey(uid);
  const stored = readStoredResurfaceState(key, todayYmd, storage);
  const cooldowns = stored?.cooldowns ?? {};
  const eligible = getResurfaceEligibleRecords(records, todayYmd, cooldowns);

  if (stored && stored.ymd === todayYmd) {
    if (stored.action !== null) {
      const actedRecord = stored.recordId
        ? records.find((r) => r.id === stored.recordId && !r.deletedAt) ?? null
        : null;
      return {
        state: {
          ymd: todayYmd,
          recordId: stored.recordId,
          action: stored.action,
          cooldowns,
        },
        record: actedRecord,
        eligibleCount: eligible.length,
      };
    }

    if (stored.recordId) {
      const matched = eligible.find((r) => r.id === stored.recordId) ?? null;
      if (matched) {
        return {
          state: {
            ymd: todayYmd,
            recordId: matched.id,
            action: null,
            cooldowns,
          },
          record: matched,
          eligibleCount: eligible.length,
        };
      }
    }
  }

  if (eligible.length === 0) {
    const emptyState: StoredResurfaceState = {
      ymd: todayYmd,
      recordId: null,
      action: null,
      cooldowns,
    };
    return {
      state: emptyState,
      record: null,
      eligibleCount: 0,
    };
  }

  const index = fnv1aHash(`${uid || 'local'}:${todayYmd}`) % eligible.length;
  const picked = eligible[index];
  const nextState: StoredResurfaceState = {
    ymd: todayYmd,
    recordId: picked.id,
    action: null,
    cooldowns,
  };
  writeStoredResurfaceState(key, nextState, storage);
  return {
    state: nextState,
    record: picked,
    eligibleCount: eligible.length,
  };
}

export function markResurfaceAction(opts: {
  uid?: string | null;
  todayYmd: string;
  recordId: string;
  action: ResurfaceActionKind;
  cooldownDays?: number;
  storage?: ResurfaceStorageLike | null;
}): StoredResurfaceState {
  const { uid, todayYmd, recordId, action, cooldownDays = RESURFACE_COOLDOWN_DAYS } = opts;
  const storage = opts.storage === undefined ? getDefaultStorage() : opts.storage;
  const key = getResurfaceStorageKey(uid);
  const stored = readStoredResurfaceState(key, todayYmd, storage);
  const cooldowns = { ...(stored?.cooldowns ?? {}) };
  cooldowns[recordId] = shiftYmd(todayYmd, cooldownDays);

  const nextState: StoredResurfaceState = {
    ymd: todayYmd,
    recordId,
    action,
    cooldowns,
  };
  writeStoredResurfaceState(key, nextState, storage);
  return nextState;
}

export function drawAnotherResurfaceRecord(opts: {
  records: KnowledgeRecord[];
  todayYmd: string;
  uid?: string | null;
  currentRecordId?: string | null;
  storage?: ResurfaceStorageLike | null;
}): ResolvedDailyResurface {
  const { records, todayYmd, uid, currentRecordId } = opts;
  const storage = opts.storage === undefined ? getDefaultStorage() : opts.storage;
  const key = getResurfaceStorageKey(uid);
  const stored = readStoredResurfaceState(key, todayYmd, storage);
  const cooldowns = stored?.cooldowns ?? {};
  const eligible = getResurfaceEligibleRecords(records, todayYmd, cooldowns);

  if (eligible.length === 0) {
    return {
      state: { ymd: todayYmd, recordId: null, action: null, cooldowns },
      record: null,
      eligibleCount: 0,
    };
  }

  const currentIdx = currentRecordId
    ? eligible.findIndex((r) => r.id === currentRecordId)
    : -1;
  const nextIdx = currentIdx >= 0 ? (currentIdx + 1) % eligible.length : 0;
  const picked = eligible[nextIdx];
  const nextState: StoredResurfaceState = {
    ymd: todayYmd,
    recordId: picked.id,
    action: null,
    cooldowns,
  };
  writeStoredResurfaceState(key, nextState, storage);
  return {
    state: nextState,
    record: picked,
    eligibleCount: eligible.length,
  };
}

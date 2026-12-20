import React, { useEffect, useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import { subscribeSharedSpaces } from '../services/sharedSpacesService';
import {
  subscribeSpaceHabitLogs,
  type SpaceHabitLogDoc,
} from '../services/spaceModulesSync';
import type { SharedSpace } from '../types/sharedSpaces';

interface SharedHabitMemberDotsProps {
  spaceId: string;
  spaceName?: string | null;
  habitId: string;
  dateYmd: string;
  uid: string;
  isTestMode: boolean;
}

function initialsOf(name: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export const SharedHabitMemberDots: React.FC<SharedHabitMemberDotsProps> = ({
  spaceId,
  spaceName,
  habitId,
  dateYmd,
  uid,
  isTestMode,
}) => {
  const [space, setSpace] = useState<SharedSpace | null>(null);
  const [logs, setLogs] = useState<SpaceHabitLogDoc[]>([]);

  useEffect(() => {
    if (!uid || !spaceId) {
      setSpace(null);
      return;
    }
    return subscribeSharedSpaces({
      uid,
      isTestMode,
      onSpaces: (list) => {
        setSpace(list.find((s) => s.id === spaceId) || null);
      },
    });
  }, [uid, spaceId, isTestMode]);

  useEffect(() => {
    if (!uid || !spaceId || !habitId) {
      setLogs([]);
      return;
    }
    return subscribeSpaceHabitLogs(spaceId, habitId, uid, isTestMode, setLogs);
  }, [spaceId, habitId, uid, isTestMode]);

  const members = useMemo(() => {
    const map = new Map<string, { uid: string; name: string; done: boolean }>();
    const names = space?.memberNames || {};
    const ids = space?.memberIds || [];
    for (const mUid of ids) {
      map.set(mUid, {
        uid: mUid,
        name: names[mUid] || 'Membro',
        done: false,
      });
    }
    for (const log of logs) {
      if (log.date !== dateYmd) continue;
      const prev = map.get(log.uid);
      map.set(log.uid, {
        uid: log.uid,
        name: prev?.name || log.displayName || 'Membro',
        done: Boolean(log.completed),
      });
    }
    return Array.from(map.values());
  }, [space, logs, dateYmd]);

  if (members.length === 0 && !spaceName) return null;

  const doneCount = members.filter((m) => m.done).length;

  return (
    <div
      className="flex shrink-0 items-center gap-1"
      aria-label={`Progresso do grupo em ${spaceName || 'espaço compartilhado'}: ${doneCount} de ${members.length} concluíram hoje`}
    >
      {members.map((member) => (
        <span
          key={member.uid}
          title={`${member.name}: ${member.done ? 'concluiu hoje' : 'pendente hoje'}`}
          className={`inline-flex h-6 min-w-[24px] items-center justify-center rounded-full border px-1 text-[10px] font-semibold tabular-nums transition-colors ${
            member.done
              ? 'border-[var(--status-ok)] bg-[var(--status-ok)] text-white'
              : 'border-[var(--border-strong)] bg-[var(--surface-subtle)] text-[var(--muted)]'
          }`}
        >
          {member.done ? (
            <Check className="h-3 w-3" strokeWidth={2.5} aria-hidden="true" />
          ) : (
            initialsOf(member.name)
          )}
        </span>
      ))}
    </div>
  );
};

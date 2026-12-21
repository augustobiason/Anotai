import React, { useEffect, useState } from 'react';
import { Heart, Layers, Lock, Users } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { subscribeSharedSpaces } from '../services/sharedSpacesService';
import type { SharedSpace, SharedSpaceType } from '../types/sharedSpaces';

export type SharedScopeKind = 'private' | 'couple' | 'space';

export interface SharedScopeSelection {
  scope: SharedScopeKind;
  spaceId: string | null;
  spaceName: string | null;
  spaceType: SharedSpaceType | null;
}

interface SharedScopeSelectorProps {
  uid: string;
  isTestMode: boolean;
  value: SharedScopeSelection;
  onChange: (next: SharedScopeSelection) => void;
  label?: string;
  allowCouple?: boolean;
  id?: string;
  compact?: boolean;
}

export function buildSharedScopeValueKey(sel: SharedScopeSelection): string {
  if (sel.scope === 'private') return 'private';
  if (sel.scope === 'couple' && !sel.spaceId) return 'couple';
  if (sel.spaceId) return `space:${sel.spaceId}`;
  return 'private';
}

export const SharedScopeSelector: React.FC<SharedScopeSelectorProps> = ({
  uid,
  isTestMode,
  value,
  onChange,
  label = 'Compartilhar com...',
  allowCouple = true,
  id,
  compact = false,
}) => {
  const { coupleModeEnabled } = useAuth();
  const [spaces, setSpaces] = useState<SharedSpace[]>([]);
  const effectiveAllowCouple = allowCouple && coupleModeEnabled;

  useEffect(() => {
    if (!uid) {
      setSpaces([]);
      return;
    }
    return subscribeSharedSpaces({
      uid,
      isTestMode,
      onSpaces: (next) => setSpaces(next),
    });
  }, [uid, isTestMode]);

  const coupleSpace = spaces.find((s) => s.type === 'couple') || null;
  const friendSpaces = spaces.filter((s) => s.type === 'friend');
  const groupSpaces = spaces.filter((s) => s.type === 'group');

  const isCoupleValue = value.scope === 'couple' || value.spaceType === 'couple';
  const selectedKey =
    !effectiveAllowCouple && isCoupleValue ? 'private' : buildSharedScopeValueKey(value);

  const handleChange = (key: string) => {
    if (key === 'private') {
      onChange({ scope: 'private', spaceId: null, spaceName: null, spaceType: null });
      return;
    }
    if (key === 'couple') {
      if (!effectiveAllowCouple) return;
      onChange({
        scope: 'couple',
        spaceId: coupleSpace?.id || null,
        spaceName: coupleSpace?.name || 'Casal',
        spaceType: 'couple',
      });
      return;
    }
    if (key.startsWith('space:')) {
      const spId = key.slice(6);
      const found = spaces.find((s) => s.id === spId);
      if (found) {
        if (found.type === 'couple' && !effectiveAllowCouple) return;
        onChange({
          scope: found.type === 'couple' ? 'couple' : 'space',
          spaceId: found.id,
          spaceName: found.name,
          spaceType: found.type,
        });
      }
    }
  };

  const ActiveIcon =
    value.scope === 'private' || (!effectiveAllowCouple && isCoupleValue)
      ? Lock
      : isCoupleValue
        ? Heart
        : value.spaceType === 'group'
          ? Layers
          : Users;

  return (
    <div className={compact ? 'min-w-0' : 'space-y-1'}>
      {label && (
        <label
          htmlFor={id}
          className="mb-1 flex items-center gap-1.5 text-xs font-medium text-[var(--muted)]"
        >
          <ActiveIcon className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
          <span>{label}</span>
        </label>
      )}
      <select
        id={id}
        value={selectedKey}
        onChange={(e) => handleChange(e.target.value)}
        className={`w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 text-[16px] text-[var(--foreground)] sm:text-xs ${
          compact ? 'min-h-[40px] py-1.5' : 'min-h-[44px] py-2'
        }`}
      >
        <option value="private">Privado (só você)</option>
        {effectiveAllowCouple && (
          <option value={coupleSpace ? `space:${coupleSpace.id}` : 'couple'}>
            {coupleSpace ? `Casal · ${coupleSpace.name.replace(/^Casal\s*·\s*/i, '')}` : 'Casal'}
          </option>
        )}
        {friendSpaces.length > 0 && (
          <optgroup label="Amigos">
            {friendSpaces.map((s) => (
              <option key={s.id} value={`space:${s.id}`}>
                Amigo · {s.name}
              </option>
            ))}
          </optgroup>
        )}
        {groupSpaces.length > 0 && (
          <optgroup label="Grupos">
            {groupSpaces.map((s) => (
              <option key={s.id} value={`space:${s.id}`}>
                Grupo · {s.name} ({s.memberIds.length})
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </div>
  );
};

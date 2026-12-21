import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Heart,
  Layers,
  Pencil,
  Plus,
  Trash2,
  Unlink,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  GROUP_NAME_SUGGESTIONS,
  addFriendSpace,
  clearCouplePartnerDesignation,
  createOrUpdateGroupSpace,
  deriveContactsFromSpaces,
  designateCouplePartner,
  getCachedContactEmails,
  removeSharedSpace,
  subscribeSharedSpaces,
  syncCoupleSpaceMirror,
} from '../../services/sharedSpacesService';
import { resolveUserDocCoupleId } from '../../modules/financeiro/services/shoppingSync';
import type { PartnerLink } from '../../modules/financeiro/types/finance';
import type { SharedPersonContact, SharedSpace } from '../../types/sharedSpaces';

interface PeopleAndGroupsSectionProps {
  uid: string;
  displayName: string;
  isTestMode: boolean;
  partnerLink: PartnerLink | null;
  coupleModeEnabled?: boolean;
  onToggleCoupleMode?: (enabled: boolean) => Promise<void> | void;
  onPartnerChanged: () => Promise<void> | void;
  notify: (text: string, tone?: 'neutral' | 'ok' | 'alert') => void;
  hideInviteCodeCard?: boolean;
  initialEditGroupId?: string | null;
  onInitialEditGroupConsumed?: () => void;
}

export function PeopleAndGroupsSection({
  uid,
  displayName,
  isTestMode,
  partnerLink,
  coupleModeEnabled = false,
  onToggleCoupleMode,
  onPartnerChanged,
  notify,
  hideInviteCodeCard = false,
  initialEditGroupId = null,
  onInitialEditGroupConsumed,
}: PeopleAndGroupsSectionProps) {
  const [togglingCoupleMode, setTogglingCoupleMode] = useState(false);
  const [spaces, setSpaces] = useState<SharedSpace[]>([]);
  const [legacyCoupleId, setLegacyCoupleId] = useState('');

  // Add friend form
  const [friendInput, setFriendInput] = useState('');
  const [friendName, setFriendName] = useState('');
  const [addingFriend, setAddingFriend] = useState(false);
  const [friendError, setFriendError] = useState('');

  // Partner switching
  const [busyPartnerUid, setBusyPartnerUid] = useState<string | null>(null);
  const [confirmUnlinkPartner, setConfirmUnlinkPartner] = useState(false);

  // Contact remove confirmation
  const [confirmRemoveFriendId, setConfirmRemoveFriendId] = useState<string | null>(null);

  // Group form (create or edit)
  const [groupFormOpen, setGroupFormOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<SharedSpace | null>(null);
  const [groupName, setGroupName] = useState('');
  const [selectedMemberUids, setSelectedMemberUids] = useState<string[]>([]);
  const [savingGroup, setSavingGroup] = useState(false);
  const [groupError, setGroupError] = useState('');
  const [confirmRemoveGroupId, setConfirmRemoveGroupId] = useState<string | null>(null);

  // Subscribe in real time to shared_spaces/{spaceId}
  useEffect(() => {
    if (!uid) {
      setSpaces([]);
      return;
    }
    const unsub = subscribeSharedSpaces({
      uid,
      isTestMode,
      onSpaces: (next) => setSpaces(next),
    });
    return () => unsub();
  }, [uid, isTestMode]);

  // Resolve existing coupleId (backwards-compatible)
  useEffect(() => {
    let cancelled = false;
    if (!uid) return;

    if (isTestMode) {
      setLegacyCoupleId(partnerLink ? 'couple_sandbox_casal' : '');
      return;
    }

    void resolveUserDocCoupleId(uid, false, false)
      .then((cid) => {
        if (!cancelled) setLegacyCoupleId(cid || '');
      })
      .catch(() => {
        if (!cancelled) setLegacyCoupleId('');
      });

    return () => {
      cancelled = true;
    };
  }, [uid, displayName, isTestMode, partnerLink]);

  // Mirror legacy couple link into shared_spaces so the list stays unified
  useEffect(() => {
    if (!uid || !partnerLink?.partnerUid) return;
    const alreadyMirrored = spaces.some(
      (s) =>
        s.type === 'couple' &&
        s.memberIds.includes(partnerLink.partnerUid) &&
        (!legacyCoupleId || s.legacyCoupleId === legacyCoupleId)
    );
    if (alreadyMirrored) return;
    void syncCoupleSpaceMirror({
      currentUid: uid,
      currentDisplayName: displayName,
      partner: partnerLink,
      legacyCoupleId,
      isTestMode,
    });
  }, [uid, displayName, partnerLink, legacyCoupleId, isTestMode, spaces]);

  const contacts = useMemo(() => {
    const emailCache = uid ? getCachedContactEmails(uid) : {};
    return deriveContactsFromSpaces(spaces, uid, partnerLink, emailCache);
  }, [spaces, uid, partnerLink]);

  const groups = useMemo(
    () =>
      spaces
        .filter((s) => s.type === 'group')
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
    [spaces]
  );

  // Auto-open group editor if requested via deep link (e.g., from Splitwise gear icon)
  useEffect(() => {
    if (!initialEditGroupId || groups.length === 0) return;
    const match = groups.find((g) => g.id === initialEditGroupId);
    if (!match) return;
    setEditingGroup(match);
    setGroupName(match.name);
    setSelectedMemberUids(match.memberIds.filter((id) => id !== uid));
    setGroupError('');
    setGroupFormOpen(true);
    onInitialEditGroupConsumed?.();
  }, [initialEditGroupId, groups, uid, onInitialEditGroupConsumed]);


  const handleAddFriend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uid || !friendInput.trim() || addingFriend) return;
    setAddingFriend(true);
    setFriendError('');
    try {
      const { resolved } = await addFriendSpace({
        currentUid: uid,
        currentDisplayName: displayName,
        input: friendInput.trim(),
        customName: friendName.trim() || undefined,
        isTestMode,
      });
      setFriendInput('');
      setFriendName('');
      notify(`${resolved.displayName} adicionado aos seus contatos.`, 'ok');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Não foi possível adicionar esta pessoa.';
      setFriendError(msg);
      notify(msg, 'alert');
    } finally {
      setAddingFriend(false);
    }
  };

  const handlePromoteToPartner = async (contact: SharedPersonContact) => {
    if (!uid || busyPartnerUid) return;
    setBusyPartnerUid(contact.uid);
    try {
      const partner = await designateCouplePartner({
        currentUid: uid,
        currentDisplayName: displayName,
        contact,
        existingCoupleId: legacyCoupleId,
        isTestMode,
      });
      await onPartnerChanged();
      notify(`${partner.partnerName} definido como Parceiro(a) (Casal).`, 'ok');
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Não foi possível definir como Parceiro(a).',
        'alert'
      );
    } finally {
      setBusyPartnerUid(null);
    }
  };

  const handleUnlinkPartner = async () => {
    if (!uid || busyPartnerUid) return;
    setBusyPartnerUid('unlink');
    try {
      await clearCouplePartnerDesignation({ currentUid: uid, isTestMode });
      setConfirmUnlinkPartner(false);
      await onPartnerChanged();
      notify('Vínculo de Parceiro(a) (Casal) removido.', 'neutral');
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Não foi possível desvincular o Casal.',
        'alert'
      );
    } finally {
      setBusyPartnerUid(null);
    }
  };

  const handleRemoveFriend = async (contact: SharedPersonContact) => {
    if (!contact.friendSpaceId) return;
    const space = spaces.find((s) => s.id === contact.friendSpaceId);
    if (!space) return;
    try {
      await removeSharedSpace({ currentUid: uid, space, isTestMode });
      setConfirmRemoveFriendId(null);
      notify(`${contact.displayName} removido dos amigos.`, 'neutral');
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Não foi possível remover este contato.',
        'alert'
      );
    }
  };

  const openCreateGroupForm = () => {
    setEditingGroup(null);
    setGroupName('');
    setSelectedMemberUids([]);
    setGroupError('');
    setGroupFormOpen(true);
  };

  const openEditGroupForm = (group: SharedSpace) => {
    setEditingGroup(group);
    setGroupName(group.name);
    setSelectedMemberUids(group.memberIds.filter((id) => id !== uid));
    setGroupError('');
    setGroupFormOpen(true);
  };

  const toggleGroupMember = (memberUid: string) => {
    setSelectedMemberUids((prev) =>
      prev.includes(memberUid) ? prev.filter((id) => id !== memberUid) : [...prev, memberUid]
    );
  };

  const handleSaveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uid || savingGroup) return;
    const selectedContacts = contacts.filter((c) => selectedMemberUids.includes(c.uid));
    if (!groupName.trim()) {
      setGroupError('Informe um nome para o grupo.');
      return;
    }
    if (selectedContacts.length === 0) {
      setGroupError('Selecione pelo menos um amigo para o grupo.');
      return;
    }
    setSavingGroup(true);
    setGroupError('');
    try {
      await createOrUpdateGroupSpace({
        currentUid: uid,
        currentDisplayName: displayName,
        existingSpace: editingGroup || undefined,
        name: groupName.trim(),
        selectedContacts,
        isTestMode,
      });
      notify(
        editingGroup
          ? `Grupo "${groupName.trim()}" atualizado.`
          : `Grupo "${groupName.trim()}" criado.`,
        'ok'
      );
      setGroupFormOpen(false);
      setEditingGroup(null);
      setGroupName('');
      setSelectedMemberUids([]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Não foi possível salvar o grupo.';
      setGroupError(msg);
      notify(msg, 'alert');
    } finally {
      setSavingGroup(false);
    }
  };

  const handleRemoveGroup = async (group: SharedSpace) => {
    try {
      await removeSharedSpace({ currentUid: uid, space: group, isTestMode });
      setConfirmRemoveGroupId(null);
      notify(
        group.createdBy === uid
          ? `Grupo "${group.name}" excluído.`
          : `Você saiu do grupo "${group.name}".`,
        'neutral'
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Não foi possível remover o grupo.',
        'alert'
      );
    }
  };

  return (
    <div className="space-y-8">
      {/* Cabeçalho informativo (opcional fora da página de Perfil) */}
      {!hideInviteCodeCard && (
        <section className="space-y-3">
          <div className="flex items-start gap-2.5">
            <Users className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
            <div>
              <h2 className="font-display text-lg font-semibold">Pessoas &amp; Grupos</h2>
              <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-[var(--muted)]">
                Adicione amigos pelo <strong>@username</strong> único (definido na Página de
                Perfil)
                {coupleModeEnabled ? (
                  <>
                    , defina quem é o seu <strong>Parceiro(a) (Casal)</strong>
                  </>
                ) : null}{' '}
                e organize grupos personalizados.
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Seletor principal: Ativar Modo Casal */}
      {onToggleCoupleMode && (
        <section className={hideInviteCodeCard ? '' : 'border-t border-[var(--border)] pt-6'}>
          <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="flex min-w-0 items-start gap-3">
              <div
                aria-hidden="true"
                className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                  coupleModeEnabled
                    ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--muted)]'
                }`}
              >
                <Heart className="h-4 w-4" strokeWidth={1.75} />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[var(--foreground)]">
                  Ativar Modo Casal
                </p>
                <p className="mt-0.5 max-w-xl text-xs leading-relaxed text-[var(--muted)]">
                  {coupleModeEnabled
                    ? 'Recursos compartilhados de casal visíveis no Financeiro, Compras, Projetos, Alimentação e Hábitos.'
                    : 'Ative para vincular um(a) parceiro(a) e exibir opções de divisão 50/50 e compartilhamento em casal.'}
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={coupleModeEnabled}
              aria-label="Ativar Modo Casal"
              disabled={togglingCoupleMode}
              onClick={() => {
                if (togglingCoupleMode) return;
                setTogglingCoupleMode(true);
                void Promise.resolve(onToggleCoupleMode(!coupleModeEnabled)).finally(() => {
                  setTogglingCoupleMode(false);
                });
              }}
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:opacity-50 ${
                coupleModeEnabled
                  ? 'border-[var(--accent)] bg-[var(--accent)]'
                  : 'border-[var(--border)] bg-[var(--surface-subtle)]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                  coupleModeEnabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </section>
      )}

      {/* Parceiro(a) (Casal) — exibido somente quando Modo Casal está ativo */}
      {coupleModeEnabled && (
        <section className="space-y-3 border-t border-[var(--border)] pt-6">
          <div className="flex items-start gap-2.5">
            <Heart className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
            <div>
              <h3 className="font-display text-base font-semibold">Parceiro(a) (Casal)</h3>
              <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-[var(--muted)]">
                Mantém o <span className="font-mono-tabular">coupleId</span> atual e os módulos
                compartilhados do casal (Financeiro 50/50, Lista de Compras e Alimentação Planejada).
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
            {partnerLink ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-semibold text-[var(--foreground)]">
                      {partnerLink.partnerName}
                    </p>
                    <span className="inline-flex items-center gap-1 rounded-md border border-[var(--accent)] bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                      <Heart className="h-3 w-3" strokeWidth={1.75} />
                      Casal ativo
                    </span>
                  </div>
                  <p className="font-mono-tabular mt-0.5 truncate text-xs text-[var(--muted)]">
                    {partnerLink.partnerEmail || partnerLink.partnerUid}
                  </p>
                  {legacyCoupleId && (
                    <p className="font-mono-tabular mt-1 truncate text-[11px] text-[var(--muted)] tabular-nums">
                      Espaço do casal: {legacyCoupleId}
                    </p>
                  )}
                </div>

                {confirmUnlinkPartner ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyPartnerUid === 'unlink'}
                      onClick={() => void handleUnlinkPartner()}
                      className="inline-flex min-h-[44px] items-center rounded-lg bg-[var(--status-alert)] px-3.5 text-xs font-medium text-white disabled:opacity-50"
                    >
                      {busyPartnerUid === 'unlink' ? 'Desvinculando...' : 'Confirmar'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmUnlinkPartner(false)}
                      className="inline-flex min-h-[44px] items-center rounded-lg border border-[var(--border)] px-3 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmUnlinkPartner(true)}
                    className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
                  >
                    <Unlink className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Desvincular</span>
                  </button>
                )}
              </div>
            ) : (
              <p className="text-xs leading-relaxed text-[var(--muted)]">
                Nenhum parceiro(a) definido ainda. Adicione um amigo abaixo pelo{' '}
                <strong>@username</strong> e toque em <strong>Definir como Parceiro(a)</strong>.
              </p>
            )}
          </div>
        </section>
      )}

      {/* Adicionar Amigo & Lista de Pessoas */}
      <section className="space-y-4 border-t border-[var(--border)] pt-6">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <UserPlus className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
            <div>
              <h3 className="font-display text-base font-semibold">Amigos e contatos</h3>
              <p className="mt-0.5 text-xs text-[var(--muted)]">
                Busque diretamente pelo <span className="font-mono-tabular">@username</span> (ou
                e-mail cadastrado).
              </p>
            </div>
          </div>
          <span className="font-mono-tabular text-xs font-medium text-[var(--muted)] tabular-nums">
            {contacts.length} {contacts.length === 1 ? 'contato' : 'contatos'}
          </span>
        </div>

        <form
          onSubmit={(e) => void handleAddFriend(e)}
          className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1.4fr_1fr_auto] sm:items-end">
            <div className="min-w-0">
              <label
                htmlFor="friend-lookup-input"
                className="mb-1 block text-xs font-medium text-[var(--muted)]"
              >
                @username do amigo (ou e-mail)
              </label>
              <input
                id="friend-lookup-input"
                type="text"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={friendInput}
                onChange={(e) => {
                  setFriendInput(e.target.value);
                  if (friendError) setFriendError('');
                }}
                placeholder="@maria.s ou amigo@exemplo.com"
                className="min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-[16px] text-[var(--foreground)] sm:text-xs"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor="friend-name-input"
                className="mb-1 block text-xs font-medium text-[var(--muted)]"
              >
                Apelido ou nome (opcional)
              </label>
              <input
                id="friend-name-input"
                type="text"
                value={friendName}
                onChange={(e) => setFriendName(e.target.value)}
                placeholder="Ex.: Ana, Lucas..."
                maxLength={80}
                className="min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-[16px] text-[var(--foreground)] sm:text-xs"
              />
            </div>

            <button
              type="submit"
              disabled={addingFriend || !friendInput.trim()}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              <UserPlus className="h-4 w-4" strokeWidth={1.75} />
              <span>{addingFriend ? 'Adicionando...' : 'Adicionar'}</span>
            </button>
          </div>

          {friendError && (
            <p role="alert" className="text-xs text-[var(--status-alert)]">
              {friendError}
            </p>
          )}
        </form>

        {contacts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border)] px-4 py-6 text-center text-xs text-[var(--muted)]">
            Você ainda não adicionou nenhum amigo. Use o campo acima para começar.
          </div>
        ) : (
          <ul className="space-y-2">
            {contacts.map((contact) => {
              const initial = (contact.displayName || 'C').slice(0, 1).toUpperCase();
              const isBusy = busyPartnerUid === contact.uid;
              const confirmingRemove = confirmRemoveFriendId === contact.uid;

              return (
                <li
                  key={contact.uid}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div
                      aria-hidden="true"
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${
                        coupleModeEnabled && contact.isCouplePartner
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--foreground)]'
                      }`}
                    >
                      {initial}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-medium text-[var(--foreground)]">
                          {contact.displayName}
                        </span>
                        {coupleModeEnabled && contact.isCouplePartner && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-[var(--accent)] bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                            <Heart className="h-3 w-3" strokeWidth={1.75} />
                            Parceiro(a) (Casal)
                          </span>
                        )}
                      </div>
                      <p className="font-mono-tabular truncate text-xs text-[var(--muted)]">
                        {contact.email || contact.uid}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {coupleModeEnabled && !contact.isCouplePartner && (
                      <button
                        type="button"
                        disabled={Boolean(busyPartnerUid)}
                        onClick={() => void handlePromoteToPartner(contact)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 text-xs font-medium text-[var(--foreground)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
                      >
                        <Heart className="h-3.5 w-3.5" strokeWidth={1.75} />
                        <span>{isBusy ? 'Definindo...' : 'Definir como Parceiro(a)'}</span>
                      </button>
                    )}

                    {contact.friendSpaceId && !confirmingRemove && (
                      <button
                        type="button"
                        onClick={() => setConfirmRemoveFriendId(contact.uid)}
                        aria-label={`Remover ${contact.displayName}`}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted)] transition-colors hover:border-[var(--status-alert)] hover:text-[var(--status-alert)]"
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                      </button>
                    )}

                    {confirmingRemove && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleRemoveFriend(contact)}
                          className="inline-flex min-h-[44px] items-center rounded-lg bg-[var(--status-alert)] px-3 text-xs font-medium text-white"
                        >
                          Remover
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRemoveFriendId(null)}
                          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[var(--border)] text-[var(--foreground)]"
                          aria-label="Cancelar remoção"
                        >
                          <X className="h-4 w-4" strokeWidth={1.75} />
                        </button>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Grupos Personalizados */}
      <section className="space-y-4 border-t border-[var(--border)] pt-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Layers className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
            <div>
              <h3 className="font-display text-base font-semibold">Grupos personalizados</h3>
              <p className="mt-0.5 text-xs text-[var(--muted)]">
                Crie grupos como Viagem, Churrasco ou Casa reunindo múltiplos amigos em tempo real.
              </p>
            </div>
          </div>

          {!groupFormOpen && (
            <button
              type="button"
              onClick={openCreateGroupForm}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)]"
            >
              <Plus className="h-4 w-4" strokeWidth={1.75} />
              <span>Novo grupo</span>
            </button>
          )}
        </div>

        {groupFormOpen && (
          <form
            onSubmit={(e) => void handleSaveGroup(e)}
            className="space-y-4 rounded-xl border border-[var(--accent)]/40 bg-[var(--surface)] p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-[var(--foreground)]">
                {editingGroup ? 'Editar grupo' : 'Novo grupo'}
              </p>
              <button
                type="button"
                onClick={() => setGroupFormOpen(false)}
                aria-label="Fechar formulário de grupo"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)]"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="group-name-input"
                className="block text-xs font-medium text-[var(--muted)]"
              >
                Nome do grupo
              </label>
              <input
                id="group-name-input"
                type="text"
                value={groupName}
                onChange={(e) => {
                  setGroupName(e.target.value);
                  if (groupError) setGroupError('');
                }}
                placeholder="Ex.: Viagem de fim de ano"
                maxLength={120}
                className="min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-[16px] text-[var(--foreground)] sm:text-xs"
              />
              {!editingGroup && (
                <div className="flex flex-wrap gap-1.5">
                  {GROUP_NAME_SUGGESTIONS.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => {
                        setGroupName(suggestion);
                        if (groupError) setGroupError('');
                      }}
                      className={`inline-flex min-h-[36px] items-center rounded-md border px-2.5 text-xs font-medium transition-colors ${
                        groupName === suggestion
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'border-[var(--border)] bg-[var(--background)] text-[var(--muted)] hover:text-[var(--foreground)]'
                      }`}
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-[var(--muted)]">
                Selecione os participantes ({selectedMemberUids.length} selecionado
                {selectedMemberUids.length === 1 ? '' : 's'})
              </p>

              {contacts.length === 0 ? (
                <p className="rounded-lg border border-dashed border-[var(--border)] px-3 py-3 text-xs text-[var(--muted)]">
                  Adicione pelo menos um amigo acima antes de criar um grupo.
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {contacts.map((contact) => {
                    const checked = selectedMemberUids.includes(contact.uid);
                    return (
                      <label
                        key={contact.uid}
                        className={`flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-xs transition-colors ${
                          checked
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--foreground)]'
                            : 'border-[var(--border)] bg-[var(--background)] text-[var(--foreground)] hover:bg-[var(--surface-subtle)]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            toggleGroupMember(contact.uid);
                            if (groupError) setGroupError('');
                          }}
                          className="h-4 w-4 accent-[var(--accent)]"
                        />
                        <span className="min-w-0 flex-1 truncate font-medium">
                          {contact.displayName}
                        </span>
                        {coupleModeEnabled && contact.isCouplePartner && (
                          <span className="shrink-0 text-[11px] text-[var(--accent)]">Casal</span>
                        )}
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {groupError && (
              <p role="alert" className="text-xs text-[var(--status-alert)]">
                {groupError}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="submit"
                disabled={savingGroup || contacts.length === 0}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                <Check className="h-4 w-4" strokeWidth={1.75} />
                <span>{savingGroup ? 'Salvando...' : editingGroup ? 'Salvar alterações' : 'Criar grupo'}</span>
              </button>
              <button
                type="button"
                onClick={() => setGroupFormOpen(false)}
                className="inline-flex min-h-[44px] items-center rounded-lg border border-[var(--border)] px-3.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-subtle)]"
              >
                Cancelar
              </button>
            </div>
          </form>
        )}

        {groups.length === 0 && !groupFormOpen ? (
          <div className="rounded-xl border border-dashed border-[var(--border)] px-4 py-6 text-center text-xs text-[var(--muted)]">
            Nenhum grupo criado ainda. Toque em <strong>Novo grupo</strong> para organizar Viagem,
            Churrasco ou Casa.
          </div>
        ) : (
          <ul className="space-y-2">
            {groups.map((group) => {
              const memberLabels = group.memberIds.map((memberUid) => {
                if (memberUid === uid) return 'Você';
                return group.memberNames[memberUid] || `Contato (${memberUid.slice(0, 6)})`;
              });
              const confirmingDelete = confirmRemoveGroupId === group.id;
              const isCreator = group.createdBy === uid;

              return (
                <li
                  key={group.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm font-semibold text-[var(--foreground)]">
                        {group.name}
                      </p>
                      <span className="font-mono-tabular rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--muted)] tabular-nums">
                        {group.memberIds.length}{' '}
                        {group.memberIds.length === 1 ? 'pessoa' : 'pessoas'}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-[var(--muted)]">
                      {memberLabels.join(', ')}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEditGroupForm(group)}
                      aria-label={`Editar grupo ${group.name}`}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
                    >
                      <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>Editar</span>
                    </button>

                    {confirmingDelete ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleRemoveGroup(group)}
                          className="inline-flex min-h-[44px] items-center rounded-lg bg-[var(--status-alert)] px-3 text-xs font-medium text-white"
                        >
                          {isCreator ? 'Excluir' : 'Sair'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRemoveGroupId(null)}
                          aria-label="Cancelar"
                          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[var(--border)] text-[var(--foreground)]"
                        >
                          <X className="h-4 w-4" strokeWidth={1.75} />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmRemoveGroupId(group.id)}
                        aria-label={isCreator ? `Excluir grupo ${group.name}` : `Sair do grupo ${group.name}`}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted)] transition-colors hover:border-[var(--status-alert)] hover:text-[var(--status-alert)]"
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

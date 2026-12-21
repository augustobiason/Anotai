import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AtSign,
  Check,
  Compass,
  Copy,
  Mail,
  Settings,
  ShieldCheck,
  UserRound,
  Users,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useAnotai } from '../../context/AnotaiContext';
import {
  PARTNER_LINK_CHANGED_EVENT,
  loadFinanceStoreSummary,
} from '../../modules/financeiro/services/unifiedFinanceSync';
import type { PartnerLink } from '../../modules/financeiro/types/finance';
import {
  claimUsername,
  loadMyUsername,
  normalizeUsername,
  validateUsername,
} from '../../services/usernameService';
import { SANDBOX_TEST_UID, toAppPath } from '../../utils/rbac';
import { PeopleAndGroupsSection } from '../settings/PeopleAndGroupsSection';
import { AreasView } from './AreasView';

export type ProfileSectionId = 'grupos' | 'areas';

function readProfileQueryFromLocation(): {
  section: ProfileSectionId | null;
  groupId: string | null;
} {
  if (typeof window === 'undefined') return { section: null, groupId: null };
  const params = new URLSearchParams(window.location.search);
  const rawSection = params.get('section');
  const section: ProfileSectionId | null =
    rawSection === 'grupos' || rawSection === 'areas' ? rawSection : null;
  const rawGroup = params.get('group');
  return { section, groupId: rawGroup && rawGroup.trim() ? rawGroup.trim() : null };
}

function getInitials(name: string): string {
  const parts = (name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'AN';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function ProfileView() {
  const {
    user,
    userProfile,
    isAdmin,
    hasAnotaiAccess,
    isTestMode,
    coupleModeEnabled,
    setCoupleModeEnabled,
  } = useAuth();
  const {
    openSettingsTab,
    profileFocusSection,
    profileFocusGroupId,
    clearProfileFocus,
    setSelectedAreaId,
    notify,
  } = useAnotai();

  const canManageAreas = hasAnotaiAccess || isAdmin || isTestMode;
  const effectiveUid = isTestMode ? SANDBOX_TEST_UID : user?.uid ?? '';
  const displayName =
    user?.displayName ||
    userProfile?.displayName ||
    (isTestMode ? 'Você (Sandbox)' : 'Minha conta');
  const email = user?.email || userProfile?.email || '';
  const photoURL = user?.photoURL || null;

  const [avatarFailed, setAvatarFailed] = useState(false);

  // @username state
  const [savedUsername, setSavedUsername] = useState(() =>
    normalizeUsername(userProfile?.username || '')
  );
  const [usernameInput, setUsernameInput] = useState(() =>
    normalizeUsername(userProfile?.username || '')
  );
  const [savingUsername, setSavingUsername] = useState(false);
  const [usernameError, setUsernameError] = useState('');
  const [usernameSuccess, setUsernameSuccess] = useState('');
  const [copiedUsername, setCopiedUsername] = useState(false);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [partnerLink, setPartnerLink] = useState<PartnerLink | null>(null);

  const [activeSection, setActiveSection] = useState<ProfileSectionId>(() => {
    if (profileFocusSection) {
      if (profileFocusSection === 'areas' && !canManageAreas) return 'grupos';
      return profileFocusSection;
    }
    const q = readProfileQueryFromLocation();
    if (q.section === 'areas' && canManageAreas) return 'areas';
    return 'grupos';
  });

  const [pendingEditGroupId, setPendingEditGroupId] = useState<string | null>(() => {
    if (profileFocusGroupId) return profileFocusGroupId;
    return readProfileQueryFromLocation().groupId;
  });

  // Reset avatar fallback when photoURL changes
  useEffect(() => {
    setAvatarFailed(false);
  }, [photoURL]);

  // Load current @username from Firestore / sandbox
  useEffect(() => {
    let cancelled = false;
    if (!effectiveUid) return;
    void loadMyUsername(effectiveUid, isTestMode).then((found) => {
      if (cancelled) return;
      if (found) {
        setSavedUsername(found);
        setUsernameInput(found);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [effectiveUid, isTestMode]);

  // Load current partner link
  const refreshPartnerLink = useCallback(async () => {
    if (!effectiveUid) {
      setPartnerLink(null);
      return;
    }
    try {
      const summary = await loadFinanceStoreSummary(effectiveUid, isTestMode);
      setPartnerLink(summary.partnerLink);
    } catch {
      // ignore offline/uninitialized errors
    }
  }, [effectiveUid, isTestMode]);

  useEffect(() => {
    void refreshPartnerLink();
    const onPartnerEvent = () => void refreshPartnerLink();
    window.addEventListener(PARTNER_LINK_CHANGED_EVENT, onPartnerEvent);
    return () => window.removeEventListener(PARTNER_LINK_CHANGED_EVENT, onPartnerEvent);
  }, [refreshPartnerLink]);

  // Respond to explicit focus requests from context (e.g., Splitwise gear button or Areas link)
  useEffect(() => {
    if (!profileFocusSection && !profileFocusGroupId) return;
    if (profileFocusSection === 'areas' && canManageAreas) {
      setActiveSection('areas');
    } else if (profileFocusSection === 'grupos' || profileFocusGroupId) {
      setActiveSection('grupos');
    }
    if (profileFocusGroupId) {
      setPendingEditGroupId(profileFocusGroupId);
    }
    clearProfileFocus();
  }, [profileFocusSection, profileFocusGroupId, canManageAreas, clearProfileFocus]);

  // Sync section on browser back/forward
  useEffect(() => {
    const onPopState = () => {
      const q = readProfileQueryFromLocation();
      if (q.section === 'areas' && canManageAreas) {
        setActiveSection('areas');
      } else if (q.section === 'grupos') {
        setActiveSection('grupos');
      }
      if (q.groupId) {
        setPendingEditGroupId(q.groupId);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [canManageAreas]);

  const selectSection = useCallback(
    (section: ProfileSectionId) => {
      const next = section === 'areas' && !canManageAreas ? 'grupos' : section;
      setActiveSection(next);
      if (next !== 'areas') {
        setSelectedAreaId(null);
      }
      if (typeof window !== 'undefined') {
        window.history.replaceState({}, '', toAppPath(`/perfil?section=${next}`));
      }
    },
    [canManageAreas, setSelectedAreaId]
  );

  const handleSaveUsername = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveUid || savingUsername) return;
    setUsernameError('');
    setUsernameSuccess('');
    const check = validateUsername(usernameInput);
    if (!check.valid) {
      setUsernameError(check.error || 'Username inválido.');
      return;
    }
    if (check.normalized === savedUsername) {
      setUsernameSuccess(`@${savedUsername} já está salvo.`);
      return;
    }
    setSavingUsername(true);
    try {
      const saved = await claimUsername({
        uid: effectiveUid,
        displayName,
        photoURL,
        nextUsername: check.normalized,
        previousUsername: savedUsername,
        isTestMode,
      });
      setSavedUsername(saved);
      setUsernameInput(saved);
      setUsernameSuccess(`Username @${saved} salvo com sucesso.`);
      notify(`Seu username agora é @${saved}.`, 'ok');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Não foi possível salvar este username.';
      setUsernameError(msg);
      notify(msg, 'alert');
    } finally {
      setSavingUsername(false);
    }
  };

  const handleCopyUsername = async () => {
    if (!savedUsername) return;
    try {
      await navigator.clipboard.writeText(`@${savedUsername}`);
      setCopiedUsername(true);
      notify(`@${savedUsername} copiado.`, 'ok');
      window.setTimeout(() => setCopiedUsername(false), 2000);
    } catch {
      notify('Não foi possível copiar automaticamente.', 'alert');
    }
  };

  const handleCopyEmail = async () => {
    if (!email) return;
    try {
      await navigator.clipboard.writeText(email);
      setCopiedEmail(true);
      notify('E-mail copiado.', 'ok');
      window.setTimeout(() => setCopiedEmail(false), 2000);
    } catch {
      notify('Não foi possível copiar automaticamente.', 'alert');
    }
  };

  const roleLabel = useMemo(() => {
    if (isTestMode) return 'Modo de Teste (Sandbox)';
    if (isAdmin) return 'Admin Master';
    if (hasAnotaiAccess) return 'Acesso completo';
    return 'Acesso personalizado';
  }, [hasAnotaiAccess, isAdmin, isTestMode]);

  const initials = useMemo(() => getInitials(displayName), [displayName]);
  const normalizedDraft = normalizeUsername(usernameInput);
  const isDirty = normalizedDraft !== savedUsername;

  const handleEditGroupConsumed = useCallback(() => {
    setPendingEditGroupId(null);
    if (typeof window !== 'undefined' && window.location.search.includes('group=')) {
      window.history.replaceState({}, '', toAppPath('/perfil?section=grupos'));
    }
  }, []);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-[var(--foreground)]">
            Perfil
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-[var(--muted)]">
            Seus dados de conta, @username único, grupos compartilhados
            {canManageAreas ? ' e áreas da vida.' : '.'}
          </p>
        </div>

        {canManageAreas && (
          <button
            type="button"
            onClick={() => openSettingsTab('geral')}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)]"
          >
            <Settings className="h-3.5 w-3.5 text-[var(--muted)]" strokeWidth={1.75} />
            <span>Configurações</span>
          </button>
        )}
      </header>

      {/* Informações Básicas */}
      <section
        aria-label="Informações básicas do perfil"
        className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6"
      >
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-4">
            {photoURL && !avatarFailed ? (
              <img
                src={photoURL}
                alt={displayName}
                onError={() => setAvatarFailed(true)}
                className="h-16 w-16 shrink-0 rounded-full border border-[var(--border)] object-cover"
              />
            ) : (
              <div
                aria-hidden="true"
                className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border border-[var(--accent)]/30 bg-[var(--accent-soft)] font-display text-xl font-semibold text-[var(--accent)]"
              >
                {initials}
              </div>
            )}

            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate font-display text-xl font-semibold text-[var(--foreground)]">
                  {displayName}
                </h2>
                {savedUsername && (
                  <span className="font-mono-tabular inline-flex items-center rounded-md border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-medium text-[var(--accent)]">
                    @{savedUsername}
                  </span>
                )}
                <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--muted)]">
                  <ShieldCheck className="h-3 w-3 text-[var(--accent)]" strokeWidth={1.75} />
                  {roleLabel}
                </span>
              </div>
              {email ? (
                <p className="flex items-center gap-1.5 truncate text-xs text-[var(--muted)]">
                  <Mail className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <span className="truncate">{email}</span>
                </p>
              ) : (
                <p className="flex items-center gap-1.5 text-xs text-[var(--muted)]">
                  <UserRound className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <span>Perfil conectado</span>
                </p>
              )}
            </div>
          </div>
        </div>

        {/* @username editável & E-mail para convites */}
        <div className="mt-5 grid grid-cols-1 gap-3 border-t border-[var(--border)] pt-4 lg:grid-cols-[1.35fr_1fr]">
          <form
            onSubmit={(e) => void handleSaveUsername(e)}
            className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--background)] px-3.5 py-3"
          >
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="profile-username-input"
                className="text-[11px] font-medium uppercase tracking-wide text-[var(--muted)]"
              >
                Seu @username único
              </label>
              {savedUsername && (
                <button
                  type="button"
                  onClick={() => void handleCopyUsername()}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)] hover:underline"
                >
                  {copiedUsername ? (
                    <>
                      <Check className="h-3 w-3" strokeWidth={2} />
                      <span>Copiado</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" strokeWidth={1.75} />
                      <span>Copiar @{savedUsername}</span>
                    </>
                  )}
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <AtSign
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]"
                  strokeWidth={1.75}
                />
                <input
                  id="profile-username-input"
                  type="text"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={30}
                  value={usernameInput}
                  onChange={(e) => {
                    const raw = e.target.value.replace(/^@+/, '').replace(/\s+/g, '').toLowerCase();
                    setUsernameInput(raw);
                    if (usernameError) setUsernameError('');
                    if (usernameSuccess) setUsernameSuccess('');
                  }}
                  placeholder="seu.nome"
                  className="min-h-[44px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] pl-9 pr-3 font-mono-tabular text-[16px] text-[var(--foreground)] sm:text-xs"
                />
              </div>

              <button
                type="submit"
                disabled={savingUsername || !usernameInput.trim() || (!isDirty && Boolean(savedUsername))}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                <Check className="h-4 w-4" strokeWidth={1.75} />
                <span>{savingUsername ? 'Salvando...' : 'Salvar'}</span>
              </button>
            </div>

            {usernameError ? (
              <p role="alert" className="text-xs text-[var(--status-alert)]">
                {usernameError}
              </p>
            ) : usernameSuccess ? (
              <p className="text-xs text-[var(--status-ok)]">{usernameSuccess}</p>
            ) : (
              <p className="text-[11px] text-[var(--muted)]">
                Use letras minúsculas, números, ponto (.) ou underline (_). Compartilhe para amigos
                adicionarem você.
              </p>
            )}
          </form>

          <div className="flex flex-col justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--background)] px-3.5 py-3">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--muted)]">
                E-mail da conta
              </p>
              <p className="mt-1 truncate text-sm font-medium text-[var(--foreground)]">
                {email || 'Não informado'}
              </p>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-[var(--muted)]">
                Vinculado à sua autenticação Google
              </span>
              <button
                type="button"
                onClick={() => void handleCopyEmail()}
                disabled={!email}
                aria-label="Copiar e-mail"
                className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-50"
              >
                {copiedEmail ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={1.75} />
                    <span>Copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Copiar</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Abas da Página de Perfil */}
      <div
        role="tablist"
        aria-label="Seções do Perfil"
        className={`grid gap-1.5 border-b border-[var(--border)] pb-2.5 sm:flex sm:items-center ${
          canManageAreas ? 'grid-cols-2' : 'grid-cols-1'
        }`}
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeSection === 'grupos'}
          onClick={() => selectSection('grupos')}
          className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors sm:min-h-[40px] sm:shrink-0 sm:whitespace-nowrap ${
            activeSection === 'grupos'
              ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
              : 'border-transparent bg-[var(--surface-subtle)] text-[var(--muted)] hover:text-[var(--foreground)]'
          }`}
        >
          <Users className="h-4 w-4 shrink-0" strokeWidth={1.75} />
          <span className="truncate">
            {coupleModeEnabled ? 'Casal, Amigos & Grupos' : 'Amigos & Grupos'}
          </span>
        </button>

        {canManageAreas && (
          <button
            type="button"
            role="tab"
            aria-selected={activeSection === 'areas'}
            onClick={() => selectSection('areas')}
            className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors sm:min-h-[40px] sm:shrink-0 sm:whitespace-nowrap ${
              activeSection === 'areas'
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                : 'border-transparent bg-[var(--surface-subtle)] text-[var(--muted)] hover:text-[var(--foreground)]'
            }`}
          >
            <Compass className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span className="truncate">Áreas da Vida</span>
          </button>
        )}
      </div>

      {/* Conteúdo das Seções */}
      {activeSection === 'grupos' ? (
        <section
          id="perfil-grupos"
          aria-label={coupleModeEnabled ? 'Casal, Amigos e Grupos' : 'Amigos e Grupos'}
        >
          <PeopleAndGroupsSection
            uid={effectiveUid || SANDBOX_TEST_UID}
            displayName={displayName}
            isTestMode={isTestMode}
            partnerLink={partnerLink}
            coupleModeEnabled={coupleModeEnabled}
            onToggleCoupleMode={async (enabled) => {
              await setCoupleModeEnabled(enabled);
              notify(
                enabled
                  ? 'Modo Casal ativado. Opções de casal exibidas no app.'
                  : 'Modo Casal desativado. Opções de casal ocultadas no app.',
                'ok'
              );
            }}
            onPartnerChanged={refreshPartnerLink}
            notify={notify}
            hideInviteCodeCard
            initialEditGroupId={pendingEditGroupId}
            onInitialEditGroupConsumed={handleEditGroupConsumed}
          />
        </section>
      ) : (
        <section id="perfil-areas" aria-label="Áreas da Vida" className="space-y-4">
          <div className="max-w-2xl">
            <h2 className="font-display text-lg font-semibold text-[var(--foreground)]">
              Áreas da Vida
            </h2>
            <p className="mt-0.5 text-xs leading-relaxed text-[var(--muted)]">
              Organize os pilares contínuos da sua rotina, projetos e registros. Você pode editar,
              reordenar ou criar novas áreas conforme suas prioridades evoluem.
            </p>
          </div>
          <AreasView embedded />
        </section>
      )}
    </div>
  );
}

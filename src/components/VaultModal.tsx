import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  Unlock,
  X,
} from 'lucide-react';
import { useAnotai } from '../context/AnotaiContext';
import { buildRecoverySheetText, validateMasterPassword } from '../utils/crypto';
import { downloadTextFile, formatDateTime } from '../utils/format';

export function VaultModal() {
  const {
    vaultModalMode,
    closeVaultModal,
    records,
    deviceLabel,
    initializeVault,
    unlockVault,
    recoverVaultPassword,
    changeMasterPassword,
    rotateRecoveryKey,
    notify,
  } = useAnotai();

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [recoveryInput, setRecoveryInput] = useState('');
  const [useRecoveryFlow, setUseRecoveryFlow] = useState(false);
  const [showSecrets, setShowSecrets] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Single-view recovery key confirmation state (setup / rotate-recovery)
  const [generatedKey, setGeneratedKey] = useState<string | null>(null);
  const [sealedCount, setSealedCount] = useState<number>(0);
  const [savedKeyConfirmed, setSavedKeyConfirmed] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);

  const sensitiveCount = useMemo(
    () => records.filter((r) => r.privacyLevel === 'sensivel').length,
    [records]
  );

  useEffect(() => {
    if (!vaultModalMode) return;
    setPassword('');
    setConfirmPassword('');
    setCurrentPassword('');
    setRecoveryInput('');
    setUseRecoveryFlow(false);
    setShowSecrets(false);
    setBusy(false);
    setError('');
    setGeneratedKey(null);
    setSealedCount(0);
    setSavedKeyConfirmed(false);
    setCopiedKey(false);
  }, [vaultModalMode]);

  const blockingRecoveryConfirmation = Boolean(generatedKey && !savedKeyConfirmed);

  useEffect(() => {
    if (!vaultModalMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !blockingRecoveryConfirmation && !busy) {
        closeVaultModal();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [vaultModalMode, blockingRecoveryConfirmation, busy, closeVaultModal]);

  if (!vaultModalMode) return null;

  const strength = validateMasterPassword(password);

  const handleCopyRecovery = async () => {
    if (!generatedKey) return;
    try {
      await navigator.clipboard.writeText(generatedKey);
      setCopiedKey(true);
      notify('Chave de recuperação copiada.', 'ok');
      window.setTimeout(() => setCopiedKey(false), 2200);
    } catch {
      notify('Não foi possível copiar automaticamente. Baixe o arquivo .txt.', 'alert');
    }
  };

  const handleDownloadRecovery = () => {
    if (!generatedKey) return;
    const stamp = new Date().toISOString().slice(0, 10);
    const body = buildRecoverySheetText(
      generatedKey,
      formatDateTime(new Date().toISOString()),
      deviceLabel
    );
    downloadTextFile(
      `anotai-chave-recuperacao-${stamp}.txt`,
      body,
      'text/plain;charset=utf-8'
    );
    notify('Arquivo da chave de recuperação baixado.', 'ok');
  };

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateMasterPassword(password);
    if (!check.valid) {
      setError(check.error ?? 'Senha-mestra inválida.');
      return;
    }
    if (password !== confirmPassword) {
      setError('A confirmação da senha não coincide.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const res = await initializeVault(password);
      setGeneratedKey(res.recoveryKeyFormatted);
      setSealedCount(res.sealedCount);
      setPassword('');
      setConfirmPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível ativar o cofre.');
    } finally {
      setBusy(false);
    }
  };

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (useRecoveryFlow) {
        const check = validateMasterPassword(password);
        if (!check.valid) {
          setError(check.error ?? 'Nova senha-mestra inválida.');
          setBusy(false);
          return;
        }
        if (password !== confirmPassword) {
          setError('A confirmação da nova senha não coincide.');
          setBusy(false);
          return;
        }
        await recoverVaultPassword(recoveryInput, password);
        closeVaultModal();
      } else {
        await unlockVault(password);
        closeVaultModal();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao desbloquear o cofre.');
    } finally {
      setBusy(false);
    }
  };

  const handleChangePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateMasterPassword(password);
    if (!check.valid) {
      setError(check.error ?? 'Nova senha-mestra inválida.');
      return;
    }
    if (password !== confirmPassword) {
      setError('A confirmação da nova senha não coincide.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      await changeMasterPassword(currentPassword, password);
      closeVaultModal();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível trocar a senha.');
    } finally {
      setBusy(false);
    }
  };

  const handleRotateRecoverySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPassword) {
      setError('Informe a senha-mestra atual para gerar uma nova chave.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const nextKey = await rotateRecoveryKey(currentPassword);
      setGeneratedKey(nextKey);
      setCurrentPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível gerar a nova chave.');
    } finally {
      setBusy(false);
    }
  };

  const modalTitle = generatedKey
    ? 'Guarde sua chave de recuperação'
    : vaultModalMode === 'setup'
      ? 'Ativar cofre criptográfico'
      : vaultModalMode === 'unlock'
        ? useRecoveryFlow
          ? 'Recuperar acesso ao cofre'
          : 'Desbloquear cofre'
        : vaultModalMode === 'change-password'
          ? 'Trocar senha-mestra'
          : 'Gerar nova chave de recuperação';

  const modalIcon = generatedKey ? (
    <KeyRound className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
  ) : vaultModalMode === 'unlock' ? (
    <Unlock className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
  ) : (
    <ShieldCheck className="h-4 w-4 text-[var(--accent)]" strokeWidth={1.75} />
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vault-modal-heading"
      onClick={() => {
        if (!blockingRecoveryConfirmation && !busy) closeVaultModal();
      }}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] pb-safe text-[var(--foreground)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
          <div className="flex min-w-0 items-center gap-2">
            {modalIcon}
            <h2
              id="vault-modal-heading"
              className="truncate font-display text-lg font-semibold"
            >
              {modalTitle}
            </h2>
          </div>
          {!blockingRecoveryConfirmation && (
            <button
              type="button"
              disabled={busy}
              onClick={closeVaultModal}
              aria-label="Fechar janela do cofre"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--foreground)] disabled:opacity-50"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          )}
        </div>

        {/* Single-view Recovery Key Confirmation Step */}
        {generatedKey ? (
          <>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-5 text-xs leading-relaxed">
              <p className="text-sm text-[var(--foreground)]">
                {vaultModalMode === 'setup'
                  ? sealedCount > 0
                    ? `Cofre ativado com sucesso. ${sealedCount} ${
                        sealedCount === 1
                          ? 'registro sensível foi criptografado'
                          : 'registros sensíveis foram criptografados'
                      } em AES-256-GCM neste dispositivo.`
                    : 'Cofre ativado com sucesso em AES-256-GCM. Todos os próximos registros marcados como Sensível serão criptografados automaticamente.'
                  : 'Sua nova chave de recuperação está ativa. A chave anterior deixou de funcionar imediatamente.'}
              </p>

              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-[var(--status-warn)]/40 bg-[var(--status-warn-soft)] p-3.5 text-xs text-[var(--foreground)]"
              >
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-warn)]"
                  strokeWidth={1.85}
                />
                <div className="space-y-1">
                  <p className="font-semibold text-[var(--foreground)]">
                    Atenção obrigatória: o servidor não armazena esta chave
                  </p>
                  <p className="leading-relaxed text-[var(--muted)]">
                    O Anotaí criptografa seus registros sensíveis localmente antes de qualquer envio.
                    Nem o servidor nem este navegador guardam sua senha-mestra ou chave de
                    recuperação — sem ela, não há como recuperar os dados em caso de perda de senha.
                  </p>
                </div>
              </div>

              <div className="rounded-lg border border-[var(--border-strong)] bg-[var(--background)] p-4">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-[11px] font-medium text-[var(--muted)]">
                    Chave de recuperação offline (exibida uma única vez)
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleCopyRecovery()}
                    className="inline-flex min-h-[32px] shrink-0 items-center gap-1.5 rounded-md border border-[var(--accent)]/45 bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent)] transition-colors hover:opacity-90"
                  >
                    {copiedKey ? (
                      <Check className="h-3.5 w-3.5 text-[var(--status-ok)]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedKey ? 'Copiada' : 'Cópia rápida'}
                  </button>
                </div>
                <p
                  data-testid="vault-recovery-key"
                  className="font-mono-tabular text-sm font-medium leading-relaxed tracking-wide text-[var(--foreground)] select-all"
                >
                  {generatedKey.split('-').map((group, idx, arr) => (
                    <span key={`${group}-${idx}`} className="inline-block whitespace-nowrap">
                      {group}
                      {idx < arr.length - 1 ? '-' : ''}
                    </span>
                  ))}
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyRecovery()}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--surface-subtle)]"
                >
                  {copiedKey ? (
                    <Check className="h-3.5 w-3.5 text-[var(--status-ok)]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedKey ? 'Chave copiada' : 'Copiar chave'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadRecovery}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--surface-subtle)]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Baixar .txt
                </button>
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-subtle)] p-3.5 text-xs font-medium text-[var(--foreground)]">
                <input
                  type="checkbox"
                  checked={savedKeyConfirmed}
                  onChange={(e) => setSavedKeyConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                />
                <span>Confirmo que salvei minha chave de recuperação em local seguro</span>
              </label>
            </div>

            <div className="flex shrink-0 justify-end border-t border-[var(--border)] px-5 py-3.5">
              <button
                type="button"
                disabled={!savedKeyConfirmed}
                onClick={closeVaultModal}
                className="min-h-[40px] rounded-lg bg-[var(--accent)] px-5 py-2 text-sm font-medium text-[var(--accent-foreground)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                Concluir ativação
              </button>
            </div>
          </>
        ) : vaultModalMode === 'setup' ? (
          <form onSubmit={(e) => void handleSetupSubmit(e)} className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-5 text-xs">
              <p className="leading-relaxed text-[var(--muted)]">
                Crie uma senha-mestra local para criptografar os registros marcados como{' '}
                <strong className="text-[var(--foreground)]">Sensível</strong> com AES-256-GCM. A
                chave de leitura fica apenas na memória enquanto o cofre estiver destrancado.
              </p>

              <div className="flex items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-[var(--muted)]">
                <AlertTriangle
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-warn)]"
                  strokeWidth={1.75}
                />
                <span className="leading-relaxed">
                  Ao concluir, exibiremos sua <strong className="text-[var(--foreground)]">chave de recuperação única</strong>. O servidor não armazena essa chave nem sua senha-mestra.
                </span>
              </div>

              {sensitiveCount > 0 && (
                <div className="flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-[var(--foreground)]">
                  <Lock className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" strokeWidth={1.75} />
                  <span>
                    <strong className="font-mono-tabular">{sensitiveCount}</strong>{' '}
                    {sensitiveCount === 1
                      ? 'registro sensível existente será criptografado imediatamente.'
                      : 'registros sensíveis existentes serão criptografados imediatamente.'}
                  </span>
                </div>
              )}

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label htmlFor="vault-setup-pw" className="text-xs text-[var(--muted)]">
                    Senha-mestra (mínimo 8 caracteres)
                  </label>
                  {password.length > 0 && (
                    <span
                      className={`text-[11px] font-medium ${
                        strength.strengthLabel === 'Forte'
                          ? 'text-[var(--status-ok)]'
                          : strength.strengthLabel === 'Razoável'
                            ? 'text-[var(--status-warn)]'
                            : 'text-[var(--status-alert)]'
                      }`}
                    >
                      Força: {strength.strengthLabel}
                    </span>
                  )}
                </div>
                <div className="relative">
                  <input
                    id="vault-setup-pw"
                    type={showSecrets ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (error) setError('');
                    }}
                    placeholder="Escolha uma frase ou senha forte"
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2.5 pr-10 text-sm text-[var(--foreground)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSecrets((s) => !s)}
                    aria-label={showSecrets ? 'Ocultar senha' : 'Mostrar senha'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1.5 text-[var(--muted)] hover:text-[var(--foreground)]"
                  >
                    {showSecrets ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="vault-setup-pw2" className="mb-1 block text-xs text-[var(--muted)]">
                  Confirmar senha-mestra
                </label>
                <input
                  id="vault-setup-pw2"
                  type={showSecrets ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="Repita a senha-mestra"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2.5 text-sm text-[var(--foreground)]"
                />
              </div>

              {error && (
                <p className="text-xs text-[var(--status-alert)]" role="alert">
                  {error}
                </p>
              )}
            </div>

            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border)] px-5 py-3.5">
              <button
                type="button"
                disabled={busy}
                onClick={closeVaultModal}
                className="min-h-[40px] rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:bg-[var(--surface-subtle)]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[40px] rounded-lg bg-[var(--accent)] px-5 py-2 text-sm font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                {busy ? 'Derivando chave...' : 'Ativar cofre'}
              </button>
            </div>
          </form>
        ) : vaultModalMode === 'unlock' ? (
          <form onSubmit={(e) => void handleUnlockSubmit(e)} className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-5 text-xs">
              {!useRecoveryFlow ? (
                <>
                  <p className="leading-relaxed text-[var(--muted)]">
                    Digite sua senha-mestra para descriptografar temporariamente os registros
                    sensíveis nesta sessão.
                  </p>
                  <div>
                    <label
                      htmlFor="vault-unlock-pw"
                      className="mb-1 block text-xs text-[var(--muted)]"
                    >
                      Senha-mestra
                    </label>
                    <div className="relative">
                      <input
                        id="vault-unlock-pw"
                        type={showSecrets ? 'text' : 'password'}
                        autoComplete="current-password"
                        autoFocus
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          if (error) setError('');
                        }}
                        placeholder="Sua senha-mestra"
                        className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2.5 pr-10 text-sm text-[var(--foreground)]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowSecrets((s) => !s)}
                        aria-label={showSecrets ? 'Ocultar senha' : 'Mostrar senha'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1.5 text-[var(--muted)] hover:text-[var(--foreground)]"
                      >
                        {showSecrets ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setUseRecoveryFlow(true);
                      setPassword('');
                      setConfirmPassword('');
                      setError('');
                    }}
                    className="font-medium text-[var(--accent)] hover:underline"
                  >
                    Esqueci a senha — usar chave de recuperação
                  </button>
                </>
              ) : (
                <>
                  <p className="leading-relaxed text-[var(--muted)]">
                    Informe sua chave de recuperação offline para destrancar o cofre e definir uma
                    nova senha-mestra sem perder os registros sensíveis.
                  </p>
                  <div>
                    <label
                      htmlFor="vault-recovery-input"
                      className="mb-1 block text-xs text-[var(--muted)]"
                    >
                      Chave de recuperação offline
                    </label>
                    <textarea
                      id="vault-recovery-input"
                      rows={3}
                      value={recoveryInput}
                      onChange={(e) => {
                        setRecoveryInput(e.target.value);
                        if (error) setError('');
                      }}
                      placeholder="Cole a chave no formato XXXX-XXXX-XXXX-..."
                      className="font-mono-tabular w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs text-[var(--foreground)]"
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <label
                        htmlFor="vault-rec-new-pw"
                        className="text-xs text-[var(--muted)]"
                      >
                        Nova senha-mestra (mínimo 8 caracteres)
                      </label>
                      {password.length > 0 && (
                        <span className="text-[11px] text-[var(--muted)]">
                          Força: {strength.strengthLabel}
                        </span>
                      )}
                    </div>
                    <input
                      id="vault-rec-new-pw"
                      type={showSecrets ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (error) setError('');
                      }}
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-sm text-[var(--foreground)]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="vault-rec-new-pw2"
                      className="mb-1 block text-xs text-[var(--muted)]"
                    >
                      Confirmar nova senha-mestra
                    </label>
                    <input
                      id="vault-rec-new-pw2"
                      type={showSecrets ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => {
                        setConfirmPassword(e.target.value);
                        if (error) setError('');
                      }}
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-sm text-[var(--foreground)]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setUseRecoveryFlow(false);
                      setError('');
                    }}
                    className="font-medium text-[var(--muted)] hover:text-[var(--foreground)] hover:underline"
                  >
                    Voltar para senha-mestra
                  </button>
                </>
              )}

              {error && (
                <p className="text-xs text-[var(--status-alert)]" role="alert">
                  {error}
                </p>
              )}
            </div>

            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border)] px-5 py-3.5">
              <button
                type="button"
                disabled={busy}
                onClick={closeVaultModal}
                className="min-h-[40px] rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:bg-[var(--surface-subtle)]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[40px] rounded-lg bg-[var(--accent)] px-5 py-2 text-sm font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                {busy
                  ? 'Verificando...'
                  : useRecoveryFlow
                    ? 'Redefinir e desbloquear'
                    : 'Desbloquear'}
              </button>
            </div>
          </form>
        ) : vaultModalMode === 'change-password' ? (
          <form
            onSubmit={(e) => void handleChangePasswordSubmit(e)}
            className="flex min-h-0 flex-1 flex-col"
          >
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-5 text-xs">
              <p className="leading-relaxed text-[var(--muted)]">
                A troca de senha reencapsula a chave do cofre sem precisar alterar seus registros
                sensíveis. Sua chave de recuperação offline continua válida.
              </p>
              <div>
                <label htmlFor="vault-cur-pw" className="mb-1 block text-xs text-[var(--muted)]">
                  Senha-mestra atual
                </label>
                <input
                  id="vault-cur-pw"
                  type={showSecrets ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => {
                    setCurrentPassword(e.target.value);
                    if (error) setError('');
                  }}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-sm"
                />
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label htmlFor="vault-chg-pw" className="text-xs text-[var(--muted)]">
                    Nova senha-mestra
                  </label>
                  {password.length > 0 && (
                    <span className="text-[11px] text-[var(--muted)]">
                      Força: {strength.strengthLabel}
                    </span>
                  )}
                </div>
                <input
                  id="vault-chg-pw"
                  type={showSecrets ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error) setError('');
                  }}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="vault-chg-pw2" className="mb-1 block text-xs text-[var(--muted)]">
                  Confirmar nova senha-mestra
                </label>
                <input
                  id="vault-chg-pw2"
                  type={showSecrets ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (error) setError('');
                  }}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-sm"
                />
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--muted)]">
                <input
                  type="checkbox"
                  checked={showSecrets}
                  onChange={(e) => setShowSecrets(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                Mostrar senhas
              </label>
              {error && (
                <p className="text-xs text-[var(--status-alert)]" role="alert">
                  {error}
                </p>
              )}
            </div>
            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border)] px-5 py-3.5">
              <button
                type="button"
                disabled={busy}
                onClick={closeVaultModal}
                className="min-h-[40px] rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:bg-[var(--surface-subtle)]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[40px] rounded-lg bg-[var(--accent)] px-5 py-2 text-sm font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                {busy ? 'Atualizando...' : 'Salvar nova senha'}
              </button>
            </div>
          </form>
        ) : (
          <form
            onSubmit={(e) => void handleRotateRecoverySubmit(e)}
            className="flex min-h-0 flex-1 flex-col"
          >
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-5 text-xs">
              <p className="leading-relaxed text-[var(--muted)]">
                Confirme sua senha-mestra atual para gerar uma nova chave de recuperação offline de
                256 bits. A chave anterior será invalidada imediatamente.
              </p>
              <div>
                <label htmlFor="vault-rot-pw" className="mb-1 block text-xs text-[var(--muted)]">
                  Senha-mestra atual
                </label>
                <input
                  id="vault-rot-pw"
                  type={showSecrets ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => {
                    setCurrentPassword(e.target.value);
                    if (error) setError('');
                  }}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--background)] px-3.5 py-2 text-sm"
                />
              </div>
              {error && (
                <p className="text-xs text-[var(--status-alert)]" role="alert">
                  {error}
                </p>
              )}
            </div>
            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--border)] px-5 py-3.5">
              <button
                type="button"
                disabled={busy}
                onClick={closeVaultModal}
                className="min-h-[40px] rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-medium hover:bg-[var(--surface-subtle)]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[40px] rounded-lg bg-[var(--accent)] px-5 py-2 text-sm font-medium text-[var(--accent-foreground)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                {busy ? 'Gerando...' : 'Gerar nova chave'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

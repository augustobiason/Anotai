import type {
  EncryptedEnvelope,
  KnowledgeRecord,
  SensitiveRecordPayload,
  VaultMetadata,
} from '../types/anotai';
import { LOCKED_RECORD_PLACEHOLDER_TITLE } from '../types/anotai';

/** OWASP-recommended PBKDF2-HMAC-SHA256 work factor for master passwords. */
export const DEFAULT_PBKDF2_ITERATIONS = 310_000;
const RECOVERY_KEY_BYTES = 32; // 256-bit offline recovery key
const AES_GCM_IV_BYTES = 12; // 96-bit recommended nonce for GCM
const SALT_BYTES = 16; // 128-bit random salt

/** Unambiguous Crockford-inspired Base32 alphabet (no 0/O/1/I/L confusion). */
const BASE32_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ0'.slice(0, 32);

function getCrypto(): Crypto {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
    return globalThis.crypto;
  }
  throw new Error('Web Crypto API indisponível neste ambiente.');
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    const out = new Uint8Array(new ArrayBuffer(buf.length));
    out.set(buf);
    return out;
  }
  const binary = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(length));
  getCrypto().getRandomValues(bytes);
  return bytes;
}

export function formatRecoveryKey(rawBytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let chars = '';
  for (let i = 0; i < rawBytes.length; i += 1) {
    value = (value << 8) | rawBytes[i];
    bits += 8;
    while (bits >= 5) {
      chars += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    chars += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  const groups: string[] = [];
  for (let i = 0; i < chars.length; i += 4) {
    groups.push(chars.slice(i, i + 4));
  }
  return groups.join('-');
}

export function normalizeRecoveryKey(input: string): string {
  return input
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .trim();
}

export function validateMasterPassword(password: string): {
  valid: boolean;
  error?: string;
  strengthLabel: 'Fraca' | 'Razoável' | 'Forte';
} {
  if (!password || password.length < 8) {
    return {
      valid: false,
      error: 'A senha-mestra deve ter pelo menos 8 caracteres.',
      strengthLabel: 'Fraca',
    };
  }
  let score = 0;
  if (password.length >= 12) score += 1;
  if (password.length >= 16) score += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
  if (/\d/.test(password)) score += 1;
  if (/[^A-Za-z0-9]/.test(password)) score += 1;

  const strengthLabel = score >= 4 ? 'Forte' : score >= 2 ? 'Razoável' : 'Fraca';
  return { valid: true, strengthLabel };
}

async function deriveWrappingKey(
  secret: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number
): Promise<CryptoKey> {
  const cryptoApi = getCrypto();
  const enc = new TextEncoder().encode(secret);
  const keyMaterial = await cryptoApi.subtle.importKey(
    'raw',
    enc,
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return cryptoApi.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function importRawDek(rawDek: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return getCrypto().subtle.importKey(
    'raw',
    rawDek,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
}

async function wrapDekBytes(
  rawDek: Uint8Array<ArrayBuffer>,
  wrappingKey: CryptoKey
): Promise<{ wrapped: string; iv: string }> {
  const iv = randomBytes(AES_GCM_IV_BYTES);
  const ciphertext = await getCrypto().subtle.encrypt(
    { name: 'AES-GCM', iv },
    wrappingKey,
    rawDek
  );
  return {
    wrapped: bytesToBase64(new Uint8Array(ciphertext)),
    iv: bytesToBase64(iv),
  };
}

async function unwrapDekBytes(
  wrappedB64: string,
  ivB64: string,
  wrappingKey: CryptoKey
): Promise<Uint8Array<ArrayBuffer>> {
  const wrapped = base64ToBytes(wrappedB64);
  const iv = base64ToBytes(ivB64);
  const plain = await getCrypto().subtle.decrypt(
    { name: 'AES-GCM', iv },
    wrappingKey,
    wrapped
  );
  const out = new Uint8Array(new ArrayBuffer(plain.byteLength));
  out.set(new Uint8Array(plain));
  return out;
}

export async function setupVault(
  masterPassword: string,
  options?: { iterations?: number; nowIso?: string }
): Promise<{
  metadata: VaultMetadata;
  recoveryKeyFormatted: string;
  dek: CryptoKey;
}> {
  const check = validateMasterPassword(masterPassword);
  if (!check.valid) {
    throw new Error(check.error ?? 'Senha-mestra inválida.');
  }

  const iterations = options?.iterations ?? DEFAULT_PBKDF2_ITERATIONS;
  const nowIso = options?.nowIso ?? new Date().toISOString();

  const rawDek = randomBytes(32); // 256-bit DEK
  const recoveryRaw = randomBytes(RECOVERY_KEY_BYTES);
  const recoveryKeyFormatted = formatRecoveryKey(recoveryRaw);
  const recoveryNormalized = normalizeRecoveryKey(recoveryKeyFormatted);

  const passwordSalt = randomBytes(SALT_BYTES);
  const recoverySalt = randomBytes(SALT_BYTES);

  const [passwordKek, recoveryKek] = await Promise.all([
    deriveWrappingKey(masterPassword, passwordSalt, iterations),
    deriveWrappingKey(recoveryNormalized, recoverySalt, iterations),
  ]);

  const [pwWrap, recWrap, dek] = await Promise.all([
    wrapDekBytes(rawDek, passwordKek),
    wrapDekBytes(rawDek, recoveryKek),
    importRawDek(rawDek),
  ]);

  rawDek.fill(0);
  recoveryRaw.fill(0);

  return {
    metadata: {
      version: 1,
      kdf: 'PBKDF2-SHA256',
      iterations,
      passwordSalt: bytesToBase64(passwordSalt),
      passwordWrappedDek: pwWrap.wrapped,
      passwordWrapIv: pwWrap.iv,
      recoverySalt: bytesToBase64(recoverySalt),
      recoveryWrappedDek: recWrap.wrapped,
      recoveryWrapIv: recWrap.iv,
      createdAt: nowIso,
      updatedAt: nowIso,
      recoveryKeyRotatedAt: nowIso,
    },
    recoveryKeyFormatted,
    dek,
  };
}

export async function unlockVaultWithPassword(
  masterPassword: string,
  metadata: VaultMetadata
): Promise<CryptoKey> {
  if (!masterPassword) {
    throw new Error('Informe a senha-mestra para desbloquear o cofre.');
  }
  try {
    const salt = base64ToBytes(metadata.passwordSalt);
    const kek = await deriveWrappingKey(masterPassword, salt, metadata.iterations);
    const rawDek = await unwrapDekBytes(
      metadata.passwordWrappedDek,
      metadata.passwordWrapIv,
      kek
    );
    const dek = await importRawDek(rawDek);
    rawDek.fill(0);
    return dek;
  } catch {
    throw new Error('Senha-mestra incorreta. Verifique e tente novamente.');
  }
}

export async function resetPasswordWithRecoveryKey(
  recoveryKeyInput: string,
  newMasterPassword: string,
  metadata: VaultMetadata,
  options?: { nowIso?: string }
): Promise<{ metadata: VaultMetadata; dek: CryptoKey }> {
  const check = validateMasterPassword(newMasterPassword);
  if (!check.valid) {
    throw new Error(check.error ?? 'Nova senha-mestra inválida.');
  }
  const normalized = normalizeRecoveryKey(recoveryKeyInput);
  if (normalized.length < 32) {
    throw new Error('Chave de recuperação incompleta ou inválida.');
  }

  let rawDek: Uint8Array<ArrayBuffer>;
  try {
    const recSalt = base64ToBytes(metadata.recoverySalt);
    const recKek = await deriveWrappingKey(normalized, recSalt, metadata.iterations);
    rawDek = await unwrapDekBytes(
      metadata.recoveryWrappedDek,
      metadata.recoveryWrapIv,
      recKek
    );
  } catch {
    throw new Error('Chave de recuperação inválida. Confira os caracteres e tente novamente.');
  }

  const newSalt = randomBytes(SALT_BYTES);
  const newKek = await deriveWrappingKey(newMasterPassword, newSalt, metadata.iterations);
  const newWrap = await wrapDekBytes(rawDek, newKek);
  const dek = await importRawDek(rawDek);
  rawDek.fill(0);

  const nowIso = options?.nowIso ?? new Date().toISOString();
  return {
    metadata: {
      ...metadata,
      passwordSalt: bytesToBase64(newSalt),
      passwordWrappedDek: newWrap.wrapped,
      passwordWrapIv: newWrap.iv,
      updatedAt: nowIso,
    },
    dek,
  };
}

export async function changeVaultPassword(
  currentPassword: string,
  newPassword: string,
  metadata: VaultMetadata,
  options?: { nowIso?: string }
): Promise<{ metadata: VaultMetadata; dek: CryptoKey }> {
  const check = validateMasterPassword(newPassword);
  if (!check.valid) {
    throw new Error(check.error ?? 'Nova senha-mestra inválida.');
  }
  const existingDek = await unlockVaultWithPassword(currentPassword, metadata);
  const exported = await getCrypto().subtle.exportKey('raw', existingDek);
  const rawDek = new Uint8Array(new ArrayBuffer(exported.byteLength));
  rawDek.set(new Uint8Array(exported));

  const newSalt = randomBytes(SALT_BYTES);
  const newKek = await deriveWrappingKey(newPassword, newSalt, metadata.iterations);
  const newWrap = await wrapDekBytes(rawDek, newKek);
  rawDek.fill(0);

  return {
    metadata: {
      ...metadata,
      passwordSalt: bytesToBase64(newSalt),
      passwordWrappedDek: newWrap.wrapped,
      passwordWrapIv: newWrap.iv,
      updatedAt: options?.nowIso ?? new Date().toISOString(),
    },
    dek: existingDek,
  };
}

export async function regenerateRecoveryKey(
  currentPassword: string,
  metadata: VaultMetadata,
  options?: { nowIso?: string }
): Promise<{ metadata: VaultMetadata; recoveryKeyFormatted: string; dek: CryptoKey }> {
  const existingDek = await unlockVaultWithPassword(currentPassword, metadata);
  const exported = await getCrypto().subtle.exportKey('raw', existingDek);
  const rawDek = new Uint8Array(new ArrayBuffer(exported.byteLength));
  rawDek.set(new Uint8Array(exported));

  const recoveryRaw = randomBytes(RECOVERY_KEY_BYTES);
  const recoveryKeyFormatted = formatRecoveryKey(recoveryRaw);
  const recoveryNormalized = normalizeRecoveryKey(recoveryKeyFormatted);
  const recoverySalt = randomBytes(SALT_BYTES);
  const recKek = await deriveWrappingKey(
    recoveryNormalized,
    recoverySalt,
    metadata.iterations
  );
  const recWrap = await wrapDekBytes(rawDek, recKek);

  rawDek.fill(0);
  recoveryRaw.fill(0);

  const nowIso = options?.nowIso ?? new Date().toISOString();
  return {
    metadata: {
      ...metadata,
      recoverySalt: bytesToBase64(recoverySalt),
      recoveryWrappedDek: recWrap.wrapped,
      recoveryWrapIv: recWrap.iv,
      updatedAt: nowIso,
      recoveryKeyRotatedAt: nowIso,
    },
    recoveryKeyFormatted,
    dek: existingDek,
  };
}

export async function encryptSensitivePayload(
  payload: SensitiveRecordPayload,
  dek: CryptoKey
): Promise<EncryptedEnvelope> {
  const iv = randomBytes(AES_GCM_IV_BYTES);
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const encrypted = await getCrypto().subtle.encrypt(
    { name: 'AES-GCM', iv },
    dek,
    encoded
  );
  return {
    v: 1,
    alg: 'AES-256-GCM',
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
  };
}

export async function decryptSensitivePayload(
  envelope: EncryptedEnvelope,
  dek: CryptoKey
): Promise<SensitiveRecordPayload> {
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);
  const decrypted = await getCrypto().subtle.decrypt(
    { name: 'AES-GCM', iv },
    dek,
    ciphertext
  );
  const text = new TextDecoder().decode(decrypted);
  return JSON.parse(text) as SensitiveRecordPayload;
}

export async function encryptVaultSecret(
  secret: string,
  dek: CryptoKey
): Promise<EncryptedEnvelope> {
  const iv = randomBytes(AES_GCM_IV_BYTES);
  const encoded = new TextEncoder().encode(JSON.stringify({ secret }));
  const encrypted = await getCrypto().subtle.encrypt(
    { name: 'AES-GCM', iv },
    dek,
    encoded
  );
  return {
    v: 1,
    alg: 'AES-256-GCM',
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
  };
}

export async function decryptVaultSecret(
  envelope: EncryptedEnvelope,
  dek: CryptoKey
): Promise<string> {
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);
  const decrypted = await getCrypto().subtle.decrypt(
    { name: 'AES-GCM', iv },
    dek,
    ciphertext
  );
  const text = new TextDecoder().decode(decrypted);
  const parsed = JSON.parse(text) as { secret?: unknown };
  if (typeof parsed.secret !== 'string') {
    throw new Error('Conteúdo cifrado inválido no cofre.');
  }
  return parsed.secret;
}

/**
 * Produces the storage-safe version of a record: sensitive records are stripped
 * of plaintext and carry only the AES-256-GCM envelope.
 */
export async function sealRecordForStorage(
  record: KnowledgeRecord,
  dek: CryptoKey | null
): Promise<KnowledgeRecord> {
  if (record.privacyLevel !== 'sensivel') {
    const { isLocked: _ignored, ...rest } = record;
    return {
      ...rest,
      isEncrypted: false,
      encryptedPayload: null,
    };
  }
  if (record.isLocked && record.isEncrypted && record.encryptedPayload) {
    const { isLocked: _ignored, ...rest } = record;
    return {
      ...rest,
      title: LOCKED_RECORD_PLACEHOLDER_TITLE,
      content: '',
      sourceUrl: '',
      sourceLabel: '',
      attachments: [],
      opportunityMeta: undefined,
    };
  }
  if (!dek) {
    // Vault not yet configured or locked while creating unencrypted metadata-only fallback
    const { isLocked: _ignored, ...rest } = record;
    return rest;
  }

  const envelope = await encryptSensitivePayload(
    {
      title: record.title,
      content: record.content,
      sourceUrl: record.sourceUrl,
      sourceLabel: record.sourceLabel,
      attachments: record.attachments,
      opportunityMeta: record.opportunityMeta,
    },
    dek
  );

  const { isLocked: _ignored, ...rest } = record;
  return {
    ...rest,
    title: LOCKED_RECORD_PLACEHOLDER_TITLE,
    content: '',
    sourceUrl: '',
    sourceLabel: '',
    attachments: [],
    opportunityMeta: undefined,
    isEncrypted: true,
    encryptedPayload: envelope,
  };
}

/**
 * Hydrates a stored record for display in memory: if encrypted and DEK is present,
 * decrypts seamlessly; if encrypted and locked, masks plaintext safely.
 */
export async function hydrateRecordFromStorage(
  stored: KnowledgeRecord,
  dek: CryptoKey | null
): Promise<KnowledgeRecord> {
  if (!stored.isEncrypted || !stored.encryptedPayload) {
    return { ...stored, isLocked: false };
  }
  if (!dek) {
    return {
      ...stored,
      title: LOCKED_RECORD_PLACEHOLDER_TITLE,
      content: '',
      sourceUrl: '',
      sourceLabel: '',
      attachments: [],
      opportunityMeta: undefined,
      isLocked: true,
    };
  }
  try {
    const plain = await decryptSensitivePayload(stored.encryptedPayload, dek);
    return {
      ...stored,
      title: plain.title,
      content: plain.content,
      sourceUrl: plain.sourceUrl,
      sourceLabel: plain.sourceLabel,
      attachments: Array.isArray(plain.attachments) ? plain.attachments : [],
      opportunityMeta: plain.opportunityMeta,
      isLocked: false,
    };
  } catch {
    return {
      ...stored,
      title: LOCKED_RECORD_PLACEHOLDER_TITLE,
      content: '',
      sourceUrl: '',
      sourceLabel: '',
      attachments: [],
      opportunityMeta: undefined,
      isLocked: true,
    };
  }
}

export function buildRecoverySheetText(
  recoveryKeyFormatted: string,
  createdAtLabel: string,
  deviceLabel: string
): string {
  return [
    'ANOTAÍ — CHAVE DE RECUPERAÇÃO OFFLINE DO COFRE CRIPTOGRÁFICO',
    '============================================================',
    '',
    `Gerada em: ${createdAtLabel}`,
    `Dispositivo: ${deviceLabel}`,
    'Criptografia: AES-256-GCM (PBKDF2-SHA256, 310.000 iterações)',
    '',
    'CHAVE DE RECUPERAÇÃO (256 bits):',
    recoveryKeyFormatted,
    '',
    'INSTRUÇÕES IMPORTANTES:',
    '1. Guarde este arquivo ou sua impressão em local físico seguro (fora deste navegador).',
    '2. O Anotaí NÃO armazena sua senha-mestra nem esta chave em texto legível.',
    '3. Se esquecer a senha-mestra, use esta chave em "Desbloquear cofre > Recuperar acesso"',
    '   para redefinir a senha sem perder os registros marcados como Sensível.',
    '4. Ao gerar uma nova chave de recuperação, esta chave anterior deixará de funcionar.',
    '',
  ].join('\n');
}

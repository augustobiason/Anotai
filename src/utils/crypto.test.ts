import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRecoverySheetText,
  changeVaultPassword,
  decryptSensitivePayload,
  DEFAULT_PBKDF2_ITERATIONS,
  encryptSensitivePayload,
  formatRecoveryKey,
  hydrateRecordFromStorage,
  normalizeRecoveryKey,
  regenerateRecoveryKey,
  resetPasswordWithRecoveryKey,
  sealRecordForStorage,
  setupVault,
  unlockVaultWithPassword,
  validateMasterPassword,
} from './crypto';
import {
  LOCKED_RECORD_PLACEHOLDER_TITLE,
  type KnowledgeRecord,
} from '../types/anotai';

const FAST_ITERS = 1_000;

const sensitiveSample: KnowledgeRecord = {
  id: 'rec-priv-test',
  recordType: 'nota',
  title: 'Planejamento financeiro confidencial 2026',
  content: 'Reserva de emergência e metas privadas de investimento.',
  areaIds: ['area-financas'],
  projectId: null,
  frontName: null,
  status: 'ativo',
  epistemicType: 'nao_definido',
  privacyLevel: 'sensivel',
  tags: [{ label: 'Privado', dimension: 'natureza' }],
  sourceUrl: 'https://banco.exemplo.com/extrato',
  sourceLabel: 'Extrato anual',
  attachments: [],
  linkedRecordIds: [],
  isFlexible: true,
  scheduledDate: null,
  version: 1,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-07T10:00:00.000Z',
  archivedAt: null,
};

test('DEFAULT_PBKDF2_ITERATIONS follows OWASP >= 310,000 guidance', () => {
  assert.ok(DEFAULT_PBKDF2_ITERATIONS >= 310_000);
});

test('validateMasterPassword enforces minimum length and scores strength', () => {
  assert.equal(validateMasterPassword('').valid, false);
  assert.equal(validateMasterPassword('1234567').valid, false);
  assert.equal(validateMasterPassword('abcdefgh').valid, true);
  assert.equal(validateMasterPassword('abcdefgh').strengthLabel, 'Fraca');
  assert.equal(validateMasterPassword('Senha2026').strengthLabel, 'Razoável');
  assert.equal(validateMasterPassword('Frase-Forte!2026#Segura').strengthLabel, 'Forte');
});

test('formatRecoveryKey and normalizeRecoveryKey format grouped Base32 and tolerate spaces/case', () => {
  const raw = new Uint8Array(32).fill(0xab);
  const formatted = formatRecoveryKey(raw);
  assert.ok(formatted.includes('-'));
  assert.equal(
    normalizeRecoveryKey(`  ${formatted.toLowerCase().replace(/-/g, ' ')}  `),
    normalizeRecoveryKey(formatted)
  );
  // Tolerates O -> 0 and I/L -> 1 typing confusions
  assert.equal(normalizeRecoveryKey('abO-Il'), 'AB011');
});

test('setupVault, AES-256-GCM round-trip, unique IVs, wrong password and tamper rejection', async () => {
  const { metadata, recoveryKeyFormatted, dek } = await setupVault('SenhaSegura2026!', {
    iterations: FAST_ITERS,
    nowIso: '2026-12-07T12:00:00.000Z',
  });

  assert.equal(metadata.kdf, 'PBKDF2-SHA256');
  assert.equal(metadata.iterations, FAST_ITERS);
  assert.ok(recoveryKeyFormatted.length > 40);

  const payload = {
    title: sensitiveSample.title,
    content: sensitiveSample.content,
    sourceUrl: sensitiveSample.sourceUrl,
    sourceLabel: sensitiveSample.sourceLabel,
    attachments: [],
  };
  const env1 = await encryptSensitivePayload(payload, dek);
  const env2 = await encryptSensitivePayload(payload, dek);

  assert.equal(env1.alg, 'AES-256-GCM');
  assert.notEqual(env1.iv, env2.iv, 'Each encryption must use a fresh random 96-bit IV');
  assert.notEqual(env1.ciphertext, env2.ciphertext);
  assert.equal(env1.ciphertext.includes('financeiro'), false);

  const dec = await decryptSensitivePayload(env1, dek);
  assert.deepEqual(dec, payload);

  // Tampered ciphertext must fail GCM authentication
  const tamperedBytes = Buffer.from(env1.ciphertext, 'base64');
  tamperedBytes[0] ^= 0xff;
  await assert.rejects(
    () =>
      decryptSensitivePayload(
        { ...env1, ciphertext: tamperedBytes.toString('base64') },
        dek
      ),
    'GCM must reject tampered ciphertext'
  );

  // Wrong password rejected
  await assert.rejects(
    () => unlockVaultWithPassword('SenhaErrada999!', metadata),
    /incorreta/i
  );

  // Correct password unlocks identical DEK
  const unlockedDek = await unlockVaultWithPassword('SenhaSegura2026!', metadata);
  const dec2 = await decryptSensitivePayload(env1, unlockedDek);
  assert.equal(dec2.title, sensitiveSample.title);
});

test('changeVaultPassword, resetPasswordWithRecoveryKey, and regenerateRecoveryKey preserve access to data', async () => {
  const { metadata: m1, recoveryKeyFormatted: key1, dek } = await setupVault(
    'SenhaInicial2026!',
    { iterations: FAST_ITERS }
  );
  const sealed = await sealRecordForStorage(sensitiveSample, dek);

  // Change password
  const { metadata: m2 } = await changeVaultPassword(
    'SenhaInicial2026!',
    'NovaSenhaForte2026!',
    m1
  );
  await assert.rejects(() => unlockVaultWithPassword('SenhaInicial2026!', m2));
  const dekAfterChange = await unlockVaultWithPassword('NovaSenhaForte2026!', m2);
  const hydrated1 = await hydrateRecordFromStorage(sealed, dekAfterChange);
  assert.equal(hydrated1.title, sensitiveSample.title);

  // Rotate recovery key (old key must stop working)
  const { metadata: m3, recoveryKeyFormatted: key2 } = await regenerateRecoveryKey(
    'NovaSenhaForte2026!',
    m2
  );
  assert.notEqual(key1, key2);
  await assert.rejects(() =>
    resetPasswordWithRecoveryKey(key1, 'Recuperada2026!', m3)
  );

  // Reset password with new recovery key
  const { metadata: m4, dek: dekRecovered } = await resetPasswordWithRecoveryKey(
    key2.toLowerCase().replace(/-/g, ' '),
    'Recuperada2026!',
    m3
  );
  const hydrated2 = await hydrateRecordFromStorage(sealed, dekRecovered);
  assert.equal(hydrated2.content, sensitiveSample.content);
  const dekRelogin = await unlockVaultWithPassword('Recuperada2026!', m4);
  assert.equal(
    (await hydrateRecordFromStorage(sealed, dekRelogin)).sourceLabel,
    'Extrato anual'
  );
});

test('sealRecordForStorage strips plaintext on disk and hydrateRecordFromStorage masks when locked', async () => {
  const { dek } = await setupVault('SenhaCofre2026!', { iterations: FAST_ITERS });
  const sealed = await sealRecordForStorage(sensitiveSample, dek);

  assert.equal(sealed.isEncrypted, true);
  assert.ok(sealed.encryptedPayload?.ciphertext);
  assert.equal(sealed.title, LOCKED_RECORD_PLACEHOLDER_TITLE);
  assert.equal(sealed.content, '');
  assert.equal(sealed.sourceUrl, '');
  assert.equal(sealed.sourceLabel, '');
  assert.deepEqual(sealed.tags, sensitiveSample.tags);

  const masked = await hydrateRecordFromStorage(sealed, null);
  assert.equal(masked.isLocked, true);
  assert.equal(masked.title, LOCKED_RECORD_PLACEHOLDER_TITLE);
  assert.equal(masked.content, '');

  const opened = await hydrateRecordFromStorage(sealed, dek);
  assert.equal(opened.isLocked, false);
  assert.equal(opened.title, sensitiveSample.title);
  assert.equal(opened.content, sensitiveSample.content);

  // Downgrading privacy level clears encryption envelope
  const downgraded = await sealRecordForStorage(
    { ...opened, privacyLevel: 'pessoal' },
    dek
  );
  assert.equal(downgraded.isEncrypted, false);
  assert.equal(downgraded.encryptedPayload, null);
  assert.equal(downgraded.title, sensitiveSample.title);

  const sheet = buildRecoverySheetText('AAAA-BBBB-CCCC', '07/dez · 18:00', 'MacBook');
  assert.ok(sheet.includes('AAAA-BBBB-CCCC'));
  assert.ok(sheet.includes('AES-256-GCM'));
  assert.ok(sheet.includes('MacBook'));
});

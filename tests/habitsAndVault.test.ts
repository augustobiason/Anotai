import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeHabitStats,
  formatHabitCadenceLabel,
  isHabitScheduledOnYmd,
  normalizeHabitDaysOfWeek,
} from '../src/utils/domain.ts';
import {
  decryptVaultSecret,
  encryptVaultSecret,
  setupVault,
  unlockVaultWithPassword,
} from '../src/utils/crypto.ts';
import {
  cleanEncryptedEnvelope,
  deserializeHabitFromCloud,
  serializeHabitForCloud,
  serializeWorkspaceConfigForCloud,
} from '../src/utils/cloudSync.ts';
import { DEFAULT_ALERT_PREFERENCES, DEFAULT_FINANCE_HOOK_CONFIG, type Habit } from '../src/types/anotai.ts';

test('normalizeHabitDaysOfWeek deduplicates, clamps 0..6, and sorts weekday indices', () => {
  assert.deepEqual(normalizeHabitDaysOfWeek([5, 1, 3, 1, -1, 7, 2.9, '0']), [0, 1, 2, 3, 5]);
  assert.deepEqual(normalizeHabitDaysOfWeek(null), []);
});

test('isHabitScheduledOnYmd, formatHabitCadenceLabel, and computeHabitStats support specific weekdays', () => {
  const habit: Habit = {
    id: 'hab_mwf',
    name: 'Corrida leve',
    description: 'Treino 3x semana',
    areaId: null,
    cadence: 'dias_especificos',
    targetPerWeek: 3,
    daysOfWeek: [1, 3, 5], // Seg, Qua, Sex
    preferredPeriod: 'manha',
    paused: false,
    archived: false,
    createdAt: '2026-10-01T08:00:00.000Z',
    updatedAt: '2026-10-01T08:00:00.000Z',
  };

  assert.equal(formatHabitCadenceLabel(habit), 'Seg · Qua · Sex');
  // 2026-10-12 is Monday (1), 2026-10-13 is Tuesday (2), 2026-10-14 is Wednesday (3)
  assert.equal(isHabitScheduledOnYmd(habit, '2026-10-12'), true);
  assert.equal(isHabitScheduledOnYmd(habit, '2026-10-13'), false);
  assert.equal(isHabitScheduledOnYmd(habit, '2026-10-14'), true);

  const stats = computeHabitStats(
    habit,
    [
      { id: 'l1', habitId: 'hab_mwf', date: '2026-10-12', createdAt: '2026-10-12T10:00:00Z' },
      { id: 'l2', habitId: 'hab_mwf', date: '2026-10-14', createdAt: '2026-10-14T10:00:00Z' },
    ],
    '2026-10-14'
  );
  assert.equal(stats.doneToday, true);
  assert.equal(stats.scheduledToday, true);
  assert.equal(stats.last7Target, 3);
  assert.equal(stats.last7Count, 2);
  assert.equal(stats.recentDays.filter((d) => d.scheduled).length, 3);

  const cloud = serializeHabitForCloud('uid_1', habit);
  assert.equal(cloud.docData.cadence, 'dias_especificos');
  assert.deepEqual(cloud.docData.daysOfWeek, [1, 3, 5]);
  const roundtrip = deserializeHabitFromCloud(cloud.docData);
  assert.equal(roundtrip.cadence, 'dias_especificos');
  assert.deepEqual(roundtrip.daysOfWeek, [1, 3, 5]);
});

test('Vault setup, AES-256-GCM Gemini API key encryption, cross-device unlock, and wrong-key rejection', async () => {
  const { metadata, dek } = await setupVault('SenhaForte@2026', {
    iterations: 100_000,
    nowIso: '2026-10-14T12:00:00.000Z',
  });

  const apiKey = 'AIzaSyCrossDeviceSecretExample12345';
  const envelope = await encryptVaultSecret(apiKey, dek);
  assert.equal(envelope.v, 1);
  assert.equal(envelope.alg, 'AES-256-GCM');
  assert.ok(!envelope.ciphertext.includes('AIza'));

  // Simulate another device pulling metadata + encryptedGeminiKey and unlocking with master password
  const secondDeviceDek = await unlockVaultWithPassword('SenhaForte@2026', metadata);
  const decrypted = await decryptVaultSecret(envelope, secondDeviceDek);
  assert.equal(decrypted, apiKey);

  // Wrong master password fails unlock
  await assert.rejects(() => unlockVaultWithPassword('SenhaErrada@999', metadata));

  // Unrelated Vault DEK fails secret decryption
  const otherVault = await setupVault('OutraSenha@2026', { iterations: 100_000 });
  await assert.rejects(() => decryptVaultSecret(envelope, otherVault.dek));

  // Cloud config serializer preserves valid envelope and rejects tampered/malformed payloads
  const cfg = serializeWorkspaceConfigForCloud({
    ownerUid: 'uid_1',
    aiAutonomyLevel: 2,
    vaultMetadata: metadata,
    encryptedGeminiKey: envelope,
    dashboardConfig: [],
    alertPreferences: DEFAULT_ALERT_PREFERENCES,
    financeHookConfig: DEFAULT_FINANCE_HOOK_CONFIG,
    clientUpdatedAt: '2026-10-14T12:00:00.000Z',
  });
  assert.deepEqual(cfg.encryptedGeminiKey, envelope);
  assert.equal(cleanEncryptedEnvelope({ v: 2, alg: 'AES-256-GCM', iv: 'x', ciphertext: 'y' }), null);
});

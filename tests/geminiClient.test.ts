import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearGeminiApiKey,
  getActiveGeminiKeyUid,
  getResolvedGeminiApiKey,
  getStoredGeminiApiKey,
  hasGeminiApiKey,
  InvalidGeminiKeyError,
  isGeminiKeyConfigError,
  isInvalidGeminiKeyError,
  isMissingGeminiKeyError,
  maskGeminiApiKey,
  MissingGeminiKeyError,
  normalizeGeminiModelPriority,
  DEFAULT_GEMINI_MODEL_PRIORITY,
  saveGeminiApiKey,
  setActiveGeminiKeyUid,
} from '../src/services/geminiKey.ts';
import {
  containsBlockedRecord,
  requestAiAssist,
  requestAiParseRecipe,
  requestAiRadarSuggestions,
  requestAiReviewDraft,
  requestAiSemanticSearch,
  requestAiTriage,
  requestFinanceChatAi,
  requestFinanceQuickEntryAi,
  testGeminiApiKey,
} from '../src/services/aiClient.ts';
import type { SanitizedAiRecord } from '../src/utils/aiPrivacy.ts';

function createMemoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

function makeSanitizedRecord(overrides: Partial<SanitizedAiRecord> = {}): SanitizedAiRecord {
  return {
    id: 'rec-1',
    title: 'Nota de teste',
    content: 'Conteúdo pessoal de teste.',
    recordType: 'nota',
    recordTypeLabel: 'Nota',
    status: 'ativo',
    epistemicType: 'nao_definido',
    epistemicLabel: 'Não definido',
    privacyLevel: 'pessoal',
    areaIds: [],
    projectId: null,
    frontName: null,
    tags: [],
    sourceLabel: '',
    sourceUrl: '',
    scheduledDate: null,
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('geminiKey per-UID local storage management', () => {
  beforeEach(() => {
    setActiveGeminiKeyUid(null);
  });

  afterEach(() => {
    setActiveGeminiKeyUid(null);
  });

  it('isolates stored keys per user UID and falls back to local when signed out', () => {
    const storage = createMemoryStorage();
    assert.equal(getActiveGeminiKeyUid(), 'local');

    saveGeminiApiKey('AIzaUserOneKey1234', 'uid-1', storage);
    saveGeminiApiKey('AIzaUserTwoKey5678', 'uid-2', storage);

    assert.equal(getStoredGeminiApiKey('uid-1', storage), 'AIzaUserOneKey1234');
    assert.equal(getStoredGeminiApiKey('uid-2', storage), 'AIzaUserTwoKey5678');
    assert.equal(getStoredGeminiApiKey('uid-3', storage), '');

    setActiveGeminiKeyUid('uid-1');
    assert.equal(getActiveGeminiKeyUid(), 'uid-1');
    assert.equal(getResolvedGeminiApiKey(undefined, storage).apiKey, 'AIzaUserOneKey1234');
    assert.equal(getResolvedGeminiApiKey(undefined, storage).source, 'device');
    assert.equal(hasGeminiApiKey(undefined, storage), true);

    clearGeminiApiKey('uid-1', storage);
    assert.equal(getStoredGeminiApiKey('uid-1', storage), '');
    assert.equal(getStoredGeminiApiKey('uid-2', storage), 'AIzaUserTwoKey5678');
    assert.equal(hasGeminiApiKey('uid-1', storage), false);
    assert.equal(getResolvedGeminiApiKey('uid-1', storage).source, 'none');
  });

  it('masks keys cleanly without exposing middle characters', () => {
    assert.equal(maskGeminiApiKey(''), '');
    assert.equal(maskGeminiApiKey('short'), '••••••••');
    assert.equal(maskGeminiApiKey('AIzaSyTestKey9876'), 'AIza••••••9876');
  });

  it('identifies missing and invalid Gemini key errors via type guards', () => {
    const missing = new MissingGeminiKeyError();
    const invalid = new InvalidGeminiKeyError();
    const generic = new Error('Falha genérica');

    assert.equal(isMissingGeminiKeyError(missing), true);
    assert.equal(isInvalidGeminiKeyError(missing), false);
    assert.equal(isGeminiKeyConfigError(missing), true);

    assert.equal(isInvalidGeminiKeyError(invalid), true);
    assert.equal(isMissingGeminiKeyError(invalid), false);
    assert.equal(isGeminiKeyConfigError(invalid), true);

    assert.equal(isGeminiKeyConfigError(generic), false);
  });

  it('normalizes model priority list preserving current defaults and dropping obsolete IDs', () => {
    assert.deepEqual(DEFAULT_GEMINI_MODEL_PRIORITY, [
      'gemini-4-hydrogen',
      'gemini-helium',
      'gemini-3.5-flash-lite',
      'gemini-2.5-flash',
    ]);
    assert.deepEqual(
      normalizeGeminiModelPriority(['gemini-1.5-pro', 'gemini-3.5-flash-lite', 'gemini-3.5-flash-lite']),
      ['gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-helium', 'gemini-2.5-flash']
    );
    assert.deepEqual(normalizeGeminiModelPriority(null), DEFAULT_GEMINI_MODEL_PRIORITY);
  });
});

describe('aiClient direct Gemini guardrails', () => {
  beforeEach(() => {
    setActiveGeminiKeyUid('test-missing-key-uid');
  });

  afterEach(() => {
    setActiveGeminiKeyUid(null);
  });

  it('throws MissingGeminiKeyError across all AI functions when no key is configured', async () => {
    const safeRec = makeSanitizedRecord();

    await assert.rejects(
      () => requestAiTriage({ record: safeRec, areas: [], projects: [] }),
      (err) => isMissingGeminiKeyError(err)
    );

    await assert.rejects(
      () => requestAiSemanticSearch({ query: 'planejamento', records: [safeRec] }),
      (err) => isMissingGeminiKeyError(err)
    );

    await assert.rejects(
      () =>
        requestAiAssist({
          question: 'Quais são meus próximos passos?',
          autonomyLevel: 2,
          scopeLabel: 'Base pessoal',
          history: [],
          records: [safeRec],
          areas: [],
          projects: [],
          objectives: [],
        }),
      (err) => isMissingGeminiKeyError(err)
    );

    await assert.rejects(
      () =>
        requestAiRadarSuggestions({
          records: [safeRec],
          areas: [],
          projects: [],
          objectives: [],
          existingTitles: [],
        }),
      (err) => isMissingGeminiKeyError(err)
    );

    await assert.rejects(
      () =>
        requestAiReviewDraft({
          periodType: 'semanal',
          periodLabel: 'Semana atual',
          metrics: { concluidos: 2 },
          objectives: [],
          records: [safeRec],
        }),
      (err) => isMissingGeminiKeyError(err)
    );

    await assert.rejects(
      () =>
        requestFinanceQuickEntryAi({
          text: 'Almoço 45 reais no Pix',
          today: '2026-01-10',
          yesterday: '2026-01-09',
          banks: ['Nubank'],
          catsOut: ['Alimentação'],
          catsIn: ['Salário'],
          catsNeutral: ['Transferência'],
        }),
      (err) => isMissingGeminiKeyError(err)
    );

    await assert.rejects(
      () =>
        requestFinanceChatAi({
          financialContext: 'Resumo do mês: R$ 0,00',
          history: [{ role: 'user', text: 'Como estão meus gastos?' }],
        }),
      (err) => isMissingGeminiKeyError(err)
    );

    await assert.rejects(
      () => requestAiParseRecipe('2 ovos, 1 tomate e azeite. Misture e leve à frigideira.'),
      (err) => isMissingGeminiKeyError(err)
    );

    const emptyTestRes = await testGeminiApiKey('   ');
    assert.equal(emptyTestRes.valid, false);
  });

  it('enforces Sensível and locked privacy block before checking key or calling Gemini', async () => {
    const sensitiveRec = makeSanitizedRecord({
      id: 'rec-sensivel',
      privacyLevel: 'sensivel' as unknown as 'pessoal',
    });
    const lockedRec = { ...makeSanitizedRecord({ id: 'rec-locked' }), isLocked: true } as unknown as SanitizedAiRecord;
    const encryptedRec = {
      ...makeSanitizedRecord({ id: 'rec-enc' }),
      encryptedPayload: 'ciphertext',
    } as unknown as SanitizedAiRecord;

    assert.equal(containsBlockedRecord([sensitiveRec]), true);
    assert.equal(containsBlockedRecord([lockedRec]), true);
    assert.equal(containsBlockedRecord([encryptedRec]), true);
    assert.equal(containsBlockedRecord([makeSanitizedRecord()]), false);

    await assert.rejects(
      () => requestAiTriage({ record: sensitiveRec, areas: [], projects: [] }),
      /Bloqueio de privacidade/
    );

    await assert.rejects(
      () => requestAiSemanticSearch({ query: 'segredo', records: [lockedRec] }),
      /Bloqueio de privacidade/
    );

    await assert.rejects(
      () =>
        requestAiAssist({
          question: 'Resuma isso',
          autonomyLevel: 1,
          scopeLabel: 'Teste',
          history: [],
          records: [encryptedRec],
          areas: [],
          projects: [],
          objectives: [],
        }),
      /Bloqueio de privacidade/
    );
  });
});

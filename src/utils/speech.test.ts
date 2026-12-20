import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatVoiceTimer,
  normalizeAudioMimeForGemini,
  sanitizeTextForSpeech,
} from './speech.ts';
import { normalizeVoiceCapturedItems } from '../services/aiClient.ts';

test('formatVoiceTimer renders MM:SS safely with zero padding', () => {
  assert.equal(formatVoiceTimer(0), '00:00');
  assert.equal(formatVoiceTimer(9), '00:09');
  assert.equal(formatVoiceTimer(65), '01:05');
  assert.equal(formatVoiceTimer(125.9), '02:05');
  assert.equal(formatVoiceTimer(-4), '00:00');
});

test('sanitizeTextForSpeech strips markdown, bullets, and URLs cleanly', () => {
  const input =
    '## Resumo\n- **Pagar** condomínio amanhã\n* Veja em https://example.com/boleto `urgente`';
  const out = sanitizeTextForSpeech(input);
  assert.equal(out, 'Resumo Pagar condomínio amanhã Veja em link urgente');
});

test('normalizeAudioMimeForGemini maps browser MIME variants cleanly', () => {
  assert.equal(normalizeAudioMimeForGemini('audio/webm;codecs=opus'), 'audio/webm');
  assert.equal(normalizeAudioMimeForGemini('audio/x-m4a'), 'audio/mp4');
  assert.equal(normalizeAudioMimeForGemini('audio/mp4;codecs=mp4a.40.2'), 'audio/mp4');
  assert.equal(normalizeAudioMimeForGemini(''), 'audio/webm');
});

test('normalizeVoiceCapturedItems classifies, parses dates/BRL, and drops invalid rows', () => {
  const parsed = normalizeVoiceCapturedItems([
    {
      kind: 'tarefa',
      title: 'Pagar condomínio',
      content: 'Boleto do mês',
      scheduledDate: '2026-12-21',
      scheduledTime: '09:30',
      amount: 0,
    },
    {
      kind: 'compra',
      title: 'Café',
      content: '',
      scheduledDate: '2026-12-21',
      scheduledTime: '10:00',
      amount: 12,
    },
    {
      kind: 'gasto',
      title: 'Almoço',
      content: '',
      scheduledDate: '2026-12-20',
      scheduledTime: '',
      amount: 'R$ 45,50',
    },
    {
      kind: 'invalid_kind',
      title: 'Ligar para o João depois',
      content: '',
      scheduledDate: 'bad-date',
      scheduledTime: '99:99',
      amount: -5,
    },
    {
      kind: 'nota',
      title: '   ',
    },
  ]);

  assert.equal(parsed.length, 4);
  assert.deepEqual(parsed[0], {
    kind: 'tarefa',
    title: 'Pagar condomínio',
    content: 'Boleto do mês',
    scheduledDate: '2026-12-21',
    scheduledTime: '09:30',
    amount: null,
  });
  assert.deepEqual(parsed[1], {
    kind: 'compra',
    title: 'Café',
    content: '',
    scheduledDate: null,
    scheduledTime: null,
    amount: null,
  });
  assert.deepEqual(parsed[2], {
    kind: 'gasto',
    title: 'Almoço',
    content: '',
    scheduledDate: '2026-12-20',
    scheduledTime: null,
    amount: 45.5,
  });
  assert.deepEqual(parsed[3], {
    kind: 'nota',
    title: 'Ligar para o João depois',
    content: '',
    scheduledDate: null,
    scheduledTime: null,
    amount: null,
  });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCalendarDateRange,
  buildGmailWebUrl,
  buildGoogleCalendarEventPayload,
  decodeBase64UrlUtf8,
  detectCalendarConflicts,
  extractDatesFromPortugueseText,
  formatCalendarAccessRole,
  formatDriveMimeLabel,
  isCalendarExportBlocked,
  parseGmailMessage,
  resolveSelectedCalendarIds,
  sanitizeExternalUrl,
  sortAndUnifyCalendarEvents,
  stripHtmlToPlainText,
  type GoogleCalendarEventItem,
  type GoogleCalendarListItem,
} from './googleWorkspace';

test('extractDatesFromPortugueseText finds dd/mm/aaaa, dd/mm/aa, dd/mm, ISO and Portuguese long dates', () => {
  const sample = `
    Audiência pública confirmada para 15/12/2026 na Câmara de Avaré.
    Prazo para emendas: 20 de janeiro de 2027 e revisão em 05/02/27.
    Lembrete anterior: 12/12 e referência técnica 2026-12-28.
    Data inválida 31/02/2026 deve ser ignorada.
  `;
  const hits = extractDatesFromPortugueseText(sample, 2026);
  const ymds = hits.map((h) => h.ymd);
  assert.deepEqual(ymds, [
    '2026-12-12',
    '2026-12-15',
    '2026-12-28',
    '2027-01-20',
    '2027-02-05',
  ]);
});

test('decodeBase64UrlUtf8 and stripHtmlToPlainText safely decode accented Gmail content without HTML tags', () => {
  const utf8 = 'Reunião sobre drenagem urbana — Avaré (3º quadrimestre)';
  const b64url = Buffer.from(utf8, 'utf-8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  assert.equal(decodeBase64UrlUtf8(b64url), utf8);

  const html =
    '<div><style>.x{color:red}</style><script>alert(1)</script><p>Olá &amp; bem-vindo!</p><br><p>Prazo: 18/12/2026</p></div>';
  const stripped = stripHtmlToPlainText(html);
  assert.equal(stripped.includes('<script>'), false);
  assert.equal(stripped.includes('alert(1)'), false);
  assert.ok(stripped.includes('Olá & bem-vindo!'));
  assert.ok(stripped.includes('Prazo: 18/12/2026'));
});

test('parseGmailMessage extracts headers, plain body, safe webUrl and detected dates', () => {
  const body = 'Convite para debate em 22 de dezembro de 2026 às 19h.';
  const b64url = Buffer.from(body, 'utf-8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  const parsed = parseGmailMessage({
    id: 'msg-123',
    threadId: 'thr-999',
    snippet: 'Convite para debate...',
    internalDate: String(new Date('2026-12-08T12:00:00Z').getTime()),
    payload: {
      headers: [
        { name: 'Subject', value: 'Pauta: transparência municipal' },
        { name: 'From', value: 'Assessoria <contato@exemplo.gov.br>' },
      ],
      mimeType: 'multipart/alternative',
      parts: [
        { mimeType: 'text/plain', body: { data: b64url } },
      ],
    },
  });

  assert.equal(parsed.subject, 'Pauta: transparência municipal');
  assert.equal(parsed.from, 'Assessoria <contato@exemplo.gov.br>');
  assert.equal(parsed.bodyText, body);
  assert.equal(parsed.webUrl, buildGmailWebUrl('msg-123'));
  assert.equal(parsed.extractedDates.length, 1);
  assert.equal(parsed.extractedDates[0].ymd, '2026-12-22');
});

test('detectCalendarConflicts flags divergent title, date, and time without silent overwrite', () => {
  const localStart = new Date(2026, 11, 10, 19, 0, 0);
  const localEnd = new Date(2026, 11, 10, 20, 0, 0);
  const remote: GoogleCalendarEventItem = {
    id: 'evt-1',
    summary: 'Sessão da Câmara (horário atualizado)',
    start: { dateTime: localStart.toISOString() },
    end: { dateTime: localEnd.toISOString() },
  };

  const same = detectCalendarConflicts(
    { title: 'Sessão da Câmara (horário atualizado)', scheduledDate: '2026-12-10', scheduledTime: '19:00' },
    remote
  );
  assert.equal(same.hasConflict, false);

  const divergent = detectCalendarConflicts(
    { title: 'Sessão da Câmara', scheduledDate: '2026-12-09', scheduledTime: '18:30' },
    remote
  );
  assert.equal(divergent.hasConflict, true);
  assert.deepEqual(divergent.changedFields, ['title', 'date', 'time']);
});

test('buildGoogleCalendarEventPayload handles timed and all-day events and blocks sensitive records', () => {
  assert.equal(isCalendarExportBlocked({ privacyLevel: 'sensivel', isLocked: false }), true);
  assert.equal(isCalendarExportBlocked({ privacyLevel: 'pessoal', isLocked: true }), true);
  assert.equal(isCalendarExportBlocked({ privacyLevel: 'pessoal', isLocked: false }), false);
  assert.equal(isCalendarExportBlocked({ privacyLevel: 'restrito', isLocked: false }), false);

  const allDay = buildGoogleCalendarEventPayload({
    title: 'Prazo editorial',
    content: 'Enviar revisão final.',
    scheduledDate: '2026-12-15',
    scheduledTime: null,
  });
  assert.equal(allDay.start.date, '2026-12-15');
  assert.equal(allDay.end.date, '2026-12-16');

  const timed = buildGoogleCalendarEventPayload(
    {
      title: 'Entrevista',
      content: '',
      scheduledDate: '2026-12-15',
      scheduledTime: '14:30',
    },
    45,
    'America/Sao_Paulo'
  );
  assert.ok(timed.start.dateTime);
  assert.ok(timed.end.dateTime);
  const diffMin =
    (new Date(timed.end.dateTime!).getTime() - new Date(timed.start.dateTime!).getTime()) / 60_000;
  assert.equal(diffMin, 45);
});

test('formatDriveMimeLabel, buildCalendarDateRange and sanitizeExternalUrl handle edge cases', () => {
  assert.equal(formatDriveMimeLabel('application/vnd.google-apps.document'), 'Documento Google');
  assert.equal(formatDriveMimeLabel('application/pdf'), 'PDF');
  assert.equal(formatDriveMimeLabel('application/vnd.google-apps.folder'), 'Pasta');
  assert.equal(sanitizeExternalUrl('https://docs.google.com/document/d/abc'), 'https://docs.google.com/document/d/abc');
  assert.equal(sanitizeExternalUrl('javascript:alert(1)'), undefined);

  const range = buildCalendarDateRange('2026-12-08', 7, 30);
  assert.ok(new Date(range.timeMin).getTime() < new Date(range.timeMax).getTime());
});

test('resolveSelectedCalendarIds, sortAndUnifyCalendarEvents and formatCalendarAccessRole handle multi-calendar data', () => {
  const calendars: GoogleCalendarListItem[] = [
    { id: 'primary-cal', summary: 'Principal', accessRole: 'owner', primary: true, selected: true },
    { id: 'sports-cal', summary: 'Treinos e Corrida', accessRole: 'reader', selected: false },
    { id: 'work-cal', summary: 'Trabalho', accessRole: 'writer', selected: true },
  ];

  assert.deepEqual(resolveSelectedCalendarIds(calendars, null), ['primary-cal', 'work-cal']);
  assert.deepEqual(resolveSelectedCalendarIds(calendars, ['sports-cal']), ['sports-cal']);
  assert.deepEqual(resolveSelectedCalendarIds(calendars, []), []);

  assert.equal(formatCalendarAccessRole('owner'), 'Proprietário');
  assert.equal(formatCalendarAccessRole('writer'), 'Editor');
  assert.equal(formatCalendarAccessRole('reader'), 'Leitura');

  const unified = sortAndUnifyCalendarEvents([
    {
      id: 'b',
      calendarId: 'sports-cal',
      summary: 'Corrida no parque',
      start: { dateTime: '2026-12-20T16:00:00Z' },
      end: { dateTime: '2026-12-20T18:00:00Z' },
    },
    {
      id: 'a',
      calendarId: 'primary-cal',
      summary: 'Consulta',
      start: { date: '2026-12-15' },
      end: { date: '2026-12-16' },
    },
    {
      id: 'b',
      calendarId: 'sports-cal',
      summary: 'Corrida no parque',
      start: { dateTime: '2026-12-20T16:00:00Z' },
      end: { dateTime: '2026-12-20T18:00:00Z' },
    },
    {
      id: 'c',
      calendarId: 'work-cal',
      summary: 'Cancelado',
      status: 'cancelled',
      start: { date: '2026-12-14' },
      end: { date: '2026-12-15' },
    },
  ]);

  assert.deepEqual(
    unified.map((e) => e.id),
    ['a', 'b']
  );
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRecordInputFromShare, parseShareTargetUrl, sanitizeSharedHttpUrl } from './shareTarget';

test('sanitizeSharedHttpUrl keeps http/https and rejects javascript/data URLs', () => {
  assert.equal(sanitizeSharedHttpUrl('https://anotai.app/artigo?x=1'), 'https://anotai.app/artigo?x=1');
  assert.equal(sanitizeSharedHttpUrl('http://exemplo.com.br'), 'http://exemplo.com.br/');
  assert.equal(sanitizeSharedHttpUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeSharedHttpUrl('data:text/html,hi'), '');
  assert.equal(sanitizeSharedHttpUrl('not-a-url'), '');
});

test('parseShareTargetUrl extracts title, text, and url from /share-target', () => {
  const parsed = parseShareTargetUrl(
    '/share-target',
    '?title=Relat%C3%B3rio+TCE&text=Ler+anexo+de+despesas&url=https%3A%2F%2Ftce.sp.gov.br%2Fdoc'
  );
  assert.deepEqual(parsed, {
    title: 'Relatório TCE',
    text: 'Ler anexo de despesas',
    url: 'https://tce.sp.gov.br/doc',
  });
});

test('parseShareTargetUrl extracts embedded URL from Android/iOS text param when url is absent', () => {
  const parsed = parseShareTargetUrl(
    '/share-target/',
    '?title=Link+r%C3%A1pido&text=https%3A%2F%2Fexample.com%2Fpost'
  );
  assert.deepEqual(parsed, {
    title: 'Link rápido',
    text: '',
    url: 'https://example.com/post',
  });
});

test('parseShareTargetUrl ignores normal workspace routes', () => {
  assert.equal(parseShareTargetUrl('/', '?title=Ignored'), null);
  assert.equal(parseShareTargetUrl('/share-target', ''), null);
});

test('buildRecordInputFromShare targets Entrada directly without prior classification', () => {
  const input = buildRecordInputFromShare({
    title: 'Artigo de referência',
    text: 'Trecho salvo pelo celular.',
    url: 'https://www.nexojornal.com.br/expresso/teste',
  });

  assert.equal(input.recordType, 'entrada');
  assert.equal(input.privacyLevel, 'pessoal');
  assert.equal(input.title, 'Artigo de referência');
  assert.equal(input.content, 'Trecho salvo pelo celular.');
  assert.equal(input.sourceUrl, 'https://www.nexojornal.com.br/expresso/teste');
  assert.equal(input.sourceLabel, 'nexojornal.com.br');
  assert.deepEqual(input.tags, [{ label: 'compartilhado', dimension: 'origem' }]);
});

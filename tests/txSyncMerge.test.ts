import assert from 'node:assert/strict';
import test from 'node:test';
import type { Transaction } from '../src/modules/financeiro/types/finance';
import { reconcileTransactionsByClientId } from '../src/modules/financeiro/utils/txSyncMerge';

function makeTx(id: number, overrides: Partial<Transaction> = {}): Transaction {
  return {
    id,
    date: '2026-10-10',
    bank: 'Nubank',
    desc: `Lançamento ${id}`,
    cat: 'Mercado',
    val: -50,
    mod: 'Crédito',
    kind: 'variavel',
    ign: false,
    orig: `Lançamento ${id}`,
    ...overrides,
  };
}

test('reconcileTransactionsByClientId pushes local-only txs and incorporates missing cloud txs', () => {
  const localRows = [
    makeTx(1, { desc: 'Local e Nuvem' }),
    makeTx(2, { desc: 'Só Local Offline', date: '2026-10-11' }),
    makeTx(3, { desc: 'Outro Local', date: '2026-10-12' }),
  ];
  const cloudRows = [
    makeTx(1, { docId: 'tx_1', desc: 'Local e Nuvem' }),
    makeTx(4, { docId: 'tx_4', desc: 'Criado no Celular', date: '2026-10-09' }),
    makeTx(5, { docId: 'tx_5', desc: 'Importado no PC', date: '2026-10-15' }),
  ];

  const result = reconcileTransactionsByClientId({
    localRows,
    cloudRows,
    dirtyTxIds: [],
    deletedTxIds: [],
  });

  assert.deepEqual(
    result.mergedTransactions.map((t) => t.id),
    [4, 1, 2, 3, 5]
  );
  assert.deepEqual(
    result.upsertRowsToPush.map((t) => t.id),
    [2, 3]
  );
  assert.equal(result.incorporatedFromCloudCount, 2);
  assert.equal(result.deleteIdsToPush.length, 0);
  // Clean matched item inherits cloud docId without being re-pushed
  assert.equal(result.mergedTransactions.find((t) => t.id === 1)?.docId, 'tx_1');
});

test('reconcileTransactionsByClientId preserves dirty local edits and handles local deletions', () => {
  const localRows = [
    makeTx(10, { desc: 'Editado Localmente', val: -120 }),
    makeTx(11, { desc: 'Limpo' }),
  ];
  const cloudRows = [
    makeTx(10, { docId: 'custom_10', desc: 'Versão Antiga Nuvem', val: -90 }),
    makeTx(11, { docId: 'tx_11', desc: 'Atualizado na Nuvem', val: -75 }),
    makeTx(12, { docId: 'tx_12', desc: 'Excluído Localmente' }),
    makeTx(13, { docId: 'tx_13', desc: 'Novo da Nuvem' }),
  ];

  const result = reconcileTransactionsByClientId({
    localRows,
    cloudRows,
    dirtyTxIds: [10],
    deletedTxIds: [12],
  });

  assert.deepEqual(
    result.mergedTransactions.map((t) => t.id),
    [10, 11, 13]
  );
  const tx10 = result.mergedTransactions.find((t) => t.id === 10);
  assert.equal(tx10?.desc, 'Editado Localmente');
  assert.equal(tx10?.val, -120);
  assert.equal(tx10?.docId, 'custom_10');

  const tx11 = result.mergedTransactions.find((t) => t.id === 11);
  assert.equal(tx11?.desc, 'Atualizado na Nuvem');

  assert.deepEqual(
    result.upsertRowsToPush.map((t) => t.id),
    [10]
  );
  assert.deepEqual(result.deleteIdsToPush, [{ id: 12, docId: 'tx_12' }]);
  assert.equal(result.incorporatedFromCloudCount, 1);
});

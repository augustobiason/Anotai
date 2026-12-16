import type { Transaction } from '../types/finance';

export interface ReconcileTransactionsInput {
  localRows: Transaction[];
  cloudRows: Transaction[];
  dirtyTxIds: number[];
  deletedTxIds: number[];
}

export interface ReconcileTransactionsResult {
  mergedTransactions: Transaction[];
  upsertRowsToPush: Transaction[];
  deleteIdsToPush: Array<{ id: number; docId?: string }>;
  incorporatedFromCloudCount: number;
}

function compareTransactions(a: Transaction, b: Transaction): number {
  if (a.date < b.date) return -1;
  if (a.date > b.date) return 1;
  return a.id - b.id;
}

/**
 * Reconciles local IndexedDB transactions with Firestore transactions using `clientId` (`tx.id`).
 * - Local transactions absent in Firestore (and not pending deletion) are preserved locally and queued for batch upload.
 * - Dirty local transactions keep local edits (inheriting cloud `docId` when present) and are queued for batch upload.
 * - Cloud transactions absent locally (and not pending deletion) are incorporated into the local set.
 * - Pending deletions (`deletedTxIds`) are excluded from the merged list and queued for batch delete.
 */
export function reconcileTransactionsByClientId(
  input: ReconcileTransactionsInput
): ReconcileTransactionsResult {
  const dirtySet = new Set(input.dirtyTxIds);
  const deletedSet = new Set(input.deletedTxIds);

  const cloudByClientId = new Map<number, Transaction>();
  for (const cloudTx of input.cloudRows) {
    cloudByClientId.set(cloudTx.id, cloudTx);
  }

  const localByClientId = new Map<number, Transaction>();
  for (const localTx of input.localRows) {
    localByClientId.set(localTx.id, localTx);
  }

  const mergedMap = new Map<number, Transaction>();
  const upsertRowsToPush: Transaction[] = [];
  let incorporatedFromCloudCount = 0;

  for (const [clientId, localTx] of localByClientId.entries()) {
    if (deletedSet.has(clientId)) continue;

    const cloudTx = cloudByClientId.get(clientId);
    if (!cloudTx) {
      mergedMap.set(clientId, localTx);
      upsertRowsToPush.push(localTx);
      continue;
    }

    if (dirtySet.has(clientId)) {
      const resolvedLocal =
        cloudTx.docId && localTx.docId !== cloudTx.docId
          ? { ...localTx, docId: cloudTx.docId }
          : localTx;
      mergedMap.set(clientId, resolvedLocal);
      upsertRowsToPush.push(resolvedLocal);
      continue;
    }

    mergedMap.set(clientId, cloudTx);
  }

  for (const [clientId, cloudTx] of cloudByClientId.entries()) {
    if (deletedSet.has(clientId)) continue;
    if (!localByClientId.has(clientId)) {
      mergedMap.set(clientId, cloudTx);
      incorporatedFromCloudCount += 1;
    }
  }

  const deleteIdsToPush: Array<{ id: number; docId?: string }> = [];
  for (const delId of deletedSet) {
    const cloudDoc = cloudByClientId.get(delId);
    deleteIdsToPush.push(cloudDoc?.docId ? { id: delId, docId: cloudDoc.docId } : { id: delId });
  }

  const mergedTransactions = Array.from(mergedMap.values()).sort(compareTransactions);

  return {
    mergedTransactions,
    upsertRowsToPush,
    deleteIdsToPush,
    incorporatedFromCloudCount,
  };
}

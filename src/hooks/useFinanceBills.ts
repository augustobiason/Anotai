import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BILLS_UPDATED_EVENT,
  createFinanceBillRecord,
  filterUrgentBills,
  loadCachedBills,
  softDeleteFinanceBill,
  sortFinanceBills,
  subscribePersonalAndSharedBills,
  updateFinanceBillStatus,
  type UrgentBillItem,
} from '../services/billsSync';
import { subscribeCoupleSpaceForShopping } from '../modules/financeiro/services/shoppingSync';
import type { FinanceBill, FinanceBillInput, PartnerLink } from '../modules/financeiro/types/finance';
import { toYmd } from '../utils/format';

export interface UseFinanceBillsOptions {
  uid: string;
  isTestMode: boolean;
  partnerLink?: PartnerLink | null;
  knownCoupleId?: string | null;
  todayYmd?: string;
}

export function useFinanceBills({
  uid,
  isTestMode,
  partnerLink = null,
  knownCoupleId = null,
  todayYmd,
}: UseFinanceBillsOptions) {
  const [resolvedCoupleId, setResolvedCoupleId] = useState<string | null>(knownCoupleId);
  const [bills, setBills] = useState<FinanceBill[]>(() =>
    uid ? sortFinanceBills(loadCachedBills(uid, isTestMode)) : []
  );

  useEffect(() => {
    if (knownCoupleId) {
      setResolvedCoupleId(knownCoupleId);
    }
  }, [knownCoupleId]);

  useEffect(() => {
    if (!uid) {
      setResolvedCoupleId(null);
      return;
    }
    if (isTestMode) {
      setResolvedCoupleId('couple_sandbox_casal');
      return;
    }
    if (knownCoupleId) {
      setResolvedCoupleId(knownCoupleId);
      return;
    }
    const unsubCouple = subscribeCoupleSpaceForShopping(uid, partnerLink, false, (cId) => {
      setResolvedCoupleId(cId);
    });
    return () => {
      unsubCouple();
    };
  }, [uid, isTestMode, partnerLink, knownCoupleId]);

  useEffect(() => {
    if (!uid) {
      setBills([]);
      return;
    }

    setBills(sortFinanceBills(loadCachedBills(uid, isTestMode)));

    const unsubBills = subscribePersonalAndSharedBills({
      uid,
      coupleId: resolvedCoupleId,
      isTestMode,
      onBills: (next) => {
        setBills(next);
      },
    });

    const onLocalBillsUpdated = (evt: Event) => {
      const detail = (evt as CustomEvent<{ uid?: string; isTestMode?: boolean }>).detail;
      if (detail && detail.uid === uid && detail.isTestMode === isTestMode) {
        setBills(sortFinanceBills(loadCachedBills(uid, isTestMode)));
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener(BILLS_UPDATED_EVENT, onLocalBillsUpdated);
    }

    return () => {
      unsubBills();
      if (typeof window !== 'undefined') {
        window.removeEventListener(BILLS_UPDATED_EVENT, onLocalBillsUpdated);
      }
    };
  }, [uid, resolvedCoupleId, isTestMode]);

  const effectiveTodayYmd = todayYmd || toYmd();

  const pendingBills = useMemo(
    () => bills.filter((b) => !b.deletedAt && b.status === 'pendente'),
    [bills]
  );

  const paidBills = useMemo(
    () => bills.filter((b) => !b.deletedAt && b.status === 'pago'),
    [bills]
  );

  const urgentBills: UrgentBillItem[] = useMemo(
    () => filterUrgentBills(bills, effectiveTodayYmd, 3),
    [bills, effectiveTodayYmd]
  );

  const addBill = useCallback(
    async (input: FinanceBillInput): Promise<FinanceBill> => {
      const created = await createFinanceBillRecord({
        uid,
        coupleId: resolvedCoupleId,
        isTestMode,
        input,
      });
      setBills((prev) => sortFinanceBills([created, ...prev.filter((b) => b.id !== created.id)]));
      return created;
    },
    [uid, resolvedCoupleId, isTestMode]
  );

  const markBillAsPaid = useCallback(
    async (bill: FinanceBill): Promise<FinanceBill> => {
      const updated = await updateFinanceBillStatus({
        uid,
        isTestMode,
        bill,
        status: 'pago',
      });
      setBills((prev) => sortFinanceBills(prev.map((b) => (b.id === bill.id ? updated : b))));
      return updated;
    },
    [uid, isTestMode]
  );

  const reopenBill = useCallback(
    async (bill: FinanceBill): Promise<FinanceBill> => {
      const updated = await updateFinanceBillStatus({
        uid,
        isTestMode,
        bill,
        status: 'pendente',
      });
      setBills((prev) => sortFinanceBills(prev.map((b) => (b.id === bill.id ? updated : b))));
      return updated;
    },
    [uid, isTestMode]
  );

  const deleteBill = useCallback(
    async (bill: FinanceBill): Promise<void> => {
      setBills((prev) => prev.filter((b) => b.id !== bill.id));
      await softDeleteFinanceBill({
        uid,
        isTestMode,
        bill,
      });
    },
    [uid, isTestMode]
  );

  return {
    bills,
    pendingBills,
    paidBills,
    urgentBills,
    coupleId: resolvedCoupleId,
    addBill,
    markBillAsPaid,
    reopenBill,
    deleteBill,
  };
}

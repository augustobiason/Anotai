import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Calendar,
  Check,
  ClipboardPaste,
  Database,
  FileUp,
  HardDrive,
  Loader2,
  PenLine,
  Sparkles,
  Table2,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { GoogleCalendarSelector } from '../../../../components/GoogleCalendarSelector';
import { MissingGeminiKeyNotice } from '../../../../components/MissingGeminiKeyNotice';
import { SheetDragHandle } from '../../../../components/SheetDragHandle';
import { useAnotai } from '../../../../context/AnotaiContext';
import { useGoogleWorkspace } from '../../../../context/GoogleWorkspaceContext';
import { useGeminiKeyStatus } from '../../../../hooks/useGeminiKeyStatus';
import { useSwipeToDismiss } from '../../../../hooks/useSwipeToDismiss';
import {
  isGeminiKeyConfigError,
  requestFinanceCategorizeAi,
  requestFinanceQuickEntryAi,
} from '../../../../services/aiClient';
import { getWorkspaceAccessToken } from '../../../../services/googleAuth';
import {
  downloadGoogleDriveFile,
  GoogleWorkspaceApiError,
  GoogleWorkspaceAuthExpiredError,
  listGoogleEventsAcrossCalendars,
  openGoogleDrivePicker,
} from '../../../../services/googleWorkspaceApi';
import {
  buildCalendarDateRange,
  resolveSelectedCalendarIds,
} from '../../../../utils/googleWorkspace';
import { useFinance, type BatchImportProgress } from '../../context/FinanceContext';
import type { Modality, Transaction } from '../../types/finance';
import type { ParsedBackupPayload } from '../../utils/exporters';
import {
  extractMonetaryEventsFromCalendar,
  parseDriveFinanceBuffer,
} from '../../services/googleFinanceWorkspace';
import { DriveBackupPreviewModal } from './DriveBackupPreviewModal';
import { CoupleSplitModal } from './CoupleSplitModal';
import { TabularImportPanel } from './TabularImportPanel';
import {
  allCatsOf,
  applyRule,
  catMap,
  classify,
  migrateRow,
  MODS,
} from '../../utils/financeRules';
import { brl, dmy, dupId, isoOffset, norm } from '../../utils/format';
import {
  bankFromOrg,
  buildTxFromParsed,
  decodeBuf,
  extractPdfLines,
  parseFormat,
  parseOFX,
  parseSantanderPDF,
  type ParsedRow,
} from '../../utils/parsers';
import {
  isSpreadsheetFilename,
  normalizeCanonicalBankHint,
  parseTabularFileBuffer,
  parseTabularPastedText,
  type TabularSource,
} from '../../utils/tabularImport';

export interface EntryModalInitialDraft {
  prompt?: string;
  previewItem?: Omit<AiPreviewItem, 'id'>;
}

interface EntryModalProps {
  initialTab?: 'manual' | 'ai' | 'file' | 'paste';
  initialDraft?: EntryModalInitialDraft | null;
  onClose: () => void;
}

interface AiPreviewItem {
  id: number;
  date: string;
  desc: string;
  cat: string;
  val: number;
  bank: string;
  mod: Modality;
  splitAmbos?: boolean;
}

export const EntryModal: React.FC<EntryModalProps> = ({
  initialTab = 'manual',
  initialDraft = null,
  onClose,
}) => {
  const {
    user,
    coupleId,
    coupleModeEnabled,
    isTestMode,
    allTransactions,
    configs,
    partnerLink,
    addBill,
    addTransactions,
    addTransactionsBatch,
    shareTransactionsWithCouple,
    applyBackupPayload,
    isGoogleConnected,
    googleAuthLoading,
    connectGoogleWorkspace,
    handleGoogleAuthExpired,
    showToast,
  } = useFinance();
  const hasCoupleSpace = coupleModeEnabled && Boolean(partnerLink || coupleId || isTestMode);
  const partnerLabel = partnerLink?.partnerName || 'Parceiro';
  const defaultCoupleId = coupleId || (isTestMode ? 'couple_sandbox_casal' : undefined);

  const {
    googleCalendars,
    googleCalendarsLoaded,
    selectedCalendarIds,
    loadGoogleCalendars,
  } = useGoogleWorkspace();
  const { openAiSettings } = useAnotai();
  const geminiKey = useGeminiKeyStatus(user.uid);

  const [tab, setTab] = useState<'manual' | 'ai' | 'file' | 'paste'>(initialTab);
  const [aiSharePartner, setAiSharePartner] = useState(false);
  const [aiSplitPct, setAiSplitPct] = useState(50);
  const [manualSplitPct, setManualSplitPct] = useState(50);
  const [splitModalContext, setSplitModalContext] = useState<'manual' | 'ai' | null>(null);

  // Tab 0: Manual Entry Form
  const [manualType, setManualType] = useState<'despesa' | 'receita'>('despesa');
  const [manualDate, setManualDate] = useState<string>(() => isoOffset(0));
  const [manualAmount, setManualAmount] = useState('');
  const [manualDesc, setManualDesc] = useState('');
  const [manualCat, setManualCat] = useState<string>(
    () => configs.categorias.out[0] || 'Outros'
  );
  const [manualBank, setManualBank] = useState<string>(
    () => configs.formatos.formats[0]?.name || ''
  );
  const [manualMod, setManualMod] = useState<Modality>('');
  const [manualKind, setManualKind] = useState<'' | 'fixa' | 'variavel'>('');
  const [manualSharePartner, setManualSharePartner] = useState(false);
  const navigate = useNavigate();
  const [manualAsBill, setManualAsBill] = useState(false);
  const [manualCatTouched, setManualCatTouched] = useState(false);
  const [manualCatSource, setManualCatSource] = useState<'' | 'rule' | 'ai'>('');
  const [manualAiLoading, setManualAiLoading] = useState(false);
  const [manualSaving, setManualSaving] = useState(false);
  const [manualError, setManualError] = useState('');

  // Tab 1: AI Quick Entry (+ Calendar import)
  const [aiPrompt, setAiPrompt] = useState(initialDraft?.prompt ?? '');
  const [aiLoading, setAiLoading] = useState(false);
  const [calendarFetching, setCalendarFetching] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiMissingKey, setAiMissingKey] = useState(false);
  const [aiPreview, setAiPreview] = useState<AiPreviewItem[]>(() =>
    initialDraft?.previewItem ? [{ ...initialDraft.previewItem, id: Date.now() }] : []
  );
  const [driveBackupPreview, setDriveBackupPreview] = useState<{
    fileName: string;
    parsed: ParsedBackupPayload;
  } | null>(null);

  useEffect(() => {
    if (geminiKey.configured) {
      setAiMissingKey(false);
      setAiError('');
    }
  }, [geminiKey.configured]);

  const openFinanceAiSettings = () => {
    onClose();
    openAiSettings();
  };

  // Tab 2: File Import (Excel/XLSX, CSV, OFX, PDF Santander)
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [fileBusy, setFileBusy] = useState(false);
  const [fileStatus, setFileStatus] = useState('');
  const [fileRows, setFileRows] = useState<ParsedRow[]>([]);
  const [fileKind, setFileKind] = useState('');
  const [fileBank, setFileBank] = useState('');
  const [fileInvert, setFileInvert] = useState(false);
  const [fileAiOverrides, setFileAiOverrides] = useState<Record<number, string>>({});
  const [fileAiLoading, setFileAiLoading] = useState(false);
  const [fileTabularSource, setFileTabularSource] = useState<TabularSource | null>(null);
  const [batchImporting, setBatchImporting] = useState(false);
  const [simpleBatchProgress, setSimpleBatchProgress] = useState<BatchImportProgress | null>(null);

  // Tab 3: Paste Extract (Free Tabular Mapping OR Bank Format)
  const formats = configs.formatos.formats;
  const [pasteMode, setPasteMode] = useState<'tabular' | 'format'>('tabular');
  const [pasteFormatId, setPasteFormatId] = useState<number>(formats[0]?.id || 1);
  const [pasteText, setPasteText] = useState('');
  const [pasteTabularSource, setPasteTabularSource] = useState<TabularSource | null>(null);
  const [pasteTabularError, setPasteTabularError] = useState('');

  const allCats = useMemo(() => allCatsOf(configs.categorias), [configs.categorias]);
  const existingKeys = useMemo(() => new Set(allTransactions.map(dupId)), [allTransactions]);

  const manualCategoryOptions = useMemo(() => {
    const primary = manualType === 'despesa' ? configs.categorias.out : configs.categorias.inn;
    const neutral = configs.categorias.neu || [];
    const seen = new Set<string>();
    const combined: string[] = [];
    for (const c of [...primary, ...neutral, ...allCats]) {
      if (c && !seen.has(c)) {
        seen.add(c);
        combined.push(c);
      }
    }
    return combined;
  }, [manualType, configs.categorias, allCats]);

  const bankSuggestions = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const f of configs.formatos.formats) {
      if (f.name && !seen.has(f.name)) {
        seen.add(f.name);
        out.push(f.name);
      }
    }
    for (const tx of allTransactions) {
      if (tx.bank && !seen.has(tx.bank)) {
        seen.add(tx.bank);
        out.push(tx.bank);
      }
    }
    return out.sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [configs.formatos.formats, allTransactions]);

  const handleManualTypeChange = (nextType: 'despesa' | 'receita') => {
    setManualType(nextType);
    if (nextType === 'receita') {
      setManualAsBill(false);
    }
    const list = nextType === 'despesa' ? configs.categorias.out : configs.categorias.inn;
    if (list.length > 0 && !list.includes(manualCat) && !configs.categorias.neu.includes(manualCat)) {
      setManualCat(list[0]);
      setManualCatTouched(false);
      setManualCatSource('');
    }
  };

  const applyManualRulesPreview = (nextDesc: string, nextBank: string, nextType: 'despesa' | 'receita') => {
    const probe: Transaction = {
      id: 0,
      date: manualDate,
      bank: nextBank.trim(),
      desc: nextDesc.trim(),
      cat: '',
      val: nextType === 'despesa' ? -10 : 10,
      mod: '',
      kind: '',
      ign: false,
      orig: nextDesc.trim(),
    };
    if (!applyRule(probe, configs.regras.rules, defaultCoupleId)) return false;
    if (probe.mod && !manualMod) setManualMod(probe.mod);
    if (probe.kind && !manualKind) setManualKind(probe.kind);
    if (probe.coupleId && hasCoupleSpace) {
      setManualSharePartner(true);
      setManualSplitPct(typeof probe.splitPercentage === 'number' ? probe.splitPercentage : 50);
    }
    if (!manualCatTouched && probe.cat) {
      setManualCat(probe.cat);
      setManualCatSource('rule');
    }
    return Boolean(probe.cat);
  };

  useEffect(() => {
    if (manualBank) {
      applyManualRulesPreview(manualDesc, manualBank, manualType);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSuggestManualCategory = async (silent = false) => {
    const cleanDesc = manualDesc.trim();
    if (!cleanDesc) {
      if (!silent) setManualError('Informe a descrição antes de sugerir categoria com IA.');
      return;
    }

    const ruleMatchedCat = applyManualRulesPreview(cleanDesc, manualBank, manualType);
    if (ruleMatchedCat && silent) return;

    if (!geminiKey.configured) {
      if (!silent) {
        showToast('Cadastre sua chave da API Gemini nas Configurações para usar a IA.');
      }
      return;
    }

    setManualAiLoading(true);
    if (!silent) setManualError('');
    try {
      const signedVal = manualType === 'despesa' ? -10 : 10;
      const res = await requestFinanceCategorizeAi({
        items: [
          {
            id: 'manual_entry',
            desc: cleanDesc,
            bank: manualBank.trim(),
            val: signedVal,
            mod: manualMod,
          },
        ],
        catsOut: configs.categorias.out,
        catsIn: configs.categorias.inn,
        catsNeutral: configs.categorias.neu,
      });
      const hit = res.suggestions[0];
      if (hit?.cat) {
        setManualCat(hit.cat);
        setManualCatTouched(false);
        setManualCatSource('ai');
      } else if (!silent) {
        showToast('A IA não identificou uma categoria específica; selecione manualmente.');
      }
    } catch (err) {
      if (!silent) {
        setManualError(
          err instanceof Error ? err.message : 'Não foi possível sugerir categoria com IA.'
        );
      }
    } finally {
      setManualAiLoading(false);
    }
  };

  const parseManualNumericAmount = (raw: string): number => {
    const cleaned = String(raw || '')
      .trim()
      .replace(/[R$\s]/g, '');
    if (!cleaned) return NaN;
    let normalized = cleaned;
    if (cleaned.includes(',') && cleaned.includes('.')) {
      normalized =
        cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
          ? cleaned.replace(/\./g, '').replace(',', '.')
          : cleaned.replace(/,/g, '');
    } else if (cleaned.includes(',')) {
      normalized = cleaned.replace(',', '.');
    }
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : NaN;
  };

  const handleSubmitManual = async (e: React.FormEvent, keepOpen = false) => {
    e.preventDefault();
    setManualError('');
    const parsedAmount = parseManualNumericAmount(manualAmount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setManualError('Informe um valor maior que zero.');
      return;
    }
    const cleanDesc = manualDesc.trim();
    if (!cleanDesc) {
      setManualError('Informe uma descrição para o lançamento.');
      return;
    }
    const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(manualDate) ? manualDate : isoOffset(0);
    const signedVal =
      manualType === 'despesa'
        ? -Math.round(Math.abs(parsedAmount) * 100) / 100
        : Math.round(Math.abs(parsedAmount) * 100) / 100;
    const cleanBank = manualBank.trim() || 'Outro';
    const chosenCat = manualCat.trim()
      ? catMap(manualCat.trim(), configs.categorias.ren)
      : classify(cleanDesc, signedVal, cleanBank, configs.categorias);

    setManualSaving(true);
    try {
      if (manualType === 'despesa' && manualAsBill) {
        const shareCouple = Boolean(manualSharePartner && (coupleId || partnerLink));
        await addBill({
          description: cleanDesc.slice(0, 140),
          amount: Math.round(Math.abs(parsedAmount) * 100) / 100,
          dueDate: cleanDate,
          isShared: shareCouple,
          cat: chosenCat,
          bank: cleanBank === 'Outro' ? '' : cleanBank,
          mod: manualMod,
        });
        showToast('Conta a pagar adicionada ao radar.');
        if (keepOpen) {
          setManualAmount('');
          setManualDesc('');
          setManualSharePartner(false);
          setManualCatTouched(false);
          setManualCatSource('');
        } else {
          onClose();
        }
        return;
      }

      const row: Transaction = migrateRow(
        {
          id: 0,
          date: cleanDate,
          bank: cleanBank,
          desc: cleanDesc.slice(0, 300),
          cat: chosenCat,
          val: signedVal,
          mod: manualMod,
          kind: manualKind,
          ign: false,
          orig: cleanDesc.slice(0, 300),
        },
        configs.categorias.ren
      );

      // Aplica regras automáticas flexíveis (ex.: banco -> pagamento/casal) sem sobrescrever escolha explícita do usuário
      const ruleProbe: Transaction = { ...row, cat: '', mod: '', kind: '' };
      if (applyRule(ruleProbe, configs.regras.rules, defaultCoupleId)) {
        if (!manualCatTouched && ruleProbe.cat) row.cat = ruleProbe.cat;
        if (!row.mod && ruleProbe.mod) row.mod = ruleProbe.mod;
        if (!row.kind && ruleProbe.kind) row.kind = ruleProbe.kind;
        if (ruleProbe.ign) row.ign = true;
        if (ruleProbe.desc && ruleProbe.desc !== cleanDesc.slice(0, 300)) row.desc = ruleProbe.desc;
        if (ruleProbe.coupleId && !manualSharePartner) {
          row.coupleId = ruleProbe.coupleId;
          row.totalVal = ruleProbe.totalVal ?? row.val;
          row.splitPercentage = ruleProbe.splitPercentage ?? 50;
          row.val = ruleProbe.val;
        }
      }

      const { id: _id, ...rest } = row;
      const created = addTransactions([rest]);
      if (manualSharePartner && hasCoupleSpace && created[0]) {
        await shareTransactionsWithCouple([created[0].id], manualSplitPct);
      } else {
        showToast('Lançamento incluído no Painel Financeiro.');
      }
      if (keepOpen) {
        setManualAmount('');
        setManualDesc('');
        setManualSharePartner(false);
        setManualSplitPct(50);
        setManualCatTouched(false);
        setManualCatSource('');
      } else {
        onClose();
      }
    } catch (err) {
      setManualError(err instanceof Error ? err.message : 'Erro ao incluir lançamento.');
    } finally {
      setManualSaving(false);
    }
  };

  const bankRanges = useMemo(() => {
    const map: Record<string, { min: string; max: string; count: number }> = {};
    allTransactions.forEach((r) => {
      if (!r.bank) return;
      if (!map[r.bank]) map[r.bank] = { min: r.date, max: r.date, count: 0 };
      map[r.bank].count++;
      if (r.date < map[r.bank].min) map[r.bank].min = r.date;
      if (r.date > map[r.bank].max) map[r.bank].max = r.date;
    });
    return Object.entries(map).sort((a, b) => a[0].localeCompare(b[0], 'pt-BR'));
  }, [allTransactions]);

  // --- AI Quick Entry ---
  const handleAiParse = async () => {
    const text = aiPrompt.trim();
    if (!text) return;
    setAiError('');
    setAiMissingKey(false);
    if (!geminiKey.configured) {
      setAiMissingKey(true);
      setAiError(
        'Nenhuma chave da API Gemini está configurada neste dispositivo. Cadastre sua chave nas Configurações para usar o Lançamento Rápido com IA.'
      );
      return;
    }
    setAiLoading(true);
    try {
      const knownBanks = configs.formatos.formats.map((f) => f.name);
      const result = await requestFinanceQuickEntryAi({
        text,
        today: isoOffset(0),
        yesterday: isoOffset(-1),
        banks: knownBanks,
        catsOut: configs.categorias.out,
        catsIn: configs.categorias.inn,
        catsNeutral: configs.categorias.neu,
      });
      const items = Array.isArray(result.items) ? result.items : [];
      if (!items.length) {
        setAiError(
          'Nenhum lançamento identificado. Tente informar descrição e valor (ex: "Uber 32,50 no Nubank").'
        );
        return;
      }

      const mapped: AiPreviewItem[] = items.map((it, idx) => {
        const desc = String(it.desc || 'Lançamento').trim();
        const bank = String(it.bank || '').trim();
        const rawVal =
          typeof it.val === 'number'
            ? it.val
            : it.tipo === 'in'
              ? Math.abs(Number(it.amount || 0))
              : it.tipo === 'neutral'
                ? Math.abs(Number(it.amount || 0))
                : -Math.abs(Number(it.amount || 0));
        const val = Math.round(Number(rawVal || 0) * 100) / 100;
        const sugCat = it.cat ? catMap(it.cat, configs.categorias.ren) : '';
        const cat = allCats.includes(sugCat) ? sugCat : classify(desc, val, bank, configs.categorias);
        const mod = (MODS.includes(it.mod as Modality) ? it.mod : '') as Modality;
        return {
          id: Date.now() + idx,
          date: /^\d{4}-\d{2}-\d{2}$/.test(String(it.date || '')) ? String(it.date) : isoOffset(0),
          desc,
          cat,
          val,
          bank,
          mod,
          splitAmbos: Boolean(it.splitAmbos),
        };
      });
      if (hasCoupleSpace && mapped.some((m) => m.splitAmbos)) {
        setAiSharePartner(true);
        setAiSplitPct(50);
      }
      setAiPreview(mapped);
    } catch (err) {
      setAiMissingKey(isGeminiKeyConfigError(err));
      setAiError(
        err instanceof Error ? err.message : 'Falha na comunicação com a API do Gemini.'
      );
    } finally {
      setAiLoading(false);
    }
  };

  const handleConfirmAi = async () => {
    if (!aiPreview.length) return;
    const toAdd: Omit<Transaction, 'id'>[] = aiPreview.map((item) => {
      const row: Transaction = migrateRow(
        {
          id: 0,
          date: item.date,
          bank: item.bank,
          desc: item.desc,
          cat: item.cat,
          val: item.val,
          mod: item.mod,
          kind: '',
          ign: false,
          orig: item.desc,
        },
        configs.categorias.ren
      );
      if (!aiSharePartner) {
        applyRule(row, configs.regras.rules, defaultCoupleId);
      } else {
        applyRule(row, configs.regras.rules, undefined);
      }
      const { id: _id, ...rest } = row;
      return rest;
    });
    const created = addTransactions(toAdd);
    if (aiSharePartner && hasCoupleSpace && created.length > 0) {
      await shareTransactionsWithCouple(
        created.map((tx) => tx.id),
        aiSplitPct
      );
    } else {
      showToast(`${created.length} lançamento(s) adicionado(s) com IA.`);
    }
    onClose();
  };

  // --- File Import ---
  const resetFileState = () => {
    setFileRows([]);
    setFileAiOverrides({});
    setFileTabularSource(null);
    setFileStatus('');
    setSimpleBatchProgress(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const processFile = async (file: File) => {
    setFileBusy(true);
    setFileStatus(`Lendo ${file.name}...`);
    setFileRows([]);
    setFileAiOverrides({});
    setFileTabularSource(null);
    setSimpleBatchProgress(null);
    try {
      const buf = await file.arrayBuffer();
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.pdf')) {
        const lines = await extractPdfLines(buf);
        const res = parseSantanderPDF(lines, file.name);
        setFileRows(res.rows);
        setFileKind(res.kind);
        setFileBank(normalizeCanonicalBankHint(res.bank) || res.bank);
        setFileStatus(
          res.rows.length
            ? `${res.rows.length} lançamento(s) detectado(s) em ${res.kind}.`
            : 'Nenhum lançamento encontrado neste PDF.'
        );
      } else if (isSpreadsheetFilename(file.name, file.type)) {
        const tabular = await parseTabularFileBuffer(buf, file.name, file.type);
        setFileTabularSource(tabular);
        setFileStatus('');
      } else {
        const text = decodeBuf(buf);
        if (lower.endsWith('.ofx') || /<OFX>/i.test(text)) {
          const res = parseOFX(text);
          const inferred = bankFromOrg(res.org, file.name);
          setFileRows(res.rows);
          setFileKind('OFX');
          setFileBank(normalizeCanonicalBankHint(inferred) || inferred);
          setFileStatus(`${res.rows.length} lançamento(s) detectado(s) no OFX.`);
        } else {
          const tabular = await parseTabularFileBuffer(buf, file.name, file.type);
          setFileTabularSource(tabular);
          setFileStatus('');
        }
      }
    } catch (err) {
      setFileStatus(err instanceof Error ? err.message : 'Erro ao processar arquivo.');
    } finally {
      setFileBusy(false);
    }
  };

  const handleImportFromDrive = async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setFileStatus('Sem conexão com a internet para acessar o Google Drive.');
      return;
    }
    const token = getWorkspaceAccessToken();
    if (!token || !isGoogleConnected) {
      const ok = await connectGoogleWorkspace();
      if (!ok) return;
    }
    const activeToken = getWorkspaceAccessToken();
    if (!activeToken) return;

    setFileBusy(true);
    setFileStatus('Abrindo seletor do Google Drive...');
    setFileRows([]);
    setFileTabularSource(null);
    setSimpleBatchProgress(null);
    try {
      const picked = await openGoogleDrivePicker(activeToken, {
        multiselect: false,
        selectFolders: false,
        mimeTypes: [
          'text/csv',
          'application/vnd.google-apps.spreadsheet',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/vnd.ms-excel',
          'application/pdf',
          'application/json',
          'application/x-ofx',
          'text/plain',
          'application/octet-stream',
        ],
      });
      if (!picked.length) {
        setFileStatus('');
        return;
      }
      const chosen = picked[0];
      setFileStatus(`Baixando "${chosen.name}" do Google Drive...`);
      const downloaded = await downloadGoogleDriveFile(
        activeToken,
        chosen.id,
        chosen.mimeType,
        chosen.name
      );
      const parsed = await parseDriveFinanceBuffer(
        downloaded.buffer,
        downloaded.resolvedName,
        downloaded.resolvedMimeType
      );
      if (parsed.kind === 'backup') {
        setFileStatus(`Backup "${parsed.fileName}" pronto para confirmação.`);
        setDriveBackupPreview({ fileName: parsed.fileName, parsed: parsed.parsed });
        return;
      }
      if (parsed.kind === 'tabular') {
        setFileTabularSource({
          ...parsed.tabular,
          fileKind: `${parsed.tabular.fileKind} · Drive`,
        });
        setFileStatus('');
        return;
      }
      setFileRows(parsed.rows);
      setFileKind(`${parsed.fileKind} · Drive`);
      setFileBank(normalizeCanonicalBankHint(parsed.bank) || parsed.bank);
      setFileStatus(
        parsed.rows.length
          ? `${parsed.rows.length} lançamento(s) detectado(s) em ${parsed.fileName}.`
          : `Nenhum lançamento reconhecido em "${parsed.fileName}".`
      );
    } catch (err) {
      if (err instanceof GoogleWorkspaceAuthExpiredError) {
        handleGoogleAuthExpired();
        setFileStatus(err.message);
      } else {
        const msg =
          err instanceof GoogleWorkspaceApiError || err instanceof Error
            ? err.message
            : 'Falha ao importar arquivo do Google Drive.';
        setFileStatus(msg);
      }
    } finally {
      setFileBusy(false);
    }
  };

  const handleImportMonetaryCalendarEvents = async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setAiError('Sem conexão com a internet para consultar o Google Calendar.');
      return;
    }
    let token = getWorkspaceAccessToken();
    if (!token || !isGoogleConnected) {
      const ok = await connectGoogleWorkspace();
      if (!ok) return;
      token = getWorkspaceAccessToken();
    }
    if (!token) return;

    setCalendarFetching(true);
    setAiError('');
    try {
      const calendars = googleCalendarsLoaded ? googleCalendars : await loadGoogleCalendars();
      const effectiveIds = googleCalendarsLoaded
        ? selectedCalendarIds
        : resolveSelectedCalendarIds(
            calendars,
            selectedCalendarIds.length > 0 ? selectedCalendarIds : null
          );
      const selectedCals = calendars.filter((c) => effectiveIds.includes(c.id));

      if (calendars.length > 0 && selectedCals.length === 0) {
        setAiError('Selecione ao menos uma agenda do Google Calendar para buscar eventos.');
        return;
      }

      const { timeMin, timeMax } = buildCalendarDateRange(isoOffset(0), 30, 15);
      const { events, failedCalendars } = await listGoogleEventsAcrossCalendars(token, {
        calendars: selectedCals,
        timeMin,
        timeMax,
        maxResultsPerCalendar: 60,
      });
      const candidates = extractMonetaryEventsFromCalendar(events);
      if (!candidates.length) {
        if (failedCalendars.length > 0) {
          setAiError(
            `Não foi possível ler: ${failedCalendars.map((f) => f.summary).join(', ')}.`
          );
        } else {
          showToast(
            'Nenhum evento com valor em R$ encontrado nos últimos 30 dias nas agendas marcadas.'
          );
        }
        return;
      }
      const mapped: AiPreviewItem[] = candidates.map((c, idx) => ({
        id: Date.now() + idx,
        date: c.date,
        desc: c.desc,
        cat: classify(c.desc, c.amount, '', configs.categorias),
        val: c.amount,
        bank: '',
        mod: '',
      }));
      setAiPreview((prev) => [...prev, ...mapped]);
      showToast(
        `${mapped.length} evento(s) com valor carregado(s) de ${selectedCals.length || 1} agenda(s).`
      );
    } catch (err) {
      if (err instanceof GoogleWorkspaceAuthExpiredError) {
        handleGoogleAuthExpired();
        setAiError(err.message);
      } else {
        setAiError(
          err instanceof GoogleWorkspaceApiError || err instanceof Error
            ? err.message
            : 'Não foi possível consultar eventos do Google Calendar.'
        );
      }
    } finally {
      setCalendarFetching(false);
    }
  };

  const filePreviewMeta = useMemo(() => {
    let dupCount = 0;
    let pendingAiCount = 0;
    const mapped = fileRows.map((r, idx) => {
      const tx = buildTxFromParsed(r, {
        overrideBank: fileBank.trim() || 'Importado',
        invertSign: fileInvert,
        catCfg: configs.categorias,
        rules: configs.regras.rules,
        defaultCoupleId,
      });
      if (fileAiOverrides[idx]) {
        tx.cat = fileAiOverrides[idx];
      }
      const isDup = existingKeys.has(dupId(tx));
      if (isDup) dupCount++;
      else if (!tx.cat || norm(tx.cat) === 'outros') pendingAiCount++;
      return { tx, isDup, idx };
    });
    return { mapped, dupCount, newCount: mapped.length - dupCount, pendingAiCount };
  }, [fileRows, fileBank, fileInvert, fileAiOverrides, configs, existingKeys, defaultCoupleId]);

  const handleCategorizeFileWithAi = async () => {
    if (fileAiLoading) return;
    if (!geminiKey.configured) {
      showToast('Cadastre sua chave da API Gemini nas Configurações para usar a IA.');
      return;
    }
    const pending = filePreviewMeta.mapped.filter(
      (m) => !m.isDup && (!m.tx.cat || norm(m.tx.cat) === 'outros')
    );
    if (!pending.length) {
      showToast('Todos os novos lançamentos já estão categorizados.');
      return;
    }
    setFileAiLoading(true);
    try {
      const sigMap = new Map<string, { item: (typeof pending)[number]; indices: number[] }>();
      for (const m of pending) {
        const sig = `${norm(m.tx.desc)}|${norm(m.tx.bank)}|${m.tx.val < 0 ? 'out' : 'in'}`;
        const existing = sigMap.get(sig);
        if (existing) existing.indices.push(m.idx);
        else sigMap.set(sig, { item: m, indices: [m.idx] });
      }
      const sigEntries = Array.from(sigMap.entries());
      const res = await requestFinanceCategorizeAi({
        items: sigEntries.map(([sig, entry]) => ({
          id: sig,
          desc: entry.item.tx.desc,
          bank: entry.item.tx.bank,
          val: entry.item.tx.val,
          mod: entry.item.tx.mod,
        })),
        catsOut: configs.categorias.out,
        catsIn: configs.categorias.inn,
        catsNeutral: configs.categorias.neu,
      });

      const nextOverrides: Record<number, string> = { ...fileAiOverrides };
      let updatedCount = 0;
      for (const s of res.suggestions) {
        const match = sigMap.get(s.id);
        if (!match || !s.cat) continue;
        for (const rowIdx of match.indices) {
          nextOverrides[rowIdx] = s.cat;
          updatedCount++;
        }
      }
      setFileAiOverrides(nextOverrides);
      showToast(
        updatedCount > 0
          ? `${updatedCount} lançamento(s) categorizado(s) com IA.`
          : 'A IA não encontrou sugestões adicionais.'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao categorizar com IA.');
    } finally {
      setFileAiLoading(false);
    }
  };

  const handleConfirmFile = async () => {
    const newOnes = filePreviewMeta.mapped.filter((x) => !x.isDup).map((x) => x.tx);
    if (!newOnes.length) {
      showToast('Todos os lançamentos deste arquivo já existem no painel.');
      return;
    }
    setBatchImporting(true);
    try {
      const res = await addTransactionsBatch(newOnes, setSimpleBatchProgress);
      showToast(
        res.syncedToCloud
          ? `${res.created.length} lançamento(s) importado(s) de ${fileKind}.`
          : `${res.created.length} lançamento(s) salvos localmente (IndexedDB).`
      );
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao importar lançamentos.');
    } finally {
      setBatchImporting(false);
    }
  };

  // --- Paste Import ---
  const selectedFormat = formats.find((f) => f.id === pasteFormatId) || formats[0];

  const handleLoadPastedTabular = () => {
    setPasteTabularError('');
    if (!pasteText.trim()) {
      setPasteTabularError('Cole os dados da planilha ou CSV antes de carregar as colunas.');
      return;
    }
    try {
      const parsed = parseTabularPastedText(pasteText);
      setPasteTabularSource(parsed);
    } catch (err) {
      setPasteTabularError(err instanceof Error ? err.message : 'Erro ao ler texto colado.');
    }
  };

  const handleConfirmPaste = async () => {
    if (!selectedFormat || !pasteText.trim()) {
      showToast('Cole os dados do extrato antes de importar.');
      return;
    }
    try {
      const { rows, skipped } = parseFormat(selectedFormat, pasteText, configs.categorias);
      if (!rows.length) {
        showToast('Nenhum lançamento válido encontrado no texto colado.');
        return;
      }
      const built = rows.map((r) =>
        buildTxFromParsed(r, {
          format: selectedFormat,
          catCfg: configs.categorias,
          rules: configs.regras.rules,
          defaultCoupleId,
        })
      );
      const unique = built.filter((tx) => !existingKeys.has(dupId(tx)));
      if (!unique.length) {
        showToast('Todos os lançamentos colados já constam no extrato.');
        return;
      }
      setBatchImporting(true);
      const res = await addTransactionsBatch(unique, setSimpleBatchProgress);
      showToast(
        `${res.created.length} lançamento(s) importado(s) (${selectedFormat.name})${skipped ? ` · ${skipped} linha(s) ignorada(s)` : ''}.`
      );
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erro ao interpretar extrato.');
    } finally {
      setBatchImporting(false);
    }
  };

  const isTabularWide =
    (tab === 'file' && Boolean(fileTabularSource)) ||
    (tab === 'paste' && pasteMode === 'tabular' && Boolean(pasteTabularSource));

  const simpleProgressPct =
    simpleBatchProgress && simpleBatchProgress.total > 0
      ? Math.min(
          100,
          Math.round((simpleBatchProgress.processed / simpleBatchProgress.total) * 100)
        )
      : 15;

  const swipe = useSwipeToDismiss({
    enabled: !batchImporting && !manualSaving,
    onClose,
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      style={swipe.backdropStyle}
      onClick={() => {
        if (!batchImporting) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Novo lançamento"
    >
      <div
        style={swipe.sheetStyle}
        {...swipe.containerDragHandlers}
        className={`flex max-h-[92vh] w-full flex-col rounded-t-[var(--radius-sheet)] border border-[var(--border)] bg-[var(--surface)] p-5 pb-safe shadow-[var(--shadow-popover)] sm:rounded-[var(--radius-lg)] ${
          isTabularWide ? 'max-w-4xl' : 'max-w-2xl'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <SheetDragHandle dragHandlers={swipe.handleDragHandlers} hideClassName="sm:hidden" />
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="!m-0 !bg-none !p-0 text-lg font-semibold">Novo lançamento</h3>
          <button
            type="button"
            disabled={batchImporting}
            onClick={onClose}
            className="icon-square-btn"
            aria-label="Fechar"
          >
            <X size={18} />
          </button>
        </div>

        <div className="mb-4 flex min-w-0 items-center justify-between gap-2">
          <div className="seg w-full sm:w-auto">
            <button
              type="button"
              disabled={batchImporting || manualSaving}
              aria-pressed={tab === 'manual'}
              onClick={() => setTab('manual')}
            >
              <PenLine size={13} />
              <span>Manual</span>
            </button>
            <button
              type="button"
              disabled={batchImporting || manualSaving}
              aria-pressed={tab === 'ai'}
              onClick={() => setTab('ai')}
            >
              <Sparkles size={13} />
              <span>Rápido (IA)</span>
            </button>
            <button
              type="button"
              disabled={batchImporting || manualSaving}
              aria-pressed={tab === 'file'}
              onClick={() => setTab('file')}
            >
              <FileUp size={13} />
              <span>Arquivo</span>
            </button>
            <button
              type="button"
              disabled={batchImporting || manualSaving}
              aria-pressed={tab === 'paste'}
              onClick={() => setTab('paste')}
            >
              <ClipboardPaste size={13} />
              <span>Colar</span>
            </button>
          </div>
        </div>

        <div className="min-w-0 flex-1 overflow-y-auto pr-1">
          {tab === 'manual' && (
            <form onSubmit={(e) => void handleSubmitManual(e, false)} className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="seg">
                  <button
                    type="button"
                    aria-pressed={manualType === 'despesa'}
                    onClick={() => handleManualTypeChange('despesa')}
                  >
                    <span>Despesa (-)</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={manualType === 'receita'}
                    onClick={() => handleManualTypeChange('receita')}
                  >
                    <span>Receita (+)</span>
                  </button>
                </div>
                <span className="text-xs text-[var(--muted)]">
                  Preenchimento direto no extrato
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="text-xs font-medium text-[var(--muted)]">
                  Valor (R$)
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    disabled={manualSaving}
                    value={manualAmount}
                    onChange={(e) => {
                      setManualAmount(e.target.value);
                      if (manualError) setManualError('');
                    }}
                    placeholder="Ex: 48,90"
                    className="pf-input mt-1 min-h-[44px] w-full font-mono-tabular tabular-nums"
                  />
                </label>

                <label className="text-xs font-medium text-[var(--muted)]">
                  {manualAsBill ? 'Vencimento' : 'Data'}
                  <input
                    type="date"
                    required
                    disabled={manualSaving}
                    value={manualDate}
                    onChange={(e) => setManualDate(e.target.value)}
                    className="pf-input mt-1 min-h-[44px] w-full tabular-nums"
                  />
                </label>
              </div>

              <label className="block text-xs font-medium text-[var(--muted)]">
                Descrição
                <input
                  type="text"
                  required
                  maxLength={300}
                  disabled={manualSaving}
                  value={manualDesc}
                  onChange={(e) => {
                    setManualDesc(e.target.value);
                    if (manualError) setManualError('');
                  }}
                  onBlur={() => {
                    if (manualDesc.trim().length >= 3 && !manualCatTouched) {
                      void handleSuggestManualCategory(true);
                    }
                  }}
                  placeholder="Ex: Supermercado, Farmácia, Combustível..."
                  className="pf-input mt-1 min-h-[44px] w-full"
                />
              </label>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="text-xs font-medium text-[var(--muted)]">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="manual-cat-select">
                      Categoria
                      {manualCatSource === 'ai' && (
                        <span className="ml-1.5 text-[10px] font-semibold text-[var(--accent)]">
                          (IA)
                        </span>
                      )}
                      {manualCatSource === 'rule' && (
                        <span className="ml-1.5 text-[10px] font-semibold text-[var(--status-ok)]">
                          (Regra)
                        </span>
                      )}
                    </label>
                    <button
                      type="button"
                      disabled={manualSaving || manualAiLoading || !manualDesc.trim()}
                      onClick={() => void handleSuggestManualCategory(false)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent)] hover:underline disabled:opacity-45"
                    >
                      {manualAiLoading ? (
                        <Loader2 size={11} className="animate-spin" />
                      ) : (
                        <Sparkles size={11} />
                      )}
                      <span>{manualAiLoading ? 'Analisando...' : 'Sugerir com IA'}</span>
                    </button>
                  </div>
                  <select
                    id="manual-cat-select"
                    value={manualCat}
                    disabled={manualSaving}
                    onChange={(e) => {
                      setManualCat(e.target.value);
                      setManualCatTouched(true);
                      setManualCatSource('');
                    }}
                    className="pf-select mt-1 min-h-[44px] w-full"
                  >
                    {manualCategoryOptions.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <label className="text-xs font-medium text-[var(--muted)]">
                  Banco / Cartão
                  <input
                    type="text"
                    list="manual-bank-options"
                    disabled={manualSaving}
                    value={manualBank}
                    onChange={(e) => {
                      const nextBank = e.target.value;
                      setManualBank(nextBank);
                      applyManualRulesPreview(manualDesc, nextBank, manualType);
                    }}
                    placeholder="Ex: Nubank, Santander, Pluxee..."
                    className="pf-input mt-1 min-h-[44px] w-full"
                  />
                  <datalist id="manual-bank-options">
                    {bankSuggestions.map((b) => (
                      <option key={b} value={b} />
                    ))}
                  </datalist>
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="text-xs font-medium text-[var(--muted)]">
                  Forma de pagamento
                  <select
                    value={manualMod}
                    disabled={manualSaving}
                    onChange={(e) => setManualMod(e.target.value as Modality)}
                    className="pf-select mt-1 min-h-[44px] w-full"
                  >
                    <option value="">Não informar</option>
                    {MODS.filter((m) => m !== '').map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="text-xs font-medium text-[var(--muted)]">
                  Tipo de gasto
                  <select
                    value={manualKind}
                    disabled={manualSaving}
                    onChange={(e) => setManualKind(e.target.value as '' | 'fixa' | 'variavel')}
                    className="pf-select mt-1 min-h-[44px] w-full"
                  >
                    <option value="">Padrão</option>
                    <option value="variavel">Variável</option>
                    <option value="fixa">Fixa</option>
                  </select>
                </label>
              </div>

              {manualType === 'despesa' && (
                <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-xs font-medium text-[var(--foreground)]">
                  <input
                    type="checkbox"
                    checked={manualAsBill}
                    disabled={manualSaving}
                    onChange={(e) => setManualAsBill(e.target.checked)}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                  <Calendar size={14} className="shrink-0 text-[var(--accent)]" />
                  <span>Salvar como Conta a Pagar (pendente — aparece no radar até ser paga)</span>
                </label>
              )}

              {hasCoupleSpace && (
                <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-xs font-medium text-[var(--foreground)]">
                  <label className="flex min-h-[36px] flex-1 cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={manualSharePartner}
                      disabled={manualSaving}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        if (manualAsBill) {
                          setManualSharePartner(checked);
                        } else if (checked) {
                          setManualSplitPct(50);
                          setSplitModalContext('manual');
                        } else {
                          setManualSharePartner(false);
                          setManualSplitPct(50);
                        }
                      }}
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                    <Users size={14} className="shrink-0 text-[var(--accent)]" />
                    <span className="tabular-nums">
                      {manualAsBill
                        ? `Conta compartilhada com o casal (${partnerLabel})`
                        : manualSharePartner
                          ? `Compartilhar com casal (${Math.round(manualSplitPct)}/${Math.round(100 - manualSplitPct)} · ${partnerLabel})`
                          : `Compartilhar com o casal (${partnerLabel})`}
                    </span>
                  </label>
                  {!manualAsBill && manualSharePartner && (
                    <button
                      type="button"
                      disabled={manualSaving}
                      onClick={() => setSplitModalContext('manual')}
                      className="btn btn-secondary btn--xs min-h-[36px] shrink-0"
                    >
                      Ajustar divisão
                    </button>
                  )}
                </div>
              )}

              {!manualAsBill && manualType === 'despesa' && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    navigate('/financeiro/divisoes');
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-medium text-[var(--accent)] hover:underline"
                >
                  <Users size={13} aria-hidden="true" />
                  <span>Dividir esta despesa com amigo ou grupo (Modo Splitwise)</span>
                </button>
              )}

              {manualError && (
                <div className="rounded-[var(--radius-md)] border border-[var(--status-alert)] bg-[var(--status-alert-soft)] px-3 py-2 text-xs text-[var(--status-alert)]">
                  {manualError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] pt-3">
                <button
                  type="button"
                  disabled={manualSaving}
                  onClick={(e) => void handleSubmitManual(e, true)}
                  className="btn btn-secondary min-h-[44px]"
                >
                  Salvar e incluir outro
                </button>
                <button
                  type="submit"
                  disabled={manualSaving}
                  className="btn btn-primary min-h-[44px]"
                >
                  {manualSaving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                  <span>{manualAsBill ? 'Adicionar conta a pagar' : 'Incluir lançamento'}</span>
                </button>
              </div>
            </form>
          )}

          {tab === 'ai' && (
            <div className="space-y-3">
              <p className="text-xs text-[var(--muted)]">
                Descreva um ou mais gastos/receitas em texto livre. O assistente extrai valores,
                datas, categorias e bancos automaticamente.
              </p>
              <textarea
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder='Ex: "Gastei 48,90 no mercado ontem no Pluxee e paguei 32 de Uber hoje no Nubank"'
                className="pf-textarea min-h-[88px] font-sans"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
                  {hasCoupleSpace ? (
                    <>
                      <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 font-medium text-[var(--foreground)]">
                        <input
                          type="checkbox"
                          checked={aiSharePartner}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setAiSplitPct(50);
                              setSplitModalContext('ai');
                            } else {
                              setAiSharePartner(false);
                              setAiSplitPct(50);
                            }
                          }}
                          className="h-4 w-4 accent-[var(--accent)]"
                        />
                        <Users size={13} className="text-[var(--accent)]" />
                        <span className="tabular-nums">
                          {aiSharePartner
                            ? `Compartilhar (${Math.round(aiSplitPct)}/${Math.round(100 - aiSplitPct)} · ${partnerLabel})`
                            : `Compartilhar com o casal (${partnerLabel})`}
                        </span>
                      </label>
                      {aiSharePartner && (
                        <button
                          type="button"
                          onClick={() => setSplitModalContext('ai')}
                          className="btn btn-secondary btn--xs min-h-[36px]"
                        >
                          Ajustar
                        </button>
                      )}
                    </>
                  ) : (
                    <span>Importação direta na sua base pessoal</span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={calendarFetching || googleAuthLoading}
                    onClick={() => void handleImportMonetaryCalendarEvents()}
                    className="btn btn-secondary btn--sm"
                    title="Buscar eventos da sua agenda com valores em R$ para revisão"
                  >
                    {calendarFetching ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <Calendar size={13} />
                    )}
                    <span>{calendarFetching ? 'Buscando...' : 'Do Calendar (R$)'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={aiLoading || !aiPrompt.trim()}
                    onClick={() => void handleAiParse()}
                    className="btn btn-primary"
                  >
                    {aiLoading ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                    <span>{aiLoading ? 'Interpretando...' : 'Interpretar com IA'}</span>
                  </button>
                </div>
              </div>

              {isGoogleConnected && (
                <GoogleCalendarSelector
                  compact
                  title="Agendas consultadas ao buscar eventos (R$)"
                />
              )}

              {!geminiKey.configured && !aiError && (
                <MissingGeminiKeyNotice
                  message="Para interpretar lançamentos em texto livre diretamente no navegador, cadastre sua chave da API Gemini nas Configurações."
                  onConfigure={openFinanceAiSettings}
                  compact
                />
              )}

              {aiError &&
                (aiMissingKey ? (
                  <MissingGeminiKeyNotice
                    message={aiError}
                    onConfigure={openFinanceAiSettings}
                    compact
                  />
                ) : (
                  <div className="rounded-[var(--radius-md)] border border-[var(--status-alert)] bg-[var(--status-alert-soft)] px-3 py-2 text-xs text-[var(--status-alert)]">
                    {aiError}
                  </div>
                ))}

              {aiPreview.length > 0 && (
                <div className="space-y-2 border-t border-[var(--border)] pt-3">
                  <div className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                    Pré-visualização ({aiPreview.length})
                  </div>
                  <div className="space-y-2">
                    {aiPreview.map((item) => (
                      <div
                        key={item.id}
                        className="grid grid-cols-1 gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 sm:grid-cols-12 sm:items-center"
                      >
                        <input
                          type="date"
                          value={item.date}
                          onChange={(e) =>
                            setAiPreview((prev) =>
                              prev.map((x) => (x.id === item.id ? { ...x, date: e.target.value } : x))
                            )
                          }
                          className="pf-input sm:col-span-3 tabular-nums"
                        />
                        <input
                          type="text"
                          value={item.desc}
                          onChange={(e) =>
                            setAiPreview((prev) =>
                              prev.map((x) => (x.id === item.id ? { ...x, desc: e.target.value } : x))
                            )
                          }
                          className="pf-input sm:col-span-4"
                        />
                        <select
                          value={item.cat}
                          onChange={(e) =>
                            setAiPreview((prev) =>
                              prev.map((x) => (x.id === item.id ? { ...x, cat: e.target.value } : x))
                            )
                          }
                          className="pf-select sm:col-span-3"
                        >
                          <option value="">Sem categoria</option>
                          {allCats.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                        <div className="flex items-center gap-1.5 sm:col-span-2">
                          <input
                            type="number"
                            step="0.01"
                            value={item.val}
                            onChange={(e) =>
                              setAiPreview((prev) =>
                                prev.map((x) =>
                                  x.id === item.id ? { ...x, val: Number(e.target.value) } : x
                                )
                              )
                            }
                            className="pf-input w-full font-mono-tabular tabular-nums"
                          />
                          <button
                            type="button"
                            onClick={() => setAiPreview((prev) => prev.filter((x) => x.id !== item.id))}
                            className="icon-square-btn icon-square-btn--sm text-[var(--status-alert)]"
                            aria-label="Remover item"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="flex justify-end pt-2">
                    <button
                      type="button"
                      onClick={() => void handleConfirmAi()}
                      className="btn btn-primary"
                    >
                      <Check size={14} />
                      <span>Confirmar e adicionar ({aiPreview.length})</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'file' && (
            <div className="space-y-3">
              {!fileTabularSource && (
                <>
                  <div
                    onClick={() => fileInputRef.current?.click()}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const f = e.dataTransfer.files[0];
                      if (f) void processFile(f);
                    }}
                    className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-[var(--radius-lg)] border-2 border-dashed border-[var(--border-strong)] bg-[var(--surface-subtle)] p-6 text-center hover:border-[var(--accent)]"
                  >
                    <Upload size={22} className="text-[var(--accent)]" />
                    <div className="text-sm font-semibold">
                      Selecione ou solte Excel (.xlsx / .xls), CSV, OFX ou PDF
                    </div>
                    <div className="text-xs text-[var(--muted)]">
                      Mapeamento livre de colunas, normalização de bancos, regras automáticas e lote
                      otimizado para +1.400 lançamentos
                    </div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".xlsx,.xls,.ods,.csv,.ofx,.pdf,.txt"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void processFile(f);
                      }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2.5">
                    <div className="text-xs text-[var(--muted)]">
                      Importe Excel, CSV, OFX, PDF, Planilhas Google ou Backup JSON direto do seu
                      Google Drive.
                    </div>
                    <button
                      type="button"
                      disabled={fileBusy || googleAuthLoading || batchImporting}
                      onClick={() => void handleImportFromDrive()}
                      className="btn btn-secondary btn--sm shrink-0"
                    >
                      <HardDrive size={14} className="text-[var(--accent)]" />
                      <span>
                        {isGoogleConnected
                          ? 'Importar do Google Drive'
                          : 'Conectar e escolher do Drive'}
                      </span>
                    </button>
                  </div>
                </>
              )}

              {fileBusy && (
                <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
                  <Loader2 size={14} className="animate-spin text-[var(--accent)]" />
                  <span>{fileStatus}</span>
                </div>
              )}

              {!fileBusy && fileStatus && (
                <div className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-xs">
                  {fileStatus}
                </div>
              )}

              {fileTabularSource && (
                <TabularImportPanel
                  source={fileTabularSource}
                  existingKeys={existingKeys}
                  onReset={resetFileState}
                  onImportingChange={setBatchImporting}
                  onCompleted={({ importedCount, syncedToCloud }) => {
                    showToast(
                      syncedToCloud
                        ? `${importedCount.toLocaleString('pt-BR')} lançamento(s) importado(s) e sincronizados.`
                        : `${importedCount.toLocaleString('pt-BR')} lançamento(s) salvos no dispositivo (IndexedDB).`
                    );
                    onClose();
                  }}
                />
              )}

              {!fileTabularSource && fileRows.length > 0 && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="text-xs font-medium text-[var(--muted)]">
                      Banco
                      <input
                        type="text"
                        value={fileBank}
                        disabled={batchImporting}
                        onChange={(e) => setFileBank(e.target.value)}
                        className="pf-input mt-1 w-full"
                      />
                    </label>
                    <label className="flex items-center gap-2 pt-4 text-xs font-medium sm:pt-5">
                      <input
                        type="checkbox"
                        checked={fileInvert}
                        disabled={batchImporting}
                        onChange={(e) => setFileInvert(e.target.checked)}
                        className="h-4 w-4 accent-[var(--accent)]"
                      />
                      <span>Inverter sinais (+/-)</span>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span>
                      Novos:{' '}
                      <strong className="text-[var(--status-ok)] tabular-nums">
                        {filePreviewMeta.newCount}
                      </strong>{' '}
                      · Já existentes:{' '}
                      <strong className="tabular-nums">{filePreviewMeta.dupCount}</strong>
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {filePreviewMeta.pendingAiCount > 0 && (
                        <button
                          type="button"
                          disabled={fileAiLoading || batchImporting}
                          onClick={() => void handleCategorizeFileWithAi()}
                          className="btn btn-secondary btn--sm"
                        >
                          {fileAiLoading ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : (
                            <Sparkles size={13} className="text-[var(--accent)]" />
                          )}
                          <span>
                            {fileAiLoading
                              ? 'Categorizando...'
                              : `Categorizar pendentes com IA (${filePreviewMeta.pendingAiCount})`}
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={filePreviewMeta.newCount === 0 || batchImporting}
                        onClick={() => void handleConfirmFile()}
                        className="btn btn-primary"
                      >
                        {batchImporting ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <Check size={14} />
                        )}
                        <span>
                          {batchImporting
                            ? 'Importando...'
                            : `Importar ${filePreviewMeta.newCount} novo(s)`}
                        </span>
                      </button>
                    </div>
                  </div>

                  {batchImporting && simpleBatchProgress && (
                    <div className="space-y-1.5 rounded-[var(--radius-md)] border border-[var(--accent)]/30 bg-[var(--surface-subtle)] p-3">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          <Database size={13} className="text-[var(--accent)]" />
                          <span>{simpleBatchProgress.label}</span>
                        </span>
                        <span className="font-mono-tabular text-[11px] font-semibold text-[var(--accent)] tabular-nums">
                          {simpleProgressPct}%
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--border)]">
                        <div
                          className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-200 ease-out"
                          style={{ width: `${simpleProgressPct}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="max-h-52 overflow-y-auto rounded-[var(--radius-md)] border border-[var(--border)]">
                    <table className="pf-table w-full">
                      <thead>
                        <tr>
                          <th style={{ width: 92 }}>Data</th>
                          <th>Descrição</th>
                          <th style={{ width: 140 }}>Categoria</th>
                          <th style={{ width: 110 }}>Status</th>
                          <th className="r" style={{ width: 100 }}>
                            Valor
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {filePreviewMeta.mapped.slice(0, 60).map((m, idx) => (
                          <tr key={idx} className={m.isDup ? 'opacity-50' : ''}>
                            <td className="tabular-nums">{dmy(m.tx.date)}</td>
                            <td title={m.tx.desc}>{m.tx.desc}</td>
                            <td className="max-w-[140px] truncate text-xs text-[var(--muted)]">
                              {m.tx.cat || 'Outros'}
                              {fileAiOverrides[m.idx] && (
                                <span className="ml-1 text-[10px] font-semibold text-[var(--accent)]">
                                  (IA)
                                </span>
                              )}
                            </td>
                            <td>
                              <span className={`bdg ${m.isDup ? '' : 'on'}`}>
                                {m.isDup ? 'Já existe' : 'Novo'}
                              </span>
                            </td>
                            <td className={`r ${m.tx.val < 0 ? 'neg' : 'pos'}`}>
                              {brl(m.tx.val)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'paste' && (
            <div className="space-y-3">
              {bankRanges.length > 0 && (
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  {bankRanges.map(([b, info]) => (
                    <span key={b} className="tag tabular-nums">
                      <strong>{b}:</strong> {dmy(info.min)} – {dmy(info.max)} ({info.count})
                    </span>
                  ))}
                </div>
              )}

              <div className="seg">
                <button
                  type="button"
                  disabled={batchImporting}
                  aria-pressed={pasteMode === 'tabular'}
                  onClick={() => setPasteMode('tabular')}
                >
                  <Table2 size={13} />
                  <span>Planilha / CSV (Mapear colunas)</span>
                </button>
                <button
                  type="button"
                  disabled={batchImporting}
                  aria-pressed={pasteMode === 'format'}
                  onClick={() => {
                    setPasteMode('format');
                    setPasteTabularSource(null);
                  }}
                >
                  <ClipboardPaste size={13} />
                  <span>Extrato de banco (BB / Amazon / Regras)</span>
                </button>
              </div>

              {pasteMode === 'tabular' ? (
                pasteTabularSource ? (
                  <TabularImportPanel
                    source={pasteTabularSource}
                    existingKeys={existingKeys}
                    onReset={() => setPasteTabularSource(null)}
                    onImportingChange={setBatchImporting}
                    onCompleted={({ importedCount, syncedToCloud }) => {
                      showToast(
                        syncedToCloud
                          ? `${importedCount.toLocaleString('pt-BR')} lançamento(s) importado(s) e sincronizados.`
                          : `${importedCount.toLocaleString('pt-BR')} lançamento(s) salvos no dispositivo (IndexedDB).`
                      );
                      onClose();
                    }}
                  />
                ) : (
                  <div className="space-y-3">
                    <p className="text-xs text-[var(--muted)]">
                      Copie linhas diretamente do Excel, Google Planilhas ou CSV (separadas por
                      tabulação, ponto e vírgula ou vírgula) para mapear colunas livremente.
                    </p>
                    <textarea
                      value={pasteText}
                      onChange={(e) => {
                        setPasteText(e.target.value);
                        if (pasteTabularError) setPasteTabularError('');
                      }}
                      placeholder="Cole aqui a tabela copiada do Excel/Planilhas ou CSV..."
                      className="pf-textarea min-h-[160px]"
                    />
                    {pasteTabularError && (
                      <div className="rounded-[var(--radius-md)] border border-[var(--status-alert)] bg-[var(--status-alert-soft)] px-3 py-2 text-xs text-[var(--status-alert)]">
                        {pasteTabularError}
                      </div>
                    )}
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={handleLoadPastedTabular}
                        disabled={!pasteText.trim()}
                        className="btn btn-primary"
                      >
                        <Table2 size={14} />
                        <span>Carregar na grade de colunas</span>
                      </button>
                    </div>
                  </div>
                )
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="text-xs font-medium text-[var(--muted)]">
                      Formato do Banco
                      <select
                        value={pasteFormatId}
                        disabled={batchImporting}
                        onChange={(e) => setPasteFormatId(Number(e.target.value))}
                        className="pf-select mt-1 w-full"
                      >
                        {formats.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name} ({f.mode})
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="flex items-end pb-2 text-xs text-[var(--muted)]">
                      Configurável em Ajustes do Financeiro → Bancos / Contas
                    </div>
                  </div>

                  <textarea
                    value={pasteText}
                    disabled={batchImporting}
                    onChange={(e) => setPasteText(e.target.value)}
                    placeholder="Cole aqui as linhas do extrato ou CSV..."
                    className="pf-textarea min-h-[150px]"
                  />

                  {batchImporting && simpleBatchProgress && (
                    <div className="space-y-1.5 rounded-[var(--radius-md)] border border-[var(--accent)]/30 bg-[var(--surface-subtle)] p-3">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          <Database size={13} className="text-[var(--accent)]" />
                          <span>{simpleBatchProgress.label}</span>
                        </span>
                        <span className="font-mono-tabular text-[11px] font-semibold text-[var(--accent)] tabular-nums">
                          {simpleProgressPct}%
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--border)]">
                        <div
                          className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-200 ease-out"
                          style={{ width: `${simpleProgressPct}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => void handleConfirmPaste()}
                      disabled={!pasteText.trim() || batchImporting}
                      className="btn btn-primary"
                    >
                      {batchImporting ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : (
                        <Check size={14} />
                      )}
                      <span>
                        {batchImporting ? 'Importando...' : 'Processar e adicionar'}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {driveBackupPreview && (
        <DriveBackupPreviewModal
          fileName={driveBackupPreview.fileName}
          parsed={driveBackupPreview.parsed}
          existingTransactions={allTransactions}
          onApply={(mode) => {
            const res = applyBackupPayload(driveBackupPreview.parsed, mode);
            setDriveBackupPreview(null);
            showToast(
              mode === 'merge'
                ? `${res.addedCount} lançamento(s) novo(s) mesclado(s) do Drive.`
                : `Base restaurada do Drive com ${res.totalCount} lançamento(s).`
            );
            onClose();
          }}
          onClose={() => setDriveBackupPreview(null)}
        />
      )}

      {splitModalContext !== null && (
        <CoupleSplitModal
          partnerName={partnerLabel}
          initialPercentage={splitModalContext === 'manual' ? manualSplitPct : aiSplitPct}
          itemCount={splitModalContext === 'ai' ? Math.max(1, aiPreview.length) : 1}
          totalSignedAmount={(() => {
            if (splitModalContext === 'manual') {
              const num = parseManualNumericAmount(manualAmount);
              if (!Number.isFinite(num) || num <= 0) return 0;
              return manualType === 'despesa' ? -Math.abs(num) : Math.abs(num);
            }
            return aiPreview.reduce((acc, item) => acc + Number(item.val || 0), 0);
          })()}
          onConfirm={(pct) => {
            if (splitModalContext === 'manual') {
              setManualSplitPct(pct);
              setManualSharePartner(true);
            } else {
              setAiSplitPct(pct);
              setAiSharePartner(true);
            }
            setSplitModalContext(null);
          }}
          onCancel={() => setSplitModalContext(null)}
        />
      )}
    </div>
  );
};

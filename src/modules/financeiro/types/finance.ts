export type UserRole = 'admin' | 'finance_only';
export type ThemePreference = 'light' | 'dark' | 'auto';
export type Modality = '' | 'Crédito' | 'Débito' | 'Dinheiro' | 'Pix' | 'Benefício';
export type TxKind = '' | 'fixa' | 'variavel';
export type EconomyProfileId = 'equilibrado' | 'economico' | 'foco';

export interface FinanceUser {
  uid: string;
  email: string;
  displayName: string;
}

export interface PartnerLink {
  partnerUid: string;
  partnerEmail: string;
  partnerName: string;
}

export interface PartnerConfig {
  partnerLink: PartnerLink | null;
}

export type ShareStatus = 'pending' | 'accepted' | 'adjusted' | 'rejected';

export interface TransactionShareInfo {
  shareId: string;
  partnerUid: string;
  partnerEmail: string;
  partnerName: string;
  totalVal: number;
  myVal: number;
  partnerVal: number;
  status: ShareStatus;
}

export interface SharedExpenseRef {
  shareId: string;
  senderUid: string;
  senderEmail: string;
  senderName: string;
  targetUid: string;
  sourceTxDocId: string;
  date: string;
  bank: string;
  desc: string;
  cat: string;
  mod: Modality;
  totalVal: number;
  senderVal: number;
  partnerVal: number;
  status: ShareStatus;
  importedTxId?: number;
  updatedAt?: string;
}

export interface Transaction {
  id: number;
  docId?: string;
  ownerId?: string;
  date: string;
  bank: string;
  desc: string;
  cat: string;
  val: number;
  mod: Modality;
  kind: TxKind;
  ign: boolean;
  orig: string;
  shareRefId?: string;
  sharedWith?: TransactionShareInfo | null;
  coupleId?: string | null;
  totalVal?: number | null;
  splitPercentage?: number | null;
  sharedTxId?: string | null;
  paidBy?: string | null;
  paidByName?: string | null;
  isRemoteCoupleShare?: boolean;
}

export interface SharedCoupleTransaction {
  id: string;
  coupleId: string;
  createdByUid: string;
  createdByName: string;
  paidBy: string;
  paidByName: string;
  sourceTxId: number;
  date: string;
  bank: string;
  desc: string;
  cat: string;
  mod: Modality;
  type: 'receita' | 'despesa';
  amount: number;
  splitPercentage: number;
  myShare: number;
  partnerShare: number;
  splitMode: '50_50' | 'proporcional' | 'individual';
  note: string;
  deletedAt?: number | null;
  clientCreatedAt: string;
  clientUpdatedAt: string;
}

export interface CoupleSettlementSummary {
  activeCount: number;
  totalSharedExpenses: number;
  totalSharedIncomes: number;
  myTotalPaid: number;
  partnerTotalPaid: number;
  myResponsibility: number;
  partnerResponsibility: number;
  netBalance: number;
}

export interface CategoryMetaItem {
  color: string;
  icon: string;
}

export interface CategoryConfig {
  v: number;
  out: string[];
  inn: string[];
  neu: string[];
  meta: Record<string, CategoryMetaItem>;
  ren: Record<string, string>;
  excl: string[];
}

export interface CustomRule {
  id: number;
  kw: string;
  bank: string;
  flow?: '' | 'in' | 'out';
  cat: string;
  kind: TxKind;
  mod: Modality;
  ign: '' | 'sim' | 'nao';
  simp: string;
  tag: string;
  share?: '' | 'casal' | 'privado';
}

export interface BankFormat {
  id: number;
  name: string;
  abbr?: string;
  mode: 'cols' | 'amazon' | 'bb' | 'sheet';
  cData: string;
  cDesc: string;
  cValor: string;
  cBank: string;
  cCat: string;
  inv: boolean;
  dec: 'auto' | ',' | '.';
  mod: Modality;
  color: string;
  closingDay?: number;
  dueDay?: number;
}

export interface BudgetConfig {
  v: number;
  tetos: Record<string, number>;
}

export interface SubsConfig {
  v: number;
  marked: string[];
  ignored: string[];
  dueDays?: Record<string, number>;
}

export interface AuditConfig {
  dismissed: string[];
}

export interface FinanceCalendarSyncRef {
  eventId: string;
  calendarId?: string;
  syncedAt: string;
  ym: string;
  title?: string;
}

export interface FinanceWorkspaceMeta {
  driveFolderId?: string;
  driveFolderName?: string;
  lastDriveBackupAt?: string;
  lastDriveBackupFileId?: string;
  lastDriveBackupName?: string;
  targetCalendarId?: string;
  calendarEvents?: Record<string, FinanceCalendarSyncRef>;
}

export interface InterfaceConfig {
  labels: Record<string, string>;
  order: string[];
  layout: Record<string, string[]>;
  hideCols?: string[];
  colWidths?: Record<string, number>;
  ignoreNeutral?: boolean;
  workspaceMeta?: FinanceWorkspaceMeta;
}

export interface EconomyConfig {
  v: number;
  profile: EconomyProfileId;
  cuts: Record<EconomyProfileId, number>;
  varCats: string[] | null;
}

export type ConfigKey =
  | 'categorias'
  | 'regras'
  | 'formatos'
  | 'metas'
  | 'assinaturas'
  | 'auditoria'
  | 'interface'
  | 'economia'
  | 'partner';

export interface ConfigStoreMap {
  categorias: CategoryConfig;
  regras: { v: number; rules: CustomRule[] };
  formatos: { v: number; formats: BankFormat[] };
  metas: BudgetConfig;
  assinaturas: SubsConfig;
  auditoria: AuditConfig;
  interface: InterfaceConfig;
  economia: EconomyConfig;
  partner: PartnerConfig;
}

export interface AnalysisPeriod {
  mode: 'month' | 'range';
  ym: string;
  d0: string;
  d1: string;
}

export interface FilterState {
  d0: string;
  d1: string;
  cat: string;
  banks: string[];
  desc: string;
  mod: string;
  val: string;
  kind: string;
  ign: string;
  tag: string;
}

export interface ChatMessage {
  role: 'user' | 'model';
  text: string;
}

export type SyncStatusState = 'sandbox' | 'local' | 'syncing' | 'ok' | 'offline' | 'error';

export interface SyncStatus {
  state: SyncStatusState;
  message: string;
  lastSyncedAt: string;
}

export type { FinanceInboxItem } from '../../../types/anotai';
export type FinanceInboxConfirmScope = 'individual' | 'compartilhado';

export type BillStatus = 'pendente' | 'pago';

export interface FinanceBill {
  id: string;
  ownerUid: string;
  coupleId: string;
  isShared: boolean;
  description: string;
  amount: number;
  dueDate: string; // YYYY-MM-DD
  cat: string;
  bank: string;
  mod: Modality;
  status: BillStatus;
  paidAt: string;
  paidByUid: string;
  deletedAt?: number | null;
  clientCreatedAt: string;
  clientUpdatedAt: string;
}

export interface FinanceBillInput {
  description: string;
  amount: number;
  dueDate: string; // YYYY-MM-DD
  isShared?: boolean;
  cat?: string;
  bank?: string;
  mod?: Modality;
}

export interface ToastState {
  id: number;
  message: string;
  undo?: () => void;
}

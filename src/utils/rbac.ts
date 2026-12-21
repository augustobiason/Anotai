import type { ModuleId, UserModulePermissions, UserRole } from '../types/anotai';

export const ADMIN_BOOTSTRAP_EMAIL = 'augustobiason@gmail.com';
export const SANDBOX_TEST_UID = 'sandbox_test_user';
export const SANDBOX_DB_NAME = 'anotai_sandbox_db';
export const TEST_MODE_STORAGE_KEY = 'anotai_test_mode_v1';

export function isLocalPreviewEnvironment(hostname?: string): boolean {
  try {
    const rawHost =
      hostname !== undefined
        ? hostname
        : typeof window !== 'undefined' && window.location
          ? window.location.hostname
          : '';
    const host = String(rawHost || '').trim().toLowerCase();
    if (!host) return false;
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '[::1]'
    ) {
      return true;
    }
    if (
      host.endsWith('.run.app') ||
      host.endsWith('.aistudio.google.com') ||
      host.endsWith('.usercontent.goog') ||
      host.startsWith('ais-dev-') ||
      host.startsWith('ais-pre-')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function isSandboxSessionActive(): boolean {
  try {
    if (!isLocalPreviewEnvironment()) {
      return false;
    }
    if (typeof window === 'undefined' || typeof window.sessionStorage === 'undefined') {
      return false;
    }
    return window.sessionStorage.getItem(TEST_MODE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setSandboxSessionActive(active: boolean): void {
  try {
    if (typeof window === 'undefined' || typeof window.sessionStorage === 'undefined') {
      return;
    }
    if (active && isLocalPreviewEnvironment()) {
      window.sessionStorage.setItem(TEST_MODE_STORAGE_KEY, '1');
    } else {
      window.sessionStorage.removeItem(TEST_MODE_STORAGE_KEY);
    }
  } catch {
    // ignore sessionStorage restrictions
  }
}

export const ALL_ANOTAI_MODULES: readonly ModuleId[] = [
  'inicio',
  'entrada',
  'rotina',
  'financeiro',
  'compras',
  'alimentacao',
  'projetos',
  'acervo',
  'revisoes_radar',
  'areas',
  'biblioteca',
  'radar',
  'revisoes',
  'integracoes',
  'perfil',
  'configuracoes',
] as const;

export const DEFAULT_PARTNER_MODULES: readonly ModuleId[] = [
  'financeiro',
  'compras',
  'alimentacao',
] as const;

export const FINANCE_ONLY_MODULES: readonly ModuleId[] = DEFAULT_PARTNER_MODULES;

export const DEFAULT_STANDARD_PERMISSIONS: UserModulePermissions = {
  anotai: true,
  financeiro: true,
  compras: true,
  alimentacao: true,
  betaTester: false,
};

export const PERMISSION_MODULE_ITEMS: ReadonlyArray<{
  key: keyof UserModulePermissions;
  label: string;
  description: string;
}> = [
  {
    key: 'anotai',
    label: 'Anotaí (Core)',
    description: 'Início, Entrada, Tarefas e Hábitos, Projetos, Acervo, Revisões e Integrações.',
  },
  {
    key: 'financeiro',
    label: 'Painel Financeiro',
    description: 'Lançamentos, metas, comparativos, insights e Divisões & Grupos.',
  },
  {
    key: 'compras',
    label: 'Compras',
    description: 'Listas de compras individuais, do casal e de grupos.',
  },
  {
    key: 'alimentacao',
    label: 'Alimentação',
    description: 'Cardápio semanal, receitas e planejamento de refeições.',
  },
];

export const PARTNER_ASSIGNABLE_MODULES: ReadonlyArray<{
  id: ModuleId;
  label: string;
}> = [
  { id: 'financeiro', label: 'Painel Financeiro' },
  { id: 'compras', label: 'Compras' },
  { id: 'alimentacao', label: 'Alimentação' },
];

const PARTNER_MODULE_SET = new Set<string>(FINANCE_ONLY_MODULES);

const VALID_MODULE_SET = new Set<string>([
  ...ALL_ANOTAI_MODULES,
  'objetivos',
]);

export const MODULE_TO_PATH: Record<ModuleId, string> = {
  inicio: '/',
  entrada: '/entrada',
  areas: '/acervo',
  objetivos: '/projetos',
  projetos: '/projetos',
  rotina: '/rotina',
  biblioteca: '/acervo',
  acervo: '/acervo',
  integracoes: '/integracoes',
  radar: '/revisoes-radar',
  revisoes: '/revisoes-radar',
  revisoes_radar: '/revisoes-radar',
  financeiro: '/financeiro',
  compras: '/compras',
  alimentacao: '/alimentacao',
  perfil: '/perfil',
  configuracoes: '/configuracoes',
};

const PATH_TO_MODULE_MAP = new Map<string, ModuleId>([
  ['/', 'inicio'],
  ['/entrada', 'entrada'],
  ['/projetos', 'projetos'],
  ['/objetivos', 'projetos'],
  ['/rotina', 'rotina'],
  ['/acervo', 'acervo'],
  ['/areas', 'acervo'],
  ['/biblioteca', 'acervo'],
  ['/revisoes-radar', 'revisoes_radar'],
  ['/revisoes', 'revisoes_radar'],
  ['/radar', 'revisoes_radar'],
  ['/integracoes', 'integracoes'],
  ['/financeiro', 'financeiro'],
  ['/compras', 'compras'],
  ['/alimentacao', 'alimentacao'],
  ['/perfil', 'perfil'],
  ['/configuracoes', 'configuracoes'],
]);

export function getAppBasePath(): string {
  try {
    const raw = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL;
    if (!raw || raw === '.' || raw === './' || raw === '/') return '/';
    const withLead = raw.startsWith('/') ? raw : `/${raw}`;
    return withLead.endsWith('/') ? withLead : `${withLead}/`;
  } catch {
    return '/';
  }
}

export function getRouterBasename(basePath: string = getAppBasePath()): string {
  return basePath === '/' ? '' : basePath.replace(/\/+$/, '');
}

export function stripAppBase(pathname: string, basePath: string = getAppBasePath()): string {
  const raw = (pathname || '/').trim() || '/';
  const base = getRouterBasename(basePath);
  if (base) {
    if (raw === base || raw === `${base}/`) return '/';
    if (raw.startsWith(`${base}/`)) {
      return raw.slice(base.length) || '/';
    }
  }
  return raw;
}

export function toAppPath(appRelativePath: string, basePath: string = getAppBasePath()): string {
  const rel = appRelativePath.startsWith('/') ? appRelativePath : `/${appRelativePath}`;
  const base = getRouterBasename(basePath);
  if (!base) return rel;
  return rel === '/' ? `${base}/` : `${base}${rel}`;
}

export function normalizePathname(pathname: string): string {
  const stripped = stripAppBase(pathname);
  const trimmed = (stripped || '/').trim().toLowerCase();
  if (trimmed === '' || trimmed === '/') return '/';
  return trimmed.endsWith('/') ? trimmed.slice(0, -1) : trimmed;
}

export function moduleToPath(moduleId: ModuleId): string {
  return MODULE_TO_PATH[moduleId] ?? '/';
}

export function pathToModule(pathname: string): ModuleId | null {
  const normalized = normalizePathname(pathname);
  if (normalized === '/financeiro/compras') {
    return 'compras';
  }
  if (normalized === '/financeiro/alimentacao') {
    return 'alimentacao';
  }
  if (normalized === '/financeiro' || normalized.startsWith('/financeiro/')) {
    return 'financeiro';
  }
  return PATH_TO_MODULE_MAP.get(normalized) ?? null;
}

export function isBootstrapAdminEmail(email: string | null | undefined, emailVerified?: boolean): boolean {
  if (!email) return false;
  if (emailVerified === false) return false;
  return email.trim().toLowerCase() === ADMIN_BOOTSTRAP_EMAIL;
}

export function resolveDefaultRoleForUser(
  email: string | null | undefined,
  emailVerified?: boolean
): UserRole {
  return isBootstrapAdminEmail(email, emailVerified) ? 'admin' : 'finance_only';
}

export function sanitizeModulesForRole(role: UserRole, rawModules?: unknown): ModuleId[] {
  if (role === 'admin') {
    return [...ALL_ANOTAI_MODULES];
  }
  if (Array.isArray(rawModules)) {
    const seen = new Set<ModuleId>();
    const valid: ModuleId[] = [];
    for (const item of rawModules) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim();
      if (!PARTNER_MODULE_SET.has(trimmed)) continue;
      const normalized = trimmed as ModuleId;
      if (!seen.has(normalized)) {
        seen.add(normalized);
        valid.push(normalized);
      }
    }
    if (valid.length > 0) return valid;
  }
  return [...DEFAULT_PARTNER_MODULES];
}

export function isValidPermissionsObject(raw: unknown): raw is UserModulePermissions {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  return (
    typeof obj.anotai === 'boolean' &&
    typeof obj.financeiro === 'boolean' &&
    typeof obj.compras === 'boolean' &&
    typeof obj.alimentacao === 'boolean' &&
    (obj.betaTester === undefined || typeof obj.betaTester === 'boolean')
  );
}

export function resolveDefaultPermissionsForUser(
  email: string | null | undefined,
  emailVerified?: boolean
): UserModulePermissions {
  if (isBootstrapAdminEmail(email, emailVerified)) {
    return { ...DEFAULT_STANDARD_PERMISSIONS, betaTester: true };
  }
  return { ...DEFAULT_STANDARD_PERMISSIONS, betaTester: false };
}

export function resolvePermissionsForProfile(
  profile:
    | {
        role?: UserRole;
        modules?: readonly string[];
        permissions?: Partial<UserModulePermissions> | null;
        isAdmin?: boolean;
        email?: string;
      }
    | null
    | undefined
): UserModulePermissions {
  if (!profile) {
    return {
      anotai: false,
      financeiro: false,
      compras: false,
      alimentacao: false,
      betaTester: false,
    };
  }
  const explicitBetaTester =
    profile.permissions && typeof profile.permissions.betaTester === 'boolean'
      ? profile.permissions.betaTester
      : Boolean(profile.isAdmin);
  if (isValidPermissionsObject(profile.permissions)) {
    return {
      anotai: profile.permissions.anotai,
      financeiro: profile.permissions.financeiro,
      compras: profile.permissions.compras,
      alimentacao: profile.permissions.alimentacao,
      betaTester: explicitBetaTester,
    };
  }
  if (profile.role === 'finance_only') {
    const allowed = sanitizeModulesForRole('finance_only', profile.modules);
    return {
      anotai: false,
      financeiro: allowed.includes('financeiro'),
      compras: allowed.includes('compras'),
      alimentacao: allowed.includes('alimentacao'),
      betaTester: explicitBetaTester,
    };
  }
  return { ...DEFAULT_STANDARD_PERMISSIONS, betaTester: explicitBetaTester };
}

export function isBetaTesterProfile(
  profile:
    | {
        role?: UserRole;
        modules?: readonly string[];
        permissions?: Partial<UserModulePermissions> | null;
        isAdmin?: boolean;
      }
    | null
    | undefined
): boolean {
  return Boolean(resolvePermissionsForProfile(profile).betaTester);
}

export function permissionsToLegacyRoleAndModules(
  permissions: UserModulePermissions
): { role: UserRole; modules: ModuleId[] } {
  if (permissions.anotai) {
    const mods: ModuleId[] = [
      'inicio',
      'entrada',
      'rotina',
      'projetos',
      'acervo',
      'revisoes_radar',
      'areas',
      'biblioteca',
      'radar',
      'revisoes',
      'integracoes',
      'perfil',
      'configuracoes',
    ];
    if (permissions.financeiro) mods.push('financeiro');
    if (permissions.compras) mods.push('compras');
    if (permissions.alimentacao) mods.push('alimentacao');
    return { role: 'admin', modules: mods };
  }
  const partnerMods: ModuleId[] = [];
  if (permissions.financeiro) partnerMods.push('financeiro');
  if (permissions.compras) partnerMods.push('compras');
  if (permissions.alimentacao) partnerMods.push('alimentacao');
  return {
    role: 'finance_only',
    modules: partnerMods.length > 0 ? partnerMods : ['financeiro'],
  };
}

export function countEnabledPermissions(permissions: UserModulePermissions): number {
  return (
    (permissions.anotai ? 1 : 0) +
    (permissions.financeiro ? 1 : 0) +
    (permissions.compras ? 1 : 0) +
    (permissions.alimentacao ? 1 : 0)
  );
}

export function hasAnotaiCoreAccess(
  profile:
    | {
        role?: UserRole;
        modules?: readonly string[];
        permissions?: Partial<UserModulePermissions> | null;
        isAdmin?: boolean;
      }
    | null
    | undefined
): boolean {
  return resolvePermissionsForProfile(profile).anotai;
}

export function getDefaultModuleForRole(role: UserRole, modules?: readonly string[]): ModuleId {
  if (role === 'admin') return 'inicio';
  const allowed = sanitizeModulesForRole('finance_only', modules);
  if (allowed.includes('financeiro')) return 'financeiro';
  return allowed[0] ?? 'financeiro';
}

export function getDefaultModuleForProfile(
  profile:
    | {
        role?: UserRole;
        modules?: readonly string[];
        permissions?: Partial<UserModulePermissions> | null;
        isAdmin?: boolean;
      }
    | null
    | undefined
): ModuleId {
  if (!profile) return 'inicio';
  const perms = resolvePermissionsForProfile(profile);
  if (perms.anotai) return 'inicio';
  if (perms.financeiro) return 'financeiro';
  if (perms.compras) return 'compras';
  if (perms.alimentacao) return 'alimentacao';
  return 'perfil';
}

export function getDefaultPathForRole(role: UserRole, modules?: readonly string[]): string {
  return moduleToPath(getDefaultModuleForRole(role, modules));
}

export function getAllowedPartnerModules(
  profile:
    | {
        role: UserRole;
        modules?: readonly string[];
        permissions?: Partial<UserModulePermissions> | null;
        isAdmin?: boolean;
      }
    | null
    | undefined
): ModuleId[] {
  if (!profile) return [];
  const perms = resolvePermissionsForProfile(profile);
  const list: ModuleId[] = [];
  if (perms.financeiro) list.push('financeiro');
  if (perms.compras) list.push('compras');
  if (perms.alimentacao) list.push('alimentacao');
  return list;
}

export function canAccessModule(
  profile:
    | {
        role: UserRole;
        modules?: readonly string[];
        permissions?: Partial<UserModulePermissions> | null;
        isAdmin?: boolean;
      }
    | null
    | undefined,
  moduleId: ModuleId
): boolean {
  if (!profile) return false;
  if (moduleId === 'perfil') return true;
  const perms = resolvePermissionsForProfile(profile);
  if (moduleId === 'financeiro') return perms.financeiro;
  if (moduleId === 'compras') return perms.compras;
  if (moduleId === 'alimentacao') return perms.alimentacao;
  if (moduleId === 'configuracoes') return perms.anotai || profile.isAdmin === true;
  return perms.anotai;
}

export function resolveAuthorizedModule(
  profile:
    | {
        role: UserRole;
        modules?: readonly string[];
        permissions?: Partial<UserModulePermissions> | null;
        isAdmin?: boolean;
      }
    | null
    | undefined,
  requestedModule: ModuleId | null | undefined
): ModuleId {
  if (!profile) return 'inicio';
  if (requestedModule && canAccessModule(profile, requestedModule)) {
    if (requestedModule === 'objetivos') return 'projetos';
    if (requestedModule === 'areas' || requestedModule === 'biblioteca') return 'acervo';
    if (requestedModule === 'radar' || requestedModule === 'revisoes') return 'revisoes_radar';
    return requestedModule;
  }
  return getDefaultModuleForProfile(profile);
}

export function resolveCoupleModeEnabled(
  profile: { coupleModeEnabled?: boolean; coupleId?: string } | null | undefined
): boolean {
  if (!profile) return false;
  if (typeof profile.coupleModeEnabled === 'boolean') {
    return profile.coupleModeEnabled;
  }
  return Boolean(typeof profile.coupleId === 'string' && profile.coupleId.trim().length > 0);
}

export function buildUserIndexedDbName(uid: string): string {
  const trimmed = String(uid || '').trim();
  if (trimmed === SANDBOX_TEST_UID) {
    return SANDBOX_DB_NAME;
  }
  const cleanUid = trimmed.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  if (!cleanUid) {
    throw new Error('UID obrigatório para abrir o banco local isolado.');
  }
  return `anotai_local_${cleanUid}`;
}

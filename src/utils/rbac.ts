import type { ModuleId, UserRole } from '../types/anotai';

export const ADMIN_BOOTSTRAP_EMAIL = 'augustobiason@gmail.com';
export const SANDBOX_TEST_UID = 'sandbox_test_user';
export const SANDBOX_DB_NAME = 'anotai_sandbox_db';
export const TEST_MODE_STORAGE_KEY = 'anotai_test_mode_v1';

export function isSandboxSessionActive(): boolean {
  try {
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
    if (active) {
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
  'areas',
  'objetivos',
  'projetos',
  'rotina',
  'biblioteca',
  'integracoes',
  'radar',
  'revisoes',
  'financeiro',
  'alimentacao',
  'configuracoes',
] as const;

export const FINANCE_ONLY_MODULES: readonly ModuleId[] = ['financeiro'] as const;

export const MODULE_TO_PATH: Record<ModuleId, string> = {
  inicio: '/',
  entrada: '/entrada',
  areas: '/areas',
  objetivos: '/objetivos',
  projetos: '/projetos',
  rotina: '/rotina',
  biblioteca: '/biblioteca',
  integracoes: '/integracoes',
  radar: '/radar',
  revisoes: '/revisoes',
  financeiro: '/financeiro',
  alimentacao: '/alimentacao',
  configuracoes: '/configuracoes',
};

const PATH_TO_MODULE_MAP = new Map<string, ModuleId>(
  Object.entries(MODULE_TO_PATH).map(([mod, path]) => [path, mod as ModuleId])
);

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
    const valid = rawModules.filter(
      (m): m is ModuleId => m === 'financeiro'
    );
    if (valid.length > 0) return ['financeiro'];
  }
  return ['financeiro'];
}

export function getDefaultModuleForRole(role: UserRole): ModuleId {
  return role === 'finance_only' ? 'financeiro' : 'inicio';
}

export function getDefaultPathForRole(role: UserRole): string {
  return moduleToPath(getDefaultModuleForRole(role));
}

export function canAccessModule(
  profile: { role: UserRole; modules?: readonly string[] } | null | undefined,
  moduleId: ModuleId
): boolean {
  if (!profile) return false;
  if (profile.role === 'admin') return true;
  if (profile.role === 'finance_only') {
    const allowed = profile.modules && profile.modules.length > 0 ? profile.modules : FINANCE_ONLY_MODULES;
    return moduleId === 'financeiro' && allowed.includes('financeiro');
  }
  return false;
}

export function resolveAuthorizedModule(
  profile: { role: UserRole; modules?: readonly string[] } | null | undefined,
  requestedModule: ModuleId | null | undefined
): ModuleId {
  if (!profile) return 'inicio';
  if (requestedModule && canAccessModule(profile, requestedModule)) {
    return requestedModule;
  }
  return getDefaultModuleForRole(profile.role);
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

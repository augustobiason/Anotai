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

export function getDefaultModuleForRole(role: UserRole, modules?: readonly string[]): ModuleId {
  if (role === 'admin') return 'inicio';
  const allowed = sanitizeModulesForRole('finance_only', modules);
  if (allowed.includes('financeiro')) return 'financeiro';
  return allowed[0] ?? 'financeiro';
}

export function getDefaultPathForRole(role: UserRole, modules?: readonly string[]): string {
  return moduleToPath(getDefaultModuleForRole(role, modules));
}

export function getAllowedPartnerModules(
  profile: { role: UserRole; modules?: readonly string[] } | null | undefined
): ModuleId[] {
  if (!profile) return [];
  if (profile.role === 'admin') return [...ALL_ANOTAI_MODULES];
  return sanitizeModulesForRole('finance_only', profile.modules);
}

export function canAccessModule(
  profile: { role: UserRole; modules?: readonly string[] } | null | undefined,
  moduleId: ModuleId
): boolean {
  if (!profile) return false;
  if (profile.role === 'admin') return true;
  if (profile.role === 'finance_only') {
    if (moduleId === 'perfil') return true;
    const allowed = sanitizeModulesForRole('finance_only', profile.modules);
    if (moduleId === 'objetivos') {
      return allowed.includes('projetos') || allowed.includes('objetivos');
    }
    if (moduleId === 'acervo') {
      return (
        allowed.includes('acervo') ||
        allowed.includes('biblioteca') ||
        allowed.includes('areas')
      );
    }
    if (moduleId === 'areas' || moduleId === 'biblioteca') {
      return allowed.includes(moduleId) || allowed.includes('acervo');
    }
    if (moduleId === 'revisoes_radar') {
      return (
        allowed.includes('revisoes_radar') ||
        allowed.includes('revisoes') ||
        allowed.includes('radar')
      );
    }
    if (moduleId === 'radar' || moduleId === 'revisoes') {
      return allowed.includes(moduleId) || allowed.includes('revisoes_radar');
    }
    return allowed.includes(moduleId);
  }
  return false;
}

export function resolveAuthorizedModule(
  profile: { role: UserRole; modules?: readonly string[] } | null | undefined,
  requestedModule: ModuleId | null | undefined
): ModuleId {
  if (!profile) return 'inicio';
  if (requestedModule && canAccessModule(profile, requestedModule)) {
    if (requestedModule === 'objetivos') return 'projetos';
    if (requestedModule === 'areas' || requestedModule === 'biblioteca') return 'acervo';
    if (requestedModule === 'radar' || requestedModule === 'revisoes') return 'revisoes_radar';
    return requestedModule;
  }
  return getDefaultModuleForRole(profile.role, profile.modules);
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

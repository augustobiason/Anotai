import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_BOOTSTRAP_EMAIL,
  ALL_ANOTAI_MODULES,
  SANDBOX_DB_NAME,
  SANDBOX_TEST_UID,
  buildUserIndexedDbName,
  canAccessModule,
  getDefaultModuleForRole,
  getDefaultPathForRole,
  getRouterBasename,
  isBootstrapAdminEmail,
  isLocalPreviewEnvironment,
  isSandboxSessionActive,
  moduleToPath,
  normalizePathname,
  pathToModule,
  resolveAuthorizedModule,
  resolveDefaultRoleForUser,
  sanitizeModulesForRole,
  stripAppBase,
  toAppPath,
} from './rbac';
import { loadSandboxSeedData } from '../data/seed';

test('bootstrap admin check requires verified primary email', () => {
  assert.equal(isBootstrapAdminEmail(ADMIN_BOOTSTRAP_EMAIL, true), true);
  assert.equal(isBootstrapAdminEmail('  AUGUSTOBIASON@GMAIL.COM ', true), true);
  assert.equal(isBootstrapAdminEmail(ADMIN_BOOTSTRAP_EMAIL, false), false);
  assert.equal(isBootstrapAdminEmail('partner@example.com', true), false);
  assert.equal(isBootstrapAdminEmail('', true), false);
  assert.equal(resolveDefaultRoleForUser(ADMIN_BOOTSTRAP_EMAIL, true), 'admin');
  assert.equal(resolveDefaultRoleForUser('partner@example.com', true), 'finance_only');
});

test('sanitizeModulesForRole restricts finance_only strictly to partner modules', () => {
  assert.deepEqual(sanitizeModulesForRole('finance_only', ['biblioteca', 'entrada']), [
    'financeiro',
    'compras',
    'alimentacao',
  ]);
  assert.deepEqual(sanitizeModulesForRole('finance_only', ['compras', 'alimentacao']), [
    'compras',
    'alimentacao',
  ]);
  assert.deepEqual(sanitizeModulesForRole('finance_only', ['financeiro']), ['financeiro']);
  assert.deepEqual(sanitizeModulesForRole('finance_only'), [
    'financeiro',
    'compras',
    'alimentacao',
  ]);
  assert.deepEqual(sanitizeModulesForRole('admin'), [...ALL_ANOTAI_MODULES]);
});

test('route and module path mapping resolves consistently', () => {
  assert.equal(normalizePathname('/biblioteca/'), '/biblioteca');
  assert.equal(normalizePathname('/'), '/');
  assert.equal(pathToModule('/financeiro'), 'financeiro');
  assert.equal(pathToModule('/financeiro/'), 'financeiro');
  assert.equal(pathToModule('/financeiro/lancamentos'), 'financeiro');
  assert.equal(pathToModule('/financeiro/configuracoes'), 'financeiro');
  assert.equal(pathToModule('/financeiro/compras'), 'compras');
  assert.equal(pathToModule('/financeiro/alimentacao'), 'alimentacao');
  assert.equal(pathToModule('/compras'), 'compras');
  assert.equal(pathToModule('/alimentacao'), 'alimentacao');
  assert.equal(pathToModule('/entrada'), 'entrada');
  assert.equal(pathToModule('/desconhecido'), null);
  assert.equal(moduleToPath('inicio'), '/');
  assert.equal(moduleToPath('financeiro'), '/financeiro');
  assert.equal(moduleToPath('compras'), '/compras');
  assert.equal(moduleToPath('alimentacao'), '/alimentacao');
  assert.equal(getDefaultModuleForRole('admin'), 'inicio');
  assert.equal(getDefaultPathForRole('admin'), '/');
  assert.equal(getDefaultModuleForRole('finance_only'), 'financeiro');
  assert.equal(getDefaultModuleForRole('finance_only', ['compras', 'alimentacao']), 'compras');
  assert.equal(getDefaultPathForRole('finance_only'), '/financeiro');
  assert.equal(getRouterBasename('/anotai/'), '/anotai');
  assert.equal(getRouterBasename('/'), '');
  assert.equal(stripAppBase('/anotai/financeiro/lancamentos', '/anotai/'), '/financeiro/lancamentos');
  assert.equal(stripAppBase('/anotai/', '/anotai/'), '/');
  assert.equal(toAppPath('/financeiro', '/anotai/'), '/anotai/financeiro');
  assert.equal(toAppPath('/', '/anotai/'), '/anotai/');
});

test('canAccessModule and resolveAuthorizedModule enforce RBAC RoleGuard', () => {
  const adminProfile = { role: 'admin' as const, modules: [...ALL_ANOTAI_MODULES] };
  const partnerProfile = { role: 'finance_only' as const, modules: ['financeiro'] };
  const partnerShoppingOnly = { role: 'finance_only' as const, modules: ['compras', 'alimentacao'] };
  const tamperedPartner = { role: 'finance_only' as const, modules: ['financeiro', 'biblioteca'] };

  assert.equal(canAccessModule(adminProfile, 'biblioteca'), true);
  assert.equal(canAccessModule(adminProfile, 'financeiro'), true);
  assert.equal(canAccessModule(adminProfile, 'compras'), true);
  assert.equal(canAccessModule(adminProfile, 'alimentacao'), true);

  assert.equal(canAccessModule(partnerProfile, 'financeiro'), true);
  assert.equal(canAccessModule(partnerProfile, 'compras'), false);
  assert.equal(canAccessModule(partnerProfile, 'inicio'), false);
  assert.equal(canAccessModule(partnerProfile, 'alimentacao'), false);
  assert.equal(canAccessModule(partnerProfile, 'biblioteca'), false);
  assert.equal(canAccessModule(partnerProfile, 'entrada'), false);
  assert.equal(canAccessModule(partnerProfile, 'configuracoes'), false);

  assert.equal(canAccessModule(partnerShoppingOnly, 'compras'), true);
  assert.equal(canAccessModule(partnerShoppingOnly, 'alimentacao'), true);
  assert.equal(canAccessModule(partnerShoppingOnly, 'financeiro'), false);

  // Even if client-side modules array was tampered with, finance_only never allows workspace modules
  assert.equal(canAccessModule(tamperedPartner, 'biblioteca'), false);

  assert.equal(resolveAuthorizedModule(partnerProfile, 'biblioteca'), 'financeiro');
  assert.equal(resolveAuthorizedModule(partnerProfile, 'financeiro'), 'financeiro');
  assert.equal(resolveAuthorizedModule(partnerShoppingOnly, 'compras'), 'compras');
  assert.equal(resolveAuthorizedModule(adminProfile, 'biblioteca'), 'acervo');
  assert.equal(resolveAuthorizedModule(null, 'entrada'), 'inicio');
});

test('buildUserIndexedDbName isolates storage per UID, maps sandbox separately, and rejects empty UIDs', () => {
  assert.equal(buildUserIndexedDbName('uidAdmin123'), 'anotai_local_uidAdmin123');
  assert.equal(buildUserIndexedDbName('uidPartner$45'), 'anotai_local_uidPartner_45');
  assert.equal(buildUserIndexedDbName(SANDBOX_TEST_UID), SANDBOX_DB_NAME);
  assert.equal(SANDBOX_DB_NAME, 'anotai_sandbox_db');
  assert.throws(() => buildUserIndexedDbName(''), /UID obrigatório/);
});

test('isSandboxSessionActive defaults to false in non-browser environment and loadSandboxSeedData populates isolated bundle', () => {
  assert.equal(isSandboxSessionActive(), false);
  const bundle = loadSandboxSeedData();
  assert.ok(bundle.areas.length > 0);
  assert.ok(bundle.projects.length > 0);
  assert.ok(bundle.records.length > 0);
  assert.ok(bundle.financeEntries.length > 0);
  assert.ok(bundle.sharedSpaces.length > 0);
  assert.ok(bundle.sharedTransactions.length > 0);
  assert.equal(bundle.financeEntries[0]?.ownerUid, SANDBOX_TEST_UID);
});

test('isLocalPreviewEnvironment allows only localhost and AI Studio preview hosts', () => {
  assert.equal(isLocalPreviewEnvironment('localhost'), true);
  assert.equal(isLocalPreviewEnvironment('127.0.0.1'), true);
  assert.equal(isLocalPreviewEnvironment('0.0.0.0'), true);
  assert.equal(isLocalPreviewEnvironment('::1'), true);
  assert.equal(isLocalPreviewEnvironment('[::1]'), true);
  assert.equal(isLocalPreviewEnvironment('ais-dev-abc123.us-east1.run.app'), true);
  assert.equal(isLocalPreviewEnvironment('ais-pre-abc123.us-east1.run.app'), true);
  assert.equal(isLocalPreviewEnvironment('app.aistudio.google.com'), true);
  assert.equal(isLocalPreviewEnvironment('demo.usercontent.goog'), true);
  assert.equal(isLocalPreviewEnvironment('usuario.github.io'), false);
  assert.equal(isLocalPreviewEnvironment('example.com'), false);
  assert.equal(isLocalPreviewEnvironment(''), false);
});

test('granular per-module permissions isolate modules independently of isAdmin', async () => {
  const {
    countEnabledPermissions,
    getAllowedPartnerModules,
    getDefaultModuleForProfile,
    hasAnotaiCoreAccess,
    isValidPermissionsObject,
    permissionsToLegacyRoleAndModules,
    resolvePermissionsForProfile,
  } = await import('./rbac');

  const standardUser = {
    role: 'admin' as const,
    isAdmin: false,
    permissions: { anotai: true, financeiro: true, compras: true, alimentacao: true },
  };
  assert.equal(standardUser.isAdmin, false);
  assert.equal(hasAnotaiCoreAccess(standardUser), true);
  assert.equal(canAccessModule(standardUser, 'inicio'), true);
  assert.equal(canAccessModule(standardUser, 'financeiro'), true);
  assert.equal(canAccessModule(standardUser, 'compras'), true);
  assert.equal(canAccessModule(standardUser, 'alimentacao'), true);
  assert.equal(canAccessModule(standardUser, 'configuracoes'), true);

  const customUserNoFinance = {
    role: 'admin' as const,
    isAdmin: false,
    permissions: { anotai: true, financeiro: false, compras: true, alimentacao: false },
  };
  assert.equal(canAccessModule(customUserNoFinance, 'inicio'), true);
  assert.equal(canAccessModule(customUserNoFinance, 'financeiro'), false);
  assert.equal(canAccessModule(customUserNoFinance, 'compras'), true);
  assert.equal(canAccessModule(customUserNoFinance, 'alimentacao'), false);
  assert.equal(resolveAuthorizedModule(customUserNoFinance, 'financeiro'), 'inicio');
  assert.deepEqual(getAllowedPartnerModules(customUserNoFinance), ['compras']);
  assert.equal(countEnabledPermissions(customUserNoFinance.permissions), 2);

  const shoppingOnly = {
    role: 'finance_only' as const,
    isAdmin: false,
    permissions: { anotai: false, financeiro: false, compras: true, alimentacao: false },
  };
  assert.equal(hasAnotaiCoreAccess(shoppingOnly), false);
  assert.equal(canAccessModule(shoppingOnly, 'inicio'), false);
  assert.equal(canAccessModule(shoppingOnly, 'financeiro'), false);
  assert.equal(canAccessModule(shoppingOnly, 'compras'), true);
  assert.equal(canAccessModule(shoppingOnly, 'configuracoes'), false);
  assert.equal(canAccessModule(shoppingOnly, 'perfil'), true);
  assert.equal(getDefaultModuleForProfile(shoppingOnly), 'compras');

  // Legacy finance_only without explicit permissions derives flags from modules
  assert.deepEqual(
    resolvePermissionsForProfile({ role: 'finance_only', modules: ['compras'] }),
    { anotai: false, financeiro: false, compras: true, alimentacao: false, betaTester: false }
  );
  // Legacy full-access user without explicit permissions gets all modules true and betaTester false unless admin
  assert.deepEqual(resolvePermissionsForProfile({ role: 'admin' }), {
    anotai: true,
    financeiro: true,
    compras: true,
    alimentacao: true,
    betaTester: false,
  });
  assert.deepEqual(resolvePermissionsForProfile({ role: 'admin', isAdmin: true }), {
    anotai: true,
    financeiro: true,
    compras: true,
    alimentacao: true,
    betaTester: true,
  });

  const { isBetaTesterProfile, resolveDefaultPermissionsForUser } = await import('./rbac');
  assert.equal(resolveDefaultPermissionsForUser('partner@example.com', true).betaTester, false);
  assert.equal(resolveDefaultPermissionsForUser(ADMIN_BOOTSTRAP_EMAIL, true).betaTester, true);
  assert.equal(
    isBetaTesterProfile({ isAdmin: false, permissions: { anotai: true, financeiro: true, compras: true, alimentacao: true, betaTester: true } }),
    true
  );
  assert.equal(isBetaTesterProfile(standardUser), false);

  assert.equal(isValidPermissionsObject(standardUser.permissions), true);
  assert.equal(isValidPermissionsObject({ ...standardUser.permissions, betaTester: true }), true);
  assert.equal(isValidPermissionsObject({ anotai: true }), false);

  const converted = permissionsToLegacyRoleAndModules({
    anotai: false,
    financeiro: false,
    compras: true,
    alimentacao: true,
  });
  assert.equal(converted.role, 'finance_only');
  assert.deepEqual(converted.modules, ['compras', 'alimentacao']);
});

test('resolveCoupleModeEnabled respects explicit flag and defaults from linked coupleId', async () => {
  const { resolveCoupleModeEnabled } = await import('./rbac');

  assert.equal(resolveCoupleModeEnabled({ coupleModeEnabled: true, coupleId: '' }), true);
  assert.equal(resolveCoupleModeEnabled({ coupleModeEnabled: false, coupleId: 'couple_123' }), false);
  assert.equal(resolveCoupleModeEnabled({ coupleId: 'couple_123' }), true);
  assert.equal(resolveCoupleModeEnabled({ coupleId: '   ' }), false);
  assert.equal(resolveCoupleModeEnabled({}), false);
  assert.equal(resolveCoupleModeEnabled(null), false);
});


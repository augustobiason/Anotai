import React, { useEffect } from 'react';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useAnotai } from '../context/AnotaiContext';
import type { ModuleId } from '../types/anotai';
import {
  canAccessModule,
  getDefaultModuleForRole,
  moduleToPath,
  toAppPath,
} from '../utils/rbac';

interface RoleGuardProps {
  requiredModule: ModuleId;
  fallbackModule?: ModuleId;
  children: React.ReactNode;
}

export function RoleGuard({
  requiredModule,
  fallbackModule,
  children,
}: RoleGuardProps) {
  const { authReady, profileReady, user, userProfile } = useAuth();
  const { setActiveModule } = useAnotai();

  const allowed =
    Boolean(user && userProfile) && canAccessModule(userProfile, requiredModule);

  const targetFallback: ModuleId = userProfile
    ? fallbackModule ?? getDefaultModuleForRole(userProfile.role, userProfile.modules)
    : 'financeiro';

  useEffect(() => {
    if (!authReady || !profileReady || !user || !userProfile) return;
    if (!allowed) {
      const targetPath = toAppPath(moduleToPath(targetFallback));
      if (typeof window !== 'undefined' && window.location.pathname !== targetPath) {
        window.history.replaceState({}, '', targetPath);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }
      setActiveModule(targetFallback);
    }
  }, [authReady, profileReady, user, userProfile, allowed, targetFallback, setActiveModule]);

  if (!authReady || !profileReady || !user || !userProfile) {
    return (
      <div
        className="flex min-h-[240px] items-center justify-center text-xs text-[var(--muted)]"
        aria-busy="true"
      >
        Validando permissões da conta...
      </div>
    );
  }

  if (!allowed) {
    return (
      <div
        role="status"
        className="mx-auto flex max-w-md flex-col items-center justify-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-6 py-10 text-center"
      >
        <ShieldAlert className="h-6 w-6 text-[var(--accent)]" strokeWidth={1.75} />
        <div className="space-y-1">
          <p className="font-display text-lg font-semibold text-[var(--foreground)]">
            Redirecionando para área autorizada
          </p>
          <p className="text-xs leading-relaxed text-[var(--muted)]">
            Seu perfil possui acesso exclusivo aos módulos autorizados para esta conta.
          </p>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

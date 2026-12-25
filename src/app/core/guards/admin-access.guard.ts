// Pure access decision helpers and Angular route guards for /admin/* routes.

import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { BarbershopStoreService } from '../services/barbershop-store.service';

export interface AdminAccessContext {
  isAuthenticated: boolean;
  isSuperAdmin: boolean;
  isProUser: boolean;
  isNativePlatform: boolean;
}

export function evaluateSuperAdminAccess(ctx: AdminAccessContext): true | string {
  if (!ctx.isAuthenticated) return '/auth';
  if (ctx.isSuperAdmin) return true;
  return ctx.isProUser ? '/pro/queue' : '/client/home';
}

export function evaluateWebSuperAdminAccess(ctx: AdminAccessContext): true | string {
  if (!ctx.isAuthenticated) return '/auth';
  if (!ctx.isSuperAdmin) return ctx.isProUser ? '/pro/queue' : '/client/home';
  if (ctx.isNativePlatform) return '/admin/subscriptions';
  return true;
}

export const requireSuperAdminGuard: CanActivateFn = () => {
  const store = inject(BarbershopStoreService);
  const router = inject(Router);
  const res = evaluateSuperAdminAccess({
    isAuthenticated: store.isAuthenticated(),
    isSuperAdmin: store.isSuperAdmin(),
    isProUser: store.isProUser(),
    isNativePlatform: Capacitor.isNativePlatform(),
  });
  return res === true ? true : router.createUrlTree([res]);
};

export const requireWebSuperAdminGuard: CanActivateFn = () => {
  const store = inject(BarbershopStoreService);
  const router = inject(Router);
  const res = evaluateWebSuperAdminAccess({
    isAuthenticated: store.isAuthenticated(),
    isSuperAdmin: store.isSuperAdmin(),
    isProUser: store.isProUser(),
    isNativePlatform: Capacitor.isNativePlatform(),
  });
  return res === true ? true : router.createUrlTree([res]);
};

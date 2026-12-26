import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { requireSuperAdminGuard } from './core/guards/admin-access.guard';
import { BarbershopStoreService } from './core/services/barbershop-store.service';

const requireClientGuard: CanActivateFn = () => {
  const store = inject(BarbershopStoreService);
  if (!store.isAuthenticated()) return inject(Router).createUrlTree(['/auth']);
  if (store.currentRole() === 'client') return true;
  return inject(Router).createUrlTree(['/pro/queue']);
};

const requireProGuard: CanActivateFn = () => {
  const store = inject(BarbershopStoreService);
  if (!store.isAuthenticated()) return inject(Router).createUrlTree(['/auth']);
  if (store.isProUser()) return true;
  return inject(Router).createUrlTree(['/client/home']);
};

const requireShopOwnerGuard: CanActivateFn = () => {
  const store = inject(BarbershopStoreService);
  if (!store.isAuthenticated()) return inject(Router).createUrlTree(['/auth']);
  if (store.currentRole() === 'shop_owner') return true;
  if (store.currentRole() === 'barber') return inject(Router).createUrlTree(['/pro/services']);
  return inject(Router).createUrlTree(['/client/home']);
};

const requireIndependentBarberGuard: CanActivateFn = () => {
  const store = inject(BarbershopStoreService);
  if (!store.isAuthenticated()) return inject(Router).createUrlTree(['/auth']);
  if (store.currentRole() === 'barber') return true;
  if (store.currentRole() === 'shop_owner') return inject(Router).createUrlTree(['/pro/manage']);
  return inject(Router).createUrlTree(['/client/home']);
};

const requireStoreEntitlementGuard: CanActivateFn = () => {
  const store = inject(BarbershopStoreService);
  if (!store.isAuthenticated()) return inject(Router).createUrlTree(['/auth']);
  if (!store.isProUser()) return inject(Router).createUrlTree(['/client/home']);
  if (store.currentPlanDefinition().hasStore) return true;
  return inject(Router).createUrlTree(['/pro/queue']);
};

const requireGuestGuard: CanActivateFn = () => {
  const store = inject(BarbershopStoreService);
  if (!store.isAuthenticated()) return true;
  const pendingLink = store.consumePendingDeepLink();
  if (pendingLink && !store.isProUser()) {
    return inject(Router).createUrlTree(['/client/home'], {
      queryParams: {
        bookBarberId: pendingLink.barberId,
        trusted: pendingLink.trusted ? '1' : null,
        checkin: pendingLink.checkin ? '1' : null,
      },
    });
  }
  return inject(Router).createUrlTree([store.isProUser() ? '/pro/queue' : '/client/home']);
};

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'auth' },
  {
    path: 'auth/recovery',
    data: { preload: false },
    loadComponent: () =>
      import('./features/auth/auth-recovery.page').then((m) => m.AuthRecoveryPage),
  },
  {
    path: 'auth',
    canActivate: [requireGuestGuard],
    loadComponent: () => import('./features/auth/auth.page').then((m) => m.AuthPage),
  },
  {
    path: 'client/home',
    canActivate: [requireClientGuard],
    loadComponent: () =>
      import('./features/client-home/client-home.page').then((m) => m.ClientHomePage),
  },
  {
    path: 'client/explore',
    canActivate: [requireClientGuard],
    loadComponent: () =>
      import('./features/client-explore/client-explore.page').then((m) => m.ClientExplorePage),
  },
  {
    path: 'client/shop/:shopId',
    canActivate: [requireClientGuard],
    loadComponent: () =>
      import('./features/client-shop/client-shop.page').then((m) => m.ClientShopPage),
  },
  {
    path: 'client/store/:shopId',
    canActivate: [requireClientGuard],
    loadComponent: () =>
      import('./features/client-store/client-store.page').then((m) => m.ClientStorePage),
  },
  {
    path: 'client/arrival',
    canActivate: [requireClientGuard],
    loadComponent: () =>
      import('./features/client-arrival-map/client-arrival-map.page').then(
        (m) => m.ClientArrivalMapPage
      ),
  },
  {
    path: 'client/profile',
    canActivate: [requireClientGuard],
    loadComponent: () =>
      import('./features/client-profile/client-profile.page').then((m) => m.ClientProfilePage),
  },
  { path: 'client/book', redirectTo: 'client/home', pathMatch: 'full' },
  {
    path: 'pro/queue',
    canActivate: [requireProGuard],
    loadComponent: () =>
      import('./features/pro-queue/pro-queue.page').then((m) => m.ProQueuePage),
  },
  {
    path: 'pro/services',
    canActivate: [requireIndependentBarberGuard],
    loadComponent: () =>
      import('./features/pro-services/pro-services.page').then((m) => m.ProServicesPage),
  },
  {
    path: 'pro/manage',
    canActivate: [requireShopOwnerGuard],
    loadComponent: () =>
      import('./features/pro-manage/pro-manage.page').then((m) => m.ProManagePage),
  },
  {
    path: 'pro/store',
    canActivate: [requireStoreEntitlementGuard],
    loadComponent: () =>
      import('./features/pro-store/pro-store.page').then((m) => m.ProStorePage),
  },
  {
    path: 'admin/subscriptions',
    canActivate: [requireSuperAdminGuard],
    data: { preload: false },
    loadComponent: () =>
      import('./features/admin-subscriptions/admin-subscriptions.page').then(
        (m) => m.AdminSubscriptionsPage
      ),
  },
  {
    path: 'pro/clients',
    canActivate: [requireProGuard],
    loadComponent: () =>
      import('./features/pro-clients/pro-clients.page').then((m) => m.ProClientsPage),
  },
  {
    path: 'pro/history',
    canActivate: [requireProGuard],
    loadComponent: () =>
      import('./features/pro-history/pro-history.page').then((m) => m.ProHistoryPage),
  },
  {
    path: 'pro/settings',
    canActivate: [requireProGuard],
    loadComponent: () =>
      import('./features/pro-settings/pro-settings.page').then((m) => m.ProSettingsPage),
  },
  {
    path: 'notifications',
    canActivate: [() => inject(BarbershopStoreService).isAuthenticated() || inject(Router).createUrlTree(['/auth'])],
    loadComponent: () =>
      import('./features/notifications/notifications.page').then((m) => m.NotificationsPage),
  },
  {
    path: 'turno/:id',
    canActivate: [() => inject(BarbershopStoreService).isAuthenticated() || inject(Router).createUrlTree(['/auth'])],
    loadComponent: () => import('./features/notification-appointment/notification-appointment.page')
      .then((m) => m.NotificationAppointmentPage),
  },
  { path: '**', redirectTo: 'auth' },
];

import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { BarbershopStoreService } from './core/services/barbershop-store.service';

const requireAuthGuard: CanActivateFn = () => {
  const store = inject(BarbershopStoreService);
  if (store.isAuthenticated()) {
    return true;
  }
  return inject(Router).createUrlTree(['/auth']);
};

const requireClientGuard: CanActivateFn = () => {
  const store = inject(BarbershopStoreService);
  if (!store.isAuthenticated()) {
    return inject(Router).createUrlTree(['/auth']);
  }
  if (store.currentRole() === 'client') {
    return true;
  }
  return inject(Router).createUrlTree(['/pro/queue']);
};

const requireProGuard: CanActivateFn = () => {
  const store = inject(BarbershopStoreService);
  if (!store.isAuthenticated()) {
    return inject(Router).createUrlTree(['/auth']);
  }
  if (store.isProUser()) {
    return true;
  }
  return inject(Router).createUrlTree(['/client/home']);
};

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    redirectTo: 'auth',
  },
  {
    path: 'auth',
    loadComponent: () => import('./features/auth/auth.page').then((m) => m.AuthPage),
  },
  {
    path: 'client/home',
    canActivate: [requireClientGuard],
    loadComponent: () =>
      import('./features/client-home/client-home.page').then((m) => m.ClientHomePage),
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
  {
    path: 'client/book',
    redirectTo: 'client/home',
    pathMatch: 'full',
  },
  {
    path: 'pro/queue',
    canActivate: [requireProGuard],
    loadComponent: () =>
      import('./features/pro-queue/pro-queue.page').then((m) => m.ProQueuePage),
  },
  {
    path: 'pro/services',
    canActivate: [requireProGuard],
    loadComponent: () =>
      import('./features/pro-services/pro-services.page').then((m) => m.ProServicesPage),
  },
  {
    path: 'pro/manage',
    canActivate: [requireProGuard],
    loadComponent: () =>
      import('./features/pro-manage/pro-manage.page').then((m) => m.ProManagePage),
  },
  {
    path: 'pro/settings',
    canActivate: [requireAuthGuard],
    loadComponent: () =>
      import('./features/pro-settings/pro-settings.page').then((m) => m.ProSettingsPage),
  },
  {
    path: '**',
    redirectTo: 'auth',
  },
];

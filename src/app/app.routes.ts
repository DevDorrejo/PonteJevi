import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { BarbershopStoreService } from './core/services/barbershop-store.service';

// Si el usuario no ha iniciado sesión, lo mandamos directo a /auth
const requireAuthGuard: CanActivateFn = () => {
  const store = inject(BarbershopStoreService);
  if (store.isAuthenticated()) {
    return true;
  }
  return inject(Router).createUrlTree(['/auth']);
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
    canActivate: [requireAuthGuard],
    loadComponent: () =>
      import('./features/client-home/client-home.page').then((m) => m.ClientHomePage),
  },
  {
    path: 'client/book',
    canActivate: [requireAuthGuard],
    loadComponent: () =>
      import('./features/client-book/client-book.page').then((m) => m.ClientBookPage),
  },
  {
    path: 'client/profile',
    canActivate: [requireAuthGuard],
    loadComponent: () =>
      import('./features/client-profile/client-profile.page').then((m) => m.ClientProfilePage),
  },
  {
    path: 'pro/queue',
    canActivate: [requireAuthGuard],
    loadComponent: () =>
      import('./features/pro-queue/pro-queue.page').then((m) => m.ProQueuePage),
  },
  {
    path: 'pro/services',
    canActivate: [requireAuthGuard],
    loadComponent: () =>
      import('./features/pro-services/pro-services.page').then((m) => m.ProServicesPage),
  },
  {
    path: 'pro/settings',
    canActivate: [requireAuthGuard],
    loadComponent: () =>
      import('./features/pro-settings/pro-settings.page').then((m) => m.ProSettingsPage),
  },
  {
    path: 'connectivity',
    canActivate: [requireAuthGuard],
    loadComponent: () =>
      import('./features/connectivity/connectivity.page').then((m) => m.ConnectivityPage),
  },
  {
    path: 'location',
    canActivate: [requireAuthGuard],
    loadComponent: () =>
      import('./features/location/location.page').then((m) => m.LocationPage),
  },
  {
    path: '**',
    redirectTo: 'auth',
  },
];

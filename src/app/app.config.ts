import {
  ApplicationConfig,
  ErrorHandler,
  importProvidersFrom,
  inject,
  provideAppInitializer,
  provideZoneChangeDetection,
} from '@angular/core';
import { RouteReuseStrategy, provideRouter, withPreloading } from '@angular/router';
import { IonicRouteStrategy, provideIonicAngular } from '@ionic/angular/standalone';
import { IonicStorageModule } from '@ionic/storage-angular';
import { routes } from './app.routes';
import { BarbershopStoreService } from './core/services/barbershop-store.service';
import { SelectivePreloadingStrategy } from './core/services/selective-preloading.strategy';
import { AppErrorHandler } from './core/services/telemetry.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideAppInitializer(() => inject(BarbershopStoreService).waitUntilReady()),
    provideRouter(routes, withPreloading(SelectivePreloadingStrategy)),
    provideIonicAngular({
      mode: 'md',
    }),
    importProvidersFrom(IonicStorageModule.forRoot()),
    { provide: RouteReuseStrategy, useClass: IonicRouteStrategy },
    { provide: ErrorHandler, useClass: AppErrorHandler },
  ],
};

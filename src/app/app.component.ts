import { Component, NgZone, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { App } from '@capacitor/app';
import { Capacitor, PluginListenerHandle } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';
import {
  ActionSheetController,
  AlertController,
  IonApp,
  IonIcon,
  IonRouterOutlet,
  ModalController,
  Platform,
  ToastController,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  addCircleOutline,
  addOutline,
  alertCircleOutline,
  bluetoothOutline,
  calendarOutline,
  callOutline,
  checkmarkCircleOutline,
  checkmarkOutline,
  chevronForwardOutline,
  closeOutline,
  cloudDoneOutline,
  cloudOfflineOutline,
  compassOutline,
  createOutline,
  cutOutline,
  expandOutline,
  flagOutline,
  flashOutline,
  hardwareChipOutline,
  imageOutline,
  linkOutline,
  locateOutline,
  locationOutline,
  lockClosedOutline,
  logOutOutline,
  mailOutline,
  mapOutline,
  navigateOutline,
  notificationsOutline,
  peopleOutline,
  personOutline,
  phonePortraitOutline,
  playOutline,
  pulseOutline,
  radioOutline,
  refreshOutline,
  searchOutline,
  sendOutline,
  settingsOutline,
  shieldCheckmarkOutline,
  sparklesOutline,
  speedometerOutline,
  star,
  stopCircleOutline,
  storefrontOutline,
  swapHorizontalOutline,
  syncOutline,
  terminalOutline,
  timeOutline,
  trashOutline,
  unlinkOutline,
  warningOutline,
  wifiOutline,
} from 'ionicons/icons';
import { Subscription, filter } from 'rxjs';
import { BarbershopStoreService } from './core/services/barbershop-store.service';
import { ConnectivitySyncService } from './core/services/connectivity-sync.service';
import { NetworkService } from './core/services/network.service';
import { NetworkBannerComponent } from './shared/components/network-banner/network-banner.component';

interface NavTabItem {
  label: string;
  url: string;
  icon: string;
  showAlertDot?: boolean;
}

const CLIENT_TABS: NavTabItem[] = [
  {
    label: 'Mi turno',
    url: '/client/home',
    icon: 'calendar-outline',
    showAlertDot: true,
  },
  {
    label: 'Agendar',
    url: '/client/book',
    icon: 'add-circle-outline',
  },
  {
    label: 'Conectar',
    url: '/connectivity',
    icon: 'bluetooth-outline',
  },
  {
    label: 'Mapa',
    url: '/location',
    icon: 'location-outline',
  },
  {
    label: 'Perfil',
    url: '/client/profile',
    icon: 'person-outline',
  },
];

const BARBER_TABS: NavTabItem[] = [
  {
    label: 'Turnos',
    url: '/pro/queue',
    icon: 'people-outline',
    showAlertDot: true,
  },
  {
    label: 'Servicios',
    url: '/pro/services',
    icon: 'cut-outline',
  },
  {
    label: 'Conectar',
    url: '/connectivity',
    icon: 'bluetooth-outline',
  },
  {
    label: 'Mapa',
    url: '/location',
    icon: 'location-outline',
  },
  {
    label: 'Perfil Pro',
    url: '/pro/settings',
    icon: 'settings-outline',
  },
];

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    RouterLink,
    RouterLinkActive,
    IonApp,
    IonRouterOutlet,
    IonIcon,
    NetworkBannerComponent,
  ],
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.scss'],
})
export class AppComponent implements OnInit, OnDestroy {
  private platform = inject(Platform);
  private router = inject(Router);
  private ngZone = inject(NgZone);
  private toastCtrl = inject(ToastController);
  private actionSheetCtrl = inject(ActionSheetController);
  private modalCtrl = inject(ModalController);
  private alertCtrl = inject(AlertController);
  private network = inject(NetworkService);
  private connectivitySync = inject(ConnectivitySyncService);
  store = inject(BarbershopStoreService);

  currentUrl = signal<string>('/auth');
  showNavigation = computed(
    () => this.store.isReady() && this.store.isAuthenticated() && !this.currentUrl().startsWith('/auth')
  );
  navTabs = computed<NavTabItem[]>(() =>
    this.store.currentRole() === 'barber' ? BARBER_TABS : CLIENT_TABS
  );
  hasLiveCallAlert = computed(() =>
    this.store.currentRole() === 'client'
      ? this.store.clientCalledAppointment() !== null
      : this.store.barberWaitingQueue().length > 0
  );

  private routerSub?: Subscription;
  private platformBackSub?: Subscription;
  private capBackHandle?: PluginListenerHandle;
  private lastBackPressAt = 0;
  private lastHandledBackAt = 0;
  private exitToast?: HTMLIonToastElement;

  constructor() {
    addIcons({
      addCircleOutline,
      addOutline,
      alertCircleOutline,
      bluetoothOutline,
      calendarOutline,
      callOutline,
      checkmarkCircleOutline,
      checkmarkOutline,
      chevronForwardOutline,
      closeOutline,
      cloudDoneOutline,
      cloudOfflineOutline,
      compassOutline,
      createOutline,
      cutOutline,
      expandOutline,
      flagOutline,
      flashOutline,
      hardwareChipOutline,
      imageOutline,
      linkOutline,
      locateOutline,
      locationOutline,
      lockClosedOutline,
      logOutOutline,
      mailOutline,
      mapOutline,
      navigateOutline,
      notificationsOutline,
      peopleOutline,
      personOutline,
      phonePortraitOutline,
      playOutline,
      pulseOutline,
      radioOutline,
      refreshOutline,
      searchOutline,
      sendOutline,
      settingsOutline,
      shieldCheckmarkOutline,
      sparklesOutline,
      speedometerOutline,
      star,
      stopCircleOutline,
      storefrontOutline,
      swapHorizontalOutline,
      syncOutline,
      terminalOutline,
      timeOutline,
      trashOutline,
      unlinkOutline,
      warningOutline,
      wifiOutline,
    });
  }

  async ngOnInit(): Promise<void> {
    await this.network.initialize();
    this.currentUrl.set(this.router.url.split('?')[0] || '/auth');

    this.routerSub = this.router.events
      .pipe(filter((ev): ev is NavigationEnd => ev instanceof NavigationEnd))
      .subscribe((ev) => {
        this.currentUrl.set(ev.urlAfterRedirects.split('?')[0] || '/auth');
      });

    if (Capacitor.isNativePlatform()) {
      try {
        await StatusBar.setOverlaysWebView({ overlay: false });
        await StatusBar.setStyle({ style: Style.Dark });
        await StatusBar.setBackgroundColor({ color: '#101113' });
      } catch {
        // Algunos equipos no dejan cambiar el color de barra en caliente
      }

      this.capBackHandle = await App.addListener('backButton', () => {
        this.ngZone.run(() => {
          void this.handleBackNavigation();
        });
      });
    }

    this.platformBackSub = this.platform.backButton.subscribeWithPriority(20, () => {
      void this.handleBackNavigation();
    });
  }

  ngOnDestroy(): void {
    this.routerSub?.unsubscribe();
    this.platformBackSub?.unsubscribe();
    void this.capBackHandle?.remove();
  }

  private homeRouteForRole(): string {
    if (!this.store.isAuthenticated()) {
      return '/auth';
    }
    return this.store.currentRole() === 'barber' ? '/pro/queue' : '/client/home';
  }

  private async handleBackNavigation(): Promise<void> {
    const now = Date.now();
    if (now - this.lastHandledBackAt < 220) {
      return;
    }
    this.lastHandledBackAt = now;

    // Primero cerramos cualquier ventana flotante abierta
    const activeSheet = await this.actionSheetCtrl.getTop();
    if (activeSheet) {
      await activeSheet.dismiss();
      return;
    }
    const activeModal = await this.modalCtrl.getTop();
    if (activeModal) {
      await activeModal.dismiss();
      return;
    }
    const activeAlert = await this.alertCtrl.getTop();
    if (activeAlert) {
      await activeAlert.dismiss();
      return;
    }

    const path = this.router.url.split('?')[0] || '/auth';
    const isRootScreen =
      path === '/auth' || path === '/client/home' || path === '/pro/queue';
    if (!isRootScreen) {
      await this.router.navigateByUrl(this.homeRouteForRole(), { replaceUrl: true });
      return;
    }

    // Si estamos en la pantalla principal pedimos doble toque atrás para salir
    if (now - this.lastBackPressAt < 2200) {
      await this.exitToast?.dismiss();
      if (Capacitor.isNativePlatform()) {
        await App.exitApp();
      }
      return;
    }

    this.lastBackPressAt = now;
    await this.exitToast?.dismiss();
    this.exitToast = await this.toastCtrl.create({
      message: 'Presiona atrás de nuevo para salir',
      duration: 2000,
      position: 'bottom',
      color: 'dark',
    });
    await this.exitToast.present();
  }
}

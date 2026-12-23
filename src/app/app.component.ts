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
  arrowBackOutline,
  arrowForwardOutline,
  businessOutline,
  calendarOutline,
  callOutline,
  cameraOutline,
  carOutline,
  chatbubbleOutline,
  checkmarkCircleOutline,
  checkmarkOutline,
  chevronForwardOutline,
  closeOutline,
  cloudDoneOutline,
  cloudOfflineOutline,
  createOutline,
  cutOutline,
  ellipsisHorizontalOutline,
  flashOutline,
  imageOutline,
  locateOutline,
  locationOutline,
  lockClosedOutline,
  logOutOutline,
  mailOutline,
  mapOutline,
  navigateOutline,
  notificationsOutline,
  peopleOutline,
  personAddOutline,
  personOutline,
  playOutline,
  radioButtonOnOutline,
  refreshOutline,
  ribbonOutline,
  searchOutline,
  sendOutline,
  settingsOutline,
  shieldCheckmarkOutline,
  sparklesOutline,
  star,
  starOutline,
  storefrontOutline,
  syncOutline,
  timeOutline,
  trashOutline,
  walkOutline,
  warningOutline,
} from 'ionicons/icons';
import { Subscription, filter } from 'rxjs';
import { BarbershopStoreService } from './core/services/barbershop-store.service';
import { ChatService } from './core/services/chat.service';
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
    label: 'Mi Turno',
    url: '/client/home',
    icon: 'calendar-outline',
    showAlertDot: true,
  },
  {
    label: 'Llegada',
    url: '/client/arrival',
    icon: 'map-outline',
  },
];

const BARBER_FREE_TABS: NavTabItem[] = [
  {
    label: 'Agenda',
    url: '/pro/queue',
    icon: 'calendar-outline',
    showAlertDot: true,
  },
  {
    label: 'Mis Cortes',
    url: '/pro/services',
    icon: 'cut-outline',
  },
];

const SHOP_OWNER_TABS: NavTabItem[] = [
  {
    label: 'Agenda',
    url: '/pro/queue',
    icon: 'calendar-outline',
    showAlertDot: true,
  },
  {
    label: 'Negocio',
    url: '/pro/manage',
    icon: 'storefront-outline',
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
  private chat = inject(ChatService);
  store = inject(BarbershopStoreService);

  currentUrl = signal<string>('/auth');
  showNavigation = computed(() => {
    const url = this.currentUrl();
    if (!this.store.isReady() || !this.store.isAuthenticated() || url.startsWith('/auth')) {
      return false;
    }
    return url !== '/client/profile' && url !== '/pro/settings';
  });

  navTabs = computed<NavTabItem[]>(() => {
    const role = this.store.currentRole();
    if (role === 'shop_owner') {
      return SHOP_OWNER_TABS;
    }
    if (role === 'barber') {
      return BARBER_FREE_TABS;
    }
    return CLIENT_TABS;
  });

  hasLiveCallAlert = computed(() => {
    const role = this.store.currentRole();
    if (role === 'client') {
      const active = this.store.clientActiveAppointment();
      const unread = active ? this.chat.unreadCount(active.id, 'client') : 0;
      return this.store.clientCalledAppointment() !== null || unread > 0;
    }
    const queueIds = this.store.barberWaitingQueue().map((a) => a.id);
    const unread = this.chat.totalUnreadForRole(queueIds, role);
    return queueIds.length > 0 || unread > 0;
  });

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
      arrowBackOutline,
      arrowForwardOutline,
      businessOutline,
      calendarOutline,
      callOutline,
      cameraOutline,
      carOutline,
      chatbubbleOutline,
      checkmarkCircleOutline,
      checkmarkOutline,
      chevronForwardOutline,
      closeOutline,
      cloudDoneOutline,
      cloudOfflineOutline,
      createOutline,
      cutOutline,
      ellipsisHorizontalOutline,
      flashOutline,
      imageOutline,
      locateOutline,
      locationOutline,
      lockClosedOutline,
      logOutOutline,
      mailOutline,
      mapOutline,
      navigateOutline,
      notificationsOutline,
      peopleOutline,
      personAddOutline,
      personOutline,
      playOutline,
      radioButtonOnOutline,
      refreshOutline,
      ribbonOutline,
      searchOutline,
      sendOutline,
      settingsOutline,
      shieldCheckmarkOutline,
      sparklesOutline,
      star,
      starOutline,
      storefrontOutline,
      syncOutline,
      timeOutline,
      trashOutline,
      walkOutline,
      warningOutline,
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
        // Ignore on devices that disallow dynamic status bar updates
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
    return this.store.isProUser() ? '/pro/queue' : '/client/home';
  }

  private async handleBackNavigation(): Promise<void> {
    const now = Date.now();
    if (now - this.lastHandledBackAt < 220) {
      return;
    }
    this.lastHandledBackAt = now;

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
    const isRootScreen = path === '/auth' || path === '/client/home' || path === '/pro/queue';
    if (!isRootScreen) {
      await this.router.navigateByUrl(this.homeRouteForRole(), { replaceUrl: true });
      return;
    }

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

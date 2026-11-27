import { Component, NgZone, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { App } from '@capacitor/app';
import { Capacitor, PluginListenerHandle } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';
import {
  ActionSheetController,
  AlertController,
  IonApp,
  IonButton,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
  IonMenu,
  IonMenuToggle,
  IonRouterOutlet,
  IonSplitPane,
  IonToolbar,
  MenuController,
  ModalController,
  Platform,
  ToastController,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  addCircleOutline,
  addOutline,
  calendarOutline,
  callOutline,
  checkmarkCircleOutline,
  checkmarkOutline,
  chevronForwardOutline,
  closeOutline,
  createOutline,
  cutOutline,
  expandOutline,
  flashOutline,
  imageOutline,
  locationOutline,
  lockClosedOutline,
  logOutOutline,
  mailOutline,
  menuOutline,
  notificationsOutline,
  peopleOutline,
  personOutline,
  refreshOutline,
  searchOutline,
  settingsOutline,
  shieldCheckmarkOutline,
  sparklesOutline,
  star,
  storefrontOutline,
  swapHorizontalOutline,
  timeOutline,
  trashOutline,
} from 'ionicons/icons';
import { Subscription, filter } from 'rxjs';
import { UserAccount } from './core/models/barber.model';
import { BarbershopStoreService } from './core/services/barbershop-store.service';

interface NavTabItem {
  label: string;
  subtitle: string;
  url: string;
  icon: string;
  showAlertDot?: boolean;
}

const CLIENT_TABS: NavTabItem[] = [
  {
    label: 'Mi turno',
    subtitle: 'Estado de tu cita en vivo',
    url: '/client/home',
    icon: 'calendar-outline',
    showAlertDot: true,
  },
  {
    label: 'Agendar',
    subtitle: 'Barberos y servicios reales',
    url: '/client/book',
    icon: 'add-circle-outline',
  },
  {
    label: 'Perfil',
    subtitle: 'Tus datos personales',
    url: '/client/profile',
    icon: 'person-outline',
  },
];

const BARBER_TABS: NavTabItem[] = [
  {
    label: 'Turnos',
    subtitle: 'Clientes en espera y silla',
    url: '/pro/queue',
    icon: 'people-outline',
    showAlertDot: true,
  },
  {
    label: 'Servicios',
    subtitle: 'Catálogo y precios en RD$',
    url: '/pro/services',
    icon: 'cut-outline',
  },
  {
    label: 'Perfil Pro',
    subtitle: 'Datos de tu barbería',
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
    IonSplitPane,
    IonMenu,
    IonHeader,
    IonToolbar,
    IonContent,
    IonList,
    IonListHeader,
    IonMenuToggle,
    IonItem,
    IonLabel,
    IonButton,
    IonRouterOutlet,
    IonIcon,
  ],
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.scss'],
})
export class AppComponent implements OnInit, OnDestroy {
  private menuCtrl = inject(MenuController);
  private platform = inject(Platform);
  private router = inject(Router);
  private ngZone = inject(NgZone);
  private toastCtrl = inject(ToastController);
  private actionSheetCtrl = inject(ActionSheetController);
  private modalCtrl = inject(ModalController);
  private alertCtrl = inject(AlertController);
  store = inject(BarbershopStoreService);

  currentUrl = signal<string>('/auth');
  showNavigation = computed(
    () => this.store.isAuthenticated() && !this.currentUrl().startsWith('/auth')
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
      calendarOutline,
      callOutline,
      checkmarkCircleOutline,
      checkmarkOutline,
      chevronForwardOutline,
      closeOutline,
      createOutline,
      cutOutline,
      expandOutline,
      flashOutline,
      imageOutline,
      locationOutline,
      lockClosedOutline,
      logOutOutline,
      mailOutline,
      menuOutline,
      notificationsOutline,
      peopleOutline,
      personOutline,
      refreshOutline,
      searchOutline,
      settingsOutline,
      shieldCheckmarkOutline,
      sparklesOutline,
      star,
      storefrontOutline,
      swapHorizontalOutline,
      timeOutline,
      trashOutline,
    });
  }

  async ngOnInit(): Promise<void> {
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

  async switchAccountFromMenu(account: UserAccount): Promise<void> {
    const logged = this.store.loginAsAccount(account.id);
    await this.menuCtrl.close('main-menu');
    if (!logged) {
      return;
    }
    await this.router.navigateByUrl(logged.role === 'barber' ? '/pro/queue' : '/client/home', {
      replaceUrl: true,
    });
  }

  async logoutFromMenu(): Promise<void> {
    this.store.logout();
    await this.menuCtrl.close('main-menu');
    await this.router.navigateByUrl('/auth', { replaceUrl: true });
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

    if (await this.menuCtrl.isOpen('main-menu')) {
      await this.menuCtrl.close('main-menu');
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

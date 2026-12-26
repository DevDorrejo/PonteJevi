import { Component, NgZone, OnDestroy, OnInit, ViewChild, computed, effect, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { App } from '@capacitor/app';
import { Capacitor, PluginListenerHandle } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';
import {
  ActionSheetController,
  AlertController,
  IonApp,
  IonIcon,
  IonModal,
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
  bagHandleOutline,
  banOutline,
  barChartOutline,
  bugOutline,
  businessOutline,
  calendarOutline,
  callOutline,
  cameraOutline,
  carOutline,
  cardOutline,
  cashOutline,
  chatbubbleOutline,
  checkmarkCircleOutline,
  checkmarkDoneOutline,
  checkmarkOutline,
  chevronBackOutline,
  chevronDownOutline,
  chevronForwardOutline,
  closeOutline,
  cloudDoneOutline,
  cloudOfflineOutline,
  compassOutline,
  constructOutline,
  copyOutline,
  createOutline,
  cubeOutline,
  cutOutline,
  documentTextOutline,
  downloadOutline,
  ellipsisHorizontalOutline,
  eyeOffOutline,
  eyeOutline,
  flashOutline,
  folderOpenOutline,
  helpBuoyOutline,
  homeOutline,
  imageOutline,
  imagesOutline,
  keyOutline,
  layersOutline,
  locateOutline,
  locationOutline,
  lockClosedOutline,
  logOutOutline,
  logoApple,
  logoGoogle,
  logoWhatsapp,
  mailOutline,
  mapOutline,
  megaphoneOutline,
  navigateOutline,
  notificationsOutline,
  openOutline,
  pauseCircleOutline,
  peopleOutline,
  personAddOutline,
  personOutline,
  playOutline,
  pricetagOutline,
  pulseOutline,
  qrCodeOutline,
  radioButtonOnOutline,
  receiptOutline,
  refreshOutline,
  ribbonOutline,
  searchOutline,
  sendOutline,
  serverOutline,
  settingsOutline,
  shareSocialOutline,
  shieldCheckmarkOutline,
  sparklesOutline,
  star,
  starOutline,
  storefrontOutline,
  swapHorizontalOutline,
  syncOutline,
  timeOutline,
  trashOutline,
  trophyOutline,
  tvOutline,
  walkOutline,
  walletOutline,
  warningOutline,
} from 'ionicons/icons';
import { Subscription, filter } from 'rxjs';
import { parseBookingDeepLink } from './core/models/qr.model';
import { AppConfigService } from './core/services/app-config.service';
import { AppToastService } from './core/services/app-toast.service';
import { BarbershopStoreService } from './core/services/barbershop-store.service';
import { ChatService } from './core/services/chat.service';
import { GeolocationService } from './core/services/geolocation.service';
import { RouteSyncService } from './core/services/route-sync.service';
import { MobilePushService } from './core/services/mobile-push.service';
import { NativeNotificationService } from './core/services/native-notification.service';
import { NetworkService } from './core/services/network.service';
import { SubscriptionService } from './core/services/subscription.service';
import { SupabaseService } from './core/services/supabase.service';
import { TelemetryService } from './core/services/telemetry.service';
import { PjSelectOverlayComponent } from './shared/components/pj-select-overlay/pj-select-overlay.component';
import { SuperAdminModeCardComponent } from './shared/components/super-admin-mode-card/super-admin-mode-card.component';

interface NavItem {
  label: string;
  url: string;
  icon: string;
  showAlertDot?: boolean;
  tabletOnly?: boolean;
}

const CLIENT_TABS: NavItem[] = [
  { label: 'Inicio', url: '/client/home', icon: 'home-outline', showAlertDot: true },
  { label: 'Perfil', url: '/client/profile', icon: 'person-outline' },
];

const BARBER_TABS: NavItem[] = [
  { label: 'Agenda', url: '/pro/queue', icon: 'calendar-outline', showAlertDot: true },
  { label: 'Mis Cortes', url: '/pro/services', icon: 'cut-outline' },
  { label: 'Tienda', url: '/pro/store', icon: 'bag-handle-outline' },
  { label: 'Clientes', url: '/pro/clients', icon: 'people-outline' },
  { label: 'Historial', url: '/pro/history', icon: 'bar-chart-outline' },
  { label: 'Perfil', url: '/pro/settings', icon: 'person-outline', tabletOnly: true },
];

const SHOP_TABS: NavItem[] = [
  { label: 'Agenda', url: '/pro/queue', icon: 'calendar-outline', showAlertDot: true },
  { label: 'Negocio', url: '/pro/manage', icon: 'storefront-outline' },
  { label: 'Tienda', url: '/pro/store', icon: 'bag-handle-outline' },
  { label: 'Clientes', url: '/pro/clients', icon: 'people-outline' },
  { label: 'Historial', url: '/pro/history', icon: 'bar-chart-outline' },
  { label: 'Perfil', url: '/pro/settings', icon: 'person-outline', tabletOnly: true },
];

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    RouterLink,
    RouterLinkActive,
    IonApp,
    IonModal,
    IonRouterOutlet,
    IonIcon,
    PjSelectOverlayComponent,
    SuperAdminModeCardComponent,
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
  private supabase = inject(SupabaseService);
  private chat = inject(ChatService);
  private nativeNotify = inject(NativeNotificationService);
  private push = inject(MobilePushService);
  private geo = inject(GeolocationService);
  private routeSync = inject(RouteSyncService);
  private appToast = inject(AppToastService);
  private telemetry = inject(TelemetryService);
  appConfig = inject(AppConfigService);
  store = inject(BarbershopStoreService);
  private subscription = inject(SubscriptionService);

  currentUrl = signal<string>('/auth');
  isAdminSwitcherOpen = signal(false);

  isAccountBlocked = computed(() => {
    const user = this.store.currentUser();
    if (!user || user.isSuperAdmin) return false;
    return user.accountStatus === 'suspended' || user.accountStatus === 'banned';
  });

  superAdminModeLabel = computed(() => {
    const role = this.store.currentRole();
    if (role === 'shop_owner') return this.store.ownerVerticalCopy().manageTitle;
    if (role === 'barber') return this.store.ownerVerticalCopy().specialistNoun;
    return 'Cliente';
  });

  showShellNav = computed(() => {
    const url = this.currentUrl();
    return (
      this.store.isReady() &&
      this.store.isAuthenticated() &&
      !url.startsWith('/auth') &&
      !url.startsWith('/admin')
    );
  });

  bottomTabs = computed<NavItem[]>(() => {
    const role = this.store.currentRole();
    const hasStore = this.store.currentPlanDefinition().hasStore;
    const vCopy = this.store.ownerVerticalCopy();
    if (this.store.isStaffMember()) {
      return [
        { label: 'Agenda', url: '/pro/queue', icon: 'calendar-outline', showAlertDot: true },
        { label: 'Mis ingresos', url: '/pro/history', icon: 'bar-chart-outline' },
        { label: 'Perfil', url: '/pro/settings', icon: 'person-outline' },
      ];
    }
    if (role === 'shop_owner') {
      const list = SHOP_TABS.map((t) =>
        t.url === '/pro/manage' ? { ...t, label: vCopy.manageTitle } : t
      );
      return hasStore ? list : list.filter((t) => t.url !== '/pro/store');
    }
    if (role === 'barber') {
      const list = BARBER_TABS.map((t) =>
        t.url === '/pro/services' ? { ...t, label: vCopy.servicesTitle } : t
      );
      return hasStore ? list : list.filter((t) => t.url !== '/pro/store');
    }
    return CLIENT_TABS;
  });

  pendingStoreOrdersCount = computed<number>(() =>
    this.store.isProUser() ? this.store.ownerPendingStoreOrdersCount() : 0
  );

  unreadNotificationCount = computed<number>(() => {
    const role = this.store.currentRole();
    if (role === 'client') {
      const active = this.store.clientActiveAppointment();
      return active ? this.chat.unreadCount(active.id, 'client') : 0;
    }
    const queueIds = this.store.barberWaitingQueue().map((a) => a.id);
    return this.chat.totalUnreadForRole(queueIds, role);
  });

  hasLiveCallAlert = computed(() => {
    if (this.store.currentRole() === 'client') {
      return this.store.clientCalledAppointment() !== null || this.unreadNotificationCount() > 0;
    }
    return this.store.barberWaitingQueue().length > 0 || this.unreadNotificationCount() > 0;
  });

  private routerSub?: Subscription;
  private platformBackSub?: Subscription;
  private selectBackSub?: Subscription;
  private capBackHandle?: PluginListenerHandle;
  private capUrlHandle?: PluginListenerHandle;
  private capStateHandle?: PluginListenerHandle;
  private visibilityChange = () => this.setForeground(!document.hidden);
  private pushAppointment = signal<string | null>(null);
  private lastBackPressAt = 0;
  private lastHandledBackAt = 0;
  private lastSelectBackAt = 0;
  private lastHandledTurnSeq = 0;
  private lastNotifiedMsgId: string | null = null;
  private initializedMsgWatch = false;
  private exitToast?: HTMLIonToastElement;
  @ViewChild(PjSelectOverlayComponent) private selectOverlay?: PjSelectOverlayComponent;
  private focusScrollTimers: Array<ReturnType<typeof setTimeout>> = [];
  private readonly nonTextInputTypes = new Set([
    'button',
    'submit',
    'reset',
    'checkbox',
    'radio',
    'file',
    'range',
    'color',
    'hidden',
  ]);

  private readonly onFocusIn = (ev: FocusEvent): void => {
    if (this.isTextEntryElement(ev.target)) {
      this.scrollFocusedFieldIntoView(ev.target);
    }
  };

  private readonly onKeyboardChange = (ev: Event): void => {
    const detail = (ev as CustomEvent<{ visible?: boolean }>).detail;
    if (detail?.visible && this.isTextEntryElement(document.activeElement)) {
      this.scrollFocusedFieldIntoView(document.activeElement);
    }
  };

  private readonly onViewportResize = (): void => {
    if (this.isTextEntryElement(document.activeElement)) {
      this.scrollFocusedFieldIntoView(document.activeElement);
    }
  };

  constructor() {
    addIcons({
      addCircleOutline,
      addOutline,
      alertCircleOutline,
      arrowBackOutline,
      arrowForwardOutline,
      bagHandleOutline,
      banOutline,
      barChartOutline,
      bugOutline,
      businessOutline,
      calendarOutline,
      callOutline,
      cameraOutline,
      carOutline,
      cardOutline,
      cashOutline,
      chatbubbleOutline,
      checkmarkCircleOutline,
      checkmarkDoneOutline,
      checkmarkOutline,
      chevronBackOutline,
      chevronDownOutline,
      chevronForwardOutline,
      closeOutline,
      cloudDoneOutline,
      cloudOfflineOutline,
      compassOutline,
      constructOutline,
      copyOutline,
      createOutline,
      cubeOutline,
      cutOutline,
      documentTextOutline,
      downloadOutline,
      ellipsisHorizontalOutline,
      eyeOffOutline,
      eyeOutline,
      flashOutline,
      folderOpenOutline,
      helpBuoyOutline,
      homeOutline,
      imageOutline,
      imagesOutline,
      keyOutline,
      layersOutline,
      locateOutline,
      locationOutline,
      lockClosedOutline,
      logOutOutline,
      logoApple,
      logoGoogle,
      logoWhatsapp,
      mailOutline,
      mapOutline,
      megaphoneOutline,
      navigateOutline,
      notificationsOutline,
      openOutline,
      pauseCircleOutline,
      peopleOutline,
      personAddOutline,
      personOutline,
      playOutline,
      pricetagOutline,
      pulseOutline,
      qrCodeOutline,
      radioButtonOnOutline,
      receiptOutline,
      refreshOutline,
      ribbonOutline,
      searchOutline,
      sendOutline,
      serverOutline,
      settingsOutline,
      shareSocialOutline,
      shieldCheckmarkOutline,
      sparklesOutline,
      star,
      starOutline,
      storefrontOutline,
      swapHorizontalOutline,
      syncOutline,
      timeOutline,
      trashOutline,
      trophyOutline,
      tvOutline,
      walkOutline,
      walletOutline,
      warningOutline,
    });

    effect(() => {
      const id = this.pushAppointment();
      if (id && this.store.isReady() && this.store.isAuthenticated()) {
        this.pushAppointment.set(null);
        void this.router.navigate(['/turno', id]);
      }
    });

    effect(() => {
      if (this.currentUrl() === '/pro/queue' && this.push.available() && this.store.isAuthenticated()) {
        void this.push.requestInContext();
      }
    });

    // Live turn call / in-service notification for clients
    effect(() => {
      const tr = this.store.lastTurnTransition();
      if (!tr || tr.seq <= this.lastHandledTurnSeq) {
        return;
      }
      this.lastHandledTurnSeq = tr.seq;
      if (this.store.currentRole() !== 'client') {
        return;
      }
      if (tr.status === 'called') {
        void this.showLiveNotice(
          `¡Te llamaron! ${tr.barberName} te espera en ${tr.chairCode}.`,
          'Ver',
          '/client/home',
          4500,
          '¡Es tu turno!'
        );
      } else if (tr.status === 'in_service') {
        void this.showLiveNotice(
          `Tu turno comenzó en ${tr.chairCode}.`,
          'Ver',
          '/client/home',
          2800,
          'En silla'
        );
      }
    });

    // Live incoming chat notification when user is on another tab
    effect(() => {
      if (!this.store.isReady()) {
        return;
      }
      const msgs = this.store.messages();
      const latest = msgs[msgs.length - 1] ?? null;
      if (!this.initializedMsgWatch) {
        this.initializedMsgWatch = true;
        this.lastNotifiedMsgId = latest?.id ?? null;
        return;
      }
      if (!latest || latest.id === this.lastNotifiedMsgId) {
        return;
      }
      this.lastNotifiedMsgId = latest.id;

      const user = this.store.currentUser();
      if (!user || latest.senderId === user.id) {
        return;
      }

      const role = this.store.currentRole();
      const targetRoute = role === 'client' ? '/client/home' : '/pro/queue';
      const url = this.currentUrl();
      if (url === targetRoute) {
        return;
      }

      const preview = latest.body.length > 70 ? `${latest.body.slice(0, 70)}…` : latest.body;
      void this.showLiveNotice(
        `${latest.senderName}: ${preview}`,
        'Abrir',
        targetRoute,
        3800,
        'Nuevo mensaje'
      );
    });

    // Reconcile server-backed subscription state & super-admin pending badge
    effect(() => {
      if (!this.store.isReady() || !this.store.isAuthenticated()) {
        return;
      }
      if (this.store.isProUser()) {
        void this.subscription.loadMySubscription();
      }
      if (this.store.isSuperAdmin()) {
        void this.subscription.loadAdminPendingCount();
      }
    });
  }

  async ngOnInit(): Promise<void> {
    this.telemetry.attachGlobalListeners();
    await this.network.initialize();
    void this.appConfig.initialize();
    this.currentUrl.set(this.router.url.split('?')[0] || '/auth');

    this.routerSub = this.router.events
      .pipe(filter((ev): ev is NavigationEnd => ev instanceof NavigationEnd))
      .subscribe((ev) => {
        this.currentUrl.set(ev.urlAfterRedirects.split('?')[0] || '/auth');
      });

    if (Capacitor.isNativePlatform()) {
      this.capStateHandle = await App.addListener('appStateChange', ({ isActive }) => {
        this.ngZone.run(() => this.setForeground(isActive));
      });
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

      this.capUrlHandle = await App.addListener('appUrlOpen', ({ url }) => {
        this.ngZone.run(() => {
          void this.handleIncomingDeepLink(url);
        });
      });

      try {
        const launch = await App.getLaunchUrl();
        if (launch?.url) {
          void this.handleIncomingDeepLink(launch.url);
        }
      } catch {
        // Ignore launch URL lookup errors
      }
    }

    if (!Capacitor.isNativePlatform()) document.addEventListener('visibilitychange', this.visibilityChange);
    this.platformBackSub = this.platform.backButton.subscribeWithPriority(20, () => {
      void this.handleBackNavigation();
    });
    this.selectBackSub = this.platform.backButton.subscribeWithPriority(110, (processNext) => {
      const now = Date.now();
      // The native listener may have closed the select before Ionic receives the same press.
      if (!this.closeSelectForBack(now) && now - this.lastSelectBackAt >= 220) {
        processNext();
      }
    });

    document.addEventListener('focusin', this.onFocusIn, true);
    window.addEventListener('pj-keyboard-change', this.onKeyboardChange);
    window.visualViewport?.addEventListener('resize', this.onViewportResize);
  }

  async signOutBlockedAccount(): Promise<void> {
    await this.supabase.client?.auth.signOut().catch(() => null);
    this.store.logout();
    await this.router.navigateByUrl('/auth', { replaceUrl: true });
  }

  openAndroidUpdateUrl(): void {
    const url = this.appConfig.config().androidUpdateUrl || 'https://pontejevi.com';
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  private setForeground(active: boolean): void {
    this.push.foreground.set(active);
    this.store.setForeground(active);
    this.chat.setForeground(active);
    this.appConfig.setForeground(active);
    this.subscription.setForeground(active);
    if (!active) {
      void this.geo.stopTracking();
      this.routeSync.cancelPendingRoute();
    }
  }

  private async showLiveNotice(
    message: string,
    actionLabel: string,
    targetRoute: string,
    duration = 3800,
    title = 'Ponte Jevi'
  ): Promise<void> {
    if (!this.push.registered() && !this.push.foreground()) void this.nativeNotify.notify(title, message);
    const toast = await this.toastCtrl.create({
      message,
      duration,
      position: 'top',
      color: 'dark',
      buttons: [
        {
          text: actionLabel,
          handler: () => {
            void this.router.navigateByUrl(targetRoute);
          },
        },
      ],
    });
    await toast.present();
  }

  ngOnDestroy(): void {
    this.routerSub?.unsubscribe();
    this.platformBackSub?.unsubscribe();
    this.selectBackSub?.unsubscribe();
    void this.capBackHandle?.remove();
    void this.capUrlHandle?.remove();
    void this.capStateHandle?.remove();
    document.removeEventListener('visibilitychange', this.visibilityChange);
    document.removeEventListener('focusin', this.onFocusIn, true);
    window.removeEventListener('pj-keyboard-change', this.onKeyboardChange);
    window.visualViewport?.removeEventListener('resize', this.onViewportResize);
    this.clearFocusScrollTimers();
  }

  private isTextEntryElement(target: EventTarget | null): target is HTMLElement {
    if (!(target instanceof HTMLElement)) return false;
    if (target.tagName === 'TEXTAREA') return true;
    if (target.getAttribute('contenteditable') === 'true') return true;
    if (target.tagName === 'INPUT') {
      const type = ((target as HTMLInputElement).type || 'text').toLowerCase();
      return !this.nonTextInputTypes.has(type);
    }
    return false;
  }

  private scrollFocusedFieldIntoView(el: HTMLElement): void {
    this.clearFocusScrollTimers();
    const block: ScrollLogicalPosition = el.closest('.pj-chat-composer') ? 'nearest' : 'center';
    const run = () => {
      if (document.activeElement === el && el.isConnected) {
        el.scrollIntoView({ behavior: 'smooth', block, inline: 'nearest' });
      }
    };
    this.focusScrollTimers.push(setTimeout(run, 60), setTimeout(run, 240));
  }

  private clearFocusScrollTimers(): void {
    for (const timer of this.focusScrollTimers) {
      clearTimeout(timer);
    }
    this.focusScrollTimers = [];
  }

  private async handleIncomingDeepLink(rawUrl: string): Promise<void> {
    const appointmentLink = /^pontejevi:\/\/turno\/([0-9a-f-]{36})(?:\?.*)?$/i.exec(rawUrl);
    if (appointmentLink) {
      this.pushAppointment.set(appointmentLink[1]);
      return;
    }
    const orderLink = /^pontejevi:\/\/pedido\/([0-9a-f-]{36})(?:\?.*)?$/i.exec(rawUrl);
    if (orderLink) {
      const role = this.store.currentUser()?.role;
      if (role === 'barber' || role === 'shop_owner') {
        await this.router.navigate(['/pro/store'], { queryParams: { tab: 'orders' } });
      } else {
        await this.router.navigate(['/client/home']);
      }
      return;
    }
    // Handle Supabase Google OAuth PKCE callback on Android
    if (/^pontejevi:\/\/auth-callback/i.test(rawUrl)) {
      try {
        const parsedUrl = new URL(rawUrl);
        const code = parsedUrl.searchParams.get('code');
        const hashParams = new URLSearchParams(
          parsedUrl.hash.startsWith('#') ? parsedUrl.hash.slice(1) : parsedUrl.hash
        );
        const accessToken = hashParams.get('access_token');
        const refreshToken = hashParams.get('refresh_token');

        const isRecovery =
          parsedUrl.searchParams.get('type') === 'recovery' ||
          hashParams.get('type') === 'recovery';
        const tokenHash =
          parsedUrl.searchParams.get('token_hash') || hashParams.get('token_hash');

        if (isRecovery && tokenHash) {
          await this.router.navigate(['/auth/recovery'], {
            queryParams: { token_hash: tokenHash, type: 'recovery' },
            replaceUrl: true,
          });
          return;
        }

        if (code && this.supabase.client) {
          const { error } = await this.supabase.client.auth.exchangeCodeForSession(code);
          if (error) {
            await this.appToast.show('No se pudo completar el inicio de sesión');
            return;
          }
        } else if (accessToken && refreshToken && this.supabase.client) {
          const { error } = await this.supabase.client.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
          if (error) {
            await this.appToast.show('No se pudo completar el inicio de sesión');
            return;
          }
        }

        if (isRecovery) {
          await this.router.navigate(['/auth/recovery'], {
            state: { recoveryVerified: Boolean(code || (accessToken && refreshToken)) },
            replaceUrl: true,
          });
          return;
        }

        await this.store.syncFromCloud();
        if (this.store.isAuthenticated()) {
          await this.router.navigateByUrl(this.homeRouteForRole(), { replaceUrl: true });
        } else {
          // Brand-new user: route to /auth so onAuthStateChange opens Step 1 onboarding.
          await this.router.navigateByUrl('/auth', { replaceUrl: true });
        }
      } catch {
        await this.appToast.show('No se pudo completar el inicio de sesión');
      }
      return;
    }

    const parsed = parseBookingDeepLink(rawUrl);
    if (!parsed) return;

    if (!this.store.isAuthenticated()) {
      this.store.setPendingDeepLink(parsed);
      await this.appToast.show('Inicia sesión para agendar con este barbero');
      await this.router.navigateByUrl('/auth', { replaceUrl: true });
      return;
    }

    if (this.store.isProUser()) {
      const barber = this.store.getBarberById(parsed.barberId);
      await this.appToast.show(
        barber
          ? `Enlace QR válido para ${barber.name} (${barber.shopName})`
          : 'Enlace QR de reserva recibido'
      );
      return;
    }

    await this.router.navigate(['/client/home'], {
      queryParams: {
        bookBarberId: parsed.barberId,
        trusted: parsed.trusted ? '1' : null,
        checkin: parsed.checkin ? '1' : null,
      },
      replaceUrl: false,
    });
  }

  private homeRouteForRole(): string {
    if (!this.store.isAuthenticated()) return '/auth';
    return this.store.isProUser() ? '/pro/queue' : '/client/home';
  }

  private async handleBackNavigation(): Promise<void> {
    const now = Date.now();
    if (now - this.lastHandledBackAt < 220) return;
    if (this.closeSelectForBack(now)) return;
    this.lastHandledBackAt = now;

    const activeSheet = await this.actionSheetCtrl.getTop();
    if (activeSheet) { await activeSheet.dismiss(); return; }
    const activeModal = await this.modalCtrl.getTop();
    if (activeModal) { await activeModal.dismiss(); return; }
    const activeAlert = await this.alertCtrl.getTop();
    if (activeAlert) { await activeAlert.dismiss(); return; }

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

  private closeSelectForBack(now: number): boolean {
    if (!this.selectOverlay?.isOpen()) return false;
    this.selectOverlay.close();
    this.lastSelectBackAt = now;
    this.lastHandledBackAt = now;
    return true;
  }
}

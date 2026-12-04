import { Component, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import {
  IonButton,
  IonCard,
  IonCardContent,
  IonChip,
  IonContent,
  IonFab,
  IonFabButton,
  IonHeader,
  IonIcon,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonModal,
  IonRefresher,
  IonRefresherContent,
  IonTitle,
  IonToolbar,
  ToastController,
} from '@ionic/angular/standalone';
import { BarberKind, BarberProfile, ServiceItem } from '../../core/models/barber.model';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { NetworkService } from '../../core/services/network.service';
import { PinchZoomDirective } from '../../shared/directives/pinch-zoom.directive';

const DEFAULT_GUIDE_IMG = 'assets/brand/guia-degradado.svg';

@Component({
  selector: 'app-client-book',
  standalone: true,
  imports: [
    FormsModule,
    PinchZoomDirective,
    IonButton,
    IonCard,
    IonCardContent,
    IonChip,
    IonContent,
    IonFab,
    IonFabButton,
    IonHeader,
    IonIcon,
    IonInput,
    IonItem,
    IonLabel,
    IonList,
    IonModal,
    IonRefresher,
    IonRefresherContent,
    IonTitle,
    IonToolbar,
  ],
  templateUrl: './client-book.page.html',
  styleUrls: ['./client-book.page.scss'],
})
export class ClientBookPage implements OnInit {
  @ViewChild('guideZoom') guideZoom?: PinchZoomDirective;

  store = inject(BarbershopStoreService);
  private network = inject(NetworkService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private toastCtrl = inject(ToastController);

  kindFilter = signal<'all' | BarberKind>('all');
  searchTerm = signal<string>('');
  selectedBarberId = signal<string>('');
  selectedServiceId = signal<string>('');
  selectedDayId = signal<string>(this.store.daySlots[0].id);
  selectedTime = signal<string>(this.store.daySlots[0].timeSlots[1]);

  referenceImage = signal<string>(DEFAULT_GUIDE_IMG);
  referenceLabel = signal<string>('Guía técnica de degradado (local)');
  isGuideModalOpen = signal<boolean>(false);
  currentZoom = signal<number>(1);

  bookingNotes = '';

  filteredBarbers = computed(() =>
    this.store.filterBarbers(this.kindFilter(), this.searchTerm())
  );

  selectedBarber = computed<BarberProfile | null>(
    () =>
      this.store.barbers().find((b) => b.id === this.selectedBarberId()) ??
      this.store.barbers()[0] ??
      null
  );

  activeServices = computed<ServiceItem[]>(() =>
    (this.selectedBarber()?.services ?? []).filter((s) => s.active)
  );

  selectedService = computed<ServiceItem | null>(() => {
    const services = this.activeServices();
    return services.find((s) => s.id === this.selectedServiceId()) ?? services[0] ?? null;
  });

  activeDaySlot = computed(
    () =>
      this.store.daySlots.find((d) => d.id === this.selectedDayId()) ??
      this.store.daySlots[0]
  );

  ngOnInit(): void {
    this.syncDefaults();
  }

  ionViewWillEnter(): void {
    this.syncDefaults();
  }

  private syncDefaults(): void {
    const preselect = this.route.snapshot.queryParamMap.get('barberId');
    const available = this.store.barbers();
    if (preselect && available.some((b) => b.id === preselect)) {
      this.selectBarber(preselect);
    } else if (!available.some((b) => b.id === this.selectedBarberId()) && available[0]) {
      this.selectBarber(available[0].id);
    }

    const habitualNote = this.store.currentUser()?.preferredCutNote;
    if (!this.bookingNotes && habitualNote) {
      this.bookingNotes = habitualNote;
    }
  }

  handleRefresh(event: CustomEvent): void {
    this.store.refreshFromStorage();
    setTimeout(async () => {
      (event.target as HTMLIonRefresherElement).complete();
      const toast = await this.toastCtrl.create({
        message: 'Barberos y servicios actualizados',
        duration: 1400,
        position: 'bottom',
        color: 'dark',
      });
      await toast.present();
    }, 350);
  }

  setKindFilter(kind: 'all' | BarberKind): void {
    this.kindFilter.set(kind);
  }

  onSearchChange(value: string): void {
    this.searchTerm.set(value);
  }

  selectBarber(barberId: string): void {
    this.selectedBarberId.set(barberId);
    const barber = this.store.barbers().find((b) => b.id === barberId);
    const firstActive = barber?.services.find((s) => s.active);
    this.selectedServiceId.set(firstActive?.id ?? '');
  }

  selectService(serviceId: string): void {
    this.selectedServiceId.set(serviceId);
  }

  selectDay(dayId: string): void {
    this.selectedDayId.set(dayId);
    const day = this.store.daySlots.find((d) => d.id === dayId);
    if (day && day.timeSlots.length > 0) {
      this.selectedTime.set(day.timeSlots[0]);
    }
  }

  selectTime(timeSlot: string): void {
    this.selectedTime.set(timeSlot);
  }

  useDefaultGuide(): void {
    this.referenceImage.set(DEFAULT_GUIDE_IMG);
    this.referenceLabel.set('Guía técnica de degradado (local)');
  }

  onReferenceFilePicked(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) {
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        this.referenceImage.set(reader.result);
        this.referenceLabel.set(`Foto cargada: ${file.name}`);
      }
    };
    reader.readAsDataURL(file);
  }

  openGuideZoom(): void {
    this.currentZoom.set(1);
    this.isGuideModalOpen.set(true);
  }

  closeGuideModal(): void {
    this.isGuideModalOpen.set(false);
    this.currentZoom.set(1);
  }

  async confirmBooking(): Promise<void> {
    const service = this.selectedService();
    const barber = this.selectedBarber();
    if (!service || !barber) {
      return;
    }

    const created = this.store.createAppointment({
      barberId: barber.id,
      serviceId: service.id,
      dateLabel: this.activeDaySlot().label,
      timeLabel: this.selectedTime(),
      notes: this.bookingNotes,
      referenceImage: this.referenceImage(),
    });

    if (!created) {
      return;
    }

    if (!await this.store.waitForSave()) {
      return;
    }

    this.bookingNotes = this.store.currentUser()?.preferredCutNote ?? '';
    const isOffline = !this.network.isOnline();
    const toast = await this.toastCtrl.create({
      message: isOffline
        ? 'Estás sin conexión, tus datos se guardarán localmente y se sincronizarán al reconectar.'
        : `Cita creada con ${barber.name} · ${created.dateLabel} ${created.timeLabel}`,
      duration: isOffline ? 3000 : 2400,
      position: 'bottom',
      color: isOffline ? 'warning' : 'success',
    });
    await toast.present();
    await this.router.navigateByUrl('/client/home');
  }
}

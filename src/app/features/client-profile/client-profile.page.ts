import { CommonModule } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { IonContent, IonIcon } from '@ionic/angular/standalone';
import { AppointmentItem, BarberProfile, HomeLocation } from '../../core/models/barber.model';
import { GeoPoint, formatDistance } from '../../core/models/location.model';
import { formatPhoneNumber, isValidPhoneNumber, splitPhoneWithCountry } from '../../core/models/phone.model';
import { AppToastService } from '../../core/services/app-toast.service';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';
import { GeolocationService } from '../../core/services/geolocation.service';
import { EmailChangeCardComponent } from '../../shared/components/email-change-card/email-change-card.component';
import { ReportIssueCardComponent } from '../../shared/components/report-issue-modal/report-issue-modal.component';
import {
  ShopLocationChange,
  ShopLocationPickerComponent,
} from '../../shared/components/shop-location-picker/shop-location-picker.component';
import { PhoneMaskDirective } from '../../shared/directives/phone-mask.directive';

const DEFAULT_HOME_REF: GeoPoint = { latitude: 18.4721, longitude: -69.9396 };

@Component({
  selector: 'app-client-profile',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    IonContent,
    IonIcon,
    ShopLocationPickerComponent,
    EmailChangeCardComponent,
    ReportIssueCardComponent,
    PhoneMaskDirective,
  ],
  templateUrl: './client-profile.page.html',
  styleUrls: ['./client-profile.page.scss'],
})
export class ClientProfilePage implements OnInit {
  private router = inject(Router);
  private appToast = inject(AppToastService);
  private geo = inject(GeolocationService);
  store = inject(BarbershopStoreService);

  name = '';
  phone = '';
  preferredCutNote = '';
  trustedBarberId: string | null = null;
  openTrustedCatalogFirst = true;

  homeLocation = signal<HomeLocation | null>(null);
  homeLat = DEFAULT_HOME_REF.latitude;
  homeLng = DEFAULT_HOME_REF.longitude;

  homeLocationLabel = computed(() => {
    const h = this.homeLocation();
    if (!h) return '';
    return [h.address, h.district].filter(Boolean).join(', ');
  });

  trustedBarber = computed(() => this.store.getBarberById(this.trustedBarberId));
  cutHistory = computed<AppointmentItem[]>(() => this.store.clientCompletedHistory().slice(0, 6));

  hasRealLocation = computed(() =>
    Boolean(this.homeLocation() || this.geo.currentPosition())
  );

  referencePoint = computed<GeoPoint>(() => {
    const home = this.homeLocation();
    if (home) {
      return { latitude: home.latitude, longitude: home.longitude };
    }
    const live = this.geo.currentPosition();
    if (live) {
      return { latitude: live.latitude, longitude: live.longitude };
    }
    return DEFAULT_HOME_REF;
  });

  sortedBarbers = computed<Array<{ barber: BarberProfile; distanceMeters: number | null }>>(() => {
    const ref = this.referencePoint();
    return this.store
      .barbers()
      .map((barber) => ({
        barber,
        distanceMeters: this.store.getDistanceToBarberMeters(barber.id, ref),
      }))
      .sort((a, b) => (a.distanceMeters ?? 999_999) - (b.distanceMeters ?? 999_999));
  });

  ngOnInit(): void {
    const user = this.store.currentUser();
    if (user) {
      this.name = user.name;
      this.phone = formatPhoneNumber(user.phone ?? '');
      this.preferredCutNote = user.preferredCutNote ?? '';
      this.trustedBarberId = user.trustedBarberId ?? null;
      this.openTrustedCatalogFirst = user.openTrustedCatalogFirst ?? true;
      if (user.homeLocation) {
        this.homeLocation.set(user.homeLocation);
        this.homeLat = user.homeLocation.latitude;
        this.homeLng = user.homeLocation.longitude;
      }
    }
  }

  onHomeLocationChanged(ev: ShopLocationChange): void {
    this.homeLat = ev.latitude;
    this.homeLng = ev.longitude;
    const prev = this.homeLocation();
    const next: HomeLocation = {
      latitude: ev.latitude,
      longitude: ev.longitude,
      address: ev.address ?? prev?.address,
      district: ev.district ?? prev?.district,
    };
    this.homeLocation.set(next);
    this.store.updateClientProfile({ homeLocation: next });
  }

  distanceSuffix(meters: number | null): string {
    if (!this.hasRealLocation() || meters === null) return '';
    return ` · ${formatDistance(meters)}`;
  }

  toggleOpenFirst(): void {
    this.openTrustedCatalogFirst = !this.openTrustedCatalogFirst;
    this.store.setOpenTrustedCatalogFirst(this.openTrustedCatalogFirst);
  }

  async saveProfile(): Promise<void> {
    const split = splitPhoneWithCountry(this.phone);
    if (!isValidPhoneNumber(split.localNumber, split.dialCode)) {
      await this.appToast.show('El teléfono es obligatorio (10 dígitos).');
      return;
    }
    this.phone = formatPhoneNumber(this.phone);
    this.store.updateClientProfile({
      name: this.name,
      phone: this.phone,
      preferredCutNote: this.preferredCutNote,
      trustedBarberId: this.trustedBarberId,
      openTrustedCatalogFirst: this.openTrustedCatalogFirst,
      homeLocation: this.homeLocation(),
    });
    await this.appToast.show('Perfil actualizado');
  }

  repeatCutFromHistory(item: AppointmentItem): void {
    void this.router.navigate(['/client/home'], {
      queryParams: { bookBarberId: item.barberId },
    });
  }

  historyDateText(item: AppointmentItem): string {
    if (item.completedAt) {
      const d = new Date(item.completedAt);
      if (Number.isFinite(d.getTime())) {
        return d.toLocaleDateString('es-DO', { day: 'numeric', month: 'short' });
      }
    }
    return item.dateLabel || '';
  }

  async logout(): Promise<void> {
    this.store.logout();
    await this.router.navigateByUrl('/auth', { replaceUrl: true });
  }
}

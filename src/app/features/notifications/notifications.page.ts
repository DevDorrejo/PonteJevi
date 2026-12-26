import { CommonModule } from '@angular/common';
import { Component, computed, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { IonContent, IonIcon } from '@ionic/angular/standalone';
import { UserNotificationItem } from '../../core/models/barber.model';
import { BarbershopStoreService } from '../../core/services/barbershop-store.service';

@Component({
  selector: 'app-notifications',
  standalone: true,
  imports: [CommonModule, RouterLink, IonContent, IonIcon],
  templateUrl: './notifications.page.html',
  styleUrls: ['./notifications.page.scss'],
})
export class NotificationsPage {
  private router = inject(Router);
  store = inject(BarbershopStoreService);

  notifications = computed<UserNotificationItem[]>(() => this.store.userNotifications());
  unreadCount = computed<number>(() => this.store.unreadInAppNotificationsCount());
  homeRoute = computed(() => (this.store.isProUser() ? '/pro/queue' : '/client/home'));

  ionViewWillEnter(): void {
    void this.store.refreshNotifications();
  }

  async markAllRead(): Promise<void> {
    await this.store.markNotificationsRead();
  }

  async openItem(item: UserNotificationItem): Promise<void> {
    if (!item.readAt) {
      await this.store.markNotificationsRead([item.id]);
    }
    const target = item.targetRoute?.startsWith('/') ? item.targetRoute : this.homeRoute();
    await this.router.navigateByUrl(target);
  }

  formatDate(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('es-DO', {
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    });
  }
}

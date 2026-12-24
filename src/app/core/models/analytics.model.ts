// Deterministic history filtering, business KPIs, commissions, net profit, re-booking, and CSV export.

import {
  AppointmentItem,
  BarberProfile,
  ShopClientItem,
  ShopExpenseItem,
} from './barber.model';

export type HistoryPeriod = 'today' | '7d' | '30d' | 'month';

export interface TopMetricItem {
  name: string;
  count: number;
  revenueDop: number;
}

export interface BarberCommissionRow {
  barberId: string;
  barberName: string;
  commissionPct: number;
  completedCount: number;
  grossCutsDop: number;
  payoutDop: number;
}

export interface PaymentBreakdown {
  cashDop: number;
  transferDop: number;
  cardDop: number;
}

export interface BusinessStats {
  totalCutsRevenueDop: number;
  totalProductsRevenueDop: number;
  totalTipsDop: number;
  totalRevenueDop: number;
  totalCommissionsDop: number;
  totalExpensesDop: number;
  netProfitDop: number;
  completedCount: number;
  noShowCount: number;
  cancelledCount: number;
  attendanceRate: number;
  averageTicketDop: number;
  uniqueClientsCount: number;
  paymentBreakdown: PaymentBreakdown;
  topCuts: TopMetricItem[];
  topProducts: TopMetricItem[];
  barberCommissions: BarberCommissionRow[];
}

function getPeriodStartMs(period: HistoryPeriod, nowMs: number): number {
  const now = new Date(nowMs);
  if (period === 'today') {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  }
  if (period === 'month') {
    return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  }
  const days = period === '7d' ? 7 : 30;
  return nowMs - days * 86_400_000;
}

function resolveTimestampMs(iso?: string | null): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function filterAppointmentsByPeriod(
  appointments: AppointmentItem[],
  period: HistoryPeriod,
  historyDaysLimit: number | null = null,
  nowMs = Date.now()
): AppointmentItem[] {
  let startMs = getPeriodStartMs(period, nowMs);
  if (typeof historyDaysLimit === 'number' && historyDaysLimit > 0) {
    const capStart = nowMs - historyDaysLimit * 86_400_000;
    startMs = Math.max(startMs, capStart);
  }

  return appointments
    .filter((apt) => {
      const ts = resolveTimestampMs(apt.completedAt || apt.scheduledAt || apt.createdAt);
      return ts >= startMs && ts <= nowMs + 86_400_000;
    })
    .sort(
      (a, b) =>
        resolveTimestampMs(b.completedAt || b.scheduledAt || b.createdAt) -
        resolveTimestampMs(a.completedAt || a.scheduledAt || a.createdAt)
    );
}

export function filterExpensesByPeriod(
  expenses: ShopExpenseItem[],
  period: HistoryPeriod,
  historyDaysLimit: number | null = null,
  nowMs = Date.now()
): ShopExpenseItem[] {
  let startMs = getPeriodStartMs(period, nowMs);
  if (typeof historyDaysLimit === 'number' && historyDaysLimit > 0) {
    startMs = Math.max(startMs, nowMs - historyDaysLimit * 86_400_000);
  }
  return expenses.filter((exp) => {
    const ts = resolveTimestampMs(exp.incurredAt || exp.createdAt);
    return ts >= startMs && ts <= nowMs + 86_400_000;
  });
}

export function computeBusinessStats(
  appointments: AppointmentItem[],
  barbers: BarberProfile[],
  expenses: ShopExpenseItem[] = []
): BusinessStats {
  const completed = appointments.filter((a) => a.status === 'completed');
  const noShowCount = appointments.filter((a) => a.status === 'no_show').length;
  const cancelledCount = appointments.filter((a) => a.status === 'cancelled').length;

  let totalCutsRevenueDop = 0;
  let totalProductsRevenueDop = 0;
  let totalTipsDop = 0;
  const paymentBreakdown: PaymentBreakdown = {
    cashDop: 0,
    transferDop: 0,
    cardDop: 0,
  };
  const clientSet = new Set<string>();
  const cutMap = new Map<string, TopMetricItem>();
  const prodMap = new Map<string, TopMetricItem>();
  const barberGrossMap = new Map<string, { count: number; gross: number; name: string }>();

  for (const apt of completed) {
    const cutPrice = apt.loyaltyRewardApplied ? 0 : Math.max(0, apt.priceDop || 0);
    const prodPrice = Math.max(0, apt.productsTotalDop || 0);
    const tip = Math.max(0, apt.tipDop || 0);
    totalCutsRevenueDop += cutPrice;
    totalProductsRevenueDop += prodPrice;
    totalTipsDop += tip;

    const ticketCollected = cutPrice + prodPrice + tip;
    const method = apt.paymentMethod ?? 'cash';
    if (method === 'transfer') {
      paymentBreakdown.transferDop += ticketCollected;
    } else if (method === 'card') {
      paymentBreakdown.cardDop += ticketCollected;
    } else {
      paymentBreakdown.cashDop += ticketCollected;
    }

    clientSet.add(apt.shopClientId || apt.clientId || apt.clientName.toLowerCase());

    const cutRow = cutMap.get(apt.serviceName) ?? { name: apt.serviceName, count: 0, revenueDop: 0 };
    cutRow.count += 1;
    cutRow.revenueDop += cutPrice;
    cutMap.set(apt.serviceName, cutRow);

    for (const line of apt.productItems ?? []) {
      const pRow = prodMap.get(line.name) ?? { name: line.name, count: 0, revenueDop: 0 };
      pRow.count += line.qty;
      pRow.revenueDop += line.qty * line.unitPriceDop;
      prodMap.set(line.name, pRow);
    }

    const bEntry = barberGrossMap.get(apt.barberId) ?? {
      count: 0,
      gross: 0,
      name: apt.barberName,
    };
    bEntry.count += 1;
    bEntry.gross += cutPrice;
    barberGrossMap.set(apt.barberId, bEntry);
  }

  const barberCommissions: BarberCommissionRow[] = [];
  let totalCommissionsDop = 0;
  for (const [barberId, entry] of barberGrossMap.entries()) {
    const barber = barbers.find((b) => b.id === barberId);
    const pct = Math.min(100, Math.max(0, barber?.commissionPct ?? 60));
    const payoutDop = Math.round((entry.gross * pct) / 100);
    totalCommissionsDop += payoutDop;
    barberCommissions.push({
      barberId,
      barberName: barber?.name || entry.name,
      commissionPct: pct,
      completedCount: entry.count,
      grossCutsDop: entry.gross,
      payoutDop,
    });
  }
  barberCommissions.sort((a, b) => b.payoutDop - a.payoutDop);

  const totalRevenueDop = totalCutsRevenueDop + totalProductsRevenueDop;
  const totalExpensesDop = expenses.reduce((acc, exp) => acc + Math.max(0, exp.amountDop || 0), 0);
  const netProfitDop = totalRevenueDop - totalExpensesDop - (barberCommissions.length > 1 ? totalCommissionsDop : 0);

  const attendedDenom = completed.length + noShowCount;
  const attendanceRate = attendedDenom > 0 ? Math.round((completed.length / attendedDenom) * 100) : 100;
  const averageTicketDop = completed.length > 0 ? Math.round(totalRevenueDop / completed.length) : 0;

  return {
    totalCutsRevenueDop,
    totalProductsRevenueDop,
    totalTipsDop,
    totalRevenueDop,
    totalCommissionsDop,
    totalExpensesDop,
    netProfitDop,
    completedCount: completed.length,
    noShowCount,
    cancelledCount,
    attendanceRate,
    averageTicketDop,
    uniqueClientsCount: clientSet.size,
    paymentBreakdown,
    topCuts: [...cutMap.values()].sort((a, b) => b.count - a.count).slice(0, 6),
    topProducts: [...prodMap.values()].sort((a, b) => b.revenueDop - a.revenueDop).slice(0, 6),
    barberCommissions,
  };
}

export function findInactiveClientsForRebooking(
  clients: ShopClientItem[],
  minDays = 14,
  nowMs = Date.now()
): ShopClientItem[] {
  const thresholdMs = nowMs - minDays * 86_400_000;
  return clients
    .filter((client) => {
      if (!client.lastVisitAt) return false;
      const last = resolveTimestampMs(client.lastVisitAt);
      return last > 0 && last <= thresholdMs;
    })
    .sort((a, b) => resolveTimestampMs(a.lastVisitAt) - resolveTimestampMs(b.lastVisitAt));
}

export function buildWhatsAppRebookingUrl(
  phone: string | undefined,
  clientName: string,
  shopName: string
): string {
  const digits = (phone || '').replace(/\D+/g, '');
  const normalized = digits.length === 10 ? `1${digits}` : digits;
  const message = `¡Hola ${clientName}! Hace unos días no te vemos por ${shopName}. ¿Te agendamos tu próximo corte?`;
  const encoded = encodeURIComponent(message);
  return normalized ? `https://wa.me/${normalized}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

function escapeCsvCell(value: unknown): string {
  const text = String(value ?? '');
  if (text.includes(',') || text.includes('"') || text.includes('\n')) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function exportHistoryToCsv(appointments: AppointmentItem[]): string {
  const header = [
    'Fecha',
    'Cliente',
    'Barbero',
    'Local',
    'Servicio',
    'Estado',
    'Corte RD$',
    'Productos RD$',
    'Total RD$',
  ];
  const rows = appointments.map((apt) => {
    const cut = apt.loyaltyRewardApplied ? 0 : apt.priceDop || 0;
    const prod = apt.productsTotalDop || 0;
    return [
      apt.completedAt || apt.scheduledAt || apt.createdAt,
      apt.clientName,
      apt.barberName,
      apt.shopName,
      apt.serviceName,
      apt.status,
      cut,
      prod,
      cut + prod,
    ]
      .map(escapeCsvCell)
      .join(',');
  });
  return [header.join(','), ...rows].join('\n');
}

export function formatDop(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  const formatted = Math.abs(safe).toLocaleString('en-US');
  return safe < 0 ? `-RD$ ${formatted}` : `RD$ ${formatted}`;
}

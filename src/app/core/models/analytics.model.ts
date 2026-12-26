// Deterministic history filtering, business KPIs, commissions, net profit, re-booking, and CSV export.

import {
  AppointmentItem,
  BarberProfile,
  ShopClientItem,
  ShopExpenseItem,
  StoreOrderItem,
} from './barber.model';
import { normalizePhoneForWhatsApp } from './phone.model';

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

export function filterStoreOrdersByPeriod(
  orders: StoreOrderItem[],
  period: HistoryPeriod,
  historyDaysLimit: number | null = null,
  nowMs = Date.now()
): StoreOrderItem[] {
  let startMs = getPeriodStartMs(period, nowMs);
  if (typeof historyDaysLimit === 'number' && historyDaysLimit > 0) {
    startMs = Math.max(startMs, nowMs - historyDaysLimit * 86_400_000);
  }
  return orders
    .filter((order) => {
      const ts = resolveTimestampMs(order.completedAt || order.createdAt);
      return ts >= startMs && ts <= nowMs + 86_400_000;
    })
    .sort(
      (a, b) =>
        resolveTimestampMs(b.completedAt || b.createdAt) -
        resolveTimestampMs(a.completedAt || a.createdAt)
    );
}

export function computeBusinessStats(
  appointments: AppointmentItem[],
  barbers: BarberProfile[],
  expenses: ShopExpenseItem[] = [],
  storeOrders: StoreOrderItem[] = []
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

  for (const order of storeOrders) {
    if (order.status !== 'completed') continue;
    const orderTotal = Math.max(0, order.totalDop || 0);
    totalProductsRevenueDop += orderTotal;
    const method = order.paymentMethod ?? 'cash';
    if (method === 'transfer') {
      paymentBreakdown.transferDop += orderTotal;
    } else if (method === 'card') {
      paymentBreakdown.cardDop += orderTotal;
    } else {
      paymentBreakdown.cashDop += orderTotal;
    }
    for (const line of order.items ?? []) {
      const pRow = prodMap.get(line.name) ?? { name: line.name, count: 0, revenueDop: 0 };
      pRow.count += line.qty;
      pRow.revenueDop += line.qty * line.unitPriceDop;
      prodMap.set(line.name, pRow);
    }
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

export interface ExpenseCategorySummary {
  category: string;
  count: number;
  totalDop: number;
  pct: number;
}

export interface DailyCashSummary {
  dateKey: string;
  systemCashDop: number;
  systemTransferDop: number;
  systemCardDop: number;
  systemTipsDop: number;
  cashExpensesDop: number;
  expectedCashDop: number;
  completedCount: number;
}

export interface HistoryCsvPreview {
  headers: string[];
  rows: string[][];
  csv: string;
  totalRevenueDop: number;
}

export function summarizeExpensesByCategory(
  expenses: ShopExpenseItem[]
): ExpenseCategorySummary[] {
  const map = new Map<string, { count: number; totalDop: number }>();
  let grandTotal = 0;
  for (const exp of expenses) {
    const category = exp.category?.trim() || 'Otro';
    const amount = Math.max(0, exp.amountDop || 0);
    grandTotal += amount;
    const row = map.get(category) ?? { count: 0, totalDop: 0 };
    row.count += 1;
    row.totalDop += amount;
    map.set(category, row);
  }
  return [...map.entries()]
    .map(([category, info]) => ({
      category,
      count: info.count,
      totalDop: info.totalDop,
      pct: grandTotal > 0 ? Math.round((info.totalDop / grandTotal) * 100) : 0,
    }))
    .sort((a, b) => b.totalDop - a.totalDop);
}

export function computeSavingsAndInvestable(
  netProfitDop: number,
  savingsPct = 20
): { savingsDop: number; investableDop: number } {
  const clampedPct = Math.min(90, Math.max(0, Number.isFinite(savingsPct) ? savingsPct : 20));
  if (netProfitDop <= 0) {
    return { savingsDop: 0, investableDop: 0 };
  }
  const savingsDop = Math.round((netProfitDop * clampedPct) / 100);
  const investableDop = Math.max(0, Math.round(netProfitDop - savingsDop));
  return { savingsDop, investableDop };
}

function toLocalDateKey(iso?: string | null): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function computeDailyCashSummary(
  appointments: AppointmentItem[],
  expenses: ShopExpenseItem[],
  dateKey: string,
  storeOrders: StoreOrderItem[] = []
): DailyCashSummary {
  let systemCashDop = 0;
  let systemTransferDop = 0;
  let systemCardDop = 0;
  let systemTipsDop = 0;
  let completedCount = 0;

  for (const apt of appointments) {
    if (apt.status !== 'completed') continue;
    if (toLocalDateKey(apt.completedAt || apt.scheduledAt || apt.createdAt) !== dateKey) continue;
    completedCount += 1;
    const cut = apt.loyaltyRewardApplied ? 0 : Math.max(0, apt.priceDop || 0);
    const prod = Math.max(0, apt.productsTotalDop || 0);
    const tip = Math.max(0, apt.tipDop || 0);
    systemTipsDop += tip;
    const collected = cut + prod + tip;
    if (apt.paymentMethod === 'transfer') {
      systemTransferDop += collected;
    } else if (apt.paymentMethod === 'card') {
      systemCardDop += collected;
    } else {
      systemCashDop += collected;
    }
  }

  for (const order of storeOrders) {
    if (order.status !== 'completed') continue;
    if (toLocalDateKey(order.completedAt || order.createdAt) !== dateKey) continue;
    const total = Math.max(0, order.totalDop || 0);
    if (order.paymentMethod === 'transfer') {
      systemTransferDop += total;
    } else if (order.paymentMethod === 'card') {
      systemCardDop += total;
    } else {
      systemCashDop += total;
    }
  }

  let cashExpensesDop = 0;
  for (const exp of expenses) {
    if (toLocalDateKey(exp.incurredAt || exp.createdAt) !== dateKey) continue;
    cashExpensesDop += Math.max(0, exp.amountDop || 0);
  }

  return {
    dateKey,
    systemCashDop,
    systemTransferDop,
    systemCardDop,
    systemTipsDop,
    cashExpensesDop,
    expectedCashDop: systemCashDop - cashExpensesDop,
    completedCount,
  };
}

export function buildWhatsAppRebookingUrl(
  phone: string | undefined,
  clientName: string,
  shopName: string
): string {
  const normalized = normalizePhoneForWhatsApp(phone);
  const message = `¡Hola ${clientName}! Hace unos días no te vemos por ${shopName}. ¿Te agendamos tu próximo corte?`;
  const encoded = encodeURIComponent(message);
  return normalized ? `https://wa.me/${normalized}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function buildWhatsAppTurnReminderUrl(
  phone: string | undefined,
  clientName: string,
  shopName: string,
  waitMinutes?: number
): string {
  const normalized = normalizePhoneForWhatsApp(phone);
  const waitText = waitMinutes && waitMinutes > 0 ? ` (~${Math.round(waitMinutes)} min)` : '';
  const message = `¡Hola ${clientName}! Eres de los próximos en ${shopName}${waitText}. Te avisamos en cuanto tu silla esté lista.`;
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

export function formatCsvDateTime(iso: string | undefined): string {
  const raw = (iso ?? '').trim();
  if (!raw) return '';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const min = String(date.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

export function buildHistoryCsvPreview(appointments: AppointmentItem[]): HistoryCsvPreview {
  const headers = [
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
  let totalRevenueDop = 0;
  const rows = appointments.map((apt) => {
    const cut = apt.loyaltyRewardApplied ? 0 : apt.priceDop || 0;
    const prod = apt.productsTotalDop || 0;
    const total = cut + prod;
    if (apt.status === 'completed') {
      totalRevenueDop += total;
    }
    return [
      formatCsvDateTime(apt.completedAt || apt.scheduledAt || apt.createdAt),
      apt.clientName,
      apt.barberName,
      apt.shopName,
      apt.serviceName,
      apt.status,
      String(cut),
      String(prod),
      String(total),
    ];
  });
  const csv = [
    headers.join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ].join('\n');
  return { headers, rows, csv, totalRevenueDop };
}

export function exportHistoryToCsv(appointments: AppointmentItem[]): string {
  return buildHistoryCsvPreview(appointments).csv;
}

export function formatDop(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  const formatted = Math.abs(safe).toLocaleString('en-US');
  return safe < 0 ? `-RD$ ${formatted}` : `RD$ ${formatted}`;
}

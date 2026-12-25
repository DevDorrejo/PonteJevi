export type DayKey = 'lun' | 'mar' | 'mie' | 'jue' | 'vie' | 'sab' | 'dom';

export interface WeekDayOption {
  key: DayKey;
  label: string;
}

export const WEEK_DAYS: WeekDayOption[] = [
  { key: 'lun', label: 'Lun' },
  { key: 'mar', label: 'Mar' },
  { key: 'mie', label: 'Mié' },
  { key: 'jue', label: 'Jue' },
  { key: 'vie', label: 'Vie' },
  { key: 'sab', label: 'Sáb' },
  { key: 'dom', label: 'Dom' },
];

export interface WorkingHoursSchedule {
  days: DayKey[];
  openTime: string;
  closeTime: string;
}

export interface ScheduleOverride {
  id: string;
  startDate: string; // YYYY-MM-DD (local date)
  endDate: string;   // YYYY-MM-DD (local date, >= startDate)
  isClosed: boolean;
  openTime?: string;  // HH:mm (when !isClosed)
  closeTime?: string; // HH:mm (when !isClosed)
  reason?: string;
}

const SHORT_MONTHS_ES = [
  'ene', 'feb', 'mar', 'abr', 'may', 'jun',
  'jul', 'ago', 'sep', 'oct', 'nov', 'dic',
];

export function toLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseDateKeyLocalMs(dateKey: string): number {
  const match = dateKey.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return Number.MAX_SAFE_INTEGER;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime();
}

function formatDateKeyShortEs(dateKey: string): string {
  const match = dateKey.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return dateKey;
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  return `${day} ${SHORT_MONTHS_ES[monthIdx] ?? match[2]}`;
}

export function findActiveScheduleOverride(
  overrides?: ScheduleOverride[] | null,
  now: Date = new Date()
): ScheduleOverride | null {
  if (!overrides || overrides.length === 0) return null;
  const todayKey = toLocalDateKey(now);
  let best: ScheduleOverride | null = null;
  let bestSpan = Number.MAX_SAFE_INTEGER;

  for (const ov of overrides) {
    if (!ov.startDate) continue;
    const start = ov.startDate;
    const end = ov.endDate && ov.endDate >= start ? ov.endDate : start;
    if (todayKey < start || todayKey > end) continue;
    const span = parseDateKeyLocalMs(end) - parseDateKeyLocalMs(start);
    if (best === null || span <= bestSpan) {
      best = ov;
      bestSpan = span;
    }
  }
  return best;
}

export function formatScheduleOverride(override: ScheduleOverride): string {
  const start = override.startDate;
  const end = override.endDate && override.endDate >= start ? override.endDate : start;
  const datePart =
    start === end
      ? formatDateKeyShortEs(start)
      : `${formatDateKeyShortEs(start)} - ${formatDateKeyShortEs(end)}`;
  const statusPart = override.isClosed
    ? 'Cerrado'
    : `${format24hTo12h(override.openTime || DEFAULT_SCHEDULE.openTime)} - ${format24hTo12h(override.closeTime || DEFAULT_SCHEDULE.closeTime)}`;
  const reasonPart = override.reason?.trim() ? ` · ${override.reason.trim()}` : '';
  return `${datePart} · ${statusPart}${reasonPart}`;
}

const DEFAULT_SCHEDULE: WorkingHoursSchedule = {
  days: ['lun', 'mar', 'mie', 'jue', 'vie', 'sab'],
  openTime: '09:00',
  closeTime: '19:30',
};

function normalizeToken(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

const DAY_INDEX = new Map<DayKey, number>(WEEK_DAYS.map((d, idx) => [d.key, idx]));

function matchDayKey(token: string): DayKey | null {
  const norm = normalizeToken(token);
  if (norm.startsWith('lun')) return 'lun';
  if (norm.startsWith('mar')) return 'mar';
  if (norm.startsWith('mie')) return 'mie';
  if (norm.startsWith('jue')) return 'jue';
  if (norm.startsWith('vie')) return 'vie';
  if (norm.startsWith('sab')) return 'sab';
  if (norm.startsWith('dom')) return 'dom';
  return null;
}

function parseTimeTo24h(raw: string): string | null {
  const match = raw.trim().match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const meridiem = match[3]?.toUpperCase();
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || minutes < 0 || minutes > 59) {
    return null;
  }
  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    if (meridiem === 'AM') {
      hours = hours === 12 ? 0 : hours;
    } else {
      hours = hours === 12 ? 12 : hours + 12;
    }
  } else if (hours < 0 || hours > 23) {
    return null;
  }
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function format24hTo12h(time24: string): string {
  const match = time24.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return time24;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return time24;
  const meridiem = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${meridiem}`;
}

function expandDayRange(start: DayKey, end: DayKey): DayKey[] {
  const s = DAY_INDEX.get(start) ?? 0;
  const e = DAY_INDEX.get(end) ?? 0;
  const result: DayKey[] = [];
  if (s <= e) {
    for (let i = s; i <= e; i++) result.push(WEEK_DAYS[i].key);
  } else {
    for (let i = s; i < WEEK_DAYS.length; i++) result.push(WEEK_DAYS[i].key);
    for (let i = 0; i <= e; i++) result.push(WEEK_DAYS[i].key);
  }
  return result;
}

function sortUniqueDays(days: DayKey[]): DayKey[] {
  const set = new Set(days);
  return WEEK_DAYS.filter((d) => set.has(d.key)).map((d) => d.key);
}

export function parseWorkingHours(raw?: string | null): WorkingHoursSchedule {
  if (!raw || !raw.trim()) {
    return { ...DEFAULT_SCHEDULE, days: [...DEFAULT_SCHEDULE.days] };
  }

  const parts = raw.split('·').map((p) => p.trim());
  const daysPart = parts.length >= 2 ? parts[0] : '';
  const timePart = parts.length >= 2 ? parts.slice(1).join(' ') : raw;

  let days: DayKey[] = [];
  const normDays = normalizeToken(daysPart);
  if (normDays.includes('todos los dias') || normDays.includes('lun - dom')) {
    days = WEEK_DAYS.map((d) => d.key);
  } else if (daysPart.includes('-')) {
    const [a, b] = daysPart.split('-');
    const start = matchDayKey(a ?? '');
    const end = matchDayKey(b ?? '');
    if (start && end) {
      days = expandDayRange(start, end);
    }
  } else if (daysPart) {
    for (const token of daysPart.split(/[,/]/)) {
      const matched = matchDayKey(token);
      if (matched) days.push(matched);
    }
  }

  const sortedDays = sortUniqueDays(days);
  const timeMatches = timePart.match(/\d{1,2}:\d{2}(?:\s*(?:AM|PM))?/gi) ?? [];
  const openTime = (timeMatches[0] ? parseTimeTo24h(timeMatches[0]) : null) ?? DEFAULT_SCHEDULE.openTime;
  const closeTime = (timeMatches[1] ? parseTimeTo24h(timeMatches[1]) : null) ?? DEFAULT_SCHEDULE.closeTime;

  return {
    days: sortedDays.length > 0 ? sortedDays : [...DEFAULT_SCHEDULE.days],
    openTime,
    closeTime,
  };
}

export function formatWorkingHours(schedule: WorkingHoursSchedule): string {
  const days = sortUniqueDays(schedule.days);
  const safeDays = days.length > 0 ? days : [...DEFAULT_SCHEDULE.days];

  let daysText = '';
  if (safeDays.length === WEEK_DAYS.length) {
    daysText = 'Todos los días';
  } else {
    const indices = safeDays.map((d) => DAY_INDEX.get(d) ?? 0);
    const isContiguous =
      safeDays.length >= 3 && indices.every((val, idx) => idx === 0 || val === indices[idx - 1] + 1);
    if (isContiguous) {
      const firstLabel = WEEK_DAYS[indices[0]].label;
      const lastLabel = WEEK_DAYS[indices[indices.length - 1]].label;
      daysText = `${firstLabel} - ${lastLabel}`;
    } else {
      daysText = safeDays
        .map((k) => WEEK_DAYS.find((d) => d.key === k)?.label ?? k)
        .join(', ');
    }
  }

  const open12 = format24hTo12h(schedule.openTime || DEFAULT_SCHEDULE.openTime);
  const close12 = format24hTo12h(schedule.closeTime || DEFAULT_SCHEDULE.closeTime);
  return `${daysText} · ${open12} - ${close12}`;
}

const JS_DAY_TO_KEY: DayKey[] = ['dom', 'lun', 'mar', 'mie', 'jue', 'vie', 'sab'];

function toMinutesSinceMidnight(time24: string): number | null {
  const match = time24.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

export function isOpenNow(
  workingHours?: string | null,
  now: Date = new Date(),
  overrides?: ScheduleOverride[] | null
): boolean {
  const activeOverride = findActiveScheduleOverride(overrides, now);
  if (activeOverride) {
    if (activeOverride.isClosed) {
      return false;
    }
    const ovOpen = toMinutesSinceMidnight(activeOverride.openTime || DEFAULT_SCHEDULE.openTime);
    const ovClose = toMinutesSinceMidnight(activeOverride.closeTime || DEFAULT_SCHEDULE.closeTime);
    if (ovOpen === null || ovClose === null) {
      return true;
    }
    const currentMinutes = now.getHours() * 60 + now.getMinutes();
    if (ovClose > ovOpen) {
      return currentMinutes >= ovOpen && currentMinutes < ovClose;
    }
    return currentMinutes >= ovOpen || currentMinutes < ovClose;
  }

  const schedule = parseWorkingHours(workingHours);
  const todayKey = JS_DAY_TO_KEY[now.getDay()];
  if (!schedule.days.includes(todayKey)) {
    return false;
  }
  const openMinutes = toMinutesSinceMidnight(schedule.openTime);
  const closeMinutes = toMinutesSinceMidnight(schedule.closeTime);
  if (openMinutes === null || closeMinutes === null) {
    return true;
  }
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  if (closeMinutes > openMinutes) {
    return currentMinutes >= openMinutes && currentMinutes < closeMinutes;
  }
  return currentMinutes >= openMinutes || currentMinutes < closeMinutes;
}

export interface AppointmentSlotRef {
  barberId: string;
  status: string;
  dateLabel?: string;
  timeLabel?: string;
  scheduledAt?: string;
}

export interface SmartTimeSlot {
  timeLabel: string;
  isoAt: string;
  booked: boolean;
  isPast: boolean;
}

export type BookingDayStatus = 'open' | 'closed' | 'holiday' | 'special';

const FULL_MONTHS_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

export interface SmartDaySlot {
  id: string;
  dateKey: string;
  label: string;
  dayShort: string;
  subLabel: string;
  weekdayShort: string;
  dayNumber: number;
  monthShort: string;
  monthFull: string;
  year: number;
  statusKind: BookingDayStatus;
  availableCount: number;
  isClosed: boolean;
  closedReason?: string;
  overrideLabel?: string;
  timeSlots: SmartTimeSlot[];
}

const ACTIVE_SLOT_STATUSES = new Set(['pending', 'confirmed', 'called', 'in_service']);

const DAY_LABEL_BY_KEY: Record<DayKey, string> = {
  lun: 'Lun',
  mar: 'Mar',
  mie: 'Mié',
  jue: 'Jue',
  vie: 'Vie',
  sab: 'Sáb',
  dom: 'Dom',
};

function formatMinutesTo12h(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  const meridiem = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${meridiem}`;
}

function normalizeTimeToken(value?: string | null): string {
  if (!value) return '';
  const parsed = parseTimeTo24h(value);
  return parsed ?? value.trim().toLowerCase();
}

export function buildSmartBookingDays(options: {
  workingHours?: string | null;
  overrides?: ScheduleOverride[] | null;
  appointments?: AppointmentSlotRef[];
  barberId?: string;
  daysCount?: number;
  stepMinutes?: number;
  now?: Date;
}): SmartDaySlot[] {
  const now = options.now ?? new Date();
  const daysCount = Math.max(1, Math.min(14, options.daysCount ?? 7));
  const stepMinutes = Math.max(15, options.stepMinutes ?? 30);
  const schedule = parseWorkingHours(options.workingHours);

  const relevantAppointments = (options.appointments ?? []).filter((apt) => {
    if (options.barberId && apt.barberId !== options.barberId) return false;
    return ACTIVE_SLOT_STATUSES.has(apt.status);
  });

  const bookedByDateAndTime = new Set<string>();
  const bookedByLabelAndTime = new Set<string>();
  for (const apt of relevantAppointments) {
    const tNorm = normalizeTimeToken(apt.timeLabel);
    if (!tNorm) continue;
    if (apt.scheduledAt) {
      const parsedMs = Date.parse(apt.scheduledAt);
      if (Number.isFinite(parsedMs)) {
        bookedByDateAndTime.add(`${toLocalDateKey(new Date(parsedMs))}|${tNorm}`);
      }
    }
    if (apt.dateLabel) {
      bookedByLabelAndTime.add(`${apt.dateLabel.trim().toLowerCase()}|${tNorm}`);
    }
  }

  const results: SmartDaySlot[] = [];
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  for (let offset = 0; offset < daysCount; offset++) {
    const dayDate = new Date(
      startOfToday.getFullYear(),
      startOfToday.getMonth(),
      startOfToday.getDate() + offset,
      12,
      0,
      0,
      0
    );
    const dateKey = toLocalDateKey(dayDate);
    const dayKey = JS_DAY_TO_KEY[dayDate.getDay()];
    const shortDayName = DAY_LABEL_BY_KEY[dayKey];
    const dayNum = dayDate.getDate();
    const shortMonth = SHORT_MONTHS_ES[dayDate.getMonth()] ?? '';

    const label =
      offset === 0 ? 'Hoy' : offset === 1 ? 'Mañana' : `${shortDayName} ${dayNum}`;
    const dayShort = `${shortDayName} ${dayNum}`;

    const override = findActiveScheduleOverride(options.overrides, dayDate);
    let isClosed = false;
    let closedReason: string | undefined;
    let overrideLabel: string | undefined;
    let openTime24 = schedule.openTime;
    let closeTime24 = schedule.closeTime;

    if (override) {
      if (override.isClosed) {
        isClosed = true;
        closedReason = override.reason?.trim() || undefined;
        overrideLabel = override.reason?.trim() ? 'Feriado' : 'Cerrado';
      } else {
        openTime24 = override.openTime || DEFAULT_SCHEDULE.openTime;
        closeTime24 = override.closeTime || DEFAULT_SCHEDULE.closeTime;
        overrideLabel = override.reason?.trim() || 'Especial';
      }
    } else if (!schedule.days.includes(dayKey)) {
      isClosed = true;
      closedReason = undefined;
    }

    const subLabel = isClosed
      ? overrideLabel || 'Cerrado'
      : overrideLabel || `${dayNum} ${shortMonth}`;

    const timeSlots: SmartTimeSlot[] = [];
    if (!isClosed) {
      const openMin = toMinutesSinceMidnight(openTime24) ?? 9 * 60;
      const closeMin = toMinutesSinceMidnight(closeTime24) ?? 19 * 60 + 30;
      const effectiveClose = closeMin > openMin ? closeMin : openMin + 8 * 60;

      for (let m = openMin; m + stepMinutes <= effectiveClose; m += stepMinutes) {
        const hh = Math.floor(m / 60) % 24;
        const mm = m % 60;
        const slotDate = new Date(
          startOfToday.getFullYear(),
          startOfToday.getMonth(),
          startOfToday.getDate() + offset,
          hh,
          mm,
          0,
          0
        );
        const timeLabel = formatMinutesTo12h(m);
        const tNorm = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
        const isBooked =
          bookedByDateAndTime.has(`${dateKey}|${tNorm}`) ||
          bookedByLabelAndTime.has(`${label.toLowerCase()}|${tNorm}`);
        const isPast = offset === 0 && slotDate.getTime() <= now.getTime() + 5 * 60_000;

        timeSlots.push({
          timeLabel,
          isoAt: slotDate.toISOString(),
          booked: isBooked,
          isPast,
        });
      }
    }

    const weekdayShort = offset === 0 ? 'Hoy' : offset === 1 ? 'Mañana' : shortDayName;
    const monthShort = shortMonth
      ? shortMonth.charAt(0).toUpperCase() + shortMonth.slice(1)
      : '';
    const monthFull = FULL_MONTHS_ES[dayDate.getMonth()] ?? monthShort;
    const year = dayDate.getFullYear();

    const statusKind: BookingDayStatus = override?.isClosed
      ? override.reason?.trim()
        ? 'holiday'
        : 'closed'
      : override && !override.isClosed
        ? 'special'
        : isClosed
          ? 'closed'
          : 'open';

    const availableCount = timeSlots.filter((s) => !s.booked && !s.isPast).length;

    results.push({
      id: dateKey,
      dateKey,
      label,
      dayShort,
      subLabel,
      weekdayShort,
      dayNumber: dayNum,
      monthShort,
      monthFull,
      year,
      statusKind,
      availableCount,
      isClosed,
      closedReason,
      overrideLabel,
      timeSlots,
    });
  }

  return results;
}

export function formatBookingRangeMonth(days: SmartDaySlot[]): string {
  if (!days.length) return '';
  const first = days[0];
  const last = days[days.length - 1];
  if (first.year === last.year && first.monthFull === last.monthFull) {
    return `${first.monthFull} ${first.year}`;
  }
  if (first.year === last.year) {
    return `${first.monthShort} – ${last.monthShort} ${first.year}`;
  }
  return `${first.monthShort} ${first.year} – ${last.monthShort} ${last.year}`;
}

export function formatClosedDayMessage(reason?: string | null): string {
  const clean = reason?.trim();
  if (clean && !/^(día libre|dia libre|feriado\s*\/\s*cerrado|cerrado)$/i.test(clean)) {
    return `No se estará laborando (${clean}), elige otra fecha`;
  }
  return 'No se estará laborando, elige otra fecha';
}

import { CommonModule } from '@angular/common';
import {
  Component,
  EventEmitter,
  Input,
  OnChanges,
  Output,
  SimpleChanges,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  DayKey,
  ScheduleOverride,
  WEEK_DAYS,
  formatScheduleOverride,
  formatWorkingHours,
  parseWorkingHours,
  toLocalDateKey,
} from '../../../core/models/working-hours.model';

@Component({
  selector: 'app-working-hours-picker',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './working-hours-picker.component.html',
  styleUrls: ['./working-hours-picker.component.scss'],
})
export class WorkingHoursPickerComponent implements OnChanges {
  @Input() value = 'Lun - Sáb · 9:00 AM - 7:30 PM';
  @Output() valueChange = new EventEmitter<string>();

  @Input() overrides: ScheduleOverride[] = [];
  @Output() overridesChange = new EventEmitter<ScheduleOverride[]>();

  readonly weekDays = WEEK_DAYS;
  readonly reasonPresets = ['Feriado', 'Emergencia', 'Vacaciones', 'Medio día'];

  days: DayKey[] = ['lun', 'mar', 'mie', 'jue', 'vie', 'sab'];
  openTime = '09:00';
  closeTime = '19:30';

  isAddingOverride = false;
  overrideRangeMode: 'single' | 'multi' = 'single';
  overrideStartDate = toLocalDateKey();
  overrideEndDate = toLocalDateKey();
  overrideIsClosed = true;
  overrideOpenTime = '09:00';
  overrideCloseTime = '15:00';
  overrideReason = '';

  private lastEmitted = '';

  get summary(): string {
    return formatWorkingHours({
      days: this.days,
      openTime: this.openTime,
      closeTime: this.closeTime,
    });
  }

  get sortedOverrides(): ScheduleOverride[] {
    return [...(this.overrides ?? [])].sort((a, b) => a.startDate.localeCompare(b.startDate));
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['value'] && this.value !== this.lastEmitted) {
      const parsed = parseWorkingHours(this.value);
      this.days = parsed.days;
      this.openTime = parsed.openTime;
      this.closeTime = parsed.closeTime;
    }
  }

  isDayActive(day: DayKey): boolean {
    return this.days.includes(day);
  }

  toggleDay(day: DayKey): void {
    if (this.days.includes(day)) {
      if (this.days.length <= 1) return;
      this.days = this.days.filter((d) => d !== day);
    } else {
      const next = new Set<DayKey>([...this.days, day]);
      this.days = this.weekDays.filter((d) => next.has(d.key)).map((d) => d.key);
    }
    this.emit();
  }

  applyPreset(preset: 'mon-sat' | 'mon-fri' | 'all'): void {
    if (preset === 'mon-sat') {
      this.days = ['lun', 'mar', 'mie', 'jue', 'vie', 'sab'];
    } else if (preset === 'mon-fri') {
      this.days = ['lun', 'mar', 'mie', 'jue', 'vie'];
    } else {
      this.days = this.weekDays.map((d) => d.key);
    }
    this.emit();
  }

  onTimeChanged(): void {
    this.emit();
  }

  toggleOverrideForm(): void {
    this.isAddingOverride = !this.isAddingOverride;
    if (this.isAddingOverride) {
      const today = toLocalDateKey();
      this.overrideRangeMode = 'single';
      this.overrideStartDate = today;
      this.overrideEndDate = today;
      this.overrideIsClosed = true;
      this.overrideOpenTime = this.openTime;
      this.overrideCloseTime = '15:00';
      this.overrideReason = '';
    }
  }

  onStartDateChanged(): void {
    if (this.overrideRangeMode === 'single' || this.overrideEndDate < this.overrideStartDate) {
      this.overrideEndDate = this.overrideStartDate;
    }
  }

  setRangeMode(mode: 'single' | 'multi'): void {
    this.overrideRangeMode = mode;
    if (mode === 'single') {
      this.overrideEndDate = this.overrideStartDate;
    } else if (this.overrideEndDate < this.overrideStartDate) {
      this.overrideEndDate = this.overrideStartDate;
    }
  }

  selectReasonPreset(reason: string): void {
    this.overrideReason = reason;
    if (reason === 'Medio día') {
      this.overrideIsClosed = false;
      this.overrideOpenTime = this.openTime;
      this.overrideCloseTime = '13:00';
    }
  }

  saveOverride(): void {
    if (!this.overrideStartDate) return;
    const endDate =
      this.overrideRangeMode === 'multi' && this.overrideEndDate >= this.overrideStartDate
        ? this.overrideEndDate
        : this.overrideStartDate;

    const item: ScheduleOverride = {
      id: `ov-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      startDate: this.overrideStartDate,
      endDate,
      isClosed: this.overrideIsClosed,
      ...(this.overrideIsClosed
        ? {}
        : {
            openTime: this.overrideOpenTime || this.openTime,
            closeTime: this.overrideCloseTime || '15:00',
          }),
      ...(this.overrideReason.trim() ? { reason: this.overrideReason.trim() } : {}),
    };

    const next = [...(this.overrides ?? []), item].sort((a, b) =>
      a.startDate.localeCompare(b.startDate)
    );
    this.overrides = next;
    this.overridesChange.emit(next);
    this.isAddingOverride = false;
  }

  removeOverride(id: string): void {
    const next = (this.overrides ?? []).filter((ov) => ov.id !== id);
    this.overrides = next;
    this.overridesChange.emit(next);
  }

  formatOverride(ov: ScheduleOverride): string {
    return formatScheduleOverride(ov);
  }

  private emit(): void {
    const formatted = this.summary;
    this.lastEmitted = formatted;
    this.valueChange.emit(formatted);
  }
}

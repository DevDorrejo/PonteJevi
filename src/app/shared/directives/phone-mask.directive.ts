import { Directive, ElementRef, HostListener, Optional, inject } from '@angular/core';
import { NgControl } from '@angular/forms';
import { formatPhoneNumber } from '../../core/models/phone.model';

@Directive({
  selector: 'input[appPhoneMask]',
  standalone: true,
})
export class PhoneMaskDirective {
  private el = inject(ElementRef<HTMLInputElement>);
  private ngControl = inject(NgControl, { optional: true });

  constructor() {
    // Also supports explicit optional injection cleanly under Angular DI.
    void this.ngControl;
  }

  @HostListener('input')
  onInput(): void {
    this.applyMask();
  }

  @HostListener('blur')
  onBlur(): void {
    this.applyMask();
  }

  private applyMask(): void {
    const input = this.el.nativeElement;
    const formatted = formatPhoneNumber(input.value);
    if (input.value !== formatted) {
      input.value = formatted;
    }
    const control = this.ngControl?.control;
    if (control && control.value !== formatted) {
      control.setValue(formatted, { emitModelToViewChange: false });
    }
  }
}

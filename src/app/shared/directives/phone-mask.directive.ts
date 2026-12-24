import { Directive, ElementRef, HostListener, Input, inject } from '@angular/core';
import { NgControl } from '@angular/forms';
import { formatPhoneForCountry } from '../../core/models/phone.model';

@Directive({
  selector: 'input[appPhoneMask]',
  standalone: true,
})
export class PhoneMaskDirective {
  private el = inject(ElementRef<HTMLInputElement>);
  private ngControl = inject(NgControl, { optional: true });

  @Input() phoneDialCode = '+1';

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
    const formatted = formatPhoneForCountry(input.value, this.phoneDialCode || '+1');
    if (input.value !== formatted) {
      input.value = formatted;
    }
    const control = this.ngControl?.control;
    if (control && control.value !== formatted) {
      control.setValue(formatted, { emitModelToViewChange: false });
    }
  }
}

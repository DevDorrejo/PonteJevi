import {
  AfterViewInit,
  Directive,
  ElementRef,
  EventEmitter,
  Input,
  NgZone,
  OnDestroy,
  Output,
  Renderer2,
  inject,
} from '@angular/core';

// Observa el puntero sin capturar los gestos de swipe o desplazamiento de Ionic.
@Directive({
  selector: '[appLongPress]',
  standalone: true,
})
export class LongPressDirective implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  private renderer = inject(Renderer2);
  private ngZone = inject(NgZone);

  @Input() longPressDurationMs = 600;
  @Output() longPressTriggered = new EventEmitter<void>();

  private pressTimer?: ReturnType<typeof setTimeout>;
  private activePointerId?: number;
  private startX = 0;
  private startY = 0;
  private removeListeners: Array<() => void> = [];

  ngAfterViewInit(): void {
    const el = this.host.nativeElement;

    this.ngZone.runOutsideAngular(() => {
      this.removeListeners.push(
        this.renderer.listen(el, 'pointerdown', (ev: PointerEvent) => {
          if (!ev.isPrimary || (ev.button !== 0 && ev.pointerType === 'mouse')) {
            this.cancelPress();
            return;
          }
          this.beginPress(ev);
        }),
        this.renderer.listen('document', 'pointermove', (ev: PointerEvent) => {
          if (
            ev.pointerId === this.activePointerId &&
            Math.hypot(ev.clientX - this.startX, ev.clientY - this.startY) > 10
          ) {
            this.cancelPress();
          }
        }),
        this.renderer.listen('document', 'pointerup', () => this.cancelPress()),
        this.renderer.listen('document', 'pointercancel', () => this.cancelPress()),
        this.renderer.listen('window', 'blur', () => this.cancelPress()),
        this.renderer.listen(el, 'contextmenu', (ev: Event) => ev.preventDefault())
      );
    });
  }

  ngOnDestroy(): void {
    this.cancelPress();
    for (const unlisten of this.removeListeners) {
      unlisten();
    }
    this.removeListeners = [];
  }

  private beginPress(event: PointerEvent): void {
    this.cancelPress();
    this.activePointerId = event.pointerId;
    this.startX = event.clientX;
    this.startY = event.clientY;
    this.host.nativeElement.classList.add('pj-pressing');

    this.pressTimer = setTimeout(() => {
      this.pressTimer = undefined;
      this.host.nativeElement.classList.remove('pj-pressing');
      this.ngZone.run(() => {
        this.longPressTriggered.emit();
      });
    }, this.longPressDurationMs);
  }

  private cancelPress(): void {
    this.clearTimer();
    this.activePointerId = undefined;
    this.host.nativeElement.classList.remove('pj-pressing');
  }

  private clearTimer(): void {
    if (this.pressTimer !== undefined) {
      clearTimeout(this.pressTimer);
      this.pressTimer = undefined;
    }
  }
}

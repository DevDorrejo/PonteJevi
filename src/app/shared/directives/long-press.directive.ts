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
import { Gesture, GestureController } from '@ionic/angular/standalone';

// Directiva para detectar presión prolongada (long-press) usando GestureController de Ionic
@Directive({
  selector: '[appLongPress]',
  standalone: true,
})
export class LongPressDirective implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  private gestureCtrl = inject(GestureController);
  private renderer = inject(Renderer2);
  private ngZone = inject(NgZone);

  @Input() longPressDurationMs = 600;
  @Output() longPressTriggered = new EventEmitter<void>();

  private gesture?: Gesture;
  private pressTimer?: ReturnType<typeof setTimeout>;
  private fired = false;
  private removeListeners: Array<() => void> = [];

  ngAfterViewInit(): void {
    const el = this.host.nativeElement;

    // Usamos GestureController para cancelar si el usuario desliza o suelta dentro del item-sliding
    this.gesture = this.gestureCtrl.create({
      el,
      threshold: 0,
      gestureName: 'long-press',
      onMove: (ev) => {
        if (!this.fired && Math.hypot(ev.deltaX, ev.deltaY) > 10) {
          this.cancelPress();
        }
      },
      onEnd: () => {
        this.cancelPress();
      },
    });
    this.gesture.enable(true);

    // Iniciamos el temporizador al primer pointerdown para que no dependa de mover el dedo
    this.ngZone.runOutsideAngular(() => {
      this.removeListeners.push(
        this.renderer.listen(el, 'pointerdown', (ev: PointerEvent) => {
          if (ev.button !== 0 && ev.pointerType === 'mouse') {
            return;
          }
          this.beginPress();
        }),
        this.renderer.listen(el, 'pointerup', () => this.cancelPress()),
        this.renderer.listen(el, 'pointercancel', () => this.cancelPress()),
        this.renderer.listen(el, 'contextmenu', (ev: Event) => ev.preventDefault())
      );
    });
  }

  ngOnDestroy(): void {
    this.cancelPress();
    this.gesture?.destroy();
    for (const unlisten of this.removeListeners) {
      unlisten();
    }
    this.removeListeners = [];
  }

  private beginPress(): void {
    this.clearTimer();
    this.fired = false;
    this.host.nativeElement.classList.add('pj-pressing');

    this.pressTimer = setTimeout(() => {
      this.fired = true;
      this.host.nativeElement.classList.remove('pj-pressing');
      this.ngZone.run(() => {
        this.longPressTriggered.emit();
      });
    }, this.longPressDurationMs);
  }

  private cancelPress(): void {
    this.clearTimer();
    this.host.nativeElement.classList.remove('pj-pressing');
  }

  private clearTimer(): void {
    if (this.pressTimer !== undefined) {
      clearTimeout(this.pressTimer);
      this.pressTimer = undefined;
    }
  }
}

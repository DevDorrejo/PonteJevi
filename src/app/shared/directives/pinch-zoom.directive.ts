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

// Directiva para hacer zoom con pellizco (pinch), doble toque y mover la imagen ampliada
@Directive({
  selector: '[appPinchZoom]',
  standalone: true,
  exportAs: 'appPinchZoom',
})
export class PinchZoomDirective implements AfterViewInit, OnDestroy {
  private host = inject(ElementRef<HTMLElement>);
  private gestureCtrl = inject(GestureController);
  private renderer = inject(Renderer2);
  private ngZone = inject(NgZone);

  @Input() minScale = 1;
  @Input() maxScale = 5;
  @Output() zoomChange = new EventEmitter<number>();

  private panGesture?: Gesture;
  private currentScale = 1;
  private translateX = 0;
  private translateY = 0;
  private panStartX = 0;
  private panStartY = 0;
  private initialPinchDistance = 0;
  private initialPinchScale = 1;
  private lastTapAt = 0;
  private removeListeners: Array<() => void> = [];

  ngAfterViewInit(): void {
    const el = this.host.nativeElement;
    this.renderer.setStyle(el, 'transform-origin', 'center center');
    this.renderer.setStyle(el, 'touch-action', 'none');
    this.renderer.setStyle(el, 'will-change', 'transform');

    // Usamos GestureController para mover la imagen cuando ya tiene zoom
    this.panGesture = this.gestureCtrl.create({
      el,
      threshold: 2,
      gestureName: 'pinch-zoom',
      onStart: () => {
        this.panStartX = this.translateX;
        this.panStartY = this.translateY;
      },
      onMove: (ev) => {
        if (this.currentScale <= 1.02) {
          return;
        }
        const maxOffset = (this.currentScale - 1) * 140;
        this.translateX = this.clamp(this.panStartX + ev.deltaX, -maxOffset, maxOffset);
        this.translateY = this.clamp(this.panStartY + ev.deltaY, -maxOffset, maxOffset);
        this.applyTransform(false);
      },
    });
    this.panGesture.enable(true);

    // Calculamos la distancia entre los dos dedos para escalar entre 1x y 5x
    this.ngZone.runOutsideAngular(() => {
      this.removeListeners.push(
        this.renderer.listen(el, 'touchstart', (ev: TouchEvent) => this.onTouchStart(ev)),
        this.renderer.listen(el, 'touchmove', (ev: TouchEvent) => this.onTouchMove(ev)),
        this.renderer.listen(el, 'touchend', (ev: TouchEvent) => this.onTouchEnd(ev)),
        this.renderer.listen(el, 'wheel', (ev: WheelEvent) => this.onWheel(ev)),
        this.renderer.listen(el, 'dblclick', () => this.toggleQuickZoom())
      );
    });
  }

  ngOnDestroy(): void {
    this.panGesture?.destroy();
    for (const unlisten of this.removeListeners) {
      unlisten();
    }
    this.removeListeners = [];
  }

  setScale(scale: number): void {
    this.currentScale = this.clamp(Number(scale.toFixed(2)), this.minScale, this.maxScale);
    if (this.currentScale <= 1.01) {
      this.currentScale = 1;
      this.translateX = 0;
      this.translateY = 0;
    }
    this.applyTransform(true);
    this.emitZoom();
  }

  resetZoom(): void {
    this.setScale(1);
  }

  toggleQuickZoom(): void {
    this.setScale(this.currentScale > 1.3 ? 1 : 2.5);
  }

  private onTouchStart(ev: TouchEvent): void {
    if (ev.touches.length === 2) {
      ev.preventDefault();
      this.initialPinchDistance = this.getTouchDistance(ev.touches[0], ev.touches[1]);
      this.initialPinchScale = this.currentScale;
    } else if (ev.touches.length === 1) {
      const now = Date.now();
      if (now - this.lastTapAt < 280) {
        this.toggleQuickZoom();
      }
      this.lastTapAt = now;
    }
  }

  private onTouchMove(ev: TouchEvent): void {
    if (ev.touches.length === 2 && this.initialPinchDistance > 0) {
      ev.preventDefault();
      const distance = this.getTouchDistance(ev.touches[0], ev.touches[1]);
      const factor = distance / this.initialPinchDistance;
      this.currentScale = this.clamp(
        Number((this.initialPinchScale * factor).toFixed(2)),
        this.minScale,
        this.maxScale
      );
      if (this.currentScale <= 1.01) {
        this.translateX = 0;
        this.translateY = 0;
      }
      this.applyTransform(false);
      this.emitZoom();
    }
  }

  private onTouchEnd(ev: TouchEvent): void {
    if (ev.touches.length < 2) {
      this.initialPinchDistance = 0;
      if (this.currentScale < 1.04) {
        this.resetZoom();
      }
    }
  }

  private onWheel(ev: WheelEvent): void {
    if (!ev.ctrlKey && !ev.metaKey) {
      return;
    }
    ev.preventDefault();
    const delta = ev.deltaY < 0 ? 0.25 : -0.25;
    this.setScale(this.currentScale + delta);
  }

  private getTouchDistance(a: Touch, b: Touch): number {
    return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  }

  private applyTransform(animate: boolean): void {
    const el = this.host.nativeElement;
    this.renderer.setStyle(el, 'transition', animate ? 'transform 180ms ease-out' : 'none');
    this.renderer.setStyle(
      el,
      'transform',
      `translate3d(${this.translateX}px, ${this.translateY}px, 0) scale(${this.currentScale})`
    );
  }

  private emitZoom(): void {
    this.ngZone.run(() => {
      this.zoomChange.emit(this.currentScale);
    });
  }

  private clamp(val: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, val));
  }
}

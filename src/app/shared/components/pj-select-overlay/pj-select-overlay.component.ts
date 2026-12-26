import { CommonModule } from '@angular/common';
import { Component, ElementRef, NgZone, OnDestroy, OnInit, ViewChild, inject, signal } from '@angular/core';
import { IonIcon } from '@ionic/angular/standalone';

interface SelectOptionItem {
  index: number;
  label: string;
  disabled: boolean;
  selected: boolean;
}

@Component({
  selector: 'app-pj-select-overlay',
  standalone: true,
  imports: [CommonModule, IonIcon],
  template: `
    <div #layer class="pj-sel-layer">
    @if (isOpen()) {
      <div class="pj-sel-backdrop" (click)="close()"></div>
      <div
        #menu
        id="pj-select-options"
        class="pj-sel-menu"
        [class.pj-sel-above]="bottom() !== null"
        role="listbox"
        [attr.aria-labelledby]="labelledBy()"
        [attr.aria-label]="labelledBy() ? null : menuLabel()"
        [style.left.px]="left()"
        [style.width.px]="width()"
        [style.top.px]="top()"
        [style.bottom.px]="bottom()"
        [style.max-height.px]="maxHeight()"
      >
        @for (opt of options(); track opt.index) {
          <button
            type="button"
            role="option"
            [id]="'pj-select-option-' + opt.index"
            class="pj-sel-option"
            [class.selected]="opt.selected"
            [class.pj-sel-focused]="activeIndex() === opt.index"
            [disabled]="opt.disabled"
            [attr.aria-selected]="opt.selected"
            (click)="choose(opt.index)"
          >
            <span class="pj-sel-label">{{ opt.label }}</span>
            @if (opt.selected) {
              <ion-icon name="checkmark-outline" aria-hidden="true"></ion-icon>
            }
          </button>
        }
      </div>
    }
    </div>
  `,
  styles: [
    `
      .pj-sel-layer {
        position: fixed;
        inset: 0;
        z-index: 30000;
        pointer-events: none;
      }

      .pj-sel-layer.pj-sel-dialog-layer,
      .pj-sel-backdrop {
        position: absolute;
        inset: 0;
      }

      .pj-sel-backdrop {
        pointer-events: auto;
      }

      .pj-sel-menu {
        position: absolute;
        z-index: 1;
        box-sizing: border-box;
        pointer-events: auto;
        background: var(--pj-select-menu-bg);
        border: 1.5px solid var(--pj-gold);
        border-radius: 0 0 12px 12px;
        box-shadow:
          0 18px 44px rgba(0, 0, 0, 0.78),
          0 0 0 1px rgba(218, 185, 120, 0.2);
        overflow-y: auto;
        -webkit-overflow-scrolling: touch;
        --pj-select-reveal: inset(0 0 100%);
        animation: pj-select-reveal 180ms ease-out;
      }

      .pj-sel-menu.pj-sel-above {
        --pj-select-reveal: inset(100% 0 0);
        border-radius: 12px 12px 0 0;
      }

      @keyframes pj-select-reveal {
        from { clip-path: var(--pj-select-reveal); opacity: 0.65; }
        to { clip-path: inset(0); opacity: 1; }
      }

      @media (prefers-reduced-motion: reduce) {
        .pj-sel-menu {
          animation: none;
        }
      }

      .pj-sel-option {
        width: 100%;
        min-height: 48px;
        padding: 10px 14px;
        border: 0;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        background: transparent;
        color: var(--pj-light);
        font: var(--pj-font-control);
        text-align: left;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        cursor: pointer;
      }

      .pj-sel-option:last-child {
        border-bottom: 0;
      }

      .pj-sel-option:active {
        background: rgba(218, 185, 120, 0.14);
      }

      .pj-sel-option.selected {
        background: var(--pj-select-option-selected-bg);
        color: #dab978;
        font-weight: 700;
      }

      .pj-sel-option.pj-sel-focused {
        outline: 2px solid #dab978;
        outline-offset: -2px;
      }

      .pj-sel-option:disabled {
        opacity: 0.42;
        cursor: not-allowed;
      }

      .pj-sel-label {
        flex: 1;
        min-width: 0;
      }

      .pj-sel-option ion-icon {
        font-size: 1.05rem;
        color: #dab978;
        flex-shrink: 0;
      }
    `,
  ],
})
export class PjSelectOverlayComponent implements OnInit, OnDestroy {
  private ngZone = inject(NgZone);
  private host = inject(ElementRef<HTMLElement>);
  @ViewChild('layer', { static: true }) private layer!: ElementRef<HTMLElement>;
  @ViewChild('menu') private menu?: ElementRef<HTMLElement>;

  isOpen = signal(false);
  labelledBy = signal<string | null>(null);
  menuLabel = signal('Opciones');
  options = signal<SelectOptionItem[]>([]);
  activeIndex = signal<number | null>(null);
  left = signal(12);
  width = signal(240);
  top = signal<number | null>(null);
  bottom = signal<number | null>(null);
  maxHeight = signal(280);

  private activeSelect: HTMLSelectElement | null = null;
  private activeModal: HTMLElement | null = null;

  private readonly onMouseDown = (event: MouseEvent): void => {
    const sel = this.getEligibleSelect(event.target);
    if (!sel) return;
    event.preventDefault();
  };

  private readonly onClick = (event: MouseEvent): void => {
    const sel = this.getEligibleSelect(event.target);
    if (!sel) return;
    event.preventDefault();
    event.stopPropagation();
    this.ngZone.run(() => {
      if (this.isOpen() && this.activeSelect === sel) {
        this.close();
      } else {
        this.openFor(sel);
      }
    });
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && this.isOpen()) {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.ngZone.run(() => this.close());
      return;
    }
    const sel = this.getEligibleSelect(event.target);
    if (!sel) return;
    if (this.isOpen() && sel === this.activeSelect) {
      if (event.key === 'Tab') {
        this.ngZone.run(() => this.close(false));
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        const index = this.activeIndex();
        if (index !== null) this.ngZone.run(() => this.choose(index));
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const enabled = this.options().filter((opt) => !opt.disabled);
        const index = enabled.findIndex((opt) => opt.index === this.activeIndex());
        const next = Math.min(enabled.length - 1, Math.max(0, index + (event.key === 'ArrowDown' ? 1 : -1)));
        const option = enabled[next];
        if (option) this.ngZone.run(() => this.setActiveOption(option.index));
        return;
      }
    }
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.ngZone.run(() => this.openFor(sel));
    }
  };

  private readonly onViewportChange = (event: Event): void => {
    if (this.isOpen() && !(event.target instanceof Node && this.layer.nativeElement.contains(event.target))) {
      this.ngZone.run(() => this.positionMenu());
    }
  };

  private readonly onModalDismiss = (): void => {
    this.ngZone.run(() => this.close(false));
  };

  ngOnInit(): void {
    document.addEventListener('mousedown', this.onMouseDown, true);
    document.addEventListener('click', this.onClick, true);
    document.addEventListener('keydown', this.onKeyDown, true);
    document.addEventListener('scroll', this.onViewportChange, true);
    window.addEventListener('resize', this.onViewportChange);
    window.visualViewport?.addEventListener('resize', this.onViewportChange);
  }

  ngOnDestroy(): void {
    this.close(false);
    document.removeEventListener('mousedown', this.onMouseDown, true);
    document.removeEventListener('click', this.onClick, true);
    document.removeEventListener('keydown', this.onKeyDown, true);
    document.removeEventListener('scroll', this.onViewportChange, true);
    window.removeEventListener('resize', this.onViewportChange);
    window.visualViewport?.removeEventListener('resize', this.onViewportChange);
  }

  choose(index: number): void {
    const sel = this.activeSelect;
    const item = this.options().find((o) => o.index === index);
    if (!sel || !item || item.disabled) return;
    sel.selectedIndex = index;
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    this.close();
  }

  close(restoreFocus = true): void {
    const select = this.activeSelect;
    select?.removeAttribute('aria-controls');
    select?.removeAttribute('aria-expanded');
    select?.removeAttribute('aria-activedescendant');
    select?.removeAttribute('data-pj-select-placement');
    this.isOpen.set(false);
    this.activeSelect = null;
    this.options.set([]);
    this.activeIndex.set(null);
    if (this.activeModal) {
      this.activeModal.removeEventListener('ionModalWillDismiss', this.onModalDismiss);
      this.activeModal = null;
      const layer = this.layer.nativeElement;
      this.host.nativeElement.append(layer);
      layer.classList.remove('pj-sel-dialog-layer');
    }
    if (restoreFocus && select?.isConnected) select.focus({ preventScroll: true });
  }

  private setActiveOption(index: number): void {
    this.activeIndex.set(index);
    const id = `pj-select-option-${index}`;
    this.activeSelect?.setAttribute('aria-activedescendant', id);
    requestAnimationFrame(() => {
      const menu = this.menu?.nativeElement;
      const option = menu?.querySelector<HTMLElement>(`#${id}`);
      if (this.activeIndex() !== index || !menu || !option) return;
      const rect = option.getBoundingClientRect();
      const bounds = menu.getBoundingClientRect();
      if (rect.top < bounds.top) menu.scrollTop -= bounds.top - rect.top;
      if (rect.bottom > bounds.bottom) menu.scrollTop += rect.bottom - bounds.bottom;
    });
  }

  private getEligibleSelect(target: EventTarget | null): HTMLSelectElement | null {
    if (!(target instanceof HTMLSelectElement)) return null;
    if (target.disabled || target.multiple || target.hasAttribute('data-native-select')) return null;
    return target;
  }

  private openFor(selectEl: HTMLSelectElement): void {
    const opts: SelectOptionItem[] = Array.from(selectEl.options).map((opt, idx) => ({
      index: idx,
      label: (opt.textContent ?? '').trim(),
      disabled: opt.disabled || (opt.parentElement instanceof HTMLOptGroupElement && opt.parentElement.disabled),
      selected: idx === selectEl.selectedIndex,
    }));
    if (opts.length === 0) return;

    this.close(false);
    this.activeSelect = selectEl;
    this.options.set(opts);
    this.labelledBy.set(selectEl.getAttribute('aria-labelledby'));
    this.menuLabel.set(selectEl.getAttribute('aria-label') ??
      selectEl.labels?.[0]?.querySelector('span')?.textContent?.trim() ?? 'Opciones');
    this.activeModal = selectEl.closest('ion-modal');
    if (this.activeModal) {
      const layer = this.layer.nativeElement;
      layer.classList.add('pj-sel-dialog-layer');
      this.activeModal.append(layer);
      this.activeModal.addEventListener('ionModalWillDismiss', this.onModalDismiss);
    }

    this.positionMenu();
    if (!this.activeSelect) return;
    this.isOpen.set(true);
    selectEl.setAttribute('aria-controls', 'pj-select-options');
    selectEl.setAttribute('aria-expanded', 'true');
    const active = opts.find((opt) => opt.selected && !opt.disabled) ?? opts.find((opt) => !opt.disabled);
    if (active) this.setActiveOption(active.index);
    selectEl.focus({ preventScroll: true });
  }

  private positionMenu(): void {
    const field = this.activeSelect;
    if (!field) return;
    const rect = field.getBoundingClientRect();
    const layer = this.layer.nativeElement.getBoundingClientRect();
    const dialog = this.activeModal?.shadowRoot?.querySelector('[part~="content"]')?.getBoundingClientRect();
    const viewport = window.visualViewport;
    const viewportTop = viewport?.offsetTop ?? 0;
    const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
    const top = Math.max(layer.top, dialog?.top ?? layer.top, viewportTop);
    const bottom = Math.min(layer.bottom, dialog?.bottom ?? layer.bottom, viewportBottom);
    if (!field.isConnected || !rect.width || rect.bottom <= top || rect.top >= bottom) {
      this.close(false);
      return;
    }

    const spaceBelow = Math.max(0, bottom - rect.bottom);
    const spaceAbove = Math.max(0, rect.top - top);
    const opensBelow = spaceBelow >= Math.min(this.options().length * 48, 192) || spaceBelow >= spaceAbove;
    this.width.set(Math.min(rect.width, layer.width));
    this.left.set(Math.max(0, Math.min(rect.left - layer.left, layer.width - this.width())));
    this.top.set(opensBelow ? rect.bottom - layer.top - 1 : null);
    this.bottom.set(opensBelow ? null : layer.bottom - rect.top - 1);
    this.maxHeight.set(Math.min(280, opensBelow ? spaceBelow : spaceAbove));
    field.setAttribute('data-pj-select-placement', opensBelow ? 'below' : 'above');
  }
}

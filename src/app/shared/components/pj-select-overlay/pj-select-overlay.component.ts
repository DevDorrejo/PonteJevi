import { CommonModule } from '@angular/common';
import { Component, NgZone, OnDestroy, OnInit, inject, signal } from '@angular/core';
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
    @if (isOpen()) {
      <div class="pj-sel-backdrop" (click)="close()"></div>
      <div
        id="pj-select-options"
        class="pj-sel-menu"
        [class.pj-sel-attached]="attached()"
        [class.pj-sel-above]="bottom() !== null"
        role="listbox"
        [attr.aria-labelledby]="labelledBy()"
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
  `,
  styles: [
    `
      .pj-sel-backdrop {
        position: fixed;
        inset: 0;
        z-index: 29999;
        background: transparent;
      }

      .pj-sel-menu {
        position: fixed;
        z-index: 30000;
        background: var(--pj-select-menu-bg);
        border: 1.5px solid var(--pj-gold);
        border-radius: 14px;
        box-shadow:
          0 18px 44px rgba(0, 0, 0, 0.78),
          0 0 0 1px rgba(218, 185, 120, 0.2);
        overflow-y: auto;
        -webkit-overflow-scrolling: touch;
        padding: 4px 0;
      }

      .pj-sel-menu.pj-sel-attached {
        --pj-select-reveal: inset(0 0 100%);
        border-radius: 0 0 12px 12px;
        padding: 0;
        animation: pj-select-reveal 180ms ease-out;
      }

      .pj-sel-menu.pj-sel-attached.pj-sel-above {
        --pj-select-reveal: inset(100% 0 0);
        border-radius: 12px 12px 0 0;
      }

      @keyframes pj-select-reveal {
        from { clip-path: var(--pj-select-reveal); opacity: 0.65; }
        to { clip-path: inset(0); opacity: 1; }
      }

      @media (prefers-reduced-motion: reduce) {
        .pj-sel-menu.pj-sel-attached {
          animation: none;
        }
      }

      .pj-sel-option {
        width: 100%;
        min-height: 46px;
        padding: 10px 14px;
        border: 0;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        background: transparent;
        color: #f7f4ec;
        font-size: 0.9rem;
        font-weight: 500;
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

      .pj-sel-attached .pj-sel-option {
        min-height: 48px;
        font-size: 1rem;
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

  isOpen = signal(false);
  attached = signal(false);
  labelledBy = signal<string | null>(null);
  options = signal<SelectOptionItem[]>([]);
  activeIndex = signal<number | null>(null);
  left = signal(12);
  width = signal(240);
  top = signal<number | null>(null);
  bottom = signal<number | null>(null);
  maxHeight = signal(280);

  private activeSelect: HTMLSelectElement | null = null;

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
      this.ngZone.run(() => this.close());
      return;
    }
    const sel = this.getEligibleSelect(event.target);
    if (!sel) return;
    if (this.isOpen() && sel === this.activeSelect) {
      if (event.key === 'Tab') {
        this.ngZone.run(() => this.close());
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

  private readonly onResize = (): void => {
    if (this.isOpen()) {
      this.ngZone.run(() => this.close());
    }
  };

  ngOnInit(): void {
    document.addEventListener('mousedown', this.onMouseDown, true);
    document.addEventListener('click', this.onClick, true);
    document.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('resize', this.onResize);
  }

  ngOnDestroy(): void {
    document.removeEventListener('mousedown', this.onMouseDown, true);
    document.removeEventListener('click', this.onClick, true);
    document.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('resize', this.onResize);
  }

  choose(index: number): void {
    const sel = this.activeSelect;
    const item = this.options().find((o) => o.index === index);
    if (!sel || !item || item.disabled) return;
    const restoreFocus = this.attached();
    sel.selectedIndex = index;
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    this.close();
    if (restoreFocus) sel.focus({ preventScroll: true });
  }

  close(): void {
    this.activeSelect?.removeAttribute('aria-controls');
    this.activeSelect?.removeAttribute('aria-expanded');
    this.activeSelect?.removeAttribute('aria-activedescendant');
    this.activeSelect?.removeAttribute('data-pj-select-placement');
    this.isOpen.set(false);
    this.activeSelect = null;
    this.options.set([]);
    this.activeIndex.set(null);
  }

  private setActiveOption(index: number): void {
    this.activeIndex.set(index);
    const id = `pj-select-option-${index}`;
    this.activeSelect?.setAttribute('aria-activedescendant', id);
    requestAnimationFrame(() => {
      if (this.activeIndex() === index) {
        document.getElementById(id)?.scrollIntoView({ block: 'nearest' });
      }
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
      disabled: opt.disabled,
      selected: idx === selectEl.selectedIndex,
    }));
    if (opts.length === 0) return;

    const rect = selectEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const attached = selectEl.hasAttribute('data-pj-select-attached');
    const gap = attached ? -1 : 6;
    const menuWidth = Math.min(attached ? rect.width : Math.max(rect.width, 220), vw - 24);
    const menuLeft = Math.max(12, Math.min(rect.left, vw - menuWidth - 12));
    const spaceBelow = vh - rect.bottom - 14;
    const spaceAbove = rect.top - 14;
    const estimated = Math.min(opts.length * 48 + 12, 280);
    const opensBelow = spaceBelow >= Math.min(estimated, 180) || spaceBelow >= spaceAbove;
    const availableSpace = opensBelow ? spaceBelow : spaceAbove;

    this.close();
    this.activeSelect = selectEl;
    this.options.set(opts);
    this.attached.set(attached);
    this.labelledBy.set(selectEl.getAttribute('aria-labelledby'));
    this.width.set(menuWidth);
    this.left.set(menuLeft);

    this.top.set(opensBelow ? rect.bottom + gap : null);
    this.bottom.set(opensBelow ? null : vh - rect.top + gap);
    this.maxHeight.set(Math.min(280, Math.max(attached ? 0 : 120, availableSpace)));
    if (attached) {
      selectEl.setAttribute('data-pj-select-placement', opensBelow ? 'below' : 'above');
    }

    this.isOpen.set(true);
    selectEl.setAttribute('aria-controls', 'pj-select-options');
    selectEl.setAttribute('aria-expanded', 'true');
    const active = opts.find((opt) => opt.selected && !opt.disabled) ?? opts.find((opt) => !opt.disabled);
    if (active) this.setActiveOption(active.index);
    selectEl.focus({ preventScroll: true });
  }
}

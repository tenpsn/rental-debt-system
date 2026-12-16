import { Component, ElementRef, Injector, OnDestroy, afterNextRender, computed, forwardRef, inject, input, model, output, signal, viewChild } from '@angular/core';
import { ControlValueAccessor, FormsModule, NG_VALUE_ACCESSOR } from '@angular/forms';
import { THAI_MONTHS_LONG, THAI_MONTHS_SHORT, todayIso } from './format';

const PANEL_MIN_WIDTH = 209;
const GAP = 6;

// อ่านปีและเดือนจากข้อความรูปแบบ ปปปป-ดด
function parseMonth(value: string | null | undefined): { year: number; month: number } | null {
  const match = /^(\d{4})-(\d{2})/.exec(value ?? '');
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]) - 1 };
}

function toMonthValue(year: number, month: number): string {
  return `${year}-${String(month + 1).padStart(2, '0')}`;
}

// ช่องเลือกเดือน หน้าตาเดียวกับช่องเลือกวันที่
// ค่าที่ได้เป็นข้อความรูปแบบ ปปปป-ดด
@Component({
  selector: 'app-month-input',
  standalone: true,
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => MonthInputComponent), multi: true }],
  template: `
    <button
      #trigger
      type="button"
      class="di-trigger"
      [class.empty]="!value()"
      [class.active]="open()"
      [disabled]="disabled()"
      [attr.aria-label]="ariaLabel() ? ariaLabel() + ' ' + displayText() : null"
      aria-haspopup="dialog"
      [attr.aria-expanded]="open()"
      (click)="toggle()"
    >
      <span class="di-text">{{ displayText() }}</span>
      <svg class="di-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" />
      </svg>
    </button>

    @if (open()) {
      <div
        #panel
        class="di-panel"
        role="dialog"
        aria-label="เลือกเดือน"
        [style.top.px]="position().top"
        [style.left.px]="position().left"
        [style.width.px]="position().width"
        (keydown.escape)="onEscape($event)"
      >
        <div class="di-head">
          <button type="button" class="di-nav" (click)="shiftYear(-1)" aria-label="ปีก่อน">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
          </button>
          <span class="di-title">พ.ศ. {{ viewYear() + 543 }}</span>
          <button type="button" class="di-nav" (click)="shiftYear(1)" aria-label="ปีถัดไป">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
          </button>
        </div>

        <div class="di-months">
          @for (m of monthsShort; track $index) {
            <button
              type="button"
              class="di-month"
              [class.selected]="isSelectedMonth($index)"
              [class.current]="isCurrentMonth($index)"
              [attr.data-month]="$index"
              [attr.aria-label]="monthsLong[$index] + ' ' + (viewYear() + 543)"
              [attr.aria-pressed]="isSelectedMonth($index)"
              (click)="pickMonth($index)"
            >{{ m }}</button>
          }
        </div>

        <div class="di-foot">
          <button type="button" class="di-link muted" (click)="clear()">ล้าง</button>
          <button type="button" class="di-link" (click)="pickThisMonth()">เดือนนี้</button>
        </div>
      </div>
    }
  `,
  styles: [`
    :host { display: block; position: relative; width: 100%; }

    .di-trigger {
      width: 100%; min-height: 40px; display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 8px 12px; border: 1px solid #d4dce6; border-radius: 8px; background: #fff;
      font: inherit; font-size: 13.5px; color: var(--ink); text-align: left; cursor: pointer;
      transition: border-color .15s, box-shadow .15s;
    }
    .di-trigger:hover:not(:disabled) { border-color: #b9c7d8; }
    .di-trigger:focus-visible, .di-trigger.active { outline: none; border-color: var(--brand); box-shadow: 0 0 0 3px rgba(29,111,214,.12); }
    .di-trigger:disabled { background: #f4f6fa; color: var(--muted); cursor: not-allowed; }
    .di-trigger.empty .di-text { color: #98a5b5; }
    .di-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .di-icon { flex: 0 0 auto; color: var(--brand); opacity: .8; }
    .di-trigger:hover .di-icon, .di-trigger.active .di-icon { opacity: 1; }

    .di-panel {
      position: fixed; z-index: 300; padding: 10px;
      background: #fff; border: 1px solid var(--line); border-radius: 12px;
      box-shadow: 0 16px 40px rgba(16, 24, 40, .16);
      animation: di-in .14s ease-out;
    }
    @keyframes di-in { from { transform: translateY(-4px); } to { transform: none; } }
    @media (prefers-reduced-motion: reduce) { .di-panel { animation: none; } }

    .di-head { display: flex; align-items: center; justify-content: space-between; gap: 4px; margin-bottom: 4px; }
    .di-nav, .di-month, .di-link { font: inherit; border: none; background: none; cursor: pointer; color: var(--ink); }
    .di-nav { width: 30px; height: 30px; border-radius: 7px; display: grid; place-items: center; color: #45566b; }
    .di-nav:hover { background: #f2f6fb; color: var(--brand); }
    .di-title { font-size: 13.5px; font-weight: 600; white-space: nowrap; color: var(--ink); }

    .di-months { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; padding: 4px 0; }
    .di-month { height: 36px; border-radius: 7px; font-size: 12.5px; }
    .di-month:hover { background: #f2f6fb; }
    .di-month.current { color: var(--brand); font-weight: 700; }
    .di-month.selected { background: var(--brand); color: #fff; font-weight: 600; }
    .di-month:focus-visible, .di-nav:focus-visible, .di-link:focus-visible { outline: 2px solid var(--brand); outline-offset: 1px; }

    .di-foot { display: flex; justify-content: space-between; margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--line); }
    .di-link { padding: 4px 8px; border-radius: 6px; font-size: 12.5px; font-weight: 600; color: var(--brand); }
    .di-link:hover { background: var(--brand-soft); }
    .di-link.muted { color: var(--muted); font-weight: 500; }
    .di-link.muted:hover { background: #f2f6fb; color: var(--ink); }

    /* จอสัมผัสให้ปุ่มสูงขึ้น กดด้วยนิ้วได้ง่าย */
    @media (pointer: coarse) {
      .di-month { height: 44px; }
      .di-nav { width: 36px; height: 36px; }
      .di-link { padding: 8px 10px; }
    }
  `],
})
export class MonthInputComponent implements ControlValueAccessor, OnDestroy {
  readonly ariaLabel = input<string>('');
  readonly placeholder = input<string>('เลือกเดือน');

  private host = inject(ElementRef<HTMLElement>);
  private injector = inject(Injector);
  private trigger = viewChild<ElementRef<HTMLButtonElement>>('trigger');
  private panel = viewChild<ElementRef<HTMLDivElement>>('panel');

  readonly monthsShort = THAI_MONTHS_SHORT;
  readonly monthsLong = THAI_MONTHS_LONG;

  readonly value = signal('');
  readonly disabled = signal(false);
  readonly open = signal(false);
  readonly viewYear = signal(new Date().getFullYear());
  readonly position = signal({ top: 0, left: 0, width: PANEL_MIN_WIDTH });

  readonly displayText = computed(() => {
    const parsed = parseMonth(this.value());
    if (!parsed) return this.placeholder();
    return `${THAI_MONTHS_LONG[parsed.month]} ${parsed.year + 543}`;
  });

  private onChange: (value: string) => void = () => {};
  private onTouched: () => void = () => {};
  private readonly outsideHandler = (event: Event) => {
    if (!this.host.nativeElement.contains(event.target as Node)) this.close(false);
  };
  private readonly repositionHandler = () => this.reposition();

  writeValue(value: string | null): void {
    this.value.set(value ?? '');
  }
  registerOnChange(fn: (value: string) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }
  setDisabledState(isDisabled: boolean): void {
    this.disabled.set(isDisabled);
  }

  toggle(): void {
    this.open() ? this.close(true) : this.openPanel();
  }

  private openPanel(): void {
    const base = parseMonth(this.value()) ?? parseMonth(todayIso())!;
    this.viewYear.set(base.year);
    this.open.set(true);
    this.reposition();
    document.addEventListener('mousedown', this.outsideHandler, true);
    document.addEventListener('touchstart', this.outsideHandler, true);
    window.addEventListener('scroll', this.repositionHandler, true);
    window.addEventListener('resize', this.repositionHandler);
    // รอให้แผงแสดงก่อน แล้ววัดความสูงจริงและย้ายโฟกัสไปที่เดือน
    afterNextRender(() => {
      this.reposition();
      const month = this.isSelectedYear() ? parseMonth(this.value())!.month : parseMonth(todayIso())!.month;
      this.panel()?.nativeElement.querySelector<HTMLButtonElement>(`[data-month="${month}"]`)?.focus();
    }, { injector: this.injector });
  }

  close(returnFocus: boolean): void {
    if (!this.open()) return;
    this.open.set(false);
    this.removeListeners();
    this.onTouched();
    if (returnFocus) this.trigger()?.nativeElement.focus();
  }

  ngOnDestroy(): void {
    this.removeListeners();
  }

  private removeListeners(): void {
    document.removeEventListener('mousedown', this.outsideHandler, true);
    document.removeEventListener('touchstart', this.outsideHandler, true);
    window.removeEventListener('scroll', this.repositionHandler, true);
    window.removeEventListener('resize', this.repositionHandler);
  }

  // วางแผงใต้ช่อง ถ้าข้างล่างที่ไม่พอให้เปิดขึ้นข้างบน
  private reposition(): void {
    const triggerEl = this.trigger()?.nativeElement;
    if (!triggerEl) return;
    const rect = triggerEl.getBoundingClientRect();
    const width = Math.min(Math.max(rect.width, PANEL_MIN_WIDTH), window.innerWidth - 24);
    const height = this.panel()?.nativeElement.offsetHeight ?? 220;
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    const spaceBelow = window.innerHeight - rect.bottom - GAP - 8;
    const spaceAbove = rect.top - GAP - 8;
    let top: number;
    if (height <= spaceBelow) top = rect.bottom + GAP;
    else if (height <= spaceAbove) top = rect.top - GAP - height;
    else top = Math.max(8, window.innerHeight - height - 8);
    this.position.set({ top, left, width });
  }

  shiftYear(step: number): void {
    this.viewYear.update((y) => y + step);
  }

  pickMonth(month: number): void {
    this.setValue(toMonthValue(this.viewYear(), month));
  }

  pickThisMonth(): void {
    const now = parseMonth(todayIso())!;
    this.setValue(toMonthValue(now.year, now.month));
  }

  clear(): void {
    this.setValue('');
  }

  onEscape(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.close(true);
  }

  private setValue(next: string): void {
    this.value.set(next);
    this.onChange(next);
    this.close(true);
  }

  private isSelectedYear(): boolean {
    const parsed = parseMonth(this.value());
    return !!parsed && parsed.year === this.viewYear();
  }

  isSelectedMonth(month: number): boolean {
    const parsed = parseMonth(this.value());
    return !!parsed && parsed.year === this.viewYear() && parsed.month === month;
  }

  isCurrentMonth(month: number): boolean {
    const now = parseMonth(todayIso())!;
    return now.year === this.viewYear() && now.month === month;
  }
}

// ช่องตั้งแต่เดือนถึงเดือน วางในแถวตัวกรองของหน้าไหนก็ได้
@Component({
  selector: 'app-month-range',
  standalone: true,
  imports: [FormsModule, MonthInputComponent],
  template: `
    <div class="field">
      <label>ตั้งแต่เดือน</label>
      <app-month-input ariaLabel="ตั้งแต่เดือน" [ngModel]="from()" (ngModelChange)="from.set($event); changed.emit()" />
    </div>
    <div class="field">
      <label>ถึงเดือน</label>
      <app-month-input ariaLabel="ถึงเดือน" [ngModel]="to()" (ngModelChange)="to.set($event); changed.emit()" />
    </div>
  `,
  styles: `:host { display: contents; }`,
})
export class MonthRangeComponent {
  readonly from = model.required<string>();
  readonly to = model.required<string>();
  readonly changed = output<void>();
}

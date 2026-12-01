import { Component, ElementRef, Injector, OnDestroy, afterNextRender, computed, forwardRef, inject, input, output, signal, viewChild } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

export interface SearchOption {
  value: string | number;
  label: string;
  // ข้อความรองที่แสดงตัวเล็กข้างชื่อ และใช้ค้นหาได้ด้วย เช่น จังหวัด
  sub?: string | null;
}

// แสดงรายการไม่เกินจำนวนนี้ต่อครั้ง ให้เปิดเร็วแม้มีลูกค้าเป็นพันราย
const MAX_SHOWN = 80;
const GAP = 4;

@Component({
  selector: 'app-search-select',
  standalone: true,
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => SearchSelectComponent), multi: true }],
  template: `
    <div class="ss-box" [class.active]="open()" [class.disabled]="disabled()">
      <input
        #box
        type="text"
        role="combobox"
        autocomplete="off"
        [attr.aria-expanded]="open()"
        [attr.aria-label]="ariaLabel() || null"
        [placeholder]="open() ? 'พิมพ์เพื่อค้นหา' : emptyLabel()"
        [value]="open() ? query() : selectedLabel()"
        [disabled]="disabled()"
        (click)="openList()"
        (input)="onType($event)"
        (keydown)="onKeydown($event)"
      />
      <svg class="ss-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" />
      </svg>
    </div>

    @if (open()) {
      <div
        #panel
        class="ss-panel"
        role="listbox"
        [style.top.px]="position().top"
        [style.left.px]="position().left"
        [style.width.px]="position().width"
        [style.max-height.px]="position().maxHeight"
      >
        @if (showEmpty()) {
          <button type="button" class="ss-item muted" [class.focus]="focusIndex() === -1"
                  (mousedown)="$event.preventDefault()" (click)="pick(null)">{{ emptyLabel() }}</button>
        }
        @for (o of shown(); track o.value; let i = $index) {
          <button type="button" class="ss-item" [class.focus]="focusIndex() === i" [class.selected]="o.value === value()"
                  [attr.data-index]="i" (mousedown)="$event.preventDefault()" (click)="pick(o)">
            <span>{{ o.label }}</span>
            @if (o.sub) { <small>{{ o.sub }}</small> }
          </button>
        } @empty {
          <div class="ss-none">ไม่พบ "{{ query() }}"</div>
        }
        @if (moreCount() > 0) {
          <div class="ss-none">และอีก {{ moreCount() }} รายการ พิมพ์เพิ่มเพื่อหาให้แคบลง</div>
        }
        @if (createLabel()) {
          <button type="button" class="ss-item ss-create" [class.focus]="focusIndex() === shown().length"
                  [attr.data-index]="shown().length" (mousedown)="$event.preventDefault()" (click)="requestCreate()">
            + {{ createLabel() }}{{ query().trim() ? ' "' + query().trim() + '"' : '' }}
          </button>
        }
      </div>
    }
  `,
  styles: [`
    :host { display: block; position: relative; width: 100%; }
    .ss-box { position: relative; }
    .ss-box input { width: 100%; padding-right: 34px; text-overflow: ellipsis; }
    .ss-box.active input { border-color: var(--brand); box-shadow: 0 0 0 3px rgba(29,111,214,.12); }
    .ss-icon { position: absolute; right: 11px; top: 50%; transform: translateY(-50%); color: var(--brand); opacity: .75; pointer-events: none; }
    .ss-panel {
      position: fixed; z-index: 300; overflow-y: auto; padding: 4px;
      background: #fff; border: 1px solid var(--line); border-radius: 10px;
      box-shadow: 0 16px 40px rgba(16, 24, 40, .16);
    }
    .ss-item {
      display: flex; width: 100%; align-items: baseline; justify-content: space-between; gap: 10px;
      padding: 8px 10px; border: none; border-radius: 7px; background: none;
      font: inherit; font-size: 13.5px; color: var(--ink); text-align: left; cursor: pointer;
    }
    .ss-item small { color: var(--muted); font-size: 12px; white-space: nowrap; }
    .ss-item:hover, .ss-item.focus { background: #f2f6fb; }
    .ss-item.selected { color: var(--brand); font-weight: 600; }
    .ss-item.muted { color: var(--muted); }
    .ss-none { padding: 8px 10px; font-size: 12.5px; color: var(--muted); }
    .ss-create { color: var(--brand); font-weight: 600; border-top: 1px solid var(--line); border-radius: 0 0 7px 7px; margin-top: 2px; }
    @media (pointer: coarse) { .ss-item { padding: 11px 10px; } }
  `],
})
export class SearchSelectComponent implements ControlValueAccessor, OnDestroy {
  readonly options = input<SearchOption[]>([]);
  // ข้อความของตัวเลือกว่าง เช่น ทั้งหมด หรือ เลือกโรงพยาบาล
  readonly emptyLabel = input<string>('— เลือก —');
  // ค่าที่ส่งออกไปเมื่อเลือกตัวเลือกว่าง บางหน้าใช้ null บางหน้าใช้ข้อความว่าง
  readonly emptyValue = input<string | null>(null);
  // ปิดไม่ให้เลือกตัวเลือกว่าง ใช้กับช่องที่ต้องมีค่าเสมอ
  readonly allowEmpty = input<boolean>(true);
  readonly ariaLabel = input<string>('');
  // ถ้าใส่ไว้ จะมีปุ่มเพิ่มรายการใหม่ท้ายรายการ แล้วส่งคำที่พิมพ์ออกไป
  readonly createLabel = input<string>('');
  readonly create = output<string>();

  private host = inject(ElementRef<HTMLElement>);
  private injector = inject(Injector);
  private box = viewChild<ElementRef<HTMLInputElement>>('box');
  private panel = viewChild<ElementRef<HTMLDivElement>>('panel');

  readonly value = signal<string | number | null>(null);
  readonly disabled = signal(false);
  readonly open = signal(false);
  readonly query = signal('');
  readonly focusIndex = signal(-1);
  readonly position = signal({ top: 0, left: 0, width: 240, maxHeight: 320 });

  readonly selectedLabel = computed(() => {
    const v = this.value();
    if (v === null || v === '') return '';
    return this.options().find((o) => o.value === v)?.label ?? '';
  });

  // ค้นหาโดยไม่สนตัวพิมพ์เล็กใหญ่ และค้นทั้งชื่อและข้อความรอง
  private readonly matches = computed(() => {
    const words = this.query().trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return this.options();
    return this.options().filter((o) => {
      const text = `${o.label} ${o.sub ?? ''}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
  });
  readonly shown = computed(() => this.matches().slice(0, MAX_SHOWN));
  readonly moreCount = computed(() => this.matches().length - this.shown().length);
  readonly showEmpty = computed(() => this.allowEmpty() && !this.query().trim());

  private frame = 0;
  private onChange: (value: string | number | null) => void = () => {};
  private onTouched: () => void = () => {};
  private readonly outsideHandler = (event: Event) => {
    if (!this.host.nativeElement.contains(event.target as Node)) this.close();
  };
  private readonly repositionHandler = (event: Event) => {
    // เลื่อนในรายการเองไม่ต้องคำนวณตำแหน่งใหม่
    if (event.target instanceof Node && this.panel()?.nativeElement.contains(event.target)) return;
    this.reposition();
  };

  writeValue(value: string | number | null): void {
    this.value.set(value ?? null);
  }
  registerOnChange(fn: (value: string | number | null) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }
  setDisabledState(isDisabled: boolean): void {
    this.disabled.set(isDisabled);
  }

  openList(): void {
    if (this.open() || this.disabled()) return;
    this.query.set('');
    const current = this.shown().findIndex((o) => o.value === this.value());
    this.focusIndex.set(current >= 0 ? current : this.showEmpty() ? -1 : 0);
    this.open.set(true);
    this.reposition();
    document.addEventListener('mousedown', this.outsideHandler, true);
    document.addEventListener('touchstart', this.outsideHandler, true);
    window.addEventListener('scroll', this.repositionHandler, true);
    window.addEventListener('resize', this.repositionHandler);
    this.follow();
    this.afterRender(() => {
      this.reposition();
      this.scrollToFocus();
    });
  }

  // ตามตำแหน่งช่องทุกเฟรมขณะเปิด เพราะหน้าเว็บอาจยังเลื่อนเข้ามาด้วยเอฟเฟกต์
  private follow(): void {
    let last = '';
    const tick = () => {
      if (!this.open()) return;
      const rect = this.box()?.nativeElement.getBoundingClientRect();
      const key = rect ? `${rect.top},${rect.left},${rect.width}` : '';
      if (key !== last) {
        last = key;
        this.reposition();
      }
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  close(): void {
    if (!this.open()) return;
    this.open.set(false);
    this.query.set('');
    this.removeListeners();
    this.onTouched();
  }

  onType(event: Event): void {
    if (!this.open()) this.openList();
    this.query.set((event.target as HTMLInputElement).value);
    this.focusIndex.set(this.shown().length || this.createLabel() ? 0 : -1);
    this.afterRender(() => {
      this.reposition();
      this.scrollToFocus();
    });
  }

  // ส่งคำที่พิมพ์ไว้ออกไปให้หน้าที่ใช้เปิดหน้าต่างเพิ่มรายการใหม่
  requestCreate(): void {
    const text = this.query().trim();
    this.close();
    this.create.emit(text);
  }

  pick(option: SearchOption | null): void {
    const next = option ? option.value : this.emptyValue();
    this.close();
    if (next !== this.value()) {
      this.value.set(next);
      this.onChange(next);
    }
  }

  // ลูกศรขึ้นลงเลื่อนตัวเลือก Enter เลือก Esc ปิด
  onKeydown(event: KeyboardEvent): void {
    const min = this.showEmpty() ? -1 : 0;
    // ปุ่มเพิ่มรายการใหม่อยู่ต่อจากรายการสุดท้าย
    const max = this.shown().length - (this.createLabel() ? 0 : 1);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!this.open()) return this.openList();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      this.focusIndex.set(Math.max(min, Math.min(max, this.focusIndex() + step)));
      this.scrollToFocus();
    } else if (event.key === 'Enter') {
      if (!this.open()) return;
      event.preventDefault();
      const i = this.focusIndex();
      if (i === -1 && this.showEmpty()) this.pick(null);
      else if (this.shown()[i]) this.pick(this.shown()[i]);
      else if (this.createLabel() && i === this.shown().length) this.requestCreate();
    } else if (event.key === 'Escape') {
      if (this.open()) {
        event.preventDefault();
        event.stopPropagation();
        this.close();
      }
    } else if (event.key === 'Tab') {
      this.close();
    }
  }

  ngOnDestroy(): void {
    this.removeListeners();
  }

  private removeListeners(): void {
    cancelAnimationFrame(this.frame);
    document.removeEventListener('mousedown', this.outsideHandler, true);
    document.removeEventListener('touchstart', this.outsideHandler, true);
    window.removeEventListener('scroll', this.repositionHandler, true);
    window.removeEventListener('resize', this.repositionHandler);
  }

  private scrollToFocus(): void {
    const el = this.panel()?.nativeElement.querySelector<HTMLElement>(`[data-index="${this.focusIndex()}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }

  // วางรายการใต้ช่อง ถ้าข้างล่างที่ไม่พอให้เปิดขึ้นข้างบน
  private reposition(): void {
    const el = this.box()?.nativeElement;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = Math.min(Math.max(rect.width, 240), window.innerWidth - 24);
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    const below = window.innerHeight - rect.bottom - GAP - 12;
    const above = rect.top - GAP - 12;
    const wanted = 320;
    if (below >= Math.min(wanted, 200) || below >= above) {
      this.position.set({ top: rect.bottom + GAP, left, width, maxHeight: Math.min(wanted, below) });
    } else {
      const maxHeight = Math.min(wanted, above);
      const height = Math.min(this.panel()?.nativeElement.scrollHeight ?? maxHeight, maxHeight);
      this.position.set({ top: rect.top - GAP - height, left, width, maxHeight });
    }
  }

  private afterRender(fn: () => void): void {
    afterNextRender(fn, { injector: this.injector });
  }
}

// แปลงรายชื่อโรงพยาบาลเป็นตัวเลือก แสดงจังหวัดหรือรหัสเป็นข้อความรอง
export function toHospitalOptions(list: { id: string; name: string; province?: string | null; code?: string | null }[]): SearchOption[] {
  return list.map((h) => ({ value: h.id, label: h.name, sub: h.province || h.code || null }));
}

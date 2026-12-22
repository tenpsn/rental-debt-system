import { Component, ElementRef, computed, effect, inject, input, model, signal } from '@angular/core';
import { ProductItem } from './models';

export interface SuggestOption {
  label: string;
  // ข้อความตัวเล็กใต้ชื่อ ค้นหาได้ด้วย
  hint?: string | null;
}
export interface SuggestGroup {
  // ชื่อกลุ่มที่แสดงเป็นหัวข้อ ค่าว่างคือไม่แสดงหัวข้อ
  group: string;
  options: SuggestOption[];
}

/** จัดสินค้าจากหน้าหมวดหมู่เป็นกลุ่มตามหมวด ใช้เป็นตัวเลือกช่องรายการ */
export function productItemGroups(items: ProductItem[]): SuggestGroup[] {
  const byGroup = new Map<string, ProductItem[]>();
  for (const item of items) {
    const code = item.groupCode ?? '';
    byGroup.set(code, [...(byGroup.get(code) ?? []), item]);
  }
  return [...byGroup].map(([group, list]) => ({ group, options: list.map((i) => ({ label: i.name, hint: i.models })) }));
}

// ช่องกรอกที่มีตัวเลือกให้กด และยังพิมพ์ข้อความเองได้
@Component({
  selector: 'app-suggest-input',
  standalone: true,
  template: `
    <input
      type="text"
      role="combobox"
      autocomplete="off"
      [placeholder]="placeholder()"
      [attr.aria-label]="placeholder()"
      [attr.aria-expanded]="open()"
      [value]="value()"
      (focus)="open.set(true)"
      (click)="open.set(true)"
      (input)="onType($event)"
      (keydown)="onKeydown($event)"
      (blur)="open.set(false)"
    />
    @if (open() && shown().length) {
      <div class="sg-panel" role="listbox"
           [style.top.px]="place().top" [style.bottom.px]="place().bottom"
           [style.left.px]="place().left" [style.min-width.px]="place().width" [style.max-height.px]="place().maxHeight">
        @for (g of shown(); track $index) {
          @if (g.group) { <div class="sg-group">{{ g.group }}</div> }
          @for (o of g.options; track $index) {
            <button type="button" class="sg-item" [class.focus]="focusOption() === o"
                    (mousedown)="$event.preventDefault()" (click)="pick(o)">
              <span>{{ o.label }}</span>
              @if (o.hint) { <small>{{ o.hint }}</small> }
            </button>
          }
        }
      </div>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    input { width: 100%; }
    .sg-panel {
      position: fixed; z-index: 300; width: max-content; max-width: 420px; overflow-y: auto; padding: 6px;
      background: #fff; border: 1px solid var(--line); border-radius: 10px; box-shadow: 0 16px 40px rgba(16, 24, 40, .16);
    }
    .sg-group { padding: 8px 8px 4px; font-size: 12px; font-weight: 600; color: var(--muted, #6b7a8d); }
    .sg-item {
      display: flex; flex-direction: column; align-items: flex-start; gap: 1px; width: 100%; padding: 7px 8px;
      border: none; background: none; border-radius: 7px; font: inherit; font-size: 13.5px; color: var(--ink); text-align: left; cursor: pointer;
    }
    .sg-item small { font-size: 12px; color: var(--muted, #6b7a8d); }
    .sg-item:hover, .sg-item.focus { background: #f2f6fb; }
    @media (pointer: coarse) { .sg-item { padding: 11px 8px; } }
  `],
})
export class SuggestInputComponent {
  readonly value = model('');
  readonly groups = input<SuggestGroup[]>([]);
  readonly placeholder = input('');

  private host = inject(ElementRef<HTMLElement>);
  readonly open = signal(false);
  readonly focusIndex = signal(-1);
  // กล่องตัวเลือกลอยทับหน้าเว็บ ไม่ดันให้หน้ายาวลงไป
  readonly place = signal<{ top: number | null; bottom: number | null; left: number; width: number; maxHeight: number }>(
    { top: 0, bottom: null, left: 0, width: 240, maxHeight: 340 },
  );

  constructor() {
    // ตอนเปิดให้คำนวณตำแหน่ง และคำนวณใหม่เมื่อเลื่อนหน้าหรือย่อขยายหน้าต่าง
    effect((onCleanup) => {
      if (!this.open()) return;
      const update = () => this.reposition();
      update();
      window.addEventListener('scroll', update, true);
      window.addEventListener('resize', update);
      onCleanup(() => {
        window.removeEventListener('scroll', update, true);
        window.removeEventListener('resize', update);
      });
    });
  }

  // กรองตามที่พิมพ์ ค้นได้ทั้งชื่อ คำใบ้ และชื่อกลุ่ม
  // ถ้าพิมพ์ตรงกับตัวเลือกพอดีให้แสดงทั้งหมด จะได้เปลี่ยนตัวเลือกได้ง่าย
  readonly shown = computed(() => {
    const words = this.value().toLowerCase().trim();
    const all = this.groups().filter((g) => g.options.length);
    const exact = all.some((g) => g.options.some((o) => o.label.toLowerCase() === words));
    if (!words || exact) return all;
    return all
      .map((g) => ({
        group: g.group,
        options: g.group.toLowerCase().includes(words)
          ? g.options
          : g.options.filter((o) => `${o.label} ${o.hint ?? ''}`.toLowerCase().includes(words)),
      }))
      .filter((g) => g.options.length);
  });
  readonly flatOptions = computed(() => this.shown().flatMap((g) => g.options));
  readonly focusOption = computed(() => this.flatOptions()[this.focusIndex()] ?? null);

  onType(event: Event) {
    this.value.set((event.target as HTMLInputElement).value);
    this.focusIndex.set(-1);
    this.open.set(true);
  }

  pick(option: SuggestOption) {
    this.value.set(option.label);
    this.open.set(false);
  }

  // ใช้ลูกศรเลื่อนเลือก กด Enter เพื่อเลือก กด Esc เพื่อปิด
  onKeydown(event: KeyboardEvent) {
    const count = this.flatOptions().length;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.open.set(true);
      if (!count) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      this.focusIndex.set((this.focusIndex() + step + count) % count);
      this.scrollToFocus();
    } else if (event.key === 'Enter' && this.open() && this.focusIndex() >= 0) {
      event.preventDefault();
      const option = this.flatOptions()[this.focusIndex()];
      if (option) this.pick(option);
    } else if (event.key === 'Escape') {
      this.open.set(false);
    }
  }

  // ที่ว่างข้างล่างไม่พอให้เปิดขึ้นข้างบนแทน
  private reposition() {
    const input = this.host.nativeElement.querySelector('input');
    if (!input) return;
    const rect = input.getBoundingClientRect();
    const gap = 4;
    const margin = 12;
    const below = window.innerHeight - rect.bottom - gap - margin;
    const above = rect.top - gap - margin;
    const left = Math.max(margin, Math.min(rect.left, window.innerWidth - 420 - margin));
    if (below >= 240 || below >= above) {
      this.place.set({ top: rect.bottom + gap, bottom: null, left, width: rect.width, maxHeight: Math.min(340, below) });
    } else {
      this.place.set({ top: null, bottom: window.innerHeight - rect.top + gap, left, width: rect.width, maxHeight: Math.min(340, above) });
    }
  }

  private scrollToFocus() {
    queueMicrotask(() => this.host.nativeElement.querySelector('.sg-item.focus')?.scrollIntoView({ block: 'nearest' }));
  }
}

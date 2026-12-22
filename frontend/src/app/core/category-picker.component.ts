import { Component, ElementRef, HostListener, computed, inject, input, output, signal } from '@angular/core';
import { Category, NMA_CODE } from './models';

/** ตัวกรองนี้เลือกไว้แค่หมวดเดียวคือ code หรือไม่ ไม่นับติ๊กโคราช */
export function isOnlyCategory(value: string, code: string) {
  if (!value.startsWith('[')) return value === code;
  const codes = (JSON.parse(value) as string[]).filter((c) => c !== NMA_CODE);
  return codes.length === 1 && codes[0] === code;
}

@Component({
  selector: 'app-category-picker',
  standalone: true,
  template: `
    <button type="button" class="cp-box" [class.active]="open()" (click)="open.set(!open())" [attr.aria-expanded]="open()">
      {{ summary() }}
    </button>
    @if (open()) {
      <div class="cp-panel">
        <div class="cp-actions">
          <button type="button" (click)="selectAll()">เลือกทั้งหมด</button>
          <button type="button" (click)="clear()">ล้าง</button>
        </div>
        @for (c of groups(); track c.code) {
          <label class="cp-item">
            <input type="checkbox" [checked]="selected().has(c.code)" (change)="toggle(c.code)" />
            <span><b>{{ c.code }}</b> · {{ c.name }}</span>
          </label>
        }
        @if (hasNma()) {
          <label class="cp-item cp-nma">
            <input type="checkbox" [checked]="nmaOnly()" (change)="toggleNma()" />
            <span><b>NMA</b> · เฉพาะโคราช</span>
          </label>
        }
      </div>
    }
  `,
  styles: [`
    :host { display: block; position: relative; width: 100%; }
    .cp-box {
      width: 100%; min-height: 40px; padding: 8px 36px 8px 11px; text-align: left; cursor: pointer;
      font: inherit; font-size: 13.5px; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      border: 1px solid #d4dce6; border-radius: 8px; background: #fff no-repeat right 12px center / 16px;
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%236b7a8d' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
    }
    .cp-box:hover { border-color: #b9c7d8; }
    .cp-box.active { border-color: var(--brand); box-shadow: 0 0 0 3px rgba(29,111,214,.12); }
    .cp-panel {
      position: absolute; z-index: 300; top: calc(100% + 4px); left: 0; right: 0; min-width: 260px;
      max-height: 380px; overflow-y: auto; padding: 6px;
      background: #fff; border: 1px solid var(--line); border-radius: 10px; box-shadow: 0 16px 40px rgba(16, 24, 40, .16);
    }
    .cp-actions { display: flex; gap: 6px; padding: 2px 4px 6px; border-bottom: 1px solid var(--line); margin-bottom: 4px; }
    .cp-actions button { border: none; background: none; font: inherit; font-size: 12.5px; color: var(--brand); cursor: pointer; padding: 4px 6px; border-radius: 6px; }
    .cp-actions button:hover { background: #f2f6fb; }
    .cp-item { display: flex; align-items: center; gap: 9px; padding: 7px 8px; border-radius: 7px; font-size: 13.5px; cursor: pointer; }
    .cp-item:hover { background: #f2f6fb; }
    .cp-item b { font-weight: 600; }
    input { width: auto; margin: 0; accent-color: var(--brand); cursor: pointer; }
    .cp-nma { border-top: 1px solid var(--line); margin-top: 4px; border-radius: 0 0 7px 7px; }
    @media (pointer: coarse) { .cp-item { padding: 11px 8px; } }
  `],
})
export class CategoryPickerComponent {
  readonly categories = input<Category[]>([]);
  // ส่งค่าตัวกรองออกไป ค่าว่างคือทุกหมวด
  readonly changed = output<string>();

  private host = inject(ElementRef<HTMLElement>);
  readonly open = signal(false);
  // ยังไม่เคยติ๊กคือเลือกทุกหมวด
  readonly picked = signal<Set<string> | null>(null);
  // ติ๊กโคราชแล้วเห็นเฉพาะใบของโรงพยาบาลโคราช
  readonly nmaOnly = signal(false);

  readonly groups = computed(() => this.categories().filter((c) => c.code !== NMA_CODE));
  readonly hasNma = computed(() => this.categories().some((c) => c.code === NMA_CODE));
  readonly selected = computed(() => this.picked() ?? new Set(this.groups().map((c) => c.code)));
  readonly allPicked = computed(() => this.groups().every((c) => this.selected().has(c.code)));

  // ข้อความสั้นในช่อง และใช้เป็นข้อความตัวกรองตอนพิมพ์
  readonly summary = computed(() => {
    const all = this.groups();
    const chosen = all.filter((c) => this.selected().has(c.code));
    let text = `${chosen.length} หมวด`;
    if (chosen.length === all.length) text = 'ทั้งหมด';
    else if (!chosen.length) text = 'ไม่ได้เลือกหมวด';
    else if (chosen.length === 1) text = chosen[0].code;
    else if (chosen.length === all.length - 1) text = `ยกเว้น ${all.find((c) => !this.selected().has(c.code))!.code}`;
    else if (chosen.length <= 3) text = chosen.map((c) => c.code).join(', ');
    const wholeNma = this.allPicked() || !chosen.length;
    if (this.nmaOnly()) text = wholeNma ? 'เฉพาะโคราช' : `${text} · เฉพาะโคราช`;
    return text;
  });

  // ค่าที่ส่งให้ backend เลือกครบและไม่ติ๊กโคราชคือไม่กรอง
  // ติ๊กโคราชโดยไม่เลือกหมวด คือเอาใบโคราชทุกหมวด
  private value() {
    if (this.allPicked() && !this.nmaOnly()) return '';
    const nothingPicked = !this.selected().size;
    const codes = this.nmaOnly() && nothingPicked ? this.groups().map((c) => c.code) : [...this.selected()];
    if (this.nmaOnly()) codes.push(NMA_CODE);
    return JSON.stringify(codes);
  }

  // ข้อความตัวกรองสำหรับหัวรายงาน ไม่ได้กรองคืนค่าว่าง
  label() {
    return this.value() ? this.summary() : '';
  }

  toggle(code: string) {
    const next = new Set(this.selected());
    if (next.has(code)) next.delete(code);
    else next.add(code);
    this.picked.set(next);
    this.emit();
  }
  selectAll() {
    this.picked.set(null);
    this.emit();
  }
  clear() {
    this.picked.set(new Set());
    this.nmaOnly.set(false);
    this.emit();
  }
  toggleNma() {
    this.nmaOnly.set(!this.nmaOnly());
    this.emit();
  }
  private emit() {
    this.changed.emit(this.value());
  }

  // กดนอกกล่องให้ปิด
  @HostListener('document:mousedown', ['$event'])
  onOutside(event: MouseEvent) {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node)) this.open.set(false);
  }
  @HostListener('document:keydown.escape')
  onEscape() {
    this.open.set(false);
  }
}

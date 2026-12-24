import { Component, computed, input, model } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { round2 } from './format';
import { ProductItem, SavedItem } from './models';
import { SuggestGroup, SuggestInputComponent, productItemGroups } from './suggest-input.component';

export interface ItemRow {
  name: string;
  model: string;
  serialNo: string;
  qty: number;
  // ราคาต่อหน่วย ว่างคือรวมอยู่ในราคาของรายการอื่นแล้ว
  unitPrice: number | null;
}

export const blankItem = (): ItemRow => ({ name: '', model: '', serialNo: '', qty: 1, unitPrice: null });

type Priced = Pick<ItemRow, 'qty' | 'unitPrice'>;

const hasPrice = (e: Priced) => e.unitPrice !== null && e.unitPrice !== undefined && String(e.unitPrice) !== '';

/** ราคารวมของหนึ่งรายการ ช่องราคาว่างได้ค่าว่าง */
export function lineTotal(e: Priced): number | null {
  return hasPrice(e) ? round2((Number(e.qty) || 1) * Number(e.unitPrice)) : null;
}

/** ยอดรวมของทุกรายการ */
export function itemsTotal(rows: Priced[]): number {
  return round2(rows.reduce((sum, e) => sum + (lineTotal(e) ?? 0), 0));
}

/** ใส่ยอดเดิมของเอกสารเก่าที่ยังไม่มีราคาแยกรายการ ลงในรายการแรกที่หารลงตัว */
export function withOldAmount(rows: ItemRow[], amount: number, name: string): ItemRow[] {
  if (rows.some(hasPrice) || !(amount > 0)) return rows;
  const next = rows.map((e) => ({ ...e }));
  for (const e of next) {
    e.unitPrice = Math.round((amount / (Number(e.qty) || 1)) * 10000) / 10000;
    if (lineTotal(e) === amount) return next;
    e.unitPrice = null;
  }
  return [...next, { ...blankItem(), name, unitPrice: amount }];
}

/** แปลงรายการที่บันทึกไว้ มาใส่ในช่องกรอก */
export function toItemRows(items: SavedItem[]): ItemRow[] {
  return items.map((e) => ({ name: e.name, model: e.model ?? '', serialNo: e.serialNo ?? '', qty: e.qty, unitPrice: e.unitPrice }));
}

/** รายการที่พร้อมบันทึก ตัดแถวที่ไม่มีชื่อรายการออก */
export function filledItems(rows: ItemRow[]): ItemRow[] {
  return rows
    .map((e) => ({
      name: e.name.trim(), model: e.model.trim(), serialNo: e.serialNo.trim(), qty: Number(e.qty) || 1,
      unitPrice: hasPrice(e) ? Number(e.unitPrice) : null,
    }))
    .filter((e) => e.name);
}

/** มีแถวที่กรอกรุ่น Serial หรือราคาไว้ แต่ลืมใส่ชื่อรายการ */
export function hasUnnamedItem(rows: ItemRow[]): boolean {
  return rows.some((e) => !e.name.trim() && (!!e.model.trim() || !!e.serialNo.trim() || hasPrice(e)));
}

// ช่องกรอกหลายรายการ ใช้ร่วมกันทั้งหน้าสัญญาและหน้าใบแจ้งหนี้
@Component({
  selector: 'app-item-rows',
  standalone: true,
  imports: [DecimalPipe, FormsModule, SuggestInputComponent],
  template: `
    <div class="row between" style="margin-bottom:8px">
      <label style="font-size:13px;font-weight:600;color:var(--ink)">{{ label() }}</label>
      <button type="button" class="btn sm" (click)="add()">+ เพิ่มรายการ</button>
    </div>
    @for (e of rows(); track e) {
      <div class="equip-row" [class.priced]="showPrice()" [class.compact]="showPrice() && compact()">
        <app-suggest-input class="equip-name" [(value)]="e.name" [groups]="itemGroups()" placeholder="รายการ" />
        <app-suggest-input class="equip-model" [(value)]="e.model" [groups]="modelGroups().get(e.name.trim()) ?? noModels" placeholder="รุ่น" />
        <input class="equip-serial" [(ngModel)]="e.serialNo" placeholder="Serial No." aria-label="Serial No." />
        <input class="equip-qty" type="number" min="1" [(ngModel)]="e.qty" [disabled]="lockPrice()" placeholder="จำนวน" title="จำนวน" aria-label="จำนวน" />
        @if (showPrice()) {
          <input class="equip-price" type="number" min="0" step="0.01" [(ngModel)]="e.unitPrice" [disabled]="lockPrice()" [placeholder]="priceLabel()" [title]="priceLabel()" [attr.aria-label]="priceLabel()" />
          <div class="equip-total">{{ lineTotal(e) === null ? '—' : (lineTotal(e) | number: '1.2-2') }}</div>
        }
        <button type="button" class="btn sm equip-del" (click)="remove($index)" [disabled]="lockPrice()" title="ลบ" aria-label="ลบรายการ">✕</button>
      </div>
    } @empty {
      <div class="small muted">{{ emptyText() }}</div>
    }
  `,
  styles: `:host { display: block; min-width: 0; }`,
})
export class ItemRowsComponent {
  readonly rows = model.required<ItemRow[]>();
  // สินค้าจากหน้าหมวดหมู่สินค้า ใช้เป็นตัวเลือกช่องรายการและรุ่น
  readonly productItems = input<ProductItem[]>([]);
  readonly label = input('รายการ');
  readonly emptyText = input('ยังไม่มีรายการ');

  // ช่องราคา ปิดได้สำหรับเอกสารที่ไม่คิดราคาแยกรายการ และล็อกได้เมื่อรับชำระแล้ว
  readonly showPrice = input(true);
  readonly lockPrice = input(false);
  // ที่แคบ ให้หนึ่งรายการอยู่สองแถว
  readonly compact = input(false);
  readonly priceLabel = input('ราคาต่อหน่วย');
  readonly lineTotal = lineTotal;

  readonly noModels: SuggestGroup[] = [];
  readonly itemGroups = computed(() => productItemGroups(this.productItems()));
  // รุ่นของแต่ละรายการ เก็บไว้เป็นข้อความคั่นด้วยจุลภาค
  readonly modelGroups = computed(() => {
    const byName = new Map<string, SuggestGroup[]>();
    for (const item of this.productItems()) {
      if (byName.has(item.name)) continue;
      const models = (item.models ?? '').split(',').map((m) => m.trim()).filter(Boolean);
      byName.set(item.name, [{ group: '', options: models.map((label) => ({ label })) }]);
    }
    return byName;
  });

  add() {
    this.rows.update((rows) => [...rows, blankItem()]);
  }

  remove(index: number) {
    this.rows.update((rows) => rows.filter((_, i) => i !== index));
  }
}

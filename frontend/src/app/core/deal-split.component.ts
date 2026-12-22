import { Component, computed, input } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { KpiDeal, Overview } from './models';
import { compactBaht } from './format';

// บรรทัดเช่าและขายในกล่องสรุป งานจ้างขึ้นแยกบรรทัดเฉพาะเมื่อมียอด
@Component({
  selector: 'app-deal-split',
  standalone: true,
  imports: [DecimalPipe],
  template: `
    @for (r of rows(); track r.label) {
      <div class="line">
        <span>{{ r.label }}</span>
        @if (r.count !== null) { <span class="count">{{ r.count | number }} {{ unit() }}</span> }
        <b>{{ compactBaht(r.amount) }}</b>
      </div>
    }
  `,
  styles: `
    :host { display: block; margin-top: auto; padding-top: 10px; font-size: 12px; }
    .line { display: flex; gap: 8px; padding: 3px 0; border-top: 1px solid rgba(16, 24, 40, .08); color: var(--muted); }
    .count { margin-left: auto; white-space: nowrap; }
    b { min-width: 88px; text-align: right; color: var(--ink); font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; }
    span:first-child + b { margin-left: auto; }
  `,
})
export class DealSplitComponent {
  readonly deals = input.required<Overview['kpiByDeal']>();
  readonly amountKey = input.required<keyof KpiDeal>();
  // ไม่ใส่จำนวน จะแสดงแค่ยอดเงิน
  readonly countKey = input<keyof KpiDeal>();
  readonly unit = input('ใบ');
  // เลือกหมวดงานจ้างอยู่ งานจ้างไม่มีเช่าหรือขาย แสดงแค่บรรทัดงานจ้าง
  readonly outsourceOnly = input(false);
  readonly compactBaht = compactBaht;

  readonly rows = computed(() => {
    const { rent, sale, outsource } = this.deals();
    const countKey = this.countKey();
    const toRow = (label: string, deal: KpiDeal) => ({
      label,
      count: countKey ? deal[countKey] : null,
      amount: deal[this.amountKey()],
    });
    const rows = [toRow('เช่า', rent), toRow('ขาย', sale)];
    const rest = toRow('งานจ้าง', outsource);
    if (this.outsourceOnly()) return [rest];
    return rest.count || rest.amount ? [...rows, rest] : rows;
  });
}

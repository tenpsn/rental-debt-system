import { Component, model } from '@angular/core';
import { DealKey } from './models';

export const DEAL_LABEL: Record<DealKey, string> = { rent: 'เช่า', sale: 'ขาย', outsource: 'งานจ้าง', all: 'รวม' };

// ปุ่มเลือก เช่า ขาย งานจ้าง รวม ใช้แบบเดียวกันทุกหน้า
@Component({
  selector: 'app-deal-tabs',
  standalone: true,
  host: { role: 'group', 'aria-label': 'เลือกดูเช่า ขาย งานจ้าง หรือรวม' },
  template: `
    @for (key of tabs; track key) {
      <button type="button" [class.active]="value() === key" [attr.aria-pressed]="value() === key"
              (click)="value.set(key)">{{ labels[key] }}</button>
    }
  `,
  styles: `
    /* ปุ่มเช่า ขาย งานจ้าง รวม พื้นขาวเลื่อนไปอยู่ใต้ปุ่มที่เลือก */
    :host {
      position: relative; display: inline-grid; grid-template-columns: repeat(4, 56px);
      padding: 2px; border-radius: 8px; background: #e9edf3;
    }
    :host::before {
      content: ''; position: absolute; top: 2px; bottom: 2px; left: 2px; width: calc((100% - 4px) / 4);
      border-radius: 6px; background: var(--card); box-shadow: 0 1px 2px rgba(16, 24, 40, .14);
      transition: transform .2s var(--ease-out);
    }
    :host:has(button:nth-child(2).active)::before { transform: translateX(100%); }
    :host:has(button:nth-child(3).active)::before { transform: translateX(200%); }
    :host:has(button:nth-child(4).active)::before { transform: translateX(300%); }
    button {
      position: relative; height: 26px; padding: 0; border: 0; border-radius: 6px; background: none;
      font: inherit; font-size: 12.5px; font-weight: 500; line-height: 1; color: #556477; cursor: pointer; transition: color .15s;
    }
    button:hover { color: var(--ink); }
    button.active { color: var(--brand); font-weight: 600; }
    button:focus-visible { outline: 2px solid var(--brand); outline-offset: 1px; }
    @media (max-width: 639px) {
      /* จอแคบวางบรรทัดเดียวไม่พอ ปุ่มลงไปอยู่ใต้หัวข้อและสูงขึ้นให้กดง่าย */
      :host { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); order: 1; flex: 1 0 100%; }
      button { height: 40px; font-size: 14px; }
    }
  `,
})
export class DealTabsComponent {
  readonly value = model<DealKey>('all');
  readonly tabs: DealKey[] = ['rent', 'sale', 'outsource', 'all'];
  readonly labels = DEAL_LABEL;
}

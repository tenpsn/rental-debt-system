import { Component, computed, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Observable, Subscription } from 'rxjs';
import { baht, round2, thaiDateShort } from './format';
import { UnpaidInvoice } from './models';

// ใบแจ้งหนี้ที่ติ๊กตัดชำระ ใช้ร่วมกันทั้งหน้าต่างเช็คและหน้าต่างโอนเงิน
export class InvoiceAllocation {
  readonly invoices = signal<UnpaidInvoice[]>([]);
  // ยอดตัดชำระแยกตามใบแจ้งหนี้ ใบที่ไม่ได้ติ๊กจะไม่มีอยู่ในนี้
  readonly amounts = signal<Record<string, number>>({});
  readonly total = computed(() => round2(Object.values(this.amounts()).reduce((a, b) => a + b, 0)));
  private request?: Subscription;

  constructor(private readonly fetch: (hospitalId: string) => Observable<UnpaidInvoice[]>) {}

  // โหลดใบที่ค้างของโรงพยาบาล ไม่ส่งรหัสมาคือล้างทั้งหมด
  // ยกเลิกคำขอเก่าก่อน ผลที่มาช้าจะได้ไม่ทับของโรงพยาบาลใหม่
  load(hospitalId: string | null) {
    this.request?.unsubscribe();
    this.amounts.set({});
    this.invoices.set([]);
    if (hospitalId) this.request = this.fetch(hospitalId).subscribe((rows) => this.invoices.set(rows));
  }

  // ติ๊กแล้วใส่เต็มยอดค้างของใบนั้น ถ้าจ่ายบางส่วนแก้ยอดในช่องตัดชำระได้
  toggle(u: UnpaidInvoice) {
    const current = { ...this.amounts() };
    if (current[u.id] !== undefined) delete current[u.id];
    else current[u.id] = u.unallocatedAmount;
    this.amounts.set(current);
  }

  // ยอดตัดชำระต้องไม่ติดลบ และไม่เกินยอดค้างของใบนั้น
  setAmount(u: UnpaidInvoice, value: number) {
    const amount = Math.min(Math.max(Number(value) || 0, 0), u.unallocatedAmount);
    this.amounts.set({ ...this.amounts(), [u.id]: amount });
  }

  // รายการที่ส่งไปบันทึก ตัดใบที่ยอดเป็นศูนย์ออก
  entries() {
    return Object.entries(this.amounts())
      .filter(([, amount]) => amount > 0)
      .map(([invoiceId, amount]) => ({ invoiceId, amount }));
  }
}

// ตารางให้ติ๊กใบแจ้งหนี้ที่จ่าย พร้อมช่องแก้ยอดตัดชำระ
@Component({
  selector: 'app-invoice-allocation',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="divider"></div>
    <div class="row between">
      <b>ตัดชำระใบแจ้งหนี้</b>
      <span class="small muted">ติ๊กใบที่จ่าย ระบบรวมยอดให้</span>
    </div>
    <div class="scroll-y" style="max-height:240px">
      <table>
        <thead><tr><th></th><th>เลขที่ใบแจ้งหนี้</th><th>ครบกำหนด</th><th class="num">คงค้าง</th><th class="num">ตัดชำระ</th></tr></thead>
        <tbody>
          @for (u of allocation().invoices(); track u.id) {
            @let amount = allocation().amounts()[u.id];
            <tr>
              <td><input type="checkbox" [checked]="amount !== undefined" (change)="allocation().toggle(u)" [attr.aria-label]="'ตัดชำระ ' + u.invoiceNo" /></td>
              <td class="mono small">{{ u.invoiceNo }}</td>
              <td class="small">{{ thaiDateShort(u.dueDate) }}</td>
              <td class="num small">{{ baht(u.unallocatedAmount) }}</td>
              <td class="num">
                @if (amount !== undefined) {
                  <input type="number" style="width:110px;text-align:right" step="0.01" min="0" [max]="u.unallocatedAmount"
                         [attr.aria-label]="'ยอดตัดชำระ ' + u.invoiceNo"
                         [ngModel]="amount" (ngModelChange)="allocation().setAmount(u, $event)" />
                } @else { <span class="muted">—</span> }
              </td>
            </tr>
          } @empty {
            <tr><td colspan="5" class="empty small">{{ hospitalId() ? 'ไม่มีใบแจ้งหนี้ค้างชำระ' : 'เลือกโรงพยาบาลก่อน' }}</td></tr>
          }
        </tbody>
      </table>
    </div>
  `,
  styles: `:host { display: flex; flex-direction: column; gap: 12px; }`,
})
export class InvoiceAllocationComponent {
  readonly allocation = input.required<InvoiceAllocation>();
  readonly hospitalId = input<string | null>(null);
  readonly baht = baht;
  readonly thaiDateShort = thaiDateShort;
}

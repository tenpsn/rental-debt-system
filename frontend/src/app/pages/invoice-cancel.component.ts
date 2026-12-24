import { Component, OnInit, inject, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { DateInputComponent } from '../core/date-input.component';
import { ModalDirective } from '../core/modal.directive';
import { InvoiceDetail } from '../core/models';
import { RequestService } from '../core/request.service';
import { ToastService } from '../core/toast.service';
import { baht, round2, todayIso } from '../core/format';

interface NewInvoiceRow {
  invoiceNo: string;
  issueDate: string;
  totalAmount: number | null;
}

// หน้าต่างยกเลิกใบแจ้งหนี้ ออกใบลดหนี้และใบใหม่แทนได้ในครั้งเดียว
@Component({
  selector: 'app-invoice-cancel',
  standalone: true,
  imports: [CommonModule, FormsModule, DateInputComponent, ModalDirective],
  template: `
    <div class="modal-backdrop" appModal (dismiss)="closed.emit()">
      <div class="modal wide" (click)="$event.stopPropagation()">
        <div class="modal-head">
          <h2>ยกเลิกใบแจ้งหนี้ {{ invoice().invoiceNo }}</h2>
          <b>{{ baht(remaining(), 2) }}</b>
        </div>
        <div class="modal-body" style="display:flex;flex-direction:column;gap:14px">
          <div class="field">
            <label for="cancel-credit">ใบลดหนี้</label>
            <select id="cancel-credit" [(ngModel)]="withCreditNote" (ngModelChange)="splitEvenly()">
              <option [ngValue]="true">ออกใบลดหนี้</option>
              <option [ngValue]="false">ไม่ออกใบลดหนี้</option>
            </select>
          </div>
          @if (withCreditNote) {
            <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(160px,1fr))">
              <div class="field"><label for="credit-no">เลขที่ใบลดหนี้ *</label><input id="credit-no" [(ngModel)]="creditNote.creditNoteNo" maxlength="60" /></div>
              <div class="field"><label>วันที่ *</label><app-date-input noFuture [(ngModel)]="creditNote.issueDate" /></div>
              <div class="field">
                <label for="credit-total">ยอดลดหนี้ รวม VAT *</label>
                <input id="credit-total" type="number" min="0" step="0.01" [max]="remaining()" [(ngModel)]="creditNote.totalAmount" (ngModelChange)="splitEvenly()" />
              </div>
            </div>
            <div class="field"><label for="credit-reason">เหตุผล *</label><input id="credit-reason" [(ngModel)]="creditNote.reason" maxlength="1000" placeholder="เช่น ออกยอดผิด" /></div>
          }

          <div class="field">
            <label for="new-count">ออกใบใหม่แทน</label>
            <select id="new-count" [ngModel]="rows.length" (ngModelChange)="setCount($event)">
              <option [ngValue]="0">ไม่ออกใบใหม่</option>
              @for (n of [1, 2, 3, 4]; track n) { <option [ngValue]="n">{{ n }} ใบ</option> }
            </select>
          </div>
          @for (r of rows; track $index; let n = $index) {
            <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(160px,1fr))">
              <div class="field"><label [for]="'new-no-' + n">ใบที่ {{ n + 1 }} เลขที่ IV *</label><input [id]="'new-no-' + n" [(ngModel)]="r.invoiceNo" maxlength="60" /></div>
              <div class="field"><label>วันที่ *</label><app-date-input noFuture [(ngModel)]="r.issueDate" /></div>
              <div class="field"><label [for]="'new-total-' + n">ยอดรวม VAT *</label><input [id]="'new-total-' + n" type="number" min="0" step="0.01" [(ngModel)]="r.totalAmount" /></div>
            </div>
          }
          @if (rows.length) {
            <div class="small muted">ลูกค้า สัญญา งวด รายการสินค้า VAT และหัก ณ ที่จ่าย ใช้ตามใบเดิม แก้ภายหลังได้</div>
          }

          <div class="alert info">
            @if (isPartial()) {
              <span>ลดหนี้ไม่เต็มยอด ใบเดิม<b>จะไม่ถูกยกเลิก</b> และยังค้างอีก {{ baht(leftOnOld(), 2) }}{{ invoice().whtAmount ? ' (รวมหัก ณ ที่จ่าย)' : '' }}</span>
            } @else {
              <span>ใบเดิมจะถูกยกเลิก ไม่เหลือหนี้</span>
            }
            @if (rows.length) { <span>&ngsp;ใบใหม่รวม {{ baht(newTotal(), 2) }}</span> }
          </div>
          @if (rows.length && difference() !== 0) {
            <div class="alert" role="status">
              ยอดรวมหลังทำรายการ{{ difference() > 0 ? 'มากกว่า' : 'น้อยกว่า' }}ใบเดิม {{ baht(abs(difference()), 2) }}
              ถ้าตั้งใจแก้ยอด บันทึกต่อได้เลย
            </div>
          }
        </div>
        <div class="modal-foot">
          <button class="btn" (click)="closed.emit()">ปิด</button>
          <button class="btn danger" (click)="save()" [disabled]="busy()">{{ isPartial() ? 'บันทึกใบลดหนี้' : 'ยืนยันยกเลิกใบ' }}</button>
        </div>
      </div>
    </div>
  `,
})
export class InvoiceCancelComponent implements OnInit {
  readonly invoice = input.required<InvoiceDetail>();
  readonly closed = output<void>();
  readonly saved = output<void>();

  private api = inject(ApiService);
  private request = inject(RequestService);
  private toast = inject(ToastService);

  readonly busy = signal(false);
  readonly baht = baht;
  readonly abs = Math.abs;

  withCreditNote = false;
  creditNote = { creditNoteNo: '', issueDate: todayIso(), reason: '', totalAmount: 0 as number | null };
  rows: NewInvoiceRow[] = [];

  ngOnInit() {
    // เคยส่งใบออกไปแล้ว ตั้งต้นให้ออกใบลดหนี้
    this.withCreditNote = this.invoice().deliveries.length > 0;
    this.creditNote.totalAmount = this.remaining();
  }

  // ยอดของใบที่ยังไม่ได้ลดหนี้
  remaining(): number {
    return round2(Number(this.invoice().totalAmount) - Number(this.invoice().creditTotal));
  }

  // ยอดที่ลดจากใบเดิม ถ้าไม่ออกใบลดหนี้คือยกเลิกทั้งใบ
  private reducedTotal(): number {
    return this.withCreditNote ? round2(Number(this.creditNote.totalAmount || 0)) : this.remaining();
  }

  leftOnOld(): number {
    return round2(this.remaining() - this.reducedTotal());
  }

  isPartial(): boolean {
    return this.leftOnOld() > 0;
  }

  newTotal(): number {
    return round2(this.rows.reduce((sum, r) => sum + Number(r.totalAmount || 0), 0));
  }

  difference(): number {
    return round2(this.newTotal() - this.reducedTotal());
  }

  setCount(count: number) {
    this.rows = Array.from({ length: count }, (_, n) => this.rows[n] ?? { invoiceNo: '', issueDate: todayIso(), totalAmount: null });
    this.splitEvenly();
  }

  // หารยอดเท่ากันทุกใบ เศษสตางค์อยู่ที่ใบแรก
  splitEvenly() {
    const count = this.rows.length;
    if (!count) return;
    const total = Math.max(0, this.reducedTotal());
    const share = Math.floor(Math.round(total * 100) / count) / 100;
    this.rows.forEach((r, n) => (r.totalAmount = n === 0 ? round2(total - share * (count - 1)) : share));
  }

  // คืนข้อความเมื่อกรอกไม่ครบหรือไม่ถูกต้อง
  private problem(): string | null {
    if (this.withCreditNote) {
      const c = this.creditNote;
      if (!c.creditNoteNo.trim()) return 'กรุณากรอกเลขที่ใบลดหนี้';
      if (!c.issueDate) return 'กรุณาเลือกวันที่ของใบลดหนี้';
      if (!(Number(c.totalAmount) > 0)) return 'ยอดลดหนี้ต้องมากกว่า 0';
      if (this.leftOnOld() < 0) return `ลดหนี้ได้ไม่เกิน ${baht(this.remaining(), 2)}`;
      if (!c.reason.trim()) return 'กรุณากรอกเหตุผลที่ลดหนี้';
    }
    for (const [n, r] of this.rows.entries()) {
      if (!r.invoiceNo.trim()) return `ใบใหม่ใบที่ ${n + 1}: กรุณากรอกเลขที่ IV`;
      if (!r.issueDate) return `ใบใหม่ใบที่ ${n + 1}: กรุณาเลือกวันที่`;
      if (!(Number(r.totalAmount) > 0)) return `ใบใหม่ใบที่ ${n + 1}: ยอดต้องมากกว่า 0`;
    }
    return null;
  }

  save() {
    if (this.busy()) return;
    const problem = this.problem();
    if (problem) {
      this.toast.error(problem);
      return;
    }
    const c = this.creditNote;
    const body = {
      creditNote: this.withCreditNote
        ? { creditNoteNo: c.creditNoteNo.trim(), issueDate: c.issueDate, reason: c.reason.trim(), totalAmount: round2(Number(c.totalAmount)) }
        : null,
      newInvoices: this.rows.map((r) => ({ invoiceNo: r.invoiceNo.trim(), issueDate: r.issueDate, totalAmount: round2(Number(r.totalAmount)) })),
    };
    this.request.run(this.api.cancelInvoice(this.invoice().id, body), {
      busy: this.busy,
      success: (r) => (r.cancelled ? 'ยกเลิกใบแจ้งหนี้แล้ว' : 'บันทึกใบลดหนี้แล้ว')
        + (r.newInvoices.length ? ` และออกใบใหม่ ${r.newInvoices.length} ใบ` : ''),
      done: () => this.saved.emit(),
    });
  }
}

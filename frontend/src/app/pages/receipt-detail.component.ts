import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { ToastService } from '../core/toast.service';
import { errorMessage } from '../core/auth.interceptor';
import { ReceiptDetail } from '../core/models';
import { RECEIPT_TYPE_LABEL, baht, baht4, thaiDate, thaiDateShort, thaiDateTime } from '../core/format';

@Component({
  selector: 'app-receipt-detail',
  standalone: true,
  imports: [CommonModule, RouterLink],
  template: `
    @if (receipt(); as r) {
      <div class="page-head">
        <div>
          <a routerLink="/receipts" class="small">← กลับไปรายการใบเสร็จ</a>
          <h1 class="mono">{{ r.receiptNo }}</h1>
          <p>
            {{ r.hospitalName }} ·
            <span [class]="'chip ' + typeTone(r.receiptType)">{{ typeLabel(r.receiptType) }}</span>
            @if (r.status === 'CANCELLED') { <span class="chip red" style="margin-left:6px">ยกเลิกแล้ว</span> }
          </p>
        </div>
        <div class="row wrap">
          @if (r.status !== 'CANCELLED') {
            <a class="btn" target="_blank" rel="noopener" [routerLink]="['/print/receipt', r.id]">พิมพ์ใบเสร็จ</a>
          }
          @if (auth.canInvoice() && r.status !== 'CANCELLED') {
            <button class="btn danger" (click)="cancel(r)" [disabled]="busy()">ยกเลิกใบเสร็จ</button>
          }
        </div>
      </div>

      <div class="grid grid-3" style="margin-bottom:14px">
        <div class="kpi">
          <div class="bar"></div>
          <div class="label">ยอดรวมทั้งสิ้น</div>
          <div class="value">{{ baht(r.totalAmount) }}</div>
          <div class="meta">ก่อน VAT {{ baht4(r.amount) }} · VAT {{ baht4(r.vatAmount) }}</div>
        </div>
        <div class="kpi">
          <div class="bar"></div>
          <div class="label">วันที่ออก</div>
          <div class="value" style="font-size:20px">{{ thaiDate(r.issueDate) }}</div>
          <div class="meta">ออกโดย {{ r.createdByName || '—' }}</div>
        </div>
        <div class="kpi">
          <div class="bar"></div>
          <div class="label">จำนวนใบแจ้งหนี้</div>
          <div class="value">{{ r.invoiceCount }} ใบ</div>
          <div class="meta">บันทึกเมื่อ {{ thaiDateTime(r.createdAt) }}</div>
        </div>
      </div>

      @if (r.status === 'CANCELLED') {
        <div class="card" style="margin-bottom:14px">
          <div class="card-body small">
            ยกเลิกเมื่อ {{ thaiDateTime(r.cancelledAt) }} โดย {{ r.cancelledByName || '—' }}
            @if (r.cancelReason) { · เหตุผล: {{ r.cancelReason }} }
            <div class="muted">เลขที่นี้จะไม่ถูกนำกลับมาใช้ ใบแจ้งหนี้ในใบนี้ออกใบเสร็จใหม่ได้</div>
          </div>
        </div>
      }

      <div class="card">
        <div class="card-head"><h2>ใบแจ้งหนี้ในใบเสร็จนี้</h2></div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>เลขที่ใบแจ้งหนี้</th>
                <th>วันที่ออก</th>
                <th>รายละเอียด</th>
                <th class="num">ก่อน VAT</th>
                <th class="num">VAT</th>
                <th class="num">ยอดรวม</th>
              </tr>
            </thead>
            <tbody>
              @for (it of r.items; track it.invoiceId) {
                <tr class="clickable" [routerLink]="['/invoices', it.invoiceId]">
                  <td class="mono"><b>{{ it.invoiceNo }}</b></td>
                  <td class="small">{{ thaiDateShort(it.issueDate) }}</td>
                  <td class="small">{{ it.description || it.periodLabel || '—' }}</td>
                  <td class="num">{{ baht4(it.amount) }}</td>
                  <td class="num">{{ baht4(it.vatAmount) }}</td>
                  <td class="num">{{ baht(it.totalAmount) }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        @if (r.note) { <div class="card-body small">หมายเหตุ: {{ r.note }}</div> }
      </div>
    } @else {
      @if (loadError()) {
        <div class="card"><div class="empty">โหลดข้อมูลไม่สำเร็จ: {{ loadError() }}</div></div>
      } @else {
        <div class="card"><div class="empty">กำลังโหลด…</div></div>
      }
    }
  `,
})
export class ReceiptDetailComponent {
  readonly id = input.required<string>();
  private api = inject(ApiService);
  private toast = inject(ToastService);
  readonly auth = inject(AuthService);

  readonly receipt = signal<ReceiptDetail | null>(null);
  readonly loadError = signal('');
  readonly busy = signal(false);

  readonly baht = baht;
  readonly baht4 = baht4;
  readonly thaiDate = thaiDate;
  readonly thaiDateShort = thaiDateShort;
  readonly thaiDateTime = thaiDateTime;
  readonly typeLabel = (t: string) => RECEIPT_TYPE_LABEL[t]?.text ?? t;
  readonly typeTone = (t: string) => RECEIPT_TYPE_LABEL[t]?.tone ?? '';

  // โหลดใหม่ทุกครั้งที่รหัสในลิงก์เปลี่ยน
  constructor() {
    effect(() => {
      this.id();
      untracked(() => {
        this.receipt.set(null);
        this.loadError.set('');
        this.load();
      });
    });
  }

  load() {
    const id = this.id();
    this.api.receipt(id).subscribe({
      next: (r) => {
        if (id === this.id()) this.receipt.set(r);
      },
      error: (e) => {
        if (id === this.id()) this.loadError.set(errorMessage(e));
      },
    });
  }

  // ยกเลิกใบเสร็จ ถามยืนยันและเหตุผลก่อน
  cancel(r: ReceiptDetail) {
    if (this.busy()) return;
    const reason = prompt(`ยกเลิกใบเสร็จ ${r.receiptNo} หรือไม่ ระบุเหตุผล (ไม่บังคับ)`, '');
    if (reason === null) return;
    this.busy.set(true);
    this.api.cancelReceipt(r.id, reason.trim()).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: () => {
        this.toast.success('ยกเลิกใบเสร็จแล้ว');
        this.load();
      },
      error: (e) => this.toast.error(errorMessage(e)),
    });
  }
}

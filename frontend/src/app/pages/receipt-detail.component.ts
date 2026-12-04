import { Component, inject, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { RequestService } from '../core/request.service';
import { ReceiptDetail } from '../core/models';
import { RECEIPT_TYPE_LABEL, baht, baht4, labelOf, thaiDate, thaiDateShort, thaiDateTime, toneOf } from '../core/format';
import { detailLoader } from '../core/page-helpers';
import { KpiComponent, LoadStateComponent } from '../core/ui.components';

@Component({
  selector: 'app-receipt-detail',
  standalone: true,
  imports: [CommonModule, RouterLink, KpiComponent, LoadStateComponent],
  template: `
    @if (receipt(); as r) {
      <div class="page-head">
        <div>
          <a routerLink="/receipts" class="small">← กลับไปรายการใบเสร็จ</a>
          <h1 class="mono">{{ r.receiptNo }}</h1>
          <p>
            {{ r.hospitalName }} ·
            <span [class]="'chip ' + toneOf(types, r.receiptType)">{{ labelOf(types, r.receiptType) }}</span>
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
        <div class="kpi" app-kpi label="ยอดรวมทั้งสิ้น" [value]="baht(r.totalAmount)"
             [meta]="'ก่อน VAT ' + baht4(r.amount) + ' · VAT ' + baht4(r.vatAmount)"></div>
        <div class="kpi" app-kpi label="วันที่ออก" small [value]="thaiDate(r.issueDate)" [meta]="'ออกโดย ' + (r.createdByName || '—')"></div>
        <div class="kpi" app-kpi label="จำนวนใบแจ้งหนี้" [value]="r.invoiceCount + ' ใบ'" [meta]="'บันทึกเมื่อ ' + thaiDateTime(r.createdAt)"></div>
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
      <app-load-state [error]="detail.error()" />
    }
  `,
})
export class ReceiptDetailComponent {
  readonly id = input.required<string>();
  private api = inject(ApiService);
  private request = inject(RequestService);
  readonly auth = inject(AuthService);

  readonly detail = detailLoader(this.id, (id) => this.api.receipt(id));
  readonly receipt = this.detail.data;
  readonly busy = signal(false);

  readonly baht = baht;
  readonly baht4 = baht4;
  readonly thaiDate = thaiDate;
  readonly thaiDateShort = thaiDateShort;
  readonly thaiDateTime = thaiDateTime;
  readonly types = RECEIPT_TYPE_LABEL;
  readonly labelOf = labelOf;
  readonly toneOf = toneOf;

  // ยกเลิกใบเสร็จ ถามยืนยันและเหตุผลก่อน
  cancel(r: ReceiptDetail) {
    this.request.cancelWithReason(
      `ยกเลิกใบเสร็จ ${r.receiptNo} หรือไม่ ระบุเหตุผล (ไม่บังคับ)`,
      (reason) => this.api.cancelReceipt(r.id, reason),
      { busy: this.busy, success: 'ยกเลิกใบเสร็จแล้ว', done: this.detail.reload },
    );
  }
}

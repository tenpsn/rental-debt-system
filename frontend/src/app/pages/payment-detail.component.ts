import { Component, computed, inject, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { RequestService } from '../core/request.service';
import { AttachmentCardComponent } from '../core/attachment-card.component';
import { PaymentDetail } from '../core/models';
import { PAYMENT_METHOD_LABEL, baht, thaiDate, thaiDateTime } from '../core/format';
import { detailLoader } from '../core/page-helpers';
import { AllocationTableComponent, CancelledNoteComponent, KpiComponent, LoadStateComponent } from '../core/ui.components';

// หน้ารายละเอียดการรับชำระแบบโอนหรือเงินสด หน้าตาเหมือนหน้ารายละเอียดเช็ค
@Component({
  selector: 'app-payment-detail',
  standalone: true,
  imports: [CommonModule, RouterLink, AttachmentCardComponent, AllocationTableComponent, CancelledNoteComponent, KpiComponent, LoadStateComponent],
  template: `
    @if (pay(); as p) {
      <div class="page-head">
        <div>
          <a routerLink="/cheques" class="small">← กลับไปรายการรับชำระ</a>
          <h1>
            รับชำระ{{ methodLabel(p.method) === 'ไม่ระบุ' ? '' : ' (' + methodLabel(p.method) + ')' }} {{ baht(p.amount) }}
            @if (cancelled()) { <span class="chip red" style="vertical-align:middle;font-size:13px">ยกเลิกแล้ว</span> }
          </h1>
          <p>{{ p.hospitalName || 'ไม่ระบุลูกค้า' }} · ได้รับเงิน {{ p.paidOn ? thaiDate(p.paidOn) : 'ไม่ระบุวันที่' }}</p>
        </div>
        <div class="row wrap">
          @if (auth.canInvoice() && !cancelled()) {
            <button class="btn danger" (click)="cancelPayment(p)" [disabled]="busy()">ยกเลิกรายการรับชำระ</button>
          }
        </div>
      </div>

      @if (cancelled()) {
        <app-cancelled-note text="ยอดที่เคยตัดชำระคืนกลับไปที่ใบแจ้งหนี้แล้ว" [at]="p.cancelledAt" [by]="p.cancelledByName" [reason]="p.cancelReason" />
      }

      <div class="grid grid-4" style="margin-bottom:14px">
        <div class="kpi" app-kpi label="ยอดที่ได้รับ" [value]="baht(p.amount)" [meta]="methodLabel(p.method)"></div>
        <div class="kpi green" app-kpi [label]="cancelled() ? 'เคยตัดชำระ' : 'ตัดชำระแล้ว'" [value]="baht(p.allocatedAmount)"
             [meta]="(p.invoiceCount | number) + ' ใบแจ้งหนี้'"></div>
        <div class="kpi amber" app-kpi label="วันที่ได้รับเงิน" small [value]="p.paidOn ? thaiDate(p.paidOn) : 'ไม่ระบุ'"
             [meta]="'ผู้บันทึก ' + (p.recordedByName || '—')"></div>
        <div class="kpi violet" app-kpi label="สลิป" small [value]="p.attachments.length ? p.attachments.length + ' ไฟล์' : 'ยังไม่แนบ'"
             [meta]="'เลขอ้างอิง ' + (p.reference || '—')"></div>
      </div>

      <div class="grid" style="grid-template-columns:1.3fr 1fr;align-items:start">
        <div class="card">
          <div class="card-head">
            <h2>รายการตัดชำระ</h2>
            @if (cancelled()) { <span class="chip red">ยกเลิกแล้ว</span> } @else { <span class="chip green">เงินเข้าแล้ว</span> }
          </div>
          <app-allocation-table [rows]="p.allocations" />
        </div>

        <div style="display:flex;flex-direction:column;gap:14px">
          <div class="card">
            <div class="card-head"><h2>ข้อมูลการรับชำระ</h2></div>
            <div class="card-body">
              <dl class="kv">
                <dt>โรงพยาบาล</dt><dd>{{ p.hospitalName || '—' }}</dd>
                <dt>ผู้แทน</dt><dd>{{ p.repName || '—' }}</dd>
                <dt>วิธีชำระ</dt><dd>{{ methodLabel(p.method) }}</dd>
                <dt>วันที่ได้รับเงิน</dt><dd>{{ p.paidOn ? thaiDate(p.paidOn) : 'ไม่ระบุ' }}</dd>
                <dt>เลขอ้างอิง</dt><dd>{{ p.reference || '—' }}</dd>
                <dt>ผู้บันทึก</dt><dd>{{ p.recordedByName || '—' }}</dd>
                <dt>บันทึกเมื่อ</dt><dd>{{ thaiDateTime(p.createdAt) }}</dd>
                @if (p.note) { <dt>หมายเหตุ</dt><dd>{{ p.note }}</dd> }
              </dl>
            </div>
          </div>

          <app-attachment-card title="สลิปโอนเงิน" entityType="PAYMENT" [entityId]="p.id" [files]="p.attachments"
                               [canUpload]="(auth.canInvoice() || auth.isRep()) && !cancelled()"
                               uploadSuccess="อัปโหลดสลิปแล้ว" emptyText="ยังไม่มีสลิป" (changed)="detail.reload()" />
        </div>
      </div>
    } @else {
      <app-load-state [error]="detail.error()" back="/cheques" backText="กลับไปรายการรับชำระ" />
    }
  `,
})
export class PaymentDetailComponent {
  readonly id = input.required<string>();

  private api = inject(ApiService);
  readonly auth = inject(AuthService);
  private request = inject(RequestService);

  readonly detail = detailLoader(this.id, (id) => this.api.payment(id));
  readonly pay = this.detail.data;
  // กันกดปุ่มซ้ำระหว่างรอผล
  readonly busy = signal(false);
  readonly cancelled = computed(() => this.pay()?.status === 'CANCELLED');

  readonly baht = baht;
  readonly thaiDate = thaiDate;
  readonly thaiDateTime = thaiDateTime;
  readonly methodLabel = (m: string | null) => (m ? PAYMENT_METHOD_LABEL[m] ?? m : 'ไม่ระบุ');

  // ยกเลิกรายการที่บันทึกผิด ยังเก็บประวัติไว้ ยอดที่ตัดชำระคืนกลับไปที่ใบแจ้งหนี้
  cancelPayment(p: PaymentDetail) {
    this.request.cancelWithReason(
      `ยกเลิกรายการรับชำระ ยอด ${baht(p.amount)} หรือไม่\n`
      + `ยอดที่ตัดชำระใบแจ้งหนี้ ${p.invoiceCount} ใบจะคืนกลับ ระบุเหตุผล (ไม่บังคับ)`,
      (reason) => this.api.cancelPayment(p.id, reason),
      { busy: this.busy, success: 'ยกเลิกรายการรับชำระแล้ว', done: this.detail.reload },
    );
  }
}

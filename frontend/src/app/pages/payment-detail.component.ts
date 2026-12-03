import { Component, computed, inject, input, signal, effect, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { RequestService } from '../core/request.service';
import { AttachmentCardComponent } from '../core/attachment-card.component';
import { errorMessage } from '../core/auth.interceptor';
import { PaymentDetail } from '../core/models';
import {
  PAYMENT_METHOD_LABEL, PAYMENT_STATE_LABEL, baht, thaiDate, thaiDateShort, thaiDateTime,
} from '../core/format';

// หน้ารายละเอียดการรับชำระแบบโอนหรือเงินสด หน้าตาเหมือนหน้ารายละเอียดเช็ค
@Component({
  selector: 'app-payment-detail',
  standalone: true,
  imports: [CommonModule, RouterLink, AttachmentCardComponent],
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
        <div class="card" style="margin-bottom:14px">
          <div class="card-body small">
            <span class="chip red">ยกเลิกแล้ว</span>
            ยอดที่เคยตัดชำระคืนกลับไปที่ใบแจ้งหนี้แล้ว
            · ยกเลิกเมื่อ {{ p.cancelledAt ? thaiDateTime(p.cancelledAt) : '—' }} โดย {{ p.cancelledByName || '—' }}
            @if (p.cancelReason) { <div style="margin-top:6px">เหตุผล {{ p.cancelReason }}</div> }
          </div>
        </div>
      }

      <div class="grid grid-4" style="margin-bottom:14px">
        <div class="kpi">
          <div class="bar"></div>
          <div class="label">ยอดที่ได้รับ</div>
          <div class="value">{{ baht(p.amount) }}</div>
          <div class="meta">{{ methodLabel(p.method) }}</div>
        </div>
        <div class="kpi green">
          <div class="bar"></div>
          <div class="label">{{ cancelled() ? 'เคยตัดชำระ' : 'ตัดชำระแล้ว' }}</div>
          <div class="value">{{ baht(p.allocatedAmount) }}</div>
          <div class="meta">{{ p.invoiceCount | number }} ใบแจ้งหนี้</div>
        </div>
        <div class="kpi amber">
          <div class="bar"></div>
          <div class="label">วันที่ได้รับเงิน</div>
          <div class="value" style="font-size:20px">{{ p.paidOn ? thaiDate(p.paidOn) : 'ไม่ระบุ' }}</div>
          <div class="meta">ผู้บันทึก {{ p.recordedByName || '—' }}</div>
        </div>
        <div class="kpi violet">
          <div class="bar"></div>
          <div class="label">สลิป</div>
          <div class="value" style="font-size:20px">{{ p.attachments.length ? p.attachments.length + ' ไฟล์' : 'ยังไม่แนบ' }}</div>
          <div class="meta">เลขอ้างอิง {{ p.reference || '—' }}</div>
        </div>
      </div>

      <div class="grid" style="grid-template-columns:1.3fr 1fr;align-items:start">
        <div class="card">
          <div class="card-head">
            <h2>รายการตัดชำระ</h2>
            @if (cancelled()) { <span class="chip red">ยกเลิกแล้ว</span> } @else { <span class="chip green">เงินเข้าแล้ว</span> }
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>ใบแจ้งหนี้</th><th>วันที่ออก</th><th>ครบกำหนด</th><th class="num">ยอดใบ</th><th class="num">ตัดชำระ</th><th>สถานะใบ</th></tr></thead>
              <tbody>
                @for (a of p.allocations; track a.id) {
                  <tr class="clickable" [routerLink]="['/invoices', a.invoiceId]">
                    <td class="mono small">{{ a.invoiceNo }}</td>
                    <td class="small">{{ thaiDateShort(a.issueDate) }}</td>
                    <td class="small">{{ thaiDateShort(a.dueDate) }}</td>
                    <td class="num">{{ baht(a.invoiceTotal) }}</td>
                    <td class="num"><b>{{ baht(a.amount) }}</b></td>
                    <td><span [class]="'chip ' + paymentTone(a.paymentState)">{{ paymentState(a.paymentState) }}</span></td>
                  </tr>
                } @empty {
                  <tr><td colspan="6" class="empty small">ไม่มีใบแจ้งหนี้ที่ตัดชำระ</td></tr>
                }
              </tbody>
            </table>
          </div>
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
                               uploadSuccess="อัปโหลดสลิปแล้ว" emptyText="ยังไม่มีสลิป" (changed)="load()" />
        </div>
      </div>
    } @else {
      @if (loadError()) {
        <div class="card"><div class="empty">
          <div style="margin-bottom:10px">โหลดข้อมูลไม่สำเร็จ: {{ loadError() }}</div>
          <a routerLink="/cheques">← กลับไปรายการรับชำระ</a>
        </div></div>
      } @else {
        <div class="card"><div class="empty">กำลังโหลด…</div></div>
      }
    }
  `,
})
export class PaymentDetailComponent {
  readonly id = input.required<string>();

  private api = inject(ApiService);
  readonly auth = inject(AuthService);
  private request = inject(RequestService);

  readonly pay = signal<PaymentDetail | null>(null);
  readonly loadError = signal('');
  // กันกดปุ่มซ้ำระหว่างรอผล
  readonly busy = signal(false);
  readonly cancelled = computed(() => this.pay()?.status === 'CANCELLED');

  readonly baht = baht;
  readonly thaiDate = thaiDate;
  readonly thaiDateShort = thaiDateShort;
  readonly thaiDateTime = thaiDateTime;
  readonly methodLabel = (m: string | null) => (m ? PAYMENT_METHOD_LABEL[m] ?? m : 'ไม่ระบุ');
  readonly paymentState = (s: string) => PAYMENT_STATE_LABEL[s]?.text ?? s;
  readonly paymentTone = (s: string) => PAYMENT_STATE_LABEL[s]?.tone ?? '';

  // โหลดใหม่ทุกครั้งที่รหัสในลิงก์เปลี่ยน
  constructor() {
    effect(() => {
      this.id();
      untracked(() => {
        this.pay.set(null);
        this.loadError.set('');
        this.load();
      });
    });
  }

  load() {
    const id = this.id();
    this.api.payment(id).subscribe({
      // ข้ามผลที่มาช้าของรายการก่อนหน้า
      next: (p) => {
        if (id === this.id()) this.pay.set(p);
      },
      error: (e) => {
        if (id === this.id()) this.loadError.set(errorMessage(e));
      },
    });
  }

  // ยกเลิกรายการที่บันทึกผิด ยังเก็บประวัติไว้ ยอดที่ตัดชำระคืนกลับไปที่ใบแจ้งหนี้
  cancelPayment(p: PaymentDetail) {
    if (this.busy()) return;
    const reason = prompt(
      `ยกเลิกรายการรับชำระ ยอด ${baht(p.amount)} หรือไม่\n`
      + `ยอดที่ตัดชำระใบแจ้งหนี้ ${p.invoiceCount} ใบจะคืนกลับ ระบุเหตุผล (ไม่บังคับ)`,
      '',
    );
    if (reason === null) return;
    this.request.run(this.api.cancelPayment(p.id, reason.trim()), {
      busy: this.busy,
      success: 'ยกเลิกรายการรับชำระแล้ว',
      done: () => this.load(),
    });
  }
}

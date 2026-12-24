import { Component, computed, inject, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { ToastService } from '../core/toast.service';
import { RequestService } from '../core/request.service';
import { AttachmentCardComponent } from '../core/attachment-card.component';
import { ChequeDetail } from '../core/models';
import { DateInputComponent } from '../core/date-input.component';
import { CHEQUE_DELIVERY_LABEL, CHEQUE_STATUS_LABEL, NEXT_CHEQUE_STATUS, baht, thaiDate } from '../core/format';
import { detailLoader } from '../core/page-helpers';
import { AllocationTableComponent, CancelledNoteComponent, KpiComponent, LoadStateComponent } from '../core/ui.components';

@Component({
  selector: 'app-cheque-detail',
  standalone: true,
  imports: [
    CommonModule, FormsModule, RouterLink, DateInputComponent, AttachmentCardComponent,
    AllocationTableComponent, CancelledNoteComponent, KpiComponent, LoadStateComponent,
  ],
  template: `
    @if (ch(); as c) {
      <div class="page-head">
        <div>
          <a routerLink="/cheques" class="small">← กลับไปรายการเช็ค</a>
          <h1 class="mono">
            เช็ค {{ c.chequeNo }}
            @if (c.status === 'CANCELLED') { <span class="chip red" style="vertical-align:middle;font-size:13px">ยกเลิกแล้ว</span> }
          </h1>
          <p>{{ c.hospitalName }} · {{ c.bankName }}{{ c.bankBranch ? ' สาขา' + c.bankBranch : '' }}</p>
        </div>
        <div class="row wrap">
          @if (canChangeStatus() && c.status !== 'CANCELLED' && statusChoices().length > 1) {
            <select [(ngModel)]="newStatus" (ngModelChange)="onStatusPicked(c)" style="width:170px">
              @for (s of statusChoices(); track s) { <option [value]="s">{{ statusLabel(s) }}</option> }
            </select>
            @if (statusDateLabel(c.status); as label) {
              <div style="width:170px" [title]="label">
                <app-date-input noFuture [(ngModel)]="statusDate" [attr.aria-label]="label" />
              </div>
            }
            @if (needsDepositForClear(c)) {
              <div style="width:170px" title="วันที่นำฝาก">
                <div class="small muted">วันที่นำฝาก</div>
                <app-date-input noFuture [(ngModel)]="depositDate" aria-label="วันที่นำฝาก" />
              </div>
            }
            <button class="btn primary" (click)="updateStatus()" [disabled]="busy() || newStatus === c.status">อัปเดตสถานะ</button>
          }
          @if (auth.canInvoice() && c.status !== 'CANCELLED') {
            <button class="btn danger" (click)="cancelCheque(c)" [disabled]="busy()">ยกเลิกเช็ค</button>
          }
        </div>
      </div>

      @if (c.status === 'CANCELLED') {
        <app-cancelled-note text="ยอดที่ตัดชำระคืนกลับไปที่ใบแจ้งหนี้แล้ว" [at]="c.cancelledAt" [by]="c.cancelledByName" [reason]="c.cancelReason" />
      }

      <div class="grid grid-4" style="margin-bottom:14px">
        <div class="kpi" app-kpi label="ยอดเช็ค" [value]="baht(c.amount)" [meta]="'วันที่หน้าเช็ค ' + thaiDate(c.chequeDate)"></div>
        <div class="kpi green" app-kpi label="ตัดชำระแล้ว" [value]="baht(c.allocatedAmount)" [meta]="(c.invoiceCount | number) + ' ใบแจ้งหนี้'"></div>
        <div class="kpi amber" app-kpi label="วันที่รับเช็ค" small [value]="thaiDate(c.receivedDate)" [meta]="'ผู้รับ ' + (c.receivedByName || '—')"></div>
        <div class="kpi" [class.violet]="!c.atCompany" app-kpi label="ถึงบริษัท" small
             [value]="c.atCompany ? thaiDate(c.companyReceivedDate) : 'ยังไม่ถึง'" [meta]="deliveryLabel(c.deliveryMethod)"></div>
      </div>

      <div class="grid" style="grid-template-columns:1.3fr 1fr;align-items:start">
        <div class="card">
          <div class="card-head">
            <h2>รายการตัดชำระ</h2>
            <span [class]="'chip ' + statusTone(c.status)">
              {{ statusLabel(c.status) }}
            </span>
          </div>
          <app-allocation-table [rows]="c.allocations" emptyText="เช็คนี้ยังไม่ถูกตัดชำระใบแจ้งหนี้ใด" />
        </div>

        <div style="display:flex;flex-direction:column;gap:14px">
          <div class="card">
            <div class="card-head"><h2>ข้อมูลเช็ค</h2></div>
            <div class="card-body">
              <dl class="kv">
                <dt>ธนาคาร</dt><dd>{{ c.bankName }} {{ c.bankBranch || '' }}</dd>
                <dt>เลขที่เช็ค</dt><dd class="mono">{{ c.chequeNo }}</dd>
                <dt>วันที่หน้าเช็ค</dt><dd>{{ thaiDate(c.chequeDate) }}</dd>
                <dt>วันที่รับ</dt><dd>{{ thaiDate(c.receivedDate) }}</dd>
                <dt>วันที่นำฝาก</dt><dd>{{ c.depositedDate ? thaiDate(c.depositedDate) : 'ยังไม่นำฝาก' }}</dd>
                <dt>วันที่เงินเข้า</dt><dd>{{ c.clearedDate ? thaiDate(c.clearedDate) : 'ยังไม่เข้า' }}</dd>
                <dt>วิธีนำส่ง</dt><dd>{{ deliveryLabel(c.deliveryMethod) }}</dd>
                <dt>ถึงบริษัท</dt><dd>{{ c.atCompany ? thaiDate(c.companyReceivedDate) : 'ยังไม่ถึงบริษัท' }}</dd>
                @if (c.note) { <dt>หมายเหตุ</dt><dd>{{ c.note }}</dd> }
              </dl>
            </div>
          </div>

          <app-attachment-card title="ไฟล์ scan เช็ค" entityType="CHEQUE" [entityId]="c.id" [files]="c.attachments"
                               [canUpload]="c.status !== 'CANCELLED' && !c.attachments.length" emptyText="ยังไม่มีไฟล์ scan เช็ค" (changed)="detail.reload()" />
        </div>
      </div>
    } @else {
      <app-load-state [error]="detail.error()" back="/cheques" backText="กลับไปรายการเช็ค" />
    }
  `,
})
export class ChequeDetailComponent {
  // กันกดปุ่มบันทึกซ้ำระหว่างรอผล
  readonly busy = signal(false);
  readonly id = input.required<string>();

  private api = inject(ApiService);
  readonly auth = inject(AuthService);
  private toast = inject(ToastService);
  private request = inject(RequestService);

  // โหลดเสร็จแล้วตั้งช่องสถานะเป็นสถานะปัจจุบันของเช็ค
  readonly detail = detailLoader(this.id, (id) => this.api.cheque(id), {
    loaded: (c) => {
      this.newStatus = c.status;
      this.statusDate = '';
      this.depositDate = '';
    },
  });
  readonly ch = this.detail.data;
  newStatus = 'RECEIVED';
  // วันที่ของสถานะใหม่ ใช้ตอนเปลี่ยนเป็นนำฝากแล้วหรือเงินเข้าแล้ว ค่าเริ่มต้นคือวันนี้
  statusDate = '';
  // วันที่นำฝาก ใช้เมื่อเปลี่ยนเป็นเงินเข้าแล้วแต่เช็คยังไม่มีวันที่นำฝาก
  depositDate = '';

  // เลือกสถานะใหม่ ล้างช่องวันที่ ถ้าเคยมีวันที่ของสถานะนั้นอยู่แล้วให้ใช้วันเดิม
  // ถ้าต้องกรอกวันที่นำฝากเพิ่ม ใส่วันที่รับเช็คไว้ก่อนให้แก้ได้
  onStatusPicked(c: ChequeDetail) {
    this.statusDate = this.newStatus === 'DEPOSITED' ? c.depositedDate ?? '' : '';
    this.depositDate = this.needsDepositForClear(c) ? c.receivedDate : '';
  }

  // เปลี่ยนเป็นเงินเข้าแล้ว ต้องมีวันที่นำฝาก ถ้าเช็คยังไม่มีต้องกรอกเพิ่ม
  needsDepositForClear(c: ChequeDetail): boolean {
    return this.newStatus === 'CLEARED' && c.status !== 'CLEARED' && !c.depositedDate;
  }

  // ชื่อช่องวันที่ที่ต้องกรอก ตามสถานะที่เลือก ถ้าไม่ต้องกรอกคืนค่าว่าง
  statusDateLabel(current: string): string {
    if (this.newStatus === current) return '';
    if (this.newStatus === 'DEPOSITED') return 'วันที่นำฝาก';
    if (this.newStatus === 'CLEARED') return 'วันที่เงินเข้า';
    return '';
  }

  readonly baht = baht;
  readonly thaiDate = thaiDate;
  readonly statusLabel = (s: string) => CHEQUE_STATUS_LABEL[s]?.text ?? s;
  readonly statusTone = (s: string) => CHEQUE_STATUS_LABEL[s]?.tone ?? '';
  readonly deliveryLabel = (m: string) => CHEQUE_DELIVERY_LABEL[m] ?? m;

  // ผู้แทนเปลี่ยนสถานะได้เฉพาะเช็คของโรงพยาบาลที่ตัวเองดูแลอยู่ตอนนี้
  // ถ้าโรงพยาบาลย้ายไปให้คนอื่นแล้ว ยังเปิดดูได้แต่เปลี่ยนสถานะไม่ได้
  readonly canChangeStatus = computed(() => {
    if (this.auth.canInvoice()) return true;
    return this.auth.isRep() && this.ch()?.repId === this.auth.user()?.id;
  });

  // ตัวเลือกสถานะ คนทั่วไปเลือกได้แค่ขั้นถัดไป ผู้ดูแลระบบและผู้จัดการเลือกได้ทุกสถานะไว้แก้กรณีกดผิด
  // ผู้แทนเปลี่ยนเป็นเงินเข้าแล้วไม่ได้ ต้องให้บัญชียืนยัน
  readonly statusChoices = computed(() => {
    const current = this.ch()?.status;
    if (!current) return [];
    // ยกเลิกเช็คต้องกดปุ่มยกเลิก ไม่ให้เลือกจากช่องสถานะ
    if (this.auth.canManage()) return Object.keys(CHEQUE_STATUS_LABEL).filter((s) => s !== 'CANCELLED');
    const next = (NEXT_CHEQUE_STATUS[current] ?? []).filter((s) => !(s === 'CLEARED' && this.auth.isRep()));
    return [current, ...next];
  });

  // ยกเลิกเช็คที่บันทึกผิด ยังเก็บประวัติไว้ ยอดที่ตัดชำระคืนกลับไปที่ใบแจ้งหนี้
  cancelCheque(c: ChequeDetail) {
    this.request.cancelWithReason(
      `ยกเลิกเช็คเลขที่ ${c.chequeNo} ยอด ${baht(c.amount)} หรือไม่\n`
      + 'ยอดที่ตัดชำระใบแจ้งหนี้จะคืนกลับ ระบุเหตุผล (ไม่บังคับ)',
      (reason) => this.api.cancelCheque(c.id, reason),
      { busy: this.busy, success: `ยกเลิกเช็คเลขที่ ${c.chequeNo} แล้ว`, done: this.detail.reload },
    );
  }

  updateStatus() {
    if (this.busy()) return;
    const c = this.ch();
    const label = c ? this.statusDateLabel(c.status) : '';
    // ต้องเลือกวันที่ก่อน ไม่อย่างนั้นไม่อัปเดต
    if (label && !this.statusDate) {
      this.toast.error(`กรุณาเลือก${label}ก่อนอัปเดตสถานะ`);
      return;
    }
    const needsDeposit = !!c && this.needsDepositForClear(c);
    if (needsDeposit && !this.depositDate) {
      this.toast.error('กรุณาเลือกวันที่นำฝากก่อนอัปเดตสถานะ');
      return;
    }
    const body: Record<string, string> = { status: this.newStatus };
    if (this.newStatus === 'DEPOSITED' && this.statusDate) body['depositedDate'] = this.statusDate;
    if (needsDeposit) body['depositedDate'] = this.depositDate;
    if (this.newStatus === 'CLEARED' && this.statusDate) body['clearedDate'] = this.statusDate;
    this.request.run(this.api.updateCheque(this.id(), body), {
      busy: this.busy,
      success: 'อัปเดตสถานะเช็คแล้ว',
      done: this.detail.reload,
    });
  }
}

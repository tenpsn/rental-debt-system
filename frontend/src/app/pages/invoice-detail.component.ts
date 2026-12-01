import { Component, computed, inject, input, signal, effect, untracked } from '@angular/core';
import { finalize } from 'rxjs';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { SearchSelectComponent, toHospitalOptions } from '../core/search-select.component';
import { AuthService } from '../core/auth.service';
import { ToastService } from '../core/toast.service';
import { errorMessage } from '../core/auth.interceptor';
import { Category, Contract, Hospital, InvoiceDetail, Period, User } from '../core/models';
import { DateInputComponent } from '../core/date-input.component';
import {
  CHEQUE_STATUS_LABEL, DELIVERY_METHOD_LABEL, DELIVERY_STATUS_LABEL, PAYMENT_METHOD_LABEL, PAYMENT_STATE_LABEL,
  RECEIPT_TYPE_LABEL, CONTRACT_TYPE_LABEL,
  baht, baht4, fileIcon, fileSize, percent, thaiDate, thaiDateShort, thaiDateTime,
  todayIso,
} from '../core/format';
import { ModalDirective } from '../core/modal.directive';

@Component({
  selector: 'app-invoice-detail',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, DateInputComponent, ModalDirective, SearchSelectComponent],
  template: `
    @if (inv(); as i) {
      <div class="page-head">
        <div>
          <a routerLink="/invoices" class="small">← กลับไปรายการใบแจ้งหนี้</a>
          <h1 class="mono">{{ i.invoiceNo }}</h1>
          <p>
            {{ i.hospitalName }} ·
            @if (i.contractId) {
              สัญญา <a [routerLink]="['/contracts', i.contractId]" class="mono">{{ i.contractNo }}</a>
            } @else { ไม่มีสัญญา }
            @if (i.periodLabel) { · งวดที่ {{ i.periodLabel }} } @else if (i.periodNo) { · งวดที่ {{ i.periodNo }} }
            @if (i.categoryCode) { <span class="chip blue" style="margin-left:6px">{{ i.categoryCode }}</span> }
          </p>
        </div>
        <div class="row wrap">
          @if (auth.canInvoice() && i.status !== 'CANCELLED') {
            <button class="btn" (click)="openEdit(i)">แก้ไขใบแจ้งหนี้</button>
            <button class="btn" (click)="openPayment(i)" [disabled]="i.unallocatedAmount <= 0">+ รับชำระ (โอน/เงินสด)</button>
          }
          <button class="btn primary" (click)="openDelivery()">+ บันทึกการจัดส่ง</button>
          @if (auth.canCancelInvoice() && i.status !== 'CANCELLED') {
            <button class="btn danger" (click)="cancel()">ยกเลิกใบแจ้งหนี้</button>
          }
        </div>
      </div>

      <div class="grid grid-4" style="margin-bottom:14px">
        <div class="kpi">
          <div class="bar"></div>
          <div class="label">ยอดรวมทั้งสิ้น</div>
          <div class="value">{{ baht(i.totalAmount) }}</div>
          <div class="meta">ก่อน VAT {{ baht4(i.amount) }} · VAT {{ baht4(i.vatAmount) }}</div>
        </div>
        <div class="kpi green">
          <div class="bar"></div>
          <div class="label">รับชำระแล้ว (เงินเข้าแล้ว)</div>
          <div class="value">{{ baht(i.clearedAmount - i.whtAmount) }}</div>
          <div class="meta">
            {{ percent(i.totalAmount ? (i.clearedAmount / i.totalAmount) * 100 : 0) }} ของใบนี้
            @if (i.whtAmount) { · หัก ณ ที่จ่าย {{ baht(i.whtAmount) }} }
            @if (pendingCheque(i) > 0) { · เช็ครอเงินเข้า {{ baht(pendingCheque(i)) }} }
          </div>
        </div>
        <div class="kpi amber">
          <div class="bar"></div>
          <div class="label">คงค้าง</div>
          <div class="value">{{ baht(i.outstandingAmount) }}</div>
          <div class="meta">สถานะ {{ stateLabel(i.paymentState) }}</div>
        </div>
        <div class="kpi" [class.red]="i.daysOverdue > 0">
          <div class="bar"></div>
          <div class="label">ครบกำหนด / อายุหนี้</div>
          @if (i.dueDate) {
            <div class="value" style="font-size:20px">{{ thaiDate(i.dueDate) }}</div>
            <div class="meta">{{ i.daysOverdue > 0 ? 'เกินกำหนด ' + i.daysOverdue + ' วัน' : 'ยังไม่เกินกำหนด' }}</div>
          } @else {
            <div class="value" style="font-size:20px">รอส่งถึง</div>
            <div class="meta">นับเครดิตเทอมเมื่อบันทึกว่าส่งถึงหรือผู้รับตอบรับ</div>
          }
        </div>
      </div>

      <div class="grid" style="grid-template-columns:1.35fr 1fr;align-items:start;margin-bottom:14px">
        <div class="card">
          <div class="card-head">
            <h2>ประวัติการจัดส่ง</h2>
            <span class="chip" [class.green]="i.deliveryCount > 0" [class.amber]="!i.deliveryCount">
              {{ i.deliveryCount > 0 ? 'ส่งแล้ว ' + i.deliveryCount + ' ครั้ง' : 'ยังไม่ส่ง' }}
            </span>
          </div>
          <div class="card-body">
            <div class="timeline">
              @for (d of i.deliveries; track d.id) {
                <div class="tl-item">
                  <div class="tl-dot"></div>
                  <div class="tl-body">
                    <div class="row between">
                      <span class="row" style="gap:6px">
                        <b>{{ methodLabel(d.method) }}</b>
                        @if (deliveryStatus(d.status); as st) { <span [class]="'chip ' + st.tone">{{ st.text }}</span> }
                      </span>
                      <span class="row" style="gap:4px">
                        <span class="small muted">{{ thaiDate(d.deliveredOn) }}</span>
                        @if (auth.canDeleteDelivery()) {
                          <button type="button" class="icon-del" title="ลบประวัติการจัดส่ง"
                                  [attr.aria-label]="'ลบประวัติการจัดส่งวันที่ ' + thaiDate(d.deliveredOn)"
                                  [disabled]="deletingDelivery()" (click)="deleteDelivery(d.id, d.deliveredOn)">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" /></svg>
                          </button>
                        }
                      </span>
                    </div>
                    <div class="small" style="margin-top:3px">
                      ถึง {{ d.recipientType === 'REP' ? 'ผู้แทน' : d.recipientType === 'HOSPITAL' ? 'โรงพยาบาล' : 'อื่น ๆ' }}
                      {{ d.recipientName ? '· ' + d.recipientName : '' }}
                    </div>
                    @if (d.courierName || d.trackingNo) {
                      <div class="small muted">ขนส่ง {{ d.courierName || '—' }} · เลขพัสดุ {{ d.trackingNo || '—' }}</div>
                    }
                    @if (d.note) { <div class="small muted">หมายเหตุ: {{ d.note }}</div> }
                    <div class="small muted" style="margin-top:2px">บันทึกโดย {{ d.recordedByName || '—' }}</div>
                  </div>
                </div>
              } @empty {
                <div class="empty small">ยังไม่มีประวัติการจัดส่ง</div>
              }
            </div>
          </div>
        </div>

        <div style="display:flex;flex-direction:column;gap:14px">
          <div class="card">
            <div class="card-head"><h2>ข้อมูลใบแจ้งหนี้</h2></div>
            <div class="card-body">
              <dl class="kv">
                <dt>วันที่ออก</dt><dd>{{ thaiDate(i.issueDate) }}</dd>
                @if (i.description) { <dt>รายละเอียดสินค้า</dt><dd>{{ i.description }}</dd> }
                <dt>หมวดหมู่</dt><dd>{{ i.categoryCode ? i.categoryCode + ' · ' + i.categoryName : '—' }}</dd>
                @if (i.periodStart) { <dt>ช่วงงวด</dt><dd>{{ thaiDate(i.periodStart) }} – {{ thaiDate(i.periodEnd) }}</dd> }
                @if (i.pricingMode) { <dt>รูปแบบ</dt><dd>{{ i.pricingMode === 'FIXED' ? 'เหมารายงวด' : 'จ่ายตามใช้' }}</dd> }
                @if (i.usageQty) { <dt>ปริมาณ</dt><dd>{{ i.usageQty }}</dd> }
                <dt>หัก ณ ที่จ่าย</dt>
                <dd>{{ i.whtAmount ? i.whtRate + '% = ' + baht(i.whtAmount, 2) : i.whtFlag ? 'หัก (ไม่ทราบอัตราและยอด)' : 'ไม่หัก' }}</dd>
                <dt>ผู้ขาย</dt><dd>{{ i.sellerName || '—' }}</dd>
                <dt>ผู้รับผิดชอบ</dt><dd>{{ i.repName || '—' }}</dd>
                @if (i.contractNameText && !i.contractId) { <dt>ชื่อสัญญา (Access)</dt><dd>{{ i.contractNameText }}</dd> }
                @if (i.statusText) { <dt>สถานะเดิม (Access)</dt><dd>{{ i.statusText }}</dd> }
                @if (i.note) { <dt>หมายเหตุ</dt><dd>{{ i.note }}</dd> }
              </dl>
            </div>
          </div>

          <div class="card">
            <div class="card-head">
              <h2>ประวัติรับชำระ</h2>
              <span class="small muted">{{ history().length | number }} รายการ</span>
            </div>
            <div class="card-body" style="padding:0">
              <table>
                <thead><tr><th>วันที่</th><th>ช่องทาง</th><th class="num">ยอด</th><th></th></tr></thead>
                <tbody>
                  @for (h of history(); track h.key) {
                    @if (h.cheque; as c) {
                      <tr class="clickable" [routerLink]="['/cheques', c.id]">
                        <td class="small">{{ thaiDateShort(c.receivedDate) }}</td>
                        <td class="small">
                          <span class="chip blue">เช็ค</span>
                          <span class="mono"> {{ c.chequeNo }}</span>
                          <div class="muted">{{ c.bankName }}</div>
                        </td>
                        <td class="num">{{ baht(c.allocatedAmount, 2) }}</td>
                        <td><span [class]="'chip ' + chequeTone(c.status)">{{ chequeState(c.status) }}</span></td>
                      </tr>
                    }
                    @if (h.payment; as p) {
                      <tr>
                        <td class="small">{{ thaiDateShort(p.paidOn) }}</td>
                        <td class="small">
                          <span [class]="'chip ' + (p.method === 'CASH' ? 'amber' : p.method ? 'green' : '')">{{ paymentMethod(p.method) }}</span>
                          @if (p.reference) { <div class="muted">อ้างอิง {{ p.reference }}</div> }
                          @if (p.note) { <div class="muted">{{ p.note }}</div> }
                          <div class="slip-list">
                            @for (f of p.files; track f.id) {
                              <span class="slip">
                                <a href="#" [title]="f.fileName" (click)="openFile($event, f.id)">{{ fileIcon(f.mimeType) }} สลิป</a>
                                @if (auth.canDeleteAttachment()) {
                                  <button type="button" class="slip-del" title="ลบสลิป" [attr.aria-label]="'ลบสลิป ' + f.fileName"
                                          [disabled]="deletingFile()" (click)="deleteFile(f.id, f.fileName)">✕</button>
                                }
                              </span>
                            }
                            @if (auth.canInvoice() || auth.isRep()) {
                              <label class="slip-add" title="แนบรูปสลิปโอนเงิน">
                                + แนบสลิป
                                <input type="file" accept=".pdf,image/*" hidden (change)="uploadSlip(p.id, $event)" />
                              </label>
                            }
                          </div>
                        </td>
                        <td class="num">{{ baht(p.amount, 2) }}</td>
                        <td style="width:36px">
                          @if (auth.canInvoice()) {
                            <button type="button" class="icon-del" title="ลบรายการรับชำระ" [disabled]="busy()"
                                    [attr.aria-label]="'ลบรายการรับชำระวันที่ ' + thaiDate(p.paidOn)" (click)="deletePayment(p.id, p.paidOn)">
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" /></svg>
                            </button>
                          }
                        </td>
                      </tr>
                    }
                  } @empty {
                    <tr><td colspan="4" class="empty small">ยังไม่ได้รับชำระ</td></tr>
                  }
                </tbody>
                @if (history().length || i.whtAmount) {
                  <tfoot>
                    @if (i.whtAmount) {
                      <tr>
                        <td class="small muted" colspan="2">หัก ณ ที่จ่าย {{ i.whtRate }}%</td>
                        <td class="num small muted">{{ baht(i.whtAmount, 2) }}</td>
                        <td></td>
                      </tr>
                    }
                    <tr class="history-total">
                      <td colspan="2"><b>รวมรับชำระ (เงินเข้าแล้ว)</b></td>
                      <td class="num"><b>{{ baht(i.clearedAmount) }}</b></td>
                      <td></td>
                    </tr>
                    @if (pendingCheque(i) > 0) {
                      <tr>
                        <td class="small" colspan="2" style="color:var(--amber)">เช็ครอเงินเข้า ยังไม่นับเป็นยอดรับชำระ</td>
                        <td class="num small" style="color:var(--amber)">{{ baht(pendingCheque(i)) }}</td>
                        <td></td>
                      </tr>
                    }
                  </tfoot>
                }
              </table>
            </div>
          </div>

          <div class="card">
            <div class="card-head">
              <h2>ใบเสร็จ / ใบกำกับภาษี</h2>
              @if (auth.canInvoice() && i.paymentState === 'PAID' && !activeReceipt(i)) {
                <a class="btn sm primary" routerLink="/receipts" [queryParams]="{ new: 1, hospital: i.hospitalId, invoice: i.id }">+ ออกใบเสร็จ</a>
              }
            </div>
            <div class="card-body" style="padding:0">
              <table>
                <tbody>
                  @for (r of i.receipts; track r.id) {
                    <tr class="clickable" [routerLink]="['/receipts', r.id]">
                      <td>
                        <b class="mono">{{ r.receiptNo }}</b>
                        <div class="small muted">{{ receiptTypeLabel(r.receiptType) }}</div>
                      </td>
                      <td class="small">{{ thaiDateShort(r.issueDate) }}</td>
                      <td class="num">{{ baht(r.totalAmount) }}</td>
                      <td>
                        @if (r.status === 'CANCELLED') { <span class="chip red">ยกเลิกแล้ว</span> }
                        @else { <span class="chip green">ใช้งาน</span> }
                      </td>
                    </tr>
                  } @empty {
                    <tr><td colspan="4" class="empty small">
                      {{ i.paymentState === 'PAID' ? 'ชำระครบแล้ว ยังไม่ได้ออกใบเสร็จ' : 'ออกใบเสร็จได้เมื่อชำระครบ' }}
                    </td></tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2>ไฟล์แนบ (PDF ใบแจ้งหนี้)</h2>
          <label class="btn sm primary" style="cursor:pointer">
            + อัปโหลดไฟล์
            <input type="file" accept=".pdf,image/*" hidden (change)="upload(i.id, $event)" />
          </label>
        </div>
        <div class="card-body">
          <div class="file-list">
            @for (f of i.attachments; track f.id) {
              <div class="file-item">
                <a class="file-pill" href="#" [title]="f.fileName" (click)="openFile($event, f.id)">
                  <span class="file-ico">{{ fileIcon(f.mimeType) }}</span>
                  <span>
                    <b>{{ f.fileName }}</b>
                    <small class="muted">{{ fileSize(f.sizeBytes) }} · {{ thaiDateTime(f.createdAt) }}</small>
                  </span>
                </a>
                @if (auth.canDeleteAttachment()) {
                  <button type="button" class="file-del" title="ลบไฟล์" [attr.aria-label]="'ลบไฟล์ ' + f.fileName"
                          [disabled]="deletingFile()" (click)="deleteFile(f.id, f.fileName)">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" /></svg>
                  </button>
                }
              </div>
            } @empty {
              <div class="small muted">ยังไม่มีไฟล์แนบ — แนบ PDF ใบแจ้งหนี้เพื่อให้ตรวจสอบย้อนหลังได้</div>
            }
          </div>
        </div>
      </div>
    } @else {
      @if (loadError()) {
        <div class="card"><div class="empty">
          <div style="margin-bottom:10px">โหลดข้อมูลไม่สำเร็จ: {{ loadError() }}</div>
          <a routerLink="/invoices">← กลับไปรายการใบแจ้งหนี้</a>
        </div></div>
      } @else {
        <div class="card"><div class="empty">กำลังโหลด…</div></div>
      }
    }

    @if (editOpen() && inv(); as i) {
      <div class="modal-backdrop" appModal (dismiss)="editOpen.set(false)">
        <div class="modal" (click)="$event.stopPropagation()">
          <div class="modal-head"><h2>แก้ไขใบแจ้งหนี้</h2></div>
          <div class="modal-body" style="display:flex;flex-direction:column;gap:12px">
            <div class="grid grid-2">
              <div class="field"><label>เลขที่ IV</label><input [value]="i.invoiceNo" disabled title="ระบบรันเลขให้เอง แก้ไขไม่ได้" /></div>
              <div class="field"><label>วันที่</label><app-date-input [(ngModel)]="edit.issueDate" /></div>
            </div>
            @if (!edit.contractId) {
              <div class="field">
                <label>ชื่อลูกค้า</label>
                <app-search-select [(ngModel)]="edit.hospitalId" (ngModelChange)="loadLinkContracts()" [disabled]="i.chequeReceivedAmount > 0"
                                   [options]="hospitalOptions()" [allowEmpty]="false" />
              </div>
            }
            <div class="grid grid-2">
              <div class="field">
                <label>PO / สัญญา</label>
                <app-search-select [(ngModel)]="edit.contractId" (ngModelChange)="onLinkContractChange()"
                                   [options]="contractOptions()" emptyLabel="ไม่มีสัญญา" />
              </div>
              <div class="field">
                <label>งวด</label>
                <select [(ngModel)]="edit.periodId" [disabled]="!edit.contractId">
                  <option [ngValue]="null">ไม่ผูกงวด</option>
                  @for (p of linkPeriods(); track p.id) {
                    <option [ngValue]="p.id">งวด {{ p.periodNo }} · {{ thaiDateShort(p.periodStart) }} – {{ thaiDateShort(p.periodEnd) }}</option>
                  }
                </select>
              </div>
            </div>
            @if (edit.contractId !== i.contractId) {
              <div class="small muted" style="margin-top:-4px">
                {{ edit.contractId ? 'ผูกกับสัญญาแล้วจะใช้เครดิตเทอมของสัญญา และคำนวณวันครบกำหนดใหม่' : 'ถอดออกจากสัญญาแล้วจะใช้เครดิตเทอมของใบนี้ ถ้าไม่ได้กรอกไว้ใช้ 30 วัน' }}
              </div>
            }
            <div class="field"><label>รายละเอียดสินค้า</label><input [(ngModel)]="edit.description" /></div>
            <div class="grid grid-3">
              <div class="field">
                <label>หมวดหมู่</label>
                <select [(ngModel)]="edit.categoryCode">
                  <option value="">—</option>
                  @for (c of categories(); track c.code) { <option [value]="c.code">{{ c.code }} · {{ c.name }}</option> }
                </select>
              </div>
              <div class="field"><label>งวดที่</label><input [(ngModel)]="edit.periodLabel" placeholder="9/26" /></div>
              <div class="field">
                <label>ผู้ขาย</label>
                <select [(ngModel)]="edit.sellerId">
                  <option [ngValue]="null">—</option>
                  @for (u of users(); track u.id) { <option [ngValue]="u.id">{{ u.fullName }}</option> }
                </select>
              </div>
            </div>
            <div class="grid grid-3">
              <div class="field">
                <label>Total with VAT</label>
                <input type="number" min="0" step="0.01" [(ngModel)]="edit.totalAmount" [disabled]="i.chequeReceivedAmount > 0 || !!i.usageQty" />
              </div>
              <div class="field">
                <label>VAT (%)</label>
                <input type="number" min="0" max="100" [(ngModel)]="edit.vatRate" [disabled]="i.chequeReceivedAmount > 0" />
              </div>
              <div class="field">
                <label>หัก ณ ที่จ่าย (%)</label>
                <input type="number" min="0" max="100" step="0.5" [(ngModel)]="edit.whtRate" />
              </div>
            </div>
            @if (i.chequeReceivedAmount > 0) {
              <div class="small muted">ใบนี้มีการรับชำระแล้ว จึงแก้ยอดเงินไม่ได้</div>
            }
            <div class="field"><label>หมายเหตุ</label><textarea rows="2" [(ngModel)]="edit.note"></textarea></div>
          </div>
          <div class="modal-foot">
            <button class="btn" (click)="editOpen.set(false)">ยกเลิก</button>
            <button class="btn primary" (click)="saveEdit(i)" [disabled]="busy()">บันทึก</button>
          </div>
        </div>
      </div>
    }

    @if (paymentOpen()) {
      <div class="modal-backdrop" appModal (dismiss)="paymentOpen.set(false)">
        <div class="modal" (click)="$event.stopPropagation()">
          <div class="modal-head"><h2>บันทึกรับชำระ</h2></div>
          <div class="modal-body" style="display:flex;flex-direction:column;gap:12px">
            <div class="grid grid-2">
              <div class="field"><label>วันที่ได้รับเงิน</label><app-date-input [(ngModel)]="payment.paidOn" /></div>
              <div class="field">
                <label>วิธีชำระ</label>
                <select [(ngModel)]="payment.method">
                  <option [ngValue]="null">ไม่ระบุ</option>
                  <option value="TRANSFER">โอนเงิน</option>
                  <option value="CASH">เงินสด</option>
                  <option value="OTHER">อื่น ๆ</option>
                </select>
              </div>
            </div>
            <div class="grid grid-2">
              <div class="field"><label>จำนวนเงิน</label><input type="number" min="0" step="0.01" [(ngModel)]="payment.amount" /></div>
              <div class="field"><label>เลขอ้างอิง</label><input [(ngModel)]="payment.reference" placeholder="เช่น เลขที่รายการโอน" /></div>
            </div>
            <div class="field">
              <label>รูปสลิปโอนเงิน (ถ้ามี)</label>
              @if (slipFile) {
                <div class="slip-picked">
                  <span class="slip-picked-ico">{{ fileIcon(slipFile.type) }}</span>
                  <span class="slip-picked-text">
                    <b>{{ slipFile.name }}</b>
                    <small class="muted">{{ fileSize(slipFile.size) }}</small>
                  </span>
                  <button type="button" class="btn sm" (click)="slipFile = null">เปลี่ยน</button>
                </div>
              } @else {
                <label class="slip-drop">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" /></svg>
                  <span><b>เลือกรูปสลิป</b><small class="muted">JPG, PNG หรือ PDF ไม่เกิน 10 MB</small></span>
                  <input type="file" accept=".pdf,image/*" hidden (change)="pickSlip($event)" />
                </label>
              }
            </div>
            <div class="field"><label>หมายเหตุ</label><textarea rows="2" [(ngModel)]="payment.note"></textarea></div>
          </div>
          <div class="modal-foot">
            <button class="btn" (click)="paymentOpen.set(false)">ยกเลิก</button>
            <button class="btn primary" (click)="savePayment()" [disabled]="busy()">บันทึก</button>
          </div>
        </div>
      </div>
    }

    @if (deliveryOpen()) {
      <div class="modal-backdrop" appModal (dismiss)="deliveryOpen.set(false)">
        <div class="modal" (click)="$event.stopPropagation()">
          <div class="modal-head"><h2>บันทึกการจัดส่งใบแจ้งหนี้</h2></div>
          <div class="modal-body" style="display:flex;flex-direction:column;gap:12px">
            <div class="grid grid-2">
              <div class="field"><label>วันที่ส่ง</label><app-date-input [(ngModel)]="delivery.deliveredOn" /></div>
              <div class="field">
                <label>วิธีจัดส่ง</label>
                <select [(ngModel)]="delivery.method">
                  <option value="COURIER_TO_REP">ขนส่ง → ผู้แทนพื้นที่</option>
                  <option value="COURIER_TO_HOSPITAL">ขนส่ง → โรงพยาบาล</option>
                  <option value="HAND_TO_REP">ผู้แทนรับที่บริษัท</option>
                  <option value="HAND_TO_HOSPITAL">พนักงานนำส่งโรงพยาบาล</option>
                  <option value="EMAIL">อีเมล</option>
                  <option value="POST">ไปรษณีย์</option>
                </select>
              </div>
            </div>
            <div class="grid grid-2">
              <div class="field">
                <label>ผู้รับ</label>
                <select [(ngModel)]="delivery.recipientType">
                  <option value="REP">ผู้แทนพื้นที่</option>
                  <option value="HOSPITAL">โรงพยาบาล</option>
                  <option value="OTHER">อื่น ๆ</option>
                </select>
              </div>
              <div class="field"><label>ชื่อผู้รับ</label><input [(ngModel)]="delivery.recipientName" /></div>
            </div>
            <div class="grid grid-2">
              <div class="field"><label>บริษัทขนส่ง</label><input [(ngModel)]="delivery.courierName" placeholder="Kerry / Flash / ไปรษณีย์ไทย" /></div>
              <div class="field"><label>เลขพัสดุ</label><input [(ngModel)]="delivery.trackingNo" /></div>
            </div>
            <div class="field">
              <label>สถานะ</label>
              <select [(ngModel)]="delivery.status">
                <option value="DELIVERED">ส่งถึงแล้ว</option>
                <option value="IN_TRANSIT">อยู่ระหว่างขนส่ง</option>
                <option value="ACKNOWLEDGED">ผู้รับตอบรับ</option>
                <option value="RETURNED">ตีกลับ</option>
              </select>
            </div>
            <div class="field"><label>หมายเหตุ</label><textarea rows="2" [(ngModel)]="delivery.note"></textarea></div>
          </div>
          <div class="modal-foot">
            <button class="btn" (click)="deliveryOpen.set(false)">ยกเลิก</button>
            <button class="btn primary" (click)="saveDelivery()" [disabled]="busy()">บันทึก</button>
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
    .history-total td { border-top: 2px solid var(--line); }
    .slip-list { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
    .slip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border: 1px solid var(--line); border-radius: 999px; background: #fff; }
    .slip a { font-size: 12px; }
    .slip-del { border: none; background: none; color: var(--muted); cursor: pointer; padding: 0 2px; font-size: 11px; }
    .slip-del:hover { color: var(--red); }
    .slip-add { font-size: 12px; color: var(--brand); cursor: pointer; padding: 2px 4px; }
    .slip-add:hover { text-decoration: underline; }
    .slip-drop { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border: 1.5px dashed #c5d2e2; border-radius: 10px; background: #f8fbff; color: var(--brand); cursor: pointer; transition: border-color .15s, background .15s; }
    .slip-drop:hover { border-color: var(--brand); background: var(--brand-soft); }
    .slip-drop span, .slip-picked-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
    .slip-drop b { font-size: 13px; font-weight: 600; }
    .slip-drop small, .slip-picked-text small { font-size: 11.5px; }
    .slip-picked { display: flex; align-items: center; gap: 10px; padding: 8px 10px 8px 12px; border: 1px solid var(--line); border-radius: 10px; background: #fff; }
    .slip-picked-ico { font-size: 18px; }
    .slip-picked-text { flex: 1; }
    .slip-picked-text b { font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  `],
})
export class InvoiceDetailComponent {
  // กันกดลบไฟล์ซ้ำระหว่างรอผล
  readonly deletingFile = signal(false);
  readonly deletingDelivery = signal(false);
  // ข้อความเมื่อโหลดข้อมูลหลักของหน้าไม่สำเร็จ
  readonly loadError = signal('');
  // กันกดปุ่มบันทึกซ้ำระหว่างรอผล
  readonly busy = signal(false);
  readonly id = input.required<string>();

  private api = inject(ApiService);
  readonly auth = inject(AuthService);
  private toast = inject(ToastService);

  readonly inv = signal<InvoiceDetail | null>(null);
  readonly deliveryOpen = signal(false);
  readonly editOpen = signal(false);
  readonly paymentOpen = signal(false);
  readonly categories = signal<Category[]>([]);
  readonly users = signal<User[]>([]);
  readonly hospitals = signal<Hospital[]>([]);
  readonly hospitalOptions = computed(() => toHospitalOptions(this.hospitals()));
  readonly paymentMethod = (m: string | null) => (m ? PAYMENT_METHOD_LABEL[m] ?? m : 'ไม่ระบุ');

  // ยอดเช็คที่รับมาแล้วแต่เงินยังไม่เข้า ยังไม่นับเป็นยอดรับชำระ
  pendingCheque(i: InvoiceDetail): number {
    return Math.round((i.chequeReceivedAmount - (i.clearedAmount - i.whtAmount)) * 100) / 100;
  }

  // รวมเช็คกับเงินโอนและเงินสดเป็นรายการเดียว เรียงตามวันที่ได้รับ
  readonly history = computed(() => {
    const i = this.inv();
    if (!i) return [];
    const rows = [
      ...i.cheques.map((c) => ({ key: 'c' + c.id, date: c.receivedDate, cheque: c, payment: null })),
      ...i.payments.map((p) => ({ key: 'p' + p.id, date: p.paidOn, cheque: null, payment: p })),
    ];
    return rows.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
  });

  edit = {
    invoiceNo: '', issueDate: '' as string | null, hospitalId: '', description: '', categoryCode: '', periodLabel: '',
    sellerId: null as string | null, totalAmount: 0, vatRate: 7, whtRate: 0, note: '',
    contractId: null as string | null, periodId: null as string | null,
  };
  // สัญญาของลูกค้าและงวดที่เลือกผูกได้ ในหน้าต่างแก้ไข
  readonly linkContracts = signal<Contract[]>([]);
  readonly linkPeriodList = signal<Period[]>([]);
  readonly contractOptions = computed(() =>
    this.linkContracts().map((c) => ({ value: c.id, label: c.contractNo, sub: c.title || CONTRACT_TYPE_LABEL[c.contractType] || null })),
  );
  // งวดที่ยังไม่มีใบแจ้งหนี้ รวมงวดที่ใบนี้ผูกอยู่แล้ว
  readonly linkPeriods = computed(() => {
    const id = this.inv()?.id;
    return this.linkPeriodList().filter((p) => !p.invoiceId || p.invoiceId === id);
  });
  payment = { paidOn: todayIso() as string | null, method: 'TRANSFER' as string | null, amount: 0, reference: '', note: '' };
  // ไฟล์สลิปที่เลือกไว้ในหน้าต่างรับชำระ อัปโหลดหลังบันทึกรับชำระสำเร็จ
  slipFile: File | null = null;

  readonly baht = baht;
  readonly baht4 = baht4;
  readonly thaiDate = thaiDate;
  readonly thaiDateShort = thaiDateShort;
  readonly thaiDateTime = thaiDateTime;
  readonly fileSize = fileSize;
  readonly fileIcon = fileIcon;
  readonly percent = percent;
  readonly stateLabel = (s: string) => PAYMENT_STATE_LABEL[s]?.text ?? s;
  readonly methodLabel = (m: string) => DELIVERY_METHOD_LABEL[m] ?? m;
  readonly chequeState = (s: string) => CHEQUE_STATUS_LABEL[s]?.text ?? s;
  readonly chequeTone = (s: string) => CHEQUE_STATUS_LABEL[s]?.tone ?? '';
  readonly deliveryStatus = (s: string) => DELIVERY_STATUS_LABEL[s] ?? null;
  readonly receiptTypeLabel = (t: string) => RECEIPT_TYPE_LABEL[t]?.text ?? t;
  // ใบเสร็จที่ยังไม่ยกเลิก ถ้ามีแล้วจะไม่ให้กดออกซ้ำ
  readonly activeReceipt = (i: InvoiceDetail) => i.receipts.find((r) => r.status === 'ISSUED') ?? null;

  delivery = this.blankDelivery();

  // โหลดใหม่ทุกครั้งที่รหัสในลิงก์เปลี่ยน กดไปอีกใบจากหน้าเดิมจะได้ไม่เห็นข้อมูลใบเก่า
  constructor() {
    this.api.categories().subscribe((c) => this.categories.set(c));
    this.api.users().subscribe((u) => this.users.set(u));
    effect(() => {
      this.id();
      untracked(() => {
        this.inv.set(null);
        this.loadError.set('');
        this.deliveryOpen.set(false);
        this.delivery = this.blankDelivery();
        this.load();
      });
    });
  }

  private blankDelivery() {
    return {
      deliveredOn: todayIso(),
      method: 'COURIER_TO_REP',
      status: 'DELIVERED',
      recipientType: 'REP',
      recipientName: '',
      courierName: '',
      trackingNo: '',
      note: '',
    };
  }

  load() {
    const id = this.id();
    this.api.invoice(id).subscribe({
      // ข้ามผลที่มาช้าของใบก่อนหน้า
      next: (i) => {
        if (id === this.id()) this.inv.set(i);
      },
      error: (e) => {
        if (id === this.id()) this.loadError.set(errorMessage(e));
      },
    });
  }

  // เปิดไฟล์แนบในแท็บใหม่ ถ้าเปิดไม่ได้ให้แจ้งผู้ใช้
  // ลบประวัติการจัดส่งที่บันทึกผิด ถามยืนยันก่อน เพราะเป็นหลักฐานการส่งเอกสาร
  deleteDelivery(deliveryId: string, deliveredOn: string) {
    if (this.deletingDelivery()) return;
    if (!confirm(`ลบประวัติการจัดส่งวันที่ ${thaiDate(deliveredOn)} หรือไม่ ลบแล้วกู้คืนไม่ได้`)) return;
    this.deletingDelivery.set(true);
    this.api.deleteDelivery(this.id(), deliveryId).pipe(finalize(() => this.deletingDelivery.set(false))).subscribe({
      next: () => {
        this.toast.success('ลบประวัติการจัดส่งแล้ว');
        this.load();
      },
      error: (e) => this.toast.error(errorMessage(e)),
    });
  }

  // ลบไฟล์แนบ ถามยืนยันก่อนเพราะลบแล้วกู้คืนไม่ได้
  deleteFile(attachmentId: string, fileName: string) {
    if (this.deletingFile()) return;
    if (!confirm(`ลบไฟล์ "${fileName}" หรือไม่ ลบแล้วกู้คืนไม่ได้`)) return;
    this.deletingFile.set(true);
    this.api.deleteAttachment(attachmentId).pipe(finalize(() => this.deletingFile.set(false))).subscribe({
      next: () => {
        this.toast.success('ลบไฟล์แล้ว');
        this.load();
      },
      error: (e) => this.toast.error(errorMessage(e)),
    });
  }

  openFile(event: Event, attachmentId: string) {
    event.preventDefault();
    this.api.openAttachment(attachmentId).subscribe();
  }

  openDelivery() {
    this.delivery = this.blankDelivery();
    this.deliveryOpen.set(true);
  }

  saveDelivery() {
    if (this.busy()) return;
    this.busy.set(true);
    this.api.addDelivery(this.id(), this.delivery).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: () => {
        this.toast.success('บันทึกการจัดส่งแล้ว');
        this.deliveryOpen.set(false);
        this.load();
      },
      error: (e) => this.toast.error(errorMessage(e)),
    });
  }

  upload(invoiceId: string, ev: Event) {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    // ล้างช่องเลือกไฟล์ทันที ไม่ว่าอัปโหลดสำเร็จหรือไม่ จะได้เลือกไฟล์เดิมซ้ำได้
    input.value = '';
    this.api.uploadAttachment('INVOICE', invoiceId, file).subscribe({
      next: () => {
        this.toast.success('อัปโหลดไฟล์แล้ว');
        this.load();
      },
      error: (e) => this.toast.error(errorMessage(e)),
    });
  }

  // เปิดหน้าต่างแก้ไข เติมค่าปัจจุบันของใบไว้ก่อน
  openEdit(i: InvoiceDetail) {
    if (!this.hospitals().length) this.api.hospitals().subscribe((h) => this.hospitals.set(h));
    this.edit = {
      invoiceNo: i.invoiceNo,
      issueDate: i.issueDate,
      hospitalId: i.hospitalId,
      description: i.description ?? '',
      categoryCode: i.categoryCode ?? '',
      periodLabel: i.periodLabel ?? '',
      sellerId: i.sellerId,
      totalAmount: Number(i.totalAmount),
      vatRate: Number(i.vatRate ?? 7),
      whtRate: Number(i.whtRate || 0),
      note: i.note ?? '',
      contractId: i.contractId,
      periodId: i.periodId,
    };
    this.linkContracts.set([]);
    this.linkPeriodList.set([]);
    this.loadLinkContracts();
    if (i.contractId) this.loadLinkPeriods(i.contractId);
    this.editOpen.set(true);
  }

  // โหลดสัญญาของลูกค้าที่เลือก ใช้ผูกใบแจ้งหนี้ภายหลัง
  loadLinkContracts() {
    const hospitalId = this.edit.hospitalId;
    if (!hospitalId) return this.linkContracts.set([]);
    this.api.contracts({ hospital_id: hospitalId }).subscribe({
      next: (rows) => {
        if (hospitalId === this.edit.hospitalId) this.linkContracts.set(rows);
      },
      error: (err) => this.toast.error(errorMessage(err)),
    });
  }

  private loadLinkPeriods(contractId: string) {
    this.api.contract(contractId).subscribe({
      next: (c) => {
        if (contractId === this.edit.contractId) this.linkPeriodList.set(c.periods);
      },
      error: (err) => this.toast.error(errorMessage(err)),
    });
  }

  // เปลี่ยนสัญญาแล้ว ล้างงวดเดิม และโหลดงวดของสัญญาใหม่
  onLinkContractChange() {
    this.edit.periodId = null;
    this.linkPeriodList.set([]);
    if (this.edit.contractId) this.loadLinkPeriods(this.edit.contractId);
  }

  // ส่งเฉพาะช่องที่เปลี่ยนจริง ยอดเงินที่ไม่ได้แก้จะไม่ถูกคำนวณใหม่
  saveEdit(i: InvoiceDetail) {
    if (this.busy()) return;
    const e = this.edit;
    const body: Record<string, unknown> = {};
    const text = (v: string) => v.trim() || null;
    if ((e.issueDate || null) !== (i.issueDate || null)) body['issueDate'] = e.issueDate || null;
    if (!e.contractId && e.hospitalId !== i.hospitalId) body['hospitalId'] = e.hospitalId;
    if ((e.contractId || null) !== (i.contractId || null)) body['contractId'] = e.contractId || null;
    if ((e.periodId || null) !== (i.periodId || null)) body['periodId'] = e.periodId || null;
    if (text(e.description) !== (i.description ?? null)) body['description'] = text(e.description);
    if ((e.categoryCode || null) !== (i.categoryCode ?? null)) body['categoryCode'] = e.categoryCode || null;
    if (text(e.periodLabel) !== (i.periodLabel ?? null)) body['periodLabel'] = text(e.periodLabel);
    if (e.sellerId !== i.sellerId) body['sellerId'] = e.sellerId;
    if (text(e.note) !== (i.note ?? null)) body['note'] = text(e.note);
    if (Number(e.totalAmount) !== Number(i.totalAmount)) body['totalAmount'] = Number(e.totalAmount);
    if (Number(e.vatRate) !== Number(i.vatRate ?? 7)) body['vatRate'] = Number(e.vatRate);
    if (Number(e.whtRate) !== Number(i.whtRate || 0)) body['whtRate'] = Number(e.whtRate);
    // เปลี่ยนอัตรา VAT อย่างเดียว ให้คงยอดรวมเดิมไว้ แล้วถอด VAT ใหม่
    if (body['vatRate'] !== undefined && body['totalAmount'] === undefined) body['totalAmount'] = Number(e.totalAmount);
    if (!Object.keys(body).length) {
      this.editOpen.set(false);
      return;
    }
    this.sendEdit(i, body);
  }

  private sendEdit(i: InvoiceDetail, body: Record<string, unknown>) {
    this.busy.set(true);
    this.api.updateInvoice(i.id, body).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: () => {
        this.toast.success('แก้ไขใบแจ้งหนี้แล้ว');
        this.editOpen.set(false);
        this.load();
      },
      error: (err) => this.toast.error(errorMessage(err)),
    });
  }

  openPayment(i: InvoiceDetail) {
    this.slipFile = null;
    this.payment = { paidOn: todayIso(), method: 'TRANSFER', amount: Number(i.unallocatedAmount), reference: '', note: '' };
    this.paymentOpen.set(true);
  }

  savePayment() {
    if (this.busy()) return;
    this.busy.set(true);
    const body = {
      ...this.payment,
      paidOn: this.payment.paidOn || null,
      method: this.payment.method || null,
      amount: Number(this.payment.amount),
      reference: this.payment.reference.trim() || null,
      note: this.payment.note.trim() || null,
    };
    const slip = this.slipFile;
    this.api.addPayment(this.id(), body).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: (res) => {
        this.paymentOpen.set(false);
        this.slipFile = null;
        if (!slip) {
          this.toast.success('บันทึกรับชำระแล้ว');
          this.load();
          return;
        }
        // บันทึกรับชำระแล้ว ค่อยแนบสลิปเข้ากับรายการนั้น
        this.api.uploadAttachment('PAYMENT', res.id, slip).subscribe({
          next: () => {
            this.toast.success('บันทึกรับชำระและแนบสลิปแล้ว');
            this.load();
          },
          error: (e) => {
            this.toast.error('บันทึกรับชำระแล้ว แต่แนบสลิปไม่สำเร็จ: ' + errorMessage(e));
            this.load();
          },
        });
      },
      error: (e) => this.toast.error(errorMessage(e)),
    });
  }

  pickSlip(ev: Event) {
    this.slipFile = (ev.target as HTMLInputElement).files?.[0] ?? null;
  }

  // แนบสลิปเพิ่มให้รายการรับชำระที่บันทึกไว้แล้ว
  uploadSlip(paymentId: string, ev: Event) {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    input.value = '';
    this.api.uploadAttachment('PAYMENT', paymentId, file).subscribe({
      next: () => {
        this.toast.success('แนบสลิปแล้ว');
        this.load();
      },
      error: (e) => this.toast.error(errorMessage(e)),
    });
  }

  deletePayment(paymentId: string, paidOn: string | null) {
    if (this.busy()) return;
    if (!confirm(`ลบรายการรับชำระ${paidOn ? 'วันที่ ' + thaiDate(paidOn) : 'ที่ไม่ระบุวันที่'} หรือไม่ ลบแล้วกู้คืนไม่ได้`)) return;
    this.busy.set(true);
    this.api.deletePayment(this.id(), paymentId).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: () => {
        this.toast.success('ลบรายการรับชำระแล้ว');
        this.load();
      },
      error: (e) => this.toast.error(errorMessage(e)),
    });
  }

  cancel() {
    if (!confirm('ยืนยันการยกเลิกใบแจ้งหนี้ใบนี้')) return;
    this.api.cancelInvoice(this.id()).subscribe({
      next: () => {
        this.toast.success('ยกเลิกใบแจ้งหนี้แล้ว');
        this.load();
      },
      error: (e) => this.toast.error(errorMessage(e)),
    });
  }
}

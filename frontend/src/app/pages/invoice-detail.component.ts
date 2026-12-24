import { Component, computed, inject, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { SearchSelectComponent, toHospitalOptions } from '../core/search-select.component';
import { AuthService } from '../core/auth.service';
import { ToastService } from '../core/toast.service';
import { RequestService } from '../core/request.service';
import { AttachmentActions, AttachmentCardComponent } from '../core/attachment-card.component';
import { errorMessage } from '../core/auth.interceptor';
import { Category, Contract, Hospital, InvoiceDetail, Period, ProductItem, User } from '../core/models';
import { DateInputComponent } from '../core/date-input.component';
import { ItemRow, ItemRowsComponent, blankItem, filledItems, hasUnnamedItem, itemsTotal, toItemRows, withOldAmount } from '../core/item-rows.component';
import { collectedPercent, invoiceStateLabel, CHEQUE_STATUS_LABEL, DELIVERY_METHOD_LABEL, DELIVERY_STATUS_LABEL, PAYMENT_METHOD_LABEL, CONTRACT_TYPE_LABEL, baht, baht4, fileIcon, itemLine, percent, thaiDate, thaiDateShort, todayIso, round2, withVat } from '../core/format';
import { ModalDirective } from '../core/modal.directive';
import { detailLoader } from '../core/page-helpers';
import { InvoiceCancelComponent } from './invoice-cancel.component';
import { ActiveSwitchComponent, KpiComponent, LoadStateComponent } from '../core/ui.components';

@Component({
  selector: 'app-invoice-detail',
  standalone: true,
  imports: [
    CommonModule, FormsModule, RouterLink, DateInputComponent, ModalDirective, SearchSelectComponent, AttachmentCardComponent,
    KpiComponent, LoadStateComponent, ItemRowsComponent, ActiveSwitchComponent, InvoiceCancelComponent,
  ],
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
            <span class="chip blue" style="margin-left:6px">{{ i.groupCode }}</span>
          </p>
        </div>
        <div class="row wrap">
          @if (auth.canInvoice() && i.status !== 'CANCELLED') {
            <button class="btn" (click)="openEdit(i)">แก้ไขใบแจ้งหนี้</button>
          }
          @if (i.status !== 'CANCELLED') {
            <a class="btn" target="_blank" rel="noopener" [routerLink]="['/print/invoice', i.id]">พิมพ์ใบแจ้งหนี้</a>
          }
          @if (i.status !== 'CANCELLED') {
            <button class="btn primary" (click)="openDelivery()">+ บันทึกการจัดส่ง</button>
          }
          @if (auth.canCancelInvoice() && i.status !== 'CANCELLED') {
            <button class="btn danger" (click)="openCancel(i)">ยกเลิกใบแจ้งหนี้</button>
          }
        </div>
      </div>

      <div class="grid grid-4" style="margin-bottom:14px">
        <div class="kpi" app-kpi label="ยอดรวมทั้งสิ้น" [value]="baht(i.totalAmount)"
             [meta]="'ก่อน VAT ' + baht4(i.amount) + ' · VAT ' + baht4(i.vatAmount)"></div>
        <div class="kpi green" app-kpi label="รับชำระแล้ว (เงินเข้าแล้ว)" [value]="baht(i.clearedAmount - i.whtAmount)">
          <div class="meta">
            {{ percent(collectedPercent(i.clearedAmount - i.whtAmount, i.totalAmount - i.creditTotal, i.whtAmount)) }} ของใบนี้
            @if (i.whtAmount) { · หัก ณ ที่จ่าย {{ baht(i.whtAmount) }} }
            @if (pendingCheque(i) > 0) { · เช็ครอเงินเข้า {{ baht(pendingCheque(i)) }} }
          </div>
        </div>
        <div class="kpi amber" app-kpi label="คงค้าง" [value]="baht(i.outstandingAmount)" [meta]="'สถานะ ' + stateLabel(i.paymentState, i.deliveryStage)"></div>
        <div class="kpi" [class.red]="i.daysOverdue > 0" app-kpi label="ครบกำหนด / อายุหนี้" small
             [value]="i.dueDate ? thaiDate(i.dueDate) : 'รอส่งถึง'"
             [meta]="!i.dueDate ? 'นับเครดิตเทอมเมื่อถึงโรงพยาบาล' : i.daysOverdue > 0 ? 'เกินกำหนด ' + i.daysOverdue + ' วัน' : 'ยังไม่เกินกำหนด'"></div>
      </div>

      @if (i.creditNotes.length || i.replacesInvoice || i.replacedBy.length) {
        <div class="card" style="margin-bottom:14px">
          <div class="card-head">
            <h2>ใบลดหนี้และใบที่เกี่ยวข้อง</h2>
            @if (i.creditTotal) { <span class="small muted">ลดหนี้รวม {{ baht(i.creditTotal, 2) }}</span> }
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>เอกสาร</th><th>เลขที่</th><th>รายละเอียด</th><th class="num">ยอดรวม VAT</th><th></th></tr></thead>
              <tbody>
                <ng-template #relatedRow let-r let-label="label">
                  <tr>
                    <td>{{ label }}</td>
                    <td><a class="mono" [routerLink]="['/invoices', r.id]">{{ r.invoiceNo }}</a></td>
                    <td class="small muted">{{ r.status === 'CANCELLED' ? 'ยกเลิกแล้ว' : 'ยังใช้งาน' }}</td>
                    <td class="num">{{ baht(r.totalAmount, 2) }}</td><td></td>
                  </tr>
                </ng-template>
                @if (i.replacesInvoice; as r) { <ng-container *ngTemplateOutlet="relatedRow; context: { $implicit: r, label: 'ออกแทนใบเดิม' }" /> }
                @for (c of i.creditNotes; track c.id) {
                  <tr>
                    <td>ใบลดหนี้</td>
                    <td class="mono">{{ c.creditNoteNo }}</td>
                    <td class="small">{{ thaiDate(c.issueDate) }} · {{ c.reason }}</td>
                    <td class="num">{{ baht(c.totalAmount, 2) }}</td>
                    <td class="num"><a class="btn sm" target="_blank" rel="noopener" [routerLink]="['/print/credit-note', i.id, c.id]">พิมพ์ใบลดหนี้</a></td>
                  </tr>
                }
                @for (r of i.replacedBy; track r.id) { <ng-container *ngTemplateOutlet="relatedRow; context: { $implicit: r, label: 'ใบใหม่' }" /> }
              </tbody>
            </table>
          </div>
        </div>
      }

      <div class="grid" style="grid-template-columns:1.35fr 1fr;align-items:start;margin-bottom:14px">
        <div class="card">
          <div class="card-head">
            <h2>ประวัติการจัดส่ง</h2>
            @if (i.hospitalReceivedOn) { <span class="chip green">ถึง รพ. {{ thaiDateShort(i.hospitalReceivedOn) }}</span> }
            @else { <span class="chip amber">{{ stateLabel('NOT_SENT', i.deliveryStage) }}</span> }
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
                @if (i.items.length) {
                  <dt>รายละเอียดสินค้า</dt>
                  <dd>
                    @for (e of i.items; track e.id) {
                      <div>{{ itemLine(e) }}{{ e.unitPrice !== null ? ' · ' + baht(e.unitPrice) : '' }}</div>
                    }
                    @if (hasPrices(i)) { <div class="small muted">ราคาต่อหน่วย {{ i.priceIncludesVat ? 'รวม VAT แล้ว' : 'ก่อน VAT' }}</div> }
                  </dd>
                } @else if (i.description) { <dt>รายละเอียดสินค้า</dt><dd>{{ i.description }}</dd> }
                <dt>หมวดหมู่</dt><dd>{{ i.groupCode }}{{ i.deal === 'RENT' ? ' · เช่า' : i.deal === 'SALE' ? ' · ขาย' : '' }}{{ i.isNma ? ' · NMA โคราช' : '' }}</dd>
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
                          <a class="small" style="margin-left:6px" [routerLink]="['/payments', p.paymentId]">ดูการรับชำระ</a>
                          @if (p.reference) { <div class="muted">อ้างอิง {{ p.reference }}</div> }
                          @if (p.note) { <div class="muted">{{ p.note }}</div> }
                          <div class="slip-list">
                            @for (f of p.files; track f.id) {
                              <span class="slip">
                                <a href="#" [title]="f.fileName" (click)="files.open($event, f.id)">{{ fileIcon(f.mimeType) }} สลิป</a>
                                @if (auth.canDeleteAttachment()) {
                                  <button type="button" class="slip-del" title="ลบสลิป" [attr.aria-label]="'ลบสลิป ' + f.fileName"
                                          [disabled]="files.deleting()" (click)="files.remove(f.id, f.fileName)">✕</button>
                                }
                              </span>
                            }
                            @if (auth.canInvoice() || auth.isRep()) {
                              <label class="slip-add" title="แนบรูปสลิปโอนเงิน">
                                + แนบสลิป
                                <input type="file" accept=".pdf,image/*" hidden (change)="files.upload('PAYMENT', p.paymentId, $event, 'แนบสลิปแล้ว')" />
                              </label>
                            }
                          </div>
                        </td>
                        <td class="num">{{ baht(p.amount, 2) }}</td>
                        <td><span class="chip green">เงินเข้าแล้ว</span></td>
                      </tr>
                    }
                  } @empty {
                    <tr><td colspan="4" class="empty small">ยังไม่ได้รับชำระ</td></tr>
                  }
                </tbody>
                @if (history().length || i.whtAmount) {
                  <tfoot>
                    <tr class="history-total">
                      <td colspan="2"><b>รวมรับชำระ</b></td>
                      <td class="num"><b>{{ baht(i.clearedAmount - i.whtAmount, 2) }}</b></td>
                      <td></td>
                    </tr>
                    @if (i.whtAmount) {
                      <tr>
                        <td class="small muted" colspan="2">หัก ณ ที่จ่าย {{ i.whtRate }}%</td>
                        <td class="num small muted">{{ baht(i.whtAmount, 2) }}</td>
                        <td></td>
                      </tr>
                    }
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
        </div>
      </div>

      <app-attachment-card title="ไฟล์แนบ (PDF ใบแจ้งหนี้)" entityType="INVOICE" [entityId]="i.id" [files]="i.attachments"
                           uploadLabel="+ อัปโหลดไฟล์" emptyText="ยังไม่มีไฟล์แนบ — แนบ PDF ใบแจ้งหนี้เพื่อให้ตรวจสอบย้อนหลังได้"
                           (changed)="detail.reload()" />
    } @else {
      <app-load-state [error]="detail.error()" back="/invoices" backText="กลับไปรายการใบแจ้งหนี้" />
    }

    @if (editOpen() && inv(); as i) {
      <div class="modal-backdrop" appModal (dismiss)="editOpen.set(false)">
        <div class="modal" (click)="$event.stopPropagation()">
          <div class="modal-head"><h2>แก้ไขใบแจ้งหนี้</h2></div>
          <div class="modal-body" style="display:flex;flex-direction:column;gap:12px">
            <div class="grid grid-2">
              <div class="field"><label>เลขที่ IV *</label><input [(ngModel)]="edit.invoiceNo" maxlength="60" /></div>
              <div class="field"><label>วันที่</label><app-date-input noFuture [(ngModel)]="edit.issueDate" /></div>
            </div>
            @if (!edit.contractId) {
              <div class="field">
                <label>ชื่อลูกค้า</label>
                <app-search-select [(ngModel)]="edit.hospitalId" (ngModelChange)="onEditHospitalChange()" [disabled]="i.chequeReceivedAmount > 0"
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
            @if (needsGroup(i)) {
              <div class="field">
                <label>หมวดหมู่สินค้า *</label>
                <select [(ngModel)]="edit.pickedGroup">
                  <option value="" disabled hidden>— เลือกหมวดหมู่ —</option>
                  @for (g of pickableGroups(); track g.code) { <option [value]="g.code">{{ g.code }} · {{ g.name }}</option> }
                </select>
              </div>
            }
            @if (pricedByItem(i)) {
              <app-item-rows [(rows)]="edit.items" [productItems]="productItems()" label="รายละเอียดสินค้า" [compact]="true" [lockPrice]="i.chequeReceivedAmount > 0" />
              @if (!(i.chequeReceivedAmount > 0)) {
                <app-active-switch [(on)]="edit.priceIncludesVat" [label]="'รวม VAT ' + (edit.vatRate || 0) + '%'" />
              }
            } @else {
              <div class="field"><label>รายละเอียดสินค้า</label><input [(ngModel)]="edit.description" /></div>
            }
            <div class="grid grid-2">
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
                <label>ยอดรวม VAT</label>
                @if (pricedByItem(i)) {
                  <input [value]="baht(editTotal())" disabled />
                } @else {
                  <input type="number" min="0" step="0.01" [(ngModel)]="edit.totalAmount" [disabled]="i.chequeReceivedAmount > 0 || !!i.usageQty" />
                }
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

    @if (cancelOpen() && inv(); as i) {
      <app-invoice-cancel [invoice]="i" (closed)="cancelOpen.set(false)" (saved)="cancelOpen.set(false); detail.reload()" />
    }

    @if (deliveryOpen()) {
      <div class="modal-backdrop" appModal (dismiss)="deliveryOpen.set(false)">
        <div class="modal" (click)="$event.stopPropagation()">
          <div class="modal-head"><h2>บันทึกการจัดส่งใบแจ้งหนี้</h2></div>
          <div class="modal-body" style="display:flex;flex-direction:column;gap:12px">
            <div class="grid grid-2">
              <div class="field"><label>วันที่ส่ง</label><app-date-input noFuture [(ngModel)]="delivery.deliveredOn" /></div>
              <div class="field">
                <label>วิธีจัดส่ง</label>
                <select [(ngModel)]="delivery.method" (ngModelChange)="matchRecipient($event)">
                  <option value="COURIER_TO_REP">ขนส่ง → ผู้แทนพื้นที่</option>
                  <option value="COURIER_TO_HOSPITAL">ขนส่ง → โรงพยาบาล</option>
                  <option value="HAND_TO_REP">ผู้แทนรับที่บริษัท</option>
                  <option value="HAND_TO_HOSPITAL">ผู้แทนนำส่งโรงพยาบาล</option>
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
  `],
})
export class InvoiceDetailComponent {
  // คำสั่งไฟล์แนบของสลิป ทำเสร็จแล้วโหลดหน้าใหม่
  readonly files = new AttachmentActions(() => this.detail.reload());
  readonly deletingDelivery = signal(false);
  // กันกดปุ่มบันทึกซ้ำระหว่างรอผล
  readonly busy = signal(false);
  readonly id = input.required<string>();

  private api = inject(ApiService);
  readonly auth = inject(AuthService);
  private toast = inject(ToastService);
  private request = inject(RequestService);

  // โหลดใหม่ทุกครั้งที่รหัสในลิงก์เปลี่ยน ปิดหน้าต่างบันทึกการส่งของใบเดิมด้วย
  readonly detail = detailLoader(this.id, (id) => this.api.invoice(id), {
    reset: () => {
      this.deliveryOpen.set(false);
      this.cancelOpen.set(false);
      this.delivery = this.blankDelivery();
    },
  });
  readonly inv = this.detail.data;
  readonly deliveryOpen = signal(false);
  readonly editOpen = signal(false);
  readonly cancelOpen = signal(false);
  readonly users = signal<User[]>([]);
  readonly hospitals = signal<Hospital[]>([]);
  readonly hospitalOptions = computed(() => toHospitalOptions(this.hospitals()));
  readonly paymentMethod = (m: string | null) => (m ? PAYMENT_METHOD_LABEL[m] ?? m : 'ไม่ระบุ');

  // ยอดเช็คที่รับมาแล้วแต่เงินยังไม่เข้า ยังไม่นับเป็นยอดรับชำระ
  pendingCheque(i: InvoiceDetail): number {
    return round2(i.chequeReceivedAmount - (i.clearedAmount - i.whtAmount));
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
    invoiceNo: '', issueDate: '' as string | null, hospitalId: '', description: '', periodLabel: '',
    sellerId: null as string | null, totalAmount: 0, vatRate: 7, whtRate: 0, note: '',
    contractId: null as string | null, periodId: null as string | null, pickedGroup: '', items: [] as ItemRow[], priceIncludesVat: false,
  };
  readonly productItems = signal<ProductItem[]>([]);

  hasPrices(i: InvoiceDetail): boolean {
    return i.items.some((e) => e.unitPrice !== null);
  }

  // ใบจาก Access และใบที่คิดตามจำนวนที่ใช้ แก้ยอดรวมแบบเดิม ใบอื่นใส่ราคาที่รายการ
  pricedByItem(i: InvoiceDetail): boolean {
    return this.hasPrices(i) || (!i.fromAccess && !i.usageQty);
  }

  // ใบเก่าที่ยังไม่มีราคาแยกรายการ เอายอดรวม VAT เดิมใส่ที่รายการแรก
  private savedItems(i: InvoiceDetail): ItemRow[] {
    if (!this.pricedByItem(i)) return toItemRows(i.items);
    const name = i.description || i.contractTitle || 'ค่าเช่า';
    return withOldAmount(toItemRows(i.items), Number(i.totalAmount), name);
  }

  // ยอดรวม VAT จากราคาในรายการ
  editTotal(): number {
    const total = itemsTotal(this.edit.items);
    return this.edit.priceIncludesVat ? total : withVat(total, this.edit.vatRate);
  }

  // หมวดที่เลือกให้ใบได้ ไม่รวมโคราชเพราะระบบดูจากชื่อโรงพยาบาลเอง
  readonly pickableGroups = signal<Category[]>([]);

  // ใบที่สร้างในเว็บ ไม่ผูกสัญญาหรือสัญญายังไม่มีหมวด ต้องเลือกหมวดในใบ
  needsGroup(i: InvoiceDetail): boolean {
    if (i.fromAccess) return false;
    const contractId = this.edit.contractId;
    if (!contractId) return true;
    if (contractId === i.contractId) return !i.contractGroup;
    return !this.linkContracts().find((c) => c.id === contractId)?.pickedGroup;
  }
  // สัญญาของลูกค้าและงวดที่เลือกผูกได้ ในหน้าต่างแก้ไข
  readonly linkContracts = signal<Contract[]>([]);
  readonly linkPeriodList = signal<Period[]>([]);
  readonly contractOptions = computed(() =>
    this.linkContracts().map((c) => ({ value: c.id, label: c.contractNo, sub: c.title || CONTRACT_TYPE_LABEL[c.contractType] || null })),
  );
  // งวดที่ยังไม่มีใบแจ้งหนี้ รวมงวดที่ใบนี้ผูกอยู่แล้ว
  readonly linkPeriods = computed(() => {
    const id = this.inv()?.id;
    return this.linkPeriodList().filter((p) => !p.invoiceId || p.invoiceId === id || p.otherInvoices.some((o) => o.invoiceId === id));
  });

  readonly baht = baht;
  readonly itemLine = itemLine;
  readonly baht4 = baht4;
  readonly thaiDate = thaiDate;
  readonly thaiDateShort = thaiDateShort;
  readonly fileIcon = fileIcon;
  readonly percent = percent;
  readonly collectedPercent = collectedPercent;
  readonly stateLabel = invoiceStateLabel;
  readonly methodLabel = (m: string) => DELIVERY_METHOD_LABEL[m] ?? m;
  readonly chequeState = (s: string) => CHEQUE_STATUS_LABEL[s]?.text ?? s;
  readonly chequeTone = (s: string) => CHEQUE_STATUS_LABEL[s]?.tone ?? '';
  readonly deliveryStatus = (s: string) => DELIVERY_STATUS_LABEL[s] ?? null;
  // ใบเสร็จที่ยังไม่ยกเลิก ถ้ามีแล้วจะไม่ให้กดออกซ้ำ

  delivery = this.blankDelivery();

  constructor() {
    this.api.users().subscribe((u) => this.users.set(u));
  }

  // เลือกผู้รับให้ตรงกับวิธีส่ง กันเลือกขัดกันเอง
  matchRecipient(method: string) {
    this.delivery.recipientType = method.endsWith('_TO_REP') ? 'REP' : 'HOSPITAL';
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

  // ลบประวัติการจัดส่งที่บันทึกผิด ถามยืนยันก่อน เพราะเป็นหลักฐานการส่งเอกสาร
  deleteDelivery(deliveryId: string, deliveredOn: string) {
    if (this.deletingDelivery()) return;
    if (!confirm(`ลบประวัติการจัดส่งวันที่ ${thaiDate(deliveredOn)} หรือไม่ ลบแล้วกู้คืนไม่ได้`)) return;
    this.request.run(this.api.deleteDelivery(this.id(), deliveryId), {
      busy: this.deletingDelivery,
      success: 'ลบประวัติการจัดส่งแล้ว',
      done: () => this.detail.reload(),
    });
  }

  openDelivery() {
    this.delivery = this.blankDelivery();
    this.deliveryOpen.set(true);
  }

  saveDelivery() {
    if (this.busy()) return;
    this.request.run(this.api.addDelivery(this.id(), this.delivery), {
      busy: this.busy,
      success: 'บันทึกการจัดส่งแล้ว',
      done: () => {
        this.deliveryOpen.set(false);
        this.detail.reload();
      },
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
      periodLabel: i.periodLabel ?? '',
      sellerId: i.sellerId,
      totalAmount: Number(i.totalAmount),
      vatRate: Number(i.vatRate ?? 7),
      whtRate: Number(i.whtRate || 0),
      note: i.note ?? '',
      contractId: i.contractId,
      periodId: i.periodId,
      pickedGroup: i.pickedGroup ?? '',
      items: this.savedItems(i),
      priceIncludesVat: this.hasPrices(i) ? i.priceIncludesVat : true,
    };
    if (this.pricedByItem(i) && !this.productItems().length) {
      this.api.productItems().subscribe((list) => this.productItems.set(list));
    }
    if (!this.pickableGroups().length) {
      this.api.pickableCategories().subscribe((list) => this.pickableGroups.set(list));
    }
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

  // เปลี่ยนลูกค้าแล้ว สัญญาเดิมเป็นของลูกค้าเก่า ล้างออกให้เลือกสัญญาของลูกค้าใหม่
  onEditHospitalChange() {
    this.edit.contractId = null;
    this.edit.periodId = null;
    this.linkPeriodList.set([]);
    this.loadLinkContracts();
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
    if (!e.invoiceNo.trim()) {
      this.toast.error('กรุณากรอกเลขที่ IV');
      return;
    }
    // บังคับเลือกหมวดเฉพาะตอนเปลี่ยนหมวดหรือเปลี่ยนสัญญา เหมือนฝั่งเซิร์ฟเวอร์
    const linkChanged = (e.contractId || null) !== (i.contractId || null) || (e.periodId || null) !== (i.periodId || null);
    const groupChanged = (e.pickedGroup || null) !== (i.pickedGroup ?? null);
    if ((linkChanged || groupChanged) && this.needsGroup(i) && !e.pickedGroup) {
      this.toast.error('กรุณาเลือกหมวดหมู่สินค้า');
      return;
    }
    const priced = this.pricedByItem(i);
    if (priced && !(itemsTotal(e.items) > 0)) {
      this.toast.error('กรุณาใส่ราคาอย่างน้อย 1 รายการ');
      return;
    }
    if (hasUnnamedItem(e.items)) {
      this.toast.error('กรุณากรอกชื่อรายการให้ครบ');
      return;
    }
    const body: Record<string, unknown> = {};
    const items = filledItems(e.items);
    const oldFlag = this.hasPrices(i) ? i.priceIncludesVat : true;
    if (JSON.stringify(items) !== JSON.stringify(filledItems(this.savedItems(i))) || (priced && e.priceIncludesVat !== oldFlag)) {
      body['items'] = items;
      body['priceIncludesVat'] = e.priceIncludesVat;
    }
    if (e.invoiceNo.trim() !== i.invoiceNo) body['invoiceNo'] = e.invoiceNo.trim();
    if (groupChanged) body['pickedGroup'] = e.pickedGroup || null;
    const text = (v: string) => v.trim() || null;
    if ((e.issueDate || null) !== (i.issueDate || null)) body['issueDate'] = e.issueDate || null;
    if (e.hospitalId !== i.hospitalId) body['hospitalId'] = e.hospitalId;
    if ((e.contractId || null) !== (i.contractId || null)) body['contractId'] = e.contractId || null;
    if ((e.periodId || null) !== (i.periodId || null)) body['periodId'] = e.periodId || null;
    if (text(e.description) !== (i.description ?? null)) body['description'] = text(e.description);
    if (text(e.periodLabel) !== (i.periodLabel ?? null)) body['periodLabel'] = text(e.periodLabel);
    if (e.sellerId !== i.sellerId) body['sellerId'] = e.sellerId;
    if (text(e.note) !== (i.note ?? null)) body['note'] = text(e.note);
    if (!priced && Number(e.totalAmount) !== Number(i.totalAmount)) body['totalAmount'] = Number(e.totalAmount);
    // ช่อง VAT ว่าง ถือว่าไม่ได้แก้ ไม่ส่งเป็นศูนย์
    const vatFilled = e.vatRate !== null && e.vatRate !== undefined && String(e.vatRate) !== '';
    if (vatFilled && Number(e.vatRate) !== Number(i.vatRate ?? 7)) body['vatRate'] = Number(e.vatRate);
    if (Number(e.whtRate) !== Number(i.whtRate || 0)) body['whtRate'] = Number(e.whtRate);
    // เปลี่ยนอัตรา VAT อย่างเดียว ให้คงยอดรวมเดิมไว้ แล้วถอด VAT ใหม่
    // ใบที่มีราคาแยกรายการ ระบบคิดยอดจากรายการให้เอง
    if (body['vatRate'] !== undefined && body['totalAmount'] === undefined && !this.hasPrices(i) && !body['items']) {
      body['totalAmount'] = Number(e.totalAmount);
    }
    if (!Object.keys(body).length) {
      this.editOpen.set(false);
      return;
    }
    this.sendEdit(i, body);
  }

  private sendEdit(i: InvoiceDetail, body: Record<string, unknown>) {
    this.request.run(this.api.updateInvoice(i.id, body), {
      busy: this.busy,
      success: 'แก้ไขใบแจ้งหนี้แล้ว',
      done: () => {
        this.editOpen.set(false);
        this.detail.reload();
      },
    });
  }

  openCancel(i: InvoiceDetail) {
    if (i.chequeReceivedAmount > 0) {
      this.toast.error('ใบแจ้งหนี้นี้มีการรับชำระแล้ว ต้องยกเลิกรายการรับชำระก่อน');
      return;
    }
    this.cancelOpen.set(true);
  }
}

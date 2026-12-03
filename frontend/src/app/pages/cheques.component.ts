import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { catchError, forkJoin, of, switchMap } from 'rxjs';
import { ApiService } from '../core/api.service';
import { SearchSelectComponent, toHospitalOptions } from '../core/search-select.component';
import { Pager, PagerComponent } from '../core/pager.component';
import { AuthService } from '../core/auth.service';
import { ToastService } from '../core/toast.service';
import { errorMessage } from '../core/auth.interceptor';
import { Cheque, Hospital, PaymentListRow, UnpaidInvoice, User } from '../core/models';
import { CHEQUE_DELIVERY_LABEL, CHEQUE_STATUS_LABEL, PAYMENT_METHOD_LABEL, baht, fileIcon, fileSize, thaiDateShort, todayIso } from '../core/format';
import { DateInputComponent } from '../core/date-input.component';
import { ModalDirective } from '../core/modal.directive';

@Component({
  selector: 'app-cheques',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, DateInputComponent, ModalDirective, PagerComponent, SearchSelectComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>เช็ค / การรับชำระ</h1>
        <p>รวมการรับชำระทุกช่องทาง ทั้งเช็ค เงินโอน และเงินสด</p>
      </div>
      <button class="btn primary" (click)="openChooser()">+ บันทึกรับชำระ</button>
    </div>

    @if (chooserOpen()) {
      <div class="modal-backdrop" appModal (dismiss)="chooserOpen.set(false)">
        <div class="modal" style="max-width:440px" (click)="$event.stopPropagation()">
          <div class="modal-head"><h2>บันทึกรับชำระแบบไหน</h2></div>
          <div class="modal-body" style="display:flex;flex-direction:column;gap:10px">
            <button class="btn" style="justify-content:flex-start;padding:14px 16px;text-align:left" (click)="chooserOpen.set(false); openCreate()">
              <span><b>เช็ค</b><div class="small muted">บันทึกเช็คและตัดชำระได้หลายใบแจ้งหนี้</div></span>
            </button>
            <button class="btn" style="justify-content:flex-start;padding:14px 16px;text-align:left" (click)="chooserOpen.set(false); openPayment()">
              <span><b>โอนเงิน / เงินสด</b><div class="small muted">ตัดชำระได้หลายใบแจ้งหนี้ แนบสลิปได้</div></span>
            </button>
          </div>
          <div class="modal-foot">
            <button class="btn" (click)="chooserOpen.set(false)">ยกเลิก</button>
          </div>
        </div>
      </div>
    }

    <div class="grid grid-4" style="margin-bottom:14px">
      <div class="kpi">
        <div class="bar"></div>
        <div class="label">เช็ค (เงินเข้าแล้ว)</div>
        <div class="value">{{ baht(totals().cheque) }}</div>
        <div class="meta">
          {{ totals().chequeCount | number }} ใบ
          @if (totals().pendingCount) { · รอเงินเข้า {{ baht(totals().pending) }} ({{ totals().pendingCount | number }} ใบ) }
        </div>
      </div>
      <div class="kpi green">
        <div class="bar"></div>
        <div class="label">เงินโอน</div>
        <div class="value">{{ baht(totals().transfer) }}</div>
        <div class="meta">{{ totals().transferCount | number }} รายการ</div>
      </div>
      <div class="kpi amber">
        <div class="bar"></div>
        <div class="label">เงินสดและอื่น ๆ</div>
        <div class="value">{{ baht(totals().cash) }}</div>
        <div class="meta">{{ totals().cashCount | number }} รายการ</div>
      </div>
      <div class="kpi violet">
        <div class="bar"></div>
        <div class="label">รวมทุกช่องทาง</div>
        <div class="value">{{ baht(totals().cheque + totals().transfer + totals().cash) }}</div>
        <div class="meta">เฉพาะเงินที่เข้าแล้ว ตามตัวกรองด้านล่าง</div>
      </div>
    </div>

    <div class="row" role="tablist" style="gap:8px;margin-bottom:12px">
      <button role="tab" class="btn" [class.primary]="tab() === 'CHEQUE'" [attr.aria-selected]="tab() === 'CHEQUE'" (click)="tab.set('CHEQUE')">
        เช็ค ({{ cheques().length | number }})
      </button>
      <button role="tab" class="btn" [class.primary]="tab() === 'TRANSFER'" [attr.aria-selected]="tab() === 'TRANSFER'" (click)="tab.set('TRANSFER')">
        เงินโอน / เงินสด ({{ payments().length | number }})
      </button>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-body">
        <div class="filters">
          @if (tab() === 'TRANSFER') {
          <div class="field">
            <label>ช่องทาง</label>
            <select [(ngModel)]="method" (ngModelChange)="load()">
              <option value="">ทั้งหมด</option>
              <option value="TRANSFER">โอนเงิน</option>
              <option value="CASH">เงินสด</option>
              <option value="OTHER">อื่น ๆ</option>
            </select>
          </div>
          <div class="field">
            <label>สถานะ</label>
            <select [(ngModel)]="paymentStatus" (ngModelChange)="load()">
              <option value="">ทั้งหมด</option>
              <option value="ACTIVE">เงินเข้าแล้ว</option>
              <option value="CANCELLED">ยกเลิก</option>
            </select>
          </div>
          } @else {
          <div class="field">
            <label>สถานะ</label>
            <select [(ngModel)]="status" (ngModelChange)="load()">
              <option value="">ทั้งหมด</option>
              <option value="RECEIVED">รับเช็คแล้ว</option>
              <option value="DEPOSITED">นำฝากแล้ว</option>
              <option value="CLEARED">เงินเข้าแล้ว</option>
              <option value="BOUNCED">เช็คเด้ง</option>
              <option value="RETURNED">คืนเช็ค</option>
              <option value="CANCELLED">ยกเลิก</option>
            </select>
          </div>
          }
          <div class="field">
            <label>โรงพยาบาล</label>
            <app-search-select [(ngModel)]="hospitalId" (ngModelChange)="load()" [options]="hospitalOptions()" emptyLabel="ทั้งหมด" />
          </div>
          @if (!auth.isRep()) {
          <div class="field">
            <label>ผู้แทน</label>
            <select [(ngModel)]="repId" (ngModelChange)="load()">
              <option [ngValue]="null">ทั้งหมด</option>
              @for (u of reps(); track u.id) { <option [ngValue]="u.id">{{ u.fullName }}</option> }
            </select>
          </div>
          }
          <div class="field">
            <label>{{ tab() === 'TRANSFER' ? 'ได้รับเงินตั้งแต่' : 'รับตั้งแต่' }}</label>
            <app-date-input [(ngModel)]="from" (ngModelChange)="load()" />
          </div>
        </div>
      </div>
    </div>

    @if (tab() === 'TRANSFER') {
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>วันที่ได้รับ</th><th style="min-width:150px">ใบแจ้งหนี้</th><th style="min-width:190px">โรงพยาบาล</th>
              <th>ช่องทาง</th><th>อ้างอิง</th><th class="num">ยอด</th><th>สลิป</th>
            </tr>
          </thead>
          <tbody>
            @if (loading()) { <tr><td colspan="7" class="empty">กำลังโหลด…</td></tr> }
            @for (p of paymentPager.rows(); track p.id) {
              <tr class="clickable" [routerLink]="['/payments', p.id]">
                <td class="small">{{ thaiDateShort(p.paidOn) }}</td>
                <td class="mono">
                  <b>{{ p.invoiceNos }}</b>
                  @if (p.invoiceCount > 1) { <div class="small muted">{{ p.invoiceCount | number }} ใบ</div> }
                </td>
                <td style="min-width:190px">{{ p.hospitalName }}<div class="small muted">{{ p.repName || '—' }}</div></td>
                <td>
                  <span [class]="'chip ' + (p.method === 'CASH' ? 'amber' : p.method ? 'green' : '')">{{ methodLabel(p.method) }}</span>
                  @if (p.status === 'CANCELLED') { <span class="chip red" style="margin-left:4px">ยกเลิก</span> }
                </td>
                <td class="small">{{ p.reference || '—' }}@if (p.note) { <div class="muted">{{ p.note }}</div> }</td>
                <td class="num" [style.text-decoration]="p.status === 'CANCELLED' ? 'line-through' : null">{{ baht(p.amount, 2) }}</td>
                <td class="small">{{ p.slipCount ? '📎 ' + p.slipCount : '—' }}</td>
              </tr>
            } @empty {
              @if (loadError()) { <tr><td colspan="7" class="empty">โหลดข้อมูลไม่สำเร็จ: {{ loadError() }}</td></tr> }
              @else if (!loading()) { <tr><td colspan="7" class="empty">ไม่พบรายการรับชำระแบบโอนหรือเงินสด</td></tr> }
            }
          </tbody>
        </table>
      </div>
      <app-pager [pager]="paymentPager" />
    </div>
    } @else {
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th style="min-width:130px">เลขที่เช็ค</th><th style="min-width:190px">โรงพยาบาล</th><th>วันที่หน้าเช็ค</th><th>วันที่รับ</th>
              <th class="num">ยอดเช็ค</th><th class="num">ตัดหนี้แล้ว</th><th>การนำส่ง</th><th>สถานะ</th>
            </tr>
          </thead>
          <tbody>
            @if (loading()) { <tr><td colspan="8" class="empty">กำลังโหลด…</td></tr> }
            @for (c of pager.rows(); track c.id) {
              <tr class="clickable" [routerLink]="['/cheques', c.id]">
                <td class="mono"><b>{{ c.chequeNo }}</b><div class="small muted">{{ c.bankName }}</div></td>
                <td style="min-width:190px">{{ c.hospitalName }}<div class="small muted">{{ c.repName || '—' }}</div></td>
                <td class="small">{{ thaiDateShort(c.chequeDate) }}</td>
                <td class="small">{{ thaiDateShort(c.receivedDate) }}</td>
                <td class="num">{{ baht(c.amount) }}</td>
                <td class="num">
                  {{ baht(c.allocatedAmount) }}
                  <div class="small muted">{{ c.invoiceCount | number }} ใบ</div>
                </td>
                <td class="small">
                  {{ deliveryLabel(c.deliveryMethod) }}
                  @if (c.companyReceivedDate) {
                    <div class="small" style="color:var(--green)">ถึงบริษัท {{ thaiDateShort(c.companyReceivedDate) }}</div>
                  } @else {
                    <div class="small" style="color:var(--amber)">ยังไม่ถึงบริษัท</div>
                  }
                </td>
                <td>
                  <span class="chip" [class.green]="c.status === 'CLEARED'" [class.blue]="c.status === 'RECEIVED'"
                        [class.violet]="c.status === 'DEPOSITED'" [class.red]="c.status === 'BOUNCED' || c.status === 'RETURNED' || c.status === 'CANCELLED'">
                    {{ statusLabel(c.status) }}
                  </span>
                  @if (c.attachmentCount) { <div class="small muted">📎 {{ c.attachmentCount }}</div> }
                </td>
              </tr>
            } @empty {
              @if (loadError()) { <tr><td colspan="8" class="empty">โหลดข้อมูลไม่สำเร็จ: {{ loadError() }}</td></tr> }
              @else if (!loading()) { <tr><td colspan="8" class="empty">ไม่พบเช็ค</td></tr> }
            }
          </tbody>
        </table>
      </div>
      <app-pager [pager]="pager" />
    </div>
    }

    @if (createOpen()) {
      <div class="modal-backdrop" appModal (dismiss)="createOpen.set(false)">
        <div class="modal wide" (click)="$event.stopPropagation()">
          <div class="modal-head"><h2>บันทึกเช็คใหม่</h2></div>
          <div class="modal-body" style="display:flex;flex-direction:column;gap:12px">
            <div class="grid grid-2">
              <div class="field">
                <label>โรงพยาบาล *</label>
                <app-search-select [(ngModel)]="form.hospitalId" (ngModelChange)="loadUnpaid()" [options]="hospitalOptions()" emptyLabel="— เลือก —" emptyValue="" />
              </div>
              <div class="field"><label>ผู้แทนที่รับเช็ค</label>
                <select [(ngModel)]="form.receivedBy">
                  <option [ngValue]="null">— ไม่ระบุ —</option>
                  @for (u of reps(); track u.id) { <option [ngValue]="u.id">{{ u.fullName }}</option> }
                </select>
              </div>
            </div>
            <div class="grid grid-3">
              <div class="field"><label>เลขที่เช็ค *</label><input [(ngModel)]="form.chequeNo" /></div>
              <div class="field"><label>ธนาคาร *</label><input [(ngModel)]="form.bankName" placeholder="กสิกรไทย" /></div>
              <div class="field"><label>สาขา</label><input [(ngModel)]="form.bankBranch" /></div>
            </div>
            <div class="grid grid-3">
              <div class="field"><label>จำนวนเงิน *</label><input type="number" min="0" step="0.01" [(ngModel)]="form.amount" (ngModelChange)="chequeAmountTyped = true" /></div>
              <div class="field"><label>วันที่หน้าเช็ค</label><app-date-input [(ngModel)]="form.chequeDate" /></div>
              <div class="field"><label>วันที่รับเช็ค</label><app-date-input [(ngModel)]="form.receivedDate" /></div>
            </div>
            <div class="grid grid-2">
              <div class="field">
                <label>วิธีนำส่ง</label>
                <select [(ngModel)]="form.deliveryMethod">
                  <option value="REP_PICKUP">ผู้แทนเข้าไปรับที่ รพ.</option>
                  <option value="SENT_TO_COMPANY">รพ. ส่งมาที่บริษัท</option>
                  <option value="REP_TO_COMPANY">ผู้แทนนำส่งบริษัท</option>
                  <option value="HAND_DELIVERED">นำส่งด้วยตนเอง</option>
                </select>
              </div>
              <div class="field"><label>วันที่ถึงบริษัท</label><app-date-input [(ngModel)]="form.companyReceivedDate" /></div>
            </div>

            <div class="divider"></div>
            <div class="row between">
              <b>ตัดชำระใบแจ้งหนี้</b>
              <span class="small" [style.color]="overAllocated() ? 'var(--red)' : 'var(--muted)'">
                ตัดแล้ว {{ baht(allocatedTotal()) }} / {{ baht(form.amount) }}
              </span>
            </div>
            @if (overAllocated()) {
              <div class="alert">ยอดตัดชำระรวมเกินยอดเช็ค {{ baht(allocatedTotal() - form.amount) }} กรุณาลดยอดก่อนบันทึก</div>
            }
            <div class="scroll-y" style="max-height:240px">
              <table>
                <thead><tr><th></th><th>เลขที่ใบแจ้งหนี้</th><th>ครบกำหนด</th><th class="num">คงค้าง</th><th class="num">ตัดชำระ</th></tr></thead>
                <tbody>
                  @for (u of unpaid(); track u.id) {
                    <tr>
                      <td><input type="checkbox" [checked]="alloc()[u.id] !== undefined" (change)="toggleAlloc(u)" [attr.aria-label]="'ตัดชำระ ' + u.invoiceNo" /></td>
                      <td class="mono small">{{ u.invoiceNo }}</td>
                      <td class="small">{{ thaiDateShort(u.dueDate) }}</td>
                      <td class="num small">{{ baht(u.unallocatedAmount) }}</td>
                      <td class="num">
                        @if (alloc()[u.id] !== undefined) {
                          <input type="number" style="width:110px;text-align:right" step="0.01" min="0" [max]="u.unallocatedAmount"
                                 [attr.aria-label]="'ยอดตัดชำระ ' + u.invoiceNo"
                                 [ngModel]="alloc()[u.id]" (ngModelChange)="setAlloc(u, $event)" />
                        } @else { <span class="muted">—</span> }
                      </td>
                    </tr>
                  } @empty {
                    <tr><td colspan="5" class="empty small">
                      {{ form.hospitalId ? 'ไม่มีใบแจ้งหนี้ค้างชำระ' : 'เลือกโรงพยาบาลก่อน' }}
                    </td></tr>
                  }
                </tbody>
              </table>
            </div>
            <div class="field"><label>หมายเหตุ</label><input [(ngModel)]="form.note" /></div>
          </div>
          <div class="modal-foot">
            <button class="btn" (click)="createOpen.set(false)">ยกเลิก</button>
            <button class="btn primary" (click)="save()" [disabled]="saving() || overAllocated()">บันทึกเช็ค</button>
          </div>
        </div>
      </div>
    }

    @if (paymentOpen()) {
      <div class="modal-backdrop" appModal (dismiss)="paymentOpen.set(false)">
        <div class="modal wide" (click)="$event.stopPropagation()">
          <div class="modal-head"><h2>บันทึกรับชำระ (โอน/เงินสด)</h2></div>
          <div class="modal-body" style="display:flex;flex-direction:column;gap:12px">
            <div class="field">
              <label>โรงพยาบาล *</label>
              <app-search-select [(ngModel)]="payment.hospitalId" (ngModelChange)="loadPaymentInvoices()" [options]="hospitalOptions()" emptyLabel="— เลือก —" emptyValue="" />
            </div>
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
              <div class="field"><label>จำนวนเงิน *</label><input type="number" min="0" step="0.01" [(ngModel)]="payment.amount" (ngModelChange)="amountTyped = true" /></div>
              <div class="field"><label>เลขอ้างอิง</label><input [(ngModel)]="payment.reference" placeholder="เช่น เลขที่รายการโอน" /></div>
            </div>

            <div class="divider"></div>
            <div class="row between">
              <b>ตัดชำระใบแจ้งหนี้</b>
              <span class="small" [style.color]="payOverAllocated() ? 'var(--red)' : 'var(--muted)'">
                ตัดแล้ว {{ baht(payAllocatedTotal()) }} / {{ baht(payment.amount) }}
              </span>
            </div>
            @if (payOverAllocated()) {
              <div class="alert">ยอดตัดชำระรวมเกินยอดเงินที่ได้รับ {{ baht(payAllocatedTotal() - payment.amount) }} กรุณาลดยอดก่อนบันทึก</div>
            }
            <div class="scroll-y" style="max-height:240px">
              <table>
                <thead><tr><th></th><th>เลขที่ใบแจ้งหนี้</th><th>ครบกำหนด</th><th class="num">คงค้าง</th><th class="num">ตัดชำระ</th></tr></thead>
                <tbody>
                  @for (u of paymentInvoices(); track u.id) {
                    <tr>
                      <td><input type="checkbox" [checked]="payAlloc()[u.id] !== undefined" (change)="togglePayAlloc(u)" [attr.aria-label]="'ตัดชำระ ' + u.invoiceNo" /></td>
                      <td class="mono small">{{ u.invoiceNo }}</td>
                      <td class="small">{{ thaiDateShort(u.dueDate) }}</td>
                      <td class="num small">{{ baht(u.unallocatedAmount) }}</td>
                      <td class="num">
                        @if (payAlloc()[u.id] !== undefined) {
                          <input type="number" style="width:110px;text-align:right" step="0.01" min="0" [max]="u.unallocatedAmount"
                                 [attr.aria-label]="'ยอดตัดชำระ ' + u.invoiceNo"
                                 [ngModel]="payAlloc()[u.id]" (ngModelChange)="setPayAlloc(u, $event)" />
                        } @else { <span class="muted">—</span> }
                      </td>
                    </tr>
                  } @empty {
                    <tr><td colspan="5" class="empty small">
                      {{ payment.hospitalId ? 'ไม่มีใบแจ้งหนี้ค้างชำระ' : 'เลือกโรงพยาบาลก่อน' }}
                    </td></tr>
                  }
                </tbody>
              </table>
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
            <button class="btn primary" (click)="savePayment()" [disabled]="saving() || payOverAllocated()">บันทึก</button>
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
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
export class ChequesComponent {
  // ข้อความเมื่อโหลดรายการไม่สำเร็จ แยกจากกรณีไม่มีข้อมูลจริง
  readonly loadError = signal('');
  private api = inject(ApiService);
  readonly auth = inject(AuthService);
  private toast = inject(ToastService);

  readonly cheques = signal<Cheque[]>([]);
  // แบ่งรายการในตารางเป็นหน้า หน้าละ 10 รายการ
  readonly pager = new Pager(this.cheques, 10);
  readonly payments = signal<PaymentListRow[]>([]);
  readonly paymentPager = new Pager(this.payments, 10);
  readonly tab = signal<'CHEQUE' | 'TRANSFER'>('CHEQUE');

  // ยอดรวมแต่ละช่องทาง เช็คนับเฉพาะใบที่เงินเข้าแล้ว ใบที่ยังไม่เข้าแยกไว้เป็นรอเงินเข้า
  readonly totals = computed(() => {
    const cheques = this.cheques().filter((c) => c.status === 'CLEARED');
    const pending = this.cheques().filter((c) => c.status === 'RECEIVED' || c.status === 'DEPOSITED');
    // รายการรับชำระที่ยกเลิกแล้วไม่นับรวมยอด
    const activePayments = this.payments().filter((p) => p.status !== 'CANCELLED');
    const transfers = activePayments.filter((p) => p.method === 'TRANSFER');
    const others = activePayments.filter((p) => p.method !== 'TRANSFER');
    const sum = (list: { amount: number }[]) => list.reduce((a, x) => a + Number(x.amount), 0);
    return {
      cheque: sum(cheques), chequeCount: cheques.length,
      pending: sum(pending), pendingCount: pending.length,
      transfer: sum(transfers), transferCount: transfers.length,
      cash: sum(others), cashCount: others.length,
    };
  });
  readonly hospitals = signal<Hospital[]>([]);
  readonly hospitalOptions = computed(() => toHospitalOptions(this.hospitals()));
  readonly reps = signal<User[]>([]);
  readonly unpaid = signal<UnpaidInvoice[]>([]);
  readonly createOpen = signal(false);
  // หน้าต่างให้เลือกก่อนว่าจะบันทึกเช็คหรือโอนเงินและเงินสด
  readonly chooserOpen = signal(false);
  // หน้าต่างรับชำระแบบโอนหรือเงินสด ตัดชำระได้หลายใบแจ้งหนี้
  readonly paymentOpen = signal(false);
  readonly paymentInvoices = signal<UnpaidInvoice[]>([]);
  readonly payAlloc = signal<Record<string, number>>({});
  amountTyped = false;
  readonly payAllocatedTotal = computed(() =>
    Math.round(Object.values(this.payAlloc()).reduce((a, b) => a + (Number(b) || 0), 0) * 100) / 100,
  );
  payment = this.blankPayment();
  slipFile: File | null = null;
  readonly fileSize = fileSize;
  readonly fileIcon = fileIcon;
  readonly loading = signal(true);
  readonly saving = signal(false);

  status = '';
  // สถานะของรายการรับชำระ ว่างคือทั้งหมด
  paymentStatus = '';
  method = '';
  hospitalId: string | null = null;
  repId: string | null = null;
  from = '';

  form = this.blankForm();
  // ยอดตัดชำระแยกตามใบแจ้งหนี้ ต้องเป็น signal ยอดรวมถึงจะคำนวณใหม่ทุกครั้งที่แก้
  readonly alloc = signal<Record<string, number>>({});
  chequeAmountTyped = false;

  readonly baht = baht;
  readonly thaiDateShort = thaiDateShort;
  readonly statusLabel = (s: string) => CHEQUE_STATUS_LABEL[s]?.text ?? s;
  readonly deliveryLabel = (m: string) => CHEQUE_DELIVERY_LABEL[m] ?? m;
  readonly methodLabel = (m: string | null) => (m ? PAYMENT_METHOD_LABEL[m] ?? m : 'ไม่ระบุ');
  readonly allocatedTotal = computed(() =>
    Math.round(Object.values(this.alloc()).reduce((a, b) => a + (Number(b) || 0), 0) * 100) / 100,
  );

  // ยอดเช็คอยู่ในฟอร์มธรรมดา จึงเช็คด้วยฟังก์ชันทุกครั้งที่หน้าจอวาดใหม่
  overAllocated(): boolean {
    return this.allocatedTotal() > (Number(this.form.amount) || 0) + 0.004;
  }

  constructor() {
    this.api.hospitals().subscribe((r) => this.hospitals.set(r));
    this.api.users().subscribe((u) => this.reps.set(u.filter((x) => x.role === 'REP')));
    this.load();
  }

  private blankForm() {
    const today = todayIso();
    return {
      hospitalId: '',
      chequeNo: '',
      bankName: '',
      bankBranch: '',
      amount: 0,
      chequeDate: today,
      receivedDate: today,
      receivedBy: null as string | null,
      deliveryMethod: 'REP_PICKUP',
      companyReceivedDate: null as string | null,
      note: '',
    };
  }

  // โหลดทั้งเช็คและเงินโอนพร้อมกัน ยอดรวมด้านบนจะได้ตรงกับตัวกรองเดียวกัน
  load() {
    this.pager.reset();
    this.paymentPager.reset();
    this.loading.set(true);
    this.loadError.set('');
    const common = { hospital_id: this.hospitalId, rep_id: this.repId, date_from: this.from };
    forkJoin({
      cheques: this.api.cheques({ ...common, status: this.status }),
      payments: this.api.payments({ ...common, method: this.method, status: this.paymentStatus }),
    }).subscribe({
      next: ({ cheques, payments }) => {
        this.cheques.set(cheques);
        this.payments.set(payments);
        this.loading.set(false);
      },
      error: (e) => {
        this.loading.set(false);
        this.loadError.set(errorMessage(e));
      },
    });
  }

  // คนที่ไม่มีสิทธิ์รับชำระแบบโอน ให้เปิดหน้าบันทึกเช็คเลย
  openChooser() {
    if (this.auth.canInvoice()) this.chooserOpen.set(true);
    else this.openCreate();
  }

  openCreate() {
    this.form = this.blankForm();
    this.chequeAmountTyped = false;
    this.alloc.set({});
    this.unpaid.set([]);
    this.createOpen.set(true);
  }

  // ถ้ายังไม่ได้พิมพ์ยอดเช็คเอง ให้ยอดเช็คเท่ากับยอดที่ติ๊กไว้
  private syncChequeAmount() {
    if (!this.chequeAmountTyped) this.form.amount = this.allocatedTotal();
  }

  loadUnpaid() {
    this.alloc.set({});
    this.syncChequeAmount();
    if (!this.form.hospitalId) {
      this.unpaid.set([]);
      return;
    }
    // ขอเฉพาะใบที่ยังรับเช็คเพิ่มได้ ใบที่ได้เช็คครบแล้วแต่รอเงินเข้าจะไม่แสดง
    // ข้ามผลที่มาช้าของโรงพยาบาลที่เลือกไว้ก่อนหน้า
    const hospitalId = this.form.hospitalId;
    this.unpaid.set([]);
    this.api.unpaidInvoices({ hospital_id: hospitalId, needs_cheque: true }).subscribe((rows) => {
      if (hospitalId === this.form.hospitalId) this.unpaid.set(rows);
    });
  }

  // ติ๊กแล้วใส่ยอดให้เท่ากับยอดเช็คที่เหลือ แต่ไม่เกินยอดค้างของใบนั้น
  // ถ้ายังไม่กรอกยอดเช็ค ให้ใส่เต็มยอดค้าง
  toggleAlloc(u: UnpaidInvoice) {
    const current = { ...this.alloc() };
    if (current[u.id] !== undefined) {
      delete current[u.id];
    } else {
      const chequeAmount = this.chequeAmountTyped ? Number(this.form.amount) || 0 : 0;
      const remaining = Math.max(0, chequeAmount - this.allocatedTotal());
      current[u.id] = chequeAmount > 0 ? Math.min(u.unallocatedAmount, remaining) : u.unallocatedAmount;
    }
    this.alloc.set(current);
    this.syncChequeAmount();
  }

  // ยอดตัดชำระต้องไม่ติดลบ และไม่เกินยอดค้างของใบนั้น
  setAlloc(u: UnpaidInvoice, value: number) {
    const amount = Math.min(Math.max(Number(value) || 0, 0), u.unallocatedAmount);
    this.alloc.set({ ...this.alloc(), [u.id]: amount });
    this.syncChequeAmount();
  }

  save() {
    if (!this.form.hospitalId || !this.form.chequeNo || !this.form.bankName || !(this.form.amount > 0)) {
      this.toast.error('กรอกโรงพยาบาล เลขที่เช็ค ธนาคาร และจำนวนเงินให้ครบ');
      return;
    }
    const body = {
      ...this.form,
      companyReceivedDate: this.form.companyReceivedDate || null,
      allocations: Object.entries(this.alloc())
        .filter(([, v]) => Number(v) > 0)
        .map(([invoiceId, amount]) => ({ invoiceId, amount: Number(amount) })),
    };
    this.saving.set(true);
    this.api.createCheque(body).subscribe({
      next: () => {
        this.saving.set(false);
        this.createOpen.set(false);
        this.toast.success('บันทึกเช็คแล้ว');
        this.load();
      },
      error: (e) => {
        this.saving.set(false);
        this.toast.error(errorMessage(e));
      },
    });
  }

  private blankPayment() {
    return {
      hospitalId: '', paidOn: todayIso() as string | null,
      method: 'TRANSFER' as string | null, amount: 0, reference: '', note: '',
    };
  }

  openPayment() {
    this.payment = this.blankPayment();
    this.amountTyped = false;
    this.paymentInvoices.set([]);
    this.payAlloc.set({});
    this.slipFile = null;
    this.paymentOpen.set(true);
  }

  // โหลดใบแจ้งหนี้ที่ยังมียอดค้างของโรงพยาบาลที่เลือก
  loadPaymentInvoices() {
    this.payAlloc.set({});
    this.syncAmount();
    this.paymentInvoices.set([]);
    if (!this.payment.hospitalId) return;
    // ข้ามผลที่มาช้าของโรงพยาบาลที่เลือกไว้ก่อนหน้า
    const hospitalId = this.payment.hospitalId;
    this.api.unpaidInvoices({ hospital_id: hospitalId }).subscribe((rows) => {
      if (hospitalId === this.payment.hospitalId) this.paymentInvoices.set(rows.filter((u) => u.unallocatedAmount > 0));
    });
  }

  payOverAllocated(): boolean {
    return this.payAllocatedTotal() > (Number(this.payment.amount) || 0) + 0.004;
  }

  // ติ๊กแล้วใส่ยอดเท่าเงินที่เหลือ แต่ไม่เกินยอดค้างของใบนั้น
  // ถ้ายังไม่กรอกจำนวนเงิน ให้ใส่เต็มยอดค้าง
  togglePayAlloc(u: UnpaidInvoice) {
    const current = { ...this.payAlloc() };
    if (current[u.id] !== undefined) {
      delete current[u.id];
    } else {
      const received = this.amountTyped ? Number(this.payment.amount) || 0 : 0;
      const remaining = Math.max(0, received - this.payAllocatedTotal());
      current[u.id] = received > 0 ? Math.min(u.unallocatedAmount, remaining) : u.unallocatedAmount;
    }
    this.payAlloc.set(current);
    this.syncAmount();
  }

  // ถ้ายังไม่ได้พิมพ์จำนวนเงินเอง ให้จำนวนเงินเท่ากับยอดที่ติ๊กไว้
  private syncAmount() {
    if (!this.amountTyped) this.payment.amount = this.payAllocatedTotal();
  }

  setPayAlloc(u: UnpaidInvoice, value: number) {
    const amount = Math.min(Math.max(Number(value) || 0, 0), u.unallocatedAmount);
    this.payAlloc.set({ ...this.payAlloc(), [u.id]: amount });
    this.syncAmount();
  }

  pickSlip(ev: Event) {
    this.slipFile = (ev.target as HTMLInputElement).files?.[0] ?? null;
  }

  // บันทึกรับชำระหนึ่งครั้ง ตัดชำระได้หลายใบแจ้งหนี้ และแนบสลิปไว้ที่รายการเดียว
  savePayment() {
    const allocations = Object.entries(this.payAlloc())
      .filter(([, v]) => Number(v) > 0)
      .map(([invoiceId, amount]) => ({ invoiceId, amount: Number(amount) }));
    if (!allocations.length) {
      this.toast.error('ติ๊กเลือกใบแจ้งหนี้ที่จะตัดชำระอย่างน้อย 1 ใบ');
      return;
    }
    const received = Number(this.payment.amount) || 0;
    if (received > 0 && Math.abs(received - this.payAllocatedTotal()) > 0.004) {
      this.toast.error('ยอดตัดชำระรวมต้องเท่ากับจำนวนเงินที่ได้รับ');
      return;
    }
    if (this.saving()) return;
    const body = {
      hospitalId: this.payment.hospitalId,
      paidOn: this.payment.paidOn || null,
      method: this.payment.method || null,
      amount: this.payAllocatedTotal(),
      reference: this.payment.reference.trim() || null,
      note: this.payment.note.trim() || null,
      allocations,
    };
    const slip = this.slipFile;
    this.saving.set(true);
    // บันทึกการรับเงินครั้งนี้ครั้งเดียว แล้วแนบสลิปกับรายการนั้น
    // บันทึกเงินแล้วแต่แนบสลิปไม่สำเร็จ ให้ถือว่าบันทึกแล้ว ปิดหน้าต่างกันกดบันทึกซ้ำ
    let slipError = '';
    this.api.createPayment(body).pipe(
      switchMap((res) => (slip
        ? this.api.uploadAttachment('PAYMENT', res.id, slip).pipe(catchError((e) => {
          slipError = errorMessage(e);
          return of(null);
        }))
        : of(null))),
    ).subscribe({
      next: () => {
        this.saving.set(false);
        this.paymentOpen.set(false);
        this.tab.set('TRANSFER');
        if (slipError) this.toast.error(`บันทึกรับชำระแล้ว แต่แนบสลิปไม่สำเร็จ ${slipError} แนบใหม่ได้ที่หน้ารายละเอียดการรับชำระ`);
        else this.toast.success(`บันทึกรับชำระ ${allocations.length} ใบแจ้งหนี้แล้ว`);
        this.load();
      },
      error: (e) => {
        this.saving.set(false);
        this.toast.error(errorMessage(e));
        this.load();
      },
    });
  }
}

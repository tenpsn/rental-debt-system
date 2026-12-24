import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Observable, catchError, forkJoin, map, of, switchMap } from 'rxjs';
import { ApiService } from '../core/api.service';
import { SearchSelectComponent, toHospitalOptions } from '../core/search-select.component';
import { Pager, PagerComponent } from '../core/pager.component';
import { AuthService } from '../core/auth.service';
import { ToastService } from '../core/toast.service';
import { errorMessage } from '../core/auth.interceptor';
import { Cheque, Hospital, PaymentListRow } from '../core/models';
import { ListLoader } from '../core/page-helpers';
import { KpiComponent, TableStateComponent } from '../core/ui.components';
import { CHEQUE_DELIVERY_LABEL, CHEQUE_STATUS_LABEL, PAYMENT_METHOD_LABEL, baht, fileIcon, fileSize, thaiDateShort, todayIso, dayNumber } from '../core/format';
import { DateInputComponent } from '../core/date-input.component';
import { InvoiceAllocation, InvoiceAllocationComponent } from '../core/invoice-allocation.component';
import { ModalDirective } from '../core/modal.directive';
import { AreaFilterComponent, HospitalPickerComponent, RepProvinceFilter, hospitalsOf } from '../core/rep-province-filter';
import { SortHeaderComponent } from '../core/sort-header.component';
import { TableSort } from '../core/table-sort';

type ChequeSortKey = 'chequeDay' | 'receivedDay' | 'amount' | 'allocatedAmount';
type PaymentSortKey = 'paidDay' | 'amount';


@Component({
  selector: 'app-cheques',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, DateInputComponent, ModalDirective, PagerComponent, SearchSelectComponent, KpiComponent, AreaFilterComponent, HospitalPickerComponent, InvoiceAllocationComponent, TableStateComponent, SortHeaderComponent],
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
              <span><b>เช็ค</b><div class="small muted">ตัดชำระได้หลายใบแจ้งหนี้ แนบรูปเช็คได้</div></span>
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
      <div class="kpi" app-kpi label="เช็ค (เงินเข้าแล้ว)" [value]="baht(totals().cheque)">
        <div class="meta">
          {{ totals().chequeCount | number }} ใบ
          @if (totals().pendingCount) { · รอเงินเข้า {{ baht(totals().pending) }} ({{ totals().pendingCount | number }} ใบ) }
        </div>
      </div>
      <div class="kpi green" app-kpi label="เงินโอน" [value]="baht(totals().transfer)" [meta]="(totals().transferCount | number) + ' รายการ'"></div>
      <div class="kpi amber" app-kpi label="เงินสดและอื่น ๆ" [value]="baht(totals().cash)" [meta]="(totals().cashCount | number) + ' รายการ'"></div>
      <div class="kpi violet" app-kpi label="รวมทุกช่องทาง" [value]="baht(totals().cheque + totals().transfer + totals().cash)"
           meta="เฉพาะเงินที่เข้าแล้ว ตามตัวกรองด้านล่าง"></div>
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
        <div class="filters filters-grid" [style.--filter-cols]="(tab() === 'TRANSFER' ? 6 : 5) - (auth.isRep() ? 2 : 0)">
          <app-area-filter [area]="area" repEmptyLabel="ทั้งหมด" (changed)="onAreaChange()" />
          <div class="field">
            <label>โรงพยาบาล</label>
            <app-search-select [(ngModel)]="hospitalId" (ngModelChange)="load()" [options]="filterHospitalOptions()" emptyLabel="ทั้งหมด" />
          </div>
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
              <th appSort="paidDay" [sort]="paymentSort" (sorted)="paymentPager.reset()">วันที่ได้รับ</th><th style="min-width:150px">ใบแจ้งหนี้</th><th style="min-width:190px">โรงพยาบาล</th>
              <th>ช่องทาง</th><th>อ้างอิง</th><th class="num" appSort="amount" [sort]="paymentSort" (sorted)="paymentPager.reset()">ยอด</th><th>สลิป</th>
            </tr>
          </thead>
          <tbody>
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
              <tr app-table-state [cols]="7" [loading]="list.loading()" [error]="list.error()" empty="ไม่พบรายการรับชำระแบบโอนหรือเงินสด"></tr>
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
              <th style="min-width:130px">เลขที่เช็ค</th><th style="min-width:190px">โรงพยาบาล</th>
              <th appSort="chequeDay" [sort]="chequeSort" (sorted)="pager.reset()">วันที่หน้าเช็ค</th>
              <th appSort="receivedDay" [sort]="chequeSort" (sorted)="pager.reset()">วันที่รับ</th>
              <th class="num" appSort="amount" [sort]="chequeSort" (sorted)="pager.reset()">ยอดเช็ค</th>
              <th class="num" appSort="allocatedAmount" [sort]="chequeSort" (sorted)="pager.reset()">ตัดหนี้แล้ว</th>
              <th>การนำส่ง</th><th>สถานะ</th>
            </tr>
          </thead>
          <tbody>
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
                  <span [class]="'chip ' + statusTone(c.status)">
                    {{ statusLabel(c.status) }}
                  </span>
                  @if (c.attachmentCount) { <div class="small muted">📎 {{ c.attachmentCount }}</div> }
                </td>
              </tr>
            } @empty {
              <tr app-table-state [cols]="8" [loading]="list.loading()" [error]="list.error()" empty="ไม่พบเช็ค"></tr>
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
            <app-hospital-picker [hospitals]="hospitals()" repLabel="ผู้แทนที่รับเช็ค" repEmptyLabel="— ไม่ระบุ —" [(repId)]="form.receivedBy"
                                 [(hospitalId)]="form.hospitalId" (hospitalIdChange)="chequeAllocation.load($event)" />
            <div class="grid grid-3">
              <div class="field"><label>เลขที่เช็ค *</label><input [(ngModel)]="form.chequeNo" /></div>
              <div class="field"><label>ธนาคาร *</label><input [(ngModel)]="form.bankName" placeholder="กสิกรไทย" /></div>
              <div class="field"><label>สาขา</label><input [(ngModel)]="form.bankBranch" /></div>
            </div>
            <div class="grid grid-3">
              <div class="field"><label>จำนวนเงิน</label><input class="auto-amount" readonly aria-label="จำนวนเงินรวมจากใบแจ้งหนี้ที่ติ๊ก" [value]="baht(chequeAllocation.total())" /></div>
              <div class="field"><label>วันที่หน้าเช็ค</label><app-date-input [(ngModel)]="form.chequeDate" /></div>
              <div class="field"><label>วันที่รับเช็ค</label><app-date-input noFuture [(ngModel)]="form.receivedDate" /></div>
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
              <div class="field"><label>วันที่ถึงบริษัท</label><app-date-input noFuture [(ngModel)]="form.companyReceivedDate" /></div>
            </div>
            <div class="grid grid-3">
              <div class="field">
                <label>สถานะเช็ค</label>
                <select [(ngModel)]="form.status">
                  @for (s of newChequeStatuses(); track s) { <option [value]="s">{{ statusLabel(s) }}</option> }
                </select>
              </div>
              @if (needsDepositDate()) {
                <div class="field"><label>วันที่นำฝาก *</label><app-date-input noFuture [(ngModel)]="form.depositedDate" /></div>
              }
              @if (form.status === 'CLEARED') {
                <div class="field"><label>วันที่เงินเข้า *</label><app-date-input noFuture [(ngModel)]="form.clearedDate" /></div>
              }
            </div>

            <app-invoice-allocation [allocation]="chequeAllocation" [hospitalId]="form.hospitalId" />
            <ng-container [ngTemplateOutlet]="filePicker" [ngTemplateOutletContext]="{ label: 'รูปเช็ค (ถ้ามี)', pick: 'เลือกรูปเช็ค' }" />
            <div class="field"><label>หมายเหตุ</label><input [(ngModel)]="form.note" /></div>
          </div>
          <div class="modal-foot">
            <button class="btn" (click)="createOpen.set(false)">ยกเลิก</button>
            <button class="btn primary" (click)="save()" [disabled]="saving()">บันทึกเช็ค</button>
          </div>
        </div>
      </div>
    }

    @if (paymentOpen()) {
      <div class="modal-backdrop" appModal (dismiss)="paymentOpen.set(false)">
        <div class="modal wide" (click)="$event.stopPropagation()">
          <div class="modal-head"><h2>บันทึกรับชำระ (โอน/เงินสด)</h2></div>
          <div class="modal-body" style="display:flex;flex-direction:column;gap:12px">
            <app-hospital-picker [hospitals]="hospitals()" [(hospitalId)]="payment.hospitalId" (hospitalIdChange)="paymentAllocation.load($event)" />
            <div class="grid grid-2">
              <div class="field"><label>วันที่ได้รับเงิน *</label><app-date-input noFuture [(ngModel)]="payment.paidOn" /></div>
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
              <div class="field"><label>จำนวนเงิน</label><input class="auto-amount" readonly aria-label="จำนวนเงินรวมจากใบแจ้งหนี้ที่ติ๊ก" [value]="baht(paymentAllocation.total())" /></div>
              <div class="field"><label>เลขอ้างอิง</label><input [(ngModel)]="payment.reference" placeholder="เช่น เลขที่รายการโอน" /></div>
            </div>

            <app-invoice-allocation [allocation]="paymentAllocation" [hospitalId]="payment.hospitalId" />
            <ng-container [ngTemplateOutlet]="filePicker" [ngTemplateOutletContext]="{ label: 'รูปสลิปโอนเงิน (ถ้ามี)', pick: 'เลือกรูปสลิป' }" />
            <div class="field"><label>หมายเหตุ</label><textarea rows="2" [(ngModel)]="payment.note"></textarea></div>
          </div>
          <div class="modal-foot">
            <button class="btn" (click)="paymentOpen.set(false)">ยกเลิก</button>
            <button class="btn primary" (click)="savePayment()" [disabled]="saving()">บันทึก</button>
          </div>
        </div>
      </div>
    }

    <!-- ช่องแนบไฟล์ ใช้ร่วมกันทั้งรูปเช็คและรูปสลิป -->
    <ng-template #filePicker let-label="label" let-pick="pick">
      <div class="field">
        <label>{{ label }}</label>
        @if (pickedFile) {
          <div class="slip-picked">
            <span class="slip-picked-ico">{{ fileIcon(pickedFile.type) }}</span>
            <span class="slip-picked-text">
              <b>{{ pickedFile.name }}</b>
              <small class="muted">{{ fileSize(pickedFile.size) }}</small>
            </span>
            <button type="button" class="btn sm" (click)="pickedFile = null">เปลี่ยน</button>
          </div>
        } @else {
          <label class="slip-drop">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" /></svg>
            <span><b>{{ pick }}</b><small class="muted">JPG, PNG หรือ PDF ไม่เกิน 10 MB</small></span>
            <input type="file" accept=".pdf,image/*" hidden (change)="pickFile($event)" />
          </label>
        }
      </div>
    </ng-template>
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
  private api = inject(ApiService);
  readonly auth = inject(AuthService);
  private toast = inject(ToastService);

  readonly cheques = signal<Cheque[]>([]);
  // เริ่มต้นเรียงจากวันที่รับล่าสุด ทั้งตารางเช็คและตารางเงินโอน
  readonly chequeSort = new TableSort<ChequeSortKey>('receivedDay');
  readonly paymentSort = new TableSort<PaymentSortKey>('paidDay');
  readonly sortedCheques = computed(() => this.chequeSort.apply(this.cheques().map((c) => ({
    ...c, chequeDay: dayNumber(c.chequeDate), receivedDay: dayNumber(c.receivedDate),
  }))));
  readonly sortedPayments = computed(() => this.paymentSort.apply(this.payments().map((p) => ({
    ...p, paidDay: dayNumber(p.paidOn),
  }))));
  // แบ่งรายการในตารางเป็นหน้า หน้าละ 10 รายการ
  readonly pager = new Pager(this.sortedCheques, 10, () => this.list);
  readonly payments = signal<PaymentListRow[]>([]);
  readonly paymentPager = new Pager(this.sortedPayments, 10, () => this.list);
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
  readonly filterHospitalOptions = computed(() => toHospitalOptions(hospitalsOf(this.hospitals(), this.area.repId(), this.area.province())));
  // ขอเฉพาะใบที่ยังรับเช็คเพิ่มได้ ใบที่ได้เช็คครบแล้วแต่รอเงินเข้าไม่ต้องแสดง
  readonly chequeAllocation = new InvoiceAllocation((id) => this.api.unpaidInvoices({ hospital_id: id, needs_cheque: true }));
  readonly paymentAllocation = new InvoiceAllocation((id) => this.api.unpaidInvoices({ hospital_id: id })
    .pipe(map((rows) => rows.filter((u) => u.unallocatedAmount > 0))));
  readonly createOpen = signal(false);
  // หน้าต่างให้เลือกก่อนว่าจะบันทึกเช็คหรือโอนเงินและเงินสด
  readonly chooserOpen = signal(false);
  // หน้าต่างรับชำระแบบโอนหรือเงินสด ตัดชำระได้หลายใบแจ้งหนี้
  readonly paymentOpen = signal(false);
  payment = this.blankPayment();
  // ไฟล์ที่เลือกไว้ในหน้าต่างที่เปิดอยู่ เป็นรูปเช็คหรือรูปสลิป
  pickedFile: File | null = null;
  readonly fileSize = fileSize;
  readonly fileIcon = fileIcon;
  readonly list = new ListLoader();
  readonly saving = signal(false);

  status = '';
  // สถานะของรายการรับชำระ ว่างคือทั้งหมด
  paymentStatus = '';
  method = '';
  hospitalId: string | null = null;
  readonly area = new RepProvinceFilter();
  from = '';

  form = this.blankForm();
  // สถานะที่เลือกได้ตอนบันทึกเช็ค การยกเลิกทำจากหน้ารายละเอียดเท่านั้น
  // ผู้แทนเลือกเงินเข้าแล้วไม่ได้ ต้องให้บัญชียืนยัน
  readonly newChequeStatuses = computed(() => Object.keys(CHEQUE_STATUS_LABEL)
    .filter((s) => s !== 'CANCELLED' && !(s === 'CLEARED' && this.auth.isRep())));

  readonly baht = baht;
  readonly thaiDateShort = thaiDateShort;
  readonly statusLabel = (s: string) => CHEQUE_STATUS_LABEL[s]?.text ?? s;
  readonly statusTone = (s: string) => CHEQUE_STATUS_LABEL[s]?.tone ?? '';
  readonly deliveryLabel = (m: string) => CHEQUE_DELIVERY_LABEL[m] ?? m;
  readonly methodLabel = (m: string | null) => (m ? PAYMENT_METHOD_LABEL[m] ?? m : 'ไม่ระบุ');

  constructor() {
    this.api.hospitals().subscribe((r) => this.hospitals.set(r));
    this.load();
  }

  private blankForm() {
    const today = todayIso();
    return {
      hospitalId: null as string | null,
      receivedBy: null as string | null,
      chequeNo: '',
      bankName: '',
      bankBranch: '',
      chequeDate: today,
      receivedDate: today,
      deliveryMethod: 'REP_PICKUP',
      companyReceivedDate: null as string | null,
      status: 'RECEIVED',
      depositedDate: null as string | null,
      clearedDate: null as string | null,
      note: '',
    };
  }

  // โหลดทั้งเช็คและเงินโอนพร้อมกัน ยอดรวมด้านบนจะได้ตรงกับตัวกรองเดียวกัน
  load() {
    this.pager.reset();
    this.paymentPager.reset();
    const common = { hospital_id: this.hospitalId, rep_id: this.area.repId(), province: this.area.province(), date_from: this.from };
    const request = forkJoin({
      cheques: this.api.cheques({ ...common, status: this.status }),
      payments: this.api.payments({ ...common, method: this.method, status: this.paymentStatus }),
    });
    this.list.run(request, ({ cheques, payments }) => {
      this.cheques.set(cheques);
      this.payments.set(payments);
    });
  }

  // ทุกบทบาทเลือกได้ทั้งเช็ค และโอนหรือเงินสด ผู้แทนเห็นเฉพาะโรงพยาบาลของตัวเอง
  openChooser() {
    this.chooserOpen.set(true);
  }

  // เปลี่ยนผู้แทนหรือจังหวัดแล้ว ถ้าโรงพยาบาลที่เลือกไว้ไม่อยู่ในกลุ่มนั้นให้ล้างออก
  onAreaChange() {
    if (!this.filterHospitalOptions().some((o) => o.value === this.hospitalId)) this.hospitalId = null;
    this.load();
  }

  // สถานะที่ผ่านการนำฝากแล้ว ต้องกรอกวันที่นำฝาก
  needsDepositDate(): boolean {
    return ['DEPOSITED', 'CLEARED', 'BOUNCED'].includes(this.form.status);
  }

  // ตรวจวันที่ตามสถานะ คืนข้อความที่ต้องแก้ ถ้าถูกต้องคืนค่าว่าง
  private statusDateError(): string {
    const { status, receivedDate, depositedDate, clearedDate } = this.form;
    if (!this.needsDepositDate()) return '';
    if (!depositedDate) return 'กรุณาเลือกวันที่นำฝาก';
    if (depositedDate < receivedDate) return 'วันที่นำฝากต้องไม่อยู่ก่อนวันที่รับเช็ค';
    if (status !== 'CLEARED') return '';
    if (!clearedDate) return 'กรุณาเลือกวันที่เงินเข้า';
    return clearedDate < depositedDate ? 'วันที่เงินเข้าต้องไม่อยู่ก่อนวันที่นำฝาก' : '';
  }

  openCreate() {
    this.form = this.blankForm();
    this.pickedFile = null;
    this.chequeAllocation.load(null);
    this.createOpen.set(true);
  }

  save() {
    if (!this.form.hospitalId || !this.form.chequeNo || !this.form.bankName) {
      this.toast.error('กรอกโรงพยาบาล เลขที่เช็ค และธนาคารให้ครบ');
      return;
    }
    const dateError = this.statusDateError();
    if (dateError) {
      this.toast.error(dateError);
      return;
    }
    if (!(this.chequeAllocation.total() > 0)) {
      this.toast.error('ติ๊กเลือกใบแจ้งหนี้ที่จะตัดชำระอย่างน้อย 1 ใบ');
      return;
    }
    if (this.saving()) return;
    const body = {
      ...this.form,
      amount: this.chequeAllocation.total(),
      companyReceivedDate: this.form.companyReceivedDate || null,
      depositedDate: this.needsDepositDate() ? this.form.depositedDate : null,
      clearedDate: this.form.status === 'CLEARED' ? this.form.clearedDate : null,
      allocations: this.chequeAllocation.entries(),
    };
    this.saveWithFile(this.api.createCheque(body), 'CHEQUE', (photoError) => {
      this.createOpen.set(false);
      if (photoError) this.toast.error(`บันทึกเช็คแล้ว แต่แนบรูปไม่สำเร็จ ${photoError} แนบใหม่ได้ที่หน้ารายละเอียดเช็ค`);
      else this.toast.success('บันทึกเช็คแล้ว');
    });
  }

  // บันทึกรายการแล้วแนบไฟล์ที่เลือกไว้ต่อ ใช้ร่วมกันทั้งเช็คและเงินโอน
  // เสร็จหรือผิดพลาดให้โหลดรายการใหม่เสมอ
  private saveWithFile(request: Observable<{ id: string }>, entityType: 'CHEQUE' | 'PAYMENT', onSaved: (fileError: string) => void) {
    const file = this.pickedFile;
    this.saving.set(true);
    request.pipe(switchMap((res) => this.attachFile(entityType, res.id, file))).subscribe({
      next: (fileError) => {
        this.saving.set(false);
        onSaved(fileError);
        this.load();
      },
      error: (e) => {
        this.saving.set(false);
        this.toast.error(errorMessage(e));
        this.load();
      },
    });
  }

  private blankPayment() {
    return {
      hospitalId: null as string | null, paidOn: todayIso() as string | null,
      method: 'TRANSFER' as string | null, reference: '', note: '',
    };
  }

  openPayment() {
    this.payment = this.blankPayment();
    this.paymentAllocation.load(null);
    this.pickedFile = null;
    this.paymentOpen.set(true);
  }

  // แนบไฟล์หลังบันทึกรายการแล้ว คืนข้อความผิดพลาด ถ้าแนบได้หรือไม่มีไฟล์คืนค่าว่าง
  // แนบไม่สำเร็จให้ถือว่าบันทึกแล้ว ปิดหน้าต่างกันกดบันทึกซ้ำ
  private attachFile(entityType: 'CHEQUE' | 'PAYMENT', entityId: string, file: File | null): Observable<string> {
    if (!file) return of('');
    return this.api.uploadAttachment(entityType, entityId, file).pipe(
      map(() => ''),
      catchError((e) => of(errorMessage(e))),
    );
  }

  pickFile(ev: Event) {
    this.pickedFile = (ev.target as HTMLInputElement).files?.[0] ?? null;
  }

  // บันทึกรับชำระหนึ่งครั้ง ตัดชำระได้หลายใบแจ้งหนี้ และแนบสลิปไว้ที่รายการเดียว
  savePayment() {
    const allocations = this.paymentAllocation.entries();
    if (!allocations.length) {
      this.toast.error('ติ๊กเลือกใบแจ้งหนี้ที่จะตัดชำระอย่างน้อย 1 ใบ');
      return;
    }
    // รายการใหม่ต้องมีวันที่ได้รับเงิน
    if (!this.payment.paidOn) {
      this.toast.error('กรุณาระบุวันที่ได้รับเงิน');
      return;
    }
    if (this.saving()) return;
    const body = {
      hospitalId: this.payment.hospitalId,
      paidOn: this.payment.paidOn,
      method: this.payment.method || null,
      amount: this.paymentAllocation.total(),
      reference: this.payment.reference.trim() || null,
      note: this.payment.note.trim() || null,
      allocations,
    };
    this.saveWithFile(this.api.createPayment(body), 'PAYMENT', (slipError) => {
      this.paymentOpen.set(false);
      this.tab.set('TRANSFER');
      if (slipError) this.toast.error(`บันทึกรับชำระแล้ว แต่แนบสลิปไม่สำเร็จ ${slipError} แนบใหม่ได้ที่หน้ารายละเอียดการรับชำระ`);
      else this.toast.success(`บันทึกรับชำระ ${allocations.length} ใบแจ้งหนี้แล้ว`);
    });
  }
}

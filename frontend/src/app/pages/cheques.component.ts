import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { ApiService } from '../core/api.service';
import { Pager, PagerComponent } from '../core/pager.component';
import { AuthService } from '../core/auth.service';
import { ToastService } from '../core/toast.service';
import { errorMessage } from '../core/auth.interceptor';
import { Cheque, Hospital, PaymentListRow, UnpaidInvoice, User } from '../core/models';
import { CHEQUE_DELIVERY_LABEL, CHEQUE_STATUS_LABEL, PAYMENT_METHOD_LABEL, baht, thaiDateShort, todayIso } from '../core/format';
import { DateInputComponent } from '../core/date-input.component';
import { ModalDirective } from '../core/modal.directive';

@Component({
  selector: 'app-cheques',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, DateInputComponent, ModalDirective, PagerComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>เช็ค / การรับชำระ</h1>
        <p>รวมการรับชำระทุกช่องทาง ทั้งเช็ค เงินโอน และเงินสด</p>
      </div>
      @if (tab() === 'CHEQUE') {
        <button class="btn primary" (click)="openCreate()">+ บันทึกเช็ค</button>
      } @else {
        <span class="small muted">บันทึกเงินโอนหรือเงินสดได้ที่หน้ารายละเอียดใบแจ้งหนี้</span>
      }
    </div>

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
          } @else {
          <div class="field">
            <label>สถานะ</label>
            <select [(ngModel)]="status" (ngModelChange)="load()">
              <option value="">ทั้งหมด</option>
              <option value="RECEIVED">รับเช็คแล้ว</option>
              <option value="DEPOSITED">นำฝากแล้ว</option>
              <option value="CLEARED">เงินเข้าแล้ว</option>
              <option value="BOUNCED">เช็คเด้ง</option>
            </select>
          </div>
          }
          <div class="field">
            <label>โรงพยาบาล</label>
            <select [(ngModel)]="hospitalId" (ngModelChange)="load()">
              <option [ngValue]="null">ทั้งหมด</option>
              @for (h of hospitals(); track h.id) { <option [ngValue]="h.id">{{ h.name }}</option> }
            </select>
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
              <tr class="clickable" [routerLink]="['/invoices', p.invoiceId]">
                <td class="small">{{ thaiDateShort(p.paidOn) }}</td>
                <td class="mono"><b>{{ p.invoiceNo }}</b></td>
                <td style="min-width:190px">{{ p.hospitalName }}<div class="small muted">{{ p.repName || '—' }}</div></td>
                <td><span [class]="'chip ' + (p.method === 'CASH' ? 'amber' : p.method ? 'green' : '')">{{ methodLabel(p.method) }}</span></td>
                <td class="small">{{ p.reference || '—' }}@if (p.note) { <div class="muted">{{ p.note }}</div> }</td>
                <td class="num">{{ baht(p.amount, 2) }}</td>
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
                        [class.violet]="c.status === 'DEPOSITED'" [class.red]="c.status === 'BOUNCED' || c.status === 'RETURNED'">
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
                <select [(ngModel)]="form.hospitalId" (ngModelChange)="loadUnpaid()">
                  <option value="">— เลือก —</option>
                  @for (h of hospitals(); track h.id) { <option [value]="h.id">{{ h.name }}</option> }
                </select>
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
              <div class="field"><label>จำนวนเงิน *</label><input type="number" min="0" step="0.01" [(ngModel)]="form.amount" /></div>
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
  `,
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
    const transfers = this.payments().filter((p) => p.method === 'TRANSFER');
    const others = this.payments().filter((p) => p.method !== 'TRANSFER');
    const sum = (list: { amount: number }[]) => list.reduce((a, x) => a + Number(x.amount), 0);
    return {
      cheque: sum(cheques), chequeCount: cheques.length,
      pending: sum(pending), pendingCount: pending.length,
      transfer: sum(transfers), transferCount: transfers.length,
      cash: sum(others), cashCount: others.length,
    };
  });
  readonly hospitals = signal<Hospital[]>([]);
  readonly reps = signal<User[]>([]);
  readonly unpaid = signal<UnpaidInvoice[]>([]);
  readonly createOpen = signal(false);
  readonly loading = signal(true);
  readonly saving = signal(false);

  status = '';
  method = '';
  hospitalId: string | null = null;
  repId: string | null = null;
  from = '';

  form = this.blankForm();
  // ยอดตัดชำระแยกตามใบแจ้งหนี้ ต้องเป็น signal ยอดรวมถึงจะคำนวณใหม่ทุกครั้งที่แก้
  readonly alloc = signal<Record<string, number>>({});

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
      payments: this.api.payments({ ...common, method: this.method }),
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

  openCreate() {
    this.form = this.blankForm();
    this.alloc.set({});
    this.unpaid.set([]);
    this.createOpen.set(true);
  }

  loadUnpaid() {
    this.alloc.set({});
    if (!this.form.hospitalId) {
      this.unpaid.set([]);
      return;
    }
    // ขอเฉพาะใบที่ยังรับเช็คเพิ่มได้ ใบที่ได้เช็คครบแล้วแต่รอเงินเข้าจะไม่แสดง
    this.api.unpaidInvoices({ hospital_id: this.form.hospitalId, needs_cheque: true, limit: 50 }).subscribe((rows) => this.unpaid.set(rows));
  }

  // ติ๊กแล้วใส่ยอดให้เท่ากับยอดเช็คที่เหลือ แต่ไม่เกินยอดค้างของใบนั้น
  // ถ้ายังไม่กรอกยอดเช็ค ให้ใส่เต็มยอดค้าง
  toggleAlloc(u: UnpaidInvoice) {
    const current = { ...this.alloc() };
    if (current[u.id] !== undefined) {
      delete current[u.id];
    } else {
      const chequeAmount = Number(this.form.amount) || 0;
      const remaining = Math.max(0, chequeAmount - this.allocatedTotal());
      current[u.id] = chequeAmount > 0 ? Math.min(u.unallocatedAmount, remaining) : u.unallocatedAmount;
    }
    this.alloc.set(current);
  }

  // ยอดตัดชำระต้องไม่ติดลบ และไม่เกินยอดค้างของใบนั้น
  setAlloc(u: UnpaidInvoice, value: number) {
    const amount = Math.min(Math.max(Number(value) || 0, 0), u.unallocatedAmount);
    this.alloc.set({ ...this.alloc(), [u.id]: amount });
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
}

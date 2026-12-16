import { Component, computed, inject, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { ToastService } from '../core/toast.service';
import { RequestService } from '../core/request.service';
import { Period } from '../core/models';
import { DateInputComponent } from '../core/date-input.component';
import { collectedPercent, invoiceStateLabel, BILLING_CYCLE_LABEL, CONTRACT_STATUS_LABEL, CONTRACT_TYPE_LABEL, PAYMENT_STATE_LABEL, baht, compactBaht, percent, thaiDate, thaiDateShort, todayIso, round2, withVat, withoutVat } from '../core/format';
import { ModalDirective } from '../core/modal.directive';
import { Pager, PagerComponent } from '../core/pager.component';
import { detailLoader } from '../core/page-helpers';
import { KpiComponent, LoadStateComponent } from '../core/ui.components';

@Component({
  selector: 'app-contract-detail',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, DateInputComponent, ModalDirective, PagerComponent, KpiComponent, LoadStateComponent],
  template: `
    @if (contract(); as c) {
      <div class="page-head">
        <div>
          <div class="row" style="gap:8px;margin-bottom:6px">
            <a routerLink="/contracts" class="small">← กลับไปรายการสัญญา</a>
          </div>
          <h1>{{ c.contractNo }}</h1>
          <p>
            @if (c.hospitalName) { <a [routerLink]="['/hospitals']">{{ c.hospitalName }}</a> } @else { ไม่ระบุลูกค้า } · {{ c.province || 'ยังไม่ระบุจังหวัด' }} · ผู้แทน {{ c.repName || 'ยังไม่กำหนด' }}
          </p>
        </div>
        <div class="row wrap">
          @if (auth.canEdit() && !isCancelled()) {
            <a class="btn" [routerLink]="['/contracts', c.id, 'edit']">แก้ไขสัญญา</a>
            <button class="btn" (click)="openRenew()">ต่อสัญญาใหม่</button>
          }
          @if (c.status !== 'CANCELLED') {
            <a class="btn" target="_blank" rel="noopener" [routerLink]="['/print/contract', c.id]">พิมพ์ใบสั่งซื้อ</a>
          }
          @if (auth.canManage() && c.status !== 'CANCELLED') {
            <button class="btn danger" (click)="cancelContract()" [disabled]="saving()">ยกเลิกสัญญา</button>
          }
        </div>
      </div>

      <div class="grid grid-4" style="margin-bottom:14px">
        <div class="kpi violet" app-kpi label="งวดที่ยังไม่แจ้งหนี้" [value]="c.totalPeriods - c.invoicedPeriods"
             [unit]="'/ ' + (c.totalPeriods | number) + ' งวด'" [meta]="c.pricingMode === 'FIXED' ? 'เหมารายงวด' : 'จ่ายตามใช้ (ประมาณการจากค่าเฉลี่ย)'"></div>
        <div class="kpi" app-kpi label="มูลค่าคงเหลือในสัญญา" [value]="compactBaht(c.remainingValue)"
             [meta]="'VAT ' + baht(withVat(c.remainingValue, c.vatRate) - (c.remainingValue || 0)) + ' · รวม ' + baht(withVat(c.remainingValue, c.vatRate))"></div>
        <div class="kpi green" app-kpi label="รับชำระแล้ว (เงินเข้าแล้ว)" [value]="compactBaht(c.collectedAmount)" [meta]="'จากใบแจ้งหนี้ ' + baht(c.invoicedAmount) + (c.whtAmount ? ' · หัก ณ ที่จ่าย ' + baht(c.whtAmount) : '')"></div>
        <div class="kpi amber" app-kpi label="ค้างรับชำระ" [value]="compactBaht(c.outstandingAmount)" [meta]="'งวดถัดไปควรวางบิล ' + thaiDate(c.nextDueDate)"></div>
      </div>

      <div class="grid grid-3" style="margin-bottom:14px;align-items:start">
        <div class="card">
          <div class="card-head"><h2>ข้อมูลสัญญา</h2><span [class]="'chip ' + statusLabel(c.status).tone">{{ statusLabel(c.status).text }}</span></div>
          <div class="card-body">
            <dl class="kv">
              <dt>ประเภท</dt><dd>{{ typeLabel(c.contractType) }}</dd>
              <dt>ช่วงสัญญา</dt><dd>{{ thaiDate(c.startDate) }} – {{ c.startDate && !c.endDate ? 'ไม่มีกำหนดสิ้นสุด' : thaiDate(c.endDate) }}</dd>
              <dt>รอบการจ่าย</dt><dd>{{ cycleLabel(c.billingCycle) }}</dd>
              <dt>{{ c.pricingMode === 'FIXED' ? 'ค่าเช่า/งวด' : 'ราคาต่อหน่วย' }} (ก่อน VAT)</dt>
              <dd>
                @if (c.pricingMode === 'FIXED') { {{ baht(c.periodAmount, 2) }} }
                @else { {{ baht(c.unitPrice, 2) }} / {{ c.unitName || 'หน่วย' }} }
                <div class="small muted">รวม VAT {{ baht(withVat(c.pricingMode === 'FIXED' ? c.periodAmount : c.unitPrice, c.vatRate)) }}</div>
              </dd>
              <dt>เครดิตเทอม</dt><dd>{{ c.paymentTermDays }} วัน</dd>
              <dt>VAT</dt><dd>{{ c.vatRate }}%</dd>
              <dt>หัก ณ ที่จ่าย</dt><dd>{{ c.whtRate > 0 ? c.whtRate + '%' : 'ไม่หัก' }}</dd>
              @if (c.note) { <dt>หมายเหตุ</dt><dd>{{ c.note }}</dd> }
            </dl>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h2>เครื่อง</h2></div>
          <div class="card-body" style="padding:0">
            <table>
              <thead><tr><th>รายการ</th><th>รุ่น / Serial</th><th class="num">จำนวน</th></tr></thead>
              <tbody>
                @for (e of c.equipment; track e.id) {
                  <tr>
                    <td>{{ e.name }}</td>
                    <td class="small">{{ e.model || '—' }}<div class="muted mono">{{ e.serialNo }}</div></td>
                    <td class="num">{{ e.qty }}</td>
                  </tr>
                } @empty {
                  <tr><td colspan="3" class="empty">ยังไม่บันทึกเครื่อง</td></tr>
                }
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h2>ความคืบหน้าการเรียกเก็บ</h2></div>
          <div class="card-body">
            <div class="row between small" style="margin-bottom:5px">
              <span>แจ้งหนี้แล้ว</span><b>{{ c.invoicedPeriods | number }} / {{ c.totalPeriods | number }} งวด</b>
            </div>
            <div class="progress"><span [style.width.%]="c.totalPeriods ? (c.invoicedPeriods / c.totalPeriods) * 100 : 0"></span></div>
            <div class="divider"></div>
            <div class="row between small" style="margin-bottom:5px">
              <span>จัดเก็บได้ (เทียบเงินที่ต้องได้รับ)</span><b>{{ percent(collectedPercent(c.collectedAmount, c.invoicedAmount, c.whtAmount)) }}</b>
            </div>
            <div class="progress green"><span [style.width.%]="collectedPercent(c.collectedAmount, c.invoicedAmount, c.whtAmount)"></span></div>
            <div class="divider"></div>
            <div class="small muted">
              งวดที่เริ่มแล้วแต่ยังไม่แจ้งหนี้ {{ dueUninvoiced().length | number }} งวด ·
              มูลค่ารวม {{ baht(dueUninvoicedValue()) }} ก่อน VAT · รวม VAT {{ baht(withVat(dueUninvoicedValue(), c.vatRate)) }}
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2>งวดการเรียกเก็บ</h2>
          <span class="small muted">เรียงตามลำดับงวด</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th class="num">งวด</th><th>ช่วงเวลา</th><th>ครบกำหนด / ควรวางบิล</th>
                <th class="num">มูลค่า</th><th>ใบแจ้งหนี้</th><th>การส่ง</th><th></th>
              </tr>
            </thead>
            <tbody>
              @for (p of periodPager.rows(); track p.id) {
                <tr>
                  <td class="num"><b>{{ p.periodNo }}</b></td>
                  <td>{{ thaiDate(p.periodStart) }} – {{ thaiDate(p.periodEnd) }}</td>
                  <td>
                    @if (p.invoiceId) {
                      @if (p.invoiceDueDate) { {{ thaiDateShort(p.invoiceDueDate) }} <div class="small muted">ครบกำหนดชำระ</div> }
                      @else { <span class="muted">รอส่งถึง</span> }
                    } @else {
                      {{ thaiDateShort(p.dueDate) }}
                      @if (auth.canEdit() && !isCancelled()) {
                        <button type="button" class="btn-link small" style="margin-left:4px" (click)="openDueEdit(p)"
                                [attr.aria-label]="'แก้วันควรวางบิล งวดที่ ' + p.periodNo">แก้</button>
                      }
                      <div class="small muted">ควรวางบิล</div>
                    }
                  </td>
                  <td class="num">
                    @if (p.expectedAmount !== null) {
                      {{ baht(p.expectedAmount) }}
                      <div class="small muted">รวม VAT {{ baht(withVat(p.expectedAmount, c.vatRate)) }}</div>
                    }
                    @else { <span class="muted small">ตามการใช้จริง</span> }
                  </td>
                  <td>
                    @if (p.invoiceNo) {
                      <a class="mono" [routerLink]="['/invoices', p.invoiceId]">{{ p.invoiceNo }}</a>
                      <div class="small muted">{{ baht(p.totalAmount) }}</div>
                    } @else if (p.isOverdueUninvoiced) {
                      <span class="chip amber">เลยกำหนดวางบิล</span>
                    } @else {
                      <span class="chip">ยังไม่แจ้งหนี้</span>
                    }
                  </td>
                  <td>
                    @if (p.paymentState) {
                      <span [class]="'chip ' + stateTone(p.paymentState)">
                        {{ stateLabel(p.paymentState, p.deliveryStage) }}
                      </span>
                      @if (p.hospitalReceivedOn) { <div class="small muted">ถึง รพ. {{ thaiDateShort(p.hospitalReceivedOn) }}</div> }
                    } @else { <span class="muted small">—</span> }
                    @if (p.daysOverdue > 0 && p.outstandingAmount) {
                      <div class="small" style="color:var(--red)">เกิน {{ p.daysOverdue }} วัน</div>
                    }
                  </td>
                  <td class="num">
                    @if (!p.invoiceId && auth.canInvoice() && !isCancelled() && p.periodStart <= today) {
                      <button class="btn sm primary" (click)="openIssue(p)">ออกใบแจ้งหนี้</button>
                    }
                    @if (p.invoiceId) {
                      <a class="btn sm" [routerLink]="['/invoices', p.invoiceId]">ดูใบแจ้งหนี้</a>
                      <a class="btn sm" style="margin-left:4px" target="_blank" rel="noopener"
                         [routerLink]="['/print/invoice', p.invoiceId]">พิมพ์ใบแจ้งหนี้</a>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <app-pager [pager]="periodPager" />
      </div>
    } @else {
      <app-load-state [error]="detail.error()" back="/contracts" backText="กลับไปรายการสัญญา" />
    }

    <!-- issue invoice dialog -->
    @if (issuePeriod(); as p) {
      <div class="modal-backdrop" appModal (dismiss)="issuePeriod.set(null)">
        <div class="modal" (click)="$event.stopPropagation()">
          <div class="modal-head"><h2>ออกใบแจ้งหนี้ งวดที่ {{ p.periodNo }}</h2></div>
          <div class="modal-body">
            <div class="alert info" style="margin-bottom:14px">
              ช่วงงวด {{ thaiDate(p.periodStart) }} – {{ thaiDate(p.periodEnd) }}
              @if (contract()?.pricingMode === 'FIXED') {
                · ค่าเช่า {{ baht(contract()?.periodAmount) }} + VAT {{ contract()?.vatRate }}%
              } @else {
                · ราคาต่อหน่วย {{ baht(contract()?.unitPrice, 2) }} / {{ contract()?.unitName }}
              }
            </div>
            <div class="grid grid-2">
              <div class="field">
                <label>เลขที่ IV *</label>
                <input [(ngModel)]="issueForm.invoiceNo" maxlength="60" placeholder="พิมพ์เลขที่ใบแจ้งหนี้" />
              </div>
              <div class="field">
                <label>วันที่ออกใบแจ้งหนี้</label>
                <app-date-input [(ngModel)]="issueForm.issueDate" />
              </div>
              @if (contract()?.pricingMode === 'PAY_PER_USE') {
                <div class="field">
                  <label>จำนวน {{ contract()?.unitName || 'หน่วย' }}</label>
                  <input type="number" min="0" [ngModel]="usageQty()" (ngModelChange)="usageQty.set(Math.max(0, +$event || 0))" />
                </div>
              }
              <div class="field">
                <label>หัก ณ ที่จ่าย (%)</label>
                <input type="number" min="0" max="100" step="0.5" [(ngModel)]="issueForm.whtRate" placeholder="0 = ไม่หัก" />
              </div>
            </div>
            <div class="divider"></div>
            <div class="row between"><span class="muted">ยอดก่อน VAT</span><b>{{ baht(issueAmount()) }}</b></div>
            <div class="row between" style="margin-top:6px">
              <span class="muted">VAT {{ contract()?.vatRate }}%</span><b>{{ baht(issueVat()) }}</b>
            </div>
            <div class="row between" style="margin-top:6px">
              <span><b>รวมทั้งสิ้น</b></span><b style="font-size:18px">{{ baht(issueTotal(), 2) }}</b>
            </div>
            @if (issueForm.whtRate > 0) {
              <div class="row between" style="margin-top:6px">
                <span class="muted">หัก ณ ที่จ่าย {{ issueForm.whtRate }}%</span><b>{{ baht(issueWht(), 2) }}</b>
              </div>
            }
          </div>
          <div class="modal-foot">
            <button class="btn" (click)="issuePeriod.set(null)">ยกเลิก</button>
            <button class="btn primary" (click)="issue()" [disabled]="saving()">ออกใบแจ้งหนี้</button>
          </div>
        </div>
      </div>
    }

    <!-- แก้วันควรวางบิลของงวดเดียว -->
    @if (dueEditPeriod(); as p) {
      <div class="modal-backdrop" appModal (dismiss)="dueEditPeriod.set(null)">
        <div class="modal" (click)="$event.stopPropagation()">
          <div class="modal-head"><h2>แก้วันควรวางบิล งวดที่ {{ p.periodNo }}</h2></div>
          <div class="modal-body" style="display:flex;flex-direction:column;gap:12px">
            <div class="alert info">
              ช่วงงวด {{ thaiDate(p.periodStart) }} – {{ thaiDate(p.periodEnd) }} · เดิมควรวางบิล {{ thaiDate(p.dueDate) }}
            </div>
            <div class="field">
              <label>วันควรวางบิลใหม่</label>
              <app-date-input [(ngModel)]="dueEditDate" />
            </div>
            <div class="small muted">
              ใช้เมื่อสัญญากำหนดวันส่งมอบงวดนี้ต่างจากวันสิ้นงวด ถ้าแก้วันที่หรือรอบการจ่ายของสัญญาภายหลัง ระบบจะสร้างงวดใหม่และวันที่แก้ไว้จะหายไป
            </div>
          </div>
          <div class="modal-foot">
            <button class="btn" (click)="dueEditPeriod.set(null)">ยกเลิก</button>
            <button class="btn primary" (click)="saveDueDate()" [disabled]="saving() || !dueEditDate">บันทึก</button>
          </div>
        </div>
      </div>
    }

    <!-- renew dialog -->
    @if (renewOpen()) {
      <div class="modal-backdrop" appModal (dismiss)="renewOpen.set(false)">
        <div class="modal" (click)="$event.stopPropagation()">
          <div class="modal-head"><h2>ต่อสัญญาใหม่</h2></div>
          <div class="modal-body" style="display:flex;flex-direction:column;gap:12px">
            <div class="field"><label>เลขที่สัญญาใหม่ *</label><input [(ngModel)]="renewForm.contractNo" maxlength="100" placeholder="พิมพ์เลขที่สัญญาใหม่" /></div>
            <div class="grid grid-2">
              <div class="field"><label>วันเริ่ม</label><app-date-input [(ngModel)]="renewForm.startDate" /></div>
              <div class="field"><label>วันสิ้นสุด</label><app-date-input [(ngModel)]="renewForm.endDate" /></div>
            </div>
            <div class="small muted">ระบบจะคัดลอกเงื่อนไข ราคา และรายการเครื่องจากสัญญาเดิม</div>
          </div>
          <div class="modal-foot">
            <button class="btn" (click)="renewOpen.set(false)">ยกเลิก</button>
            <button class="btn primary" (click)="renew()" [disabled]="saving()">สร้างสัญญาต่อเนื่อง</button>
          </div>
        </div>
      </div>
    }
  `,

})
export class ContractDetailComponent {
  readonly id = input.required<string>();

  private api = inject(ApiService);
  readonly auth = inject(AuthService);
  private toast = inject(ToastService);
  private request = inject(RequestService);
  private router = inject(Router);

  // โหลดใหม่ทุกครั้งที่รหัสในลิงก์เปลี่ยน ปิดหน้าต่างที่เปิดค้างของสัญญาเดิมด้วย
  readonly detail = detailLoader(this.id, (id) => this.api.contract(id), {
    reset: () => {
      this.issuePeriod.set(null);
      this.renewOpen.set(false);
      this.periodPager.reset();
    },
    loaded: (c) => (this.renewForm = { contractNo: '', ...renewalRange(c.endDate) }),
  });
  readonly contract = this.detail.data;
  readonly issuePeriod = signal<Period | null>(null);
  // งวดที่กำลังแก้วันควรวางบิล และวันที่ที่เลือกในหน้าต่างแก้
  readonly dueEditPeriod = signal<Period | null>(null);
  dueEditDate = '';
  readonly renewOpen = signal(false);
  readonly saving = signal(false);

  readonly today = todayIso();
  readonly collectedPercent = collectedPercent;
  issueForm = { invoiceNo: '', issueDate: todayIso(), whtRate: 0 };
  // จำนวนที่ใช้ของสัญญาแบบจ่ายตามใช้ เป็น signal ยอดเงินถึงจะคำนวณใหม่ทุกครั้งที่พิมพ์
  readonly usageQty = signal(0);
  readonly Math = Math;
  readonly withVat = withVat;

  renewForm = { contractNo: '', startDate: '', endDate: '' };

  readonly baht = baht;
  readonly compactBaht = compactBaht;
  readonly percent = percent;
  readonly thaiDate = thaiDate;
  readonly thaiDateShort = thaiDateShort;
  readonly typeLabel = (t: string) => CONTRACT_TYPE_LABEL[t] ?? t;
  readonly cycleLabel = (c: string) => BILLING_CYCLE_LABEL[c] ?? c;
  readonly statusLabel = (s: string) => CONTRACT_STATUS_LABEL[s] ?? { text: s, tone: '' };
  readonly stateLabel = invoiceStateLabel;
  readonly stateTone = (s: string) => PAYMENT_STATE_LABEL[s]?.tone ?? '';

  // สัญญาที่ยกเลิกแล้ว ไม่ให้ต่อสัญญาหรือออกใบแจ้งหนี้เพิ่ม
  readonly isCancelled = computed(() => this.contract()?.status === 'CANCELLED');

  readonly dueUninvoiced = computed(() =>
    (this.contract()?.periods ?? []).filter((p) => !p.invoiceId && p.periodStart <= this.today),
  );
  readonly dueUninvoicedValue = computed(() =>
    this.dueUninvoiced().reduce((sum, p) => sum + (p.expectedAmount ?? 0), 0),
  );

  // ตารางงวดแบ่งหน้า หน้าละ 10 งวด
  readonly periods = computed(() => this.contract()?.periods ?? []);
  readonly periodPager = new Pager(this.periods, 10);

  readonly issueAmount = computed(() => {
    const c = this.contract();
    const p = this.issuePeriod();
    if (!c || !p) return 0;
    // ราคารวม VAT ให้ถอดยอดก่อน VAT จากยอดรวม แบบเดียวกับตอนบันทึก
    if (c.pricingMode === 'PAY_PER_USE' && c.priceIncludesVat) return withoutVat(this.usageTotal(), c.vatRate);
    if (c.pricingMode === 'PAY_PER_USE') return round2((c.unitPrice ?? 0) * (this.usageQty() || 0));
    return p.expectedAmount ?? c.periodAmount ?? 0;
  });
  // ยอดรวม VAT ของจำนวนที่ใช้ คูณจากราคาต่อหน่วยที่รวม VAT แล้ว
  private readonly usageTotal = computed(() => {
    const c = this.contract();
    return c ? round2(withVat(c.unitPrice, c.vatRate) * (this.usageQty() || 0)) : 0;
  });
  readonly issueTotal = computed(() => withVat(this.issueAmount(), this.contract()?.vatRate));
  readonly issueVat = computed(() => this.issueTotal() - this.issueAmount());

  // หัก ณ ที่จ่ายคิดจากยอดก่อน VAT
  issueWht() {
    return round2((this.issueAmount() * (Number(this.issueForm.whtRate) || 0)) / 100);
  }

  openIssue(p: Period) {
    this.issueForm = {
      invoiceNo: '',
      issueDate: todayIso(),
      whtRate: Number(this.contract()?.whtRate ?? 0),
    };
    this.usageQty.set(0);
    this.issuePeriod.set(p);
  }

  issue() {
    const c = this.contract();
    const p = this.issuePeriod();
    if (!c || !p) return;
    if (!this.issueForm.invoiceNo.trim()) {
      this.toast.error('กรุณากรอกเลขที่ IV');
      return;
    }
    const body: Record<string, unknown> = {
      invoiceNo: this.issueForm.invoiceNo.trim(),
      contractId: c.id,
      periodId: p.id,
      issueDate: this.issueForm.issueDate,
      whtRate: Number(this.issueForm.whtRate) || 0,
    };
    if (c.pricingMode === 'PAY_PER_USE') {
      if (!(this.usageQty() > 0)) {
        this.toast.error('กรอกจำนวนที่ใช้ให้มากกว่า 0');
        return;
      }
      body['usageQty'] = this.usageQty();
    }

    this.request.run(this.api.createInvoice(body), {
      busy: this.saving,
      success: (res) => `ออกใบแจ้งหนี้ ${res.invoiceNo} แล้ว`,
      done: () => {
        this.issuePeriod.set(null);
        this.detail.reload();
      },
    });
  }

  openDueEdit(p: Period) {
    this.dueEditDate = p.dueDate;
    this.dueEditPeriod.set(p);
  }

  // บันทึกวันควรวางบิลใหม่ของงวดที่เลือก แล้วโหลดสัญญาใหม่ให้ตารางงวดอัปเดต
  saveDueDate() {
    const p = this.dueEditPeriod();
    if (!p || !this.dueEditDate) return;
    this.request.run(this.api.updatePeriodDueDate(this.id(), p.id, this.dueEditDate), {
      busy: this.saving,
      success: `แก้วันควรวางบิลงวดที่ ${p.periodNo} แล้ว`,
      done: () => {
        this.dueEditPeriod.set(null);
        this.detail.reload();
      },
    });
  }

  // ยกเลิกสัญญาได้เฉพาะเมื่อไม่มีหนี้ค้าง ถ้ายังค้างระบบจะแจ้งจำนวนใบที่ค้าง
  cancelContract() {
    const contractNo = this.contract()?.contractNo ?? '';
    if (!confirm(`ยืนยันการยกเลิกสัญญา ${contractNo}\nสถานะจะเปลี่ยนเป็นยกเลิก ข้อมูลเดิมยังเก็บไว้ครบ`)) return;
    this.request.run(this.api.cancelContract(this.id()), {
      busy: this.saving,
      success: `ยกเลิกสัญญา ${contractNo} แล้ว`,
      done: () => this.detail.reload(),
    });
  }

  openRenew() {
    const c = this.contract();
    if (!c) return;
    this.renewForm = {
      contractNo: '',
      ...renewalRange(c.endDate),
    };
    this.renewOpen.set(true);
  }

  renew() {
    if (!this.renewForm.contractNo.trim()) {
      this.toast.error('กรุณากรอกเลขที่สัญญาใหม่');
      return;
    }
    if (!this.renewForm.startDate || !this.renewForm.endDate || this.renewForm.endDate < this.renewForm.startDate) {
      this.toast.error('วันสิ้นสุดสัญญาต้องไม่อยู่ก่อนวันเริ่มสัญญา');
      return;
    }
    if (this.saving()) return;
    this.request.run(this.api.renewContract(this.id(), this.renewForm), {
      busy: this.saving,
      success: (res) => `สร้างสัญญาต่อเนื่อง ${res.contractNo} แล้ว`,
      done: (res) => {
        this.renewOpen.set(false);
        this.router.navigate(['/contracts', res.id]);
      },
    });
  }
}

// คำนวณวันที่แบบ UTC ทั้งหมด ไม่ให้เขตเวลาของเครื่องทำวันเพี้ยน
function shiftDate(iso: string, years: number, days: number): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const date = new Date(Date.UTC(y + years, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

// ช่วงสัญญาต่อเนื่อง เริ่มวันถัดจากวันสิ้นสุดสัญญาเดิม และยาว 1 ปี
// เช่น สัญญาเดิมสิ้นสุด 31 ธ.ค. 2569 สัญญาใหม่ 1 ม.ค. ถึง 31 ธ.ค. 2570
function renewalRange(oldEndDate: string | null): { startDate: string; endDate: string } {
  // สัญญาที่ยังไม่มีวันสิ้นสุด ให้ผู้ใช้กรอกวันเอง
  if (!oldEndDate) return { startDate: '', endDate: '' };
  const startDate = shiftDate(oldEndDate, 0, 1);
  return { startDate, endDate: shiftDate(startDate, 1, -1) };
}

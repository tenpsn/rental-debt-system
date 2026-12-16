import { Component, computed, inject, input, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { HospitalFormComponent } from '../core/hospital-form.component';
import { SearchSelectComponent, toHospitalOptions } from '../core/search-select.component';
import { ToastService } from '../core/toast.service';
import { errorMessage } from '../core/auth.interceptor';
import { Category, Hospital } from '../core/models';
import { baht, thaiDate, withVat, withoutVat } from '../core/format';
import { ActiveSwitchComponent, KpiComponent } from '../core/ui.components';
import { DateInputComponent } from '../core/date-input.component';

type EquipmentRow = { name: string; model: string; serialNo: string; qty: number };
// งวดตัวอย่างที่ระบบสร้างให้ก่อนบันทึกสัญญา
type PreviewPeriod = { period_no: number; period_start: string; period_end: string; due_date: string };

@Component({
  selector: 'app-contract-form',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, DateInputComponent, SearchSelectComponent, HospitalFormComponent, KpiComponent, ActiveSwitchComponent],
  template: `
    <div class="page-head">
      <div>
        @if (id()) {
          <a [routerLink]="['/contracts', id()]" class="small">← กลับไปหน้าสัญญา</a>
          <h1>แก้ไขสัญญา {{ originalNo() }}</h1>
          <p>ถ้าแก้วันที่ รอบการจ่าย ราคา เครดิตเทอม หรือ VAT ระบบจะยกเลิกใบแจ้งหนี้เดิมและสร้างงวดใหม่ให้</p>
        } @else {
          <a routerLink="/contracts" class="small">← กลับไปรายการสัญญา</a>
          <h1>สร้างสัญญาใหม่</h1>
          <p>ระบบจะสร้างงวดการเรียกเก็บให้อัตโนมัติตามรอบการจ่ายที่กำหนด</p>
        }
      </div>
    </div>

    <div class="grid" style="grid-template-columns:2fr 1fr;align-items:start">
      <div class="card">
        <div class="card-body" style="display:flex;flex-direction:column;gap:16px">
          <div class="grid grid-2">
            <div class="field">
              <div class="row between">
                <label>โรงพยาบาล</label>
                <button type="button" class="btn sm" style="padding:2px 8px" (click)="openAddHospital('')">+ เพิ่มโรงพยาบาล</button>
              </div>
              <app-search-select [(ngModel)]="form.hospitalId" (ngModelChange)="onHospitalChange()" [options]="hospitalOptions()"
                                 emptyLabel="— เลือกโรงพยาบาล —" emptyValue="" createLabel="เพิ่มโรงพยาบาลใหม่" (create)="openAddHospital($event)" />
            </div>
            <div class="field">
              <label>เลขที่สัญญา / ใบสั่งซื้อ *</label>
              <input [(ngModel)]="form.contractNo" maxlength="100" placeholder="พิมพ์เลขที่สัญญาหรือใบสั่งซื้อ" />
            </div>
          </div>

          <div class="grid grid-3">
            <div class="field">
              <label>ประเภทเอกสาร</label>
              <select [(ngModel)]="form.contractType">
                <option value="LEASE">สัญญาเช่า</option>
                <option value="PURCHASE_ORDER">ใบสั่งซื้อ</option>
                <option value="SHORT_TERM">สัญญาระยะสั้น</option>
                <option value="SALE">สัญญาขาย</option>
              </select>
            </div>
            <div class="field">
              <label>วันเริ่มสัญญา</label>
              <app-date-input [(ngModel)]="form.startDate" (ngModelChange)="refreshPreview()" />
            </div>
            <div class="field">
              <label>วันสิ้นสุดสัญญา</label>
              <app-date-input [(ngModel)]="form.endDate" (ngModelChange)="refreshPreview()" placeholder="ไม่มีกำหนดสิ้นสุด" />
              @if (form.startDate && !form.endDate) {
                <small class="muted">ไม่มีกำหนดสิ้นสุด ระบบจะเพิ่มงวดให้เองทุกงวด</small>
              }
            </div>
          </div>

          <div class="grid grid-3">
            <div class="field">
              <label>รอบการจ่าย</label>
              <select [(ngModel)]="form.billingCycle" (ngModelChange)="refreshPreview()">
                <option value="MONTHLY">รายเดือน</option>
                <option value="EVERY_10_DAYS">ทุก 10 วัน</option>
                <option value="EVERY_15_DAYS">ทุก 15 วัน</option>
              </select>
            </div>
            <div class="field">
              <label>รูปแบบการคิดเงิน</label>
              <select [(ngModel)]="form.pricingMode">
                <option value="FIXED">เหมารายงวด (Fixed rate)</option>
                <option value="PAY_PER_USE">จ่ายตามใช้ (Pay per use)</option>
              </select>
            </div>
            <div class="field">
              <label>เครดิตเทอม (วัน)</label>
              <input type="number" min="0" [(ngModel)]="form.paymentTermDays" (ngModelChange)="refreshPreview()" />
            </div>
          </div>

          <div class="grid grid-3">
            @if (form.pricingMode === 'FIXED') {
              <div class="field">
                <label>ค่าเช่าต่องวด ({{ form.priceIncludesVat ? 'รวม VAT แล้ว' : 'ก่อน VAT' }})</label>
                <input type="number" min="0" step="0.01" [(ngModel)]="form.periodAmount" (ngModelChange)="refreshPreview()" />
              </div>
            } @else {
              <div class="field">
                <label>ราคาต่อหน่วย ({{ form.priceIncludesVat ? 'รวม VAT แล้ว' : 'ก่อน VAT' }}) *</label>
                <input type="number" min="0" step="0.01" [(ngModel)]="form.unitPrice" />
              </div>
              <div class="field">
                <label>ชื่อหน่วยนับ</label>
                <input [(ngModel)]="form.unitName" placeholder="ภาพ / ครั้ง / ชิ้น" />
              </div>
            }
            <div class="field">
              <label>หัก ณ ที่จ่าย (%)</label>
              <input type="number" min="0" max="100" step="0.5" [(ngModel)]="form.whtRate" placeholder="0 = ไม่หัก" />
            </div>
            <div class="field">
              <label>สถานะ</label>
              <select [(ngModel)]="form.status">
                <option value="ACTIVE">ใช้งาน</option>
                <option value="DRAFT">ฉบับร่าง</option>
                @if (id()) { <option value="COMPLETED">สิ้นสุดแล้ว</option> }
              </select>
            </div>
          </div>

          <app-active-switch [(on)]="form.priceIncludesVat" [label]="'รวม VAT ' + (form.vatRate || 0) + '%'" />

          <div class="grid" style="grid-template-columns:2fr 1fr">
            <div class="field">
              <label>ชื่อสัญญา / หัวข้อ (ถ้ามี)</label>
              <input [(ngModel)]="form.title" placeholder="เช่าเครื่องเอกซเรย์ดิจิทัล 1 เครื่อง" />
            </div>
            <div class="field">
              <label>หมวดหมู่สินค้า</label>
              <select [(ngModel)]="form.categoryCode">
                <option value="">—</option>
                @for (c of categories(); track c.code) { <option [value]="c.code">{{ c.code }} · {{ c.name }}</option> }
              </select>
            </div>
          </div>

          <div>
            <div class="row between" style="margin-bottom:8px">
              <label style="font-size:13px;font-weight:600;color:var(--ink)">เครื่อง</label>
              <button class="btn sm" (click)="addEquipment()">+ เพิ่มรายการ</button>
            </div>
            @for (e of equipment(); track $index) {
              <div class="equip-row">
                <input class="equip-name" [(ngModel)]="e.name" placeholder="ชื่อเครื่อง" aria-label="ชื่อเครื่อง" />
                <input class="equip-model" [(ngModel)]="e.model" placeholder="รุ่น" aria-label="รุ่น" />
                <input class="equip-serial" [(ngModel)]="e.serialNo" placeholder="Serial No." aria-label="Serial No." />
                <input class="equip-qty" type="number" min="1" [(ngModel)]="e.qty" placeholder="จำนวน" aria-label="จำนวน" />
                <button class="btn sm equip-del" (click)="removeEquipment($index)" title="ลบ" aria-label="ลบรายการเครื่อง">✕</button>
              </div>
            } @empty {
              <div class="small muted">ยังไม่มีรายการเครื่อง (สามารถบันทึกภายหลังได้)</div>
            }
          </div>

          <div class="field">
            <label>หมายเหตุ</label>
            <textarea rows="2" [(ngModel)]="form.note"></textarea>
          </div>
        </div>
        <div class="modal-foot">
          <a class="btn" [routerLink]="id() ? ['/contracts', id()] : ['/contracts']">ยกเลิก</a>
          <button class="btn primary" (click)="save()" [disabled]="saving()">บันทึกสัญญา</button>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h2>ตัวอย่างงวดที่จะสร้าง</h2></div>
        <div class="card-body">
          @if (preview(); as pv) {
            <div class="kpi violet" style="margin-bottom:12px" app-kpi label="จำนวนงวดทั้งหมด" [value]="pv.count" unit="งวด">
              <div class="meta">
                @if (form.pricingMode === 'FIXED') {
                  <div class="money-line">มูลค่ารวม <b>{{ baht(netPrice() * pv.count) }}</b> ก่อน VAT</div>
                  <div class="money-line">รวม VAT {{ form.vatRate || 0 }}% <b>{{ baht(grossPrice() * pv.count) }}</b> · งวดละ <b>{{ baht(grossPrice()) }}</b></div>
                } @else {
                  คิดตามปริมาณการใช้จริงแต่ละงวด
                }
              </div>
            </div>
            <div class="small muted" style="margin-bottom:6px">วันด้านขวาคือวันควรวางบิล กด "แก้" ถ้าสัญญากำหนดวันส่งมอบงวดนั้นต่างจากวันสิ้นงวด</div>
            <div class="scroll-y small">
              @for (p of pv.periods; track p.period_no) {
                <div class="period-row">
                  <div>
                    <div>งวด {{ p.period_no }}</div>
                    <div class="muted">{{ thaiDate(p.period_start) }} – {{ thaiDate(p.period_end) }}</div>
                  </div>
                  @if (editingPeriodNo() === p.period_no) {
                    <div class="period-edit">
                      <app-date-input [ngModel]="billingDate(p)" (ngModelChange)="setBillingDate(p, $event)" />
                      <button type="button" class="btn-link small" (click)="editingPeriodNo.set(null)">เสร็จ</button>
                    </div>
                  } @else {
                    <div class="period-date">
                      <span [class.changed]="isChanged(p)">{{ thaiDate(billingDate(p)) }}</span>
                      <button type="button" class="btn-link small" (click)="editingPeriodNo.set(p.period_no)"
                              [attr.aria-label]="'แก้วันควรวางบิล งวดที่ ' + p.period_no">แก้</button>
                      @if (isChanged(p)) {
                        <button type="button" class="btn-link small muted" (click)="resetBillingDate(p)"
                                [attr.aria-label]="'คืนค่าวันควรวางบิล งวดที่ ' + p.period_no">คืนค่า</button>
                      }
                    </div>
                  }
                </div>
              }
            </div>
          } @else {
            <div class="small muted">เลือกช่วงวันที่เพื่อดูตัวอย่างงวด</div>
          }
        </div>
      </div>
    </div>

    @if (addHospitalOpen()) {
      <app-hospital-form [initialName]="addHospitalName()" (saved)="onHospitalAdded($event)" (closed)="addHospitalOpen.set(false)" />
    }
  `,
  styles: `
    .money-line { font-size: 13px; font-weight: 400; color: var(--muted); line-height: 1.8; }
    .money-line b { font-size: 14px; font-weight: 600; color: var(--ink); }
    .period-row { display: flex; justify-content: space-between; align-items: center; gap: 10px;
                  padding: 7px 0; border-bottom: 1px solid var(--line); }
    .period-date { display: flex; align-items: center; gap: 6px; white-space: nowrap; }
    .period-date .changed { color: var(--brand); font-weight: 600; }
    .period-edit { display: flex; align-items: center; gap: 6px; width: 190px; }
  `,
})
export class ContractFormComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private router = inject(Router);

  readonly hospitals = signal<Hospital[]>([]);
  readonly hospitalOptions = computed(() => toHospitalOptions(this.hospitals()));
  readonly categories = signal<Category[]>([]);
  readonly equipment = signal<EquipmentRow[]>([]);
  readonly preview = signal<{ count: number; periods: PreviewPeriod[] } | null>(null);

  // วันควรวางบิลที่แก้เองรายงวด เก็บตามเลขงวด งวดที่ไม่ได้แก้ใช้วันที่ระบบสร้างให้
  readonly billingOverrides = signal<Record<number, string>>({});
  readonly editingPeriodNo = signal<number | null>(null);
  // หน้าแก้ไขสัญญา จำวันควรวางบิลเดิมของแต่ละงวดไว้ เติมลงตัวอย่างงวดครั้งแรก
  private savedDueDates: Record<number, string> | null = null;
  readonly saving = signal(false);
  // มีรหัสสัญญาในลิงก์ แปลว่าเป็นหน้าแก้ไข ไม่มีคือหน้าสร้างใหม่
  readonly id = input<string>();
  readonly originalNo = signal('');

  form = {
    hospitalId: '',
    contractNo: '',
    contractType: 'LEASE',
    title: '',
    startDate: '',
    endDate: '',
    billingCycle: 'MONTHLY',
    pricingMode: 'FIXED',
    periodAmount: 0 as number | null,
    unitPrice: 0 as number | null,
    unitName: '',
    paymentTermDays: 30,
    vatRate: 7,
    priceIncludesVat: false,
    whtRate: 0,
    status: 'ACTIVE',
    note: '',
    categoryCode: '',
  };

  readonly baht = baht;

  // ราคาที่กรอกในช่อง ตามรูปแบบการคิดเงินที่เลือก
  private enteredPrice() {
    return this.form.pricingMode === 'FIXED' ? this.form.periodAmount : this.form.unitPrice;
  }

  // ราคาก่อน VAT คือค่าที่บันทึก ถ้ากรอกแบบรวม VAT จะถอดออกให้
  netPrice() {
    const price = this.enteredPrice();
    return this.form.priceIncludesVat ? withoutVat(price, this.form.vatRate) : Number(price) || 0;
  }

  // ราคารวม VAT คิดแบบเดียวกับตอนออกใบแจ้งหนี้
  grossPrice() {
    return withVat(this.netPrice(), this.form.vatRate);
  }
  readonly thaiDate = thaiDate;

  constructor() {
    this.api.hospitals().subscribe((rows) => this.hospitals.set(rows.filter((h) => h.isActive)));
    this.api.categories().subscribe((rows) => this.categories.set(rows.filter((c) => c.isActive)));
  }

  ngOnInit() {
    const id = this.id();
    if (!id) return;
    // หน้าแก้ไข เติมค่าเดิมของสัญญาลงฟอร์ม
    this.api.contract(id).subscribe({
      next: (c) => {
        this.originalNo.set(c.contractNo);
        // ราคาเก็บก่อน VAT ถ้าตอนกรอกเป็นแบบรวม VAT ให้แสดงราคารวมเหมือนเดิม
        const shown = (price: number | null) => (c.priceIncludesVat && price !== null ? withVat(price, c.vatRate) : price);
        this.form = {
          hospitalId: c.hospitalId,
          contractNo: c.contractNo,
          contractType: c.contractType,
          title: c.title ?? '',
          startDate: c.startDate,
          endDate: c.endDate,
          billingCycle: c.billingCycle,
          pricingMode: c.pricingMode,
          periodAmount: shown(c.periodAmount),
          unitPrice: shown(c.unitPrice),
          unitName: c.unitName ?? '',
          paymentTermDays: c.paymentTermDays,
          vatRate: c.vatRate,
          priceIncludesVat: c.priceIncludesVat,
          whtRate: c.whtRate,
          status: c.status,
          note: c.note ?? '',
          categoryCode: c.categoryCode ?? '',
        };
        this.equipment.set(c.equipment.map((e) => ({ name: e.name, model: e.model ?? '', serialNo: e.serialNo ?? '', qty: e.qty })));
        this.savedDueDates = Object.fromEntries(c.periods.map((p) => [p.periodNo, p.dueDate]));
        this.refreshPreview();
      },
      error: (e) => this.toast.error(errorMessage(e)),
    });
  }

  addEquipment() {
    this.equipment.update((rows) => [...rows, { name: '', model: '', serialNo: '', qty: 1 }]);
  }
  removeEquipment(i: number) {
    this.equipment.update((rows) => rows.filter((_, idx) => idx !== i));
  }

  // หน้าต่างเพิ่มโรงพยาบาล เปิดจากปุ่มหรือจากคำที่ค้นหาแล้วไม่เจอ
  readonly addHospitalOpen = signal(false);
  readonly addHospitalName = signal('');

  openAddHospital(name: string) {
    this.addHospitalName.set(name);
    this.addHospitalOpen.set(true);
  }

  // เพิ่มเสร็จแล้ว โหลดรายชื่อใหม่ และเลือกโรงพยาบาลที่เพิ่งเพิ่มให้
  onHospitalAdded(id: string) {
    this.addHospitalOpen.set(false);
    this.api.hospitals().subscribe((rows) => {
      this.hospitals.set(rows.filter((h) => h.isActive));
      this.form.hospitalId = id;
      this.onHospitalChange();
    });
  }

  onHospitalChange() {}

  refreshPreview() {
    if (!this.form.startDate) {
      this.preview.set(null);
      return;
    }
    // ไม่มีวันสิ้นสุด ตัวอย่างแสดงงวดถึงงวดปัจจุบัน
    this.api
      .previewPeriods({
        start: this.form.startDate,
        end: this.form.endDate || null,
        cycle: this.form.billingCycle,
        term: this.form.paymentTermDays,
        mode: this.form.pricingMode,
        amount: this.form.pricingMode === 'FIXED' ? this.netPrice() : null,
      })
      .subscribe({
        next: (pv) => {
          this.preview.set(pv);
          this.syncOverrides(pv.periods);
        },
        error: () => this.preview.set(null),
      });
  }

  // เก็บวันที่แก้ไว้เฉพาะงวดที่ยังมีอยู่ และวันที่ยังไม่ก่อนวันเริ่มงวด
  // หน้าแก้ไข เติมวันที่เคยแก้ไว้ในสัญญาเดิมลงไปครั้งแรก
  private syncOverrides(periods: PreviewPeriod[]) {
    const current = { ...this.billingOverrides() };
    if (this.savedDueDates) {
      for (const p of periods) {
        const saved = this.savedDueDates[p.period_no];
        if (saved && saved !== p.due_date) current[p.period_no] = saved;
      }
      this.savedDueDates = null;
    }
    const next: Record<number, string> = {};
    for (const p of periods) {
      const date = current[p.period_no];
      if (date && date !== p.due_date && date >= p.period_start) next[p.period_no] = date;
    }
    this.billingOverrides.set(next);
  }

  billingDate(p: PreviewPeriod) {
    return this.billingOverrides()[p.period_no] ?? p.due_date;
  }

  isChanged(p: PreviewPeriod) {
    return this.billingOverrides()[p.period_no] !== undefined;
  }

  setBillingDate(p: PreviewPeriod, value: string) {
    if (!value) return;
    if (value < p.period_start) {
      this.toast.error(`วันควรวางบิลงวดที่ ${p.period_no} ต้องไม่ก่อนวันเริ่มงวด`);
      return;
    }
    const next = { ...this.billingOverrides() };
    if (value === p.due_date) delete next[p.period_no];
    else next[p.period_no] = value;
    this.billingOverrides.set(next);
  }

  resetBillingDate(p: PreviewPeriod) {
    const next = { ...this.billingOverrides() };
    delete next[p.period_no];
    this.billingOverrides.set(next);
  }

  save() {
    if (!this.form.contractNo.trim()) {
      this.toast.error('กรุณากรอกเลขที่สัญญา / ใบสั่งซื้อ');
      return;
    }
    if (this.form.startDate && this.form.endDate && this.form.endDate < this.form.startDate) {
      this.toast.error('วันสิ้นสุดสัญญาต้องไม่อยู่ก่อนวันเริ่มสัญญา');
      return;
    }
    const body: Record<string, unknown> = {
      ...this.form,
      contractNo: this.form.contractNo.trim(),
      hospitalId: this.form.hospitalId || null,
      startDate: this.form.startDate || null,
      endDate: this.form.endDate || null,
      categoryCode: this.form.categoryCode || null,
      whtRate: Number(this.form.whtRate) || 0,
      periodAmount: this.form.pricingMode === 'FIXED' && this.form.periodAmount !== null ? this.netPrice() : null,
      unitPrice: this.form.pricingMode === 'PAY_PER_USE' && this.form.unitPrice !== null ? this.netPrice() : null,
      unitName: this.form.pricingMode === 'PAY_PER_USE' ? this.form.unitName || 'หน่วย' : null,
      equipment: this.equipment().filter((e) => e.name.trim()).map((e) => ({ ...e, name: e.name.trim() })),
      periodDueDates: Object.entries(this.billingOverrides()).map(([periodNo, dueDate]) => ({ periodNo: Number(periodNo), dueDate })),
    };
    this.saving.set(true);
    const id = this.id();
    if (id) {
      this.update(id, body, false);
      return;
    }
    this.api.createContract(body).subscribe({
      next: (res) => {
        this.saving.set(false);
        this.toast.success(`สร้างสัญญา ${res.contractNo} แล้ว · ${res.periodCount} งวด`);
        this.router.navigate(['/contracts', res.id]);
      },
      error: (e) => {
        this.saving.set(false);
        this.toast.error(errorMessage(e));
      },
    });
  }

  // บันทึกการแก้ไข ถ้าสัญญาออกใบแจ้งหนี้แล้ว ระบบจะถามยืนยันก่อนยกเลิกใบเดิม
  private update(id: string, body: Record<string, unknown>, force: boolean) {
    this.api.updateContract(id, body, force).subscribe({
      next: (res) => {
        this.saving.set(false);
        const cancelled = res.cancelledInvoices?.length ?? 0;
        this.toast.success(cancelled
          ? `แก้ไขสัญญาแล้ว ยกเลิกใบแจ้งหนี้เดิม ${cancelled} ใบ ออกใบใหม่ได้ที่หน้าสัญญา`
          : 'แก้ไขสัญญาแล้ว');
        this.router.navigate(['/contracts', id]);
      },
      error: (e: HttpErrorResponse) => {
        const details = e.error?.error?.details;
        if (!force && e.status === 409 && details?.invoices) {
          const list = (details.invoiceNos ?? []).join(', ');
          const ok = confirm(
            `สัญญานี้ออกใบแจ้งหนี้แล้ว ${details.invoices} ใบ\n${list}\n\n`
            + 'ระบบจะยกเลิกใบเดิมทั้งหมด แล้วสร้างงวดใหม่ตามเงื่อนไขใหม่ จากนั้นออกใบแจ้งหนี้ใหม่ได้ที่หน้าสัญญา ยืนยันหรือไม่',
          );
          if (ok) {
            this.update(id, body, true);
            return;
          }
        } else {
          this.toast.error(errorMessage(e));
        }
        this.saving.set(false);
      },
    });
  }
}

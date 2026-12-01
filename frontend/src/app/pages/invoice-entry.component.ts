import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { ApiService } from '../core/api.service';
import { invoicePrefix } from '../core/invoice-number';
import { ToastService } from '../core/toast.service';
import { errorMessage } from '../core/auth.interceptor';
import { Category, Contract, Hospital, Period, User } from '../core/models';
import { baht, todayIso } from '../core/format';
import { DateInputComponent } from '../core/date-input.component';

// หนึ่งแถวในตารางกรอก เหมือนหนึ่งแถวในฟอร์ม INV ของ Access
interface EntryRow {
  issueDate: string;
  invoiceNo: string;
  customerName: string;
  description: string;
  categoryCode: string;
  contractId: string | null;
  // งวดของสัญญาที่ใบนี้เรียกเก็บ ว่างได้ถ้าไม่ผูกงวด
  periodId: string | null;
  periodLabel: string;
  totalAmount: number | null;
  // อัตรา VAT หัก ณ ที่จ่าย และเครดิตเทอม ตั้งแยกได้ทีละใบ
  vatRate: number;
  whtRate: number;
  paymentTermDays: number;
  sellerId: string | null;
  note: string;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const round4 = (v: number) => Math.round(v * 10000) / 10000;

@Component({
  selector: 'app-invoice-entry',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, DateInputComponent],
  template: `
    <div class="page-head">
      <div>
        <a routerLink="/invoices" class="small">← กลับไปรายการใบแจ้งหนี้</a>
        <h1>บันทึกใบแจ้งหนี้</h1>
        <p>กรอกได้หลายใบต่อกัน เว้นเลขที่ว่างไว้ ระบบจะออกเลขให้เอง · กรอกยอดรวม VAT แล้วระบบแยกยอดก่อน VAT ให้</p>
      </div>
      <div class="row wrap">
        <button class="btn" (click)="addRow()">+ เพิ่มใบแจ้งหนี้</button>
        <button class="btn primary" (click)="save()" [disabled]="busy()">
          {{ busy() ? 'กำลังบันทึก…' : 'บันทึกทั้งหมด (' + rows.length + ' ใบ)' }}
        </button>
      </div>
    </div>

    <datalist id="customer-list">
      @for (h of hospitals(); track h.id) { <option [value]="h.name"></option> }
    </datalist>

    @for (r of rows; track $index; let i = $index) {
      <div class="card entry-card" [class.entry-error]="errorRow() === i">
        <div class="card-head">
          <h2>ใบที่ {{ i + 1 }}</h2>
          <div class="row" style="gap:6px">
            <button class="btn sm" (click)="duplicate(i)">คัดลอก</button>
            <button class="btn sm danger" (click)="removeRow(i)" [disabled]="rows.length === 1">ลบ</button>
          </div>
        </div>
        <div class="card-body">
          <div class="entry-grid">
            <div class="field">
              <label>วันที่</label>
              <app-date-input [(ngModel)]="r.issueDate" (ngModelChange)="refreshNumbers()" />
            </div>
            <div class="field">
              <label>เลขที่ IV</label>
              <input [value]="previewNo(r)" disabled title="ระบบรันเลขให้เอง ถ้ามีคนบันทึกก่อน เลขจะขยับเป็นเลขถัดไป" />
            </div>
            <div class="field span-2">
              <label>ชื่อลูกค้า</label>
              <input [(ngModel)]="r.customerName" list="customer-list" placeholder="พิมพ์เพื่อค้นหา"
                     (ngModelChange)="onCustomerChange(r)"
                     [class.invalid]="r.customerName && !hospitalIdOf(r)" />
            </div>

            <div class="field span-2">
              <label>รายละเอียดสินค้า</label>
              <input [(ngModel)]="r.description" placeholder="เช่น เช่า PACS ประจำเดือน ก.ย.69" />
            </div>
            <div class="field">
              <label>หมวดหมู่</label>
              <select [(ngModel)]="r.categoryCode">
                <option value="">—</option>
                @for (c of activeCategories(); track c.code) { <option [value]="c.code">{{ c.code }} · {{ c.name }}</option> }
              </select>
            </div>
            <div class="field">
              <label>ผู้ขาย</label>
              <select [(ngModel)]="r.sellerId">
                <option [ngValue]="null">—</option>
                @for (u of users(); track u.id) { <option [ngValue]="u.id">{{ u.fullName }}</option> }
              </select>
            </div>

            <div class="field span-2">
              <label>ชื่อสัญญา</label>
              <select [(ngModel)]="r.contractId" (ngModelChange)="onContractChange(r)" [disabled]="!hospitalIdOf(r)">
                <option [ngValue]="null">ไม่มีสัญญา</option>
                @for (c of contractsOf(r); track c.id) {
                  <option [ngValue]="c.id">{{ c.contractNo }}{{ c.title ? ' · ' + c.title : '' }}</option>
                }
              </select>
            </div>
            <div class="field">
              <label>งวดที่</label>
              @if (r.contractId) {
                <select [(ngModel)]="r.periodId" (ngModelChange)="onPeriodChange(r)" title="งวดของสัญญาที่ยังไม่ออกใบแจ้งหนี้">
                  <option [ngValue]="null">ไม่ผูกงวด</option>
                  @for (p of periodsOf(r); track p.id) {
                    <option [ngValue]="p.id">{{ periodText(p) }}</option>
                  }
                </select>
              } @else {
                <input [(ngModel)]="r.periodLabel" placeholder="9/26" />
              }
            </div>
            <div class="field">
              <label>เครดิตเทอม (วัน)</label>
              <input type="number" min="0" max="365" [(ngModel)]="r.paymentTermDays" [disabled]="!!r.contractId"
                     [title]="r.contractId ? 'ใบที่มีสัญญาใช้เครดิตเทอมของสัญญา' : ''" />
            </div>

            <div class="field">
              <label>Total with VAT</label>
              <input type="number" min="0" step="0.01" class="num" [(ngModel)]="r.totalAmount" />
              <div class="hint">ก่อน VAT {{ split(r).amount | number: '1.2-4' }} · VAT {{ split(r).vat | number: '1.2-4' }}</div>
            </div>
            <div class="field">
              <label>VAT (%)</label>
              <input type="number" min="0" max="100" step="0.01" [(ngModel)]="r.vatRate" />
            </div>
            <div class="field">
              <label>หัก ณ ที่จ่าย (%)</label>
              <input type="number" min="0" max="100" step="0.5" [(ngModel)]="r.whtRate" placeholder="0 = ไม่หัก" />
              <div class="hint">{{ r.whtRate > 0 ? 'หัก ' + (split(r).wht | number: '1.2-2') + ' บาท' : 'ไม่หัก' }}</div>
            </div>
            <div class="field">
              <label>หมายเหตุ</label>
              <input [(ngModel)]="r.note" />
            </div>
          </div>
        </div>
      </div>
    }

    <div class="card">
      <div class="card-body summary">
        <button class="btn" (click)="addRow()">+ เพิ่มใบแจ้งหนี้</button>
        <div class="summary-figures">
          <span>รวม {{ rows.length | number }} ใบ</span>
          <span>ก่อน VAT <b>{{ sum().amount | number: '1.2-4' }}</b></span>
          <span>VAT <b>{{ sum().vat | number: '1.2-4' }}</b></span>
          <span>หัก ณ ที่จ่าย <b>{{ sum().wht | number: '1.2-2' }}</b></span>
          <span class="grand">ยอดรวม <b>{{ baht(sum().total) }}</b></span>
        </div>
      </div>
      @if (saved().length) {
        <div class="card-foot small">บันทึกล่าสุด: <b class="mono">{{ saved().join(', ') }}</b></div>
      }
    </div>
  `,
  styles: [`
    .entry-card { margin-bottom: 14px; }
    .entry-card.entry-error { border-color: var(--red); box-shadow: 0 0 0 2px var(--red-soft); }
    .entry-card .card-head h2 { font-size: 15px; }
    .entry-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px 14px; }
    .entry-grid .span-2 { grid-column: span 2; }
    .entry-grid input.invalid { border-color: var(--red); background: var(--red-soft); }
    .hint { font-size: 12px; color: var(--muted); margin-top: 2px; font-variant-numeric: tabular-nums; }
    .summary { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
    .summary-figures { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 20px; font-size: 13px; color: var(--muted); }
    .summary-figures b { color: var(--ink); margin-left: 4px; font-variant-numeric: tabular-nums; }
    .summary-figures .grand { font-size: 15px; }
    .summary-figures .grand b { font-size: 18px; }
    @media (max-width: 899px) {
      .entry-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    @media (max-width: 559px) {
      .entry-grid { grid-template-columns: minmax(0, 1fr); }
      .entry-grid .span-2 { grid-column: auto; }
    }
  `],
})
export class InvoiceEntryComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private router = inject(Router);

  readonly hospitals = signal<Hospital[]>([]);
  readonly contracts = signal<Contract[]>([]);
  readonly categories = signal<Category[]>([]);
  readonly users = signal<User[]>([]);
  readonly activeCategories = computed(() => this.categories().filter((c) => c.isActive));
  readonly busy = signal(false);
  readonly errorRow = signal<number | null>(null);
  readonly saved = signal<string[]>([]);

  readonly baht = baht;
  rows: EntryRow[] = [this.blankRow()];

  private hospitalByName = new Map<string, Hospital>();
  // งวดของแต่ละสัญญา โหลดครั้งเดียวตอนเลือกสัญญา
  private readonly periodsByContract = signal<Record<string, Period[]>>({});

  // ยอดรวมท้ายตาราง คำนวณใหม่ทุกครั้งที่หน้าจออัปเดต
  sum() {
    return this.rows.reduce(
      (acc, r) => {
        const s = this.split(r);
        return { total: acc.total + s.total, amount: acc.amount + s.amount, vat: acc.vat + s.vat, wht: acc.wht + s.wht };
      },
      { total: 0, amount: 0, vat: 0, wht: 0 },
    );
  }

  constructor() {
    this.api.hospitals().subscribe((list) => {
      this.hospitals.set(list.filter((h) => h.isActive !== false));
      this.hospitalByName = new Map(list.map((h) => [h.name.trim(), h]));
    });
    this.api.contracts({ status: 'ACTIVE' }).subscribe((list) => this.contracts.set(list));
    this.api.categories().subscribe((list) => this.categories.set(list));
    this.api.users().subscribe((list) => this.users.set(list));
    this.refreshNumbers();
  }

  // เลขล่าสุดที่ใช้ไปแล้วของแต่ละเดือน ใช้คำนวณเลขที่แต่ละใบจะได้
  readonly lastSeq = signal<Record<string, number>>({});

  refreshNumbers() {
    const dates = [...new Set(this.rows.map((r) => r.issueDate || todayIso()))];
    this.api.nextInvoiceNumbers(dates).subscribe({
      next: (list) => this.lastSeq.set(Object.fromEntries(list.map((n) => [n.prefix, n.lastSeq]))),
      error: () => {},
    });
  }

  // เลขที่ใบนี้จะได้ นับต่อจากใบก่อนหน้าในหน้านี้ที่อยู่เดือนเดียวกัน ใบที่ไม่มีวันที่ใช้เดือนนี้
  previewNo(r: EntryRow): string {
    const prefix = invoicePrefix(r.issueDate || todayIso());
    const last = this.lastSeq()[prefix];
    if (last === undefined) return 'กำลังโหลดเลข…';
    const before = this.rows
      .slice(0, this.rows.indexOf(r))
      .filter((x) => invoicePrefix(x.issueDate || todayIso()) === prefix).length;
    return `${prefix}${String(last + before + 1).padStart(3, '0')}`;
  }

  private blankRow(from?: EntryRow): EntryRow {
    return {
      issueDate: from?.issueDate ?? todayIso(),
      invoiceNo: '',
      customerName: '',
      description: '',
      categoryCode: from?.categoryCode ?? '',
      contractId: null,
      periodId: null,
      periodLabel: '',
      totalAmount: null,
      vatRate: from && !from.contractId ? from.vatRate : 7,
      whtRate: from?.whtRate ?? 0,
      paymentTermDays: from && !from.contractId ? from.paymentTermDays : 30,
      sellerId: null,
      note: '',
    };
  }

  hospitalIdOf(r: EntryRow): string | null {
    return this.hospitalByName.get(r.customerName.trim())?.id ?? null;
  }

  contractsOf(r: EntryRow): Contract[] {
    const id = this.hospitalIdOf(r);
    return id ? this.contracts().filter((c) => c.hospitalId === id) : [];
  }

  // เลือกลูกค้าแล้ว ใส่ผู้ขายเป็นผู้แทนที่ดูแลลูกค้ารายนั้นให้ก่อน
  onCustomerChange(r: EntryRow) {
    const h = this.hospitalByName.get(r.customerName.trim());
    if (r.contractId && !this.contractsOf(r).some((c) => c.id === r.contractId)) r.contractId = null;
    if (h && !r.sellerId && h.repId) r.sellerId = h.repId;
  }

  // เลือกสัญญาแล้ว ใช้หมวดหมู่ของสัญญาถ้ายังไม่ได้เลือก และเลือกงวดแรกที่ยังไม่ออกใบแจ้งหนี้ให้
  onContractChange(r: EntryRow) {
    r.periodId = null;
    const c = this.contracts().find((x) => x.id === r.contractId);
    if (!c) return;
    r.vatRate = Number(c.vatRate);
    r.paymentTermDays = Number(c.paymentTermDays);
    if (c.categoryCode && !r.categoryCode) r.categoryCode = c.categoryCode;
    const pick = () => {
      const first = this.periodsOf(r)[0];
      if (first && r.contractId === c.id) {
        r.periodId = first.id;
        this.onPeriodChange(r);
      } else if (r.totalAmount === null && c.periodAmount) {
        r.totalAmount = round2(c.periodAmount * (1 + Number(c.vatRate) / 100));
      }
    };
    if (this.periodsByContract()[c.id]) {
      pick();
      return;
    }
    this.api.contract(c.id).subscribe((detail) => {
      this.periodsByContract.update((m) => ({ ...m, [c.id]: detail.periods }));
      pick();
    });
  }

  // งวดที่ยังไม่ออกใบแจ้งหนี้ และยังไม่ถูกเลือกในแถวอื่น
  periodsOf(r: EntryRow): Period[] {
    if (!r.contractId) return [];
    const used = new Set(this.rows.filter((x) => x !== r && x.periodId).map((x) => x.periodId));
    return (this.periodsByContract()[r.contractId] ?? []).filter((p) => !p.invoiceId && !used.has(p.id));
  }

  // ข้อความงวด เช่น งวด 3 · 10/26 คือเดือน 10 ปี 2026 แบบเดียวกับใน Access
  periodText(p: Period): string {
    return `งวด ${p.periodNo} · ${this.periodLabelOf(p)}`;
  }

  private periodLabelOf(p: Period): string {
    return `${Number(p.periodStart.slice(5, 7))}/${p.periodStart.slice(2, 4)}`;
  }

  // เลือกงวดแล้ว เติมงวดที่และยอดเงินของงวดนั้นให้
  onPeriodChange(r: EntryRow) {
    const p = (this.periodsByContract()[r.contractId ?? ''] ?? []).find((x) => x.id === r.periodId);
    if (!p) return;
    r.periodLabel = this.periodLabelOf(p);
    const c = this.contracts().find((x) => x.id === r.contractId);
    const amount = p.expectedAmount ?? c?.periodAmount ?? null;
    if (amount !== null && c) r.totalAmount = round2(amount * (1 + Number(c.vatRate) / 100));
  }

  // แยกยอดรวมเป็นยอดก่อน VAT และ VAT แบบเดียวกับที่ระบบคิดตอนบันทึก
  split(r: EntryRow) {
    const total = Number(r.totalAmount) || 0;
    // ยอดก่อน VAT และ VAT ทศนิยม 4 ตำแหน่งแบบเดียวกับที่ระบบคิดตอนบันทึก
    const amount = round4((total * 100) / (100 + (Number(r.vatRate) || 0)));
    const vat = round4(total - amount);
    const wht = round2((amount * (Number(r.whtRate) || 0)) / 100);
    return { total, amount, vat, wht };
  }

  addRow() {
    this.rows = [...this.rows, this.blankRow(this.rows[this.rows.length - 1])];
    this.refreshNumbers();
  }

  // คัดลอกแถว งวดของสัญญาเลือกซ้ำไม่ได้ จึงไม่คัดลอกงวดไปด้วย
  duplicate(index: number) {
    const copy = { ...this.rows[index], invoiceNo: '', periodId: null };
    this.rows = [...this.rows.slice(0, index + 1), copy, ...this.rows.slice(index + 1)];
  }

  removeRow(index: number) {
    this.rows = this.rows.filter((_, i) => i !== index);
  }

  save() {
    if (this.busy()) return;
    this.errorRow.set(null);
    // ตัดแถวที่ว่างทั้งแถวทิ้ง
    const filled = this.rows.filter((r) => r.customerName.trim() || r.totalAmount || r.description.trim());
    if (!filled.length) {
      this.toast.error('ยังไม่มีรายการที่จะบันทึก');
      return;
    }
    for (const r of filled) {
      const problem = !this.hospitalIdOf(r)
        ? 'ไม่พบชื่อลูกค้านี้ในระบบ ให้เลือกจากรายการ หรือเพิ่มที่หน้าโรงพยาบาลก่อน'
        : !r.totalAmount || r.totalAmount <= 0
          ? 'กรุณากรอกยอดรวม'
          : '';
      if (problem) {
        this.errorRow.set(this.rows.indexOf(r));
        this.toast.error(`ใบที่ ${this.rows.indexOf(r) + 1}: ${problem}`);
        return;
      }
    }
    this.submit(filled);
  }

  private submit(filled: EntryRow[]) {
    const body = filled.map((r) => ({
      issueDate: r.issueDate || null,
      hospitalId: this.hospitalIdOf(r),
      contractId: r.contractId,
      periodId: r.contractId ? r.periodId : null,
      description: r.description.trim() || null,
      categoryCode: r.categoryCode || null,
      periodLabel: r.periodLabel.trim() || null,
      totalAmount: Number(r.totalAmount),
      vatRate: Number(r.vatRate) || 0,
      whtRate: Number(r.whtRate) || 0,
      sellerId: r.sellerId,
      paymentTermDays: r.contractId ? null : Number(r.paymentTermDays) || 0,
      note: r.note.trim() || null,
    }));
    this.busy.set(true);
    this.api.createInvoicesBulk(body).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: (created) => {
        this.toast.success(`บันทึกใบแจ้งหนี้แล้ว ${created.length} ใบ`);
        this.saved.set(created.map((c) => c.invoiceNo));
        this.rows = [this.blankRow(this.rows[this.rows.length - 1])];
        this.refreshNumbers();
        // งวดที่เพิ่งออกใบไปแล้ว ต้องโหลดใหม่ จะได้ไม่ให้เลือกซ้ำ
        this.periodsByContract.set({});
        if (created.length === 1) this.router.navigate(['/invoices', created[0].id]);
      },
      error: (e) => {
        let msg = errorMessage(e);
        // ข้อความจากระบบขึ้นต้นด้วยเลขแถว ใช้ชี้ใบที่ผิด และแปลงเป็นเลขใบบนหน้าจอ
        const match = /^แถวที่ (\d+)/.exec(msg);
        if (match) {
          const index = this.rows.indexOf(filled[Number(match[1]) - 1]);
          this.errorRow.set(index);
          msg = msg.replace(match[0], `ใบที่ ${index + 1}`);
        }
        this.toast.error(msg);
      },
    });
  }
}

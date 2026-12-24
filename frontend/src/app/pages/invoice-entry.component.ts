import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { ApiService } from '../core/api.service';
import { ToastService } from '../core/toast.service';
import { errorMessage } from '../core/auth.interceptor';
import { Category, Contract, ContractDetail, Hospital, Period, ProductItem, User } from '../core/models';
import { baht, todayIso, round2, round4, withVat } from '../core/format';
import { DateInputComponent } from '../core/date-input.component';
import { ActiveSwitchComponent } from '../core/ui.components';
import { ItemRow, ItemRowsComponent, blankItem, filledItems, hasUnnamedItem, itemsTotal, toItemRows, withOldAmount } from '../core/item-rows.component';
import { SuggestGroup, SuggestInputComponent } from '../core/suggest-input.component';

// หนึ่งแถวในตารางกรอก เหมือนหนึ่งแถวในฟอร์ม INV ของ Access
interface EntryRow {
  issueDate: string;
  invoiceNo: string;
  customerName: string;
  items: ItemRow[];
  contractId: string | null;
  // งวดของสัญญาที่ใบนี้เรียกเก็บ ว่างได้ถ้าไม่ผูกงวด
  periodId: string | null;
  periodLabel: string;
  // ราคาในรายการเป็นราคารวม VAT หรือก่อน VAT
  includesVat: boolean;
  // อัตรา VAT ใช้ตามสัญญา ถ้าไม่มีสัญญาใช้ 7 ส่วนหัก ณ ที่จ่ายและเครดิตเทอมตั้งได้ทีละใบ
  vatRate: number;
  whtRate: number;
  paymentTermDays: number;
  sellerId: string | null;
  note: string;
  // หมวดหมู่สินค้า ใช้เมื่อไม่ผูกสัญญาหรือสัญญายังไม่มีหมวด
  pickedGroup: string;
}

@Component({
  selector: 'app-invoice-entry',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, DateInputComponent, ActiveSwitchComponent, SuggestInputComponent, ItemRowsComponent],
  template: `
    <div class="page-head">
      <div>
        <a routerLink="/invoices" class="small">← กลับไปรายการใบแจ้งหนี้</a>
        <h1>บันทึกใบแจ้งหนี้</h1>
        <p>กรอกได้หลายใบต่อกัน พิมพ์เลขที่ IV เอง ห้ามซ้ำกับใบอื่น · เปิดสวิตช์ถ้าราคาที่กรอกรวม VAT แล้ว ปิดถ้ายังไม่รวม</p>
      </div>
      <div class="row wrap">
        <button class="btn" (click)="addRow()">+ เพิ่มใบแจ้งหนี้</button>
        <button class="btn primary" (click)="save()" [disabled]="busy()">
          {{ busy() ? 'กำลังบันทึก…' : 'บันทึกทั้งหมด (' + rows.length + ' ใบ)' }}
        </button>
      </div>
    </div>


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
              <app-date-input noFuture [(ngModel)]="r.issueDate" />
            </div>
            <div class="field">
              <label>เลขที่ IV *</label>
              <input [(ngModel)]="r.invoiceNo" maxlength="60" placeholder="พิมพ์เลขที่ใบแจ้งหนี้" />
            </div>
            <div class="field span-2">
              <label>ชื่อลูกค้า</label>
              <app-suggest-input [(value)]="r.customerName" (valueChange)="onCustomerChange(r)" [groups]="customerGroups()"
                                 placeholder="พิมพ์เพื่อค้นหา" [class.invalid]="r.customerName && !hospitalIdOf(r)" />
            </div>

            <div class="span-all">
              <app-item-rows [(rows)]="r.items" [productItems]="productItems()" label="รายละเอียดสินค้า *" />
              <div class="hint" style="text-align:right">
                ก่อน VAT {{ split(r).amount | number: '1.2-4' }} · VAT {{ split(r).vat | number: '1.2-4' }} · รวม {{ split(r).total | number: '1.2-2' }}
              </div>
            </div>
            <div class="field span-2">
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
            @if (needsGroup(r)) {
              <div class="field span-2">
                <label>หมวดหมู่สินค้า *</label>
                <select [(ngModel)]="r.pickedGroup" [class.invalid]="errorRow() === i && !r.pickedGroup">
                  <option value="" disabled hidden>— เลือกหมวดหมู่ —</option>
                  @for (g of pickableGroups(); track g.code) { <option [value]="g.code">{{ g.code }} · {{ g.name }}</option> }
                </select>
              </div>
            }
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

            <div class="field vat-switch">
              <label aria-hidden="true">&nbsp;</label>
              <app-active-switch [(on)]="r.includesVat" [label]="'รวม VAT ' + (r.vatRate || 0) + '%'" />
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
    .entry-grid .span-all { grid-column: 1 / -1; }
    .entry-grid input.invalid, .entry-grid select.invalid { border-color: var(--red); background: var(--red-soft); }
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
  // สินค้าจากหน้าหมวดหมู่สินค้า เป็นตัวเลือกช่องรายละเอียดสินค้า
  // เลือกแล้วไม่ได้ตั้งหมวดให้ใบ หมวดเลือกเองหรือใช้ของสัญญา
  readonly productItems = signal<ProductItem[]>([]);
  private toast = inject(ToastService);
  private router = inject(Router);

  readonly hospitals = signal<Hospital[]>([]);
  // ชื่อลูกค้าที่ใช้งานอยู่ เป็นตัวเลือกช่องชื่อลูกค้า
  readonly customerGroups = signal<SuggestGroup[]>([]);
  // หมวดที่เลือกให้ใบได้ ไม่รวมโคราชเพราะระบบดูจากชื่อโรงพยาบาลเอง
  readonly pickableGroups = signal<Category[]>([]);
  readonly contracts = signal<Contract[]>([]);
  readonly users = signal<User[]>([]);
  readonly busy = signal(false);
  readonly errorRow = signal<number | null>(null);
  readonly saved = signal<string[]>([]);

  readonly baht = baht;
  rows: EntryRow[] = [this.blankRow()];

  private hospitalByName = new Map<string, Hospital>();
  // ลูกค้าล่าสุดของแต่ละแถว ใช้ดูว่าเปลี่ยนลูกค้าจริงหรือไม่
  private readonly rowHospital = new WeakMap<EntryRow, string | null>();
  // งวดและรายการของแต่ละสัญญา โหลดครั้งเดียวตอนเลือกสัญญา
  private readonly contractDetails = signal<Record<string, ContractDetail>>({});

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
      this.customerGroups.set([{ group: '', options: this.hospitals().map((h) => ({ label: h.name })) }]);
      this.hospitalByName = new Map(list.map((h) => [h.name.trim(), h]));
    });
    this.api.contracts({ status: 'ACTIVE' }).subscribe((list) => this.contracts.set(list));
    this.api.users().subscribe((list) => this.users.set(list));
    this.api.productItems().subscribe((list) => this.productItems.set(list));
    this.api.pickableCategories().subscribe((list) => this.pickableGroups.set(list));
  }

  private blankRow(from?: EntryRow): EntryRow {
    return {
      issueDate: from?.issueDate ?? todayIso(),
      invoiceNo: '',
      customerName: '',
      items: [blankItem()],
      contractId: null,
      periodId: null,
      periodLabel: '',
      includesVat: from && !from.contractId ? from.includesVat : false,
      vatRate: 7,
      whtRate: from && !from.contractId ? from.whtRate : 0,
      paymentTermDays: from && !from.contractId ? from.paymentTermDays : 30,
      sellerId: null,
      note: '',
      pickedGroup: '',
    };
  }

  // ไม่ผูกสัญญา หรือสัญญายังไม่มีหมวด ต้องเลือกหมวดในใบ
  needsGroup(r: EntryRow): boolean {
    if (!r.contractId) return true;
    return !this.contracts().find((c) => c.id === r.contractId)?.pickedGroup;
  }

  hospitalIdOf(r: EntryRow): string | null {
    return this.hospitalByName.get(r.customerName.trim())?.id ?? null;
  }

  contractsOf(r: EntryRow): Contract[] {
    const id = this.hospitalIdOf(r);
    return id ? this.contracts().filter((c) => c.hospitalId === id) : [];
  }

  // เปลี่ยนลูกค้าแล้ว ล้างสัญญาที่เป็นของลูกค้าเดิม และใช้ผู้แทนของลูกค้าใหม่เป็นผู้ขาย
  onCustomerChange(r: EntryRow) {
    const h = this.hospitalByName.get(r.customerName.trim());
    const hospitalId = h?.id ?? null;
    if (this.rowHospital.get(r) === hospitalId) return;
    this.rowHospital.set(r, hospitalId);
    if (r.contractId && !this.contractsOf(r).some((c) => c.id === r.contractId)) {
      r.contractId = null;
      this.resetContractValues(r, null);
    }
    if (h) r.sellerId = h.repId ?? null;
  }

  // ล้างค่าที่มาจากสัญญาเดิม ทั้งรายการ งวด VAT หัก ณ ที่จ่าย และเครดิตเทอม
  private resetContractValues(r: EntryRow, c: Contract | null) {
    r.periodId = null;
    r.periodLabel = '';
    r.includesVat = c?.priceIncludesVat ?? false;
    if (!c) r.items = [blankItem()];
    r.vatRate = c ? Number(c.vatRate) : 7;
    r.whtRate = c ? Number(c.whtRate) : 0;
    r.paymentTermDays = c ? Number(c.paymentTermDays) : 30;
  }

  // เลือกสัญญาแล้ว ดึงรายการพร้อมราคาของสัญญามาใส่ และเลือกงวดแรกที่ยังไม่ออกใบแจ้งหนี้ให้
  onContractChange(r: EntryRow) {
    const c = this.contracts().find((x) => x.id === r.contractId) ?? null;
    this.resetContractValues(r, c);
    if (!c) return;
    const pick = () => {
      // ระหว่างรอโหลดงวด ผู้ใช้อาจเปลี่ยนสัญญาไปแล้ว ไม่ต้องเติมค่าของสัญญาเก่า
      if (r.contractId !== c.id) return;
      r.items = this.contractItems(this.contractDetails()[c.id], r.items);
      const first = this.periodsOf(r)[0];
      if (first) {
        r.periodId = first.id;
        this.onPeriodChange(r);
      }
    };

    if (this.contractDetails()[c.id]) {
      pick();
      return;
    }
    this.api.contract(c.id).subscribe((detail) => {
      this.contractDetails.update((m) => ({ ...m, [c.id]: detail }));
      pick();
    });
  }

  // งวดที่ยังไม่ออกใบแจ้งหนี้ และยังไม่ถูกเลือกในแถวอื่น
  periodsOf(r: EntryRow): Period[] {
    if (!r.contractId) return [];
    const used = new Set(this.rows.filter((x) => x !== r && x.periodId).map((x) => x.periodId));
    return (this.contractDetails()[r.contractId]?.periods ?? []).filter((p) => !p.invoiceId && !used.has(p.id));
  }

  // ข้อความงวด เช่น งวด 3 · 10/26 คือเดือน 10 ปี 2026 แบบเดียวกับใน Access
  periodText(p: Period): string {
    return `งวด ${p.periodNo} · ${this.periodLabelOf(p)}`;
  }

  private periodLabelOf(p: Period): string {
    return `${Number(p.periodStart.slice(5, 7))}/${p.periodStart.slice(2, 4)}`;
  }

  // เลือกงวดแล้ว เติมงวดที่ให้
  onPeriodChange(r: EntryRow) {
    const p = (this.contractDetails()[r.contractId ?? '']?.periods ?? []).find((x) => x.id === r.periodId);
    if (p) r.periodLabel = this.periodLabelOf(p);
  }

  // รายการของสัญญาพร้อมราคา สัญญาที่ยังไม่มีรายการใช้ที่กรอกไว้แล้ว
  // สัญญาจ่ายตามใช้ให้ราคาต่อหน่วยมา แล้วกรอกจำนวนที่ใช้เอง
  private contractItems(c: ContractDetail, typed: ItemRow[]): ItemRow[] {
    const shown = (net: number | null) => (net === null ? 0 : c.priceIncludesVat ? withVat(net, c.vatRate) : Number(net));
    const name = c.title || c.equipment[0]?.name || 'ค่าเช่า';
    if (c.pricingMode === 'PAY_PER_USE') return [{ ...blankItem(), name, unitPrice: shown(c.unitPrice) }];
    const saved = c.equipment.length ? toItemRows(c.equipment) : filledItems(typed);
    const rows = c.contractType === 'HIRE' ? saved : withOldAmount(saved, shown(c.periodAmount), name);
    return rows.length ? rows : [{ ...blankItem(), name }];
  }

  // แยกยอดที่กรอกเป็นยอดก่อน VAT และ VAT แบบเดียวกับที่ระบบคิดตอนบันทึก
  split(r: EntryRow) {
    const entered = itemsTotal(r.items);
    const total = r.includesVat ? entered : withVat(entered, r.vatRate);
    // ยอดก่อน VAT และ VAT ทศนิยม 4 ตำแหน่งแบบเดียวกับที่ระบบคิดตอนบันทึก
    const amount = r.includesVat ? round4((total * 100) / (100 + (Number(r.vatRate) || 0))) : entered;
    const vat = round4(total - amount);
    const wht = round2((amount * (Number(r.whtRate) || 0)) / 100);
    return { total, amount, vat, wht };
  }

  addRow() {
    this.rows = [...this.rows, this.blankRow(this.rows[this.rows.length - 1])];
  }

  // คัดลอกแถว งวดของสัญญาเลือกซ้ำไม่ได้ จึงไม่คัดลอกงวดไปด้วย
  duplicate(index: number) {
    const source = this.rows[index];
    const copy = { ...source, items: source.items.map((e) => ({ ...e })), invoiceNo: '', periodId: null };
    this.rows = [...this.rows.slice(0, index + 1), copy, ...this.rows.slice(index + 1)];
  }

  removeRow(index: number) {
    this.rows = this.rows.filter((_, i) => i !== index);
  }

  save() {
    if (this.busy()) return;
    this.errorRow.set(null);
    // ตัดแถวที่ว่างทั้งแถวทิ้ง
    const filled = this.rows.filter((r) => r.invoiceNo.trim() || r.customerName.trim() || filledItems(r.items).length || hasUnnamedItem(r.items));
    if (!filled.length) {
      this.toast.error('ยังไม่มีรายการที่จะบันทึก');
      return;
    }
    for (const r of filled) {
      const problem = !r.invoiceNo.trim()
        ? 'กรุณากรอกเลขที่ IV'
        : filled.some((x) => x !== r && x.invoiceNo.trim() === r.invoiceNo.trim())
        ? 'เลขที่ IV ซ้ำกับใบอื่นในหน้านี้'
        : !this.hospitalIdOf(r)
        ? 'ไม่พบชื่อลูกค้านี้ในระบบ ให้เลือกจากรายการ หรือเพิ่มที่หน้าโรงพยาบาลก่อน'
        : hasUnnamedItem(r.items)
          ? 'กรุณากรอกชื่อรายการให้ครบ'
          : itemsTotal(r.items) <= 0
          ? 'กรุณาใส่ราคาอย่างน้อย 1 รายการ'
          : this.needsGroup(r) && !r.pickedGroup
            ? 'กรุณาเลือกหมวดหมู่สินค้า'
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
      invoiceNo: r.invoiceNo.trim(),
      issueDate: r.issueDate || null,
      hospitalId: this.hospitalIdOf(r),
      contractId: r.contractId,
      periodId: r.contractId ? r.periodId : null,
      items: filledItems(r.items),
      periodLabel: r.periodLabel.trim() || null,
      priceIncludesVat: r.includesVat,
      vatRate: Number(r.vatRate) || 0,
      whtRate: Number(r.whtRate) || 0,
      sellerId: r.sellerId,
      pickedGroup: this.needsGroup(r) ? r.pickedGroup : null,
      paymentTermDays: r.contractId ? null : Number(r.paymentTermDays) || 0,
      note: r.note.trim() || null,
    }));
    this.busy.set(true);
    this.api.createInvoicesBulk(body).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: (created) => {
        this.toast.success(`บันทึกใบแจ้งหนี้แล้ว ${created.length} ใบ`);
        this.saved.set(created.map((c) => c.invoiceNo));
        this.rows = [this.blankRow(this.rows[this.rows.length - 1])];
        // งวดที่เพิ่งออกใบไปแล้ว ต้องโหลดใหม่ จะได้ไม่ให้เลือกซ้ำ
        this.contractDetails.set({});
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

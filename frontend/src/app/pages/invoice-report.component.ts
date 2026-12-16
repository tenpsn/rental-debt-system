import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { Category, DealKey, LedgerRow, User } from '../core/models';
import { DealTabsComponent } from '../core/deal-tabs.component';
import { MonthRangeComponent } from '../core/month-input.component';
import { Pager, PagerComponent } from '../core/pager.component';
import { EXCEL_DATE, EXCEL_MONEY, EXCEL_MONEY4, ExcelColumn, addTableSheet, excelDate, exportWorkbook } from '../core/excel';
import { PAYMENT_STATE_LABEL, dayNumber, labelOf, monthRangeLabel, monthRangeParams, thaiDate, thaiDateShort, todayIso } from '../core/format';
import { ListLoader, debounce, createPrinter } from '../core/page-helpers';
import { AreaFilterComponent, RepProvinceFilter } from '../core/rep-province-filter';
import { SortHeaderComponent } from '../core/sort-header.component';
import { TableSort } from '../core/table-sort';
import { TableStateComponent } from '../core/ui.components';

type MoneyField = 'amount' | 'vatAmount' | 'totalAmount' | 'whtAmount' | 'receivedAmount' | 'outstandingAmount';
type SortKey = 'issueDay' | MoneyField;

// คอลัมน์ของรายงาน ใช้รายการเดียวกันทั้งบนจอ ตอนพิมพ์ และไฟล์ Excel
// เพิ่มหรือแก้คอลัมน์ที่รายการ COLUMNS ด้านล่างที่เดียว
interface LedgerColumn extends ExcelColumn<LedgerRow> {
  key: string;
  // ช่องที่กดเรียงได้
  sort?: SortKey;
  // ช่องจำนวนเงิน มียอดรวมทั้งสิ้น
  money?: MoneyField;
  // บนจอแสดงใต้รายละเอียดแทน ตารางจะได้ไม่กว้างเกินไป
  excelOnly?: boolean;
}

const moneyColumn = (field: MoneyField, label: string, format = EXCEL_MONEY): LedgerColumn => ({
  key: field, label, sort: field, money: field, format, sum: true, value: (r) => r[field],
});

const stateLabel = (state: string) => labelOf(PAYMENT_STATE_LABEL, state);

const COLUMNS: LedgerColumn[] = [
  { key: 'date', label: 'วันที่', sort: 'issueDay', format: EXCEL_DATE, value: (r) => excelDate(r.issueDate) },
  { key: 'no', label: 'เลขที่ IV', value: (r) => r.invoiceNo },
  { key: 'customer', label: 'ชื่อลูกค้า', value: (r) => r.hospitalName },
  { key: 'desc', label: 'รายละเอียดสินค้า', value: (r) => r.description || '' },
  { key: 'period', label: 'งวดที่', excelOnly: true, value: (r) => r.periodLabel || '' },
  // ยอดก่อน VAT และ VAT แสดงทศนิยมได้ถึง 4 ตำแหน่งเหมือน Access
  moneyColumn('amount', 'ก่อน VAT', EXCEL_MONEY4),
  moneyColumn('vatAmount', 'VAT 7%', EXCEL_MONEY4),
  moneyColumn('totalAmount', 'ยอดรวม'),
  moneyColumn('whtAmount', 'หัก ณ ที่จ่าย'),
  moneyColumn('receivedAmount', 'รับชำระแล้ว'),
  moneyColumn('outstandingAmount', 'คงค้าง'),
  { key: 'state', label: 'สถานะ', value: (r) => stateLabel(r.paymentState) },
  { key: 'note', label: 'หมายเหตุ', excelOnly: true, value: (r) => r.note || '' },
];

@Component({
  selector: 'app-invoice-report',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, MonthRangeComponent, PagerComponent, AreaFilterComponent, SortHeaderComponent, TableStateComponent, DealTabsComponent],
  template: `
    <div class="page-head no-print">
      <div>
        <div class="row wrap" style="gap:12px">
          <h1>รายงานใบแจ้งหนี้</h1>
          <app-deal-tabs [(value)]="dealTab" (valueChange)="load()" />
        </div>
        <p>รายการใบแจ้งหนี้ตามเงื่อนไขที่เลือก พร้อมยอดรวมทั้งสิ้น พิมพ์และส่งออก Excel ได้</p>
      </div>
      <div class="row wrap">
        <button class="btn" (click)="exportExcel()" [disabled]="!rows().length || exporting()">
          {{ exporting() ? 'กำลังสร้างไฟล์…' : 'ส่งออก Excel' }}
        </button>
        <button class="btn primary" (click)="print()" [disabled]="!rows().length">พิมพ์</button>
      </div>
    </div>

    <div class="card no-print" style="margin-bottom:14px">
      <div class="card-body">
        <div class="filters filters-grid" [style.--filter-cols]="auth.isRep() ? 5 : 4">
          <div class="field">
            <label>ค้นหา</label>
            <input [(ngModel)]="search" (ngModelChange)="debouncedLoad()" placeholder="โรงพยาบาล / เลขที่ IV / สินค้า / สัญญา" />
          </div>
          <app-area-filter [area]="area" (changed)="load()" />
          <div class="field">
            <label>หมวดหมู่</label>
            <select [(ngModel)]="category" (ngModelChange)="load()">
              <option value="">ทั้งหมด</option>
              @for (c of categories(); track c.code) {
                <option [value]="c.code">{{ c.code }} · {{ c.name }}</option>
                <option [value]="'NOT:' + c.code">ทุกหมวดยกเว้น {{ c.code }}</option>
              }
            </select>
          </div>
          <div class="field">
            <label>สถานะการชำระ</label>
            <select [(ngModel)]="paid" (ngModelChange)="load()">
              <option value="">ทั้งหมด</option>
              <option value="unpaid">ยังไม่ชำระครบ</option>
              <option value="paid">ชำระครบ</option>
            </select>
          </div>
          <app-month-range [(from)]="monthFrom" [(to)]="monthTo" (changed)="load()" />
        </div>
      </div>
    </div>

    <div class="card report-sheet">
      <div class="card-head">
        <div>
          <h2>{{ title }}</h2>
          <div class="small muted">{{ rangeLabel() }} · {{ rows().length | number }} รายการ · พิมพ์ {{ thaiDate(today) }}</div>
          @if (filterLabel()) { <div class="small muted">{{ filterLabel() }}</div> }
        </div>
      </div>
      <div class="table-wrap">
        <table class="ledger">
          <thead>
            <tr>
              @for (c of columns; track c.key) {
                @if (c.sort; as key) {
                  <th [class.num]="c.money" [attr.data-col]="c.key" [appSort]="key" [sort]="sort" (sorted)="pager.reset()">{{ c.label }}</th>
                } @else {
                  <th [attr.data-col]="c.key">{{ c.label }}</th>
                }
              }
            </tr>
          </thead>
          <tbody>
            @if (list.loading() || list.error()) {
              <tr app-table-state [cols]="columns.length" [loading]="list.loading()" [error]="list.error()"></tr>
            } @else {
              <!-- แถวรวมทั้งสิ้นอยู่บนสุดทุกหน้าของตาราง -->
              @if (rows().length) {
                <tr class="grand">
                  @for (c of columns; track c.key; let first = $first) {
                    @if (c.money; as field) { <td class="num">{{ grand()[field] | number: digits(c) }}</td> }
                    @else { <td>{{ first ? 'รวมทั้งสิ้น' : '' }}</td> }
                  }
                </tr>
              }
              @for (r of shownRows(); track r.id) {
                <tr>
                  @for (c of columns; track c.key) {
                    @switch (c.key) {
                      @case ('date') { <td class="small nowrap">{{ thaiDateShort(r.issueDate) }}</td> }
                      @case ('no') { <td class="mono small nowrap"><a [routerLink]="['/invoices', r.id]">{{ r.invoiceNo }}</a></td> }
                      @case ('customer') { <td class="small">{{ r.hospitalName }}</td> }
                      @case ('desc') { <td class="small">{{ r.description || '—' }}@if (subText(r); as sub) {<div class="small muted">{{ sub }}</div>}</td> }
                      @case ('state') { <td class="small nowrap">{{ stateLabel(r.paymentState) }}</td> }
                      @case ('whtAmount') { <td class="num small">{{ r.whtAmount ? (r.whtAmount | number: '1.2-2') : '—' }}</td> }
                      @default { <td class="num small">{{ r[c.money!] | number: digits(c) }}</td> }
                    }
                  }
                </tr>
              } @empty {
                <tr app-table-state [cols]="columns.length" empty="ไม่พบใบแจ้งหนี้ตามเงื่อนไข"></tr>
              }
            }
          </tbody>
        </table>
      </div>
      @if (!printing()) {
        <div class="no-print"><app-pager [pager]="pager" /></div>
      }
    </div>
  `,
  styles: [`
    .ledger .nowrap { white-space: nowrap; }
    .ledger th, .ledger td { padding-left: 7px; padding-right: 7px; }
    .ledger th[data-col='customer'] { min-width: 150px; }
    .ledger th[data-col='desc'] { min-width: 170px; }
    .ledger tr.grand td { font-weight: 700; background: var(--brand-soft); border-bottom: 2px solid var(--line); white-space: nowrap; }

    /* พิมพ์รายงานนี้เป็นกระดาษ A4 แนวนอนเสมอ ขอบกระดาษแคบ ใช้เฉพาะหน้านี้ */
    @page { size: A4 landscape; margin: 5mm; }

    /* ตอนพิมพ์ให้แถวเตี้ยลง ข้อมูลในตารางขนาด 8 pt */
    /* ข้อความยาวตัดขึ้นบรรทัดใหม่ได้ ตารางจะไม่ล้นกระดาษ */
    @media print {
      .report-sheet .card-head { padding: 0 0 6px; border-bottom: none; }
      .report-sheet h2 { font-size: 13pt; }
      .ledger { font-size: 8pt; }
      .ledger thead th { padding: 4px 5px; font-size: 7.5pt; letter-spacing: 0; white-space: normal; }
      .ledger tbody td { padding: 2px 5px; line-height: 1.3; overflow-wrap: anywhere; }
      .ledger .small { font-size: 8pt; }
      /* คอลัมน์ข้อความยาวให้กว้างกว่าคอลัมน์ตัวเลข แถวจะได้ไม่สูงเกินไป */
      .ledger th[data-col='customer'] { width: 17%; min-width: 0; }
      .ledger th[data-col='desc'] { width: 28%; min-width: 0; }
      .ledger thead th[data-col='whtAmount'] { white-space: nowrap; }
    }
  `],
})
export class InvoiceReportComponent {
  private api = inject(ApiService);
  readonly auth = inject(AuthService);

  readonly rows = signal<LedgerRow[]>([]);
  readonly categories = signal<Category[]>([]);
  readonly reps = toSignal(this.api.reps(), { initialValue: [] as User[] });
  readonly area = new RepProvinceFilter();
  readonly list = new ListLoader();
  readonly columns = COLUMNS.filter((c) => !c.excelOnly);
  readonly title = 'รายงานใบแจ้งหนี้';
  // เริ่มต้นเรียงจากใบที่ออกล่าสุด
  readonly sort = new TableSort<SortKey>('issueDay');

  readonly stateLabel = stateLabel;
  readonly thaiDate = thaiDate;
  readonly thaiDateShort = thaiDateShort;
  readonly today = todayIso();

  // เริ่มต้นไม่เลือกเดือน แสดงข้อมูลทั้งหมดเหมือนหน้าอื่น
  monthFrom = '';
  monthTo = '';
  category = '';
  dealTab: DealKey = 'all';
  paid = '';
  search = '';
  // รอพิมพ์เสร็จก่อนค่อยค้นหา
  readonly debouncedLoad = debounce(() => this.load());

  readonly sortedRows = computed(() => this.sort.apply(
    this.rows().map((r) => ({ ...r, issueDay: dayNumber(r.issueDate) })),
  ));
  readonly pager = new Pager(this.sortedRows, 10, () => this.list);
  // ตอนสั่งพิมพ์ให้แสดงทุกแถว ไม่แบ่งหน้า
  readonly printing = signal(false);
  readonly shownRows = computed(() => (this.printing() ? this.pager.allRows() : this.pager.rows()));

  // ยอดรวมทั้งสิ้นของแต่ละช่องจำนวนเงิน
  readonly grand = computed(() => {
    const totals = {} as Record<MoneyField, number>;
    for (const { money } of COLUMNS) {
      if (money) totals[money] = this.rows().reduce((sum, r) => sum + r[money], 0);
    }
    return totals;
  });

  constructor() {
    this.api.categories().subscribe((c) => this.categories.set(c));
    this.load();
  }

  digits(c: LedgerColumn) {
    return c.format === EXCEL_MONEY4 ? '1.2-4' : '1.2-2';
  }
  // งวดและหมายเหตุ ตัวไหนไม่มีไม่ต้องใส่
  subText(r: LedgerRow) {
    return [r.periodLabel ? `งวด ${r.periodLabel}` : '', r.note].filter(Boolean).join(' · ');
  }

  rangeLabel() {
    return monthRangeLabel(this.monthFrom, this.monthTo, 'ทุกเดือน');
  }

  // สรุปตัวกรองที่เลือกไว้เป็นข้อความเดียว ตัวไหนไม่ได้เลือกไม่ต้องใส่
  filterLabel() {
    const parts = this.area.labels(this.reps());
    if (this.dealTab !== 'all') parts.push(`ประเภท: ${this.dealTab === 'rent' ? 'เช่า' : 'ขาย'}`);
    if (this.category) {
      const name = (code: string) => {
        const c = this.categories().find((x) => x.code === code);
        return c ? `${c.code} ${c.name}` : code;
      };
      if (this.category.startsWith('NOT:')) parts.push(`หมวดหมู่: ทุกหมวดยกเว้น ${name(this.category.slice(4))}`);
      else parts.push(`หมวดหมู่: ${name(this.category)}`);
    }
    if (this.paid) parts.push(`สถานะการชำระ: ${this.paid === 'unpaid' ? 'ยังไม่ชำระครบ' : 'ชำระครบ'}`);
    if (this.search.trim()) parts.push(`ค้นหา: ${this.search.trim()}`);
    return parts.join(' · ');
  }

  load() {
    const request = this.api.invoiceLedger({
      ...monthRangeParams(this.monthFrom, this.monthTo),
      category: this.category,
      deal: this.dealTab,
      paid: this.paid,
      rep_id: this.area.repId(),
      province: this.area.province(),
      search: this.search,
    });
    this.list.run(request, (rows) => {
      this.rows.set(rows);
      this.pager.reset();
    });
  }

  // แสดงทุกแถวก่อนพิมพ์ พิมพ์เสร็จแล้วกลับไปแบ่งหน้าเหมือนเดิม
  readonly print = createPrinter(this.printing);

  readonly exporting = signal(false);

  // ส่งออกเป็นไฟล์ Excel หน้าตาเหมือนรายงานบนจอ มียอดรวมทั้งสิ้นบนสุดของตาราง
  exportExcel() {
    const subtitle = `${this.rangeLabel()} · ${this.rows().length} รายการ · พิมพ์ ${thaiDate(this.today)}`;
    return exportWorkbook(this.exporting, `invoice-report-${this.today}.xlsx`, (book) => {
      addTableSheet(book, 'รายงาน', this.title, subtitle, COLUMNS, this.sortedRows(), { totalFirst: true, note: this.filterLabel() });
    });
  }
}

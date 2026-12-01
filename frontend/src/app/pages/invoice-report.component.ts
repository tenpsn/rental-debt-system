import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { ApiService } from '../core/api.service';
import { SearchSelectComponent, toHospitalOptions } from '../core/search-select.component';
import { AuthService } from '../core/auth.service';
import { errorMessage } from '../core/auth.interceptor';
import { Category, Hospital, LedgerRow } from '../core/models';
import { MonthInputComponent } from '../core/month-input.component';
import { Pager, PagerComponent } from '../core/pager.component';
import { PAYMENT_STATE_LABEL, thaiDate, thaiDateShort, todayIso } from '../core/format';

type Column = 'date' | 'no' | 'customer' | 'desc' | 'contract' | 'period' | 'amount' | 'vat' | 'total'
  | 'wht' | 'received' | 'balance' | 'state' | 'note';
type GroupBy = 'month' | 'customer' | 'none';

interface Preset {
  key: string;
  label: string;
  hint: string;
  category: string;
  paid: string;
  groupBy: GroupBy;
  columns: Column[];
}

// รายงานชุดเดียวกับที่มีในโปรแกรม Access เดิม
const PRESETS: Preset[] = [
  {
    key: 'ALL', label: 'ใบแจ้งหนี้ทั้งหมด', hint: 'แทน INVOICE REPORT ALL',
    category: '', paid: '', groupBy: 'month',
    columns: ['date', 'no', 'customer', 'desc', 'total', 'amount', 'vat', 'state', 'wht', 'note'],
  },
  {
    key: 'CR', label: 'CR ค้างชำระ', hint: 'แทน REPORT INVOICE CR',
    category: 'CR', paid: 'unpaid', groupBy: 'month',
    columns: ['date', 'no', 'desc', 'total', 'state', 'wht', 'contract', 'period', 'note', 'received', 'balance'],
  },
  {
    key: 'NMA', label: 'NMA ค้างชำระ', hint: 'แทน INVOICE NMA',
    category: 'NMA', paid: 'unpaid', groupBy: 'month',
    columns: ['date', 'no', 'desc', 'total', 'state', 'wht', 'contract', 'period', 'note', 'received', 'balance'],
  },
  {
    key: 'FOLLOW', label: 'ติดตามหนี้ ไม่รวม CR', hint: 'แทน REPORT DENTAL Follow',
    category: 'NOT:CR', paid: 'unpaid', groupBy: 'month',
    columns: ['date', 'no', 'customer', 'desc', 'total', 'balance', 'note'],
  },
  {
    key: 'BILLING', label: 'วางบิล แยกตามลูกค้า', hint: 'แทน REPORT DENTAL วางบิล',
    category: 'NOT:CR', paid: 'unpaid', groupBy: 'customer',
    columns: ['no', 'desc', 'total', 'balance', 'date', 'period'],
  },
];

const COLUMN_LABEL: Record<Column, string> = {
  date: 'วันที่', no: 'เลขที่ IV', customer: 'ชื่อลูกค้า', desc: 'รายละเอียดสินค้า', contract: 'ชื่อสัญญา',
  period: 'งวดที่', amount: 'ก่อน VAT', vat: 'VAT 7%', total: 'Total with VAT', wht: 'หัก ณ ที่จ่าย',
  received: 'ได้รับแล้ว', balance: 'คงเหลือ', state: 'สถานะ', note: 'หมายเหตุ',
};
const MONEY_COLUMNS: Column[] = ['amount', 'vat', 'total', 'wht', 'received', 'balance'];
const MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];

interface Totals { amount: number; vat: number; total: number; wht: number; received: number; balance: number }
interface Group { key: string; label: string; rows: LedgerRow[]; totals: Totals }
interface VisibleGroup extends Group { count: number; continued: boolean; showFoot: boolean }

const emptyTotals = (): Totals => ({ amount: 0, vat: 0, total: 0, wht: 0, received: 0, balance: 0 });
function addTotals(t: Totals, r: LedgerRow) {
  t.amount += r.amount;
  t.vat += r.vatAmount;
  t.total += r.totalAmount;
  t.wht += r.whtAmount;
  t.received += r.receivedAmount;
  t.balance += r.outstandingAmount;
}

@Component({
  selector: 'app-invoice-report',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, MonthInputComponent, PagerComponent, SearchSelectComponent],
  template: `
    <div class="page-head no-print">
      <div>
        <h1>รายงานใบแจ้งหนี้</h1>
        <p>รายงานแบบเดียวกับโปรแกรม Access เลือกรายงานสำเร็จรูป หรือปรับเงื่อนไขเองได้</p>
      </div>
      <div class="row wrap">
        <button class="btn" (click)="exportCsv()" [disabled]="!rows().length">ส่งออก CSV</button>
        <button class="btn primary" (click)="print()" [disabled]="!rows().length">พิมพ์</button>
      </div>
    </div>

    <div class="row wrap no-print" style="gap:8px;margin-bottom:12px">
      @for (p of presets; track p.key) {
        <button class="btn" [class.primary]="preset() === p.key" [title]="p.hint" (click)="applyPreset(p)">{{ p.label }}</button>
      }
    </div>

    <div class="card no-print" style="margin-bottom:14px">
      <div class="card-body">
        <div class="filters">
          <div class="field" style="flex:0 0 170px">
            <label>ตั้งแต่เดือน</label>
            <app-month-input ariaLabel="ตั้งแต่เดือน" [(ngModel)]="monthFrom" (ngModelChange)="load()" />
          </div>
          <div class="field" style="flex:0 0 170px">
            <label>ถึงเดือน</label>
            <app-month-input ariaLabel="ถึงเดือน" [(ngModel)]="monthTo" (ngModelChange)="load()" />
          </div>
          <div class="field">
            <label>หมวดหมู่</label>
            <select [(ngModel)]="category" (ngModelChange)="custom(); load()">
              <option value="">ทุกหมวด</option>
              @for (c of categories(); track c.code) {
                <option [value]="c.code">{{ c.code }} · {{ c.name }}</option>
                <option [value]="'NOT:' + c.code">ทุกหมวดยกเว้น {{ c.code }}</option>
              }
              <option value="NONE">ยังไม่ระบุหมวด</option>
            </select>
          </div>
          <div class="field" style="flex:0 0 170px">
            <label>การชำระ</label>
            <select [(ngModel)]="paid" (ngModelChange)="custom(); load()">
              <option value="">ทั้งหมด</option>
              <option value="unpaid">ยังไม่ชำระครบ</option>
              <option value="paid">ชำระครบแล้ว</option>
            </select>
          </div>
          <div class="field">
            <label>ลูกค้า</label>
            <app-search-select [(ngModel)]="hospitalId" (ngModelChange)="load()" [options]="hospitalOptions()" emptyLabel="ทั้งหมด" />
          </div>
          <div class="field" style="flex:0 0 170px">
            <label>จัดกลุ่มตาม</label>
            <select [(ngModel)]="groupBy" (ngModelChange)="custom()">
              <option value="month">เดือน</option>
              <option value="customer">ลูกค้า</option>
              <option value="none">ไม่จัดกลุ่ม</option>
            </select>
          </div>
          <div class="field" style="flex:1;min-width:180px">
            <label>ค้นหา</label>
            <input [(ngModel)]="search" (ngModelChange)="debouncedLoad()" placeholder="เลขที่ / ลูกค้า / รายละเอียด / สัญญา" />
          </div>
        </div>
      </div>
    </div>

    <div class="card report-sheet">
      <div class="card-head">
        <div>
          <h2>{{ title() }}</h2>
          <div class="small muted">{{ rangeLabel() }} · {{ rows().length | number }} รายการ · พิมพ์ {{ thaiDate(today) }}</div>
        </div>
      </div>
      <div class="table-wrap">
        <table class="ledger">
          <thead>
            <tr>
              @for (c of columns(); track c) { <th [class.num]="isMoney(c)">{{ label(c) }}</th> }
            </tr>
          </thead>
          <tbody>
            @if (loading()) {
              <tr><td [attr.colspan]="columns().length" class="empty">กำลังโหลด…</td></tr>
            } @else if (loadError()) {
              <tr><td [attr.colspan]="columns().length" class="empty">โหลดข้อมูลไม่สำเร็จ: {{ loadError() }}</td></tr>
            } @else {
              @for (g of visibleGroups(); track g.key) {
                @if (groupBy !== 'none') {
                  <tr class="group-head"><td [attr.colspan]="columns().length">{{ g.label }}{{ g.continued ? ' (ต่อ)' : '' }}</td></tr>
                }
                @for (r of g.rows; track r.id) {
                  <tr>
                    @for (c of columns(); track c) {
                      @switch (c) {
                        @case ('date') { <td class="small nowrap">{{ thaiDateShort(r.issueDate) }}</td> }
                        @case ('no') { <td class="mono small nowrap"><a [routerLink]="['/invoices', r.id]">{{ r.invoiceNo }}</a></td> }
                        @case ('customer') { <td class="small">{{ r.hospitalName }}</td> }
                        @case ('desc') { <td class="small">{{ r.description || '—' }}</td> }
                        @case ('contract') { <td class="small">{{ r.contractTitle || r.contractNo || '—' }}</td> }
                        @case ('period') { <td class="small nowrap">{{ r.periodLabel || '—' }}</td> }
                        @case ('state') { <td class="small nowrap">{{ stateLabel(r.paymentState) }}</td> }
                        @case ('note') { <td class="small">{{ r.note || '' }}</td> }
                        @case ('wht') { <td class="num small">{{ r.whtAmount ? (r.whtAmount | number: '1.2-2') : '—' }}</td> }
                        @default { <td class="num small">{{ money(r, c) | number: digits(c) }}</td> }
                      }
                    }
                  </tr>
                }
                @if (groupBy !== 'none' && g.showFoot) {
                  <tr class="group-foot">
                    @for (c of columns(); track c; let first = $first) {
                      @if (isMoney(c)) { <td class="num">{{ totalOf(g.totals, c) | number: digits(c) }}</td> }
                      @else { <td>{{ first ? 'รวม ' + g.count + ' รายการ' : '' }}</td> }
                    }
                  </tr>
                }
              } @empty {
                <tr><td [attr.colspan]="columns().length" class="empty">ไม่พบใบแจ้งหนี้ตามเงื่อนไข</td></tr>
              }
            }
          </tbody>
          @if (rows().length) {
            <tfoot>
              <tr class="grand">
                @for (c of columns(); track c; let first = $first) {
                  @if (isMoney(c)) { <td class="num">{{ totalOf(grand(), c) | number: digits(c) }}</td> }
                  @else { <td>{{ first ? 'รวมทั้งสิ้น' : '' }}</td> }
                }
              </tr>
            </tfoot>
          }
        </table>
      </div>
      @if (!printing()) {
        <div class="no-print"><app-pager [pager]="pager" /></div>
      }
    </div>
  `,
  styles: [`
    .ledger .nowrap { white-space: nowrap; }
    .ledger tr.group-head td { background: var(--brand-soft); color: var(--brand); font-weight: 600; }
    .ledger tr.group-foot td { font-weight: 600; border-bottom: 2px solid var(--line); background: #fafcff; }
    .ledger tr.grand td { font-weight: 700; border-top: 2px solid var(--ink, #1f2d3d); padding-top: 10px; }
  `],
})
export class InvoiceReportComponent {
  private api = inject(ApiService);
  readonly auth = inject(AuthService);

  readonly presets = PRESETS;
  readonly rows = signal<LedgerRow[]>([]);
  readonly categories = signal<Category[]>([]);
  readonly hospitals = signal<Hospital[]>([]);
  readonly hospitalOptions = computed(() => toHospitalOptions(this.hospitals()));
  readonly loading = signal(true);
  readonly loadError = signal('');
  readonly preset = signal<string>('ALL');
  private readonly columnList = signal<Column[]>(PRESETS[0].columns);
  readonly columns = this.columnList.asReadonly();
  // เปลี่ยนการจัดกลุ่มแล้วให้ตารางคำนวณกลุ่มใหม่
  private readonly groupVersion = signal(0);

  readonly thaiDate = thaiDate;
  readonly thaiDateShort = thaiDateShort;
  readonly today = todayIso();

  monthFrom = this.today.slice(0, 4) + '-01';
  monthTo = this.today.slice(0, 7);
  category = '';
  paid = '';
  hospitalId: string | null = null;
  groupBy: GroupBy = 'month';
  search = '';
  private timer?: ReturnType<typeof setTimeout>;

  readonly groups = computed<Group[]>(() => {
    this.groupVersion();
    const map = new Map<string, Group>();
    for (const r of this.rows()) {
      let key = 'all';
      let label = '';
      if (this.groupBy === 'month' && !r.issueDate) {
        key = 'none';
        label = 'ไม่มีวันที่';
      } else if (this.groupBy === 'month') {
        key = r.issueDate!.slice(0, 7);
        label = `${MONTHS[Number(key.slice(5, 7)) - 1]} ${Number(key.slice(0, 4)) + 543}`;
      } else if (this.groupBy === 'customer') {
        key = r.hospitalId;
        label = r.hospitalName;
      }
      let g = map.get(key);
      if (!g) {
        g = { key, label, rows: [], totals: emptyTotals() };
        map.set(key, g);
      }
      g.rows.push(r);
      addTotals(g.totals, r);
    }
    const list = [...map.values()];
    if (this.groupBy === 'customer') list.sort((a, b) => a.label.localeCompare(b.label, 'th'));
    return list;
  });

  // เรียงแถวตามกลุ่มก่อน แล้วค่อยแบ่งหน้าทีละ 10 รายการ
  private readonly orderedRows = computed(() => this.groups().flatMap((g) => g.rows));
  readonly pager = new Pager(this.orderedRows, 10);
  // ตอนสั่งพิมพ์ให้แสดงทุกแถว ไม่แบ่งหน้า
  readonly printing = signal(false);

  // กลุ่มที่มีแถวอยู่ในหน้านี้ ยอดรวมกลุ่มแสดงเมื่อแถวสุดท้ายของกลุ่มอยู่ในหน้านี้
  readonly visibleGroups = computed<VisibleGroup[]>(() => {
    const groups = this.groups();
    if (this.printing()) {
      return groups.map((g) => ({ ...g, count: g.rows.length, continued: false, showFoot: true }));
    }
    const pageRows = new Set(this.pager.rows());
    const result: VisibleGroup[] = [];
    for (const g of groups) {
      const rows = g.rows.filter((r) => pageRows.has(r));
      if (!rows.length) continue;
      result.push({
        ...g,
        rows,
        count: g.rows.length,
        continued: rows[0] !== g.rows[0],
        showFoot: rows[rows.length - 1] === g.rows[g.rows.length - 1],
      });
    }
    return result;
  });

  readonly grand = computed(() => {
    const t = emptyTotals();
    for (const r of this.rows()) addTotals(t, r);
    return t;
  });

  readonly title = computed(() => {
    const p = PRESETS.find((x) => x.key === this.preset());
    return p ? p.label : 'รายงานตามเงื่อนไข';
  });

  constructor() {
    this.api.categories().subscribe((c) => this.categories.set(c));
    this.api.hospitals().subscribe((h) => this.hospitals.set(h));
    this.load();
  }

  label(c: Column) {
    return COLUMN_LABEL[c];
  }
  // ยอดก่อน VAT และ VAT แสดงทศนิยมได้ถึง 4 ตำแหน่งเหมือน Access ช่องอื่นแสดง 2 ตำแหน่ง
  digits(c: Column) {
    return c === 'amount' || c === 'vat' ? '1.2-4' : '1.2-2';
  }
  isMoney(c: Column) {
    return MONEY_COLUMNS.includes(c);
  }
  stateLabel(s: string) {
    return PAYMENT_STATE_LABEL[s]?.text ?? s;
  }
  money(r: LedgerRow, c: Column): number {
    const map: Record<string, number> = {
      amount: r.amount, vat: r.vatAmount, total: r.totalAmount, wht: r.whtAmount,
      received: r.receivedAmount, balance: r.outstandingAmount,
    };
    return map[c] ?? 0;
  }
  totalOf(t: Totals, c: Column): number {
    return (t as unknown as Record<string, number>)[c] ?? 0;
  }

  rangeLabel() {
    const fmt = (m: string) => (m ? `${MONTHS[Number(m.slice(5, 7)) - 1]} ${Number(m.slice(0, 4)) + 543}` : '');
    if (!this.monthFrom && !this.monthTo) return 'ทุกเดือน';
    return `${fmt(this.monthFrom) || 'เริ่มต้น'} ถึง ${fmt(this.monthTo) || 'ปัจจุบัน'}`;
  }

  applyPreset(p: Preset) {
    this.preset.set(p.key);
    this.category = p.category;
    this.paid = p.paid;
    this.groupBy = p.groupBy;
    this.columnList.set(p.columns);
    this.groupVersion.update((v) => v + 1);
    this.load();
  }

  // ปรับเงื่อนไขเองแล้ว ไม่ถือว่าเป็นรายงานสำเร็จรูปตัวเดิม
  custom() {
    this.preset.set('');
    this.columnList.set(['date', 'no', 'customer', 'desc', 'period', 'amount', 'vat', 'total', 'wht', 'received', 'balance', 'state', 'note']);
    this.groupVersion.update((v) => v + 1);
    this.pager.reset();
  }

  debouncedLoad() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.load(), 350);
  }

  // แปลงเดือนที่เลือกเป็นช่วงวันที่ ตั้งแต่วันแรกถึงวันสุดท้ายของเดือน
  private monthRange() {
    let dateTo = '';
    if (this.monthTo) {
      const [y, m] = this.monthTo.split('-').map(Number);
      const last = new Date(y, m, 0).getDate();
      dateTo = `${this.monthTo}-${String(last).padStart(2, '0')}`;
    }
    return { date_from: this.monthFrom ? `${this.monthFrom}-01` : '', date_to: dateTo };
  }

  load() {
    this.loading.set(true);
    this.loadError.set('');
    this.api
      .invoiceLedger({
        ...this.monthRange(),
        category: this.category,
        paid: this.paid,
        hospital_id: this.hospitalId,
        search: this.search,
      })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (rows) => {
          this.rows.set(rows);
          this.pager.reset();
        },
        error: (e) => {
          this.rows.set([]);
          this.loadError.set(errorMessage(e));
        },
      });
  }

  // แสดงทุกแถวก่อนพิมพ์ พิมพ์เสร็จแล้วกลับไปแบ่งหน้าเหมือนเดิม
  print() {
    this.printing.set(true);
    setTimeout(() => {
      window.print();
      this.printing.set(false);
    });
  }

  // ส่งออกเป็นไฟล์ CSV เปิดใน Excel ได้ ใส่ BOM ให้อ่านภาษาไทยถูก
  exportCsv() {
    const cols = this.columns();
    const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const value = (r: LedgerRow, c: Column) => {
      switch (c) {
        case 'date': return r.issueDate;
        case 'no': return r.invoiceNo;
        case 'customer': return r.hospitalName;
        case 'desc': return r.description;
        case 'contract': return r.contractTitle || r.contractNo;
        case 'period': return r.periodLabel;
        case 'state': return this.stateLabel(r.paymentState);
        case 'note': return r.note;
        default: return this.money(r, c).toFixed(c === 'amount' || c === 'vat' ? 4 : 2);
      }
    };
    const lines = [cols.map((c) => cell(this.label(c))).join(',')];
    for (const r of this.rows()) lines.push(cols.map((c) => cell(value(r, c))).join(','));
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `invoice-report-${this.today}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
}

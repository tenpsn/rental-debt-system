import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Observable } from 'rxjs';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import {
  AgingRow, DeliveryCoverageRow, GroupRow, Region, UninvoicedPeriod, UnpaidInvoice, User,
} from '../core/models';
import { MONTH_BUCKETS, MonthBucket, baht, compactBaht, percent, thaiDate, thaiDateShort, todayIso } from '../core/format';
import { MonthInputComponent } from '../core/month-input.component';
import type { Workbook } from 'exceljs';
import { EXCEL_COUNT, EXCEL_DATE, EXCEL_MONEY, ExcelColumn, addTableSheet, createWorkbook, downloadWorkbook, excelDate } from '../core/excel';
import { errorMessage } from '../core/auth.interceptor';
import { Pager, PagerComponent } from '../core/pager.component';

type Tab = 'rep' | 'hospital' | 'aging' | 'delivery' | 'uninvoiced' | 'unpaid';
type LoadKey = 'groups' | 'aging' | 'delivery' | 'uninvoiced' | 'unpaid';

const MONTH_NAMES = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];

@Component({
  selector: 'app-reports',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, MonthInputComponent, PagerComponent],
  template: `
    <ng-template #excelButton>
      <span class="row no-print" style="gap:8px">
        <button class="btn sm" (click)="exportExcel()" [disabled]="!canExport() || exporting()">
          {{ exporting() ? 'กำลังสร้างไฟล์…' : 'ดาวน์โหลด Excel' }}
        </button>
        <button class="btn sm primary" (click)="print()" [disabled]="!canExport()">พิมพ์</button>
      </span>
    </ng-template>

    <div class="print-head">
      <h2>รายงานสรุปหนี้ · {{ tabTitle() }}</h2>
      <div>{{ reportLabel() }} · พิมพ์ {{ thaiDate(today) }}</div>
    </div>

    <div class="page-head no-print">
      <div>
        <h1>รายงานสรุปหนี้</h1>
        <p>สรุปภาพรวม แยกตามผู้แทน/โรงพยาบาล อายุหนี้ และรายการที่ยังไม่ได้ดำเนินการ</p>
      </div>
    </div>

    <div class="card no-print" style="margin-bottom:14px">
      <div class="card-body">
        <div class="filters">
          <div class="field" style="flex:0 0 170px">
            <label>ตั้งแต่เดือน</label>
            <app-month-input ariaLabel="ตั้งแต่เดือน" placeholder="ตั้งแต่เริ่มต้น" [(ngModel)]="monthFrom" (ngModelChange)="loadAll()" />
          </div>
          <div class="field" style="flex:0 0 170px">
            <label>ถึงเดือน</label>
            <app-month-input ariaLabel="ถึงเดือน" placeholder="ถึงปัจจุบัน" [(ngModel)]="monthTo" (ngModelChange)="loadAll()" />
          </div>
          @if (!auth.isRep()) {
          <div class="field">
            <label>ภาค</label>
            <select [(ngModel)]="regionId" (ngModelChange)="loadAll()">
              <option [ngValue]="null">ทุกภาค</option>
              @for (r of regions(); track r.id) { <option [ngValue]="r.id">{{ r.name }}</option> }
            </select>
          </div>
          }
          @if (!auth.isRep()) {
          <div class="field">
            <label>ผู้แทน</label>
            <select [(ngModel)]="repId" (ngModelChange)="loadAll()">
              <option [ngValue]="null">ทุกคน</option>
              @for (u of reps(); track u.id) { <option [ngValue]="u.id">{{ u.fullName }}</option> }
            </select>
          </div>
          }
        </div>
        <div class="tabs tabs-3col" style="margin-top:6px">
          <button class="tab" [class.active]="tab() === 'rep'" (click)="setTab('rep')">ตามผู้แทน</button>
          <button class="tab" [class.active]="tab() === 'hospital'" (click)="setTab('hospital')">ตามโรงพยาบาล</button>
          <button class="tab" [class.active]="tab() === 'aging'" (click)="setTab('aging')">อายุหนี้</button>
          <button class="tab" [class.active]="tab() === 'delivery'" (click)="setTab('delivery')">การส่งใบแจ้งหนี้</button>
          <button class="tab" [class.active]="tab() === 'uninvoiced'" (click)="setTab('uninvoiced')">ยังไม่แจ้งหนี้</button>
          <button class="tab" [class.active]="tab() === 'unpaid'" (click)="setTab('unpaid')">ยังไม่ได้รับเงิน</button>
        </div>
      </div>
    </div>

    @if (tab() === 'rep' || tab() === 'hospital') {
      <div class="card">
        <div class="card-head">
          <h2>{{ tab() === 'rep' ? 'สรุปตามผู้แทน' : 'สรุปตามโรงพยาบาล' }}</h2>
          <ng-container *ngTemplateOutlet="excelButton" />
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{{ tab() === 'rep' ? 'ผู้แทน' : 'โรงพยาบาล' }}</th>
                <th class="num">{{ tab() === 'rep' ? 'จำนวน รพ.' : 'ใบแจ้งหนี้' }}</th>
                <th class="num">งวดทั้งหมด</th>
                <th class="num">แจ้งแล้ว</th>
                <th class="num" style="color:var(--amber)">ค้างแจ้ง (งวด)</th>
                <th class="num">มูลค่าคงเหลือ</th>
                <th class="num">แจ้งหนี้รวม</th>
                <th class="num">รับชำระแล้ว</th>
                <th class="num">ค้างรับ</th>
                <th class="num">อัตราเก็บ</th>
              </tr>
            </thead>
            <tbody>
              @for (g of shown(groupPager); track g.id) {
                <tr>
                  <td><b>{{ g.name }}</b><div class="small muted">{{ g.subLabel }}</div></td>
                  <td class="num">{{ tab() === 'rep' ? (g.hospitalCount | number) + ' รพ.' : (g.invoiceCount | number) + ' ใบ' }}</td>
                  <td class="num">{{ g.totalPeriods | number }}</td>
                  <td class="num">{{ g.invoicedPeriods | number }}</td>
                  <td class="num" style="color:var(--amber)">
                    {{ g.dueNotInvoicedPeriods | number }}
                    <div class="small muted">{{ compactBaht(g.dueNotInvoicedAmount) }}</div>
                  </td>
                  <td class="num">{{ compactBaht(g.remainingValue) }}</td>
                  <td class="num">{{ compactBaht(g.invoiceAmount) }}</td>
                  <td class="num" style="color:var(--green)">{{ compactBaht(g.chequeAmount) }}</td>
                  <td class="num">{{ compactBaht(g.awaitingAmount) }}</td>
                  <td class="num">{{ percent(g.collectionRate) }}</td>
                </tr>
              } @empty {
                <tr><td colspan="10" class="empty">{{ isLoading('groups') ? 'กำลังโหลด…' : 'ไม่มีข้อมูล' }}</td></tr>
              }
            </tbody>
          </table>
        </div>
        <app-pager class="no-print" [pager]="groupPager" />
      </div>
    }

    @if (tab() === 'aging') {
      <div class="grid" style="grid-template-columns:1fr 1.4fr;align-items:start">
        <div class="card">
          <div class="card-head"><h2>ช่วงอายุหนี้</h2></div>
          <div class="card-body">
            @for (a of aging(); track a.bucket) {
              <div style="margin-bottom:14px">
                <div class="row between small">
                  <span>{{ a.label }} <span class="muted">({{ a.count | number }} ใบ)</span></span>
                  <b>{{ baht(a.amount) }}</b>
                </div>
                <div class="progress"><span [style.width.%]="agingWidth(a)" [style.background]="bucketColor(a.bucket)"></span></div>
              </div>
            }
          </div>
        </div>
        <div class="card">
          <div class="card-head">
            <h2>ใบแจ้งหนี้ที่ยังไม่ได้รับเงิน (เรียงตามอายุหนี้)</h2>
            <ng-container *ngTemplateOutlet="excelButton" />
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>เลขที่</th><th>โรงพยาบาล</th><th>วันที่ออก</th><th class="num">คงค้าง</th><th class="num">อายุ (เดือน)</th></tr></thead>
              <tbody>
                @for (u of shown(agingPager); track u.id) {
                  <tr class="clickable" [routerLink]="['/invoices', u.id]">
                    <td class="mono small">{{ u.invoiceNo }}</td>
                    <td class="small">{{ u.hospitalName }}</td>
                    <td class="small">{{ thaiDateShort(u.issueDate) }}</td>
                    <td class="num">{{ baht(u.outstandingAmount) }}</td>
                    <td class="num">
                      <span class="age-dot" [style.background]="ageColor(u)"></span>
                      {{ monthsOld(u) ?? '—' }}
                    </td>
                  </tr>
                } @empty {
                  <tr><td colspan="5" class="empty">{{ isLoading('unpaid') ? 'กำลังโหลด…' : 'ไม่มีหนี้ค้าง' }}</td></tr>
                }
              </tbody>
            </table>
          </div>
          <app-pager class="no-print" [pager]="agingPager" />
        </div>
      </div>
    }

    @if (tab() === 'delivery') {
      <div class="card">
        <div class="card-head">
          <h2>ความครบถ้วนของการจัดส่งใบแจ้งหนี้</h2>
          <div class="row wrap" style="gap:10px">
            <span class="small muted">สัญญาที่มีใบแจ้งหนี้แต่ยังไม่ได้บันทึกการส่ง</span>
            <ng-container *ngTemplateOutlet="excelButton" />
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>สัญญา</th><th>โรงพยาบาล</th><th>ผู้แทน</th><th class="num">ใบแจ้งหนี้</th><th class="num">ส่งแล้ว</th><th class="num">ยังไม่ส่ง</th><th></th></tr></thead>
            <tbody>
              @for (d of shown(deliveryPager); track d.contractId) {
                <tr>
                  <td class="mono small">{{ d.contractNo }}</td>
                  <td>{{ d.hospitalName }}</td>
                  <td class="small">{{ d.repName }}</td>
                  <td class="num">{{ d.invoiceCount | number }}</td>
                  <td class="num" style="color:var(--green)">{{ d.deliveredCount | number }}</td>
                  <td class="num" [style.color]="d.undeliveredCount ? 'var(--red)' : ''">{{ d.undeliveredCount | number }}</td>
                  <td><a class="btn sm" [routerLink]="['/contracts', d.contractId]">ดูสัญญา</a></td>
                </tr>
              } @empty {
                <tr><td colspan="7" class="empty">{{ isLoading('delivery') ? 'กำลังโหลด…' : 'ทุกใบแจ้งหนี้บันทึกการส่งแล้ว' }}</td></tr>
              }
            </tbody>
          </table>
        </div>
        <app-pager class="no-print" [pager]="deliveryPager" />
      </div>
    }

    @if (tab() === 'uninvoiced') {
      <div class="card">
        <div class="card-head">
          <h2>งวดที่ถึงรอบแล้วแต่ยังไม่ได้ส่งใบแจ้งหนี้</h2>
          <div class="row wrap" style="gap:10px">
            <span class="chip amber">{{ isLoading('uninvoiced') ? '…' : (uninvoiced().length | number) }} งวด</span>
            <ng-container *ngTemplateOutlet="excelButton" />
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>สัญญา</th><th>โรงพยาบาล</th><th class="num">งวด</th><th>ช่วงงวด</th><th class="num">มูลค่าโดยประมาณ</th><th class="num">เลยกำหนดวางบิล (วัน)</th><th>ผู้แทน</th><th></th></tr></thead>
            <tbody>
              @for (p of shown(uninvoicedPager); track p.id) {
                <tr>
                  <td class="mono small">{{ p.contractNo }}</td>
                  <td class="small">{{ p.hospitalName }}</td>
                  <td class="num">{{ p.periodNo }}</td>
                  <td class="small">{{ thaiDate(p.periodStart) }} – {{ thaiDate(p.periodEnd) }}</td>
                  <td class="num">{{ baht(p.estimatedAmount) }}</td>
                  <td class="num" [style.color]="p.daysOverdue > 0 ? 'var(--red)' : ''">{{ p.daysOverdue > 0 ? p.daysOverdue : '—' }}</td>
                  <td class="small">{{ p.repName }}</td>
                  <td><a class="btn sm" [routerLink]="['/contracts', p.contractId]">เปิดสัญญา</a></td>
                </tr>
              } @empty {
                <tr><td colspan="8" class="empty">{{ isLoading('uninvoiced') ? 'กำลังโหลด…' : 'ไม่มีงวดค้างแจ้งหนี้' }}</td></tr>
              }
            </tbody>
          </table>
        </div>
        <app-pager class="no-print" [pager]="uninvoicedPager" />
      </div>
    }

    @if (tab() === 'unpaid') {
      <div class="card">
        <div class="card-head">
          <h2>ใบแจ้งหนี้ที่ออกแล้วแต่ยังไม่ได้รับเงิน</h2>
          <div class="row wrap" style="gap:10px">
            <span class="chip amber">{{ isLoading('unpaid') ? '…' : (unpaid().length | number) }} ใบ</span>
            <ng-container *ngTemplateOutlet="excelButton" />
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>เลขที่</th><th>โรงพยาบาล</th><th>ผู้แทน</th><th>วันที่ออก</th><th>ครบกำหนด</th><th class="num">ยอดรวม</th><th class="num">คงค้าง</th><th>การส่ง</th></tr></thead>
            <tbody>
              @for (u of shown(unpaidPager); track u.id) {
                <tr class="clickable" [routerLink]="['/invoices', u.id]">
                  <td class="mono small">{{ u.invoiceNo }}</td>
                  <td class="small">{{ u.hospitalName }}</td>
                  <td class="small">{{ u.repName }}</td>
                  <td class="small">{{ thaiDateShort(u.issueDate) }}</td>
                  <td class="small">{{ thaiDateShort(u.dueDate) }}</td>
                  <td class="num">{{ baht(u.totalAmount) }}</td>
                  <td class="num" style="color:var(--amber)">{{ baht(u.outstandingAmount) }}</td>
                  <td class="small">{{ u.lastDeliveredOn ? thaiDateShort(u.lastDeliveredOn) : 'ยังไม่ส่ง' }}</td>
                </tr>
              } @empty {
                <tr><td colspan="8" class="empty">{{ isLoading('unpaid') ? 'กำลังโหลด…' : 'ไม่มีใบแจ้งหนี้ค้างรับ' }}</td></tr>
              }
            </tbody>
          </table>
        </div>
        <app-pager class="no-print" [pager]="unpaidPager" />
      </div>
    }
  `,
  styles: `
    .age-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 6px; vertical-align: middle; }
    .print-head { display: none; }

    /* พิมพ์เป็นกระดาษ A4 แนวนอน ขอบแคบ ใช้เฉพาะหน้านี้ */
    @page { size: A4 landscape; margin: 5mm; }

    /* ตอนพิมพ์แสดงหัวรายงาน ตัวอักษร 8 pt และแถวเตี้ยลง */
    @media print {
      .print-head { display: block; margin-bottom: 8px; font-size: 9pt; color: #444; }
      .print-head h2 { margin: 0 0 2px; font-size: 13pt; color: #000; }
      .card-head { padding: 4px 0; }
      .card-head h2 { font-size: 10pt; }
      .card-body { padding: 6px 0; }
      table { font-size: 8pt; }
      thead th { padding: 4px 5px; font-size: 7.5pt; letter-spacing: 0; white-space: normal; }
      tbody td, tfoot td { padding: 2px 5px; line-height: 1.3; overflow-wrap: anywhere; }
      .small { font-size: 8pt; }
      .grid { gap: 10px; }
      td .btn { display: none; }
    }
  `,
})
export class ReportsComponent {
  private api = inject(ApiService);
  readonly auth = inject(AuthService);

  readonly tab = signal<Tab>('rep');
  readonly groups = signal<GroupRow[]>([]);
  readonly aging = signal<AgingRow[]>([]);
  readonly delivery = signal<DeliveryCoverageRow[]>([]);
  readonly uninvoiced = signal<UninvoicedPeriod[]>([]);
  readonly unpaid = signal<UnpaidInvoice[]>([]);
  readonly regions = signal<Region[]>([]);
  readonly reps = signal<User[]>([]);

  // ตัวแบ่งหน้าของแต่ละตาราง หน้าละ 10 รายการ
  readonly groupPager = new Pager(this.groups, 10);
  // ใบที่ยังไม่ได้รับเงินในแท็บอายุหนี้ เรียงจากใบที่ออกนานที่สุดก่อน
  // ใบที่ไม่มีวันที่ออกขึ้นก่อน เพราะต้องตามแก้ข้อมูล
  readonly agingList = computed(() =>
    [...this.unpaid()].sort((a, b) => (a.issueDate ?? '').localeCompare(b.issueDate ?? '')),
  );
  readonly agingPager = new Pager(this.agingList, 10);
  readonly deliveryPager = new Pager(this.delivery, 10);
  readonly uninvoicedPager = new Pager(this.uninvoiced, 10);
  readonly unpaidPager = new Pager(this.unpaid, 10);

  // ชุดข้อมูลที่กำลังโหลดอยู่ และเลขคำขอล่าสุดของแต่ละชุด
  private readonly loadingKeys = signal(new Set<LoadKey>());
  private readonly requestNo: Partial<Record<LoadKey, number>> = {};
  // ค่าเริ่มต้นตั้งแต่มกราคมของปีปัจจุบันถึงเดือนนี้ เหมือนรายงานใบแจ้งหนี้
  monthFrom = todayIso().slice(0, 4) + '-01';
  monthTo = todayIso().slice(0, 7);
  regionId: number | null = null;
  repId: string | null = null;

  readonly baht = baht;
  readonly compactBaht = compactBaht;
  readonly percent = percent;
  readonly thaiDate = thaiDate;
  readonly thaiDateShort = thaiDateShort;

  constructor() {
    this.api.regions().subscribe((r) => this.regions.set(r));
    this.api.users().subscribe((u) => this.reps.set(u.filter((x) => x.role === 'REP')));
    this.loadAll();
  }

  // วันสุดท้ายของเดือนที่เลือก
  private endOfMonth(month: string) {
    const [y, m] = month.split('-').map(Number);
    return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
  }

  // ยอดคงค้างคิด ณ วันสิ้นเดือนที่เลือก ถ้าเป็นเดือนนี้หรือเดือนหน้าให้คิดถึงวันนี้
  get asOf() {
    const today = todayIso();
    if (!this.monthTo) return today;
    const end = this.endOfMonth(this.monthTo);
    return end < today ? end : today;
  }

  rangeLabel() {
    const fmt = (m: string) => `${MONTH_NAMES[Number(m.slice(5, 7)) - 1]} ${Number(m.slice(0, 4)) + 543}`;
    return `${this.monthFrom ? fmt(this.monthFrom) : 'เริ่มต้น'} ถึง ${this.monthTo ? fmt(this.monthTo) : 'ปัจจุบัน'}`;
  }

  private filters() {
    return {
      as_of: this.asOf,
      date_from: this.monthFrom ? `${this.monthFrom}-01` : '',
      date_to: this.monthTo ? this.endOfMonth(this.monthTo) : '',
      region_id: this.regionId,
      rep_id: this.repId,
    };
  }

  setTab(t: Tab) {
    this.tab.set(t);
    this.groupPager.reset();
    if (t === 'rep' || t === 'hospital') this.loadGroups();
  }

  isLoading(key: LoadKey) {
    return this.loadingKeys().has(key);
  }

  // โหลดข้อมูลหนึ่งชุด ระหว่างรอให้ตารางขึ้นว่ากำลังโหลด
  // ถ้าผลของคำขอเก่ากลับมาทีหลังคำขอใหม่ จะไม่เอามาทับ
  private fetch<T>(key: LoadKey, request: Observable<T>, apply: (value: T) => void) {
    const requestNo = (this.requestNo[key] = (this.requestNo[key] ?? 0) + 1);
    const setLoading = (on: boolean) =>
      this.loadingKeys.update((s) => {
        const next = new Set(s);
        if (on) next.add(key);
        else next.delete(key);
        return next;
      });
    setLoading(true);
    request.subscribe({
      next: (value) => {
        if (requestNo === this.requestNo[key]) apply(value);
      },
      complete: () => {
        if (requestNo === this.requestNo[key]) setLoading(false);
      },
      error: () => {
        if (requestNo === this.requestNo[key]) setLoading(false);
      },
    });
  }

  private loadGroups() {
    const f = this.filters();
    // ล้างข้อมูลเดิมก่อน สลับแท็บแล้วจะได้ไม่เห็นข้อมูลของอีกแท็บค้างอยู่
    this.groups.set([]);
    const req = this.tab() === 'hospital' ? this.api.byHospital(f) : this.api.byRep(f);
    this.fetch('groups', req, (r) => this.groups.set(r));
  }

  loadAll() {
    const f = this.filters();
    // เปลี่ยนตัวกรองแล้วให้กลับไปหน้าแรกทุกตาราง
    for (const pager of [this.groupPager, this.agingPager, this.deliveryPager, this.uninvoicedPager, this.unpaidPager]) {
      pager.reset();
    }
    this.loadGroups();
    this.fetch('aging', this.api.aging(f), (r) => this.aging.set(r));
    this.fetch('delivery', this.api.deliveryCoverage(f), (r) => this.delivery.set(r));
    this.fetch('uninvoiced', this.api.uninvoicedPeriods(f), (r) => this.uninvoiced.set(r));
    this.fetch('unpaid', this.api.unpaidInvoices(f), (r) => this.unpaid.set(r));
  }

  // จำนวนเดือนตามปฏิทิน จากเดือนที่ออกใบแจ้งหนี้ถึงเดือนของวันที่ดูรายงาน
  // ใบที่ไม่มีวันที่ออก นับอายุไม่ได้
  monthsOld(u: UnpaidInvoice): number | null {
    if (!u.issueDate) return null;
    const toIndex = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;
    return Math.max(0, toIndex(this.asOf) - toIndex(u.issueDate));
  }

  ageColor(u: UnpaidInvoice) {
    const months = this.monthsOld(u);
    return months === null ? '#8fa6c2' : this.bucketColor(this.bucketOfMonths(months));
  }

  ageLabel(u: UnpaidInvoice) {
    const months = this.monthsOld(u);
    if (months === null) return 'ไม่มีวันที่ออก';
    return this.aging().find((a) => a.bucket === this.bucketOfMonths(months))?.label ?? '';
  }

  bucketOfMonths(months: number): MonthBucket {
    if (months <= 2) return 'M0_2';
    if (months <= 5) return 'M3_5';
    if (months <= 8) return 'M6_8';
    return 'M9';
  }

  // สีของกลุ่มอายุหนี้ ใช้ชุดเดียวกับหน้ากราฟการจ่ายเงิน
  bucketColor(bucket: string) {
    return MONTH_BUCKETS[bucket as MonthBucket]?.color ?? '#8fa6c2';
  }

  // ความยาวแถบเทียบกับช่วงที่ยอดมากที่สุด ช่วงที่มียอดแต่น้อยมากให้ยาวอย่างน้อย 3 เปอร์เซ็นต์
  // จะได้ยังเห็นแถบ ช่วงที่ไม่มียอดเลยไม่ต้องแสดงแถบ
  agingWidth(a: AgingRow) {
    if (a.amount <= 0) return 0;
    const max = Math.max(...this.aging().map((x) => x.amount), 1);
    return Math.max(3, (a.amount / max) * 100);
  }

  readonly exporting = signal(false);
  readonly printing = signal(false);
  readonly today = todayIso();

  // ตอนพิมพ์แสดงทุกแถว ปกติแสดงทีละหน้า
  shown<T>(pager: Pager<T>): T[] {
    return this.printing() ? pager.allRows() : pager.rows();
  }

  // แสดงทุกแถวก่อนพิมพ์ พิมพ์เสร็จแล้วกลับไปแบ่งหน้าเหมือนเดิม
  print() {
    this.printing.set(true);
    setTimeout(() => {
      window.print();
      this.printing.set(false);
    });
  }

  tabTitle() {
    const titles: Record<Tab, string> = {
      rep: 'สรุปตามผู้แทน', hospital: 'สรุปตามโรงพยาบาล', aging: 'อายุหนี้',
      delivery: 'การส่งใบแจ้งหนี้', uninvoiced: 'ยังไม่แจ้งหนี้', unpaid: 'ยังไม่ได้รับเงิน',
    };
    return titles[this.tab()];
  }

  // ช่วงเดือน วันที่คิดยอดคงค้าง และตัวกรองภาคกับผู้แทนที่เลือกไว้ ใช้ทั้งไฟล์ Excel และหัวรายงานตอนพิมพ์
  reportLabel() {
    const parts = [this.rangeLabel(), `ยอดคงค้าง ณ ${thaiDate(this.asOf)}`];
    const region = this.regions().find((r) => r.id === this.regionId);
    const rep = this.reps().find((u) => u.id === this.repId);
    if (region) parts.push(`ภาค: ${region.name}`);
    if (rep) parts.push(`ผู้แทน: ${rep.fullName}`);
    return parts.join(' · ');
  }

  // แท็บนี้มีข้อมูลให้ดาวน์โหลดหรือยัง
  canExport(): boolean {
    switch (this.tab()) {
      case 'rep':
      case 'hospital':
        return !this.isLoading('groups') && this.groups().length > 0;
      case 'aging':
        return !this.isLoading('aging') && !this.isLoading('unpaid') && this.aging().length > 0;
      case 'delivery':
        return !this.isLoading('delivery') && this.delivery().length > 0;
      case 'uninvoiced':
        return !this.isLoading('uninvoiced') && this.uninvoiced().length > 0;
      case 'unpaid':
        return !this.isLoading('unpaid') && this.unpaid().length > 0;
    }
  }

  // ส่งออกข้อมูลของแท็บที่เปิดอยู่เป็นไฟล์ Excel ได้ครบทุกรายการ ไม่ใช่แค่หน้าที่เห็น
  async exportExcel() {
    if (!this.canExport()) return;
    this.exporting.set(true);
    try {
      const book = await createWorkbook();
      const tab = this.tab();
      const range = this.reportLabel();
      if (tab === 'rep' || tab === 'hospital') this.addGroupSheet(book, range);
      else if (tab === 'aging') this.addAgingSheets(book, range);
      else if (tab === 'delivery') this.addDeliverySheet(book, range);
      else if (tab === 'uninvoiced') this.addUninvoicedSheet(book, range);
      else this.addUnpaidSheet(book, range);
      await downloadWorkbook(book, `report-${tab}-${this.asOf}.xlsx`);
    } catch (e) {
      alert('สร้างไฟล์ Excel ไม่สำเร็จ ' + errorMessage(e));
    } finally {
      this.exporting.set(false);
    }
  }

  private addGroupSheet(book: Workbook, range: string) {
    const isRep = this.tab() === 'rep';
    const title = isRep ? 'สรุปตามผู้แทน' : 'สรุปตามโรงพยาบาล';
    const rows = this.groups();
    const columns: ExcelColumn<GroupRow>[] = [
      { label: isRep ? 'ผู้แทน' : 'โรงพยาบาล', value: (g) => g.name },
      { label: 'รายละเอียด', value: (g) => g.subLabel || '' },
      { label: isRep ? 'จำนวน รพ.' : 'ใบแจ้งหนี้', format: EXCEL_COUNT, sum: true, value: (g) => (isRep ? g.hospitalCount : g.invoiceCount) },
      { label: 'งวดทั้งหมด', format: EXCEL_COUNT, sum: true, value: (g) => g.totalPeriods },
      { label: 'แจ้งแล้ว', format: EXCEL_COUNT, sum: true, value: (g) => g.invoicedPeriods },
      { label: 'ค้างแจ้ง (งวด)', format: EXCEL_COUNT, sum: true, value: (g) => g.dueNotInvoicedPeriods },
      { label: 'มูลค่าค้างแจ้ง', format: EXCEL_MONEY, sum: true, value: (g) => g.dueNotInvoicedAmount },
      { label: 'มูลค่าคงเหลือ', format: EXCEL_MONEY, sum: true, value: (g) => g.remainingValue },
      { label: 'แจ้งหนี้รวม', format: EXCEL_MONEY, sum: true, value: (g) => g.invoiceAmount },
      { label: 'รับชำระแล้ว', format: EXCEL_MONEY, sum: true, value: (g) => g.chequeAmount },
      { label: 'ค้างรับ', format: EXCEL_MONEY, sum: true, value: (g) => g.awaitingAmount },
      { label: 'อัตราเก็บ', format: '0.0%', value: (g) => (g.collectionRate ?? 0) / 100 },
    ];
    const sheet = addTableSheet(book, title, title, range, columns, rows);
    // อัตราเก็บของแถวรวม คิดจากยอดรับชำระหารยอดแจ้งหนี้รวม
    const totalRow = 5 + rows.length;
    sheet.getCell(totalRow, 12).value = { formula: `IF(I${totalRow}=0,0,J${totalRow}/I${totalRow})` };
  }

  private addAgingSheets(book: Workbook, range: string) {
    addTableSheet(book, 'ช่วงอายุหนี้', 'ช่วงอายุหนี้', range, [
      { label: 'ช่วงอายุหนี้', value: (a: AgingRow) => a.label },
      { label: 'จำนวนใบ', format: EXCEL_COUNT, sum: true, value: (a) => a.count },
      { label: 'ยอดคงค้าง', format: EXCEL_MONEY, sum: true, value: (a) => a.amount },
    ], this.aging());
    addTableSheet(book, 'รายการค้าง', 'ใบแจ้งหนี้ที่ยังไม่ได้รับเงิน เรียงตามอายุหนี้', range, [
      { label: 'เลขที่', value: (u: UnpaidInvoice) => u.invoiceNo },
      { label: 'โรงพยาบาล', value: (u) => u.hospitalName },
      { label: 'ผู้แทน', value: (u) => u.repName },
      { label: 'วันที่ออก', format: EXCEL_DATE, value: (u) => excelDate(u.issueDate) },
      { label: 'คงค้าง', format: EXCEL_MONEY, sum: true, value: (u) => u.outstandingAmount },
      { label: 'อายุ (เดือน)', format: EXCEL_COUNT, value: (u) => this.monthsOld(u) },
      { label: 'ช่วงอายุหนี้', value: (u) => this.ageLabel(u) },
    ], this.agingList());
  }

  private addDeliverySheet(book: Workbook, range: string) {
    addTableSheet(book, 'การส่งใบแจ้งหนี้', 'สัญญาที่มีใบแจ้งหนี้ยังไม่ได้บันทึกการส่ง', range, [
      { label: 'สัญญา', value: (d: DeliveryCoverageRow) => d.contractNo },
      { label: 'โรงพยาบาล', value: (d) => d.hospitalName },
      { label: 'ผู้แทน', value: (d) => d.repName },
      { label: 'ใบแจ้งหนี้', format: EXCEL_COUNT, sum: true, value: (d) => d.invoiceCount },
      { label: 'ส่งแล้ว', format: EXCEL_COUNT, sum: true, value: (d) => d.deliveredCount },
      { label: 'ยังไม่ส่ง', format: EXCEL_COUNT, sum: true, value: (d) => d.undeliveredCount },
    ], this.delivery());
  }

  private addUninvoicedSheet(book: Workbook, range: string) {
    addTableSheet(book, 'ยังไม่แจ้งหนี้', 'งวดที่ถึงรอบแล้วแต่ยังไม่ได้ส่งใบแจ้งหนี้', range, [
      { label: 'สัญญา', value: (p: UninvoicedPeriod) => p.contractNo },
      { label: 'โรงพยาบาล', value: (p) => p.hospitalName },
      { label: 'งวด', format: EXCEL_COUNT, value: (p) => p.periodNo },
      { label: 'เริ่มงวด', format: EXCEL_DATE, value: (p) => excelDate(p.periodStart) },
      { label: 'สิ้นงวด', format: EXCEL_DATE, value: (p) => excelDate(p.periodEnd) },
      { label: 'มูลค่าโดยประมาณ', format: EXCEL_MONEY, sum: true, value: (p) => p.estimatedAmount },
      { label: 'เลยกำหนดวางบิล (วัน)', format: EXCEL_COUNT, value: (p) => (p.daysOverdue > 0 ? p.daysOverdue : null) },
      { label: 'ผู้แทน', value: (p) => p.repName },
    ], this.uninvoiced());
  }

  private addUnpaidSheet(book: Workbook, range: string) {
    addTableSheet(book, 'ยังไม่ได้รับเงิน', 'ใบแจ้งหนี้ที่ออกแล้วแต่ยังไม่ได้รับเงิน', range, [
      { label: 'เลขที่', value: (u: UnpaidInvoice) => u.invoiceNo },
      { label: 'โรงพยาบาล', value: (u) => u.hospitalName },
      { label: 'ผู้แทน', value: (u) => u.repName },
      { label: 'วันที่ออก', format: EXCEL_DATE, value: (u) => excelDate(u.issueDate) },
      { label: 'ครบกำหนด', format: EXCEL_DATE, value: (u) => excelDate(u.dueDate) },
      { label: 'ยอดรวม', format: EXCEL_MONEY, sum: true, value: (u) => u.totalAmount },
      { label: 'คงค้าง', format: EXCEL_MONEY, sum: true, value: (u) => u.outstandingAmount },
      { label: 'ส่งล่าสุด', format: EXCEL_DATE, value: (u) => excelDate(u.lastDeliveredOn) },
    ], this.unpaid());
  }
}

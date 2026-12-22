import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { ApiService } from '../core/api.service';
import {
  AgingRow, DealKey, DeliveryCoverageRow, GroupRow, UninvoicedPeriod, UnpaidInvoice, User,
} from '../core/models';
import { NO_DATE_COLOR, baht, bucketColor, bucketOfMonths, compactBaht, dayNumber, endOfMonth, monthRangeLabel, monthRangeParams, percent, thaiDate, thaiDateShort, todayIso } from '../core/format';
import { DEAL_LABEL, DealTabsComponent } from '../core/deal-tabs.component';
import { MonthRangeComponent } from '../core/month-input.component';
import type { Workbook } from 'exceljs';
import { EXCEL_COUNT, EXCEL_DATE, EXCEL_MONEY, ExcelColumn, addTableSheet, excelDate, exportWorkbook } from '../core/excel';
import { Pager, PagerComponent } from '../core/pager.component';
import { ListLoader, createPrinter } from '../core/page-helpers';
import { AreaFilterComponent, RepProvinceFilter } from '../core/rep-province-filter';
import { SortHeaderComponent } from '../core/sort-header.component';
import { TableSort } from '../core/table-sort';
import { TableStateComponent } from '../core/ui.components';

type Tab = 'rep' | 'hospital' | 'aging' | 'delivery' | 'uninvoiced' | 'unpaid';
type LoadKey = 'groups' | 'aging' | 'delivery' | 'uninvoiced' | 'unpaid';

// คอลัมน์ที่กดเรียงได้ของแต่ละตาราง
type GroupSortKey = 'mainCount' | 'totalPeriods' | 'invoicedPeriods' | 'dueNotInvoicedPeriods' | 'invoiceAmount' | 'chequeAmount' | 'awaitingAmount' | 'collectionRate';
type AgingSortKey = 'issueDay' | 'outstandingAmount' | 'ageMonths';
type DeliverySortKey = 'invoiceCount' | 'deliveredCount' | 'undeliveredCount';
type UninvoicedSortKey = 'periodNo' | 'periodDay' | 'estimatedAmount' | 'daysOverdue';
type UnpaidSortKey = 'issueDay' | 'dueDay' | 'totalAmount' | 'outstandingAmount' | 'receivedDay';

@Component({
  selector: 'app-reports',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, MonthRangeComponent, PagerComponent, AreaFilterComponent, SortHeaderComponent, TableStateComponent, DealTabsComponent],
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
        <div class="row wrap" style="gap:12px">
          <h1>รายงานสรุปหนี้</h1>
          <app-deal-tabs [(value)]="dealTab" (valueChange)="loadAll()" />
        </div>
        <p>สรุปภาพรวม แยกตามผู้แทน/โรงพยาบาล อายุหนี้ และรายการที่ยังไม่ได้ดำเนินการ</p>
      </div>
    </div>

    <div class="card no-print" style="margin-bottom:14px">
      <div class="card-body">
        <div class="filters">
          <app-month-range [(from)]="monthFrom" [(to)]="monthTo" (changed)="loadAll()" />
          <app-area-filter [area]="area" (changed)="loadAll()" />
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
                <th class="num" appSort="mainCount" [sort]="groupSort" (sorted)="groupPager.reset()">{{ tab() === 'rep' ? 'จำนวน รพ.' : 'ใบแจ้งหนี้' }}</th>
                <th class="num" appSort="totalPeriods" [sort]="groupSort" (sorted)="groupPager.reset()">งวดทั้งหมด</th>
                <th class="num" appSort="invoicedPeriods" [sort]="groupSort" (sorted)="groupPager.reset()">แจ้งแล้ว</th>
                <th class="num" style="color:var(--amber)" appSort="dueNotInvoicedPeriods" [sort]="groupSort" (sorted)="groupPager.reset()">ค้างแจ้ง (งวด)</th>
                <th class="num" appSort="invoiceAmount" [sort]="groupSort" (sorted)="groupPager.reset()">แจ้งหนี้รวม</th>
                <th class="num" appSort="chequeAmount" [sort]="groupSort" (sorted)="groupPager.reset()">รับชำระแล้ว</th>
                <th class="num" appSort="awaitingAmount" [sort]="groupSort" (sorted)="groupPager.reset()">ค้างรับ</th>
                <th class="num" appSort="collectionRate" [sort]="groupSort" (sorted)="groupPager.reset()">อัตราเก็บ</th>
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
                  <td class="num">{{ compactBaht(g.invoiceAmount) }}</td>
                  <td class="num" style="color:var(--green)">{{ compactBaht(g.chequeAmount) }}@if (g.whtAmount) {<div class="small muted">หัก ณ ที่จ่าย {{ baht(g.whtAmount) }}</div>}</td>
                  <td class="num">{{ compactBaht(g.awaitingAmount) }}</td>
                  <td class="num">{{ percent(g.collectionRate) }}</td>
                </tr>
              } @empty {
                <tr app-table-state [cols]="9" [loading]="isLoading('groups')" [error]="loadError('groups')" empty="ไม่มีข้อมูล"></tr>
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
          <div class="card-head">
            <h2>ช่วงอายุหนี้</h2>
          </div>
          <div class="card-body">
            @for (a of aging(); track a.bucket) {
              <div style="margin-bottom:14px">
                <div class="row between small">
                  <span><span class="age-dot print-dot" [style.background]="bucketColor(a.bucket)"></span>{{ a.label }} <span class="muted">({{ a.count | number }} ใบ)</span></span>
                  <b>{{ baht(a.amount) }}</b>
                </div>
                <div class="progress"><span [style.width.%]="agingWidth(a)" [style.background]="bucketColor(a.bucket)"></span></div>
              </div>
            }
          </div>
        </div>
        <div class="card">
          <div class="card-head">
            <h2>ใบแจ้งหนี้ที่ยังไม่ได้รับเงิน</h2>
            <ng-container *ngTemplateOutlet="excelButton" />
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>เลขที่</th><th>โรงพยาบาล</th><th appSort="issueDay" [sort]="agingSort" (sorted)="agingPager.reset()">วันที่ออก</th><th class="num" appSort="outstandingAmount" [sort]="agingSort" (sorted)="agingPager.reset()">คงค้าง</th><th class="num" appSort="ageMonths" [sort]="agingSort" (sorted)="agingPager.reset()">อายุ (เดือน)</th></tr></thead>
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
                  <tr app-table-state [cols]="5" [loading]="isLoading('unpaid')" [error]="loadError('unpaid')" empty="ไม่มีหนี้ค้าง"></tr>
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
            <span class="small muted">ใบที่ไม่มีสัญญานับเฉพาะใบที่ยังไม่ได้รับเงิน</span>
            <ng-container *ngTemplateOutlet="excelButton" />
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>สัญญา</th><th>โรงพยาบาล</th><th>ผู้แทน</th><th class="num" appSort="invoiceCount" [sort]="deliverySort" (sorted)="deliveryPager.reset()">ใบแจ้งหนี้</th><th class="num" appSort="deliveredCount" [sort]="deliverySort" (sorted)="deliveryPager.reset()">ถึง รพ. แล้ว</th><th class="num" appSort="undeliveredCount" [sort]="deliverySort" (sorted)="deliveryPager.reset()">ยังไม่ถึง รพ.</th><th>สถานะ</th><th></th></tr></thead>
            <tbody>
              @for (d of shown(deliveryPager); track (d.contractId ?? '') + d.hospitalId) {
                <tr>
                  <td class="small" [class.mono]="d.contractNo" [class.muted]="!d.contractNo">{{ d.contractNo ?? 'ไม่มีสัญญา' }}</td>
                  <td>{{ d.hospitalName }}</td>
                  <td class="small">{{ d.repName }}</td>
                  <td class="num">{{ d.invoiceCount | number }}</td>
                  <td class="num" style="color:var(--green)">{{ d.deliveredCount | number }}</td>
                  <td class="num" [style.color]="d.undeliveredCount ? 'var(--red)' : ''">{{ d.undeliveredCount | number }}</td>
                  <td><span class="chip" [class.green]="!d.undeliveredCount" [class.amber]="d.undeliveredCount">{{ deliveryLabel(d) }}</span></td>
                  <td>@if (d.contractId) {<a class="btn sm" [routerLink]="['/contracts', d.contractId]">ดูสัญญา</a>}</td>
                </tr>
              } @empty {
                <tr app-table-state [cols]="8" [loading]="isLoading('delivery')" [error]="loadError('delivery')" empty="ไม่มีใบแจ้งหนี้"></tr>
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
            <thead><tr><th>สัญญา</th><th>โรงพยาบาล</th><th class="num" appSort="periodNo" [sort]="uninvoicedSort" (sorted)="uninvoicedPager.reset()">งวด</th><th appSort="periodDay" [sort]="uninvoicedSort" (sorted)="uninvoicedPager.reset()">ช่วงงวด</th><th class="num" appSort="estimatedAmount" [sort]="uninvoicedSort" (sorted)="uninvoicedPager.reset()">มูลค่าโดยประมาณ</th><th class="num" appSort="daysOverdue" [sort]="uninvoicedSort" (sorted)="uninvoicedPager.reset()">เลยกำหนดวางบิล (วัน)</th><th>ผู้แทน</th><th></th></tr></thead>
            <tbody>
              @for (p of shown(uninvoicedPager); track p.id) {
                <tr>
                  <td class="mono small">{{ p.contractNo }}</td>
                  <td class="small">{{ p.hospitalName }}</td>
                  <td class="num">{{ p.periodNo }}</td>
                  <td class="small">{{ thaiDate(p.periodStart) }} – {{ thaiDate(p.periodEnd) }}</td>
                  <td class="num">@if (p.contractType === 'HIRE') { <span class="muted small">กรอกตอนออกใบ</span> } @else { {{ baht(p.estimatedAmount) }} }</td>
                  <td class="num" [style.color]="p.daysOverdue > 0 ? 'var(--red)' : ''">{{ p.daysOverdue > 0 ? p.daysOverdue : '—' }}</td>
                  <td class="small">{{ p.repName }}</td>
                  <td><a class="btn sm" [routerLink]="['/contracts', p.contractId]">เปิดสัญญา</a></td>
                </tr>
              } @empty {
                <tr app-table-state [cols]="8" [loading]="isLoading('uninvoiced')" [error]="loadError('uninvoiced')" empty="ไม่มีงวดค้างแจ้งหนี้"></tr>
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
            <thead><tr><th>เลขที่</th><th>โรงพยาบาล</th><th>ผู้แทน</th><th appSort="issueDay" [sort]="unpaidSort" (sorted)="unpaidPager.reset()">วันที่ออก</th><th appSort="dueDay" [sort]="unpaidSort" (sorted)="unpaidPager.reset()">ครบกำหนด</th><th class="num" appSort="totalAmount" [sort]="unpaidSort" (sorted)="unpaidPager.reset()">ยอดรวม</th><th class="num" appSort="outstandingAmount" [sort]="unpaidSort" (sorted)="unpaidPager.reset()">คงค้าง</th><th appSort="receivedDay" [sort]="unpaidSort" (sorted)="unpaidPager.reset()">การส่ง</th></tr></thead>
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
                  <td class="small">{{ u.hospitalReceivedOn ? thaiDateShort(u.hospitalReceivedOn) : 'ยังไม่ถึง' }}</td>
                </tr>
              } @empty {
                <tr app-table-state [cols]="8" [loading]="isLoading('unpaid')" [error]="loadError('unpaid')" empty="ไม่มีใบแจ้งหนี้ค้างรับ"></tr>
              }
            </tbody>
          </table>
        </div>
        <app-pager class="no-print" [pager]="unpaidPager" />
      </div>
    }
  `,
  styles: `
    .age-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 6px; vertical-align: middle; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
    /* จุดสีในสรุปแสดงเฉพาะตอนพิมพ์ บนจอมีแถบสีอยู่แล้ว */
    .print-dot { display: none; }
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
      /* แท็บอายุหนี้วางสรุปไว้บนตาราง ตารางจะได้กว้างเต็มกระดาษ */
      .grid { display: block; }
      .progress { display: none; }
      .print-dot { display: inline-block; }
      td .btn { display: none; }
    }
  `,
})
export class ReportsComponent {
  private api = inject(ApiService);

  readonly tab = signal<Tab>('rep');
  // ปุ่มเช่า ขาย งานจ้าง รวม เลือกครั้งเดียวใช้กับทุกแท็บที่มีปุ่มนี้
  dealTab: DealKey = 'all';
  readonly groups = signal<GroupRow[]>([]);
  readonly aging = signal<AgingRow[]>([]);
  readonly delivery = signal<DeliveryCoverageRow[]>([]);
  readonly uninvoiced = signal<UninvoicedPeriod[]>([]);
  readonly unpaid = signal<UnpaidInvoice[]>([]);
  readonly reps = toSignal(this.api.reps(), { initialValue: [] as User[] });

  // ตัวเรียงของแต่ละตาราง เริ่มต้นตามลำดับที่ควรตามก่อน
  readonly groupSort = new TableSort<GroupSortKey>('awaitingAmount');
  readonly agingSort = new TableSort<AgingSortKey>('ageMonths');
  readonly deliverySort = new TableSort<DeliverySortKey>('undeliveredCount');
  readonly uninvoicedSort = new TableSort<UninvoicedSortKey>('daysOverdue');
  readonly unpaidSort = new TableSort<UnpaidSortKey>('outstandingAmount');

  // รายการที่เรียงแล้ว ใช้ทั้งบนหน้าจอ ตอนพิมพ์ และไฟล์ Excel
  readonly groupList = computed(() => this.groupSort.apply(this.groups().map((g) => ({
    ...g, mainCount: this.tab() === 'rep' ? g.hospitalCount : g.invoiceCount,
  }))));
  readonly deliveryList = computed(() => this.deliverySort.apply(this.delivery()));
  readonly uninvoicedList = computed(() => this.uninvoicedSort.apply(this.uninvoiced().map((p) => ({
    ...p, periodDay: dayNumber(p.periodStart),
  }))));
  readonly unpaidList = computed(() => this.unpaidSort.apply(this.unpaid().map((u) => ({
    ...u, issueDay: dayNumber(u.issueDate), dueDay: dayNumber(u.dueDate), receivedDay: dayNumber(u.hospitalReceivedOn),
  }))));

  // ตัวแบ่งหน้าของแต่ละตาราง หน้าละ 10 รายการ
  readonly groupPager = new Pager(this.groupList, 10, () => this.loaders.groups);
  // ใบในแท็บอายุหนี้ ใบที่อายุเท่ากันให้ใบที่ออกก่อนขึ้นก่อน
  // ใบที่ไม่มีวันที่ออกนับว่าเก่าที่สุด เพราะต้องตามแก้ข้อมูล
  readonly agingList = computed(() => this.agingSort.apply(
    this.unpaid()
      .map((u) => ({ ...u, issueDay: dayNumber(u.issueDate), ageMonths: this.monthsOld(u) ?? Number.MAX_SAFE_INTEGER }))
      .sort((a, b) => a.issueDay - b.issueDay),
  ));
  readonly agingPager = new Pager(this.agingList, 10, () => this.loaders.unpaid);
  readonly deliveryPager = new Pager(this.deliveryList, 10, () => this.loaders.delivery);
  readonly uninvoicedPager = new Pager(this.uninvoicedList, 10, () => this.loaders.uninvoiced);
  readonly unpaidPager = new Pager(this.unpaidList, 10, () => this.loaders.unpaid);

  // ตัวโหลดของแต่ละชุดข้อมูล แต่ละตารางจะขึ้นว่ากำลังโหลดเฉพาะของตัวเอง
  private readonly loaders: Record<LoadKey, ListLoader> = {
    groups: new ListLoader(), aging: new ListLoader(), delivery: new ListLoader(), uninvoiced: new ListLoader(), unpaid: new ListLoader(),
  };
  // เริ่มต้นไม่เลือกเดือน แสดงข้อมูลทั้งหมดเหมือนหน้าภาพรวม
  monthFrom = '';
  monthTo = '';
  readonly area = new RepProvinceFilter();

  readonly baht = baht;
  readonly compactBaht = compactBaht;
  readonly percent = percent;
  readonly thaiDate = thaiDate;
  readonly thaiDateShort = thaiDateShort;

  constructor() {
    this.loadAll();
  }

  // ยอดคงค้างคิด ณ วันสิ้นเดือนที่เลือก ถ้าเป็นเดือนนี้หรือเดือนหน้าให้คิดถึงวันนี้
  get asOf() {
    const today = todayIso();
    if (!this.monthTo) return today;
    const end = endOfMonth(this.monthTo);
    return end < today ? end : today;
  }

  rangeLabel() {
    return monthRangeLabel(this.monthFrom, this.monthTo);
  }

  private filters() {
    return {
      as_of: this.asOf,
      ...monthRangeParams(this.monthFrom, this.monthTo),
      rep_id: this.area.repId(),
      province: this.area.province(),
      deal: this.dealTab,
    };
  }

  setTab(t: Tab) {
    this.tab.set(t);
    this.groupPager.reset();
    if (t === 'rep' || t === 'hospital') this.loadGroups();
  }

  loadError(key: LoadKey) {
    return this.loaders[key].error();
  }

  isLoading(key: LoadKey) {
    return this.loaders[key].loading();
  }

  private loadGroups() {
    const f = this.filters();
    // ล้างข้อมูลเดิมก่อน สลับแท็บแล้วจะได้ไม่เห็นข้อมูลของอีกแท็บค้างอยู่
    this.groups.set([]);
    const req = this.tab() === 'hospital' ? this.api.byHospital(f) : this.api.byRep(f);
    this.loaders.groups.run(req, (r) => this.groups.set(r));
  }

  loadAll() {
    const f = this.filters();
    // เปลี่ยนตัวกรองแล้วให้กลับไปหน้าแรกทุกตาราง
    for (const pager of [this.groupPager, this.agingPager, this.unpaidPager, this.deliveryPager, this.uninvoicedPager]) pager.reset();
    this.loadGroups();
    this.loaders.aging.run(this.api.aging(f), (r) => this.aging.set(r));
    this.loaders.unpaid.run(this.api.unpaidInvoices(f), (r) => this.unpaid.set(r));
    this.loaders.delivery.run(this.api.deliveryCoverage(f), (r) => this.delivery.set(r));
    this.loaders.uninvoiced.run(this.api.uninvoicedPeriods(f), (r) => this.uninvoiced.set(r));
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
    return months === null ? NO_DATE_COLOR : this.bucketColor(bucketOfMonths(months));
  }

  ageLabel(u: UnpaidInvoice) {
    const months = this.monthsOld(u);
    if (months === null) return 'ไม่มีวันที่ออก';
    return this.aging().find((a) => a.bucket === bucketOfMonths(months))?.label ?? '';
  }

  // สีของกลุ่มอายุหนี้ ใช้ชุดเดียวกับหน้ากราฟการจ่ายเงิน
  readonly bucketColor = bucketColor;

  readonly deliveryLabel = (d: DeliveryCoverageRow) => (d.undeliveredCount ? 'ยังไม่ครบ' : 'ครบแล้ว');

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
  readonly print = createPrinter(this.printing);

  tabTitle() {
    const titles: Record<Tab, string> = {
      rep: 'สรุปตามผู้แทน', hospital: 'สรุปตามโรงพยาบาล', aging: 'อายุหนี้',
      delivery: 'การส่งใบแจ้งหนี้', uninvoiced: 'ยังไม่แจ้งหนี้', unpaid: 'ยังไม่ได้รับเงิน',
    };
    return titles[this.tab()];
  }

  // ช่วงเดือน วันที่คิดยอดคงค้าง และตัวกรองผู้แทนกับจังหวัดที่เลือกไว้ ใช้ทั้งไฟล์ Excel และหัวรายงานตอนพิมพ์
  reportLabel() {
    return [this.rangeLabel(), `ยอดคงค้าง ณ ${thaiDate(this.asOf)}`, ...this.dealLabel(), ...this.area.labels(this.reps())].join(' · ');
  }

  private dealLabel(): string[] {
    if (this.dealTab === 'all') return [];
    return [`ประเภท: ${DEAL_LABEL[this.dealTab]}`];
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
  exportExcel() {
    if (!this.canExport()) return;
    const tab = this.tab();
    const range = this.reportLabel();
    return exportWorkbook(this.exporting, `report-${tab}-${this.asOf}.xlsx`, (book) => {
      if (tab === 'rep' || tab === 'hospital') this.addGroupSheet(book, range);
      else if (tab === 'aging') this.addAgingSheets(book, range);
      else if (tab === 'delivery') this.addDeliverySheet(book, range);
      else if (tab === 'uninvoiced') this.addUninvoicedSheet(book, range);
      else this.addUnpaidSheet(book, range);
    });
  }

  private addGroupSheet(book: Workbook, range: string) {
    const isRep = this.tab() === 'rep';
    const title = isRep ? 'สรุปตามผู้แทน' : 'สรุปตามโรงพยาบาล';
    const rows = this.groupList();
    const columns: ExcelColumn<GroupRow>[] = [
      { label: isRep ? 'ผู้แทน' : 'โรงพยาบาล', value: (g) => g.name },
      { label: 'รายละเอียด', value: (g) => g.subLabel || '' },
      { label: isRep ? 'จำนวน รพ.' : 'ใบแจ้งหนี้', format: EXCEL_COUNT, sum: true, value: (g) => (isRep ? g.hospitalCount : g.invoiceCount) },
      { label: 'งวดทั้งหมด', format: EXCEL_COUNT, sum: true, value: (g) => g.totalPeriods },
      { label: 'แจ้งแล้ว', format: EXCEL_COUNT, sum: true, value: (g) => g.invoicedPeriods },
      { label: 'ค้างแจ้ง (งวด)', format: EXCEL_COUNT, sum: true, value: (g) => g.dueNotInvoicedPeriods },
      { label: 'มูลค่าค้างแจ้ง', format: EXCEL_MONEY, sum: true, value: (g) => g.dueNotInvoicedAmount },
      { label: 'แจ้งหนี้รวม', format: EXCEL_MONEY, sum: true, value: (g) => g.invoiceAmount },
      { label: 'รับชำระแล้ว', format: EXCEL_MONEY, sum: true, value: (g) => g.chequeAmount },
      { label: 'หัก ณ ที่จ่าย', format: EXCEL_MONEY, sum: true, value: (g) => g.whtAmount },
      { label: 'ค้างรับ', format: EXCEL_MONEY, sum: true, value: (g) => g.awaitingAmount },
      { label: 'อัตราเก็บ', format: '0.0%', value: (g) => (g.collectionRate ?? 0) / 100 },
    ];
    const sheet = addTableSheet(book, title, title, range, columns, rows);
    // อัตราเก็บของแถวรวม คิดจากยอดรับชำระหารยอดแจ้งหนี้ที่ลบหัก ณ ที่จ่ายแล้ว
    const totalRow = 5 + rows.length;
    sheet.getCell(totalRow, columns.length).value = {
      formula: `IF(H${totalRow}-J${totalRow}<=0,0,I${totalRow}/(H${totalRow}-J${totalRow}))`,
    };
  }

  private addAgingSheets(book: Workbook, range: string) {
    addTableSheet(book, 'ช่วงอายุหนี้', 'ช่วงอายุหนี้', range, [
      { label: 'ช่วงอายุหนี้', value: (a: AgingRow) => a.label },
      { label: 'จำนวนใบ', format: EXCEL_COUNT, sum: true, value: (a) => a.count },
      { label: 'ยอดคงค้าง', format: EXCEL_MONEY, sum: true, value: (a) => a.amount },
    ], this.aging());
    addTableSheet(book, 'รายการค้าง', 'ใบแจ้งหนี้ที่ยังไม่ได้รับเงิน', range, [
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
    addTableSheet(book, 'การส่งใบแจ้งหนี้', 'ความครบถ้วนของการจัดส่งใบแจ้งหนี้', range, [
      { label: 'สัญญา', value: (d: DeliveryCoverageRow) => d.contractNo ?? 'ไม่มีสัญญา' },
      { label: 'โรงพยาบาล', value: (d) => d.hospitalName },
      { label: 'ผู้แทน', value: (d) => d.repName },
      { label: 'ใบแจ้งหนี้', format: EXCEL_COUNT, sum: true, value: (d) => d.invoiceCount },
      { label: 'ถึง รพ. แล้ว', format: EXCEL_COUNT, sum: true, value: (d) => d.deliveredCount },
      { label: 'ยังไม่ถึง รพ.', format: EXCEL_COUNT, sum: true, value: (d) => d.undeliveredCount },
      { label: 'สถานะ', value: (d) => this.deliveryLabel(d) },
    ], this.deliveryList());
  }

  private addUninvoicedSheet(book: Workbook, range: string) {
    addTableSheet(book, 'ยังไม่แจ้งหนี้', 'งวดที่ถึงรอบแล้วแต่ยังไม่ได้ส่งใบแจ้งหนี้', range, [
      { label: 'สัญญา', value: (p: UninvoicedPeriod) => p.contractNo },
      { label: 'โรงพยาบาล', value: (p) => p.hospitalName },
      { label: 'งวด', format: EXCEL_COUNT, value: (p) => p.periodNo },
      { label: 'เริ่มงวด', format: EXCEL_DATE, value: (p) => excelDate(p.periodStart) },
      { label: 'สิ้นงวด', format: EXCEL_DATE, value: (p) => excelDate(p.periodEnd) },
      // สัญญาจ้างยังไม่รู้ยอดจนกว่าจะออกใบ ปล่อยช่องว่างไว้ ไม่นับในยอดรวม
      { label: 'มูลค่าโดยประมาณ', format: EXCEL_MONEY, sum: true, value: (p) => (p.contractType === 'HIRE' ? null : p.estimatedAmount) },
      { label: 'เลยกำหนดวางบิล (วัน)', format: EXCEL_COUNT, value: (p) => (p.daysOverdue > 0 ? p.daysOverdue : null) },
      { label: 'ผู้แทน', value: (p) => p.repName },
    ], this.uninvoicedList());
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
      { label: 'ถึง รพ.', format: EXCEL_DATE, value: (u) => excelDate(u.hospitalReceivedOn) },
    ], this.unpaidList());
  }
}

import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import {
  AgingRow, DeliveryCoverageRow, GroupRow, Region, UninvoicedPeriod, UnpaidInvoice, User,
} from '../core/models';
import { MONTH_BUCKETS, MonthBucket, baht, compactBaht, percent, thaiDate, thaiDateShort, todayIso } from '../core/format';
import { DateInputComponent } from '../core/date-input.component';
import { Pager, PagerComponent } from '../core/pager.component';

type Tab = 'rep' | 'hospital' | 'aging' | 'delivery' | 'uninvoiced' | 'unpaid';

// จำนวนรายการสูงสุดที่ดึงมาแสดงในแท็บรายการ ตรงกับเพดานของระบบหลังบ้าน
const LIST_LIMIT = 1000;

@Component({
  selector: 'app-reports',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, DateInputComponent, PagerComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>รายงานสรุปหนี้</h1>
        <p>สรุปภาพรวม แยกตามผู้แทน/โรงพยาบาล อายุหนี้ และรายการที่ยังไม่ได้ดำเนินการ</p>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-body">
        <div class="filters">
          <div class="field">
            <label>ณ วันที่</label>
            <app-date-input [(ngModel)]="asOf" (ngModelChange)="loadAll()" />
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
          <button class="btn sm" (click)="exportCsv()">ดาวน์โหลด CSV</button>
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
              @for (g of groupPager.rows(); track g.id) {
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
                <tr><td colspan="10" class="empty">ไม่มีข้อมูล</td></tr>
              }
            </tbody>
          </table>
        </div>
        <app-pager [pager]="groupPager" />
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
          <div class="card-head"><h2>ใบแจ้งหนี้ที่ยังไม่ได้รับเงิน (เรียงตามอายุหนี้)</h2></div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>เลขที่</th><th>โรงพยาบาล</th><th>วันที่ออก</th><th class="num">คงค้าง</th><th class="num">อายุ (เดือน)</th></tr></thead>
              <tbody>
                @for (u of agingPager.rows(); track u.id) {
                  <tr class="clickable" [routerLink]="['/invoices', u.id]">
                    <td class="mono small">{{ u.invoiceNo }}</td>
                    <td class="small">{{ u.hospitalName }}</td>
                    <td class="small">{{ thaiDateShort(u.issueDate) }}</td>
                    <td class="num">{{ baht(u.outstandingAmount) }}</td>
                    <td class="num">
                      <span class="age-dot" [style.background]="bucketColor(bucketOfMonths(monthsOld(u)))"></span>
                      {{ monthsOld(u) }}
                    </td>
                  </tr>
                } @empty {
                  <tr><td colspan="5" class="empty">ไม่มีหนี้ค้าง</td></tr>
                }
              </tbody>
            </table>
          </div>
          <app-pager [pager]="agingPager" />
        </div>
      </div>
    }

    @if (tab() === 'delivery') {
      <div class="card">
        <div class="card-head">
          <h2>ความครบถ้วนของการจัดส่งใบแจ้งหนี้</h2>
          <span class="small muted">สัญญาที่มีใบแจ้งหนี้แต่ยังไม่ได้บันทึกการส่ง</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>สัญญา</th><th>โรงพยาบาล</th><th>ผู้แทน</th><th class="num">ใบแจ้งหนี้</th><th class="num">ส่งแล้ว</th><th class="num">ยังไม่ส่ง</th><th></th></tr></thead>
            <tbody>
              @for (d of deliveryPager.rows(); track d.contractId) {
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
                <tr><td colspan="7" class="empty">ทุกใบแจ้งหนี้บันทึกการส่งแล้ว</td></tr>
              }
            </tbody>
          </table>
        </div>
        <app-pager [pager]="deliveryPager" />
      </div>
    }

    @if (tab() === 'uninvoiced') {
      <div class="card">
        <div class="card-head">
          <h2>งวดที่ถึงรอบแล้วแต่ยังไม่ได้ส่งใบแจ้งหนี้</h2>
          <span class="chip amber">{{ countLabel(uninvoiced().length) }} งวด</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>สัญญา</th><th>โรงพยาบาล</th><th class="num">งวด</th><th>ช่วงงวด</th><th class="num">มูลค่าโดยประมาณ</th><th class="num">เลยกำหนดวางบิล (วัน)</th><th>ผู้แทน</th><th></th></tr></thead>
            <tbody>
              @for (p of uninvoicedPager.rows(); track p.id) {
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
                <tr><td colspan="8" class="empty">ไม่มีงวดค้างแจ้งหนี้</td></tr>
              }
            </tbody>
          </table>
        </div>
        <app-pager [pager]="uninvoicedPager" />
      </div>
    }

    @if (tab() === 'unpaid') {
      <div class="card">
        <div class="card-head">
          <h2>ใบแจ้งหนี้ที่ออกแล้วแต่ยังไม่ได้รับเงิน</h2>
          <span class="chip amber">{{ countLabel(unpaid().length) }} ใบ</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>เลขที่</th><th>โรงพยาบาล</th><th>ผู้แทน</th><th>วันที่ออก</th><th>ครบกำหนด</th><th class="num">ยอดรวม</th><th class="num">คงค้าง</th><th>การส่ง</th></tr></thead>
            <tbody>
              @for (u of unpaidPager.rows(); track u.id) {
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
                <tr><td colspan="8" class="empty">ไม่มีใบแจ้งหนี้ค้างรับ</td></tr>
              }
            </tbody>
          </table>
        </div>
        <app-pager [pager]="unpaidPager" />
      </div>
    }
  `,
  styles: `
    .age-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 6px; vertical-align: middle; }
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
  readonly agingList = computed(() => [...this.unpaid()].sort((a, b) => a.issueDate.localeCompare(b.issueDate)));
  readonly agingPager = new Pager(this.agingList, 10);
  readonly deliveryPager = new Pager(this.delivery, 10);
  readonly uninvoicedPager = new Pager(this.uninvoiced, 10);
  readonly unpaidPager = new Pager(this.unpaid, 10);

  private groupRequestNo = 0;
  asOf = todayIso();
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

  private filters() {
    return { as_of: this.asOf, region_id: this.regionId, rep_id: this.repId };
  }

  setTab(t: Tab) {
    this.tab.set(t);
    this.groupPager.reset();
    if (t === 'rep' || t === 'hospital') this.loadGroups();
  }

  private loadGroups() {
    const f = this.filters();
    // จำเลขคำขอล่าสุดไว้ ถ้าผลของคำขอเก่ากลับมาทีหลังจะไม่เอามาทับ
    const requestNo = ++this.groupRequestNo;
    const req = this.tab() === 'hospital' ? this.api.byHospital(f) : this.api.byRep(f);
    req.subscribe((r) => {
      if (requestNo === this.groupRequestNo) this.groups.set(r);
    });
  }

  loadAll() {
    const f = this.filters();
    // เปลี่ยนตัวกรองแล้วให้กลับไปหน้าแรกทุกตาราง
    for (const pager of [this.groupPager, this.agingPager, this.deliveryPager, this.uninvoicedPager, this.unpaidPager]) {
      pager.reset();
    }
    this.loadGroups();
    this.api.aging(f).subscribe((r) => this.aging.set(r));
    this.api.deliveryCoverage(f).subscribe((r) => this.delivery.set(r));
    this.api.uninvoicedPeriods({ ...f, limit: LIST_LIMIT }).subscribe((r) => this.uninvoiced.set(r));
    this.api.unpaidInvoices({ ...f, limit: LIST_LIMIT }).subscribe((r) => this.unpaid.set(r));
  }

  // ถ้าได้รายการเท่ากับจำนวนสูงสุดที่ขอ แปลว่าอาจมีมากกว่านั้น จึงต่อท้ายด้วยเครื่องหมายบวก
  countLabel(count: number) {
    return count >= LIST_LIMIT ? `${count.toLocaleString()}+` : count.toLocaleString();
  }

  // จำนวนเดือนตามปฏิทิน จากเดือนที่ออกใบแจ้งหนี้ถึงเดือนของวันที่ดูรายงาน
  monthsOld(u: UnpaidInvoice) {
    const toIndex = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;
    return Math.max(0, toIndex(this.asOf) - toIndex(u.issueDate));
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

  agingWidth(a: AgingRow) {
    const max = Math.max(...this.aging().map((x) => x.amount), 1);
    return (a.amount / max) * 100;
  }

  exportCsv() {
    const rows = this.groups();
    if (!rows.length) return;
    const isRep = this.tab() === 'rep';
    const header = ['ชื่อ', 'รายละเอียด', isRep ? 'จำนวน รพ.' : 'ใบแจ้งหนี้', 'งวดทั้งหมด', 'แจ้งแล้ว', 'ค้างแจ้ง(งวด)', 'มูลค่าคงเหลือ', 'แจ้งหนี้รวม', 'รับชำระแล้ว', 'ค้างรับ', 'อัตราเก็บ(%)'];
    const body = rows.map((g) => [
      g.name, g.subLabel, isRep ? g.hospitalCount : g.invoiceCount, g.totalPeriods, g.invoicedPeriods, g.dueNotInvoicedPeriods,
      g.remainingValue, g.invoiceAmount, g.chequeAmount, g.awaitingAmount, g.collectionRate,
    ]);
    const csv = [header, ...body].map((r) => r.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `report-${this.tab()}-${this.asOf}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }
}

// แปลงค่าหนึ่งช่องให้ปลอดภัยใน CSV ครอบข้อความด้วยเครื่องหมายคำพูด ชื่อที่มีจุลภาคจะได้ไม่ทำให้คอลัมน์เลื่อน
// ข้อความที่ขึ้นต้นด้วยเครื่องหมายสูตร ใส่ขีดหน้า เพื่อไม่ให้ Excel รันเป็นสูตร
function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value);
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

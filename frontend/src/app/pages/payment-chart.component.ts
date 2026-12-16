import { Component, computed, inject, signal } from '@angular/core';
import { SortHeaderComponent } from '../core/sort-header.component';
import { TableSort } from '../core/table-sort';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { Pager, PagerComponent } from '../core/pager.component';
import { TimelinessHospital, TimelinessInvoice } from '../core/models';
import { MONTH_BUCKETS, MONTH_BUCKET_ORDER, MonthBucket } from '../core/format';
import { ListLoader } from '../core/page-helpers';
import { KpiComponent, LoadStateComponent, TableStateComponent } from '../core/ui.components';

type Bucket = MonthBucket;

// กลุ่มตามจำนวนเดือนตามปฏิทิน ใช้ทั้งกล่องสรุป แท่ง และกราฟวงกลม สีเดียวกับหน้าภาพรวมและรายงาน
const BUCKET_INFO = MONTH_BUCKETS;
const BUCKET_ORDER = MONTH_BUCKET_ORDER;

// นับเดือนตามปฏิทินจากเดือนที่ออกใบแจ้งหนี้ ถึงเดือนที่ชำระครบ
// ใบที่ยังชำระไม่ครบ นับถึงเดือนนี้
function bucketOf(inv: TimelinessInvoice): Bucket {
  const months = inv.months;
  if (months <= 2) return 'M0_2';
  if (months <= 5) return 'M3_5';
  if (months <= 8) return 'M6_8';
  return 'M9';
}

// จำนวนวันระหว่างสองวันที่ในรูปแบบ ปปปป-ดด-วว
function daysBetween(from: string, to: string) {
  return Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 86400000));
}

// คอลัมน์ที่กดเรียงได้ในตารางจัดอันดับ
type SortKey = 'rank' | 'name' | 'paid' | 'unpaid' | Bucket;

const emptyCounts =(): Record<Bucket, number> => ({ M0_2: 0, M3_5: 0, M6_8: 0, M9: 0 });

interface Tooltip { x: number; y: number; title: string; lines: string[] }


@Component({
  selector: 'app-payment-chart',
  standalone: true,
  imports: [CommonModule, FormsModule, PagerComponent, KpiComponent, LoadStateComponent, TableStateComponent, SortHeaderComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>กราฟการจ่ายเงิน</h1>
        <p>
          นับเป็นเดือนตามปฏิทิน จากเดือนที่ออกใบแจ้งหนี้ ถึงเดือนที่ชำระครบ ใบที่ยังชำระไม่ครบนับถึงเดือนนี้
          ค่าเฉลี่ยนับใบที่ชำระครบ รวมกับใบที่ค้างเลยกำหนดแล้ว
          <br />
          ยอดชำระนับรวมทุกช่องทาง ได้แก่ เช็ค (นับวันที่เงินเข้า) เงินโอนและเงินสด (นับวันที่ได้รับเงิน) และหัก ณ ที่จ่าย
          ไม่นับเช็คที่ยังรอเงินเข้า เช็คเด้ง หรือเช็คที่คืนแล้ว
        </p>
      </div>
    </div>

    <div class="tabs">
      <button [class.active]="tab() === 'chart'" (click)="tab.set('chart')">กราฟรายโรงพยาบาล</button>
      <button [class.active]="tab() === 'rank'" (click)="tab.set('rank')">จัดอันดับความเร็วการจ่าย</button>
    </div>

    @if (tab() === 'rank') {
      <div class="card" style="margin-bottom:14px">
        <div class="card-body">
          <div class="filters">
            <div class="field" style="flex:1;min-width:220px;max-width:420px">
              <label>ค้นหาโรงพยาบาล</label>
              <input [ngModel]="rankSearch()" (ngModelChange)="rankSearch.set($event); rankPager.reset()" placeholder="พิมพ์ชื่อโรงพยาบาล" />
            </div>
          </div>
          <p class="small muted" style="margin:10px 0 0">
            กดที่หัวคอลัมน์เพื่อเรียงตามคอลัมน์นั้น กดซ้ำเพื่อสลับมากไปน้อยหรือน้อยไปมาก
            <br />
            จัดอันดับทุกโรงพยาบาลจากจำนวนเดือนเฉลี่ยตามปฏิทิน ตั้งแต่เดือนที่ออกใบแจ้งหนี้ถึงเดือนที่ชำระครบ เหมือนแท็บกราฟ
            ถ้าเดือนเฉลี่ยเท่ากัน ใช้จำนวนวันเฉลี่ยตัดสิน
            ใบที่ค้างเลยกำหนดชำระแล้วนับถึงวันนี้ ใบที่ยังไม่ถึงกำหนดไม่นับ
            ใบที่ยังไม่มีวันครบกำหนด ถือว่าครบกำหนดเมื่อพ้นเครดิตนับจากวันออกใบ
          </p>
        </div>
      </div>

      <div class="card">
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th class="num" style="width:80px" appSort="rank" [sort]="sort" (sorted)="rankPager.reset()">อันดับ</th>
                <th appSort="name" [sort]="sort" (sorted)="rankPager.reset()">โรงพยาบาล</th>
                <th class="num" appSort="rank" [sort]="sort" (sorted)="rankPager.reset()">เฉลี่ยเดือนที่ใช้จ่าย</th>
                <th class="num" appSort="paid" [sort]="sort" (sorted)="rankPager.reset()">ชำระครบ</th>
                @for (s of bucketOrder; track s) {
                  <th class="num" [appSort]="s" [sort]="sort" (sorted)="rankPager.reset()"><i class="dot" [style.background]="info[s].color"></i>{{ info[s].label }}</th>
                }
                <th class="num" appSort="unpaid" [sort]="sort" (sorted)="rankPager.reset()">ยังค้าง</th>
              </tr>
            </thead>
            <tbody>
              @for (r of rankPager.rows(); track r.hospitalId) {
                <tr>
                  <td class="num"><b>{{ r.rank | number }}</b></td>
                  <td>
                    <b>{{ r.hospitalName }}</b>
                    <div class="small muted">{{ r.repName }}</div>
                  </td>
                  <td class="num">
                    @if (r.counted) {
                      <b>{{ avgText(r.avgMonths) }}</b>
                    } @else { <span class="muted">ยังไม่มีใบที่ชำระครบหรือเลยกำหนด</span> }
                  </td>
                  <td class="num">{{ r.paidCount | number }} ใบ</td>
                @for (s of bucketOrder; track s) {
                  <td class="num" [class.muted]="!bucketOfHospital(r.hospitalId, s)">{{ bucketOfHospital(r.hospitalId, s) | number }} งวด</td>
                }
                  <td class="num" [style.color]="r.unpaidCount ? 'var(--amber)' : 'var(--muted)'">
                    @if (r.unpaidCount) {
                      {{ r.unpaidCount | number }} ใบ
                      <div class="small muted">เลยกำหนด {{ r.overdueCount | number }} ใบ · ค้างนานสุด {{ r.oldestUnpaidDays | number }} วัน</div>
                    } @else { — }
                  </td>
                </tr>
              } @empty {
                <tr app-table-state [cols]="9" [loading]="list.loading()" [error]="list.error()" empty="ไม่พบโรงพยาบาลตามเงื่อนไข"></tr>
              }
            </tbody>
          </table>
        </div>
        <app-pager [pager]="rankPager" />
      </div>
    } @else {
    <div class="card" style="margin-bottom:14px">
      <div class="card-body">
        <div class="filters">
          <div class="field" style="flex:1;min-width:220px;max-width:420px">
            <label>ค้นหาโรงพยาบาล</label>
            <input [ngModel]="search()" (ngModelChange)="onSearch($event)" placeholder="พิมพ์ชื่อโรงพยาบาล" />
          </div>
        </div>
      </div>
    </div>

    <div class="tiles">
      <div class="kpi" app-kpi [value]="avgText(overallAvg())"
           [label]="!search().trim() ? 'ค่าเฉลี่ยทุกโรงพยาบาล' : filteredHospitals().length === 1 ? 'ค่าเฉลี่ย' : 'ค่าเฉลี่ยของ ' + filteredHospitals().length + ' โรงพยาบาลที่ค้นหา'"
           [meta]="'จากใบที่ชำระครบ ' + (overallPaid() | number) + ' ใบ และค้างเลยกำหนด ' + (overallOverdue() | number) + ' ใบ'"></div>
      @for (s of bucketOrder; track s) {
        <div class="kpi" style="--tint: 6%" [style.--tone]="info[s].color">
          <div class="bar"></div>
          <div class="label">{{ info[s].label }}</div>
          <div class="value">{{ totals()[s] }} <small>งวด</small></div>
          <div class="meta">{{ share(totals()[s]) }} ของทั้งหมด</div>
        </div>
      }
    </div>

    @if (!search().trim()) {
      <div class="card"><div class="empty">พิมพ์ชื่อโรงพยาบาลในช่องค้นหา เพื่อดูกราฟการจ่ายเงิน</div></div>
    } @else if (list.loading() || list.error()) {
      <app-load-state [error]="list.error()" />
    } @else {
    <div class="card" style="margin-bottom:14px">
      <div class="card-head">
        <h2>จำนวนงวดแยกตามโรงพยาบาล</h2>
        <span class="small muted">กดที่โรงพยาบาลเพื่อดูรายงวด กดซ้ำเพื่อปิด</span>
      </div>
      <div class="card-body">
        <div class="legend">
          @for (s of bucketOrder; track s) {
            <span><i [style.background]="info[s].color"></i>{{ info[s].label }}</span>
          }
        </div>
        @for (h of hospitalPager.rows(); track h.hospitalId) {
          <div class="h-row" [class.selected]="h.hospitalId === selectedId()" (click)="toggleHospital(h.hospitalId)">
            <div class="h-name">
              <b>{{ h.hospitalName }}</b>
              <div class="small muted">{{ h.repName }}</div>
            </div>
            <div class="h-bar">
              <div class="stack" [style.width.%]="(h.total / maxTotal()) * 100">
                @for (s of bucketOrder; track s) {
                  @if (count(h, s) > 0) {
                    <div class="seg" [style.flex-grow]="count(h, s)" [style.background]="info[s].color"
                         (mouseenter)="showHospitalTip($event, h, s)" (mousemove)="moveTip($event)" (mouseleave)="tip.set(null)">
                      <span>{{ count(h, s) | number }}</span>
                    </div>
                  }
                }
              </div>
            </div>
            <div class="h-avg">
              <b>{{ avgText(h.avgMonths) }}</b>
              <div class="small muted">{{ h.total | number }} งวด</div>
            </div>
          </div>
        } @empty {
          <div class="empty">ไม่พบโรงพยาบาลที่ชื่อตรงกับคำค้นหา</div>
        }
      </div>
      <app-pager [pager]="hospitalPager" />
    </div>

    @if (selectedHospital(); as h) {
      <div class="card">
        <div class="card-head">
          <h2>รายงวดของ{{ h.hospitalName }}</h2>
          <div class="row" style="gap:8px">
            <span class="small muted">สัญญา</span>
            <select style="width:auto;min-width:180px" [ngModel]="contractNo()" (ngModelChange)="contractNo.set($event)">
              <option [ngValue]="null">
                <span class="opt-text">ทุกสัญญา<span class="opt-sub"> {{ contractOptions().length | number }} สัญญา</span></span>
              </option>
              @for (c of contractOptions(); track c.contractNo) {
                <option [ngValue]="c.contractNo">
                  <span class="opt-text">{{ c.contractNo }}<span class="opt-sub"> {{ c.count | number }} งวด</span></span>
                </option>
              }
            </select>
          </div>
        </div>
        <div class="card-body">
          @if (selectedInvoices().length) {
            <div class="donut-wrap">
              <svg class="donut" viewBox="0 0 120 120" role="img" [attr.aria-label]="'สัดส่วนงวดตามกลุ่มเดือน ทั้งหมด ' + selectedInvoices().length + ' งวด'">
                <circle cx="60" cy="60" r="46" fill="none" stroke="var(--line)" stroke-width="18" />
                @for (d of donut(); track d.bucket) {
                  <circle cx="60" cy="60" r="46" fill="none" [style.stroke]="info[d.bucket].color" stroke-width="18"
                          [attr.stroke-dasharray]="d.dash" [attr.stroke-dashoffset]="d.offset" transform="rotate(-90 60 60)" />
                }
                <text x="60" y="58" text-anchor="middle" class="donut-num">{{ selectedInvoices().length | number }}</text>
                <text x="60" y="74" text-anchor="middle" class="donut-cap">งวด</text>
              </svg>
              <div class="donut-legend">
                @for (s of bucketOrder; track s) {
                  <div class="donut-item">
                    <i [style.background]="info[s].color"></i>
                    <span>{{ info[s].label }}</span>
                    <b>{{ bucketCount(s) | number }} งวด</b>
                    <span class="muted">{{ bucketShare(s) }}</span>
                  </div>
                }
              </div>
            </div>
          }
        </div>
      </div>
    }
    }
    }

    @if (tip(); as t) {
      <div class="chart-tip" [style.left.px]="t.x" [style.top.px]="t.y">
        <b>{{ t.title }}</b>
        @for (line of t.lines; track $index) { <div>{{ line }}</div> }
      </div>
    }
  `,
  styles: `
    .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 14px; }
    .legend { display: flex; flex-wrap: wrap; gap: 6px 16px; font-size: 12.5px; color: var(--muted); margin-bottom: 12px; }
    .legend span { display: inline-flex; align-items: center; gap: 6px; }
    .legend i { width: 10px; height: 10px; border-radius: 3px; display: inline-block; }

    .h-row { display: grid; grid-template-columns: minmax(150px, 230px) 1fr 220px; gap: 12px; align-items: center;
             padding: 8px 6px; border-radius: 8px; cursor: pointer; }
    .h-row:hover { background: #f6f9fd; }
    .h-row.selected { background: var(--brand-soft); }
    .stack { display: flex; gap: 2px; height: 22px; min-width: 6px; }
    .seg { border-radius: 4px; min-width: 22px; display: flex; align-items: center; justify-content: center; }
    .seg span { color: #fff; font-size: 11.5px; font-weight: 600; }
    .h-avg { text-align: right; font-size: 13px; }

    /* จำนวนงวดในช่องเลือกสัญญา ให้อยู่บรรทัดล่าง ตัวเล็กสีจาง */
    .opt-text { display: flex; flex-direction: column; }
    .opt-sub { font-size: 12px; font-weight: 400; color: var(--muted); }
    .donut-wrap { display: flex; align-items: center; gap: 28px; flex-wrap: wrap; }
    .donut { width: 200px; height: 200px; flex: none; }
    .donut-num { font-size: 22px; font-weight: 700; fill: var(--ink); }
    .donut-cap { font-size: 10px; fill: var(--muted); }
    .donut-legend { display: flex; flex-direction: column; gap: 10px; min-width: 220px; }
    .donut-item { display: grid; grid-template-columns: 12px 1fr auto 44px; gap: 10px; align-items: center; font-size: 13.5px; }
    .donut-item i { width: 12px; height: 12px; border-radius: 3px; }
    .donut-item .muted { text-align: right; }

    .dot { display: inline-block; width: 9px; height: 9px; border-radius: 3px; margin-right: 6px; vertical-align: middle; }

    .chart-tip { position: fixed; z-index: 50; pointer-events: none; background: #16202c; color: #fff;
                 font-size: 12px; line-height: 1.5; padding: 8px 10px; border-radius: 8px;
                 box-shadow: 0 6px 18px rgba(0,0,0,.18); transform: translate(12px, 12px); max-width: 260px; }

    @media (max-width: 720px) {
      .h-row { grid-template-columns: 1fr auto; }
      .h-bar { grid-column: 1 / -1; grid-row: 2; }
    }
  `,
})
export class PaymentChartComponent {
  private api = inject(ApiService);
  readonly auth = inject(AuthService);

  readonly hospitals = signal<TimelinessHospital[]>([]);
  readonly invoices = signal<TimelinessInvoice[]>([]);
  readonly selectedId = signal<string | null>(null);
  readonly tip = signal<Tooltip | null>(null);
  readonly search = signal('');

  // แท็บที่เปิดอยู่ กราฟรายโรงพยาบาล หรือ ตารางจัดอันดับ
  readonly tab = signal<'chart' | 'rank'>('chart');
  readonly rankSearch = signal('');

  // สรุปความเร็วการจ่ายของทุกโรงพยาบาล นับเป็นวันจากวันออกใบถึงวันที่ชำระครบ
  // ใบที่ค้างเลยกำหนดนับถึงวันนี้ ใบที่ยังไม่ถึงกำหนดไม่นับ
  readonly rankAll = computed(() => {
    const today = new Date().toISOString().slice(0, 10);
    const stats = new Map<string, { days: number[]; paid: number; unpaid: number; overdue: number; oldest: number }>();
    for (const inv of this.invoices()) {
      const st = stats.get(inv.hospitalId) ?? { days: [], paid: 0, unpaid: 0, overdue: 0, oldest: 0 };
      if (inv.paid && inv.paidDate) {
        st.paid++;
        st.days.push(daysBetween(inv.issueDate, inv.paidDate));
      } else {
        st.unpaid++;
        st.oldest = Math.max(st.oldest, daysBetween(inv.issueDate, today));
        if (inv.overdue) {
          st.overdue++;
          st.days.push(daysBetween(inv.issueDate, today));
        }
      }
      stats.set(inv.hospitalId, st);
    }
    const rows = this.hospitals()
      .map((h) => {
        const st = stats.get(h.hospitalId);
        const counted = st?.days.length ?? 0;
        return {
          hospitalId: h.hospitalId,
          hospitalName: h.hospitalName,
          repName: h.repName,
          avgMonths: h.avgMonths,
          counted,
          paidCount: st?.paid ?? 0,
          avgDays: counted ? st!.days.reduce((a, b) => a + b, 0) / counted : 0,
          unpaidCount: st?.unpaid ?? 0,
          overdueCount: st?.overdue ?? 0,
          oldestUnpaidDays: st?.oldest ?? 0,
          rank: 0,
        };
      });
    // เร็วกว่าอยู่ก่อน ถ้าเท่ากันให้ที่ค้างน้อยกว่าอยู่ก่อน ที่ยังไม่มีใบให้นับอยู่ท้ายสุด
    // อันดับคิดจากเร็วไปช้าเสมอ ถึงจะเรียงกลับด้านก็ยังเป็นเลขเดิม
    rows.sort((a, b) =>
      Number(!a.counted) - Number(!b.counted) ||
      Math.round(a.avgMonths ?? 0) - Math.round(b.avgMonths ?? 0) ||
      a.avgDays - b.avgDays ||
      a.unpaidCount - b.unpaidCount);
    rows.forEach((r, i) => (r.rank = i + 1));
    return rows;
  });


  // คอลัมน์ที่ใช้เรียง และทิศทาง ค่าเริ่มต้นคืออันดับจากเร็วไปช้า
  // อันดับและชื่อเริ่มจากน้อยไปมาก ตัวเลขอื่นเริ่มจากมากไปน้อย
  readonly sort = new TableSort<SortKey>('rank', ['rank', 'name']);

  readonly rankRows = computed(() => {
    const keyword = this.rankSearch().trim().toLowerCase();
    const rows = keyword ? this.rankAll().filter((r) => r.hospitalName.toLowerCase().includes(keyword)) : this.rankAll();
    const { sort, dir: direction } = this.sort.params();
    const key = sort ?? 'rank';
    const dir = direction === 'asc' ? 1 : -1;
    const value = (r: (typeof rows)[number]): number | string => {
      if (key === 'rank') return r.rank;
      if (key === 'name') return r.hospitalName;
      if (key === 'paid') return r.paidCount;
      if (key === 'unpaid') return r.unpaidCount;
      return this.bucketOfHospital(r.hospitalId, key);
    };
    // ค่าเท่ากันให้เรียงตามอันดับ
    return [...rows].sort((a, b) => {
      const x = value(a);
      const y = value(b);
      const diff = typeof x === 'string' ? x.localeCompare(y as string, 'th') : x - (y as number);
      return diff * dir || a.rank - b.rank;
    });
  });
  readonly list = new ListLoader();
  readonly rankPager = new Pager(this.rankRows, 10, () => this.list);

  // รายชื่อโรงพยาบาลที่ชื่อตรงกับคำค้นหา ถ้าไม่ได้พิมพ์อะไรจะแสดงทั้งหมด
  readonly filteredHospitals = computed(() => {
    const keyword = this.search().trim().toLowerCase();
    if (!keyword) return [];
    return this.hospitals().filter((h) => h.hospitalName.toLowerCase().includes(keyword));
  });

  readonly info = BUCKET_INFO;
  readonly bucketOrder = BUCKET_ORDER;

  // จำนวนงวดของแต่ละโรงพยาบาล แยกตามกลุ่มเดือน
  readonly countsByHospital = computed(() => {
    const map = new Map<string, Record<Bucket, number>>();
    for (const inv of this.invoices()) {
      const counts = map.get(inv.hospitalId) ?? emptyCounts();
      counts[bucketOf(inv)]++;
      map.set(inv.hospitalId, counts);
    }
    return map;
  });

  readonly hospitalPager = new Pager(this.filteredHospitals, 10);

  readonly selectedHospital = computed(() => this.filteredHospitals().find((h) => h.hospitalId === this.selectedId()) ?? null);
  // สัญญาที่เลือกดูในกราฟรายงวด ค่าว่างคือดูทุกสัญญา
  readonly contractNo = signal<string | null>(null);
  readonly hospitalInvoices = computed(() => this.invoices().filter((i) => i.hospitalId === this.selectedId()));
  // รายชื่อสัญญาของโรงพยาบาลที่เลือก พร้อมจำนวนงวด ใช้ในช่องเลือกสัญญา
  readonly contractOptions = computed(() => {
    const counts = new Map<string, number>();
    for (const i of this.hospitalInvoices()) counts.set(i.contractNo, (counts.get(i.contractNo) ?? 0) + 1);
    return [...counts].map(([contractNo, count]) => ({ contractNo, count }));
  });
  readonly selectedInvoices = computed(() => {
    const no = this.contractNo();
    return no ? this.hospitalInvoices().filter((i) => i.contractNo === no) : this.hospitalInvoices();
  });

  // ความยาวแท่งเทียบกับโรงพยาบาลที่มีงวดมากที่สุด ในบรรดาโรงพยาบาลที่ค้นหา
  readonly maxTotal = computed(() => Math.max(1, ...this.filteredHospitals().map((h) => h.total)));

  // จำนวนงวดแต่ละกลุ่มเดือน ของงวดที่แสดงในกราฟรายงวด
  readonly detailCounts = computed(() => {
    const counts = emptyCounts();
    for (const inv of this.selectedInvoices()) counts[bucketOf(inv)]++;
    return counts;
  });

  // ส่วนของวงกลม เส้นรอบวงแบ่งตามสัดส่วนงวดของแต่ละกลุ่ม เว้นช่องเล็กน้อยระหว่างสี
  readonly donut = computed(() => {
    const total = this.selectedInvoices().length;
    const circumference = 2 * Math.PI * 46;
    const used = BUCKET_ORDER.filter((b) => this.detailCounts()[b] > 0);
    const gap = used.length > 1 ? 2 : 0;
    let start = 0;
    return used.map((b) => {
      const length = (this.detailCounts()[b] / total) * circumference;
      const piece = { bucket: b, dash: `${Math.max(0, length - gap)} ${circumference}`, offset: -start };
      start += length;
      return piece;
    });
  });

  // กล่องสรุปใช้ทุกโรงพยาบาลเมื่อยังไม่พิมพ์ชื่อ ถ้าพิมพ์แล้วใช้เฉพาะโรงพยาบาลที่ค้นหา
  readonly summaryHospitals = computed(() => (this.search().trim() ? this.filteredHospitals() : this.hospitals()));

  readonly totals = computed(() => {
    const sum = emptyCounts();
    for (const h of this.summaryHospitals()) for (const s of BUCKET_ORDER) sum[s] += this.count(h, s);
    return sum;
  });
  readonly grandTotal = computed(() => BUCKET_ORDER.reduce((n, s) => n + this.totals()[s], 0));
  // ใบที่ชำระครบและใบที่ค้างเลยกำหนด เฉพาะโรงพยาบาลที่ตรงกับคำค้นหา ใช้คิดค่าเฉลี่ยในกล่องสรุป
  readonly filteredCounted = computed(() => {
    const ids = new Set(this.summaryHospitals().map((h) => h.hospitalId));
    return this.invoices().filter((i) => (i.paid || i.overdue) && ids.has(i.hospitalId));
  });
  readonly overallPaid = computed(() => this.filteredCounted().filter((i) => i.paid).length);
  readonly overallOverdue = computed(() => this.filteredCounted().filter((i) => !i.paid).length);
  readonly overallAvg = computed(() => {
    const counted = this.filteredCounted();
    return counted.length ? counted.reduce((n, i) => n + i.months, 0) / counted.length : null;
  });

  constructor() {
    this.load();
  }

  // พิมพ์ค้นหาแล้วกลับไปหน้าแรก และเลือกโรงพยาบาลแรกที่ตรงกับคำค้นหา
  onSearch(value: string) {
    this.search.set(value);
    this.hospitalPager.reset();
    const first = this.filteredHospitals()[0];
    if (first && first.hospitalId !== this.selectedId()) this.selectHospital(first.hospitalId);
  }

  load() {
    this.hospitalPager.reset();
    // ใช้ข้อมูลทั้งหมดจนถึงวันนี้ ระบบหลังบ้านใช้วันนี้เองเมื่อไม่ได้ส่งวันที่ไป
    this.list.run(this.api.paymentTimeliness(), (r) => {
      this.hospitals.set(r.hospitals);
      this.invoices.set(r.invoices);
    });
  }

  // กดโรงพยาบาลเดิมซ้ำ จะปิดกราฟรายงวด กดโรงพยาบาลอื่นจะเปลี่ยนไปแสดงของโรงพยาบาลนั้น
  toggleHospital(id: string) {
    this.contractNo.set(null);
    if (this.selectedId() === id) this.selectedId.set(null);
    else this.selectHospital(id);
  }

  selectHospital(id: string) {
    this.selectedId.set(id);
    this.contractNo.set(null);
  }

  bucketCount(s: Bucket) {
    return this.detailCounts()[s];
  }

  bucketShare(s: Bucket) {
    const total = this.selectedInvoices().length;
    return total ? `${Math.round((this.detailCounts()[s] / total) * 100)}%` : '0%';
  }

  count(h: TimelinessHospital, s: Bucket) {
    return this.bucketOfHospital(h.hospitalId, s);
  }

  // จำนวนงวดของโรงพยาบาลในแต่ละช่วงเดือน นับแบบเดียวกับแท่งในแท็บกราฟ
  bucketOfHospital(hospitalId: string, s: Bucket) {
    return this.countsByHospital().get(hospitalId)?.[s] ?? 0;
  }

  share(n: number) {
    const total = this.grandTotal();
    return total ? `${Math.round((n / total) * 100)}%` : '0%';
  }

  // แปลงค่าเฉลี่ยจำนวนเดือนเป็นข้อความ
  avgText(avgMonths: number | null) {
    if (avgMonths === null) return 'ยังไม่มีใบที่ชำระครบหรือเลยกำหนด';
    // ปัดเป็นจำนวนเต็มเดือน ไม่แสดงทศนิยม
    const months = Math.round(avgMonths);
    return months <= 0 ? 'เฉลี่ยจ่ายในเดือนที่ออกใบ' : `เฉลี่ย ${months} เดือนหลังออกใบ`;
  }

  showHospitalTip(event: MouseEvent, h: TimelinessHospital, s: Bucket) {
    const n = this.count(h, s);
    this.tip.set({
      x: event.clientX, y: event.clientY,
      title: h.hospitalName,
      lines: [`${BUCKET_INFO[s].label} ${n} งวด จาก ${h.total} งวด`, this.avgText(h.avgMonths)],
    });
  }

  moveTip(event: MouseEvent) {
    const current = this.tip();
    if (current) this.tip.set({ ...current, x: event.clientX, y: event.clientY });
  }
}

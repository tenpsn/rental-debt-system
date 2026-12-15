import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { Category, Overview, RepArea, UninvoicedPeriod } from '../core/models';
import { MONTH_BUCKETS, MonthBucket, baht, compactBaht, monthRangeParams, percent, thaiDate } from '../core/format';
import { KpiComponent, RepSelectComponent } from '../core/ui.components';
import { SearchOption, SearchSelectComponent } from '../core/search-select.component';
import { TableSort } from '../core/table-sort';
import { MonthInputComponent } from '../core/month-input.component';

// คอลัมน์ที่กดเรียงได้ในตารางสรุปตามผู้แทน
type RepSortKey = 'hospitalCount' | 'dueNotInvoicedPeriods' | 'invoiceAmount' | 'chequeAmount' | 'awaitingAmount' | 'collectionRate';
// คอลัมน์ที่กดเรียงได้ในตารางสรุปตามหมวดหมู่
type CategorySortKey = 'invoiceCount' | 'invoiceAmount' | 'receivedAmount' | 'outstandingAmount' | 'collectionRate';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, MonthInputComponent, KpiComponent, RepSelectComponent, SearchSelectComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>ภาพรวมการติดตามหนี้</h1>
        <p>สรุปสถานะการแจ้งหนี้ การรับชำระ และอายุหนี้ ข้อมูล ณ วันที่ {{ thaiDate(overview()?.asOf) }}</p>
      </div>
    </div>

    @if (overview(); as ov) {
      <!-- KPI อยู่เหนือตัวกรอง และค้างไว้ระหว่างโหลด ตัวกรองจะได้ไม่ขยับ -->
      <div class="grid grid-kpi kpi-5" [class.is-loading]="loading()" style="margin-bottom:14px">
        <div class="kpi violet" app-kpi label="ถึงรอบแล้วยังไม่แจ้งหนี้" [value]="ov.kpi.dueNotInvoicedPeriods | number" unit="งวด"
             [meta]="baht(ov.kpi.dueNotInvoicedAmount) + ' · ยังไม่แจ้งทั้งหมด ' + (ov.kpi.notInvoicedPeriods | number) + ' จาก ' + (ov.kpi.totalPeriods | number) + ' งวด'"></div>
        <div class="kpi" app-kpi label="ใบแจ้งหนี้ที่ออกแล้ว" [value]="ov.kpi.invoiceCount | number" unit="ใบ" [meta]="baht(ov.kpi.invoiceAmount)"></div>
        <div class="kpi green" app-kpi label="รับชำระแล้ว (เงินเข้าแล้ว)" [value]="compactBaht(ov.kpi.chequeAmount)"
             [meta]="'คิดเป็น ' + percent(ov.kpi.collectionRate) + ' ของยอดที่ออกใบแจ้งหนี้'"></div>
        <div class="kpi amber" app-kpi label="ค้างรับเงิน" [value]="ov.kpi.awaitingCount | number" unit="ใบ" [meta]="baht(ov.kpi.awaitingAmount)"></div>
        <a class="kpi violet kpi-link" routerLink="/cheques" title="ดูเช็คที่รอเงินเข้า" app-kpi label="เช็ครอเงินเข้า"
           [value]="ov.kpi.pendingChequeCount | number" unit="ใบ" [meta]="baht(ov.kpi.pendingChequeAmount) + ' · ยังไม่นับเป็นรับชำระ'"></a>
      </div>
    }

    <div class="filters" style="margin-bottom:14px">
      <div class="field" style="flex:0 0 170px">
        <label>ตั้งแต่เดือน</label>
        <app-month-input ariaLabel="ตั้งแต่เดือน" [(ngModel)]="monthFrom" (ngModelChange)="load()" />
      </div>
      <div class="field" style="flex:0 0 170px">
        <label>ถึงเดือน</label>
        <app-month-input ariaLabel="ถึงเดือน" [(ngModel)]="monthTo" (ngModelChange)="load()" />
      </div>
      @if (!auth.isRep()) {
      <div class="field">
        <label>ผู้แทน</label>
        <app-rep-select [(value)]="repId" [onlyIds]="repIdsInProvince()" (valueChange)="load()" />
      </div>
      <div class="field">
        <label>จังหวัด</label>
        <app-search-select ariaLabel="จังหวัด" emptyLabel="ทุกจังหวัด" [options]="provinceOptions()"
                           [(ngModel)]="province" (ngModelChange)="load()" />
      </div>
      }
      <div class="field">
        <label>หมวดหมู่</label>
        <select [(ngModel)]="category" (ngModelChange)="load()">
          <option value="">ทุกหมวด</option>
          @for (c of categories(); track c.code) {
            <option [value]="c.code">{{ c.code }} · {{ c.name }}</option>
          }
          <option value="NONE">ยังไม่ระบุหมวด</option>
        </select>
      </div>
      <button class="btn" (click)="load()">↻ รีเฟรช</button>
    </div>

    @if (loading()) {
      <div class="card"><div class="empty">กำลังโหลดข้อมูล…</div></div>
    } @else if (overview(); as ov) {
      <div style="margin-bottom:14px">
        <!-- สรุปตามหมวดหมู่ -->
        <div class="card">
          <div class="card-head">
            <h2>สรุปตามหมวดหมู่สินค้า</h2>
            <a routerLink="/invoice-report" class="small">ดูรายงานใบแจ้งหนี้ →</a>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>หมวดหมู่</th>
                  <th class="num sortable" (click)="categorySort.toggle('invoiceCount')">จำนวนใบแจ้งหนี้ที่ออก <span class="sort-mark" [class.on]="categorySort.isActive('invoiceCount')">{{ categorySort.mark('invoiceCount') }}</span></th>
                  <th class="num sortable" (click)="categorySort.toggle('invoiceAmount')">จำนวนยอดที่ออกใบแจ้งหนี้ <span class="sort-mark" [class.on]="categorySort.isActive('invoiceAmount')">{{ categorySort.mark('invoiceAmount') }}</span></th>
                  <th class="num sortable" (click)="categorySort.toggle('receivedAmount')">รับชำระแล้ว <span class="sort-mark" [class.on]="categorySort.isActive('receivedAmount')">{{ categorySort.mark('receivedAmount') }}</span></th>
                  <th class="num sortable" (click)="categorySort.toggle('outstandingAmount')">ค้างรับ <span class="sort-mark" [class.on]="categorySort.isActive('outstandingAmount')">{{ categorySort.mark('outstandingAmount') }}</span></th>
                  <th class="sortable" style="width:140px" (click)="categorySort.toggle('collectionRate')">อัตราจัดเก็บ <span class="sort-mark" [class.on]="categorySort.isActive('collectionRate')">{{ categorySort.mark('collectionRate') }}</span></th>
                </tr>
              </thead>
              <tbody>
                @for (c of sortedCategories(); track c.code) {
                  <tr>
                    <td>
                      @if (c.code) { <span class="chip blue">{{ c.code }}</span> }
                      <span class="small" [class.muted]="!c.code"> {{ c.name }}</span>
                    </td>
                    <td class="num">{{ c.invoiceCount | number }}</td>
                    <td class="num">{{ baht(c.invoiceAmount) }}</td>
                    <td class="num" style="color:var(--green)">{{ baht(c.receivedAmount) }}</td>
                    <td class="num" style="color:var(--amber)">
                      {{ baht(c.outstandingAmount) }}
                      <div class="small muted">{{ c.outstandingCount | number }} ใบ</div>
                    </td>
                    <td>
                      <div class="row" style="gap:6px">
                        <div class="progress" style="flex:1"><span [style.width.%]="c.collectionRate"></span></div>
                        <span class="small">{{ percent(c.collectionRate, 0) }}</span>
                      </div>
                    </td>
                  </tr>
                } @empty {
                  <tr><td colspan="6" class="empty">ยังไม่มีใบแจ้งหนี้</td></tr>
                }
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="grid grid-3" style="margin-bottom:14px;align-items:start">
        <!-- aging -->
        <div class="card" style="grid-column: span 2">
          <div class="card-head"><h2>อายุหนี้ (Aging)</h2><span class="small muted">ใบที่ยังค้าง นับเดือนจากเดือนที่ออกใบแจ้งหนี้</span></div>
          <div class="card-body">
            <div class="bar-chart">
              @for (a of ov.aging; track a.bucket) {
                <div class="col">
                  <div class="bar-area">
                    <div class="val" [style.bottom]="valBottom(a.amount)">{{ compactBaht(a.amount) }}</div>
                    @if (a.amount > 0) {
                      <div class="bar" [style.height]="barHeight(a.amount)"
                           [style.background]="bucketColor(a.bucket)"></div>
                    }
                  </div>
                  <div class="cap">{{ a.label }}<br /><b>{{ a.count | number }} ใบ</b></div>
                </div>
              }
            </div>
          </div>
        </div>

        <!-- delivery coverage -->
        <div class="card">
          <div class="card-head"><h2>การส่งใบแจ้งหนี้</h2></div>
          <div class="card-body">
            <div class="row between" style="margin-bottom:6px">
              <span class="muted small">ส่งแล้ว {{ ov.kpi.deliveredCount | number }} จาก {{ ov.kpi.invoiceCount | number }} ใบ</span>
              <b>{{ percent(ov.kpi.deliveryRate) }}</b>
            </div>
            <div class="progress green"><span [style.width.%]="ov.kpi.deliveryRate"></span></div>
            <div class="divider"></div>
            <div class="row between"><span class="muted small">ยังไม่ส่ง / ไม่มีหลักฐานส่ง</span><b style="color:var(--amber)">{{ ov.kpi.undeliveredCount | number }} ใบ</b></div>
            <div class="row between" style="margin-top:8px"><span class="muted small">มูลค่ายังไม่ส่ง</span><b>{{ baht(ov.kpi.undeliveredAmount) }}</b></div>
            <div class="divider"></div>
            <div class="row between"><span class="muted small">ใบแจ้งหนี้ที่ยังไม่แนบไฟล์</span><b>{{ ov.kpi.invoicesWithoutFile | number }} ใบ</b></div>
            <div class="row between" style="margin-top:8px"><span class="muted small">สัญญาใกล้หมดอายุ (90 วัน)</span><b>{{ ov.kpi.expiringSoonCount | number }} สัญญา</b></div>
          </div>
        </div>
      </div>

      <!-- by rep -->
      <div class="card" style="margin-bottom:14px">
        <div class="card-head">
          <h2>สรุปตามผู้แทนพื้นที่</h2>
          <a routerLink="/reports" class="small">ดูรายงานทั้งหมด →</a>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>ผู้แทน</th>
                <th class="num sortable" (click)="repSort.toggle('hospitalCount')">โรงพยาบาล <span class="sort-mark" [class.on]="repSort.isActive('hospitalCount')">{{ repSort.mark('hospitalCount') }}</span></th>
                <th class="num sortable" (click)="repSort.toggle('dueNotInvoicedPeriods')">งวดยังไม่แจ้ง <span class="sort-mark" [class.on]="repSort.isActive('dueNotInvoicedPeriods')">{{ repSort.mark('dueNotInvoicedPeriods') }}</span></th>
                <th class="num sortable" (click)="repSort.toggle('invoiceAmount')">ออกใบแจ้งหนี้ <span class="sort-mark" [class.on]="repSort.isActive('invoiceAmount')">{{ repSort.mark('invoiceAmount') }}</span></th>
                <th class="num sortable" (click)="repSort.toggle('chequeAmount')">รับชำระแล้ว <span class="sort-mark" [class.on]="repSort.isActive('chequeAmount')">{{ repSort.mark('chequeAmount') }}</span></th>
                <th class="num sortable" (click)="repSort.toggle('awaitingAmount')">ค้างรับ <span class="sort-mark" [class.on]="repSort.isActive('awaitingAmount')">{{ repSort.mark('awaitingAmount') }}</span></th>
                <th class="sortable" style="width:140px" (click)="repSort.toggle('collectionRate')">อัตราจัดเก็บ <span class="sort-mark" [class.on]="repSort.isActive('collectionRate')">{{ repSort.mark('collectionRate') }}</span></th>
              </tr>
            </thead>
            <tbody>
              @for (r of sortedReps(); track r.id) {
                <tr>
                  <td><b>{{ r.name }}</b><div class="small muted">{{ r.subLabel }}</div></td>
                  <td class="num">{{ r.hospitalCount | number }}</td>
                  <td class="num">{{ r.dueNotInvoicedPeriods | number }} <span class="small muted">/ {{ r.totalPeriods | number }}</span></td>
                  <td class="num">{{ baht(r.invoiceAmount) }}</td>
                  <td class="num" style="color:var(--green)">{{ baht(r.chequeAmount) }}</td>
                  <td class="num" style="color:var(--amber)">{{ baht(r.awaitingAmount) }}</td>
                  <td>
                    <div class="row" style="gap:6px">
                      <div class="progress" style="flex:1"><span [style.width.%]="r.collectionRate"></span></div>
                      <span class="small">{{ percent(r.collectionRate, 0) }}</span>
                    </div>
                  </td>
                </tr>
              } @empty {
                <tr><td colspan="7" class="empty">ยังไม่มีข้อมูล</td></tr>
              }
            </tbody>
          </table>
        </div>
      </div>

      <!-- uninvoiced list -->
      <div class="card">
        <div class="card-head">
          <h2>งวดที่ถึงรอบแล้วแต่ยังไม่แจ้งหนี้</h2>
          <span class="chip amber">{{ uninvoiced().length | number }} รายการ</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>โรงพยาบาล / สัญญา</th><th>งวด</th><th class="num sortable" (click)="uninvoicedSort.toggle('estimatedAmount')">มูลค่า <span class="sort-mark" [class.on]="uninvoicedSort.isActive('estimatedAmount')">{{ uninvoicedSort.mark('estimatedAmount') }}</span></th><th>เลยกำหนดวางบิล</th></tr></thead>
            <tbody>
              @for (p of topUninvoiced(); track p.id) {
                <tr class="clickable" [routerLink]="['/contracts', p.contractId]">
                  <td><b>{{ p.hospitalName }}</b><div class="small muted">{{ p.contractNo }} · {{ p.repName }}</div></td>
                  <td>{{ thaiDate(p.periodStart) }}</td>
                  <td class="num">{{ baht(p.estimatedAmount) }}</td>
                  <td>
                    @if (p.daysOverdue > 0) {
                      <span class="chip red">{{ p.daysOverdue }} วัน</span>
                    } @else {
                      <span class="chip">ตามกำหนด</span>
                    }
                  </td>
                </tr>
              } @empty {
                <tr><td colspan="4" class="empty">ไม่มีงวดค้างแจ้งหนี้</td></tr>
              }
            </tbody>
          </table>
        </div>
      </div>
    }
  `,
  styles: `
    /* กล่องสรุป 5 กล่อง จอกว้างอยู่แถวเดียว จอแคบแบ่งเป็นแถวละ 3 และ 2 ให้เต็มแถวพอดี */
    .grid-kpi.kpi-5 { grid-template-columns: repeat(5, minmax(0, 1fr)); transition: opacity .15s; }
    .grid-kpi.kpi-5.is-loading { opacity: .55; }
    @media (max-width: 1379px) {
      .grid-kpi.kpi-5 { grid-template-columns: repeat(6, minmax(0, 1fr)); }
      .kpi-5 > .kpi { grid-column: span 2; }
      .kpi-5 > .kpi:nth-child(n + 4) { grid-column: span 3; }
    }
    @media (max-width: 639px) {
      .kpi-5 > .kpi, .kpi-5 > .kpi:nth-child(n + 4) { grid-column: span 3; }
      .kpi-5 > .kpi:last-child { grid-column: 1 / -1; }
    }
    @media (max-width: 479px) {
      .kpi-5 > .kpi, .kpi-5 > .kpi:nth-child(n + 4) { grid-column: 1 / -1; }
    }
    .sortable { cursor: pointer; user-select: none; white-space: nowrap; }
    .sortable:hover { color: var(--brand); }
    .sort-mark { display: inline-block; width: 1em; text-align: center; opacity: .45; }
    .sort-mark.on { opacity: 1; color: var(--brand); }
    .kpi-link { display: block; color: inherit; text-decoration: none; }
    .kpi-link:hover { border-color: var(--violet); text-decoration: none; }
  `,

})
export class DashboardComponent {
  private api = inject(ApiService);
  readonly auth = inject(AuthService);

  readonly overview = signal<Overview | null>(null);
  readonly repAreas = signal<RepArea[]>([]);
  readonly repId = signal<string | null>(null);
  readonly province = signal<string | null>(null);

  // เลือกผู้แทนแล้ว เหลือเฉพาะจังหวัดของโรงพยาบาลที่ผู้แทนคนนั้นดูแล
  readonly provinceOptions = computed<SearchOption[]>(() => {
    const repId = this.repId();
    const counts = new Map<string, number>();
    for (const a of this.repAreas()) {
      if (repId && a.repId !== repId) continue;
      const key = a.province ?? 'NONE';
      counts.set(key, (counts.get(key) ?? 0) + a.hospitalCount);
    }
    return [...counts].map(([value, count]) => ({
      value,
      label: value === 'NONE' ? 'ยังไม่ระบุจังหวัด' : value,
      sub: `${count.toLocaleString()} แห่ง`,
    }));
  });

  // เลือกจังหวัดแล้ว เหลือเฉพาะผู้แทนที่ดูแลโรงพยาบาลในจังหวัดนั้น
  readonly repIdsInProvince = computed<string[] | null>(() => {
    const province = this.province();
    if (!province) return null;
    return this.repAreas()
      .filter((a) => (a.province ?? 'NONE') === province)
      .flatMap((a) => (a.repId ? [a.repId] : []));
  });
  readonly categories = signal<Category[]>([]);
  readonly uninvoiced = signal<UninvoicedPeriod[]>([]);
  readonly loading = signal(true);

  category = '';
  // เริ่มต้นเว้นว่างไว้ ดึงข้อมูลทั้งหมด ผู้ใช้เลือกช่วงเดือนเอง
  monthFrom = '';
  monthTo = '';

  readonly baht = baht;
  readonly compactBaht = compactBaht;
  readonly percent = percent;
  readonly thaiDate = thaiDate;

  // สีของกลุ่มอายุหนี้ ใช้ชุดเดียวกับหน้ากราฟการจ่ายเงิน
  bucketColor(bucket: string) {
    return MONTH_BUCKETS[bucket as MonthBucket]?.color ?? '#8fa6c2';
  }

  readonly maxAging = computed(() => Math.max(1, ...(this.overview()?.aging.map((a) => a.amount) ?? [1])));

  // ตอนเปิดหน้ายังไม่เลือกคอลัมน์ ใช้ลำดับจากเซิร์ฟเวอร์
  // ผู้แทนเรียงตามยอดค้างรับมากไปน้อย หมวดหมู่เรียงตามลำดับที่ตั้งไว้
  readonly repSort = new TableSort<RepSortKey>();
  readonly categorySort = new TableSort<CategorySortKey>();
  readonly uninvoicedSort = new TableSort<'estimatedAmount'>();
  readonly sortedReps = computed(() => this.repSort.apply(this.overview()?.byRep ?? []));
  readonly sortedCategories = computed(() => this.categorySort.apply(this.overview()?.byCategory ?? []));
  // เรียงจากทุกงวดก่อน แล้วแสดงแค่ 8 งวดแรก
  readonly topUninvoiced = computed(() => this.uninvoicedSort.apply(this.uninvoiced()).slice(0, 8));

  constructor() {
    forkJoin({ repAreas: this.api.repAreas(), categories: this.api.categories() }).subscribe({
      next: ({ repAreas, categories }) => {
        this.repAreas.set(repAreas);
        this.categories.set(categories);
        this.load();
      },
      error: () => this.load(),
    });
  }

  // ความสูงแท่งเทียบกับแท่งที่ยอดมากที่สุด หักที่ของตัวเลขบนหัวแท่งออกก่อน
  // แท่งสูงสุดจะเต็มพื้นที่พอดี แท่งอื่นสูงตามสัดส่วนจริง
  barHeight(amount: number): string {
    return `calc((100% - 24px) * ${this.barRatio(amount)})`;
  }

  // ตัวเลขยอดเงินวางไว้เหนือหัวแท่งพอดี
  valBottom(amount: number): string {
    return `calc((100% - 24px) * ${this.barRatio(amount)} + 4px)`;
  }

  // ช่วงที่มียอดแต่น้อยมากให้สูงอย่างน้อย 3 เปอร์เซ็นต์ ช่วงที่ไม่มียอดไม่แสดงแท่ง
  private barRatio(amount: number): string {
    if (amount <= 0) return '0';
    return Math.max(0.03, amount / this.maxAging()).toFixed(4);
  }

  load() {
    this.loading.set(true);
    const params = { rep_id: this.repId(), province: this.province(), category: this.category, ...monthRangeParams(this.monthFrom, this.monthTo) };
    forkJoin({
      overview: this.api.overview(params),
      uninvoiced: this.api.uninvoicedPeriods(params),
    }).subscribe({
      next: (res) => {
        this.overview.set(res.overview);
        this.uninvoiced.set(res.uninvoiced);
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }
}

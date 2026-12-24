import { Component, computed, inject, signal } from '@angular/core';
import { SortHeaderComponent } from '../core/sort-header.component';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { Category, CategoryRow, DealKey, NMA_CODE, Overview, UninvoicedPeriod } from '../core/models';
import { baht, bucketColor, compactBaht, monthRangeParams, percent, round2, thaiDate } from '../core/format';
import { ListLoader } from '../core/page-helpers';
import { CategoryPickerComponent, isOnlyCategory } from '../core/category-picker.component';
import { KpiComponent, LoadStateComponent } from '../core/ui.components';
import { AreaFilterComponent, RepProvinceFilter } from '../core/rep-province-filter';
import { TableSort } from '../core/table-sort';
import { MonthRangeComponent } from '../core/month-input.component';
import { DealSplitComponent } from '../core/deal-split.component';
import { DealTabsComponent } from '../core/deal-tabs.component';

// คอลัมน์ที่กดเรียงได้ในตารางสรุปตามผู้แทน
type RepSortKey = 'hospitalCount' | 'dueNotInvoicedPeriods' | 'invoiceAmount' | 'chequeAmount' | 'awaitingAmount' | 'collectionRate';
// คอลัมน์ที่กดเรียงได้ในตารางสรุปตามหมวดหมู่
type CategorySortKey = 'invoiceCount' | 'invoiceAmount' | 'receivedAmount' | 'outstandingAmount' | 'collectionRate';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, MonthRangeComponent, KpiComponent, LoadStateComponent, AreaFilterComponent, SortHeaderComponent, DealSplitComponent, DealTabsComponent, CategoryPickerComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>ภาพรวมการติดตามหนี้</h1>
        <p>สรุปสถานะการแจ้งหนี้ การรับชำระ และอายุหนี้ ข้อมูล ณ วันที่ {{ thaiDate(overview()?.asOf) }}</p>
      </div>
    </div>

    @if (overview(); as ov) {
      <!-- KPI อยู่เหนือตัวกรอง และค้างไว้ระหว่างโหลด ตัวกรองจะได้ไม่ขยับ -->
      <div class="grid grid-kpi kpi-5" [class.is-loading]="list.loading()" style="margin-bottom:14px">
        <div class="kpi violet" app-kpi label="ถึงรอบแล้วยังไม่แจ้งหนี้" [value]="ov.kpi.dueNotInvoicedPeriods | number" unit="งวด"
             [meta]="baht(ov.kpi.dueNotInvoicedAmount) + ' · ยังไม่แจ้งทั้งหมด ' + (ov.kpi.notInvoicedPeriods | number) + ' จาก ' + (ov.kpi.totalPeriods | number) + ' งวด'">
          <app-deal-split [deals]="ov.kpiByDeal" [outsourceOnly]="outsourceOnly" countKey="dueNotInvoicedPeriods" amountKey="dueNotInvoicedAmount" unit="งวด" />
        </div>
        <div class="kpi" app-kpi label="ใบแจ้งหนี้ที่ออกแล้ว" [value]="ov.kpi.invoiceCount | number" unit="ใบ" [meta]="baht(ov.kpi.invoiceAmount)">
          <app-deal-split [deals]="ov.kpiByDeal" [outsourceOnly]="outsourceOnly" countKey="invoiceCount" amountKey="invoiceAmount" />
        </div>
        <div class="kpi green" app-kpi label="รับชำระแล้ว (เงินเข้าแล้ว)" [value]="compactBaht(ov.kpi.chequeAmount)"
             [meta]="'คิดเป็น ' + percent(ov.kpi.collectionRate) + ' ของเงินที่ต้องได้รับ' + (ov.kpi.whtAmount ? ' · หัก ณ ที่จ่าย ' + baht(ov.kpi.whtAmount) : '')">
          <app-deal-split [deals]="ov.kpiByDeal" [outsourceOnly]="outsourceOnly" amountKey="receivedAmount" />
        </div>
        <div class="kpi amber" app-kpi label="ค้างรับเงิน" [value]="ov.kpi.awaitingCount | number" unit="ใบ" [meta]="baht(ov.kpi.awaitingAmount)">
          <app-deal-split [deals]="ov.kpiByDeal" [outsourceOnly]="outsourceOnly" countKey="awaitingCount" amountKey="awaitingAmount" />
        </div>
        <a class="kpi pink kpi-link" routerLink="/cheques" title="ดูเช็คที่รอเงินเข้า" app-kpi label="เช็ครอเงินเข้า"
           [value]="ov.kpi.pendingChequeCount | number" unit="ใบ" [meta]="baht(ov.kpi.pendingChequeAmount) + ' · ยังไม่นับเป็นรับชำระ'">
          <app-deal-split [deals]="ov.kpiByDeal" [outsourceOnly]="outsourceOnly" countKey="pendingChequeCount" amountKey="pendingChequeAmount" />
        </a>
      </div>
    }

    <div class="filters" style="margin-bottom:14px">
      <app-month-range [(from)]="monthFrom" [(to)]="monthTo" (changed)="load()" />
      <app-area-filter [area]="area" (changed)="load()" />
      <div class="field">
        <label>หมวดหมู่</label>
        <app-category-picker [categories]="categories()" (changed)="onCategoryChange($event)" />
      </div>
      <button class="btn" (click)="load()">↻ รีเฟรช</button>
    </div>

    @if (list.loading() || list.error()) {
      <app-load-state [error]="list.error()" />
    } @else if (overview(); as ov) {
      <div style="margin-bottom:14px">
        <!-- สรุปตามหมวดหมู่ -->
        <div class="card">
          <div class="card-head deal-head">
            <h2>สรุปตามหมวดหมู่สินค้า</h2>
            <app-deal-tabs [(value)]="categoryTab" />
            <a routerLink="/invoice-report" class="small">ดูรายงานใบแจ้งหนี้ →</a>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>หมวดหมู่</th>
                  <th class="num" appSort="invoiceCount" [sort]="categorySort">จำนวนใบแจ้งหนี้ที่ออก</th>
                  <th class="num" appSort="invoiceAmount" [sort]="categorySort">จำนวนยอดที่ออกใบแจ้งหนี้</th>
                  <th class="num" appSort="receivedAmount" [sort]="categorySort">รับชำระแล้ว</th>
                  <th class="num" appSort="outstandingAmount" [sort]="categorySort">ค้างรับ</th>
                  <th style="width:140px" appSort="collectionRate" [sort]="categorySort">อัตราจัดเก็บ</th>
                </tr>
              </thead>
              <tbody>
                @for (c of sortedCategories(); track c.code) {
                  <tr>
                    <td>
                      <span class="chip blue">{{ c.code }}</span>
                      <span class="small"> {{ c.name }}</span>
                    </td>
                    <ng-container [ngTemplateOutlet]="categoryCells" [ngTemplateOutletContext]="{ $implicit: c }" />
                  </tr>
                } @empty {
                  <tr><td colspan="6" class="empty">ไม่มีข้อมูลตามเงื่อนไข</td></tr>
                }
              </tbody>
              @if (categoryRows().length) {
                <tfoot>
                  <tr class="sum-row">
                    <td>รวม</td>
                    <ng-container [ngTemplateOutlet]="categoryCells" [ngTemplateOutletContext]="{ $implicit: categoryTotal() }" />
                  </tr>
                  @if (nmaRow(); as n) {
                    <tr class="nma-row">
                      <td><span class="small muted">ในจำนวนนี้เป็นของโคราช</span> <span class="chip blue" style="margin-left:4px">{{ n.code }}</span></td>
                      <ng-container [ngTemplateOutlet]="categoryCells" [ngTemplateOutletContext]="{ $implicit: n }" />
                    </tr>
                  }
                </tfoot>
              }
            </table>
            <!-- ช่องตัวเลขของแถวหมวด แถวรวม และแถวโคราช ใช้ร่วมกัน -->
            <ng-template #categoryCells let-c>
              <td class="num">{{ c.invoiceCount | number }}</td>
              <td class="num">{{ baht(c.invoiceAmount) }}</td>
              <td class="num" style="color:var(--green)">{{ baht(c.receivedAmount) }}@if (c.whtAmount) {<div class="small muted">หัก ณ ที่จ่าย {{ baht(c.whtAmount) }}</div>}</td>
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
            </ng-template>
          </div>
        </div>
      </div>

      <div class="grid grid-3" style="margin-bottom:14px;align-items:start">
        <!-- aging -->
        <div class="card" style="grid-column: span 2">
          <div class="card-head deal-head">
            <h2>อายุหนี้ (Aging)</h2>
            <app-deal-tabs [(value)]="agingTab" />
            <span class="small muted">ใบที่ยังค้าง นับเดือนจากเดือนที่ออกใบแจ้งหนี้</span>
          </div>
          <div class="card-body">
            <div class="bar-chart">
              @for (a of ov.aging[agingTab()]; track a.bucket) {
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
              <span class="muted small">ถึง รพ. แล้ว {{ ov.kpi.deliveredCount | number }} จาก {{ ov.kpi.invoiceCount | number }} ใบ</span>
              <b>{{ percent(ov.kpi.deliveryRate) }}</b>
            </div>
            <div class="progress green"><span [style.width.%]="ov.kpi.deliveryRate"></span></div>
            <div class="divider"></div>
            <div class="row between"><span class="muted small">ยังไม่ถึง รพ. / ไม่มีหลักฐานส่ง</span><b style="color:var(--amber)">{{ ov.kpi.undeliveredCount | number }} ใบ</b></div>
            <div class="row between" style="margin-top:8px"><span class="muted small">มูลค่ายังไม่ถึง รพ.</span><b>{{ baht(ov.kpi.undeliveredAmount) }}</b></div>
            <div class="divider"></div>
            <div class="row between"><span class="muted small">ใบแจ้งหนี้ที่ยังไม่แนบไฟล์</span><b>{{ ov.kpi.invoicesWithoutFile | number }} ใบ</b></div>
            <div class="row between" style="margin-top:8px"><span class="muted small">สัญญาใกล้หมดอายุ (90 วัน)</span><b>{{ ov.kpi.expiringSoonCount | number }} สัญญา</b></div>
          </div>
        </div>
      </div>

      <!-- by rep -->
      <div class="card" style="margin-bottom:14px">
        <div class="card-head deal-head">
          <h2>สรุปตามผู้แทนพื้นที่</h2>
          <app-deal-tabs [(value)]="repTab" />
          <a routerLink="/reports" class="small">ดูรายงานทั้งหมด →</a>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>ผู้แทน</th>
                <th class="num" appSort="hospitalCount" [sort]="repSort">โรงพยาบาล</th>
                <th class="num" appSort="dueNotInvoicedPeriods" [sort]="repSort">งวดยังไม่แจ้ง</th>
                <th class="num" appSort="invoiceAmount" [sort]="repSort">ออกใบแจ้งหนี้</th>
                <th class="num" appSort="chequeAmount" [sort]="repSort">รับชำระแล้ว</th>
                <th class="num" appSort="awaitingAmount" [sort]="repSort">ค้างรับ</th>
                <th style="width:140px" appSort="collectionRate" [sort]="repSort">อัตราจัดเก็บ</th>
              </tr>
            </thead>
            <tbody>
              @for (r of sortedReps(); track r.id) {
                <tr>
                  <td><b>{{ r.name }}</b><div class="small muted">{{ r.subLabel }}</div></td>
                  <td class="num">{{ r.hospitalCount | number }}</td>
                  <td class="num">{{ r.dueNotInvoicedPeriods | number }} <span class="small muted">/ {{ r.totalPeriods | number }}</span></td>
                  <td class="num">{{ baht(r.invoiceAmount) }}</td>
                  <td class="num" style="color:var(--green)">{{ baht(r.chequeAmount) }}@if (r.whtAmount) {<div class="small muted">หัก ณ ที่จ่าย {{ baht(r.whtAmount) }}</div>}</td>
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
            <thead><tr><th>โรงพยาบาล / สัญญา</th><th>งวด</th><th class="num" appSort="estimatedAmount" [sort]="uninvoicedSort">มูลค่า</th><th appSort="daysOverdue" [sort]="uninvoicedSort">เลยกำหนดวางบิล</th></tr></thead>
            <tbody>
              @for (p of topUninvoiced(); track p.id) {
                <tr class="clickable" [routerLink]="['/contracts', p.contractId]">
                  <td><b>{{ p.hospitalName }}</b><div class="small muted">{{ p.contractNo }} · {{ p.repName }}</div></td>
                  <td>{{ thaiDate(p.periodStart) }}</td>
                  <td class="num">@if (p.contractType === 'HIRE') { <span class="muted small">กรอกตอนออกใบ</span> } @else { {{ baht(p.estimatedAmount) }} }</td>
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
    /* แถวรวมท้ายตารางหมวดหมู่ และแถวยอดของโคราชที่รวมอยู่ในนั้นแล้ว */
    .sum-row td { font-weight: 700; background: #f8fafc; border-top: 2px solid var(--line); }
    .nma-row td { border-top: 1px dashed var(--line); }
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
    /* ดันส่วนเช่าและขายลงชิดล่าง เส้นคั่นของทุกกล่องจะได้ตรงกัน */
    .kpi-5 > .kpi { display: flex; flex-direction: column; }
    .kpi-link { color: inherit; text-decoration: none; }
    .kpi-link:hover { border-color: var(--tone); text-decoration: none; }
  `,

})
export class DashboardComponent {
  private api = inject(ApiService);
  readonly auth = inject(AuthService);

  readonly overview = signal<Overview | null>(null);
  readonly area = new RepProvinceFilter();
  readonly categories = signal<Category[]>([]);
  readonly uninvoiced = signal<UninvoicedPeriod[]>([]);
  readonly list = new ListLoader();

  category = '';
  // เลือกแค่หมวดงานจ้าง กล่องสรุปแสดงแค่บรรทัดงานจ้าง
  outsourceOnly = false;

  onCategoryChange(value: string) {
    this.category = value;
    this.outsourceOnly = isOnlyCategory(value, 'OUTSOURCE');
    this.load();
  }
  // เริ่มต้นเว้นว่างไว้ ดึงข้อมูลทั้งหมด ผู้ใช้เลือกช่วงเดือนเอง
  monthFrom = '';
  monthTo = '';

  readonly baht = baht;
  readonly compactBaht = compactBaht;
  readonly percent = percent;
  readonly thaiDate = thaiDate;

  // สีของกลุ่มอายุหนี้ ใช้ชุดเดียวกับหน้ากราฟการจ่ายเงิน
  readonly bucketColor = bucketColor;

  readonly maxAging = computed(() => Math.max(1, ...(this.overview()?.aging[this.agingTab()].map((a) => a.amount) ?? [1])));

  // ตอนเปิดหน้ายังไม่เลือกคอลัมน์ ใช้ลำดับจากเซิร์ฟเวอร์
  // ผู้แทนเรียงตามยอดค้างรับมากไปน้อย หมวดหมู่เรียงตามลำดับที่ตั้งไว้
  readonly repSort = new TableSort<RepSortKey>('awaitingAmount');
  readonly categorySort = new TableSort<CategorySortKey>();
  readonly uninvoicedSort = new TableSort<'estimatedAmount' | 'daysOverdue'>('daysOverdue');
  readonly sortedReps = computed(() => this.repSort.apply(this.overview()?.byRep[this.repTab()] ?? []));
  // แต่ละตารางเลือกเช่า ขาย งานจ้าง หรือรวมแยกกัน
  readonly categoryTab = signal<DealKey>('all');
  readonly agingTab = signal<DealKey>('all');
  readonly repTab = signal<DealKey>('all');
  private readonly categoryData = computed(() => this.overview()?.byCategory[this.categoryTab()] ?? []);
  // NMA เป็นกลุ่มโรงพยาบาล ใบของโคราชอยู่ในหมวดสินค้าอยู่แล้ว จึงแยกออกจากแถวหมวด ไม่ให้นับซ้ำ
  readonly categoryRows = computed(() => this.categoryData().filter((c) => c.code !== NMA_CODE));
  readonly sortedCategories = computed(() => this.categorySort.apply(this.categoryRows()));
  readonly categoryTotal = computed(() => this.sumCategories(this.categoryRows()));
  // ถ้าทุกใบเป็นของโคราช แถวนี้จะซ้ำกับแถวรวม จึงไม่แสดง
  readonly nmaRow = computed(() => {
    const row = this.categoryData().find((c) => c.code === NMA_CODE);
    return row?.invoiceCount && row.invoiceCount !== this.categoryTotal().invoiceCount ? row : null;
  });
  // เรียงจากทุกงวดก่อน แล้วแสดงแค่ 8 งวดแรก
  readonly topUninvoiced = computed(() => this.uninvoicedSort.apply(this.uninvoiced()).slice(0, 8));

  constructor() {
    // โหลดตัวเลือกของตัวกรองพร้อมกับตัวเลขในหน้า ไม่ต้องรอกัน
    this.api.categories().subscribe((rows) => this.categories.set(rows));
    this.load();
  }

  // อัตราจัดเก็บของแถวรวมคิดแบบเดียวกับเซิร์ฟเวอร์ คือไม่นับหัก ณ ที่จ่าย
  private sumCategories(rows: CategoryRow[]): CategoryRow {
    const sum = (key: Exclude<keyof CategoryRow, 'code' | 'name'>) => round2(rows.reduce((total, r) => total + r[key], 0));
    const invoiceAmount = sum('invoiceAmount');
    const receivedAmount = sum('receivedAmount');
    const whtAmount = sum('whtAmount');
    const expected = invoiceAmount - whtAmount;
    return {
      code: '', name: '', invoiceAmount, receivedAmount, whtAmount,
      invoiceCount: sum('invoiceCount'),
      outstandingAmount: sum('outstandingAmount'),
      outstandingCount: sum('outstandingCount'),
      collectionRate: expected > 0 ? round2((receivedAmount / expected) * 100) : 0,
    };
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
    const params = { rep_id: this.area.repId(), province: this.area.province(), category: this.category, ...monthRangeParams(this.monthFrom, this.monthTo) };
    const request = forkJoin({
      overview: this.api.overview(params),
      uninvoiced: this.api.uninvoicedPeriods(params),
    });
    this.list.run(request, (res) => {
      this.overview.set(res.overview);
      this.uninvoiced.set(res.uninvoiced);
    });
  }
}

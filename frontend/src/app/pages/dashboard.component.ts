import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { Category, Overview, Region, UninvoicedPeriod, UnpaidInvoice, User } from '../core/models';
import { MONTH_BUCKETS, MonthBucket, baht, compactBaht, money, percent, thaiDate, thaiDateShort, todayIso } from '../core/format';
import { MonthInputComponent } from '../core/month-input.component';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, MonthInputComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>ภาพรวมการติดตามหนี้</h1>
        <p>สรุปสถานะการแจ้งหนี้ การรับชำระ และอายุหนี้ ข้อมูล ณ วันที่ {{ thaiDate(overview()?.asOf) }}</p>
      </div>
      <div class="filters">
        <div class="field" style="flex:0 0 170px">
          <label>ตั้งแต่เดือน</label>
          <app-month-input ariaLabel="ตั้งแต่เดือน" placeholder="เริ่มต้น" [(ngModel)]="monthFrom" (ngModelChange)="load()" />
        </div>
        <div class="field" style="flex:0 0 170px">
          <label>ถึงเดือน</label>
          <app-month-input ariaLabel="ถึงเดือน" placeholder="ปัจจุบัน" [(ngModel)]="monthTo" (ngModelChange)="load()" />
        </div>
        @if (!auth.isRep()) {
        <div class="field">
          <label>ภาค</label>
          <select [(ngModel)]="regionId" (ngModelChange)="load()">
            <option [ngValue]="null">ทุกภาค</option>
            @for (r of regions(); track r.id) { <option [ngValue]="r.id">{{ r.name }}</option> }
          </select>
        </div>
        }
        @if (!auth.isRep()) {
        <div class="field">
          <label>ผู้แทน</label>
          <select [(ngModel)]="repId" (ngModelChange)="load()">
            <option [ngValue]="null">ทุกคน</option>
            @for (u of reps(); track u.id) { <option [ngValue]="u.id">{{ u.fullName }}</option> }
          </select>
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
    </div>

    @if (loading()) {
      <div class="card"><div class="empty">กำลังโหลดข้อมูล…</div></div>
    } @else if (overview(); as ov) {
      <!-- KPI -->
      <div class="grid grid-kpi kpi-6" style="margin-bottom:14px">
        <div class="kpi violet">
          <div class="bar"></div>
          <div class="label">ถึงรอบแล้วยังไม่แจ้งหนี้</div>
          <div class="value">{{ ov.kpi.dueNotInvoicedPeriods | number }}<small> งวด</small></div>
          <div class="meta">{{ baht(ov.kpi.dueNotInvoicedAmount) }} · ยังไม่แจ้งทั้งหมด {{ ov.kpi.notInvoicedPeriods | number }} จาก {{ ov.kpi.totalPeriods | number }} งวด</div>
        </div>
        <div class="kpi">
          <div class="bar"></div>
          <div class="label">มูลค่าคงเหลือในสัญญา</div>
          <div class="value">{{ compactBaht(ov.kpi.remainingValue) }}</div>
          <div class="meta">ยังไม่ออกใบแจ้งหนี้ · ตามราคาในสัญญา</div>
        </div>
        <div class="kpi">
          <div class="bar"></div>
          <div class="label">ใบแจ้งหนี้ที่ออกแล้ว</div>
          <div class="value">{{ ov.kpi.invoiceCount | number }}<small> ใบ</small></div>
          <div class="meta">{{ baht(ov.kpi.invoiceAmount) }}</div>
        </div>
        <div class="kpi green">
          <div class="bar"></div>
          <div class="label">รับชำระแล้ว (เงินเข้าแล้ว)</div>
          <div class="value">{{ compactBaht(ov.kpi.chequeAmount) }}</div>
          <div class="meta">คิดเป็น {{ percent(ov.kpi.collectionRate) }} ของยอดที่ออกใบแจ้งหนี้</div>
        </div>
        <div class="kpi amber">
          <div class="bar"></div>
          <div class="label">ค้างรับเงิน</div>
          <div class="value">{{ ov.kpi.awaitingCount | number }}<small> ใบ</small></div>
          <div class="meta">{{ baht(ov.kpi.awaitingAmount) }}</div>
        </div>
        <a class="kpi violet kpi-link" routerLink="/cheques" title="ดูเช็คที่รอเงินเข้า">
          <div class="bar"></div>
          <div class="label">เช็ครอเงินเข้า</div>
          <div class="value">{{ ov.kpi.pendingChequeCount | number }}<small> ใบ</small></div>
          <div class="meta">{{ baht(ov.kpi.pendingChequeAmount) }} · ยังไม่นับเป็นรับชำระ</div>
        </a>
      </div>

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
                  <th>หมวดหมู่</th><th class="num">ใบแจ้งหนี้</th><th class="num">ออกใบแจ้งหนี้</th>
                  <th class="num">รับชำระแล้ว</th><th class="num">ค้างรับ</th><th class="num">เกินกำหนด</th>
                  <th style="width:120px">อัตราจัดเก็บ</th>
                </tr>
              </thead>
              <tbody>
                @for (c of ov.byCategory; track c.code) {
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
                    <td class="num" style="color:var(--red)">{{ baht(c.overdueAmount) }}</td>
                    <td>
                      <div class="row" style="gap:6px">
                        <div class="progress" style="flex:1"><span [style.width.%]="c.collectionRate"></span></div>
                        <span class="small">{{ percent(c.collectionRate, 0) }}</span>
                      </div>
                    </td>
                  </tr>
                } @empty {
                  <tr><td colspan="7" class="empty">ยังไม่มีใบแจ้งหนี้</td></tr>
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
                <th>ผู้แทน</th><th class="num">โรงพยาบาล</th>
                <th class="num">งวดยังไม่แจ้ง</th><th class="num">มูลค่าคงเหลือ</th>
                <th class="num">ออกใบแจ้งหนี้</th><th class="num">รับชำระแล้ว</th>
                <th class="num">ค้างรับ</th><th class="num">เกินกำหนด</th><th style="width:120px">อัตราจัดเก็บ</th>
              </tr>
            </thead>
            <tbody>
              @for (r of ov.byRep; track r.id) {
                <tr>
                  <td><b>{{ r.name }}</b><div class="small muted">{{ r.subLabel }}</div></td>
                  <td class="num">{{ r.hospitalCount | number }}</td>
                  <td class="num">{{ r.dueNotInvoicedPeriods | number }} <span class="small muted">/ {{ r.totalPeriods | number }}</span></td>
                  <td class="num">{{ compactBaht(r.remainingValue) }}</td>
                  <td class="num">{{ baht(r.invoiceAmount) }}</td>
                  <td class="num" style="color:var(--green)">{{ baht(r.chequeAmount) }}</td>
                  <td class="num" style="color:var(--amber)">{{ baht(r.awaitingAmount) }}</td>
                  <td class="num" style="color:var(--red)">{{ baht(r.invoiceOverdueAmount) }}</td>
                  <td>
                    <div class="row" style="gap:6px">
                      <div class="progress" style="flex:1"><span [style.width.%]="r.collectionRate"></span></div>
                      <span class="small">{{ percent(r.collectionRate, 0) }}</span>
                    </div>
                  </td>
                </tr>
              } @empty {
                <tr><td colspan="9" class="empty">ยังไม่มีข้อมูล</td></tr>
              }
            </tbody>
          </table>
        </div>
      </div>

      <div class="grid grid-2">
        <!-- uninvoiced list -->
        <div class="card">
          <div class="card-head">
            <h2>งวดที่ถึงรอบแล้วแต่ยังไม่แจ้งหนี้</h2>
            <span class="chip amber">{{ uninvoiced().length | number }} รายการ</span>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>โรงพยาบาล / สัญญา</th><th>งวด</th><th class="num">มูลค่า</th><th>เลยกำหนดวางบิล</th></tr></thead>
              <tbody>
                @for (p of uninvoiced().slice(0, 8); track p.id) {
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

        <!-- unpaid invoices -->
        <div class="card">
          <div class="card-head">
            <h2>ใบแจ้งหนี้ที่ยังไม่ได้รับเงิน</h2>
            <a routerLink="/invoices" class="small">ดูทั้งหมด →</a>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>เลขที่ / โรงพยาบาล</th><th>ครบกำหนด</th><th class="num">ค้างรับ</th><th>สถานะ</th></tr></thead>
              <tbody>
                @for (i of unpaid().slice(0, 8); track i.id) {
                  <tr class="clickable" [routerLink]="['/invoices', i.id]">
                    <td><b class="mono">{{ i.invoiceNo }}</b><div class="small muted">{{ i.hospitalName }}</div></td>
                    <td>{{ thaiDateShort(i.dueDate) }}</td>
                    <td class="num">{{ baht(i.outstandingAmount) }}</td>
                    <td>
                      @if (i.daysOverdue > 90) { <span class="chip red">เกิน {{ i.daysOverdue }} วัน</span> }
                      @else if (i.daysOverdue > 0) { <span class="chip amber">{{ i.daysOverdue }} วัน</span> }
                      @else { <span class="chip">ยังไม่ครบกำหนด</span> }
                    </td>
                  </tr>
                } @empty {
                  <tr><td colspan="4" class="empty">ไม่มีใบแจ้งหนี้ค้างรับ</td></tr>
                }
              </tbody>
            </table>
          </div>
        </div>
      </div>
    }
  `,
  styles: `
    /* กล่องสรุป 6 กล่อง ให้เต็มแถวพอดี จอแคบค่อยตัดขึ้นบรรทัดใหม่ */
    .grid-kpi.kpi-6 { grid-template-columns: repeat(6, minmax(0, 1fr)); }
    @media (max-width: 1379px) { .grid-kpi.kpi-6 { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
    @media (max-width: 639px) { .grid-kpi.kpi-6 { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 479px) { .grid-kpi.kpi-6 { grid-template-columns: minmax(0, 1fr); } }
    .kpi-link { display: block; color: inherit; text-decoration: none; }
    .kpi-link:hover { border-color: var(--violet); text-decoration: none; }
  `,

})
export class DashboardComponent {
  private api = inject(ApiService);
  readonly auth = inject(AuthService);

  readonly overview = signal<Overview | null>(null);
  readonly regions = signal<Region[]>([]);
  readonly reps = signal<User[]>([]);
  readonly categories = signal<Category[]>([]);
  readonly uninvoiced = signal<UninvoicedPeriod[]>([]);
  readonly unpaid = signal<UnpaidInvoice[]>([]);
  readonly loading = signal(true);

  regionId: number | null = null;
  repId: string | null = null;
  category = '';
  // ค่าเริ่มต้นคือเดือนมกราคมของปีนี้ถึงเดือนนี้ เหมือนหน้ารายงานใบแจ้งหนี้
  monthFrom = todayIso().slice(0, 4) + '-01';
  monthTo = todayIso().slice(0, 7);

  readonly baht = baht;
  readonly compactBaht = compactBaht;
  readonly percent = percent;
  readonly money = money;
  readonly thaiDate = thaiDate;
  readonly thaiDateShort = thaiDateShort;

  // สีของกลุ่มอายุหนี้ ใช้ชุดเดียวกับหน้ากราฟการจ่ายเงิน
  bucketColor(bucket: string) {
    return MONTH_BUCKETS[bucket as MonthBucket]?.color ?? '#8fa6c2';
  }

  readonly maxAging = computed(() => Math.max(1, ...(this.overview()?.aging.map((a) => a.amount) ?? [1])));

  constructor() {
    forkJoin({ regions: this.api.regions(), users: this.api.users(), categories: this.api.categories() }).subscribe({
      next: ({ regions, users, categories }) => {
        this.regions.set(regions);
        this.categories.set(categories);
        this.reps.set(users.filter((u) => u.role === 'REP'));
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

  // แปลงเดือนที่เลือกเป็นช่วงวันที่ ตั้งแต่วันแรกถึงวันสุดท้ายของเดือน
  private monthRange() {
    let dateTo = '';
    if (this.monthTo) {
      const [year, month] = this.monthTo.split('-').map(Number);
      const lastDay = new Date(year, month, 0).getDate();
      dateTo = `${this.monthTo}-${String(lastDay).padStart(2, '0')}`;
    }
    return { date_from: this.monthFrom ? `${this.monthFrom}-01` : '', date_to: dateTo };
  }

  load() {
    this.loading.set(true);
    const params = { region_id: this.regionId, rep_id: this.repId, category: this.category, ...this.monthRange() };
    forkJoin({
      overview: this.api.overview(params),
      uninvoiced: this.api.uninvoicedPeriods(params),
      unpaid: this.api.unpaidInvoices(params),
    }).subscribe({
      next: (res) => {
        this.overview.set(res.overview);
        this.uninvoiced.set(res.uninvoiced);
        this.unpaid.set(res.unpaid);
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }
}

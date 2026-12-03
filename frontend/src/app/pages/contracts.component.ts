import { Component, DestroyRef, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { Pager, PagerComponent } from '../core/pager.component';
import { AuthService } from '../core/auth.service';
import { errorMessage } from '../core/auth.interceptor';
import { Contract, Region, User } from '../core/models';
import { BILLING_CYCLE_LABEL, CONTRACT_STATUS_LABEL, CONTRACT_TYPE_LABEL, CONTRACT_TYPE_TONE, baht, compactBaht, percent, thaiDate } from '../core/format';

@Component({
  selector: 'app-contracts',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, PagerComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>สัญญาเช่า / ใบสั่งซื้อ</h1>
        <p>ติดตามงวดการเรียกเก็บทั้งหมดในสัญญา และส่วนที่ยังไม่ได้แจ้งหนี้</p>
      </div>
      @if (auth.canEdit()) {
        <a class="btn primary" routerLink="/contracts/new">+ สร้างสัญญา</a>
      }
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-body">
        <div class="filters">
          <div class="field" style="flex:1;min-width:220px">
            <label>ค้นหา</label>
            <input [(ngModel)]="search" (ngModelChange)="debouncedLoad()" placeholder="เลขที่ PO / ใบแจ้งหนี้ / ใบเสร็จ / ชื่อโรงพยาบาล" />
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
            <label>ประเภท</label>
            <select [(ngModel)]="type" (ngModelChange)="load()">
              <option value="">ทั้งหมด</option>
              @for (t of contractTypes; track t.value) { <option [value]="t.value">{{ t.label }}</option> }
            </select>
          </div>
          <div class="field">
            <label>สถานะ</label>
            <select [(ngModel)]="status" (ngModelChange)="load()">
              <option value="">ทั้งหมด</option>
              <option value="ACTIVE">ใช้งาน</option>
              <option value="COMPLETED">สิ้นสุด</option>
              <option value="CANCELLED">ยกเลิก</option>
            </select>
          </div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>เลขที่สัญญา / โรงพยาบาล</th>
              <th>ประเภท</th>
              <th>ระยะสัญญา</th>
              <th class="num">ค่าเช่า</th>
              <th style="width:170px">ความคืบหน้างวด</th>
              <th class="num">ค้างรับ</th>
              <th class="num">มูลค่าคงเหลือ (ก่อน VAT)</th>
              <th>ผู้แทน</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            @if (loading()) {
              <tr><td colspan="9" class="empty">กำลังโหลด…</td></tr>
            }
            @for (c of pager.rows(); track c.id) {
              <tr class="clickable" [routerLink]="['/contracts', c.id]">
                <td>
                  <b class="mono">{{ c.contractNo }}</b>
                  @if (c.status !== 'ACTIVE') {
                    <span [class]="'chip ' + statusLabel(c.status).tone" style="margin-left:6px">{{ statusLabel(c.status).text }}</span>
                  }
                  <div class="small muted">{{ c.hospitalName || 'ไม่ระบุลูกค้า' }}</div>
                </td>
                <td>
                  <span [class]="'chip ' + contractTypeTone(c.contractType)">{{ contractType(c.contractType) }}</span>
                  <div class="small muted" style="margin-top:3px">{{ c.pricingMode === 'FIXED' ? 'เหมารายงวด' : 'จ่ายตามใช้' }}</div>
                </td>
                <td>
                  <div>{{ thaiDate(c.startDate) }}</div>
                  <div class="small muted">{{ c.startDate && !c.endDate ? 'ไม่มีกำหนดสิ้นสุด' : 'ถึง ' + thaiDate(c.endDate) }} · {{ cycle(c.billingCycle) }}</div>
                </td>
                <td class="num">
                  @if (c.pricingMode === 'FIXED') {
                    {{ baht(c.periodAmount) }}<div class="small muted">/ งวด ก่อน VAT</div>
                    <div class="small muted">รวม VAT {{ baht(withVat(c.periodAmount, c.vatRate)) }}</div>
                  } @else {
                    {{ baht(c.unitPrice) }}<div class="small muted">/ {{ c.unitName || 'หน่วย' }}</div>
                  }
                </td>
                <td>
                  <div class="row between small" style="margin-bottom:4px">
                    <span>{{ c.invoicedPeriods | number }}/{{ c.totalPeriods | number }} งวด</span>
                    <span class="muted">{{ percent(c.totalPeriods ? (c.invoicedPeriods / c.totalPeriods) * 100 : 0, 0) }}</span>
                  </div>
                  <div class="progress"><span [style.width.%]="c.totalPeriods ? (c.invoicedPeriods / c.totalPeriods) * 100 : 0"></span></div>
                </td>
                <td class="num" style="color:var(--amber)">{{ compactBaht(c.outstandingAmount) }}</td>
                <td class="num">
                  {{ compactBaht(c.remainingValue) }}
                  @if (c.remainingValue) { <div class="small muted">รวม VAT {{ compactBaht(withVat(c.remainingValue, c.vatRate)) }}</div> }
                </td>
                <td>{{ c.repName || '—' }}<div class="small muted">{{ c.regionName }}</div></td>
                <td class="num">
                  @if (c.status !== 'CANCELLED') {
                    <a class="btn sm" target="_blank" rel="noopener" (click)="$event.stopPropagation()"
                       [routerLink]="['/print/contract', c.id]">พิมพ์ใบสั่งซื้อ</a>
                  }
                </td>
              </tr>
            } @empty {
              @if (loadError()) {
                <tr><td colspan="9" class="empty">โหลดข้อมูลไม่สำเร็จ: {{ loadError() }}</td></tr>
              } @else if (!loading()) {
                <tr><td colspan="9" class="empty">ไม่พบสัญญาตามเงื่อนไข</td></tr>
              }
            }
          </tbody>
        </table>
      </div>
      <app-pager [pager]="pager" />
    </div>
  `,
})
export class ContractsComponent {
  // ข้อความเมื่อโหลดรายการไม่สำเร็จ แยกจากกรณีไม่มีข้อมูลจริง
  readonly loadError = signal('');
  private api = inject(ApiService);
  readonly auth = inject(AuthService);

  readonly contracts = signal<Contract[]>([]);
  // แบ่งรายการในตารางเป็นหน้า หน้าละ 10 รายการ
  readonly pager = new Pager(this.contracts, 10);
  readonly regions = signal<Region[]>([]);
  readonly reps = signal<User[]>([]);
  readonly loading = signal(true);

  search = '';
  regionId: number | null = null;
  repId: string | null = null;
  status = '';
  type = '';
  // ตัวเลือกประเภทสัญญา ใช้ชื่อเดียวกับที่แสดงในตาราง
  readonly contractTypes = Object.entries(CONTRACT_TYPE_LABEL).map(([value, label]) => ({ value, label }));

  readonly baht = baht;
  readonly compactBaht = compactBaht;
  readonly percent = percent;
  readonly thaiDate = thaiDate;
  readonly contractType = (t: string) => CONTRACT_TYPE_LABEL[t] ?? t;
  readonly contractTypeTone = (t: string) => CONTRACT_TYPE_TONE[t] ?? '';
  readonly statusLabel = (s: string) => CONTRACT_STATUS_LABEL[s] ?? { text: s, tone: '' };
  readonly cycle = (c: string) => BILLING_CYCLE_LABEL[c] ?? c;

  // ยอดรวม VAT ของสัญญา คิดจากยอดก่อน VAT กับอัตรา VAT ของสัญญา
  withVat(amount: number | null | undefined, rate: number | null | undefined): number {
    return Math.round((Number(amount) || 0) * (100 + (Number(rate) || 0))) / 100;
  }

  private timer?: ReturnType<typeof setTimeout>;
  // ออกจากหน้านี้แล้วยกเลิกการค้นหาที่รออยู่
  private readonly clearTimer = inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));

  constructor() {
    this.api.regions().subscribe((r) => this.regions.set(r));
    this.api.users().subscribe((u) => this.reps.set(u.filter((x) => x.role === 'REP')));
    this.load();
  }

  debouncedLoad() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.load(), 350);
  }

  load() {
    this.pager.reset();
    this.loading.set(true);
    this.loadError.set('');
    this.api
      .contracts({
        search: this.search, region_id: this.regionId, rep_id: this.repId, status: this.status, type: this.type,
        // เลือกทั้งหมด ให้เห็นสัญญาที่ยกเลิกด้วย
        include_cancelled: 'true',
      })
      .subscribe({
        next: (rows) => {
          this.contracts.set(rows);
          this.loading.set(false);
        },
        error: (e) => {
          this.loading.set(false);
          this.loadError.set(errorMessage(e));
        },
      });
  }
}

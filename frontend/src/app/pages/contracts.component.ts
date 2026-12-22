import { Component, computed, inject, signal } from '@angular/core';
import { SortHeaderComponent } from '../core/sort-header.component';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { Pager, PagerComponent } from '../core/pager.component';
import { AuthService } from '../core/auth.service';
import { Contract } from '../core/models';
import { BILLING_CYCLE_LABEL, CONTRACT_STATUS_LABEL, CONTRACT_TYPE_LABEL, CONTRACT_TYPE_TONE, baht, compactBaht, percent, thaiDate, withVat } from '../core/format';
import { ListLoader, debounce } from '../core/page-helpers';
import { TableSort } from '../core/table-sort';
import { AreaFilterComponent, RepProvinceFilter } from '../core/rep-province-filter';
import { TableStateComponent } from '../core/ui.components';

type ContractSortKey = 'price' | 'progress' | 'outstandingAmount';

@Component({
  selector: 'app-contracts',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, PagerComponent, AreaFilterComponent, TableStateComponent, SortHeaderComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>สัญญา</h1>
        <p>ติดตามงวดการเรียกเก็บทั้งหมดในสัญญา และส่วนที่ยังไม่ได้แจ้งหนี้</p>
      </div>
      @if (auth.canEdit()) {
        <a class="btn primary" routerLink="/contracts/new">+ สร้างสัญญา</a>
      }
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-body">
        <div class="filters">
          <div class="field" style="flex:1;min-width:180px">
            <label>ค้นหา</label>
            <input [(ngModel)]="search" (ngModelChange)="debouncedLoad()" placeholder="เลขที่ PO / ใบแจ้งหนี้ / ใบเสร็จ / ชื่อโรงพยาบาล" />
          </div>
          <app-area-filter [area]="area" (changed)="load()" />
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
              <th class="num" appSort="price" [sort]="sort" (sorted)="pager.reset()">ค่าเช่า</th>
              <th style="width:170px" appSort="progress" [sort]="sort" (sorted)="pager.reset()">ความคืบหน้างวด</th>
              <th class="num" appSort="outstandingAmount" [sort]="sort" (sorted)="pager.reset()">ค้างรับ</th>
              <th>ผู้แทน</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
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
                  @if (c.contractType !== 'HIRE') {
                    <div class="small muted" style="margin-top:3px">{{ c.pricingMode === 'FIXED' ? 'เหมารายงวด' : 'จ่ายตามใช้' }}</div>
                  }
                </td>
                <td>
                  <div>{{ thaiDate(c.startDate) }}</div>
                  <div class="small muted">{{ c.startDate && !c.endDate ? 'ไม่มีกำหนดสิ้นสุด' : 'ถึง ' + thaiDate(c.endDate) }} · {{ cycle(c.billingCycle) }}</div>
                </td>
                <td class="num">
                  @if (c.contractType === 'HIRE') {
                    <span class="small muted">กรอกตอนออกใบ</span>
                  } @else if (c.pricingMode === 'FIXED') {
                    {{ baht(c.periodAmount) }}<div class="small muted">/ งวด ก่อน VAT</div>
                    <div class="small muted">รวม VAT {{ baht(withVat(c.periodAmount, c.vatRate)) }}</div>
                  } @else {
                    {{ baht(c.unitPrice) }}<div class="small muted">/ {{ c.unitName || 'หน่วย' }} ก่อน VAT</div>
                    <div class="small muted">รวม VAT {{ baht(withVat(c.unitPrice, c.vatRate)) }}</div>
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
                <td>{{ c.repName || '—' }}<div class="small muted">{{ c.province }}</div></td>
                <td class="num">
                  @if (c.status !== 'CANCELLED') {
                    <a class="btn sm" target="_blank" rel="noopener" (click)="$event.stopPropagation()"
                       [routerLink]="['/print/contract', c.id]">พิมพ์ใบสั่งซื้อ</a>
                  }
                </td>
              </tr>
            } @empty {
              <tr app-table-state [cols]="8" [loading]="list.loading()" [error]="list.error()" empty="ไม่พบสัญญาตามเงื่อนไข"></tr>
            }
          </tbody>
        </table>
      </div>
      <app-pager [pager]="pager" />
    </div>
  `,
})
export class ContractsComponent {
  private api = inject(ApiService);
  readonly auth = inject(AuthService);

  readonly contracts = signal<Contract[]>([]);
  readonly sort = new TableSort<ContractSortKey>('outstandingAmount');
  // เรียงครบทุกสัญญาก่อนแล้วค่อยแบ่งหน้า หน้าละ 10 รายการ
  readonly sortedContracts = computed(() => this.sort.apply(this.contracts().map((c) => ({
    ...c,
    price: Number((c.pricingMode === 'FIXED' ? c.periodAmount : c.unitPrice) ?? 0),
    progress: c.totalPeriods ? c.invoicedPeriods / c.totalPeriods : 0,
  }))));
  readonly pager = new Pager(this.sortedContracts, 10, () => this.list);
  readonly area = new RepProvinceFilter();
  readonly list = new ListLoader();

  search = '';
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

  readonly withVat = withVat;

  // รอพิมพ์เสร็จก่อนค่อยค้นหา
  readonly debouncedLoad = debounce(() => this.load());

  constructor() {
    this.load();
  }

  load() {
    this.pager.reset();
    const request = this.api.contracts({
      search: this.search, province: this.area.province(), rep_id: this.area.repId(), status: this.status, type: this.type,
      // เลือกทั้งหมด ให้เห็นสัญญาที่ยกเลิกด้วย
      include_cancelled: 'true',
    });
    this.list.run(request, (rows) => this.contracts.set(rows));
  }
}

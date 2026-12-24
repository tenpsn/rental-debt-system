import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { tap } from 'rxjs';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { PagerComponent, ServerPager } from '../core/pager.component';
import { KpiComponent, TableStateComponent } from '../core/ui.components';
import { CreditNoteRow } from '../core/models';
import { baht, thaiDateShort } from '../core/format';
import { DateInputComponent } from '../core/date-input.component';
import { debounce } from '../core/page-helpers';
import { AreaFilterComponent, RepProvinceFilter } from '../core/rep-province-filter';
import { SortHeaderComponent } from '../core/sort-header.component';
import { TableSort } from '../core/table-sort';

type CreditNoteSortKey = 'issueDate' | 'totalAmount';

@Component({
  selector: 'app-credit-notes',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, DateInputComponent, PagerComponent, AreaFilterComponent, KpiComponent, TableStateComponent, SortHeaderComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>ใบลดหนี้</h1>
        <p>ออกใบลดหนี้ได้จากปุ่มยกเลิกใบแจ้งหนี้ ในหน้าใบแจ้งหนี้</p>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-body">
        <div class="filters filters-grid" [style.--filter-cols]="auth.isRep() ? 3 : 5">
          <div class="field">
            <label for="cn-search">ค้นหา</label>
            <input id="cn-search" [(ngModel)]="search" (ngModelChange)="debouncedLoad()" placeholder="โรงพยาบาล / เลขที่ใบลดหนี้ / IV / PO" />
          </div>
          <app-area-filter [area]="area" (changed)="load()" />
          <div class="field">
            <label>วันที่ออกตั้งแต่</label>
            <app-date-input [(ngModel)]="from" (ngModelChange)="load()" />
          </div>
          <div class="field">
            <label>ถึงวันที่</label>
            <app-date-input [(ngModel)]="to" (ngModelChange)="load()" />
          </div>
        </div>
      </div>
    </div>

    <div class="grid grid-3" style="margin-bottom:14px">
      <div class="kpi" app-kpi label="ยอดลดหนี้รวม VAT" [value]="baht(sums().totalAmount)" meta="ทุกใบตามตัวกรอง"></div>
      <div class="kpi" app-kpi label="ยอดก่อน VAT" [value]="baht(sums().amount)"></div>
      <div class="kpi" app-kpi label="VAT" [value]="baht(sums().vatAmount)"></div>
    </div>

    <div class="card">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>เลขที่ / โรงพยาบาล</th>
              <th appSort="issueDate" [sort]="sort" (sorted)="load()">วันที่ออก</th>
              <th>ใบเดิม</th>
              <th>ใบใหม่</th>
              <th>เหตุผล</th>
              <th class="num" appSort="totalAmount" [sort]="sort" (sorted)="load()">ยอดรวม VAT</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            @for (r of pager.rows(); track r.id) {
              <tr>
                <td style="min-width:200px">
                  <b class="mono">{{ r.creditNoteNo }}</b>
                  <div class="small muted">{{ r.hospitalName }}</div>
                </td>
                <td class="small">{{ thaiDateShort(r.issueDate) }}</td>
                <td class="small">
                  <a class="mono" [routerLink]="['/invoices', r.invoiceId]">{{ r.invoiceNo }}</a>
                  <div class="muted">{{ r.invoiceStatus === 'CANCELLED' ? 'ยกเลิกแล้ว' : 'ลดหนี้บางส่วน' }}</div>
                </td>
                <td class="small">
                  @for (n of r.newInvoices; track n.id) {
                    <div><a class="mono" [routerLink]="['/invoices', n.id]">{{ n.invoiceNo }}</a></div>
                  } @empty { <span class="muted">—</span> }
                </td>
                <td class="small">{{ r.reason }}</td>
                <td class="num">{{ baht(r.totalAmount) }}</td>
                <td class="num">
                  <a class="btn sm" target="_blank" rel="noopener" [routerLink]="['/print/credit-note', r.invoiceId, r.id]">พิมพ์ใบลดหนี้</a>
                </td>
              </tr>
            } @empty {
              <tr app-table-state [cols]="7" [loading]="pager.loading()" [error]="pager.error()" empty="ไม่มีใบลดหนี้"></tr>
            }
          </tbody>
        </table>
      </div>
      <app-pager [pager]="pager" />
    </div>
  `,
})
export class CreditNotesComponent {
  private api = inject(ApiService);
  readonly auth = inject(AuthService);

  // ยอดรวมของทุกใบตามตัวกรอง ไม่ใช่เฉพาะหน้าที่แสดง
  readonly sums = signal({ amount: 0, vatAmount: 0, totalAmount: 0 });
  readonly pager: ServerPager<CreditNoteRow> = new ServerPager((page) => this.fetch(page), 10);
  // ตอนเปิดหน้าเรียงใบล่าสุดก่อน
  readonly sort = new TableSort<CreditNoteSortKey>('issueDate');
  readonly area = new RepProvinceFilter();

  search = '';
  from = '';
  to = '';

  readonly baht = baht;
  readonly thaiDateShort = thaiDateShort;

  // รอพิมพ์เสร็จก่อนค่อยค้นหา
  readonly debouncedLoad = debounce(() => this.load());

  constructor() {
    this.load();
  }

  load() {
    this.pager.reset();
  }

  private fetch(page: number) {
    return this.api.creditNotePage({
      page,
      page_size: this.pager.pageSize,
      search: this.search,
      ...this.sort.params(),
      rep_id: this.area.repId(),
      province: this.area.province(),
      date_from: this.from,
      date_to: this.to,
    }).pipe(tap((r) => this.sums.set(r.sums)));
  }
}

import { Component, inject, signal } from '@angular/core';
import { SortHeaderComponent } from '../core/sort-header.component';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { TableSort } from '../core/table-sort';
import { AreaFilterComponent, RepProvinceFilter } from '../core/rep-province-filter';
import { PagerComponent, ServerPager } from '../core/pager.component';
import { TableStateComponent } from '../core/ui.components';
import { AuthService } from '../core/auth.service';
import { Category, DealKey, Invoice } from '../core/models';
import { PAYMENT_STATE_LABEL, invoiceStateLabel, baht, thaiDate, thaiDateShort } from '../core/format';
import { debounce } from '../core/page-helpers';
import { DealTabsComponent } from '../core/deal-tabs.component';

type InvoiceSortKey = 'issueDate' | 'dueDate' | 'totalAmount' | 'outstandingAmount' | 'daysOverdue';

@Component({
  selector: 'app-invoices',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, PagerComponent, AreaFilterComponent, TableStateComponent, SortHeaderComponent, DealTabsComponent],
  template: `
    <div class="page-head">
      <div>
        <div class="row wrap" style="gap:12px">
          <h1>ใบแจ้งหนี้</h1>
          <app-deal-tabs [(value)]="dealTab" (valueChange)="load()" />
        </div>
        <p>สถานะการจัดส่งและรับชำระของใบแจ้งหนี้ทุกใบ</p>
      </div>
      @if (auth.canInvoice()) {
        <div class="row wrap">
          <a class="btn primary" routerLink="/invoices/new">+ บันทึกใบแจ้งหนี้</a>
        </div>
      }
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-body">
        <div class="filters filters-grid" [style.--filter-cols]="auth.isRep() ? 3 : 5">
          <div class="field">
            <label>ค้นหา</label>
            <input [(ngModel)]="search" (ngModelChange)="debouncedLoad()" placeholder="โรงพยาบาล / เลขที่ IV / PO / ใบเสร็จ / สินค้า" />
          </div>
          <app-area-filter [area]="area" (changed)="load()" />
          <div class="field">
            <label>หมวดหมู่</label>
            <select [(ngModel)]="category" (ngModelChange)="load()">
              <option value="">ทั้งหมด</option>
              @for (c of categories(); track c.code) { <option [value]="c.code">{{ c.code }} · {{ c.name }}</option> }
            </select>
          </div>
          <div class="field">
            <label>สถานะการชำระ</label>
            <select [(ngModel)]="state" (ngModelChange)="load()">
              <option value="">ทั้งหมด</option>
              <option value="SENT_UNPAID">ส่งแล้ว ยังไม่ชำระ</option>
              <option value="NOT_SENT">ยังไม่ส่ง</option>
              <option value="PAID">ชำระครบ</option>
              <option value="CANCELLED">ยกเลิก</option>
            </select>
          </div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <h2>รายการใบแจ้งหนี้</h2>
        <span class="small muted">{{ pager.total() | number }} ใบ</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>เลขที่ / โรงพยาบาล</th>
              <th>งวด</th>
              <th appSort="issueDate" [sort]="sort" (sorted)="load()">วันที่ออก</th>
              <th appSort="dueDate" [sort]="sort" (sorted)="load()">ครบกำหนด</th>
              <th class="num" appSort="totalAmount" [sort]="sort" (sorted)="load()">ยอดรวม</th>
              <th class="num" appSort="outstandingAmount" [sort]="sort" (sorted)="load()">คงค้าง</th>
              <th>สถานะ</th>
              <th class="num" appSort="daysOverdue" [sort]="sort" (sorted)="load()">อายุหนี้</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            @for (i of pager.rows(); track i.id) {
              <tr class="clickable" [routerLink]="['/invoices', i.id]">
                <td style="min-width:220px">
                  <b class="mono">{{ i.invoiceNo }}</b>
                  <span class="chip blue" style="margin-left:6px">{{ i.groupCode }}</span>
                  @if (i.isNma) { <span class="chip" style="margin-left:4px">NMA</span> }
                  <div class="small muted">{{ i.hospitalName }}</div>
                  @if (i.description) { <div class="small">{{ i.description }}</div> }
                </td>
                <td class="small">
                  {{ i.periodLabel || (i.periodNo ? 'งวด ' + i.periodNo : '—') }}
                  <div class="muted">{{ i.contractNo || i.contractNameText || 'ไม่มีสัญญา' }}</div>
                </td>
                <td class="small">{{ thaiDateShort(i.issueDate) }}</td>
                <td class="small">{{ thaiDateShort(i.dueDate) }}</td>
                <td class="num">{{ baht(i.totalAmount) }}</td>
                <td class="num" [style.color]="i.outstandingAmount > 0 ? 'var(--amber)' : ''">{{ baht(i.outstandingAmount) }}</td>
                <td>
                  <span [class]="'chip ' + stateTone(i.paymentState)">
                    {{ stateLabel(i.paymentState, i.deliveryStage) }}
                  </span>
                  @if (i.hospitalReceivedOn) {
                    <div class="small muted">ถึง รพ. {{ thaiDateShort(i.hospitalReceivedOn) }}</div>
                  }
                  @if (i.attachmentCount) { <div class="small muted">📎 {{ i.attachmentCount }}</div> }
                </td>
                <td class="num small" [style.color]="i.daysOverdue > 0 ? 'var(--red)' : 'var(--muted)'">
                  {{ i.daysOverdue > 0 ? i.daysOverdue + ' วัน' : '—' }}
                </td>
                <td class="num">
                  @if (i.status !== 'CANCELLED') {
                    <a class="btn sm" target="_blank" rel="noopener" (click)="$event.stopPropagation()"
                       [routerLink]="['/print/invoice', i.id]">พิมพ์ใบแจ้งหนี้</a>
                  }
                </td>
              </tr>
            } @empty {
              <tr app-table-state [cols]="9" [loading]="pager.loading()" [error]="pager.error()" empty="ไม่พบใบแจ้งหนี้"></tr>
            }
          </tbody>
        </table>
      </div>
      <app-pager [pager]="pager" />
    </div>
  `,
})
export class InvoicesComponent {
  private api = inject(ApiService);
  readonly auth = inject(AuthService);

  // ขอข้อมูลจาก server ทีละหน้า หน้าละ 10 รายการ ข้อมูลมากแค่ไหนก็ดูได้ครบ
  readonly pager: ServerPager<Invoice> = new ServerPager((page) => this.fetch(page), 10);
  // ตอนเปิดหน้าเรียงใบที่ค้างมากที่สุดก่อน
  readonly sort = new TableSort<InvoiceSortKey>('outstandingAmount');
  readonly area = new RepProvinceFilter();
  readonly categories = signal<Category[]>([]);

  search = '';
  state = '';
  category = '';
  dealTab: DealKey = 'all';

  readonly baht = baht;
  readonly thaiDate = thaiDate;
  readonly thaiDateShort = thaiDateShort;
  readonly stateLabel = invoiceStateLabel;
  readonly stateTone = (s: string) => PAYMENT_STATE_LABEL[s]?.tone ?? '';

  // รอพิมพ์เสร็จก่อนค่อยค้นหา
  readonly debouncedLoad = debounce(() => this.load());

  constructor() {
    this.api.categories().subscribe((c) => this.categories.set(c));
    this.load();
  }

  // เปลี่ยนตัวกรองแล้ว กลับไปหน้าแรก
  load() {
    this.pager.reset();
  }

  private fetch(page: number) {
    return this.api.invoicePage({
      page,
      page_size: this.pager.pageSize,
      search: this.search,
      ...this.sort.params(),
      rep_id: this.area.repId(),
      province: this.area.province(),
      state: this.state,
      // เลือกทั้งหมด ให้เห็นใบที่ยกเลิกด้วย
      include_cancelled: this.state ? '' : 'true',
      category: this.category,
      deal: this.dealTab,
    });
  }
}

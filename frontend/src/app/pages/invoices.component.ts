import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { SearchSelectComponent, toHospitalOptions } from '../core/search-select.component';
import { PagerComponent, ServerPager } from '../core/pager.component';
import { AuthService } from '../core/auth.service';
import { errorMessage } from '../core/auth.interceptor';
import { Category, Hospital, Invoice, User } from '../core/models';
import { PAYMENT_STATE_LABEL, baht, thaiDate, thaiDateShort } from '../core/format';
import { DateInputComponent } from '../core/date-input.component';

@Component({
  selector: 'app-invoices',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, DateInputComponent, PagerComponent, SearchSelectComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>ใบแจ้งหนี้</h1>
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
        <div class="filters filters-grid">
          <div class="field">
            <label>ค้นหา</label>
            <input [(ngModel)]="search" (ngModelChange)="debouncedLoad()" placeholder="เลขที่ใบแจ้งหนี้ / PO / ใบเสร็จ / ลูกค้า / สินค้า" />
          </div>
          <div class="field">
            <label>โรงพยาบาล</label>
            <app-search-select [(ngModel)]="hospitalId" (ngModelChange)="load()" [options]="hospitalOptions()" emptyLabel="ทั้งหมด" />
          </div>
          @if (!auth.isRep()) {
          <div class="field">
            <label>ผู้แทน</label>
            <select [(ngModel)]="repId" (ngModelChange)="load()">
              <option [ngValue]="null">ทั้งหมด</option>
              @for (u of reps(); track u.id) { <option [ngValue]="u.id">{{ u.fullName }}</option> }
            </select>
          </div>
          }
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
              <option value="OUTSTANDING">ยังไม่ชำระครบ</option>
              <option value="NOT_SENT">ยังไม่ส่ง</option>
              <option value="SENT">ส่งแล้ว รอชำระ</option>
              <option value="PARTIAL">ชำระบางส่วน</option>
              <option value="AWAITING_CLEARANCE">รับเช็คแล้ว รอเงินเข้า</option>
              <option value="PAID">ชำระครบ</option>
              <option value="CANCELLED">ยกเลิก</option>
            </select>
          </div>
          <div class="field">
            <label>วันที่ออกตั้งแต่</label>
            <app-date-input [(ngModel)]="from" (ngModelChange)="load()" />
          </div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>เลขที่ / โรงพยาบาล</th>
              <th>งวด</th>
              <th>วันที่ออก</th>
              <th>ครบกำหนด</th>
              <th class="num">ยอดรวม</th>
              <th class="num">คงค้าง</th>
              <th>การส่ง</th>
              <th>สถานะ</th>
              <th class="num">อายุหนี้</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            @if (loading() && !pager.rows().length) {
              <tr><td colspan="10" class="empty">กำลังโหลด…</td></tr>
            }
            @for (i of pager.rows(); track i.id) {
              <tr class="clickable" [routerLink]="['/invoices', i.id]">
                <td style="min-width:220px">
                  <b class="mono">{{ i.invoiceNo }}</b>
                  @if (i.categoryCode) { <span class="chip blue" style="margin-left:6px">{{ i.categoryCode }}</span> }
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
                  @if (i.deliveryCount > 0) {
                    <span class="chip green">ส่งแล้ว {{ i.deliveryCount | number }} ครั้ง</span>
                    <div class="small muted">{{ thaiDateShort(i.lastDeliveredOn) }}</div>
                  } @else {
                    <span class="chip amber">ยังไม่ส่ง</span>
                  }
                </td>
                <td>
                  <span [class]="'chip ' + stateTone(i.paymentState)">
                    {{ stateLabel(i.paymentState) }}
                  </span>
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
              @if (loadError()) { <tr><td colspan="10" class="empty">โหลดข้อมูลไม่สำเร็จ: {{ loadError() }}</td></tr> }
              @else if (!loading()) { <tr><td colspan="10" class="empty">ไม่พบใบแจ้งหนี้</td></tr> }
            }
          </tbody>
        </table>
      </div>
      <app-pager [pager]="pager" />
    </div>
  `,
})
export class InvoicesComponent {
  // ข้อความเมื่อโหลดรายการไม่สำเร็จ แยกจากกรณีไม่มีข้อมูลจริง
  readonly loadError = signal('');
  private api = inject(ApiService);
  readonly auth = inject(AuthService);

  // ขอข้อมูลจาก server ทีละหน้า หน้าละ 10 รายการ ข้อมูลมากแค่ไหนก็ดูได้ครบ
  readonly pager = new ServerPager<Invoice>((page) => this.fetch(page), 10);
  // นับรอบการขอข้อมูล ผลที่มาช้ากว่ารอบล่าสุดจะไม่ถูกใช้
  private requestNo = 0;
  readonly hospitals = signal<Hospital[]>([]);
  readonly hospitalOptions = computed(() => toHospitalOptions(this.hospitals()));
  readonly reps = signal<User[]>([]);
  readonly categories = signal<Category[]>([]);
  readonly loading = signal(true);

  search = '';
  hospitalId: string | null = null;
  repId: string | null = null;
  state = '';
  category = '';
  from = '';

  readonly baht = baht;
  readonly thaiDate = thaiDate;
  readonly thaiDateShort = thaiDateShort;
  readonly stateLabel = (s: string) => PAYMENT_STATE_LABEL[s]?.text ?? s;
  readonly stateTone = (s: string) => PAYMENT_STATE_LABEL[s]?.tone ?? '';

  private timer?: ReturnType<typeof setTimeout>;

  constructor() {
    this.api.hospitals().subscribe((r) => this.hospitals.set(r));
    this.api.users().subscribe((u) => this.reps.set(u.filter((x) => x.role === 'REP')));
    this.api.categories().subscribe((c) => this.categories.set(c));
    this.load();
  }

  debouncedLoad() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.load(), 350);
  }

  // เปลี่ยนตัวกรองแล้ว กลับไปหน้าแรก
  load() {
    this.pager.reset();
  }

  private fetch(page: number) {
    const request = ++this.requestNo;
    this.loading.set(true);
    this.loadError.set('');
    this.api
      .invoicePage({
        page,
        page_size: this.pager.pageSize,
        search: this.search,
        hospital_id: this.hospitalId,
        rep_id: this.repId,
        // ยังไม่ชำระครบ ไม่ใช่สถานะเดียว ส่งเป็นเงื่อนไขยอดคงค้างแทน
        state: this.state === 'OUTSTANDING' ? '' : this.state,
        outstanding: this.state === 'OUTSTANDING' ? 'true' : '',
        // เลือกทั้งหมด ให้เห็นใบที่ยกเลิกด้วย
        include_cancelled: this.state ? '' : 'true',
        category: this.category,
        date_from: this.from,
      })
      .subscribe({
        next: (res) => {
          if (request !== this.requestNo) return;
          this.pager.setPage(res.rows, res.total);
          this.loading.set(false);
        },
        error: (e) => {
          if (request !== this.requestNo) return;
          this.loading.set(false);
          this.loadError.set(errorMessage(e));
        },
      });
  }
}

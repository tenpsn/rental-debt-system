import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { ToastService } from '../core/toast.service';
import { RequestService } from '../core/request.service';
import { PagerComponent, ServerPager } from '../core/pager.component';
import { TableStateComponent } from '../core/ui.components';
import { EligibleInvoice, Hospital, Receipt, ReceiptType } from '../core/models';
import { RECEIPT_TYPE_LABEL, baht, baht4, thaiDateShort, todayIso, round2 } from '../core/format';
import { DateInputComponent } from '../core/date-input.component';
import { ModalDirective } from '../core/modal.directive';
import { debounce } from '../core/page-helpers';
import { AreaFilterComponent, HospitalPickerComponent, RepProvinceFilter } from '../core/rep-province-filter';
import { SortHeaderComponent } from '../core/sort-header.component';
import { TableSort } from '../core/table-sort';

type ReceiptSortKey = 'issueDate' | 'totalAmount';

@Component({
  selector: 'app-receipts',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, DateInputComponent, PagerComponent, ModalDirective, AreaFilterComponent, HospitalPickerComponent, TableStateComponent, SortHeaderComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>ใบเสร็จ / ใบกำกับภาษี</h1>
        <p>ออกหลังโรงพยาบาลชำระเงินครบ ใบเสร็จ 1 ใบรวมใบแจ้งหนี้ได้หลายใบ</p>
      </div>
      @if (auth.canInvoice()) {
        <div class="row wrap">
          <button class="btn primary" (click)="openCreate()">+ ออกใบเสร็จ</button>
        </div>
      }
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-body">
        <div class="filters filters-grid" [style.--filter-cols]="auth.isRep() ? 4 : 6">
          <div class="field">
            <label>ค้นหา</label>
            <input [(ngModel)]="search" (ngModelChange)="debouncedLoad()" placeholder="โรงพยาบาล / เลขที่ใบเสร็จ / IV / PO" />
          </div>
          <app-area-filter [area]="area" (changed)="load()" />
          <div class="field">
            <label>แบบ</label>
            <select [(ngModel)]="type" (ngModelChange)="load()">
              <option value="">ทั้งหมด</option>
              <option value="RECEIPT">ใบเสร็จรับเงิน</option>
              <option value="TAX_INVOICE">ใบกำกับภาษี/ใบเสร็จรับเงิน</option>
            </select>
          </div>
          <div class="field">
            <label>สถานะ</label>
            <select [(ngModel)]="status" (ngModelChange)="load()">
              <option value="">ทั้งหมด</option>
              <option value="ISSUED">ใช้งาน</option>
              <option value="CANCELLED">ยกเลิกแล้ว</option>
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
              <th>แบบ</th>
              <th appSort="issueDate" [sort]="sort" (sorted)="load()">วันที่ออก</th>
              <th>ใบแจ้งหนี้</th>
              <th class="num" appSort="totalAmount" [sort]="sort" (sorted)="load()">ยอดรวม</th>
              <th>สถานะ</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            @for (r of pager.rows(); track r.id) {
              <tr class="clickable" [routerLink]="['/receipts', r.id]">
                <td style="min-width:200px">
                  <b class="mono">{{ r.receiptNo }}</b>
                  <div class="small muted">{{ r.hospitalName }}</div>
                </td>
                <td><span [class]="'chip ' + typeTone(r.receiptType)">{{ typeLabel(r.receiptType) }}</span></td>
                <td class="small">{{ thaiDateShort(r.issueDate) }}</td>
                <td class="small mono">
                  {{ r.invoiceNos.slice(0, 3).join(', ') }}
                  @if (r.invoiceCount > 3) { <span class="muted">และอีก {{ r.invoiceCount - 3 }} ใบ</span> }
                </td>
                <td class="num">{{ baht(r.totalAmount) }}</td>
                <td>
                  @if (r.status === 'CANCELLED') { <span class="chip red">ยกเลิกแล้ว</span> }
                  @else { <span class="chip green">ใช้งาน</span> }
                </td>
                <td class="num">
                  @if (r.status !== 'CANCELLED') {
                    <a class="btn sm" target="_blank" rel="noopener" (click)="$event.stopPropagation()"
                       [routerLink]="['/print/receipt', r.id]">พิมพ์ใบเสร็จ</a>
                  }
                </td>
              </tr>
            } @empty {
              <tr app-table-state [cols]="7" [loading]="pager.loading()" [error]="pager.error()" empty="ยังไม่มีใบเสร็จ"></tr>
            }
          </tbody>
        </table>
      </div>
      <app-pager [pager]="pager" />
    </div>

    @if (createOpen()) {
      <div class="modal-backdrop" appModal (dismiss)="createOpen.set(false)">
        <div class="modal" (click)="$event.stopPropagation()" style="max-width:760px">
          <div class="modal-head"><h2>ออกใบเสร็จ</h2></div>
          <div class="modal-body" style="display:flex;flex-direction:column;gap:12px">
            <app-hospital-picker [hospitals]="hospitals()" [(hospitalId)]="form.hospitalId" (hospitalIdChange)="loadEligible()" />
            <div class="grid grid-2">
              <div class="field">
                <label>แบบเอกสาร</label>
                <select [(ngModel)]="form.receiptType">
                  <option value="TAX_INVOICE">ใบกำกับภาษี/ใบเสร็จรับเงิน</option>
                  <option value="RECEIPT">ใบเสร็จรับเงิน (ไม่มีใบกำกับภาษี)</option>
                </select>
              </div>
              <div class="field"><label>วันที่ออก</label><app-date-input noFuture [(ngModel)]="form.issueDate" /></div>
            </div>
            <div class="grid grid-2">
              <div class="field">
                <label>เลขที่ *</label>
                <input [(ngModel)]="form.receiptNo" maxlength="60" placeholder="พิมพ์เลขที่ใบเสร็จ" />
              </div>
              <div class="field">
                <label>จำนวนเงิน</label>
                <input class="auto-amount" readonly aria-label="จำนวนเงินรวมจากใบแจ้งหนี้ที่ติ๊ก" [value]="baht(pickedSum().total)" />
              </div>
            </div>

            <div class="field">
              <label>ใบแจ้งหนี้ที่ชำระครบแล้ว และยังไม่มีใบเสร็จ</label>
              <div class="table-wrap" style="max-height:300px;overflow:auto;border:1px solid var(--line);border-radius:8px">
                <table>
                  <thead>
                    <tr>
                      <th style="width:36px">
                        <input type="checkbox" [checked]="allPicked()" [disabled]="!eligible().length" (change)="toggleAll()" aria-label="เลือกทั้งหมด" />
                      </th>
                      <th>เลขที่</th>
                      <th>วันที่ออก</th>
                      <th>รายละเอียด</th>
                      <th class="num">ยอดรวม</th>
                    </tr>
                  </thead>
                  <tbody>
                    @if (!form.hospitalId) {
                      <tr><td colspan="5" class="empty small">เลือกโรงพยาบาลก่อน</td></tr>
                    } @else if (eligibleLoading()) {
                      <tr app-table-state [cols]="5" [loading]="true" small></tr>
                    } @else {
                      @for (e of eligible(); track e.id) {
                        <tr class="clickable" (click)="toggle(e.id)">
                          <td><input type="checkbox" [checked]="picked().has(e.id)" (click)="$event.stopPropagation()" (change)="toggle(e.id)" /></td>
                          <td class="mono">{{ e.invoiceNo }}</td>
                          <td class="small">{{ thaiDateShort(e.issueDate) }}</td>
                          <td class="small">{{ e.description || e.periodLabel || '—' }}</td>
                          <td class="num">{{ baht(e.totalAmount) }}</td>
                        </tr>
                      } @empty {
                        <tr><td colspan="5" class="empty small">ไม่มีใบแจ้งหนี้ที่รอออกใบเสร็จ</td></tr>
                      }
                    }
                  </tbody>
                </table>
              </div>
            </div>

            @if (picked().size) {
              <div class="row between small" style="background:var(--bg);padding:10px 12px;border-radius:8px">
                <span>เลือก {{ picked().size }} ใบ</span>
                <span>ก่อน VAT {{ baht4(pickedSum().amount) }} · VAT {{ baht4(pickedSum().vat) }}</span>
              </div>
            }
            <div class="field"><label>หมายเหตุ</label><textarea rows="2" [(ngModel)]="form.note"></textarea></div>
          </div>
          <div class="modal-foot">
            <button class="btn" (click)="createOpen.set(false)">ยกเลิก</button>
            <button class="btn primary" (click)="save()" [disabled]="busy() || !picked().size">ออกใบเสร็จ</button>
          </div>
        </div>
      </div>
    }
  `,
})
export class ReceiptsComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  private request = inject(RequestService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  readonly auth = inject(AuthService);

  readonly pager: ServerPager<Receipt> = new ServerPager((page) => this.fetch(page), 10);
  readonly hospitals = signal<Hospital[]>([]);
  // ตอนเปิดหน้าเรียงใบล่าสุดก่อน
  readonly sort = new TableSort<ReceiptSortKey>('issueDate');
  readonly area = new RepProvinceFilter();

  search = '';
  type = '';
  status = '';
  from = '';

  // หน้าต่างออกใบเสร็จ
  readonly createOpen = signal(false);
  readonly busy = signal(false);
  readonly eligible = signal<EligibleInvoice[]>([]);
  readonly eligibleLoading = signal(false);
  readonly picked = signal<Set<string>>(new Set());
  form = this.blankForm();

  readonly allPicked = computed(() => this.eligible().length > 0 && this.eligible().every((e) => this.picked().has(e.id)));
  // ยอดรวมของใบที่เลือก แสดงให้ตรวจก่อนกดออก
  readonly pickedSum = computed(() => {
    const rows = this.eligible().filter((e) => this.picked().has(e.id));
    return {
      amount: rows.reduce((s, e) => s + Number(e.amount), 0),
      vat: rows.reduce((s, e) => s + Number(e.vatAmount), 0),
      total: round2(rows.reduce((s, e) => s + Number(e.totalAmount), 0)),
    };
  });

  readonly baht = baht;
  readonly baht4 = baht4;
  readonly thaiDateShort = thaiDateShort;
  readonly typeLabel = (t: string) => RECEIPT_TYPE_LABEL[t]?.text ?? t;
  readonly typeTone = (t: string) => RECEIPT_TYPE_LABEL[t]?.tone ?? '';

  // รอพิมพ์เสร็จก่อนค่อยค้นหา
  readonly debouncedLoad = debounce(() => this.load());

  constructor() {
    this.api.hospitals().subscribe((r) => this.hospitals.set(r));
    this.load();
    // เปิดจากหน้าใบแจ้งหนี้ จะเลือกโรงพยาบาลและใบแจ้งหนี้นั้นไว้ให้
    const q = this.route.snapshot.queryParamMap;
    if (q.get('new') && this.auth.canInvoice()) this.openCreate(q.get('hospital'), q.get('invoice'));
  }

  private blankForm() {
    return { receiptNo: '', hospitalId: null as string | null, receiptType: 'TAX_INVOICE' as ReceiptType, issueDate: todayIso() as string | null, note: '' };
  }

  load() {
    this.pager.reset();
  }

  private fetch(page: number) {
    return this.api.receiptPage({
      page,
      page_size: this.pager.pageSize,
      search: this.search,
      ...this.sort.params(),
      rep_id: this.area.repId(),
      province: this.area.province(),
      type: this.type,
      status: this.status,
      date_from: this.from,
    });
  }

  openCreate(hospitalId: string | null = null, invoiceId: string | null = null) {
    this.form = this.blankForm();
    this.form.hospitalId = hospitalId;
    this.eligible.set([]);
    this.picked.set(new Set());
    this.createOpen.set(true);
    if (hospitalId) this.loadEligible(invoiceId);
  }

  // โหลดใบแจ้งหนี้ที่ออกใบเสร็จได้ของโรงพยาบาลที่เลือก
  loadEligible(preselect: string | null = null) {
    const hospitalId = this.form.hospitalId;
    this.eligible.set([]);
    this.picked.set(new Set());
    if (!hospitalId) return;
    this.request.run(this.api.eligibleInvoices(hospitalId), {
      busy: this.eligibleLoading,
      done: (rows) => {
        if (hospitalId !== this.form.hospitalId) return;
        this.eligible.set(rows);
        if (preselect && rows.some((r) => r.id === preselect)) this.picked.set(new Set([preselect]));
      },
    });
  }

  toggle(id: string) {
    const next = new Set(this.picked());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.picked.set(next);
  }

  toggleAll() {
    this.picked.set(this.allPicked() ? new Set() : new Set(this.eligible().map((e) => e.id)));
  }

  save() {
    if (!this.form.hospitalId) return this.toast.error('กรุณาเลือกโรงพยาบาล');
    if (!this.form.receiptNo.trim()) return this.toast.error('กรุณากรอกเลขที่ใบเสร็จ');
    if (!this.form.issueDate) return this.toast.error('กรุณาระบุวันที่ออก');
    if (!this.picked().size) return this.toast.error('กรุณาเลือกใบแจ้งหนี้อย่างน้อย 1 ใบ');
    if (this.busy()) return;
    const body = {
      receiptNo: this.form.receiptNo.trim(),
      hospitalId: this.form.hospitalId,
      receiptType: this.form.receiptType,
      issueDate: this.form.issueDate,
      invoiceIds: [...this.picked()],
      note: this.form.note || null,
    };
    this.request.run(this.api.createReceipt(body), {
      busy: this.busy,
      success: (res) => `ออกใบเสร็จ ${res.receiptNo} แล้ว`,
      done: (res) => {
        this.createOpen.set(false);
        this.router.navigate(['/receipts', res.id]);
      },
    });
  }
}

import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { ToastService } from '../core/toast.service';
import { errorMessage } from '../core/auth.interceptor';
import { Category } from '../core/models';
import { ModalDirective } from '../core/modal.directive';

@Component({
  selector: 'app-categories',
  standalone: true,
  imports: [CommonModule, FormsModule, ModalDirective],
  template: `
    <div class="page-head">
      <div>
        <h1>หมวดหมู่สินค้า</h1>
        <p>ใช้แยกใบแจ้งหนี้และสัญญา เช่น CR, DENTAL, NMA เหมือนในโปรแกรมเดิม</p>
      </div>
      @if (auth.canManage()) {
        <button class="btn primary" (click)="openNew()">+ เพิ่มหมวดหมู่</button>
      }
    </div>

    <div class="card">
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>รหัส</th><th>ชื่อ</th><th class="num">ลำดับ</th><th class="num">ใบแจ้งหนี้</th><th>สถานะ</th><th></th></tr>
          </thead>
          <tbody>
            @for (c of categories(); track c.code) {
              <tr>
                <td><b class="mono">{{ c.code }}</b></td>
                <td>{{ c.name }}</td>
                <td class="num">{{ c.sortOrder }}</td>
                <td class="num">{{ c.invoiceCount | number }}</td>
                <td>
                  <span [class]="'chip ' + (c.isActive ? 'green' : '')">{{ c.isActive ? 'ใช้งาน' : 'ปิดใช้งาน' }}</span>
                </td>
                <td style="width:80px">
                  @if (auth.canManage()) { <button class="btn sm" (click)="openEdit(c)">แก้ไข</button> }
                </td>
              </tr>
            } @empty {
              <tr><td colspan="6" class="empty">{{ loading() ? 'กำลังโหลด…' : 'ยังไม่มีหมวดหมู่' }}</td></tr>
            }
          </tbody>
        </table>
      </div>
    </div>

    @if (formOpen()) {
      <div class="modal-backdrop" appModal (dismiss)="formOpen.set(false)">
        <div class="modal" (click)="$event.stopPropagation()">
          <div class="modal-head"><h2>{{ editingCode ? 'แก้ไขหมวดหมู่' : 'เพิ่มหมวดหมู่' }}</h2></div>
          <div class="modal-body" style="display:flex;flex-direction:column;gap:12px">
            <div class="grid grid-2">
              <div class="field"><label>รหัส</label><input [(ngModel)]="form.code" placeholder="เช่น CR" /></div>
              <div class="field"><label>ลำดับการแสดง</label><input type="number" min="0" [(ngModel)]="form.sortOrder" /></div>
            </div>
            <div class="field"><label>ชื่อ</label><input [(ngModel)]="form.name" placeholder="เช่น XRAY CR + PACS" /></div>
            @if (editingCode) {
              <div class="account-status">
                <div>
                  <b>เปิดใช้งานหมวดหมู่</b>
                  <div class="small muted">{{ form.isActive ? 'เลือกใช้ในใบแจ้งหนี้และสัญญาได้' : 'ปิดอยู่ เลือกใช้ในใบแจ้งหนี้และสัญญาใหม่ไม่ได้' }}</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  class="switch"
                  [class.on]="form.isActive"
                  [attr.aria-checked]="form.isActive"
                  aria-label="เปิดใช้งานหมวดหมู่"
                  (click)="form.isActive = !form.isActive"
                >
                  <span class="knob"></span>
                </button>
              </div>
            }
          </div>
          <div class="modal-foot">
            <button class="btn" (click)="formOpen.set(false)">ยกเลิก</button>
            <button class="btn primary" (click)="save()" [disabled]="busy()">บันทึก</button>
          </div>
        </div>
      </div>
    }
  `,
})
export class CategoriesComponent {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  readonly auth = inject(AuthService);

  readonly categories = signal<Category[]>([]);
  readonly loading = signal(true);
  readonly formOpen = signal(false);
  readonly busy = signal(false);

  editingCode: string | null = null;
  form = { code: '', name: '', sortOrder: 0, isActive: true };

  constructor() {
    this.load();
  }

  load() {
    this.api.categories().pipe(finalize(() => this.loading.set(false))).subscribe({
      next: (list) => this.categories.set(list),
      error: (e) => this.toast.error(errorMessage(e)),
    });
  }

  openNew() {
    this.editingCode = null;
    this.form = { code: '', name: '', sortOrder: (this.categories().at(-1)?.sortOrder ?? 0) + 1, isActive: true };
    this.formOpen.set(true);
  }

  openEdit(c: Category) {
    this.editingCode = c.code;
    this.form = { code: c.code, name: c.name, sortOrder: c.sortOrder, isActive: c.isActive };
    this.formOpen.set(true);
  }

  save() {
    if (this.busy()) return;
    const body = {
      code: this.form.code.trim().toUpperCase(),
      name: this.form.name.trim(),
      sortOrder: Number(this.form.sortOrder) || 0,
      ...(this.editingCode ? { isActive: this.form.isActive } : {}),
    };
    this.busy.set(true);
    const req = this.editingCode ? this.api.updateCategory(this.editingCode, body) : this.api.createCategory(body);
    req.pipe(finalize(() => this.busy.set(false))).subscribe({
      next: () => {
        this.toast.success('บันทึกหมวดหมู่แล้ว');
        this.formOpen.set(false);
        this.load();
      },
      error: (e) => this.toast.error(errorMessage(e)),
    });
  }
}

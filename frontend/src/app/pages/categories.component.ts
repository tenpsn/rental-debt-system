import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { RequestService } from '../core/request.service';
import { Category } from '../core/models';
import { ModalDirective } from '../core/modal.directive';
import { ListLoader } from '../core/page-helpers';
import { ActiveSwitchComponent, TableStateComponent } from '../core/ui.components';

@Component({
  selector: 'app-categories',
  standalone: true,
  imports: [CommonModule, FormsModule, ModalDirective, ActiveSwitchComponent, TableStateComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>หมวดหมู่สินค้า</h1>
        <p>ระบบจัดหมวดให้เองจากรายละเอียดสินค้า หมวดที่เพิ่มเองให้เลือกตอนกรอกหรือแก้ไขใบแจ้งหนี้</p>
      </div>
      @if (auth.canManage()) {
        <button class="btn primary" (click)="openNew()">+ เพิ่มหมวดหมู่</button>
      }
    </div>

    <div class="card">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>หมวด</th><th>มีอะไรบ้าง</th>
              <th class="num">เช่า (ใบ)</th><th class="num">ขาย (ใบ)</th><th class="num">รวม (ใบ)</th><th></th>
            </tr>
          </thead>
          <tbody>
            @for (c of list.loading() ? [] : categories(); track c.code) {
              <tr>
                <td style="white-space:nowrap"><span class="chip blue">{{ c.code }}</span></td>
                <td style="min-width:180px;white-space:normal">
                  <b>{{ c.name }}</b>
                  @if (!c.isActive) { <span class="chip" style="margin-left:6px">ปิดใช้งาน</span> }
                  <div class="small muted">{{ c.rule }}</div>
                </td>
                <td class="num">{{ c.rentCount ? (c.rentCount | number) : '—' }}</td>
                <td class="num">{{ c.saleCount ? (c.saleCount | number) : '—' }}</td>
                <td class="num"><b>{{ c.invoiceCount | number }}</b></td>
                <td style="width:80px">
                  @if (c.isCustom && auth.canManage()) { <button class="btn sm" (click)="openEdit(c)">แก้ไข</button> }
                </td>
              </tr>
            } @empty {
              <tr app-table-state [cols]="6" [loading]="list.loading()" [error]="list.error()" empty="ยังไม่มีหมวดหมู่"></tr>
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
            <div class="field"><label>รหัส</label><input [(ngModel)]="form.code" placeholder="เช่น CT" /></div>
            <div class="field"><label>ชื่อ</label><input [(ngModel)]="form.name" placeholder="เช่น เครื่อง CT" /></div>
            <div class="field">
              <label>มีอะไรบ้าง (ไม่ใส่ก็ได้)</label>
              <textarea rows="2" maxlength="500" [(ngModel)]="form.rule" placeholder="เช่น เครื่อง CT 64 สไลซ์ และอุปกรณ์ของเครื่อง CT"></textarea>
            </div>
            @if (editingCode) {
              <app-active-switch [(on)]="form.isActive" label="เปิดใช้งานหมวดหมู่"
                                 onText="เลือกใช้ในใบแจ้งหนี้ได้" offText="ปิดอยู่ เลือกใช้ในใบแจ้งหนี้ใหม่ไม่ได้" />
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
  private request = inject(RequestService);
  readonly auth = inject(AuthService);

  readonly categories = signal<Category[]>([]);
  readonly list = new ListLoader();
  readonly formOpen = signal(false);
  readonly busy = signal(false);

  editingCode: string | null = null;
  form = { code: '', name: '', rule: '', isActive: true };

  constructor() {
    this.load();
  }

  load() {
    this.list.run(this.api.categories(), (rows) => this.categories.set(rows));
  }

  openNew() {
    this.editingCode = null;
    this.form = { code: '', name: '', rule: '', isActive: true };
    this.formOpen.set(true);
  }

  openEdit(c: Category) {
    this.editingCode = c.code;
    this.form = { code: c.code, name: c.name, rule: c.rule, isActive: c.isActive };
    this.formOpen.set(true);
  }

  save() {
    if (this.busy()) return;
    const body = {
      code: this.form.code.trim().toUpperCase(),
      name: this.form.name.trim(),
      rule: this.form.rule.trim(),
      ...(this.editingCode ? { isActive: this.form.isActive } : {}),
    };
    const req = this.editingCode ? this.api.updateCategory(this.editingCode, body) : this.api.createCategory(body);
    this.request.run(req, {
      busy: this.busy,
      success: 'บันทึกหมวดหมู่แล้ว',
      done: () => {
        this.formOpen.set(false);
        this.load();
      },
    });
  }
}

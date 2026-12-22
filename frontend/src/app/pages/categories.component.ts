import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Observable } from 'rxjs';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { RequestService } from '../core/request.service';
import { ToastService } from '../core/toast.service';
import { Category, NMA_CODE, ProductItem } from '../core/models';
import { ListLoader } from '../core/page-helpers';
import { TableStateComponent } from '../core/ui.components';
import { ModalDirective } from '../core/modal.directive';

@Component({
  selector: 'app-categories',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, TableStateComponent, ModalDirective],
  template: `
    <div class="page-head">
      <div>
        <h1>หมวดหมู่สินค้า</h1>
        <p>ระบบจัดหมวดให้เองจากรายละเอียดสินค้า สินค้าในหมวดใช้เป็นตัวเลือกช่องรายการในสัญญา</p>
      </div>
      @if (auth.canEdit()) {
        <button class="btn primary" (click)="openNew()">+ เพิ่มหมวด</button>
      }
    </div>

    <div class="card">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>หมวด</th><th>มีอะไรบ้าง</th>
              <th class="num">เช่า (ใบ)</th><th class="num">ขาย (ใบ)</th><th class="num">งานจ้าง (ใบ)</th><th class="num">รวม (ใบ)</th>
              @if (auth.canEdit()) { <th></th> }
            </tr>
          </thead>
          <tbody>
            @for (c of list.loading() ? [] : productCategories(); track c.code) {
              <tr>
                <td style="white-space:nowrap"><span class="chip blue">{{ c.code }}</span></td>
                <td style="min-width:180px;white-space:normal">
                  <b>{{ c.name }}</b>
                  <div class="small muted">{{ c.rule }}</div>
                  @if (c.items.length) {
                    <div class="item-chips">
                      @for (i of c.items; track $index) { <span class="item-chip">{{ i.name }}</span> }
                    </div>
                  }
                </td>
                <td class="num">{{ c.rentCount ? (c.rentCount | number) : '—' }}</td>
                <td class="num">{{ c.saleCount ? (c.saleCount | number) : '—' }}</td>
                <td class="num">{{ c.outsourceCount ? (c.outsourceCount | number) : '—' }}</td>
                <td class="num"><b>{{ c.invoiceCount | number }}</b></td>
                @if (auth.canEdit()) {
                  <td class="num" style="white-space:nowrap">
                    <button class="btn sm" (click)="openEdit(c)">แก้ไข</button>
                  </td>
                }
              </tr>
            } @empty {
              <tr app-table-state [cols]="auth.canEdit() ? 7 : 6" [loading]="list.loading()" [error]="list.error()" empty="ยังไม่มีหมวดหมู่"></tr>
            }
          </tbody>
          @if (!list.loading() && productCategories().length) {
            <tfoot>
              <tr>
                <td colspan="2"><b>รวมทั้งหมด</b></td>
                <td class="num"><b>{{ total().rentCount | number }}</b></td>
                <td class="num"><b>{{ total().saleCount | number }}</b></td>
                <td class="num"><b>{{ total().outsourceCount | number }}</b></td>
                <td class="num"><b>{{ total().invoiceCount | number }}</b></td>
                @if (auth.canEdit()) { <td></td> }
              </tr>
            </tfoot>
          }
        </table>
      </div>
    </div>

    @if (!list.loading() && nma(); as n) {
      <div class="card" style="margin-top:14px">
        <div class="card-head">
          <div>
            <h2>กลุ่มโรงพยาบาล {{ n.code }} · {{ n.name }}</h2>
            <div class="small muted">{{ n.rule }} ใบชุดนี้นับอยู่ในตารางด้านบนแล้ว</div>
          </div>
          <div class="row wrap">
            <a class="btn sm" routerLink="/hospitals" [queryParams]="{ group: n.code }">{{ auth.canEdit() ? 'ดูและเลือกโรงพยาบาล' : 'ดูโรงพยาบาล' }}</a>
            @if (auth.canEdit()) { <button class="btn sm" (click)="openEdit(n)">แก้ไข</button> }
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>หมวด</th><th>ชื่อหมวด</th>
                <th class="num">เช่า (ใบ)</th><th class="num">ขาย (ใบ)</th><th class="num">งานจ้าง (ใบ)</th><th class="num">รวม (ใบ)</th>
              </tr>
            </thead>
            <tbody>
              @for (b of n.breakdown; track b.code) {
                <tr>
                  <td style="white-space:nowrap"><span class="chip blue">{{ b.code }}</span></td>
                  <td>{{ b.name }}</td>
                  <td class="num">{{ b.rentCount ? (b.rentCount | number) : '—' }}</td>
                  <td class="num">{{ b.saleCount ? (b.saleCount | number) : '—' }}</td>
                  <td class="num">{{ b.outsourceCount ? (b.outsourceCount | number) : '—' }}</td>
                  <td class="num"><b>{{ b.invoiceCount | number }}</b></td>
                </tr>
              } @empty {
                <tr><td colspan="6" class="muted">ยังไม่มีใบแจ้งหนี้ในกลุ่มนี้</td></tr>
              }
            </tbody>
            <tfoot>
              <tr>
                <td colspan="2"><b>รวม {{ n.code }}</b></td>
                <td class="num"><b>{{ n.rentCount | number }}</b></td>
                <td class="num"><b>{{ n.saleCount | number }}</b></td>
                <td class="num"><b>{{ n.outsourceCount | number }}</b></td>
                <td class="num"><b>{{ n.invoiceCount | number }}</b></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    }

    @if (formOpen()) {
      <div class="modal-backdrop" appModal (dismiss)="formOpen.set(false)">
        <div class="modal" style="max-width:720px" (click)="$event.stopPropagation()">
          <div class="modal-head"><h2>{{ editingCode() ? 'แก้ไขหมวด ' + editingCode() : 'เพิ่มหมวด' }}</h2></div>
          <div class="modal-body" style="display:flex;flex-direction:column;gap:12px">
            <div class="grid grid-2">
              <div class="field">
                <label>รหัสหมวด *</label>
                <input [(ngModel)]="form.code" [disabled]="!!editingCode()" placeholder="เช่น LAB" />
              </div>
              <div class="field">
                <label>ชื่อหมวด *</label>
                <input [(ngModel)]="form.name" />
              </div>
            </div>
            <div class="field">
              <label>คำอธิบาย</label>
              <textarea rows="2" [(ngModel)]="form.rule"></textarea>
            </div>

            @if (editingCode() !== nmaCode) {
              <div>
                <div class="row between" style="margin-bottom:8px">
                  <label style="font-size:13px;font-weight:600;color:var(--ink)">สินค้าในหมวด</label>
                  <button class="btn sm" (click)="addItem()">+ เพิ่มสินค้า</button>
                </div>
                @for (item of items(); track $index) {
                  <div class="item-row">
                    <input [(ngModel)]="item.name" placeholder="ชื่อสินค้า" aria-label="ชื่อสินค้า" />
                    <input [(ngModel)]="item.models" placeholder="รุ่น คั่นด้วยจุลภาค เช่น CS7200, CS7600" aria-label="รุ่น" />
                    <button class="btn sm" (click)="moveItem($index, -1)" [disabled]="$first" title="เลื่อนขึ้น" aria-label="เลื่อนขึ้น">↑</button>
                    <button class="btn sm" (click)="removeItem($index)" title="ลบ" aria-label="ลบสินค้า">✕</button>
                  </div>
                } @empty {
                  <div class="small muted">ยังไม่มีสินค้าในหมวดนี้</div>
                }
              </div>
            }

            @if (editing()?.isSystem) {
              <div class="small muted">หมวดของระบบเปลี่ยนรหัสหรือลบไม่ได้ เพราะใช้แยกใบแจ้งหนี้อัตโนมัติ</div>
            } @else if (!editingCode()) {
              <div class="small muted">ใบแจ้งหนี้จะเข้าหมวดนี้ เมื่อเลือกหมวดนี้ในสัญญาหรือใบแจ้งหนี้</div>
            }
          </div>
          <div class="modal-foot">
            @if (editing() && !editing()!.isSystem) {
              <button class="btn danger" style="margin-right:auto" (click)="remove()" [disabled]="busy()">ลบหมวด</button>
            }
            <button class="btn" (click)="formOpen.set(false)">ยกเลิก</button>
            <button class="btn primary" (click)="save()" [disabled]="busy()">บันทึก</button>
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
    .item-chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
    .item-chip { font-size: 12px; padding: 2px 8px; border-radius: 999px; background: #f2f4f7; color: var(--ink); }
    .item-row { display: grid; grid-template-columns: 1fr 1fr auto auto; gap: 8px; margin-bottom: 8px; }
    @media (max-width: 640px) { .item-row { grid-template-columns: 1fr auto auto; } .item-row input:nth-child(2) { grid-column: 1; grid-row: 2; } }
  `],
})
export class CategoriesComponent {
  private api = inject(ApiService);
  private request = inject(RequestService);
  private toast = inject(ToastService);
  readonly auth = inject(AuthService);

  readonly nmaCode = NMA_CODE;
  readonly categories = signal<Category[]>([]);
  // NMA เป็นกลุ่มโรงพยาบาล แยกออกจากตารางหมวดสินค้า จะได้ไม่นับใบซ้ำในยอดรวม
  readonly productCategories = computed(() => this.categories().filter((c) => c.code !== NMA_CODE));
  readonly nma = computed(() => this.categories().find((c) => c.code === NMA_CODE));
  readonly total = computed(() => {
    const sum = (key: 'rentCount' | 'saleCount' | 'outsourceCount' | 'invoiceCount') =>
      this.productCategories().reduce((all, c) => all + c[key], 0);
    return { rentCount: sum('rentCount'), saleCount: sum('saleCount'), outsourceCount: sum('outsourceCount'), invoiceCount: sum('invoiceCount') };
  });
  readonly list = new ListLoader();

  readonly formOpen = signal(false);
  // หมวดที่กำลังแก้ ค่าว่างคือกำลังเพิ่มหมวดใหม่
  readonly editing = signal<Category | null>(null);
  readonly editingCode = computed(() => this.editing()?.code ?? null);
  readonly busy = signal(false);
  readonly items = signal<ProductItem[]>([]);
  form = { code: '', name: '', rule: '' };

  constructor() {
    this.load();
  }

  load() {
    this.list.run(this.api.categories(), (rows) => this.categories.set(rows));
  }

  openNew() {
    this.editing.set(null);
    this.form = { code: '', name: '', rule: '' };
    this.items.set([{ name: '', models: '' }]);
    this.formOpen.set(true);
  }

  openEdit(c: Category) {
    this.editing.set(c);
    this.form = { code: c.code, name: c.name, rule: c.rule };
    this.items.set(c.items.map((i) => ({ name: i.name, models: i.models ?? '' })));
    this.formOpen.set(true);
  }

  addItem() {
    this.items.update((rows) => [...rows, { name: '', models: '' }]);
  }

  removeItem(index: number) {
    this.items.update((rows) => rows.filter((_, i) => i !== index));
  }

  // สลับกับแถวข้างบน ลำดับนี้คือลำดับในช่องรายการของสัญญา
  moveItem(index: number, step: number) {
    this.items.update((rows) => {
      const next = [...rows];
      [next[index + step], next[index]] = [next[index], next[index + step]];
      return next;
    });
  }

  save() {
    if (this.busy()) return;
    const code = this.editingCode();
    if (!code && !this.form.code.trim()) return this.toast.error('กรุณากรอกรหัสหมวด');
    if (!this.form.name.trim()) return this.toast.error('กรุณากรอกชื่อหมวด');
    // แถวที่ไม่ได้กรอกชื่อสินค้าไม่ต้องบันทึก
    const items = this.items()
      .filter((i) => i.name.trim())
      .map((i) => ({ name: i.name.trim(), models: i.models?.trim() || null }));
    const body = { name: this.form.name.trim(), rule: this.form.rule.trim(), items };
    const req: Observable<unknown> = code ? this.api.updateCategory(code, body) : this.api.createCategory({ ...body, code: this.form.code.trim() });
    this.request.run(req, { busy: this.busy, success: 'บันทึกหมวดแล้ว', done: () => this.closeAndReload() });
  }

  remove() {
    const code = this.editingCode();
    if (!code || this.busy()) return;
    if (!confirm(`ลบหมวด ${code} และสินค้าในหมวดนี้ทั้งหมด ลบแล้วกู้คืนไม่ได้`)) return;
    this.request.run(this.api.deleteCategory(code), { busy: this.busy, success: 'ลบหมวดแล้ว', done: () => this.closeAndReload() });
  }

  private closeAndReload() {
    this.formOpen.set(false);
    this.load();
  }
}

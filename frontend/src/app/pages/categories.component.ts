import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ApiService } from '../core/api.service';
import { Category } from '../core/models';
import { ListLoader } from '../core/page-helpers';
import { TableStateComponent } from '../core/ui.components';

@Component({
  selector: 'app-categories',
  standalone: true,
  imports: [CommonModule, TableStateComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>หมวดหมู่สินค้า</h1>
        <p>ระบบจัดหมวดให้เองจากรายละเอียดสินค้า</p>
      </div>
    </div>

    <div class="card">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>หมวด</th><th>มีอะไรบ้าง</th>
              <th class="num">เช่า (ใบ)</th><th class="num">ขาย (ใบ)</th><th class="num">รวม (ใบ)</th>
            </tr>
          </thead>
          <tbody>
            @for (c of list.loading() ? [] : categories(); track c.code) {
              <tr>
                <td style="white-space:nowrap"><span class="chip blue">{{ c.code }}</span></td>
                <td style="min-width:180px;white-space:normal">
                  <b>{{ c.name }}</b>
                  <div class="small muted">{{ c.rule }}</div>
                </td>
                <td class="num">{{ c.rentCount ? (c.rentCount | number) : '—' }}</td>
                <td class="num">{{ c.saleCount ? (c.saleCount | number) : '—' }}</td>
                <td class="num"><b>{{ c.invoiceCount | number }}</b></td>
              </tr>
            } @empty {
              <tr app-table-state [cols]="5" [loading]="list.loading()" [error]="list.error()" empty="ยังไม่มีหมวดหมู่"></tr>
            }
          </tbody>
        </table>
      </div>
    </div>
  `,
})
export class CategoriesComponent {
  private api = inject(ApiService);

  readonly categories = signal<Category[]>([]);
  readonly list = new ListLoader();

  constructor() {
    this.list.run(this.api.categories(), (rows) => this.categories.set(rows));
  }
}

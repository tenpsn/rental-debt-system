import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { ApiService } from '../core/api.service';
import { Pager, PagerComponent } from '../core/pager.component';
import { AuthService } from '../core/auth.service';
import { Hospital } from '../core/models';
import { TableStateComponent } from '../core/ui.components';
import { HospitalFormComponent } from '../core/hospital-form.component';
import { ListLoader } from '../core/page-helpers';
import { AreaFilterComponent, RepProvinceFilter, hospitalsOf } from '../core/rep-province-filter';
import { SortHeaderComponent } from '../core/sort-header.component';
import { TableSort } from '../core/table-sort';

@Component({
  selector: 'app-hospitals',
  standalone: true,
  imports: [CommonModule, FormsModule, PagerComponent, HospitalFormComponent, AreaFilterComponent, SortHeaderComponent, TableStateComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>โรงพยาบาล</h1>
        <p>รายชื่อโรงพยาบาล ผู้แทนที่ดูแล และจำนวนสัญญาที่ใช้งาน</p>
      </div>
      @if (auth.canEdit()) {
        <button class="btn primary" (click)="openCreate()">+ เพิ่มโรงพยาบาล</button>
      }
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-body">
        <div class="filters filters-grid" [style.--filter-cols]="auth.isRep() ? 2 : 4">
          <div class="field">
            <label>ค้นหา</label>
            <input [ngModel]="search()" (ngModelChange)="search.set($event); pager.reset()" placeholder="ชื่อ หรือรหัสโรงพยาบาล" />
          </div>
          <app-area-filter [area]="area" (changed)="pager.reset()" />
          <div class="field">
            <label>กลุ่ม</label>
            <select [ngModel]="nmaFilter()" (ngModelChange)="nmaFilter.set($event); pager.reset()">
              <option value="">ทั้งหมด</option>
              <option value="NMA">เฉพาะ NMA (โคราช)</option>
              <option value="OTHER">ไม่อยู่ใน NMA</option>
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
              <th>โรงพยาบาล</th>
              <th>ผู้แทน</th>
              <th>ผู้ประสานงาน</th>
              <th class="num" appSort="activeContracts" [sort]="sort" (sorted)="pager.reset()">สัญญาใช้งาน</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            @for (h of pager.rows(); track h.id) {
              <tr>
                <td><b>{{ h.name }}</b>@if (h.isNma) { <span class="chip" style="margin-left:6px">NMA</span> }<div class="small muted">{{ subText(h) }}</div></td>
                <td>{{ h.repName || 'ยังไม่กำหนดผู้แทน' }}<div class="small muted">{{ h.province || 'ยังไม่ระบุจังหวัด' }}</div></td>
                <td class="small">
                  {{ h.contactName || '—' }}
                  <div class="muted">{{ h.contactPhone || '' }}</div>
                </td>
                <td class="num">{{ h.activeContracts | number }}</td>
                <td class="num">
                  @if (auth.canEdit()) {
                    <button class="btn sm" (click)="openEdit(h)">แก้ไข</button>
                  }
                </td>
              </tr>
            } @empty {
              <tr app-table-state [cols]="5" [loading]="list.loading()" [error]="list.error()" empty="ไม่พบโรงพยาบาลตามเงื่อนไข"></tr>
            }
          </tbody>
        </table>
      </div>
      <app-pager [pager]="pager" />
    </div>

    @if (formOpen()) {
      <app-hospital-form [hospital]="editing()" (saved)="onSaved()" (closed)="formOpen.set(false)" />
    }
  `,
})
export class HospitalsComponent {
  private api = inject(ApiService);
  readonly auth = inject(AuthService);

  readonly hospitals = signal<Hospital[]>([]);
  readonly search = signal('');
  // กรองกลุ่ม NMA หน้าหมวดหมู่สินค้าส่งค่ามาในลิงก์ได้
  readonly nmaFilter = signal(inject(ActivatedRoute).snapshot.queryParamMap.get('group') === 'NMA' ? 'NMA' : '');
  readonly area = new RepProvinceFilter();
  readonly sort = new TableSort<'activeContracts'>();

  // กรองจากรายชื่อที่โหลดมาแล้วทั้งหมด พิมพ์หรือเลือกแล้วเห็นผลทันที
  readonly shownHospitals = computed(() => {
    const keyword = this.search().trim().toLowerCase();
    const group = this.nmaFilter();
    const rows = hospitalsOf(this.hospitals(), this.area.repId(), this.area.province())
      .filter((h) => h.name.toLowerCase().includes(keyword) || (h.code ?? '').toLowerCase().includes(keyword))
      .filter((h) => !group || h.isNma === (group === 'NMA'));
    return this.sort.apply(rows);
  });

  // แบ่งรายการในตารางเป็นหน้า หน้าละ 10 รายการ
  readonly list = new ListLoader();
  readonly pager = new Pager(this.shownHospitals, 10, () => this.list);
  readonly formOpen = signal(false);
  readonly editing = signal<Hospital | null>(null);

  constructor() {
    this.load();
  }

  load() {
    this.list.run(this.api.hospitals(), (rows) => this.hospitals.set(rows));
  }

  // รหัสกับประเภทแสดงใต้ชื่อ เฉพาะแห่งที่กรอกไว้
  subText(h: Hospital) {
    return [h.code, h.hospitalType].filter(Boolean).join(' · ');
  }

  openCreate() {
    this.editing.set(null);
    this.formOpen.set(true);
  }

  openEdit(h: Hospital) {
    this.editing.set(h);
    this.formOpen.set(true);
  }

  onSaved() {
    this.formOpen.set(false);
    this.load();
    // จังหวัดหรือผู้แทนอาจเปลี่ยน โหลดตัวเลือกในช่องกรองใหม่ด้วย
    this.api.repAreas().subscribe((rows) => this.area.areas.set(rows));
  }
}

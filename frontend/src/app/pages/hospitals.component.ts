import { Component, DestroyRef, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { Pager, PagerComponent } from '../core/pager.component';
import { AuthService } from '../core/auth.service';
import { Hospital, Region, User } from '../core/models';
import { HospitalFormComponent } from '../core/hospital-form.component';

@Component({
  selector: 'app-hospitals',
  standalone: true,
  imports: [CommonModule, FormsModule, PagerComponent, HospitalFormComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>โรงพยาบาล</h1>
        <p>ข้อมูลลูกค้า ผู้แทนที่ดูแล และจำนวนสัญญาที่ใช้งาน</p>
      </div>
      @if (auth.canEdit()) {
        <button class="btn primary" (click)="openCreate()">+ เพิ่มโรงพยาบาล</button>
      }
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-body">
        <div class="filters">
          <div class="field" style="flex:1;min-width:200px">
            <label>ค้นหา</label>
            <input [(ngModel)]="search" (ngModelChange)="debouncedLoad()" placeholder="ชื่อ หรือรหัสโรงพยาบาล" />
          </div>
          @if (!auth.isRep()) {
          <div class="field">
            <label>ภาค</label>
            <select [(ngModel)]="regionId" (ngModelChange)="pager.reset(); load()">
              <option [ngValue]="null">ทุกภาค</option>
              @for (r of regions(); track r.id) { <option [ngValue]="r.id">{{ r.name }}</option> }
            </select>
          </div>
          }
          @if (!auth.isRep()) {
          <div class="field">
            <label>ผู้แทน</label>
            <select [(ngModel)]="repId" (ngModelChange)="pager.reset(); load()">
              <option [ngValue]="null">ทุกคน</option>
              @for (u of reps(); track u.id) { <option [ngValue]="u.id">{{ u.fullName }}</option> }
            </select>
          </div>
          }
        </div>
      </div>
    </div>

    <div class="card">
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>รหัส</th><th>โรงพยาบาล</th><th>จังหวัด</th><th>ภาค / ผู้แทน</th><th>ผู้ประสานงาน</th><th class="num">สัญญาใช้งาน</th><th></th></tr>
          </thead>
          <tbody>
            @for (h of pager.rows(); track h.id) {
              <tr>
                <td class="mono small">{{ h.code || '—' }}</td>
                <td><b>{{ h.name }}</b><div class="small muted">{{ h.hospitalType || '—' }}</div></td>
                <td class="small">{{ h.province || '—' }}</td>
                <td class="small">{{ h.regionName || '—' }}<div class="muted">{{ h.repName || 'ยังไม่กำหนดผู้แทน' }}</div></td>
                <td class="small">
                  {{ h.contactName || '—' }}
                  <div class="muted">{{ h.contactPhone || '' }}</div>
                </td>
                <td class="num">{{ h.activeContracts }}</td>
                <td class="num">
                  @if (auth.canEdit()) {
                    <button class="btn sm" (click)="openEdit(h)">แก้ไข</button>
                  }
                </td>
              </tr>
            } @empty {
              <tr><td colspan="7" class="empty">ไม่พบข้อมูล</td></tr>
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
  // แบ่งรายการในตารางเป็นหน้า หน้าละ 10 รายการ
  readonly pager = new Pager(this.hospitals, 10);
  readonly regions = signal<Region[]>([]);
  readonly reps = signal<User[]>([]);
  readonly formOpen = signal(false);
  readonly editing = signal<Hospital | null>(null);

  search = '';
  regionId: number | null = null;
  repId: string | null = null;

  private timer?: ReturnType<typeof setTimeout>;
  // ออกจากหน้านี้แล้วยกเลิกการค้นหาที่รออยู่
  private readonly clearTimer = inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));

  constructor() {
    this.api.regions().subscribe((r) => this.regions.set(r));
    this.api.users().subscribe((u) => this.reps.set(u.filter((x) => x.role === 'REP')));
    this.load();
  }

  debouncedLoad() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.pager.reset();
      this.load();
    }, 350);
  }

  load() {
    this.api.hospitals({ search: this.search, region_id: this.regionId, rep_id: this.repId }).subscribe((rows) => this.hospitals.set(rows));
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
  }
}

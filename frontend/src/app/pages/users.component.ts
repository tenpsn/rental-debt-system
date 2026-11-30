import { Component, inject, signal } from '@angular/core';
import { finalize } from 'rxjs';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { Pager, PagerComponent } from '../core/pager.component';
import { ToastService } from '../core/toast.service';
import { errorMessage } from '../core/auth.interceptor';
import { Region, User } from '../core/models';
import { ROLE_LABEL, ROLE_TONE, thaiDateTime } from '../core/format';
import { ModalDirective } from '../core/modal.directive';

@Component({
  selector: 'app-users',
  standalone: true,
  imports: [CommonModule, FormsModule, ModalDirective, PagerComponent],
  template: `
    <div class="page-head">
      <div>
        <h1>ผู้ใช้งาน</h1>
        <p>ผู้แทนพื้นที่เห็นเฉพาะโรงพยาบาลและสัญญาในพื้นที่ของตนเอง</p>
      </div>
      <button class="btn primary" (click)="openCreate()">+ เพิ่มผู้ใช้</button>
    </div>

    <div class="card">
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>ชื่อ</th><th>อีเมล</th><th>บทบาท</th><th>ภาค</th><th class="num">รพ. ที่ดูแล</th><th>เข้าใช้ล่าสุด</th><th>สถานะ</th><th></th></tr>
          </thead>
          <tbody>
            @for (u of pager.rows(); track u.id) {
              <tr>
                <td><b>{{ u.fullName }}</b><div class="small muted">{{ u.phone || '' }}</div></td>
                <td class="small">{{ u.email }}</td>
                <td><span [class]="'chip ' + roleTone(u.role)">{{ roleLabel(u.role) }}</span></td>
                <td class="small">{{ u.role === 'REP' ? (u.regionName || 'ยังไม่เลือกภาค') : 'ทั้งประเทศ' }}</td>
                <td class="num">{{ u.hospitalCount ?? '—' }}</td>
                <td class="small muted">{{ u.lastLoginAt ? thaiDateTime(u.lastLoginAt) : 'ยังไม่เข้าใช้' }}</td>
                <td>
                  <span class="chip" [class.green]="u.isActive" [class.red]="!u.isActive">{{ u.isActive ? 'ใช้งาน' : 'ปิด' }}</span>
                </td>
                <td class="num row-actions">
                  @if (!u.hasPassword) {
                    <button
                      class="btn sm icon-btn"
                      (click)="requestLink(u)"
                      [disabled]="busy() || !u.isActive"
                      [title]="u.isActive ? 'ขอลิงก์ตั้งรหัสผ่าน' : 'บัญชีปิดอยู่'"
                      aria-label="ขอลิงก์ตั้งรหัสผ่าน"
                    >
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                      </svg>
                    </button>
                  }
                  <button class="btn sm" (click)="openEdit(u)">แก้ไข</button>
                </td>
              </tr>
            } @empty {
              <tr><td colspan="8" class="empty">ไม่พบผู้ใช้</td></tr>
            }
          </tbody>
        </table>
      </div>
      <app-pager [pager]="pager" />
    </div>

    @if (formOpen()) {
      <div class="modal-backdrop" appModal (dismiss)="formOpen.set(false)">
        <div class="modal" (click)="$event.stopPropagation()">
          <div class="modal-head"><h2>{{ editingId() ? 'แก้ไขผู้ใช้' : 'เพิ่มผู้ใช้' }}</h2></div>
          <div class="modal-body" style="display:flex;flex-direction:column;gap:12px">
            <div class="field"><label>ชื่อ-นามสกุล *</label><input [(ngModel)]="form.fullName" /></div>
            <div class="field"><label>อีเมล *</label><input type="email" [(ngModel)]="form.email" [disabled]="!!editingId()" /></div>
            <div class="grid grid-2">
              <div class="field">
                <label>บทบาท</label>
                <select [(ngModel)]="form.role">
                  <option value="REP">ผู้แทนพื้นที่</option>
                  <option value="ACCOUNTING">ฝ่ายบัญชี</option>
                  <option value="MANAGER">ผู้จัดการ</option>
                  <option value="ADMIN">ผู้ดูแลระบบ</option>
                </select>
              </div>
              <!-- ภาคใช้กับผู้แทนพื้นที่เท่านั้น บทบาทอื่นไม่ต้องเลือก -->
              @if (form.role === 'REP') {
                <div class="field">
                  <label>ภาค *</label>
                  <select [(ngModel)]="form.regionId">
                    <option [ngValue]="null" disabled>— เลือกภาค —</option>
                    @for (r of regions(); track r.id) { <option [ngValue]="r.id">{{ r.name }}</option> }
                  </select>
                </div>
              }
            </div>
            <div class="grid grid-2">
              <div class="field"><label>โทรศัพท์</label><input type="tel" autocomplete="off" [(ngModel)]="form.phone" /></div>
              @if (editingId()) {
                <div class="field">
                  <label>รหัสผ่านใหม่ (ถ้าต้องการเปลี่ยน)</label>
                  <!-- บอกเบราว์เซอร์ว่าเป็นรหัสผ่านใหม่ จะได้ไม่เติมรหัสที่จำไว้ให้เอง -->
                  <input type="password" autocomplete="new-password" [(ngModel)]="form.password" placeholder="อย่างน้อย 8 ตัวอักษร" />
                </div>
              }
            </div>
            <div class="account-status">
              <div>
                <b>เปิดใช้งานบัญชี</b>
                <div class="small muted">{{ form.isActive ? 'ผู้ใช้นี้เข้าสู่ระบบได้' : 'ปิดอยู่ ผู้ใช้นี้เข้าสู่ระบบไม่ได้' }}</div>
              </div>
              <button
                type="button"
                role="switch"
                class="switch"
                [class.on]="form.isActive"
                [attr.aria-checked]="form.isActive"
                aria-label="เปิดใช้งานบัญชี"
                (click)="form.isActive = !form.isActive"
              >
                <span class="knob"></span>
              </button>
            </div>
          </div>
          <div class="modal-foot">
            <button class="btn" (click)="formOpen.set(false)">ยกเลิก</button>
            <button class="btn primary" (click)="save()" [disabled]="busy()">บันทึก</button>
          </div>
        </div>
      </div>
    }

    @if (inviteLink(); as link) {
      <div class="modal-backdrop" appModal (dismiss)="inviteLink.set(null)">
        <div class="modal" (click)="$event.stopPropagation()">
          <div class="modal-head"><h2>ลิงก์ตั้งรหัสผ่าน</h2></div>
          <div class="modal-body" style="display:flex;flex-direction:column;gap:12px">
            <div>ส่งลิงก์นี้ให้ <b>{{ link.fullName }}</b> ({{ link.email }}) เปิดแล้วตั้งรหัสผ่านเองได้เลย</div>
            <div class="link-row">
              <input readonly [value]="link.url" (focus)="$any($event.target).select()" aria-label="ลิงก์ตั้งรหัสผ่าน" />
              <button class="btn primary" (click)="copyLink(link.url)">คัดลอก</button>
            </div>
            <div class="small muted">
              ใช้ได้ครั้งเดียว หมดอายุ {{ thaiDateTime(link.expiresAt) }} ถ้ากดขอลิงก์ใหม่ ลิงก์นี้จะใช้ไม่ได้ทันที
            </div>
          </div>
          <div class="modal-foot">
            <button class="btn" (click)="inviteLink.set(null)">ปิด</button>
          </div>
        </div>
      </div>
    }
  `,
  styles: `
    .row-actions { white-space: nowrap; }
    .row-actions .btn + .btn { margin-left: 6px; }
    .icon-btn { display: inline-flex; align-items: center; justify-content: center; vertical-align: middle; }
    .link-row { display: flex; gap: 8px; }
    .link-row input { flex: 1; min-width: 0; font-size: 13px; }
    .account-status { display: flex; align-items: center; justify-content: space-between; gap: 12px;
                      padding: 12px 14px; border: 1px solid var(--line); border-radius: 10px; }
    .switch { position: relative; flex: none; width: 46px; height: 26px; border-radius: 999px; border: none;
              background: #c9d3df; cursor: pointer; transition: background .15s; padding: 0; }
    .switch.on { background: var(--green); }
    .switch:focus-visible { outline: none; box-shadow: 0 0 0 3px rgba(29,111,214,.25); }
    .knob { position: absolute; top: 3px; left: 3px; width: 20px; height: 20px; border-radius: 50%; background: #fff;
            box-shadow: 0 1px 3px rgba(0,0,0,.25); transition: transform .15s; }
    .switch.on .knob { transform: translateX(20px); }
  `,
})
export class UsersComponent {
  // กันกดปุ่มบันทึกซ้ำระหว่างรอผล
  readonly busy = signal(false);
  private api = inject(ApiService);
  private toast = inject(ToastService);

  readonly users = signal<User[]>([]);
  // แบ่งรายการในตารางเป็นหน้า หน้าละ 10 รายการ
  readonly pager = new Pager(this.users, 10);
  readonly regions = signal<Region[]>([]);
  readonly formOpen = signal(false);
  readonly editingId = signal<string | null>(null);
  // ลิงก์ตั้งรหัสผ่านที่เพิ่งสร้าง แสดงให้ผู้ดูแลคัดลอกไปส่ง
  readonly inviteLink = signal<{ url: string; email: string; fullName: string; expiresAt: string } | null>(null);

  form = this.blank();

  readonly roleLabel = (r: string) => ROLE_LABEL[r] ?? r;
  readonly roleTone = (r: string) => ROLE_TONE[r] ?? '';
  readonly thaiDateTime = thaiDateTime;

  constructor() {
    this.api.regions().subscribe((r) => this.regions.set(r));
    this.load();
  }

  private blank() {
    return { fullName: '', email: '', role: 'REP', regionId: null as number | null, phone: '', password: '', isActive: true };
  }

  load() {
    this.api.users().subscribe((rows) => this.users.set(rows));
  }

  openCreate() {
    this.form = this.blank();
    this.editingId.set(null);
    this.formOpen.set(true);
  }

  openEdit(u: User) {
    this.form = {
      fullName: u.fullName,
      email: u.email,
      role: u.role,
      regionId: u.regionId,
      phone: u.phone ?? '',
      password: '',
      isActive: u.isActive ?? true,
    };
    this.editingId.set(u.id);
    this.formOpen.set(true);
  }

  // สร้างลิงก์ใหม่ ลิงก์เก่าของผู้ใช้คนนี้จะใช้ไม่ได้
  requestLink(u: User) {
    if (this.busy()) return;
    this.busy.set(true);
    this.api.createInviteLink(u.id).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: (res) => {
        const url = `${location.origin}/set-password/${res.token}`;
        this.inviteLink.set({ url, email: u.email, fullName: u.fullName, expiresAt: res.expiresAt });
      },
      error: (e) => this.toast.error(errorMessage(e)),
    });
  }

  copyLink(url: string) {
    navigator.clipboard
      .writeText(url)
      .then(() => this.toast.success('คัดลอกลิงก์แล้ว'))
      .catch(() => this.toast.error('คัดลอกไม่ได้ ให้เลือกข้อความในช่องแล้วคัดลอกเอง'));
  }

  save() {
    const id = this.editingId();
    const isRep = this.form.role === 'REP';
    if (isRep && this.form.regionId === null) {
      this.toast.error('กรุณาเลือกภาคของผู้แทนพื้นที่');
      return;
    }
    const body: Record<string, unknown> = {
      fullName: this.form.fullName,
      role: this.form.role,
      regionId: isRep ? this.form.regionId : null,
      phone: this.form.phone || null,
      isActive: this.form.isActive,
    };
    if (!id) body['email'] = this.form.email;
    if (this.form.password) body['password'] = this.form.password;

    const req = id ? this.api.updateUser(id, body) : this.api.createUser(body);
    if (this.busy()) return;
    this.busy.set(true);
    req.pipe(finalize(() => this.busy.set(false))).subscribe({
      next: () => {
        this.toast.success('บันทึกผู้ใช้แล้ว');
        this.formOpen.set(false);
        this.load();
      },
      error: (e) => this.toast.error(errorMessage(e)),
    });
  }
}

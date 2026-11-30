import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { errorMessage } from '../core/auth.interceptor';

// หน้าตั้งรหัสผ่านจากลิงก์ที่ผู้ดูแลระบบส่งให้ ไม่ต้องเข้าสู่ระบบก่อน
@Component({
  selector: 'app-set-password',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <div class="setpw-wrap">
      <div class="setpw-card card">
        <div class="brand" style="border:none;padding:0;margin-bottom:18px">
          <div class="brand-mark">R</div>
          <div class="brand-text"><b>Rental Debt</b><span>ระบบบันทึกและติดตามหนี้ค่าเช่าเครื่อง</span></div>
        </div>

        @if (loading()) {
          <p class="muted">กำลังตรวจสอบลิงก์…</p>
        } @else if (invalid()) {
          <h2>ลิงก์ใช้ไม่ได้</h2>
          <div class="alert" style="margin:14px 0">{{ invalid() }}</div>
          <a class="btn" routerLink="/login">ไปหน้าเข้าสู่ระบบ</a>
        } @else {
          <form (ngSubmit)="submit()">
            <h2>ตั้งรหัสผ่าน</h2>
            <p class="muted small" style="margin:4px 0 18px">
              สำหรับ <b>{{ fullName() }}</b> ({{ email() }})
            </p>

            @if (error()) {
              <div class="alert" style="margin-bottom:14px">{{ error() }}</div>
            }

            <input type="email" name="username" [value]="email()" autocomplete="username" hidden />
            <div class="field" style="margin-bottom:12px">
              <label>รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร)</label>
              <input name="password" type="password" [(ngModel)]="password" autocomplete="new-password" required />
            </div>
            <div class="field" style="margin-bottom:8px">
              <label>ยืนยันรหัสผ่านใหม่</label>
              <input name="confirm" type="password" [(ngModel)]="confirm" autocomplete="new-password" required />
            </div>

            <button class="btn primary" style="width:100%;margin-top:12px;padding:10px" [disabled]="saving()">
              {{ saving() ? 'กำลังบันทึก…' : 'บันทึกรหัสผ่าน' }}
            </button>
          </form>
        }
      </div>
    </div>

    <style>
      .setpw-wrap { min-height: 100vh; display: grid; place-items: center; padding: 24px 16px; background: #f6f8fb; }
      .setpw-card { width: 100%; max-width: 400px; padding: 28px; }
      .setpw-card .brand-text b { color: var(--ink, #10243d); }
      .setpw-card .brand-text span { color: var(--muted); }
    </style>
  `,
})
export class SetPasswordComponent {
  private api = inject(ApiService);
  private router = inject(Router);
  private readonly token = inject(ActivatedRoute).snapshot.paramMap.get('token') ?? '';

  password = '';
  confirm = '';
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly invalid = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly email = signal('');
  readonly fullName = signal('');

  constructor() {
    this.api.inviteInfo(this.token).subscribe({
      next: (info) => {
        this.email.set(info.email);
        this.fullName.set(info.fullName);
        this.loading.set(false);
      },
      error: (e) => {
        this.invalid.set(errorMessage(e));
        this.loading.set(false);
      },
    });
  }

  submit() {
    if (this.password.length < 8) {
      this.error.set('รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร');
      return;
    }
    if (this.password !== this.confirm) {
      this.error.set('รหัสผ่านทั้งสองช่องไม่ตรงกัน');
      return;
    }
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    this.api.setPasswordFromInvite(this.token, this.password).subscribe({
      next: () => this.router.navigate(['/login'], { queryParams: { passwordSet: 1 } }),
      error: (e) => {
        this.saving.set(false);
        this.error.set(errorMessage(e));
      },
    });
  }
}

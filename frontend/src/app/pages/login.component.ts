import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService, takeLogoutReason } from '../core/auth.service';
import { errorMessage } from '../core/auth.interceptor';
import { IconComponent } from '../core/icon.component';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, FormsModule, IconComponent],
  template: `
    <div class="login-wrap">
      <section class="login-hero">
        <div class="hero-grid"></div>
        <div class="hero-inner">
          <div class="hero-brand">
            <div class="brand-mark lg"><svg appIcon="logo"></svg></div>
            <div class="brand-text"><b>Rental Debt</b><span>ระบบบันทึกและติดตามหนี้ค่าเช่าเครื่อง</span></div>
          </div>

          <h1>ติดตามทุกงวด ทุกใบแจ้งหนี้<br />และทุกเช็ค <em>ในที่เดียว</em></h1>
          <p class="hero-lead">
            ควบคุมการออกใบแจ้งหนี้ให้ครบทุกงวดตามสัญญา ติดตามการส่งเอกสารถึงผู้แทนและโรงพยาบาล
            พร้อมรายงานอายุหนี้และยอดคงเหลือในสัญญาแบบเรียลไทม์
          </p>

          <ul class="hero-features">
            <li>
              <span class="feat-ic"><svg appIcon="calendar-check"></svg></span>
              <div><b>ครบทุกงวด</b><span>สรุปงวดที่ยังไม่แจ้งหนี้ เทียบกับงวดทั้งหมดในสัญญา</span></div>
            </li>
            <li>
              <span class="feat-ic"><svg appIcon="send"></svg></span>
              <div><b>ตรวจย้อนหลังได้</b><span>ส่งใบแจ้งหนี้เมื่อไร วิธีใด ถึงใคร</span></div>
            </li>
            <li>
              <span class="feat-ic"><svg appIcon="clock"></svg></span>
              <div><b>อายุหนี้ 30 / 60 / 90 วัน</b><span>แยกตามผู้แทนและโรงพยาบาล</span></div>
            </li>
          </ul>
        </div>
        <div class="hero-foot">ระบบใช้งานภายในบริษัท</div>
      </section>

      <section class="login-form-wrap">
        <form class="login-card" (ngSubmit)="submit()">
          <div class="mobile-brand">
            <div class="brand-mark"><svg appIcon="logo"></svg></div>
            <div class="brand-text"><b>Rental Debt</b><span>ติดตามหนี้ค่าเช่าเครื่อง</span></div>
          </div>

          <h2>เข้าสู่ระบบ</h2>
          <p class="login-sub">ยินดีต้อนรับกลับมา กรอกข้อมูลเพื่อเริ่มใช้งาน</p>

          @if (passwordSet() && !error()) {
            <div class="alert info login-alert" role="status">
              <svg appIcon="info"></svg><span>ตั้งรหัสผ่านเรียบร้อยแล้ว เข้าสู่ระบบด้วยรหัสผ่านใหม่ได้เลย</span>
            </div>
          }
          @if (expired() && !error()) {
            <div class="alert info login-alert" role="status">
              <svg appIcon="info"></svg><span>{{ logoutReason || 'หมดเวลาเข้าสู่ระบบ กรุณาเข้าสู่ระบบใหม่อีกครั้ง' }}</span>
            </div>
          }
          @if (error()) {
            <div class="alert login-alert" role="alert"><svg appIcon="alert"></svg><span>{{ error() }}</span></div>
          }

          <div class="field login-field">
            <label for="login-email">อีเมล</label>
            <div class="input-ic">
              <svg appIcon="mail"></svg>
              <input id="login-email" name="email" type="email" [(ngModel)]="email" placeholder="name@company.co.th"
                     autocomplete="username" required />
            </div>
          </div>
          <div class="field login-field">
            <label for="login-password">รหัสผ่าน</label>
            <div class="input-ic has-toggle">
              <svg appIcon="lock"></svg>
              <input id="login-password" name="password" [type]="showPassword() ? 'text' : 'password'" [(ngModel)]="password"
                     autocomplete="current-password" required (keyup)="checkCaps($event)" (keydown)="checkCaps($event)" />
              <button type="button" class="pw-toggle" (click)="showPassword.set(!showPassword())"
                      [attr.aria-label]="showPassword() ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'" [attr.aria-pressed]="showPassword()">
                <svg [appIcon]="showPassword() ? 'eye-off' : 'eye'"></svg>
              </button>
            </div>
            @if (capsOn()) {
              <div class="caps-hint">เปิดตัวพิมพ์ใหญ่ (Caps Lock) ค้างไว้อยู่</div>
            }
          </div>

          <button class="btn primary login-btn" [disabled]="loading()" [attr.aria-busy]="loading()">
            @if (loading()) {
              <span class="spinner" aria-hidden="true"></span> กำลังเข้าสู่ระบบ…
            } @else {
              เข้าสู่ระบบ <svg appIcon="arrow-right"></svg>
            }
          </button>

          <p class="login-help">ลืมรหัสผ่านหรือยังไม่มีบัญชี ติดต่อผู้ดูแลระบบ</p>
        </form>
      </section>
    </div>

    <style>
      .login-wrap { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, .9fr); min-height: 100vh; }

      .login-hero {
        position: relative; overflow: hidden; color: #dbe6f3;
        background:
          radial-gradient(900px 520px at 85% 110%, rgba(45, 170, 160, .22) 0%, transparent 60%),
          radial-gradient(1100px 620px at 10% -10%, #1f5590 0%, transparent 60%),
          linear-gradient(160deg, #0f2744 0%, #0b1c31 100%);
        display: flex; flex-direction: column; justify-content: center; padding: 56px 64px;
      }
      .hero-grid {
        position: absolute; inset: 0; pointer-events: none; opacity: .5;
        background-image: linear-gradient(rgba(255,255,255,.045) 1px, transparent 1px),
                          linear-gradient(90deg, rgba(255,255,255,.045) 1px, transparent 1px);
        background-size: 44px 44px;
        mask-image: radial-gradient(ellipse at 30% 40%, #000 20%, transparent 75%);
        -webkit-mask-image: radial-gradient(ellipse at 30% 40%, #000 20%, transparent 75%);
      }
      .hero-inner { position: relative; max-width: 540px; }
      .hero-brand { display: flex; align-items: center; gap: 12px; }
      .hero-brand .brand-text b { font-size: 16px; }
      .hero-brand .brand-text span { font-size: 12.5px; color: #9fb6d0; }
      .hero-inner h1 { color: #fff; font-size: 34px; line-height: 1.45; margin: 40px 0 16px; }
      .hero-inner h1 em { font-style: normal; color: #7cc4ff; }
      .hero-lead { color: #b3c6db; font-size: 15px; line-height: 1.8; margin: 0; }
      .hero-features { list-style: none; margin: 32px 0 0; padding: 0; display: grid; gap: 12px; }
      .hero-features li {
        display: flex; gap: 14px; align-items: center; padding: 12px 14px; border-radius: 12px;
        background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.07);
      }
      .hero-features b { display: block; color: #fff; font-size: 14px; font-weight: 600; }
      .hero-features span { color: #a9bfd6; font-size: 13px; }
      .feat-ic {
        flex: none; width: 38px; height: 38px; border-radius: 10px; display: grid; place-items: center;
        background: rgba(78,161,255,.14); color: #8cc8ff;
      }
      .feat-ic svg { width: 19px; height: 19px; }
      .hero-foot { position: absolute; left: 64px; bottom: 28px; font-size: 12px; color: #7f98b5; }

      .login-form-wrap { display: grid; place-items: center; padding: 32px 24px; background: var(--bg); }
      .login-card {
        width: 100%; max-width: 420px; background: #fff; border: 1px solid var(--line); border-radius: 16px;
        padding: 36px 32px 28px; box-shadow: 0 1px 2px rgba(16,24,40,.04), 0 20px 48px rgba(16,24,40,.08);
      }
      .login-card h2 { font-size: 24px; }
      .login-sub { margin: 6px 0 24px; color: var(--muted); font-size: 14px; }
      .login-alert { display: flex; gap: 10px; align-items: flex-start; margin-bottom: 16px; }
      .login-alert svg { width: 18px; height: 18px; flex: none; margin-top: 1px; }
      .login-field { margin-bottom: 16px; }
      .login-field label { font-size: 13.5px; color: #34465b; font-weight: 500; }
      .input-ic { position: relative; }
      .input-ic > svg {
        position: absolute; left: 13px; top: 50%; transform: translateY(-50%);
        width: 18px; height: 18px; color: #8a9aae; pointer-events: none; transition: color .15s;
      }
      .input-ic:focus-within > svg { color: var(--brand); }
      .input-ic input { height: 46px; padding-left: 42px; font-size: 15px; border-radius: 10px; }
      .input-ic.has-toggle input { padding-right: 48px; }
      .pw-toggle {
        position: absolute; right: 3px; top: 50%; transform: translateY(-50%);
        width: 40px; height: 40px; border: none; background: none; border-radius: 8px;
        display: grid; place-items: center; color: #6b7a8d; cursor: pointer; transition: background .15s, color .15s;
      }
      .pw-toggle:hover { background: #f1f4f8; color: var(--ink); }
      .pw-toggle:focus-visible { outline: 2px solid var(--brand); outline-offset: 1px; }
      .pw-toggle svg { width: 18px; height: 18px; }
      .caps-hint { font-size: 12.5px; color: var(--amber); margin-top: 2px; }
      .login-btn {
        width: 100%; height: 48px; margin-top: 8px; font-size: 15px; font-weight: 600;
        justify-content: center; gap: 8px; border-radius: 10px;
      }
      .login-btn svg { width: 18px; height: 18px; transition: transform .2s; }
      .login-btn:hover:not(:disabled) svg { transform: translateX(3px); }
      .spinner {
        width: 16px; height: 16px; border-radius: 50%; border: 2px solid rgba(255,255,255,.4);
        border-top-color: #fff; animation: login-spin .7s linear infinite;
      }
      @keyframes login-spin { to { transform: rotate(360deg); } }
      .login-help { margin: 20px 0 0; text-align: center; font-size: 13px; color: var(--muted); }

      .mobile-brand { display: none; align-items: center; gap: 10px; margin-bottom: 28px; }
      .mobile-brand .brand-text b { color: var(--ink); }
      .mobile-brand .brand-text span { color: var(--muted); }

      @media (max-width: 1100px) {
        .login-hero { padding: 48px 40px; }
        .hero-foot { left: 40px; }
        .hero-inner h1 { font-size: 28px; }
      }
      @media (max-width: 900px) {
        .login-wrap { grid-template-columns: 1fr; }
        .login-hero { display: none; }
        .mobile-brand { display: flex; }
      }
      @media (max-width: 480px) {
        .login-form-wrap { padding: 48px 16px 20px; place-items: start center; }
        .login-card { padding: 28px 20px 22px; border-radius: 14px; }
      }
      @media (prefers-reduced-motion: reduce) { .spinner { animation-duration: 2s; } }
    </style>
  `,
})
export class LoginComponent {
  private auth = inject(AuthService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

  email = '';
  password = '';
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  // สลับแสดงหรือซ่อนรหัสผ่าน และเตือนเมื่อเปิดตัวพิมพ์ใหญ่ค้างไว้
  readonly showPassword = signal(false);
  readonly capsOn = signal(false);
  // มาจากการหมดเวลาเข้าสู่ระบบ และหน้าที่จะพากลับไปหลังล็อกอิน
  readonly expired = signal(this.route.snapshot.queryParamMap.get('expired') === '1');
  // เหตุผลจากเซิร์ฟเวอร์ เช่น บัญชีถูกปิด หรือบทบาทถูกเปลี่ยน
  readonly logoutReason = takeLogoutReason();
  // มาจากหน้าตั้งรหัสผ่านจากลิงก์
  readonly passwordSet = signal(this.route.snapshot.queryParamMap.get('passwordSet') === '1');
  private readonly returnUrl = this.route.snapshot.queryParamMap.get('returnUrl');

  checkCaps(event: KeyboardEvent) {
    if (typeof event.getModifierState === 'function') this.capsOn.set(event.getModifierState('CapsLock'));
  }

  submit() {
    if (!this.email || !this.password) {
      this.error.set('กรุณากรอกอีเมลและรหัสผ่าน');
      return;
    }
    this.loading.set(true);
    this.error.set(null);
    this.auth.login(this.email.trim(), this.password).subscribe({
      next: () => {
        this.loading.set(false);
        // กลับไปหน้าที่ค้างไว้ ถ้าเป็นที่อยู่ภายในระบบเท่านั้น
        const url = this.returnUrl ?? '';
        const target = url.startsWith('/') && !/^\/[\/\\]/.test(url) && !url.startsWith('/login') ? url : '/dashboard';
        this.router.navigateByUrl(target);
      },
      error: (e) => {
        this.loading.set(false);
        this.error.set(errorMessage(e));
      },
    });
  }
}

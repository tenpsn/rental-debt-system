import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { filter, finalize } from 'rxjs';
import { AuthService } from '../core/auth.service';
import { ApiService } from '../core/api.service';
import { ToastService } from '../core/toast.service';
import { errorMessage } from '../core/auth.interceptor';
import { ROLE_LABEL } from '../core/format';
import { ModalDirective } from '../core/modal.directive';
import { IconComponent } from '../core/icon.component';

const SESSION_CHECK_MS = 60_000;

// ชื่อที่ใช้จำว่าผู้ใช้ย่อหรือกางเมนูไว้
const NAV_KEY = 'rds.nav';

@Component({
  selector: 'app-shell',
  standalone: true,
  imports: [CommonModule, RouterOutlet, RouterLink, RouterLinkActive, FormsModule, ModalDirective, IconComponent],
  template: `
    <div class="app-shell" [class.nav-open]="navOpen()" [class.nav-mini]="navMini()">
      <!-- พื้นหลังมืดตอนเปิดเมนูบนจอเล็ก กดแล้วปิดเมนู -->
      <div class="nav-backdrop" (click)="navOpen.set(false)"></div>
      <aside class="sidebar">
        <div class="brand">
          <div class="brand-mark"><svg appIcon="logo"></svg></div>
          <div class="brand-text">
            <b>Rental Debt</b>
            <span>ติดตามหนี้ค่าเช่าเครื่อง</span>
          </div>
        </div>

        <nav class="nav" aria-label="เมนูหลัก">
          <div class="nav-label">งานประจำวัน</div>
          <a routerLink="/dashboard" title="ภาพรวม" routerLinkActive="active" ariaCurrentWhenActive="page"><svg class="ic" appIcon="dashboard"></svg><span>ภาพรวม</span></a>
          <a routerLink="/contracts" title="สัญญา" routerLinkActive="active" ariaCurrentWhenActive="page"><svg class="ic" appIcon="contract"></svg><span>สัญญา</span></a>
          <a routerLink="/invoices" title="ใบแจ้งหนี้" routerLinkActive="active" ariaCurrentWhenActive="page"><svg class="ic" appIcon="invoice"></svg><span>ใบแจ้งหนี้</span></a>
          <a routerLink="/cheques" title="เช็ค / รับชำระ" [class.active]="onPaymentPage()" [attr.aria-current]="onPaymentPage() ? 'page' : null"><svg class="ic" appIcon="cheque"></svg><span>เช็ค / รับชำระ</span></a>
          <a routerLink="/receipts" title="ใบเสร็จ / ใบกำกับภาษี" routerLinkActive="active" ariaCurrentWhenActive="page"><svg class="ic" appIcon="receipt"></svg><span>ใบเสร็จ / ใบกำกับภาษี</span></a>
          <a routerLink="/credit-notes" title="ใบลดหนี้" routerLinkActive="active" ariaCurrentWhenActive="page"><svg class="ic" appIcon="credit"></svg><span>ใบลดหนี้</span></a>

          <div class="nav-label">วิเคราะห์</div>
          <a routerLink="/reports" title="รายงานสรุปหนี้" routerLinkActive="active" ariaCurrentWhenActive="page"><svg class="ic" appIcon="pie"></svg><span>รายงานสรุปหนี้</span></a>
          <a routerLink="/invoice-report" title="รายงานใบแจ้งหนี้" routerLinkActive="active" ariaCurrentWhenActive="page"><svg class="ic" appIcon="report"></svg><span>รายงานใบแจ้งหนี้</span></a>
          <a routerLink="/payment-chart" title="กราฟการจ่ายเงิน" routerLinkActive="active" ariaCurrentWhenActive="page"><svg class="ic" appIcon="chart"></svg><span>กราฟการจ่ายเงิน</span></a>

          <div class="nav-label">ตั้งค่าข้อมูล</div>
          <a routerLink="/hospitals" title="โรงพยาบาล" routerLinkActive="active" ariaCurrentWhenActive="page"><svg class="ic" appIcon="hospital"></svg><span>โรงพยาบาล</span></a>
          <a routerLink="/categories" title="หมวดหมู่สินค้า" routerLinkActive="active" ariaCurrentWhenActive="page"><svg class="ic" appIcon="tag"></svg><span>หมวดหมู่สินค้า</span></a>

          @if (auth.canViewAudit()) {
            <div class="nav-label">ผู้ดูแลระบบ</div>
            @if (auth.isAdmin()) {
              <a routerLink="/users" title="ผู้ใช้งาน" routerLinkActive="active" ariaCurrentWhenActive="page"><svg class="ic" appIcon="users"></svg><span>ผู้ใช้งาน</span></a>
            }
            <a routerLink="/audit" title="บันทึกการใช้งาน" routerLinkActive="active" ariaCurrentWhenActive="page"><svg class="ic" appIcon="history"></svg><span>บันทึกการใช้งาน</span></a>
          }
        </nav>

        <div class="sidebar-foot">
          <span class="dot" aria-hidden="true"></span>
          <span>เวอร์ชัน 1.0 · ข้อมูล ณ {{ today }}</span>
        </div>
      </aside>

      <div class="main">
        <header class="topbar">
          <div class="row">
            <!-- จอใหญ่กดแล้วย่อหรือกางเมนู จอเล็กกดแล้วเปิดเมนู -->
            <button class="nav-toggle" aria-label="ย่อหรือกางเมนู" title="ย่อหรือกางเมนู" (click)="toggleNav()"><svg appIcon="menu"></svg></button>
            <div class="crumb">{{ title() }}</div>
          </div>
          <div class="who">
            <div class="avatar">{{ initials() }}</div>
            <div class="who-text">
              <div style="font-weight:600">{{ auth.user()?.fullName }}</div>
              <div class="small muted">{{ roleLabel() }}{{ auth.user()?.regionName ? ' · ' + auth.user()?.regionName : '' }}</div>
            </div>
            <button class="btn sm" (click)="menuOpen.set(!menuOpen())">บัญชี ▾</button>
          </div>
        </header>

        @if (menuOpen()) {
          <div style="position:fixed;right:12px;top:62px;z-index:50;background:#fff;border:1px solid var(--line);border-radius:10px;box-shadow:var(--shadow);padding:6px;min-width:200px">
            <button class="btn sm" style="width:100%;justify-content:flex-start;border:none" (click)="openPassword()">เปลี่ยนรหัสผ่าน</button>
            <button class="btn sm" style="width:100%;justify-content:flex-start;border:none;color:var(--red)" (click)="auth.logout()">ออกจากระบบ</button>
          </div>
        }

        <main class="content">
          <router-outlet />
        </main>
      </div>
    </div>

    @if (passwordOpen()) {
      <div class="modal-backdrop" appModal (dismiss)="passwordOpen.set(false)">
        <div class="modal" (click)="$event.stopPropagation()" style="max-width:420px">
          <div class="modal-head"><h2>เปลี่ยนรหัสผ่าน</h2></div>
          <div class="modal-body" style="display:flex;flex-direction:column;gap:12px">
            <div class="field"><label>รหัสผ่านปัจจุบัน</label><input type="password" [(ngModel)]="pw.current" /></div>
            <div class="field"><label>รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร)</label><input type="password" [(ngModel)]="pw.next" /></div>
            <div class="field"><label>ยืนยันรหัสผ่านใหม่</label><input type="password" [(ngModel)]="pw.confirm" /></div>
          </div>
          <div class="modal-foot">
            <button class="btn" (click)="passwordOpen.set(false)">ยกเลิก</button>
            <button class="btn primary" (click)="savePassword()" [disabled]="busy()">บันทึก</button>
          </div>
        </div>
      </div>
    }

    <div class="toast-wrap">
      @for (t of toast.toasts(); track t.id) {
        <div class="toast" [class.error]="t.tone === 'error'" [class.success]="t.tone === 'success'" (click)="toast.dismiss(t.id)">
          {{ t.text }}
        </div>
      }
    </div>
  `,
})
export class ShellComponent {
  // กันกดปุ่มบันทึกซ้ำระหว่างรอผล
  readonly busy = signal(false);
  readonly auth = inject(AuthService);
  private api = inject(ApiService);
  private toastSvc = inject(ToastService);
  readonly toast = this.toastSvc;
  private router = inject(Router);

  readonly menuOpen = signal(false);
  readonly navOpen = signal(false);
  // เริ่มต้นย่อเมนูเหลือแต่ไอคอน ถ้าเคยกางไว้ให้จำไว้ในเครื่องนี้
  readonly navMini = signal(localStorage.getItem(NAV_KEY) !== 'full');
  readonly passwordOpen = signal(false);
  readonly title = signal('ภาพรวม');
  // หน้าเช็คและหน้ารายละเอียดรับชำระ อยู่ในเมนูเช็คและรับชำระเดียวกัน
  readonly onPaymentPage = signal(false);
  pw = { current: '', next: '', confirm: '' };

  readonly today = new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date());
  readonly initials = computed(() => (this.auth.user()?.fullName ?? '?').trim().charAt(0));
  readonly roleLabel = computed(() => ROLE_LABEL[this.auth.user()?.role ?? ''] ?? '');

  toggleNav() {
    if (window.matchMedia('(max-width: 1023px)').matches) {
      this.navOpen.set(!this.navOpen());
      return;
    }
    this.navMini.set(!this.navMini());
    localStorage.setItem(NAV_KEY, this.navMini() ? 'mini' : 'full');
  }

  constructor() {
    this.router.events.pipe(filter((e) => e instanceof NavigationEnd)).subscribe(() => {
      let route = this.router.routerState.snapshot.root;
      while (route.firstChild) route = route.firstChild;
      this.title.set((route.data['title'] as string) ?? 'ภาพรวม');
      this.onPaymentPage.set(/^\/(cheques|payments)(\/|\?|$)/.test(this.router.url));
      this.menuOpen.set(false);
      // เปลี่ยนหน้าแล้วปิดเมนูด้านข้างบนจอเล็ก
      this.navOpen.set(false);
    });

    // ตรวจทุก 1 นาที และทุกครั้งที่กลับมาที่แท็บนี้ ว่าบัญชียังใช้ได้อยู่
    // ถ้าผู้ดูแลปิดบัญชี เปลี่ยนรหัส หรือเปลี่ยนบทบาท เครื่องนี้จะถูกพาออกเอง
    const check = () => {
      if (this.auth.isLoggedIn()) this.auth.checkSession().subscribe({ error: () => {} });
    };
    const timer = setInterval(check, SESSION_CHECK_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisible);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    });
  }

  openPassword() {
    this.menuOpen.set(false);
    this.pw = { current: '', next: '', confirm: '' };
    this.passwordOpen.set(true);
  }

  savePassword() {
    if (this.pw.next.length < 8) return this.toastSvc.error('รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร');
    if (this.pw.next !== this.pw.confirm) return this.toastSvc.error('รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน');
    if (this.busy()) return;
    this.busy.set(true);
    this.api.changePassword({ current_password: this.pw.current, new_password: this.pw.next }).pipe(finalize(() => this.busy.set(false))).subscribe({
      next: (res) => {
        // token เดิมใช้ไม่ได้แล้ว เก็บ token ใหม่ไว้ใช้ต่อ
        this.auth.replaceToken(res.token);
        this.toastSvc.success('เปลี่ยนรหัสผ่านแล้ว อุปกรณ์อื่นที่เข้าระบบไว้จะต้องเข้าสู่ระบบใหม่');
        this.passwordOpen.set(false);
      },
      error: (e) => this.toastSvc.error(errorMessage(e)),
    });
  }
}

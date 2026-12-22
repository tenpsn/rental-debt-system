import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';

export const authGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  // จำหน้าที่จะเปิดไว้ เข้าสู่ระบบแล้วจะพากลับมาหน้านี้
  if (!auth.isLoggedIn()) return router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
  // token หมดอายุแล้ว ไม่ต้องเปิดหน้าแล้วค่อยเด้งออก
  if (auth.isTokenExpired()) {
    auth.logout(false);
    return router.createUrlTree(['/login'], { queryParams: { expired: 1, returnUrl: state.url } });
  }
  return true;
};

// สร้างตัวกันหน้าตามสิทธิ์ ถ้าไม่มีสิทธิ์จะพาไปหน้าที่กำหนด
function roleGuard(allowed: (auth: AuthService) => boolean, fallbackUrl: string): CanActivateFn {
  return () => (allowed(inject(AuthService)) ? true : inject(Router).createUrlTree([fallbackUrl]));
}

// หน้าผู้ใช้งานและบันทึกการใช้งาน เปิดได้เฉพาะผู้ดูแลระบบ
export const adminGuard = roleGuard((auth) => auth.isAdmin(), '/dashboard');

// หน้าสร้างสัญญา เปิดได้เฉพาะคนที่มีสิทธิ์แก้สัญญา
export const editorGuard = roleGuard((auth) => auth.canEdit(), '/contracts');

// หน้าบันทึกใบแจ้งหนี้ เปิดได้เฉพาะคนที่มีสิทธิ์ออกใบแจ้งหนี้
export const invoiceGuard = roleGuard((auth) => auth.canInvoice(), '/invoices');

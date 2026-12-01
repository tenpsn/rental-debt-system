import { ApplicationConfig, provideZoneChangeDetection } from '@angular/core';
import { NavigationError, provideRouter, withComponentInputBinding, withNavigationErrorHandler } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { routes } from './app.routes';
import { authInterceptor } from './core/auth.interceptor';

// หลังอัปเดตระบบ หน้าที่เปิดค้างไว้จะหาไฟล์ของหน้าอื่นไม่เจอและขึ้นจอขาว
// เจอแบบนี้ให้โหลดหน้าใหม่ไปยังหน้าที่จะไปเอง แต่ไม่เกินครั้งเดียวในหนึ่งนาที
function reloadOnStaleBuild(event: NavigationError) {
  const message = String((event.error as Error)?.message ?? event.error);
  if (!/dynamically imported module|Loading chunk|Importing a module script failed/i.test(message)) return;
  const key = 'rds.reloadedAt';
  let last = 0;
  try { last = Number(sessionStorage.getItem(key) || 0); } catch {}
  if (Date.now() - last < 60_000) return;
  try { sessionStorage.setItem(key, String(Date.now())); } catch {}
  location.assign(event.url);
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(routes, withComponentInputBinding(), withNavigationErrorHandler(reloadOnStaleBuild)),
    provideHttpClient(withInterceptors([authInterceptor])),
  ],
};

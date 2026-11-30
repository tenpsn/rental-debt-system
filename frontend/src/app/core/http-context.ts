import { HttpContextToken } from '@angular/common/http';

// คำขอที่ทำเบื้องหลัง ถ้าโหลดไม่สำเร็จไม่ต้องแจ้งผู้ใช้
export const SILENT_REQUEST = new HttpContextToken<boolean>(() => false);

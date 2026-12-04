import { Injectable, WritableSignal, inject } from '@angular/core';
import { Observable, Subscription, finalize } from 'rxjs';
import { ToastService } from './toast.service';
import { errorMessage } from './auth.interceptor';

export interface RunOptions<T> {
  // ตัวบอกว่ากำลังทำงาน จะเปิดตอนเริ่มและปิดเมื่อเสร็จ
  busy?: WritableSignal<boolean>;
  // ข้อความแจ้งเมื่อสำเร็จ ใส่เป็นฟังก์ชันได้ถ้าต้องใช้ผลลัพธ์
  success?: string | ((value: T) => string);
  // สิ่งที่ทำต่อเมื่อสำเร็จ เช่น ปิดหน้าต่างหรือโหลดใหม่
  done?: (value: T) => void;
}

// เรียก API แบบที่ใช้ทุกหน้า สำเร็จแจ้งข้อความ ไม่สำเร็จแจ้งข้อผิดพลาด
@Injectable({ providedIn: 'root' })
export class RequestService {
  private readonly toast = inject(ToastService);

  run<T>(request: Observable<T>, options: RunOptions<T> = {}): Subscription {
    const { busy, success, done } = options;
    busy?.set(true);
    const source = busy ? request.pipe(finalize(() => busy.set(false))) : request;
    return source.subscribe({
      next: (value) => {
        const message = typeof success === 'function' ? success(value) : success;
        if (message) this.toast.success(message);
        done?.(value);
      },
      error: (e) => this.toast.error(errorMessage(e)),
    });
  }

  // ถามเหตุผลก่อนยกเลิกรายการ ถ้ากดยกเลิกที่กล่องถามหรือกำลังทำงานอยู่จะไม่ทำอะไร
  cancelWithReason<T>(question: string, request: (reason: string) => Observable<T>, options: RunOptions<T> = {}) {
    if (options.busy?.()) return;
    const reason = prompt(question, '');
    if (reason === null) return;
    this.run(request(reason.trim()), options);
  }
}

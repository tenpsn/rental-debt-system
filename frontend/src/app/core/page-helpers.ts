import { ApplicationRef, DestroyRef, Signal, WritableSignal, effect, inject, signal, untracked } from '@angular/core';
import { Observable } from 'rxjs';
import { errorMessage } from './auth.interceptor';

// หน่วงการทำงาน ถ้าเรียกซ้ำก่อนครบเวลาจะเริ่มนับใหม่ ใช้กับช่องค้นหา
// ต้องสร้างตอนประกาศตัวแปรในหน้า ออกจากหน้าแล้วจะยกเลิกงานที่รออยู่ให้เอง
export function debounce(action: () => void, delayMs = 350): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  inject(DestroyRef).onDestroy(() => clearTimeout(timer));
  return () => {
    clearTimeout(timer);
    timer = setTimeout(action, delayMs);
  };
}

// สร้างคำสั่งพิมพ์ที่แสดงทุกแถวก่อนพิมพ์ พิมพ์เสร็จแล้วกลับไปแบ่งหน้าเหมือนเดิม
// สั่งวาดหน้าจอใหม่ทันทีก่อนพิมพ์ ไม่อย่างนั้นอาจพิมพ์ออกมาแค่หน้าแรก
export function createPrinter(printing: WritableSignal<boolean>): () => void {
  const appRef = inject(ApplicationRef);
  return () => {
    printing.set(true);
    appRef.tick();
    window.print();
    printing.set(false);
  };
}

// ตัวโหลดข้อมูลหน้ารายละเอียด โหลดใหม่ทุกครั้งที่รหัสในลิงก์เปลี่ยน
// ล้างข้อมูลเก่าก่อนโหลด และข้ามผลที่มาช้าของรหัสก่อนหน้า
export function detailLoader<T>(
  id: Signal<string>,
  fetch: (id: string) => Observable<T>,
  hooks: { reset?: () => void; loaded?: (value: T) => void } = {},
) {
  const data = signal<T | null>(null);
  const error = signal('');
  const reload = () => {
    const current = id();
    fetch(current).subscribe({
      next: (value) => {
        if (current !== id()) return;
        data.set(value);
        hooks.loaded?.(value);
      },
      error: (e) => {
        if (current === id()) error.set(errorMessage(e));
      },
    });
  };
  effect(() => {
    id();
    untracked(() => {
      data.set(null);
      error.set('');
      hooks.reset?.();
      reload();
    });
  });
  return { data, error, reload };
}

// ตัวโหลดข้อมูลหน้ารายการ ดูแลสถานะกำลังโหลดกับข้อความผิดพลาด
// ถ้าสั่งโหลดซ้ำก่อนผลเก่ามาถึง จะใช้แค่ผลของครั้งล่าสุด
export class ListLoader {
  readonly loading = signal(false);
  readonly error = signal('');
  private requestNo = 0;

  run<T>(request: Observable<T>, apply: (value: T) => void) {
    const no = ++this.requestNo;
    this.loading.set(true);
    this.error.set('');
    request.subscribe({
      next: (value) => {
        if (no !== this.requestNo) return;
        apply(value);
        this.loading.set(false);
      },
      error: (e) => {
        if (no !== this.requestNo) return;
        this.error.set(errorMessage(e));
        this.loading.set(false);
      },
    });
  }
}

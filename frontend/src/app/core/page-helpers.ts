import { ApplicationRef, DestroyRef, WritableSignal, inject } from '@angular/core';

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

import { signal } from '@angular/core';

// ตัวช่วยเรียงตารางตามคอลัมน์ตัวเลขที่กด ใช้หนึ่งตัวต่อหนึ่งตาราง
// ถ้ายังไม่เลือกคอลัมน์ จะคงลำดับเดิมจากเซิร์ฟเวอร์
export class TableSort<K extends string> {
  private readonly key = signal<K | null>(null);
  private readonly asc = signal(false);

  // กดคอลัมน์เดิมซ้ำเพื่อสลับทิศ กดคอลัมน์ใหม่เริ่มจากมากไปน้อย
  toggle(key: K): void {
    this.asc.set(this.key() === key && !this.asc());
    this.key.set(key);
  }

  isActive(key: K): boolean {
    return this.key() === key;
  }

  // คอลัมน์ที่ยังไม่ได้เรียงแสดงลูกศรสองทาง ให้รู้ว่ากดได้
  mark(key: K): string {
    if (!this.isActive(key)) return '⇅';
    return this.asc() ? '↑' : '↓';
  }

  apply<T extends Record<K, number>>(rows: T[]): T[] {
    const key = this.key();
    if (!key) return rows;
    const dir = this.asc() ? 1 : -1;
    return [...rows].sort((a, b) => (a[key] - b[key]) * dir);
  }
}

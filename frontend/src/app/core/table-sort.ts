import { signal } from '@angular/core';

// ตัวช่วยเรียงตารางตามคอลัมน์ตัวเลขที่กด ใช้หนึ่งตัวต่อหนึ่งตาราง
// ถ้ายังไม่เลือกคอลัมน์ จะคงลำดับเดิมจากเซิร์ฟเวอร์
export class TableSort<K extends string> {
  private readonly key = signal<K | null>(null);
  private readonly asc = signal(false);

  // initialKey คือคอลัมน์ที่เรียงตั้งแต่เปิดหน้า
  // ascFirst คือคอลัมน์ที่กดครั้งแรกแล้วเรียงจากน้อยไปมาก เช่น ชื่อ
  constructor(initialKey: K | null = null, private readonly ascFirst: K[] = []) {
    this.key.set(initialKey);
    this.asc.set(initialKey !== null && ascFirst.includes(initialKey));
  }

  // กดคอลัมน์เดิมซ้ำเพื่อสลับทิศ กดคอลัมน์ใหม่เริ่มจากมากไปน้อย
  toggle(key: K): void {
    this.asc.set(this.key() === key ? !this.asc() : this.ascFirst.includes(key));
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

  // ค่าที่ส่งให้เซิร์ฟเวอร์เรียง ใช้กับตารางที่ขอข้อมูลทีละหน้า
  params(): { sort: K | null; dir: 'asc' | 'desc' } {
    return { sort: this.key(), dir: this.asc() ? 'asc' : 'desc' };
  }

  apply<T extends Record<K, number>>(rows: T[]): T[] {
    const key = this.key();
    if (!key) return rows;
    const dir = this.asc() ? 1 : -1;
    return [...rows].sort((a, b) => (a[key] - b[key]) * dir);
  }
}

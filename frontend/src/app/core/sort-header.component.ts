import { Component, input, output } from '@angular/core';

// สิ่งที่หัวคอลัมน์ต้องใช้จากตัวเรียงของตาราง
export interface SortState {
  toggle(key: string): void;
  isActive(key: string): boolean;
  mark(key: string): string;
}

// หัวคอลัมน์ที่กดเรียงได้ ใช้ร่วมกันทุกตาราง
// หลังกดแล้วแจ้งออกทาง sorted ให้หน้ากลับไปหน้าแรกหรือโหลดใหม่
@Component({
  selector: 'th[appSort]',
  standalone: true,
  host: { class: 'sortable', '(click)': 'onClick()' },
  template: `<ng-content /> <span class="sort-mark" [class.on]="sort().isActive(appSort())">{{ sort().mark(appSort()) }}</span>`,
})
export class SortHeaderComponent {
  readonly appSort = input.required<string>();
  readonly sort = input.required<SortState>();
  readonly sorted = output<void>();

  onClick() {
    this.sort().toggle(this.appSort());
    this.sorted.emit();
  }
}

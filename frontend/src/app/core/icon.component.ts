import { Component, input } from '@angular/core';

// ไอคอนเส้นแบบเดียวกันทั้งระบบ ใช้แทนตัวอักษรสัญลักษณ์
// วิธีใช้ ใส่ svg appIcon="ชื่อไอคอน" แล้วกำหนดขนาดด้วย css
@Component({
  selector: 'svg[appIcon]',
  standalone: true,
  host: {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
  },
  template: `
    @switch (appIcon()) {
      @case ('dashboard') {
        <svg:rect width="7" height="9" x="3" y="3" rx="1" />
        <svg:rect width="7" height="5" x="14" y="3" rx="1" />
        <svg:rect width="7" height="9" x="14" y="12" rx="1" />
        <svg:rect width="7" height="5" x="3" y="16" rx="1" />
      }
      @case ('contract') {
        <svg:path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
        <svg:path d="M14 2v4a2 2 0 0 0 2 2h4" />
        <svg:path d="M10 9H8" /><svg:path d="M16 13H8" /><svg:path d="M16 17H8" />
      }
      @case ('invoice') {
        <svg:path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z" />
        <svg:path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8" />
        <svg:path d="M12 17.5v-11" />
      }
      @case ('cheque') {
        <svg:rect width="20" height="12" x="2" y="6" rx="2" />
        <svg:circle cx="12" cy="12" r="2" />
        <svg:path d="M6 12h.01M18 12h.01" />
      }
      @case ('receipt') {
        <svg:path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
        <svg:path d="M14 2v4a2 2 0 0 0 2 2h4" />
        <svg:path d="m9 15 2 2 4-4" />
      }
      @case ('credit') {
        <svg:path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
        <svg:path d="M14 2v4a2 2 0 0 0 2 2h4" />
        <svg:path d="M9 14h6" />
      }
      @case ('pie') {
        <svg:path d="M21.21 15.89A10 10 0 1 1 8 2.83" />
        <svg:path d="M22 12A10 10 0 0 0 12 2v10z" />
      }
      @case ('report') {
        <svg:rect width="8" height="4" x="8" y="2" rx="1" />
        <svg:path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
        <svg:path d="M12 11h4" /><svg:path d="M12 16h4" /><svg:path d="M8 11h.01" /><svg:path d="M8 16h.01" />
      }
      @case ('chart') {
        <svg:path d="M3 3v18h18" />
        <svg:path d="m19 9-5 5-4-4-3 3" />
      }
      @case ('hospital') {
        <svg:path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z" />
        <svg:path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2" />
        <svg:path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2" />
        <svg:path d="M10 6h4" /><svg:path d="M12 4v4" /><svg:path d="M10 14h4" /><svg:path d="M10 18h4" />
      }
      @case ('tag') {
        <svg:path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z" />
        <svg:circle cx="7.5" cy="7.5" r="1" />
      }
      @case ('users') {
        <svg:path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <svg:circle cx="9" cy="7" r="4" />
        <svg:path d="M22 21v-2a4 4 0 0 0-3-3.87" />
        <svg:path d="M16 3.13a4 4 0 0 1 0 7.75" />
      }
      @case ('history') {
        <svg:path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
        <svg:path d="M3 3v5h5" />
        <svg:path d="M12 7v5l4 2" />
      }
      @case ('mail') {
        <svg:rect width="20" height="16" x="2" y="4" rx="2" />
        <svg:path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
      }
      @case ('lock') {
        <svg:rect width="18" height="11" x="3" y="11" rx="2" />
        <svg:path d="M7 11V7a5 5 0 0 1 10 0v4" />
      }
      @case ('eye') {
        <svg:path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
        <svg:circle cx="12" cy="12" r="3" />
      }
      @case ('eye-off') {
        <svg:path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" />
        <svg:path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" />
        <svg:path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" />
        <svg:path d="m2 2 20 20" />
      }
      @case ('calendar-check') {
        <svg:path d="M8 2v4" /><svg:path d="M16 2v4" />
        <svg:rect width="18" height="18" x="3" y="4" rx="2" />
        <svg:path d="M3 10h18" /><svg:path d="m9 16 2 2 4-4" />
      }
      @case ('send') {
        <svg:path d="m22 2-7 20-4-9-9-4Z" />
        <svg:path d="M22 2 11 13" />
      }
      @case ('clock') {
        <svg:circle cx="12" cy="12" r="10" />
        <svg:path d="M12 6v6l4 2" />
      }
      @case ('alert') {
        <svg:circle cx="12" cy="12" r="10" />
        <svg:path d="M12 8v4" /><svg:path d="M12 16h.01" />
      }
      @case ('info') {
        <svg:circle cx="12" cy="12" r="10" />
        <svg:path d="M12 16v-4" /><svg:path d="M12 8h.01" />
      }
      @case ('menu') {
        <svg:path d="M4 6h16" /><svg:path d="M4 12h16" /><svg:path d="M4 18h16" />
      }
      @case ('arrow-right') {
        <svg:path d="M5 12h14" /><svg:path d="m12 5 7 7-7 7" />
      }
      @case ('logo') {
        <svg:path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z" />
        <svg:path d="M8 8h8" /><svg:path d="M8 12h8" /><svg:path d="M8 16h5" />
      }
    }
  `,
})
export class IconComponent {
  readonly appIcon = input.required<string>();
}

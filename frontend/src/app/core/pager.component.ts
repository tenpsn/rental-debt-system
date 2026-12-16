import { Component, ElementRef, Signal, afterRenderEffect, computed, inject, input, signal } from '@angular/core';
import { Observable } from 'rxjs';
import { ListLoader } from './page-helpers';

// สิ่งที่แถบเลื่อนหน้าต้องใช้ ใช้ได้ทั้งแบบแบ่งหน้าในเครื่องและแบบขอจาก server ทีละหน้า
export interface PagerLike {
  readonly total: Signal<number>;
  readonly totalPages: Signal<number>;
  readonly currentPage: Signal<number>;
  readonly firstIndex: Signal<number>;
  readonly lastIndex: Signal<number>;
  readonly loading?: () => boolean;
  goTo(page: number): void;
}

// สถานะการโหลดที่ตารางต้องรู้ ใช้กับ ListLoader ได้เลย
interface LoadStatus {
  readonly loading: Signal<boolean>;
  readonly error: Signal<string>;
}

// ตัวช่วยแบ่งรายการเป็นหน้า หน้าละกี่รายการก็ได้
// ส่ง status มาด้วย ตารางจะซ่อนข้อมูลเก่าและขึ้นว่ากำลังโหลดระหว่างรอ
export class Pager<T> implements PagerLike {
  readonly page = signal(1);
  readonly total = computed(() => this.source().length);
  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.total() / this.pageSize)));
  readonly currentPage = computed(() => Math.min(this.page(), this.totalPages()));
  readonly loading = () => this.status?.().loading() ?? false;
  readonly rows = computed(() => {
    if (this.loading() || this.status?.().error()) return [];
    const start = (this.currentPage() - 1) * this.pageSize;
    return this.source().slice(start, start + this.pageSize);
  });
  readonly firstIndex = computed(() => (this.total() ? (this.currentPage() - 1) * this.pageSize + 1 : 0));
  readonly lastIndex = computed(() => Math.min(this.currentPage() * this.pageSize, this.total()));
  // ทุกแถวไม่แบ่งหน้า ใช้ตอนสั่งพิมพ์
  readonly allRows = computed(() => this.source());

  constructor(private source: Signal<T[]>, readonly pageSize = 10, private status?: () => LoadStatus) {}

  goTo(page: number) {
    this.page.set(Math.min(Math.max(1, page), this.totalPages()));
  }

  reset() {
    this.page.set(1);
  }
}

// แบ่งหน้าแบบขอข้อมูลจาก server ทีละหน้า ใช้กับรายการที่มีข้อมูลมาก
// ดูแลสถานะกำลังโหลดกับข้อความผิดพลาดให้ด้วย ผลที่มาช้ากว่าครั้งล่าสุดจะไม่ถูกใช้
export class ServerPager<T> implements PagerLike {
  readonly page = signal(1);
  readonly total = signal(0);
  private readonly loadedRows = signal<T[]>([]);
  // ระหว่างโหลดไม่แสดงข้อมูลเก่า ตารางจะขึ้นว่ากำลังโหลดแทน
  readonly rows = computed(() => (this.loading() || this.error() ? [] : this.loadedRows()));
  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.total() / this.pageSize)));
  readonly currentPage = computed(() => this.page());
  readonly firstIndex = computed(() => (this.total() ? (this.page() - 1) * this.pageSize + 1 : 0));
  readonly lastIndex = computed(() => Math.min(this.page() * this.pageSize, this.total()));
  private readonly loader = new ListLoader();
  readonly loading = this.loader.loading;
  readonly error = this.loader.error;

  // fetch คือฟังก์ชันที่ขอข้อมูลของหน้านั้นจาก server
  constructor(
    private fetch: (page: number) => Observable<{ rows: T[]; total: number }>,
    readonly pageSize = 10,
  ) {}

  private load(page: number) {
    this.loader.run(this.fetch(page), (res) => {
      this.loadedRows.set(res.rows);
      this.total.set(res.total);
    });
  }

  goTo(page: number) {
    const target = Math.min(Math.max(1, page), this.totalPages());
    this.page.set(target);
    this.load(target);
  }

  // กลับไปหน้าแรกแล้วโหลดใหม่ ใช้ตอนเปลี่ยนตัวกรอง
  reset() {
    this.page.set(1);
    this.load(1);
  }
}

// แถบเลื่อนหน้าใต้ตาราง จะซ่อนเองถ้ามีข้อมูลไม่เกินหนึ่งหน้า
@Component({
  selector: 'app-pager',
  standalone: true,
  template: `
    @if (pager().totalPages() > 1) {
      <div class="card-foot row between wrap">
        <span class="small muted">
          แสดง {{ pager().firstIndex().toLocaleString() }}–{{ pager().lastIndex().toLocaleString() }} จาก {{ pager().total().toLocaleString() }} รายการ
        </span>
        <div class="row wrap" style="gap:4px">
          <button class="btn sm" [disabled]="pager().currentPage() === 1" (click)="change(pager().currentPage() - 1)">ก่อนหน้า</button>
          @for (p of pageNumbers(); track $index) {
            @if (p === 0) {
              <input
                #pageBox
                class="page-box"
                [class.active]="inMiddle()"
                inputmode="numeric"
                placeholder="…"
                title="พิมพ์เลขหน้าแล้วกด Enter"
                [value]="inMiddle() ? pager().currentPage() : ''"
                maxlength="5"
                (input)="onlyDigits(pageBox)"
                (keydown.enter)="jump(pageBox)"
                (blur)="jump(pageBox)"
              />
            } @else {
              <button class="btn sm" [class.primary]="p === pager().currentPage()" (click)="change(p)">{{ p }}</button>
            }
          }
          <button class="btn sm" [disabled]="pager().currentPage() === pager().totalPages()" (click)="change(pager().currentPage() + 1)">ถัดไป</button>
        </div>
      </div>
    }
  `,
  styles: `
    .page-box { width: 52px; min-height: 0; padding: 5px 6px; font-size: 12px; text-align: center; }
    .page-box.active { border-color: var(--brand); color: var(--brand); font-weight: 600; }
  `,
})
export class PagerComponent {
  readonly pager = input.required<PagerLike>();
  private host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    // จำความสูงของแถวไว้หลังโหลดเสร็จ ใช้เป็นความสูงของช่องกำลังโหลดรอบถัดไป
    afterRenderEffect(() => {
      const pager = this.pager();
      pager.currentPage();
      pager.total();
      if (pager.loading?.()) return;
      const card = this.host.nativeElement.closest<HTMLElement>('.card');
      const body = card?.querySelector('tbody');
      if (card && body) card.style.setProperty('--rows-height', `${body.offsetHeight}px`);
    });
  }

  // ถ้าไม่เกิน 3 หน้า แสดงเลขครบทุกหน้า ถ้าเกินแสดงสามหน้าแรก ช่องกรอกเลขหน้า และสามหน้าสุดท้าย
  // ใช้ศูนย์แทนตำแหน่งของช่องกรอกเลขหน้า
  readonly pageNumbers = computed(() => {
    const total = this.pager().totalPages();
    if (total <= 3) return Array.from({ length: total }, (_, i) => i + 1);
    const pages = [1, 2, 3, 0];
    for (let p = this.lastGroupStart(); p <= total; p++) pages.push(p);
    return pages;
  });

  // หน้าที่ดูอยู่ไม่ได้อยู่ในปุ่มสามหน้าแรกหรือสามหน้าสุดท้าย จะแสดงเลขหน้าในช่องกรอกแทน
  readonly inMiddle = computed(() => {
    const current = this.pager().currentPage();
    return this.pager().totalPages() > 3 && current > 3 && current < this.lastGroupStart();
  });

  // เลขหน้าแรกของกลุ่มสามหน้าสุดท้าย ไม่ให้ซ้ำกับสามหน้าแรก
  private lastGroupStart() {
    return Math.max(4, this.pager().totalPages() - 2);
  }

  // ลบทุกอย่างที่ไม่ใช่ตัวเลขออกทันทีที่พิมพ์หรือวาง
  onlyDigits(box: HTMLInputElement) {
    const digits = box.value.replace(/\D/g, '');
    if (digits !== box.value) box.value = digits;
  }

  // เปลี่ยนหน้าแล้วเลื่อนจอตามให้แถบเลื่อนหน้าอยู่ที่เดิมบนจอ ตารางสั้นหรือยาวลงก็ไม่กระโดด
  // ข้อมูลที่โหลดจาก server มาช้า จึงคอยดูขนาดกล่องอีกครู่หนึ่งแล้วปรับตาม
  change(page: number) {
    const host = this.host.nativeElement;
    const before = host.getBoundingClientRect().top;
    this.pager().goTo(page);
    const keepInPlace = () => {
      const moved = host.getBoundingClientRect().top - before;
      if (Math.abs(moved) > 1) window.scrollBy({ top: moved });
    };
    requestAnimationFrame(keepInPlace);
    const card = host.closest('.card');
    if (!card) return;
    const watcher = new ResizeObserver(keepInPlace);
    watcher.observe(card);
    setTimeout(() => watcher.disconnect(), 3000);
  }

  // ไปหน้าที่พิมพ์ไว้ ถ้าช่องว่างอยู่จะคืนค่าเดิม
  jump(box: HTMLInputElement) {
    const page = Math.floor(Number(box.value.trim()));
    if (box.value.trim() && Number.isFinite(page) && page !== this.pager().currentPage()) this.change(page);
    box.value = this.inMiddle() ? String(this.pager().currentPage()) : '';
  }
}

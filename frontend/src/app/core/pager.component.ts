import { Component, ElementRef, Signal, computed, inject, input, signal } from '@angular/core';

// ตัวช่วยแบ่งรายการเป็นหน้า หน้าละกี่รายการก็ได้
// ถ้าข้อมูลลดลงจนหน้าที่เลือกไม่มีแล้ว จะเลื่อนไปหน้าสุดท้ายให้เอง
export class Pager<T> {
  readonly page = signal(1);
  readonly total = computed(() => this.source().length);
  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.total() / this.pageSize)));
  readonly currentPage = computed(() => Math.min(this.page(), this.totalPages()));
  readonly rows = computed(() => {
    const start = (this.currentPage() - 1) * this.pageSize;
    return this.source().slice(start, start + this.pageSize);
  });
  readonly firstIndex = computed(() => (this.total() ? (this.currentPage() - 1) * this.pageSize + 1 : 0));
  readonly lastIndex = computed(() => Math.min(this.currentPage() * this.pageSize, this.total()));

  constructor(private source: Signal<T[]>, readonly pageSize = 10) {}

  goTo(page: number) {
    this.page.set(Math.min(Math.max(1, page), this.totalPages()));
  }

  reset() {
    this.page.set(1);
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
          แสดง {{ pager().firstIndex() }}–{{ pager().lastIndex() }} จาก {{ pager().total().toLocaleString() }} รายการ
        </span>
        <div class="row" style="gap:4px">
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
  readonly pager = input.required<Pager<unknown>>();
  private host = inject<ElementRef<HTMLElement>>(ElementRef);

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

  // เปลี่ยนหน้าแล้วเลื่อนจอกลับไปหัวกล่องของตารางนี้ ถ้าหัวกล่องเลื่อนพ้นจอไปแล้ว
  // หน้าสุดท้ายมีรายการน้อยกว่า กล่องจะเตี้ยลง ถ้าไม่เลื่อนจอจะไปตกที่กล่องด้านล่าง
  change(page: number) {
    this.pager().goTo(page);
    requestAnimationFrame(() => {
      const card = this.host.nativeElement.closest('.card');
      if (!card) return;
      const top = card.getBoundingClientRect().top;
      const topbarHeight = document.querySelector('.topbar')?.getBoundingClientRect().height ?? 0;
      if (top < topbarHeight) window.scrollBy({ top: top - topbarHeight - 12, behavior: 'smooth' });
    });
  }

  // ไปหน้าที่พิมพ์ไว้ ถ้าช่องว่างอยู่จะคืนค่าเดิม
  jump(box: HTMLInputElement) {
    const page = Math.floor(Number(box.value.trim()));
    if (box.value.trim() && Number.isFinite(page) && page !== this.pager().currentPage()) this.change(page);
    box.value = this.inMiddle() ? String(this.pager().currentPage()) : '';
  }
}

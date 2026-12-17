import { Component, booleanAttribute, computed, effect, inject, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { AllocationRow } from './models';
import { PAYMENT_STATE_LABEL, baht, labelOf, thaiDateShort, thaiDateTime, toneOf } from './format';

// ข้อความระหว่างรอข้อมูล แก้ที่นี่ที่เดียวเปลี่ยนทุกหน้า
const LOADING_TEXT = 'กำลังโหลดข้อมูล…';

// กล่องแจ้งระหว่างโหลดข้อมูล ใช้ได้ทุกหน้า
// ถ้าโหลดไม่สำเร็จจะแสดงสาเหตุ และลิงก์กลับถ้ามี
@Component({
  selector: 'app-load-state',
  standalone: true,
  imports: [RouterLink],
  template: `
    <div class="card"><div class="empty">
      @if (error()) {
        <div [style.margin-bottom.px]="back() ? 10 : 0">โหลดข้อมูลไม่สำเร็จ: {{ error() }}</div>
        @if (back()) { <a [routerLink]="back()">← {{ backText() }}</a> }
      } @else {
        {{ loadingText }}
      }
    </div></div>
  `,
})
export class LoadStateComponent {
  readonly error = input('');
  readonly back = input('');
  readonly backText = input('');
  readonly loadingText = LOADING_TEXT;
}

// แถวเดียวในตาราง แสดงข้อความกำลังโหลด โหลดไม่สำเร็จ หรือไม่มีข้อมูล
// ใช้แทนแถวว่างท้ายตาราง
@Component({
  selector: 'tr[app-table-state]',
  standalone: true,
  host: { '[class.table-loading]': 'loading()' },
  template: `<td [attr.colspan]="cols()" class="empty" [class.small]="small()">{{ error() ? 'โหลดข้อมูลไม่สำเร็จ: ' + error() : loading() ? loadingText : empty() }}</td>`,
})
export class TableStateComponent {
  readonly loadingText = LOADING_TEXT;
  readonly cols = input.required<number>();
  readonly loading = input(false);
  readonly error = input('');
  readonly empty = input('ไม่มีข้อมูล');
  readonly small = input(false, { transform: booleanAttribute });
}

// เนื้อในกล่องตัวเลขสรุป ใส่ไว้ในกล่องที่มีคลาส kpi และสีของกล่อง
// ถ้าต้องการบรรทัดล่างแบบพิเศษ ใส่เนื้อหาไว้ข้างในแทน meta
@Component({
  selector: '[app-kpi]',
  standalone: true,
  template: `
    <div class="bar"></div>
    <div class="label">{{ label() }}</div>
    <div class="value" [style.font-size]="small() ? '20px' : null">{{ value() }}@if (unit()) {<small> {{ unit() }}</small>}</div>
    @if (meta() !== null) { <div class="meta">{{ meta() }}</div> }
    <ng-content />
  `,
})
export class KpiComponent {
  readonly label = input('');
  readonly value = input<string | number | null>('');
  readonly unit = input('');
  readonly meta = input<string | null>(null);
  readonly small = input(false, { transform: booleanAttribute });
}

// ตารางใบแจ้งหนี้ที่ถูกตัดชำระ ใช้ในหน้ารายละเอียดเช็คและหน้ารายละเอียดการรับชำระ
@Component({
  selector: 'app-allocation-table',
  standalone: true,
  imports: [RouterLink],
  template: `
    <div class="table-wrap">
      <table>
        <thead><tr><th>ใบแจ้งหนี้</th><th>วันที่ออก</th><th>ครบกำหนด</th><th class="num">ยอดใบ</th><th class="num">ตัดชำระ</th><th>สถานะใบ</th></tr></thead>
        <tbody>
          @for (a of rows(); track a.id) {
            <tr class="clickable" [routerLink]="['/invoices', a.invoiceId]">
              <td class="mono small">{{ a.invoiceNo }}</td>
              <td class="small">{{ thaiDateShort(a.issueDate) }}</td>
              <td class="small">{{ thaiDateShort(a.dueDate) }}</td>
              <td class="num">{{ baht(a.invoiceTotal) }}</td>
              <td class="num"><b>{{ baht(a.amount) }}</b></td>
              <td><span [class]="'chip ' + toneOf(states, a.paymentState)">{{ labelOf(states, a.paymentState) }}</span></td>
            </tr>
          } @empty {
            <tr><td colspan="6" class="empty small">{{ emptyText() }}</td></tr>
          }
        </tbody>
      </table>
    </div>
  `,
})
export class AllocationTableComponent {
  readonly rows = input.required<AllocationRow[]>();
  readonly emptyText = input('ไม่มีใบแจ้งหนี้ที่ตัดชำระ');
  readonly states = PAYMENT_STATE_LABEL;
  readonly baht = baht;
  readonly thaiDateShort = thaiDateShort;
  readonly labelOf = labelOf;
  readonly toneOf = toneOf;
}

// กล่องแจ้งว่ารายการรับชำระนี้ถูกยกเลิกแล้ว พร้อมวันเวลา ผู้ยกเลิก และเหตุผล
@Component({
  selector: 'app-cancelled-note',
  standalone: true,
  template: `
    <div class="card" style="margin-bottom:14px">
      <div class="card-body small">
        <span class="chip red">ยกเลิกแล้ว</span>
        {{ text() }}
        · ยกเลิกเมื่อ {{ at() ? thaiDateTime(at()) : '—' }} โดย {{ by() || '—' }}
        @if (reason()) { <div style="margin-top:6px">เหตุผล {{ reason() }}</div> }
      </div>
    </div>
  `,
})
export class CancelledNoteComponent {
  readonly text = input('');
  readonly at = input<string | null>(null);
  readonly by = input<string | null>(null);
  readonly reason = input<string | null>(null);
  readonly thaiDateTime = thaiDateTime;
}

// สวิตช์เปิดปิดใช้งาน พร้อมหัวข้อและคำอธิบายของสถานะตอนเปิดและตอนปิด
@Component({
  selector: 'app-active-switch',
  standalone: true,
  template: `
    <div class="account-status">
      <div>
        <b>{{ label() }}</b>
        @if (on() ? onText() : offText(); as text) { <div class="small muted">{{ text }}</div> }
      </div>
      <button type="button" role="switch" class="switch" [class.on]="on()" [attr.aria-checked]="on()"
              [attr.aria-label]="label()" (click)="on.set(!on())">
        <span class="knob"></span>
      </button>
    </div>
  `,
})
export class ActiveSwitchComponent {
  readonly on = model(false);
  readonly label = input('');
  readonly onText = input('');
  readonly offText = input('');
}

// ช่องเลือกผู้แทน โหลดรายชื่อผู้แทนเอง ค่าที่เลือกคือรหัสผู้ใช้ หรือ null ถ้าไม่เลือก
@Component({
  selector: 'app-rep-select',
  standalone: true,
  imports: [FormsModule],
  template: `
    <select [ngModel]="value()" (ngModelChange)="value.set($event)" [disabled]="isRep">
      <option [ngValue]="null">{{ emptyLabel() }}</option>
      @for (u of shownReps(); track u.id) { <option [ngValue]="u.id">{{ u.fullName }}</option> }
    </select>
  `,
  styles: `:host { display: block; }`,
})
export class RepSelectComponent {
  readonly value = model<string | null>(null);
  readonly emptyLabel = input('ทุกคน');
  // ใส่รหัสผู้แทนที่ให้เลือกได้ ถ้าเป็น null คือเลือกได้ทุกคน
  readonly onlyIds = input<string[] | null>(null);
  // ผู้แทนที่เข้าระบบ ช่องนี้เป็นชื่อตัวเองเสมอและเปลี่ยนไม่ได้
  private readonly auth = inject(AuthService);
  readonly isRep = this.auth.isRep();
  readonly reps = toSignal(inject(ApiService).reps(), { initialValue: [] });
  readonly shownReps = computed(() => {
    const ids = this.onlyIds();
    return ids ? this.reps().filter((u) => ids.includes(u.id)) : this.reps();
  });

  constructor() {
    effect(() => {
      const myId = this.auth.user()?.id ?? null;
      if (this.isRep && myId && this.value() !== myId) this.value.set(myId);
    });
  }
}

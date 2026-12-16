import { Component, computed, inject, input, model, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { Hospital, RepArea, User } from './models';
import { SearchOption, SearchSelectComponent, toHospitalOptions } from './search-select.component';
import { RepSelectComponent } from './ui.components';

// โรงพยาบาลของผู้แทนและจังหวัดที่เลือก ไม่เลือกคือเอาทั้งหมด
export function hospitalsOf<T extends { repId?: string | null; province?: string | null }>(hospitals: T[], repId: string | null, province: string | null = null): T[] {
  return hospitals.filter((h) => (!repId || h.repId === repId)
    && (!province || (h.province?.trim() || 'NONE') === province));
}

// ตัวกรองผู้แทนกับจังหวัดที่ผูกกันสองทาง ใช้ร่วมกันหลายหน้า
export class RepProvinceFilter {
  readonly areas = signal<RepArea[]>([]);
  readonly repId = signal<string | null>(null);
  readonly province = signal<string | null>(null);

  // เลือกผู้แทนแล้ว เหลือเฉพาะจังหวัดของโรงพยาบาลที่ผู้แทนคนนั้นดูแล
  readonly provinceOptions = computed<SearchOption[]>(() => {
    const repId = this.repId();
    const counts = new Map<string, number>();
    for (const a of this.areas()) {
      if (repId && a.repId !== repId) continue;
      const key = a.province ?? 'NONE';
      counts.set(key, (counts.get(key) ?? 0) + a.hospitalCount);
    }
    return [...counts].map(([value, count]) => ({
      value,
      label: value === 'NONE' ? 'ยังไม่ระบุจังหวัด' : value,
      sub: `${count.toLocaleString()} แห่ง`,
    }));
  });

  // เลือกจังหวัดแล้ว เหลือเฉพาะผู้แทนที่ดูแลโรงพยาบาลในจังหวัดนั้น
  readonly repIdsInProvince = computed<string[] | null>(() => {
    const province = this.province();
    if (!province) return null;
    return this.areas()
      .filter((a) => (a.province ?? 'NONE') === province)
      .flatMap((a) => (a.repId ? [a.repId] : []));
  });

  // ข้อความบอกผู้แทนกับจังหวัดที่เลือกไว้ ใช้ในหัวรายงานและไฟล์ Excel
  labels(reps: User[]): string[] {
    const rep = reps.find((u) => u.id === this.repId());
    const province = this.provinceOptions().find((o) => o.value === this.province());
    return [...(rep ? [`ผู้แทน: ${rep.fullName}`] : []), ...(province ? [`จังหวัด: ${province.label}`] : [])];
  }
}

// ช่องกรองผู้แทนและจังหวัด วางในแถวตัวกรองของหน้าไหนก็ได้
// ผู้แทนเห็นเฉพาะพื้นที่ตัวเองอยู่แล้ว จึงไม่แสดงสองช่องนี้
@Component({
  selector: 'app-area-filter',
  standalone: true,
  imports: [FormsModule, RepSelectComponent, SearchSelectComponent],
  template: `
    @if (visible) {
      <div class="field">
        <label>ผู้แทน</label>
        <app-rep-select [(value)]="area().repId" [onlyIds]="area().repIdsInProvince()" (valueChange)="changed.emit()" [emptyLabel]="repEmptyLabel()" />
      </div>
      <div class="field">
        <label>จังหวัด</label>
        <app-search-select ariaLabel="จังหวัด" emptyLabel="ทุกจังหวัด" [options]="area().provinceOptions()"
                           [(ngModel)]="area().province" (ngModelChange)="changed.emit()" />
      </div>
    }
  `,
  styles: `:host { display: contents; }`,
})
export class AreaFilterComponent {
  readonly area = input.required<RepProvinceFilter>();
  readonly repEmptyLabel = input('ทุกคน');
  readonly changed = output<void>();
  readonly visible = !inject(AuthService).isRep();

  constructor() {
    if (this.visible) inject(ApiService).repAreas().subscribe((rows) => this.area().areas.set(rows));
  }
}

// ช่องผู้แทนกับโรงพยาบาลในหน้าต่างบันทึก เลือกผู้แทนแล้วเหลือเฉพาะโรงพยาบาลของคนนั้น
// ถ้าโรงพยาบาลที่เลือกไว้ไม่ใช่ของผู้แทนคนใหม่ จะล้างออกให้
@Component({
  selector: 'app-hospital-picker',
  standalone: true,
  imports: [FormsModule, RepSelectComponent, SearchSelectComponent],
  template: `
    <div class="grid grid-2">
      <div class="field">
        <label>{{ repLabel() }}</label>
        <app-rep-select [(value)]="repId" (valueChange)="onRepChange()" [emptyLabel]="repEmptyLabel()" />
      </div>
      <div class="field">
        <label>โรงพยาบาล *</label>
        <app-search-select [(ngModel)]="hospitalId" [options]="options()" emptyLabel="— เลือก —" />
      </div>
    </div>
  `,
  styles: `:host { display: block; }`,
})
export class HospitalPickerComponent {
  readonly hospitals = input.required<Hospital[]>();
  readonly repId = model<string | null>(null);
  readonly hospitalId = model<string | null>(null);
  readonly repLabel = input('ผู้แทน');
  readonly repEmptyLabel = input('ทั้งหมด');
  readonly options = computed(() => toHospitalOptions(hospitalsOf(this.hospitals(), this.repId())));

  onRepChange() {
    if (this.hospitalId() && !this.options().some((o) => o.value === this.hospitalId())) this.hospitalId.set(null);
  }
}

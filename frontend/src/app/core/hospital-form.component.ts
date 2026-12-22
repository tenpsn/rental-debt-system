import { Component, OnInit, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Observable } from 'rxjs';
import { ApiService } from './api.service';
import { ToastService } from './toast.service';
import { RequestService } from './request.service';
import { Hospital } from './models';
import { SearchOption, SearchSelectComponent } from './search-select.component';
import { RepSelectComponent } from './ui.components';
import { ModalDirective } from './modal.directive';

// หน้าต่างเพิ่มหรือแก้ไขโรงพยาบาล ใช้ได้ทั้งหน้าโรงพยาบาลและหน้าสร้างสัญญา
@Component({
  selector: 'app-hospital-form',
  standalone: true,
  imports: [FormsModule, ModalDirective, SearchSelectComponent, RepSelectComponent],
  template: `
    <div class="modal-backdrop" appModal (dismiss)="closed.emit()">
      <div class="modal" (click)="$event.stopPropagation()">
        <div class="modal-head"><h2>{{ hospital() ? 'แก้ไขโรงพยาบาล' : 'เพิ่มโรงพยาบาล' }}</h2></div>
        <div class="modal-body" style="display:flex;flex-direction:column;gap:12px">
          <div class="grid grid-2">
            <div class="field"><label>รหัส</label><input [(ngModel)]="form.code" placeholder="ไม่บังคับ เช่น H-001" /></div>
            <div class="field"><label>ชื่อโรงพยาบาล *</label><input [(ngModel)]="form.name" /></div>
          </div>
          <div class="grid grid-2">
            <div class="field"><label>ประเภท</label><input [(ngModel)]="form.hospitalType" placeholder="รพ.ศูนย์ / รพ.ทั่วไป" /></div>
            <div class="field">
              <label>จังหวัด</label>
              <app-search-select ariaLabel="จังหวัด" emptyLabel="— ไม่ระบุ —" [options]="provinceOptions()" [(ngModel)]="form.province" />
            </div>
          </div>
          <div class="field">
            <label>ผู้แทนผู้รับผิดชอบ</label>
            <app-rep-select [(value)]="form.repId" emptyLabel="— ไม่ระบุ —" />
          </div>
          <div class="grid grid-3">
            <div class="field"><label>ผู้ประสานงาน</label><input [(ngModel)]="form.contactName" /></div>
            <div class="field"><label>โทรศัพท์</label><input [(ngModel)]="form.contactPhone" /></div>
            <div class="field"><label>อีเมล</label><input [(ngModel)]="form.contactEmail" /></div>
          </div>
          <div class="field"><label>ที่อยู่</label><textarea rows="2" [(ngModel)]="form.address"></textarea></div>
          <div class="field"><label>เลขประจำตัวผู้เสียภาษี</label><input [(ngModel)]="form.taxId" (input)="keepDigits($event)" inputmode="numeric" placeholder="13 หลัก" /></div>
          <label class="nma-check">
            <input type="checkbox" [(ngModel)]="form.isNma" />
            <span><b>อยู่ในกลุ่ม NMA (โคราช)</b><br><span class="small muted">ใบแจ้งหนี้ทุกใบของโรงพยาบาลนี้จะนับในกลุ่ม NMA ด้วย</span></span>
          </label>
        </div>
        <div class="modal-foot">
          <button class="btn" (click)="closed.emit()">ยกเลิก</button>
          <button class="btn primary" (click)="save()" [disabled]="busy()">บันทึก</button>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .nma-check { display: flex; align-items: flex-start; gap: 10px; cursor: pointer; }
    .nma-check input { width: auto; margin-top: 4px; }
  `],
})
export class HospitalFormComponent implements OnInit {
  // โรงพยาบาลที่จะแก้ไข ถ้าไม่ใส่คือเพิ่มใหม่
  readonly hospital = input<Hospital | null>(null);
  // ชื่อที่พิมพ์ค้นหาไว้ เติมให้ในช่องชื่อตอนเพิ่มใหม่
  readonly initialName = input<string>('');
  readonly saved = output<string>();
  readonly closed = output<void>();

  private api = inject(ApiService);
  private toast = inject(ToastService);
  private request = inject(RequestService);
  // ภาคแสดงต่อท้ายชื่อจังหวัด ระบบใส่ภาคให้เองตอนบันทึก
  readonly provinceOptions = signal<SearchOption[]>([]);
  readonly busy = signal(false);

  form = {
    code: '', name: '', hospitalType: '', province: null as string | null,
    repId: null as string | null,
    contactName: '', contactPhone: '', contactEmail: '', address: '', taxId: '',
    isNma: false,
  };

  ngOnInit(): void {
    this.api.provinces().subscribe((rows) => {
      const options = rows.map((p) => ({ value: p.name, label: p.name, sub: p.regionName }));
      // จังหวัดเดิมที่ไม่อยู่ในรายการ ยังให้เห็นและเก็บไว้ได้
      const current = this.form.province;
      if (current && !rows.some((p) => p.name === current)) options.unshift({ value: current, label: current, sub: '' });
      this.provinceOptions.set(options);
    });
    const h = this.hospital();
    if (h) {
      this.form = {
        code: h.code ?? '', name: h.name, hospitalType: h.hospitalType ?? '', province: h.province?.trim() || null,
        repId: h.repId,
        contactName: h.contactName ?? '', contactPhone: h.contactPhone ?? '', contactEmail: h.contactEmail ?? '',
        address: h.address ?? '', taxId: h.taxId ?? '',
        isNma: h.isNma,
      };
    } else {
      this.form.name = this.initialName();
    }
  }

  // เก็บเฉพาะตัวเลข และไม่เกิน 13 หลัก
  keepDigits(event: Event): void {
    const field = event.target as HTMLInputElement;
    const digits = field.value.replace(/\D/g, '').slice(0, 13);
    if (field.value !== digits) field.value = digits;
    this.form.taxId = digits;
  }

  save(): void {
    if (!this.form.name.trim()) return this.toast.error('กรุณากรอกชื่อโรงพยาบาล');
    if (this.form.taxId && this.form.taxId.length !== 13) return this.toast.error('เลขประจำตัวผู้เสียภาษีต้องมี 13 หลัก');
    if (this.busy()) return;
    const h = this.hospital();
    const body = { ...this.form, name: this.form.name.trim() };
    const req: Observable<unknown> = h ? this.api.updateHospital(h.id, body) : this.api.createHospital(body);
    this.request.run(req, {
      busy: this.busy,
      success: h ? 'บันทึกข้อมูลแล้ว' : 'เพิ่มโรงพยาบาลแล้ว',
      done: (res) => this.saved.emit(h ? h.id : (res as { id: string }).id),
    });
  }
}

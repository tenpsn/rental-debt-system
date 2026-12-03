import { Component, OnInit, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { ApiService } from './api.service';
import { ToastService } from './toast.service';
import { errorMessage } from './auth.interceptor';
import { Hospital, Region, User } from './models';
import { ModalDirective } from './modal.directive';

// หน้าต่างเพิ่มหรือแก้ไขโรงพยาบาล ใช้ได้ทั้งหน้าโรงพยาบาลและหน้าสร้างสัญญา
@Component({
  selector: 'app-hospital-form',
  standalone: true,
  imports: [FormsModule, ModalDirective],
  template: `
    <div class="modal-backdrop" appModal (dismiss)="closed.emit()">
      <div class="modal" (click)="$event.stopPropagation()">
        <div class="modal-head"><h2>{{ hospital() ? 'แก้ไขโรงพยาบาล' : 'เพิ่มโรงพยาบาล' }}</h2></div>
        <div class="modal-body" style="display:flex;flex-direction:column;gap:12px">
          <div class="grid grid-2">
            <div class="field"><label>รหัส</label><input [(ngModel)]="form.code" placeholder="ไม่บังคับ เช่น H-001" /></div>
            <div class="field"><label>ชื่อโรงพยาบาล *</label><input [(ngModel)]="form.name" /></div>
          </div>
          <div class="grid grid-3">
            <div class="field"><label>ประเภท</label><input [(ngModel)]="form.hospitalType" placeholder="รพ.ศูนย์ / รพ.ทั่วไป" /></div>
            <div class="field"><label>จังหวัด</label><input [(ngModel)]="form.province" /></div>
            <div class="field">
              <label>ภาค</label>
              <select [(ngModel)]="form.regionId">
                <option [ngValue]="null">— ไม่ระบุ —</option>
                @for (r of regions(); track r.id) { <option [ngValue]="r.id">{{ r.name }}</option> }
              </select>
            </div>
          </div>
          <div class="field">
            <label>ผู้แทนผู้รับผิดชอบ</label>
            <select [(ngModel)]="form.repId">
              <option [ngValue]="null">— ไม่ระบุ —</option>
              @for (u of reps(); track u.id) { <option [ngValue]="u.id">{{ u.fullName }}</option> }
            </select>
          </div>
          <div class="grid grid-3">
            <div class="field"><label>ผู้ประสานงาน</label><input [(ngModel)]="form.contactName" /></div>
            <div class="field"><label>โทรศัพท์</label><input [(ngModel)]="form.contactPhone" /></div>
            <div class="field"><label>อีเมล</label><input [(ngModel)]="form.contactEmail" /></div>
          </div>
          <div class="field"><label>ที่อยู่</label><textarea rows="2" [(ngModel)]="form.address"></textarea></div>
          <div class="field"><label>เลขประจำตัวผู้เสียภาษี</label><input [(ngModel)]="form.taxId" (input)="keepDigits($event)" inputmode="numeric" placeholder="13 หลัก" /></div>
        </div>
        <div class="modal-foot">
          <button class="btn" (click)="closed.emit()">ยกเลิก</button>
          <button class="btn primary" (click)="save()" [disabled]="busy()">บันทึก</button>
        </div>
      </div>
    </div>
  `,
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
  readonly regions = signal<Region[]>([]);
  readonly reps = signal<User[]>([]);
  readonly busy = signal(false);

  form = {
    code: '', name: '', hospitalType: '', province: '',
    regionId: null as number | null, repId: null as string | null,
    contactName: '', contactPhone: '', contactEmail: '', address: '', taxId: '',
  };

  ngOnInit(): void {
    this.api.regions().subscribe((r) => this.regions.set(r));
    this.api.users().subscribe((u) => this.reps.set(u.filter((x) => x.role === 'REP')));
    const h = this.hospital();
    if (h) {
      this.form = {
        code: h.code ?? '', name: h.name, hospitalType: h.hospitalType ?? '', province: h.province ?? '',
        regionId: h.regionId, repId: h.repId,
        contactName: h.contactName ?? '', contactPhone: h.contactPhone ?? '', contactEmail: h.contactEmail ?? '',
        address: h.address ?? '', taxId: h.taxId ?? '',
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
    this.busy.set(true);
    const req = h ? this.api.updateHospital(h.id, body) : this.api.createHospital(body);
    req.pipe(finalize(() => this.busy.set(false))).subscribe({
      next: (res) => {
        this.toast.success(h ? 'บันทึกข้อมูลแล้ว' : 'เพิ่มโรงพยาบาลแล้ว');
        this.saved.emit(h ? h.id : (res as { id: string }).id);
      },
      error: (e) => this.toast.error(errorMessage(e)),
    });
  }
}

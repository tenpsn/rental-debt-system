import { Component, inject, input, output, signal } from '@angular/core';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { RequestService } from './request.service';
import { Attachment } from './models';
import { fileIcon, fileSize, thaiDateTime } from './format';

// คำสั่งที่ใช้กับไฟล์แนบ อัปโหลด ลบ และเปิดดู
// reload คือสิ่งที่ต้องทำหลังไฟล์เปลี่ยน เช่น โหลดหน้าใหม่
export class AttachmentActions {
  private readonly api = inject(ApiService);
  private readonly request = inject(RequestService);
  readonly deleting = signal(false);

  constructor(private readonly reload: () => void) {}

  upload(entityType: string, entityId: string, event: Event, success = 'อัปโหลดไฟล์แล้ว') {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    // ล้างช่องเลือกไฟล์ทันที จะได้เลือกไฟล์เดิมซ้ำได้
    input.value = '';
    this.request.run(this.api.uploadAttachment(entityType, entityId, file), { success, done: () => this.reload() });
  }

  // ถามยืนยันก่อนเพราะลบแล้วกู้คืนไม่ได้
  remove(attachmentId: string, fileName: string) {
    if (this.deleting()) return;
    if (!confirm(`ลบไฟล์ "${fileName}" หรือไม่ ลบแล้วกู้คืนไม่ได้`)) return;
    this.request.run(this.api.deleteAttachment(attachmentId), {
      busy: this.deleting,
      success: 'ลบไฟล์แล้ว',
      done: () => this.reload(),
    });
  }

  // เปิดไฟล์ในแท็บใหม่
  open(event: Event, attachmentId: string) {
    event.preventDefault();
    this.api.openAttachment(attachmentId).subscribe();
  }
}

// การ์ดรายการไฟล์แนบ มีปุ่มอัปโหลดและลบ ใช้ได้กับเอกสารทุกชนิด
@Component({
  selector: 'app-attachment-card',
  standalone: true,
  template: `
    <div class="card">
      <div class="card-head">
        <h2>{{ title() }}</h2>
        @if (canUpload()) {
          <label class="btn sm primary" style="cursor:pointer">
            {{ uploadLabel() }}
            <input type="file" accept=".pdf,image/*" hidden (change)="actions.upload(entityType(), entityId(), $event, uploadSuccess())" />
          </label>
        }
      </div>
      <div class="card-body">
        <div class="file-list">
          @for (f of files(); track f.id) {
            <div class="file-item">
              <a class="file-pill" href="#" [title]="f.fileName" (click)="actions.open($event, f.id)">
                <span class="file-ico">{{ fileIcon(f.mimeType) }}</span>
                <span>
                  <b>{{ f.fileName }}</b>
                  <small class="muted">{{ fileSize(f.sizeBytes) }} · {{ thaiDateTime(f.createdAt) }}</small>
                </span>
              </a>
              @if (auth.canDeleteAttachment()) {
                <button type="button" class="file-del" title="ลบไฟล์" [attr.aria-label]="'ลบไฟล์ ' + f.fileName"
                        [disabled]="actions.deleting()" (click)="actions.remove(f.id, f.fileName)">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" /></svg>
                </button>
              }
            </div>
          } @empty {
            <div class="small muted">{{ emptyText() }}</div>
          }
        </div>
      </div>
    </div>
  `,
})
export class AttachmentCardComponent {
  readonly auth = inject(AuthService);
  readonly title = input.required<string>();
  readonly entityType = input.required<string>();
  readonly entityId = input.required<string>();
  readonly files = input.required<Attachment[]>();
  readonly canUpload = input(true);
  readonly uploadLabel = input('+ อัปโหลด');
  readonly uploadSuccess = input('อัปโหลดไฟล์แล้ว');
  readonly emptyText = input('ยังไม่มีไฟล์แนบ');
  // แจ้งหน้าที่ใช้ว่าไฟล์เปลี่ยนแล้ว ให้โหลดข้อมูลใหม่
  readonly changed = output<void>();

  readonly actions = new AttachmentActions(() => this.changed.emit());
  readonly fileIcon = fileIcon;
  readonly fileSize = fileSize;
  readonly thaiDateTime = thaiDateTime;
}

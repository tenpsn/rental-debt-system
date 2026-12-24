import { Component, HostListener, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { ApiService } from '../core/api.service';
import { errorMessage } from '../core/auth.interceptor';
import { ContractDetail, InvoiceDetail, ReceiptDetail, SavedItem } from '../core/models';
import { itemLine, money, thaiBahtText, round2, withVat, withoutVat } from '../core/format';
import { itemsTotal } from '../core/item-rows.component';

// ความกว้างกระดาษ A4 บนจอ และระยะขอบเมื่อย่อให้พอดีจอเล็ก
const SHEET_WIDTH_PX = 794;
const SMALL_SCREEN_GAP_PX = 16;

// ข้อมูลบริษัทที่พิมพ์หัวใบเสร็จ
const COMPANY = {
  nameTh: 'บริษัท จี ดี โฟร์ จำกัด',
  nameEn: 'G D 4 CO., LTD.',
  addressTh: '18/299 หมู่ที่ 3 แขวงหนองแขม เขตหนองแขม กรุงเทพฯ 10160 โทร. 0-2809-9224',
  addressEn: '18/299 Moo 3 Khweng Nhongkham, Khet Nhongkham, Bangkok 10160. Tel. 02-809-9224',
  email: 'gd.four.equ@gmail.com',
  website: 'www.gdfourmedical.com',
  lineId: '@gd4oa',
  taxId: '0105554048004',
};


@Component({
  selector: 'app-receipt-print',
  standalone: true,
  template: `
    <div class="toolbar no-print">
      <span class="doc-name">{{ docTitleTh() }} {{ doc()?.number }}</span>
      <span class="hint">กดพิมพ์ แล้วเลือกเครื่องพิมพ์ หรือเลือก บันทึกเป็น PDF</span>
      <button class="print-btn" (click)="print()" [disabled]="!doc()">พิมพ์ / บันทึก PDF</button>
    </div>

    @if (doc(); as rc) {
      <div class="sheet" [style.zoom]="sheetZoom()">
        <header class="company">
          <div class="logo">
            @if (showLogo()) {
              <img src="receipt-logo.png" alt="" (error)="showLogo.set(false)" />
            }
          </div>
          <div class="company-text">
            <div class="name-th">{{ company.nameTh }} <small>(สำนักงานใหญ่)</small></div>
            <div class="name-en">{{ company.nameEn }} <small>(Head Office)</small></div>
            <div>{{ company.addressTh }}</div>
            <div>{{ company.addressEn }}</div>
            <div>E-mail : {{ company.email }} &nbsp;&nbsp; {{ company.website }} &nbsp;&nbsp; <b>LINE ID {{ company.lineId }}</b></div>
            <div>เลขประจำตัวผู้เสียภาษีอากร (13 หลัก) &nbsp;{{ company.taxId }}</div>
            <div>TAX IDENTIFICATION NO. &nbsp;{{ company.taxId }}</div>
          </div>
        </header>

        <div class="title">{{ docTitleTh() }} - {{ docTitleEn() }}</div>
        @if (rc.status === 'CANCELLED') { <div class="cancelled">ยกเลิกแล้ว</div> }

        <div class="top">
          <table class="box customer">
            <tr>
              <th>นามผู้ซื้อ<br />CUSTOMER</th>
              <td class="val">{{ rc.hospitalName }}</td>
            </tr>
            <tr>
              <th>ที่อยู่<br />ADDRESS</th>
              <td class="val address">{{ rc.hospitalAddress || '' }}</td>
            </tr>
            <tr>
              <th>เลขประจำตัวผู้เสียภาษีอากร</th>
              <td class="val">{{ rc.hospitalTaxId || '' }}</td>
            </tr>
          </table>
          <div class="side bill-side">
            <table class="box bill">
              <tr><th>บิลเลขที่<br />BILL NO.</th><td class="val">{{ rc.number }}</td></tr>
              <tr><th>วันที่<br />DATE</th><td class="val">{{ receiptDate() }}</td></tr>
            </table>
            <div class="tax-rate">อัตราภาษีร้อยละ {{ vatRate() }}%<br />TAX RATE {{ vatRate() }}%</div>
          </div>
        </div>

        <div class="top">
          <table class="box ref">
            <tr>
              <th>เลขที่ใบสั่งซื้อ<br />REQUISITION NO.</th>
              <th>ชื่อผู้ติดต่อ<br />S/M No.</th>
              <th>รหัสลูกค้า<br />CUSTOMER CODE</th>
              <th>เครดิต<br />CREDIT TERMS</th>
            </tr>
            <tr>
              <td class="val"></td>
              <td class="val">{{ rc.hospitalContactName || '' }}</td>
              <td class="val">{{ rc.hospitalCode || '' }}</td>
              <td class="val">{{ creditText() }}</td>
            </tr>
          </table>
          <div class="side">
            <div class="box doc-set">เอกสารออกเป็นชุด<br />DOCUMENT ISSUED IN SET</div>
          </div>
        </div>

        <table class="box items">
          <thead>
            <tr>
              <th class="c-code">รหัสสินค้า<br />PRODUCT CODE</th>
              <th>รายละเอียด<br />DESCRIPTION</th>
              <th class="c-qty">จำนวน<br />QUANTITY</th>
              <th class="c-price">ราคาต่อหน่วย<br />UNIT PRICE</th>
              <th class="c-amount">จำนวนเงิน<br />AMOUNT</th>
            </tr>
          </thead>
          <tbody>
            <!-- แต่ละใบแจ้งหนี้ในใบเสร็จเป็นหนึ่งรายการ -->
            @for (line of lines(); track line.key; let n = $index) {
              <tr class="item">
                <td class="val center">{{ n + 1 }}</td>
                <td class="val"><div class="item-name">{{ line.text }}</div></td>
                <td class="val center">{{ line.qty }}<div class="unit">{{ line.unit }}</div></td>
                <td class="val num">{{ line.unitPrice === null ? '' : money(line.unitPrice) }}</td>
                <td class="val num">{{ line.amount === null ? '' : money(line.amount) }}</td>
              </tr>
            }
            <!-- แถวว่างด้านล่าง ให้ตารางสูงเท่าเดิม และมีหมายเหตุท้ายช่องรายละเอียด -->
            <tr class="item filler" [style.height.mm]="fillerHeight()">
              <td></td>
              <td class="val desc">
                <div class="remark">
                  @if (rc.note) { <div class="note"><u>หมายเหตุ</u> : {{ rc.note }}</div> }
                  <div>** ราคารวมภาษีมูลค่าเพิ่ม {{ vatRate() }} % **</div>
                </div>
              </td>
              <td></td><td></td><td></td>
            </tr>
          </tbody>
          <!-- ยอดรวมอยู่ในตารางเดียวกับรายการ เส้นแนวตั้งจึงเป็นเส้นเดียวกันพอดี -->
          <tfoot>
            <tr>
              <td class="foot-left" colspan="3" rowspan="3">
                <div class="baht-words">
                  <div class="baht-label">บาท<br />BAHT</div>
                  <div class="box words val">{{ bahtText(rc.totalAmount) }}</div>
                </div>
                <div class="notes">
                  @if (!isCreditNote()) {
                    <div>โปรดชำระด้วยเช็คขีดคร่อมในนาม {{ company.nameTh }}</div>
                    <div>PLEASE MAKE CROSSED CHEQUE PAYABLE TO G D FOUR CO., LTD.</div>
                    <div class="indent">ได้รับสินค้าตามรายการข้างบนนี้ ในสภาพเรียบร้อยถูกต้องแล้ว</div>
                    <div>RECEIVED THE ABOVE MENTIONED GOODS IN GOOD ORDER AND CONDITION</div>
                  }
                </div>
              </td>
              <th class="sum-label first">รวมราคาทั้งสิ้น<br />NET VALUE OF GOODS</th>
              <td class="val num sum first">{{ money(rc.amount) }}</td>
            </tr>
            <tr>
              <th class="sum-label">จำนวนภาษีมูลค่าเพิ่ม {{ vatRate() }} %<br />VAT {{ vatRate() }} %</th>
              <td class="val num sum">{{ money(rc.vatAmount) }}</td>
            </tr>
            <tr>
              <th class="sum-label last">จำนวนเงินรวมทั้งสิ้น<br />TOTAL</th>
              <td class="val num sum last">{{ money(rc.totalAmount) }}</td>
            </tr>
          </tfoot>
        </table>

        <div class="fill-lines">
          <div><span>ตำแหน่ง<br />POSITION</span><i></i></div>
          <div><span>หน่วยงาน<br />DEPARTMENT</span><i></i></div>
          <div><span>วันที่<br />DATE</span><i></i></div>
        </div>

        <div class="signs">
          <div class="sign">
            <i></i>
            <div class="paren">(&nbsp;<span class="blank"></span>&nbsp;)</div>
            @if (isCreditNote()) { <div>ผู้จัดทำ<br />PREPARED BY</div> } @else { <div>ผู้รับเงิน<br />CASHIER</div> }
          </div>
          <div class="sign">
            <i></i>
            <div class="paren">(&nbsp;<span class="blank"></span>&nbsp;)</div>
            @if (isCreditNote()) { <div>ผู้รับเอกสาร<br />RECEIVED BY</div> } @else { <div>ผู้จ่ายเงิน<br />PAID'S SIGNATURE</div> }
          </div>
          <div class="sign">
            <div class="on-behalf">ในนาม {{ company.nameTh }}<br /><small>G D FOUR CO.,LTD.</small></div>
            <i></i>
            <div>ผู้จัดการ<br />MANAGER</div>
          </div>
        </div>

        <ol class="footer">
          @if (!isCreditNote()) { <li>ได้รับสินค้าตามรายการข้างบนนี้ไว้ถูกต้องเรียบร้อยแล้ว</li> }
          <li>กรุณาตรวจสอบเอกสารหากมีข้อผิดพลาด โปรดแจ้งกลับที่แผนกบัญชีภายใน 7 วัน มิฉะนั้น บริษัทฯ จะไม่รับผิดชอบ</li>
        </ol>
      </div>
    } @else {
      <div class="loading">{{ loadError() || 'กำลังโหลดข้อมูล…' }}</div>
    }
  `,
  styles: `
    :host {
      --ink: #000;
      --val: #000;
      display: block;
      background: #e9ebf0;
      min-height: 100vh;
      color: var(--ink);
      font-family: 'IBM Plex Sans Thai', 'Sarabun', 'Tahoma', sans-serif;
    }
    .toolbar {
      position: sticky; top: 0; z-index: 2;
      display: flex; align-items: center; gap: 16px;
      padding: 10px 20px; background: #fff; border-bottom: 1px solid #d6d9e2;
      font-size: 14px;
    }
    .toolbar .hint { color: #6b7085; font-size: 13px; flex: 1; }
    /* จอเล็กให้ข้อความแนะนำลงไปอยู่บรรทัดล่าง ชื่อเอกสารกับปุ่มพิมพ์อยู่บรรทัดบน */
    @media (max-width: 640px) {
      .toolbar { flex-wrap: wrap; gap: 6px 12px; padding: 8px 12px; }
      .toolbar .doc-name { flex: 1; font-weight: 600; }
      .toolbar .hint { order: 3; flex-basis: 100%; font-size: 12px; }
    }
    .print-btn {
      background: #2b2f6b; color: #fff; border: 0; border-radius: 8px;
      padding: 8px 16px; font: inherit; font-weight: 600; cursor: pointer;
    }
    .print-btn:disabled { opacity: .5; cursor: default; }
    .loading { padding: 40px; text-align: center; }

    .sheet {
      width: 210mm; min-height: 297mm; margin: 20px auto; padding: 9mm 11mm 6mm;
      background: #fff; box-sizing: border-box; box-shadow: 0 2px 12px rgba(0,0,0,.12);
      font-size: 10pt; line-height: 1.25;
    }
    /* จอแคบกว่ากระดาษ ย่อทั้งแผ่นลงให้พอดีจอ ขอบรอบแผ่นจึงแคบลงด้วย */
    @media (max-width: 830px) {
      .sheet { margin: 8px auto; }
    }
    .val { color: var(--val); font-weight: 600; }
    .num { text-align: right; white-space: nowrap; }
    .center { text-align: center; }

    .company { display: flex; gap: 14px; align-items: center; margin-bottom: 6px; }
    .logo { width: 34mm; height: 26mm; flex: none; display: flex; align-items: center; justify-content: center; }
    .logo img { max-width: 100%; max-height: 100%; }
    /* บีบตัวอักษรให้แคบลง หัวบริษัทจะยาวประมาณสองในสามของหน้าเหมือนตัวอย่าง */
    .company-text { font-size: 7.6pt; line-height: 1.3; transform: scaleX(.78); transform-origin: left center; }
    .name-th { font-size: 13.5pt; font-weight: 700; line-height: 1.2; }
    .name-en { font-size: 12pt; font-weight: 700; letter-spacing: .12em; line-height: 1.2; }
    .name-th small, .name-en small { font-size: 8.5pt; font-weight: 400; letter-spacing: 0; }

    .title {
      border: 1.5px solid var(--ink); background: #e6e6e6; text-align: center;
      font-weight: 700; font-size: 14pt; padding: 3px; margin-bottom: 8px;
    }

    .box { border: 1.5px solid var(--ink); border-collapse: collapse; }
    table.box th, table.box td { border: 1px solid var(--ink); padding: 4px 6px; vertical-align: top; }
    table.box th { font-weight: 700; font-size: 9pt; text-align: left; white-space: nowrap; color: var(--ink); text-transform: none; }

    .top { display: flex; gap: 10px; margin-bottom: 8px; align-items: flex-start; }
    .top > table { flex: 1; }
    .side { width: 62mm; flex: none; }
    .customer th { width: 34mm; background: #f0f0f0; }
    .customer .address { white-space: pre-line; }
    .bill th { width: 18mm; background: #f0f0f0; }
    .bill td { text-align: center; vertical-align: middle; }
    /* อัตราภาษีลอยอยู่ใต้กล่องเลขบิล ไม่ดันแถวให้สูงขึ้น ช่องว่างระหว่างตารางจะเท่ากัน */
    .bill-side { position: relative; }
    .tax-rate { position: absolute; left: 0; right: 0; top: 100%; text-align: center; font-size: 8.5pt; line-height: 1.15; font-weight: 600; margin-top: 2px; }
    .ref th { text-align: center; background: #f0f0f0; }
    .ref td { text-align: center; height: 9mm; vertical-align: middle; }
    .doc-set { text-align: center; font-size: 9pt; font-weight: 600; padding: 6px; }
    .items { width: 100%; }
    .items th { text-align: center !important; background: #f0f0f0; }
    .c-code { width: 27mm; }
    .c-qty { width: 22mm; }
    .items { table-layout: fixed; }
    .c-price { width: 40mm; }
    .c-amount { width: 32mm; }
    /* ในช่องรายการไม่มีเส้นคั่นแนวนอน มีแค่เส้นแบ่งคอลัมน์ */
    table.box.items tr.item td { border-top: none; border-bottom: none; padding-top: 3px; padding-bottom: 3px; }
    table.box.items tr.item:first-child td { padding-top: 6px; }
    .items .desc { position: relative; }
    .items .remark { position: absolute; left: 10mm; right: 4mm; bottom: 4mm; }
    .cancelled { text-align: center; color: #c00; font-weight: 700; font-size: 14pt; margin: -4px 0 6px; }
    .items .note, .items .item-name { white-space: pre-line; }
    .items .remark div + div { margin-top: 4px; }
    .unit { margin-top: 2px; }

    .baht-words { display: flex; gap: 8px; align-items: center; padding-top: 6px; }
    .baht-label { font-size: 9pt; font-weight: 600; text-align: center; }
    .words { flex: 1; text-align: center; padding: 6px; font-size: 11pt; }
    /* ช่องซ้ายของส่วนยอดรวม ไม่มีเส้นซ้ายและเส้นล่าง */
    table.box.items td.foot-left { border-left-style: hidden; border-bottom-style: hidden; padding: 0 8px 0 0; vertical-align: top; }
    /* ช่องยอดรวม มีแค่เส้นแบ่งคอลัมน์ ไม่มีเส้นคั่นแต่ละบรรทัด */
    table.box.items .sum-label { text-align: center; background: #f0f0f0; font-size: 9pt; white-space: normal; }
    table.box.items .sum-label, table.box.items .sum { border-top: none; border-bottom: none; padding: 3px 4px; line-height: 1.2; vertical-align: middle; }
    table.box.items .first { border-top: 1px solid var(--ink); padding-top: 6px; }
    table.box.items .last { border-bottom: 1.5px solid var(--ink); padding-bottom: 6px; }
    table.box.items thead th { padding: 4px 2px; letter-spacing: 0; }

    .notes { font-size: 8pt; margin: 6px 0 0 3mm; font-weight: 600; white-space: nowrap; }
    .notes .indent { padding-left: 22mm; }

    .fill-lines { margin-top: 6px; width: 100mm; }
    .fill-lines div { display: flex; align-items: flex-end; gap: 6px; margin-bottom: 2px; }
    .fill-lines span { width: 28mm; font-size: 9pt; font-weight: 600; }
    .fill-lines i { flex: 1; border-bottom: 1px solid var(--ink); height: 1px; margin-bottom: 4px; }

    /* เส้นเซ็นทุกช่องเริ่มระดับเดียวกัน ช่องผู้จัดการมีชื่อตำแหน่งชิดใต้เส้นเหมือนตัวอย่าง */
    .signs { display: flex; justify-content: space-between; gap: 12mm; margin-top: 3mm; }
    .sign { flex: 1; text-align: center; font-size: 9.5pt; font-weight: 600; display: flex; flex-direction: column; position: relative; }
    /* ชื่อบริษัทอยู่ระดับช่องหน่วยงานกับวันที่ เหมือนตัวอย่าง */
    .on-behalf { position: absolute; left: 0; right: 0; bottom: calc(100% + 3mm); }
    .sign i { display: block; border-bottom: 1px solid var(--ink); height: 8mm; margin-bottom: 3px; }
    .sign .blank { display: inline-block; width: 40mm; }
    .sign .paren { margin: 1.5mm 0; }
    .on-behalf small { font-weight: 400; }

    .footer { font-size: 9pt; margin: 4mm 0 0 8mm; padding-left: 14px; }

    @page { size: A4; margin: 0; }
    @media print {
      :host { background: #fff; min-height: 0; }
      .no-print { display: none !important; }
      .sheet { margin: 0; box-shadow: none; min-height: 0; zoom: 1 !important; }
      * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  `,
})
export class ReceiptPrintComponent {
  readonly id = input.required<string>();
  private api = inject(ApiService);
  private title = inject(Title);

  // แบบเอกสาร ใบแจ้งหนี้ หรือ ใบเสร็จ มาจากเส้นทางของหน้า
  readonly kind = input<'invoice' | 'receipt' | 'contract' | 'credit-note'>('receipt');
  // รหัสใบลดหนี้ ใช้เมื่อพิมพ์ใบลดหนี้ โดย id คือใบแจ้งหนี้เดิม
  readonly creditNoteId = input<string>();

  readonly doc = signal<PrintDoc | null>(null);
  readonly loadError = signal('');
  // ซ่อนกรอบโลโก้ถ้ายังไม่มีไฟล์รูป
  readonly showLogo = signal(true);
  readonly company = COMPANY;
  readonly money = money;
  readonly bahtText = thaiBahtText;

  readonly isCreditNote = computed(() => this.kind() === 'credit-note');
  readonly docTitleTh = computed(() => this.doc()?.titleTh ?? '');

  // จอแคบกว่ากระดาษ A4 ให้ย่อแผ่นลงพอดีจอ ตอนพิมพ์ใช้ขนาดจริงเสมอ
  private readonly screenWidth = signal(document.documentElement.clientWidth);
  readonly sheetZoom = computed(() => {
    const room = this.screenWidth() - SMALL_SCREEN_GAP_PX;
    return room < SHEET_WIDTH_PX ? room / SHEET_WIDTH_PX : null;
  });

  @HostListener('window:resize')
  onResize() {
    this.screenWidth.set(document.documentElement.clientWidth);
  }
  readonly docTitleEn = computed(() => this.doc()?.titleEn ?? '');

  // ใช้อัตรา VAT ที่เก็บไว้ในเอกสาร ถ้าไม่มีจึงคิดจากยอด VAT เทียบยอดก่อน VAT
  readonly vatRate = computed(() => {
    const d = this.doc();
    if (d?.vatRate != null) return Number(d.vatRate);
    if (!d || !d.amount) return 0;
    return Math.round((d.vatAmount / d.amount) * 100);
  });

  readonly creditText = computed(() => this.doc()?.creditText ?? '');
  readonly lines = computed(() => this.doc()?.lines ?? []);

  // ความสูงแถวว่าง ลดลงตามจำนวนรายการ ให้ทั้งตารางสูงพอดีหน้าเดียว
  readonly fillerHeight = computed(() => Math.max(18, 80 - this.lines().length * 16));

  // วันที่ รูปแบบ วัน เดือน ปี ค.ศ. ตามตัวอย่าง
  readonly receiptDate = computed(() => {
    const value = this.doc()?.date;
    if (!value) return '';
    const [y, m, d] = value.slice(0, 10).split('-').map(Number);
    return `${d}/${m}/${y}`;
  });

  constructor() {
    effect(() => {
      const id = this.id();
      const kind = this.kind();
      const creditNoteId = this.creditNoteId();
      untracked(() => {
        this.doc.set(null);
        const done = (d: PrintDoc) => {
          this.doc.set(d);
          // ชื่อหน้าใช้เป็นชื่อไฟล์ตอนบันทึก PDF
          this.title.setTitle(`${d.titleTh.split(' ')[0]} ${d.number.replace(/\//g, '-')}`);
        };
        const fail = (e: unknown) => this.loadError.set('โหลดข้อมูลไม่สำเร็จ: ' + errorMessage(e));
        if (kind === 'invoice') {
          this.api.invoice(id).subscribe({ next: (inv) => done(fromInvoice(inv)), error: fail });
        } else if (kind === 'credit-note') {
          this.api.invoice(id).subscribe({
            next: (inv) => {
              const d = fromCreditNote(inv, creditNoteId);
              if (d) done(d);
              else this.loadError.set('ไม่พบใบลดหนี้');
            },
            error: fail,
          });
        } else if (kind === 'contract') {
          this.api.contract(id).subscribe({ next: (c) => done(fromContract(c)), error: fail });
        } else {
          this.api.receipt(id).subscribe({ next: (rc) => done(fromReceipt(rc)), error: fail });
        }
      });
    });
  }

  print() {
    window.print();
  }
}

// ข้อมูลที่หน้าพิมพ์ใช้ เหมือนกันทั้งใบแจ้งหนี้และใบเสร็จ
interface PrintLine {
  key: string;
  text: string;
  qty: string;
  unit: string;
  // ว่างคือรวมอยู่ในราคาของรายการอื่นแล้ว
  unitPrice: number | null;
  amount: number | null;
}
interface PrintDoc {
  titleTh: string;
  titleEn: string;
  number: string;
  date: string;
  status: string;
  hospitalName: string;
  hospitalAddress: string | null;
  hospitalTaxId: string | null;
  hospitalContactName: string | null;
  hospitalCode: string | null;
  creditText: string;
  note: string | null;
  amount: number;
  vatAmount: number;
  totalAmount: number;
  lines: PrintLine[];
  // ใส่เมื่อคิดอัตรา VAT จากยอดเงินไม่ได้ เช่น สัญญาแบบจ่ายตามใช้
  vatRate?: number;
}

interface LineSource {
  key: string;
  description: string | null;
  contractTitle: string | null;
  // รายการที่ไม่มีราคาแยก พิมพ์เป็นชื่ออย่างเดียว
  items: SavedItem[];
  pricingMode: string | null;
  usageQty: number | null;
  unitName: string | null;
  totalAmount: number;
}

// หนึ่งรายการในตาราง รายละเอียดเป็นชื่อสัญญา ตามด้วยเครื่องบรรทัดละเครื่อง
function toLine(src: LineSource): PrintLine {
  const isPayPerUse = src.pricingMode === 'PAY_PER_USE' && !!src.usageQty;
  const qty = isPayPerUse ? Number(src.usageQty) : 1;
  const title = src.contractTitle || '';
  let text = src.description || title || 'ค่าเช่า';
  if (src.items.length) {
    const machines = src.items.map((e) => '- ' + itemLine(e, ' เครื่อง')).join('\n');
    text = title ? title + '\n' + machines : machines;
  }
  return {
    key: src.key,
    text,
    qty: isPayPerUse ? money(qty, 0) : '1',
    unit: isPayPerUse ? src.unitName || 'หน่วย' : 'ระบบ',
    unitPrice: round2(src.totalAmount / qty),
    amount: src.totalAmount,
  };
}

interface PricedSource {
  key: string;
  title: string | null;
  items: SavedItem[];
  includesVat: boolean;
  vatRate: number;
  totalAmount: number;
  // จำนวนงวด ใส่เฉพาะใบสั่งซื้อจากสัญญา ราคาในรายการเป็นราคาต่องวด
  periodCount?: number;
}

// ใบที่มีราคาแยกรายการ พิมพ์แถวละรายการ ถ้าไม่มีราคาเลยคืนค่าว่างแล้วพิมพ์แบบรวมแถวเดียว
function pricedLines(src: PricedSource): PrintLine[] | null {
  const priced = src.items.filter((e) => e.unitPrice !== null);
  if (!priced.length) return null;
  const gross = (value: number) => (src.includesVat ? round2(value) : withVat(value, src.vatRate));
  const periods = src.periodCount;
  const lines = src.items.map((e, index): PrintLine => {
    // ใบแจ้งหนี้มีจำนวนในช่องจำนวนแล้ว ใบสั่งซื้อช่องนั้นเป็นจำนวนงวด จึงบอกจำนวนในข้อความ
    let text = '- ' + itemLine(periods === undefined ? { ...e, qty: 1 } : e);
    if (index === 0 && src.title && src.title !== e.name) text = src.title + '\n' + text;
    const lineAmount = e.unitPrice === null ? null : gross(round2(e.qty * e.unitPrice));
    return {
      key: src.key + index,
      text,
      qty: periods !== undefined ? (lineAmount === null ? '' : money(periods, 0)) : money(e.qty, 0),
      unit: periods !== undefined && lineAmount !== null ? 'งวด' : '',
      unitPrice: periods !== undefined || e.unitPrice === null ? lineAmount : gross(e.unitPrice),
      amount: lineAmount === null ? null : round2(lineAmount * (periods ?? 1)),
    };
  });
  // เศษสตางค์จากการปัด VAT ทีละรายการ ปรับที่รายการสุดท้ายที่มีราคา ให้รวมแล้วเท่ายอดของใบ
  const last = [...lines].reverse().find((line) => line.amount);
  const sum = lines.reduce((total, line) => total + (line.amount ?? 0), 0);
  if (last) last.amount = round2((last.amount ?? 0) + src.totalAmount - sum);
  return lines;
}

function creditDays(days: number | null | undefined): string {
  return days ? `${days} วัน` : '';
}

// ใบแจ้งหนี้ เลขและวันที่เป็นของใบแจ้งหนี้
function fromInvoice(inv: InvoiceDetail): PrintDoc {
  return {
    titleTh: 'ใบแจ้งหนี้',
    titleEn: 'INVOICE',
    number: inv.invoiceNo,
    date: inv.issueDate,
    status: inv.status,
    hospitalName: inv.hospitalName,
    hospitalAddress: inv.hospitalAddress,
    hospitalTaxId: inv.hospitalTaxId,
    hospitalContactName: inv.hospitalContactName,
    hospitalCode: inv.hospitalCode,
    creditText: creditDays(inv.paymentTermDays),
    note: inv.note,
    amount: inv.amount,
    vatAmount: inv.vatAmount,
    totalAmount: inv.totalAmount,
    vatRate: inv.vatRate ?? undefined,
    lines: pricedLines({
      key: inv.id,
      title: inv.contractTitle || inv.contractNameText,
      items: inv.items,
      includesVat: inv.priceIncludesVat,
      vatRate: Number(inv.vatRate ?? 7),
      totalAmount: inv.totalAmount,
    }) ?? [
      toLine({
        key: inv.id,
        description: inv.description,
        contractTitle: inv.contractTitle || inv.contractNameText,
        items: inv.items.length ? inv.items : inv.contractItems,
        pricingMode: inv.pricingMode,
        usageQty: inv.usageQty,
        unitName: inv.unitName,
        totalAmount: inv.totalAmount,
      }),
    ],
  };
}

// ใบลดหนี้ อ้างอิงใบแจ้งหนี้เดิม บอกมูลค่าเดิม มูลค่าที่ถูกต้อง และผลต่างก่อน VAT
function fromCreditNote(inv: InvoiceDetail, creditNoteId: string | undefined): PrintDoc | null {
  const index = inv.creditNotes.findIndex((c) => c.id === creditNoteId);
  const note = inv.creditNotes[index];
  if (!note) return null;
  // ใบที่ลดหนี้หลายครั้ง มูลค่าเดิมคือยอดหลังหักใบลดหนี้ก่อนหน้า
  const before = inv.creditNotes.slice(0, index).reduce((sum, c) => sum - Number(c.amount), Number(inv.amount));
  const [y, m, d] = (inv.issueDate ?? '').split('-').map(Number);
  const dated = y ? ` ลงวันที่ ${d}/${m}/${y}` : '';
  const text = [
    `ลดหนี้ตามใบแจ้งหนี้เลขที่ ${inv.invoiceNo}${dated}`,
    inv.description || inv.contractTitle || '',
    `มูลค่าเดิมก่อน VAT ${money(before)} บาท`,
    `มูลค่าที่ถูกต้องก่อน VAT ${money(before - Number(note.amount))} บาท`,
    `ผลต่างก่อน VAT ${money(note.amount)} บาท`,
  ].filter(Boolean).join('\n');
  return {
    ...fromInvoice(inv),
    titleTh: 'ใบลดหนี้',
    titleEn: 'CREDIT NOTE',
    number: note.creditNoteNo,
    date: note.issueDate,
    status: 'ISSUED',
    creditText: '',
    note: `เหตุผลที่ลดหนี้ ${note.reason}`,
    amount: note.amount,
    vatAmount: note.vatAmount,
    totalAmount: note.totalAmount,
    lines: [{ key: note.id, text, qty: '1', unit: 'รายการ', unitPrice: note.totalAmount, amount: note.totalAmount }],
  };
}

// ใบสั่งซื้อจากสัญญา ยอดเป็นมูลค่าทั้งสัญญา คือค่าเช่าทุกงวดรวมกัน
// แบบจ่ายตามใช้ไม่รู้ยอดล่วงหน้า จึงแสดงแค่ราคาต่อหน่วย หมายเหตุใช้ตามที่เขียนในสัญญา
function fromContract(c: ContractDetail): PrintDoc {
  const periodCount = c.periods.length;
  const isPayPerUse = c.pricingMode === 'PAY_PER_USE';
  // ราคาในตารางรวม VAT แล้ว เหมือนใบแจ้งหนี้และใบเสร็จ
  const gross = (value: number) => withVat(value, c.vatRate);
  // สัญญาจ้างไม่มียอดต่องวด ถ้าใส่ราคาที่รายการไว้ ใช้ผลรวมของรายการแทน
  const itemSum = itemsTotal(c.equipment);
  const itemNet = c.priceIncludesVat ? withoutVat(itemSum, c.vatRate) : itemSum;
  const periodNet = c.contractType === 'HIRE' ? itemNet : Number(c.periodAmount ?? 0);
  const periodAmounts = isPayPerUse ? [] : c.periods.map((p) => Number(p.expectedAmount ?? periodNet));
  const netSum = periodAmounts.reduce((sum, value) => sum + value, 0);
  const amount = round2(netSum);
  // ถ้าราคาที่ตกลงรวม VAT ให้บวกจากยอดรวม VAT ของแต่ละงวด
  const total = c.priceIncludesVat
    ? round2(periodAmounts.reduce((sum, value) => sum + gross(value), 0))
    : gross(amount);
  const vatAmount = round2(total - amount);
  const evenPeriods = Math.abs(netSum - periodNet * periodCount) < 0.01;
  const line = toLine({
    key: c.id,
    description: c.title,
    contractTitle: c.title,
    items: c.equipment,
    pricingMode: null,
    usageQty: null,
    unitName: null,
    totalAmount: total,
  });
  if (isPayPerUse) {
    line.qty = '';
    line.unit = c.unitName || 'หน่วย';
    line.unitPrice = gross(Number(c.unitPrice ?? 0));
  } else {
    line.qty = money(periodCount, 0);
    line.unit = 'งวด';
    line.unitPrice = evenPeriods
      ? gross(periodNet)
      : round2(total / (periodCount || 1));
  }
  return {
    titleTh: 'ใบสั่งซื้อ',
    titleEn: 'PURCHASE ORDER',
    number: c.contractNo,
    date: c.startDate,
    status: c.status,
    hospitalName: c.hospitalName,
    hospitalAddress: c.hospitalAddress,
    hospitalTaxId: c.hospitalTaxId,
    hospitalContactName: c.hospitalContactName,
    hospitalCode: c.hospitalCode,
    creditText: creditDays(c.paymentTermDays),
    note: c.note,
    amount,
    vatAmount,
    totalAmount: total,
    lines: pricedLines({
      key: c.id,
      title: c.title,
      items: isPayPerUse ? [] : c.equipment,
      includesVat: c.priceIncludesVat,
      vatRate: Number(c.vatRate),
      totalAmount: total,
      periodCount,
    }) ?? [line],
    vatRate: Number(c.vatRate),
  };
}

// ใบเสร็จ รวมรายการของทุกใบแจ้งหนี้ เลขและวันที่เป็นของใบเสร็จ
function fromReceipt(rc: ReceiptDetail): PrintDoc {
  const days = new Set(rc.items.map((it) => it.paymentTermDays ?? null));
  const [onlyDays] = [...days];
  const isTax = rc.receiptType === 'TAX_INVOICE';
  // ใบเสร็จหนึ่งใบมีอัตรา VAT เดียว ถ้าใบเก่ามีหลายอัตราจะคิดจากยอดเงินแทน
  const rates = new Set(rc.items.map((it) => it.vatRate ?? null));
  const [onlyRate] = [...rates];
  return {
    titleTh: isTax ? 'ใบกำกับภาษี / ใบเสร็จรับเงิน' : 'ใบเสร็จรับเงิน',
    titleEn: isTax ? 'TAX INVOICE / RECEIPT' : 'RECEIPT',
    number: rc.receiptNo,
    date: rc.issueDate,
    status: rc.status,
    hospitalName: rc.hospitalName,
    hospitalAddress: rc.hospitalAddress,
    hospitalTaxId: rc.hospitalTaxId,
    hospitalContactName: rc.hospitalContactName,
    hospitalCode: rc.hospitalCode,
    creditText: days.size === 1 ? creditDays(onlyDays) : '',
    note: rc.note,
    amount: rc.amount,
    vatAmount: rc.vatAmount,
    totalAmount: rc.totalAmount,
    lines: rc.items.flatMap((it) => pricedLines({
      key: it.invoiceId,
      title: it.contractTitle,
      // ใบที่ลดหนี้แล้ว ราคาในรายการไม่ตรงกับยอดที่เหลือ จึงพิมพ์รวมแถวเดียว
      items: it.creditTotal ? [] : it.items,
      includesVat: it.priceIncludesVat,
      vatRate: Number(it.vatRate ?? 7),
      totalAmount: it.totalAmount,
    }) ?? [toLine({ ...it, items: it.items.length ? it.items : it.contractItems, key: it.invoiceId })]),
    vatRate: rates.size === 1 && onlyRate != null ? Number(onlyRate) : undefined,
  };
}


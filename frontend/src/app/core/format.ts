const TODAY_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Bangkok',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

// วันที่วันนี้ตามเวลาประเทศไทย ไม่ใช้ toISOString เพราะนั่นเป็นเวลา UTC
// ช่วงเที่ยงคืนถึงเจ็ดโมงเช้าจะได้วันที่ของเมื่อวาน
export function todayIso(): string {
  return TODAY_FORMATTER.format(new Date());
}

export const THAI_MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
export const THAI_MONTHS_LONG = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];

// ชื่อเดือนเต็มกับปี พ.ศ. จากค่าแบบ 2026-01 เช่น มกราคม 2569
export function thaiMonth(month: string): string {
  return `${THAI_MONTHS_LONG[Number(month.slice(5, 7)) - 1]} ${Number(month.slice(0, 4)) + 543}`;
}

// วันสุดท้ายของเดือน จากค่าแบบ 2026-02 ได้ 2026-02-28
export function endOfMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
}

// ข้อความช่วงเดือน เช่น มกราคม 2569 ถึง ปัจจุบัน
// ถ้าไม่ได้เลือกทั้งสองช่องและส่ง whenEmpty มา จะใช้ข้อความนั้นแทน
export function monthRangeLabel(monthFrom: string, monthTo: string, whenEmpty?: string): string {
  if (!monthFrom && !monthTo && whenEmpty) return whenEmpty;
  return `${monthFrom ? thaiMonth(monthFrom) : 'เริ่มต้น'} ถึง ${monthTo ? thaiMonth(monthTo) : 'ปัจจุบัน'}`;
}

/** 20 พ.ย. 2569 */
export function thaiDate(value?: string | null, long = false): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  const day = d.getDate();
  const month = long ? THAI_MONTHS_LONG[d.getMonth()] : THAI_MONTHS_SHORT[d.getMonth()];
  return `${day} ${month} ${d.getFullYear() + 543}`;
}

/** 20/11/2569 */
export function thaiDateShort(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear() + 543}`;
}

export function thaiDateTime(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return `${thaiDateShort(d.toISOString())} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// แสดงเงินเป็นทศนิยม 2 ตำแหน่งเสมอ ตรงกับที่เก็บในฐานข้อมูล ไม่ปัดเป็นบาทเต็ม
export function money(value?: number | null, decimals = 2): string {
  if (value === null || value === undefined) value = 0;
  return new Intl.NumberFormat('th-TH', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

export function baht(value?: number | null, decimals = 2): string {
  return `฿${money(value, decimals)}`;
}

// ยอดก่อน VAT และ VAT เก็บทศนิยมได้ถึง 4 ตำแหน่งเหมือน Access แสดงอย่างน้อย 2 ตำแหน่ง ไม่ปัด
export function baht4(value?: number | null): string {
  const v = value ?? 0;
  return `฿${new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(v)}`;
}

export function percent(value?: number | null, decimals = 1): string {
  if (value === null || value === undefined) return '0%';
  return `${new Intl.NumberFormat('th-TH', { maximumFractionDigits: decimals }).format(value)}%`;
}

export function compactBaht(value?: number | null): string {
  const v = value ?? 0;
  if (Math.abs(v) >= 1_000_000) return `฿${money(v / 1_000_000, 2)} ล้าน`;
  if (Math.abs(v) >= 1_000) return `฿${money(v)}`;
  return `฿${money(v)}`;
}

export const PAYMENT_STATE_LABEL: Record<string, { text: string; tone: string }> = {
  NOT_SENT: { text: 'ยังไม่ส่ง', tone: 'amber' },
  SENT: { text: 'ส่งแล้ว รอชำระ', tone: 'blue' },
  PARTIAL: { text: 'ชำระบางส่วน', tone: 'violet' },
  // ได้เช็คครบยอดแล้ว แต่เงินยังไม่เข้าบัญชี ยังนับเป็นหนี้ค้าง
  AWAITING_CLEARANCE: { text: 'รับเช็คแล้ว รอเงินเข้า', tone: 'violet' },
  PAID: { text: 'ชำระครบ', tone: 'green' },
  CANCELLED: { text: 'ยกเลิก', tone: 'red' },
};

// วิธีรับชำระที่ไม่ใช่เช็ค
export const PAYMENT_METHOD_LABEL: Record<string, string> = {
  TRANSFER: 'โอนเงิน',
  CASH: 'เงินสด',
  OTHER: 'อื่น ๆ',
};

export const CONTRACT_STATUS_LABEL: Record<string, { text: string; tone: string }> = {
  DRAFT: { text: 'ร่าง', tone: '' },
  ACTIVE: { text: 'ใช้งาน', tone: 'green' },
  COMPLETED: { text: 'สิ้นสุดแล้ว', tone: 'blue' },
  CANCELLED: { text: 'ยกเลิก', tone: 'red' },
};

export const CHEQUE_STATUS_LABEL: Record<string, { text: string; tone: string }> = {
  RECEIVED: { text: 'รับเช็คแล้ว', tone: 'blue' },
  DEPOSITED: { text: 'นำฝากแล้ว', tone: 'violet' },
  CLEARED: { text: 'เงินเข้าแล้ว', tone: 'green' },
  BOUNCED: { text: 'เช็คเด้ง', tone: 'red' },
  RETURNED: { text: 'คืนเช็ค', tone: 'red' },
  CANCELLED: { text: 'ยกเลิก', tone: 'red' },
};

// สถานะเช็คที่เปลี่ยนต่อได้ ต้องตรงกับฝั่ง API
export const NEXT_CHEQUE_STATUS: Record<string, string[]> = {
  RECEIVED: ['DEPOSITED', 'RETURNED'],
  DEPOSITED: ['CLEARED', 'BOUNCED'],
  CLEARED: [],
  BOUNCED: [],
  RETURNED: [],
  CANCELLED: [],
};

export const DELIVERY_METHOD_LABEL: Record<string, string> = {
  COURIER_TO_REP: 'ขนส่ง → ผู้แทนพื้นที่',
  COURIER_TO_HOSPITAL: 'ขนส่ง → โรงพยาบาล',
  HAND_TO_REP: 'ผู้แทนรับที่บริษัท',
  HAND_TO_HOSPITAL: 'ผู้แทนนำส่งโรงพยาบาล',
  EMAIL: 'อีเมล',
  POST: 'ไปรษณีย์',
};

export const CHEQUE_DELIVERY_LABEL: Record<string, string> = {
  REP_PICKUP: 'ผู้แทนเข้าไปรับที่ รพ.',
  SENT_TO_COMPANY: 'รพ. ส่งมาที่บริษัท',
  REP_TO_COMPANY: 'ผู้แทนนำเข้าบริษัท',
  HAND_DELIVERED: 'นำส่งด้วยตนเอง',
};

export const CONTRACT_TYPE_LABEL: Record<string, string> = {
  LEASE: 'สัญญาเช่า',
  PURCHASE_ORDER: 'ใบสั่งซื้อ',
  SHORT_TERM: 'สัญญาระยะสั้น',
  SALE: 'สัญญาขาย',
  HIRE: 'สัญญาจ้าง',
};

// แบบของใบเสร็จ
export const RECEIPT_TYPE_LABEL: Record<string, { text: string; tone: string }> = {
  RECEIPT: { text: 'ใบเสร็จรับเงิน', tone: 'blue' },
  TAX_INVOICE: { text: 'ใบกำกับภาษี/ใบเสร็จรับเงิน', tone: 'violet' },
};

// สีของประเภทสัญญา ใช้แยกประเภทให้เห็นเร็วขึ้น
export const CONTRACT_TYPE_TONE: Record<string, string> = {
  LEASE: 'blue',
  PURCHASE_ORDER: 'violet',
  SHORT_TERM: 'amber',
  SALE: 'green',
  HIRE: '',
};

// ส่งออกไปแล้วแต่ยังไม่ถึงโรงพยาบาล ให้ขึ้นว่ากำลังส่ง ใบที่ตีกลับถือว่ายังไม่ส่ง
export function invoiceStateLabel(state: string, stage: string | null): string {
  if (state === 'NOT_SENT' && stage && stage !== 'RETURNED') return 'กำลังส่ง';
  return PAYMENT_STATE_LABEL[state]?.text ?? state;
}

// สถานะการจัดส่งใบแจ้งหนี้
export const DELIVERY_STATUS_LABEL: Record<string, { text: string; tone: string }> = {
  IN_TRANSIT: { text: 'ระหว่างขนส่ง', tone: 'amber' },
  DELIVERED: { text: 'ส่งถึงแล้ว', tone: 'green' },
  ACKNOWLEDGED: { text: 'ผู้รับตอบรับ', tone: 'blue' },
  RETURNED: { text: 'ตีกลับ', tone: 'red' },
};

export const BILLING_CYCLE_LABEL: Record<string, string> = {
  MONTHLY: 'รายเดือน',
  EVERY_10_DAYS: 'ทุก 10 วัน',
  EVERY_15_DAYS: 'ทุก 15 วัน',
};

export const ACTION_LABEL: Record<string, string> = {
  LOGIN: 'เข้าสู่ระบบ',
  CREATE: 'สร้าง',
  UPDATE: 'แก้ไข',
  DELETE: 'ลบ',
  CANCEL: 'ยกเลิก',
  UPLOAD: 'อัปโหลดไฟล์',
  BULK_CREATE: 'ออกใบแจ้งหนี้หลายใบ',
  CHANGE_PASSWORD: 'เปลี่ยนรหัสผ่าน',
  INVITE_LINK: 'ขอลิงก์ตั้งรหัสผ่าน',
  SET_PASSWORD: 'ตั้งรหัสผ่านจากลิงก์',
  SEED: 'ข้อมูลตัวอย่าง',
};

// สีของแต่ละการกระทำ เขียวคือเพิ่ม เหลืองคือแก้ แดงคือลบหรือยกเลิก
export const ACTION_TONE: Record<string, string> = {
  LOGIN: 'blue',
  CREATE: 'green',
  BULK_CREATE: 'green',
  UPDATE: 'amber',
  CHANGE_PASSWORD: 'amber',
  INVITE_LINK: 'blue',
  SET_PASSWORD: 'amber',
  DELETE: 'red',
  CANCEL: 'red',
  UPLOAD: 'violet',
};

export const ROLE_LABEL: Record<string, string> = {
  ADMIN: 'ผู้ดูแลระบบ',
  MANAGER: 'ผู้จัดการ',
  ACCOUNTING: 'ฝ่ายบัญชี',
  REP: 'ผู้แทนพื้นที่',
};

// สีของแต่ละตำแหน่ง
export const ROLE_TONE: Record<string, string> = {
  ADMIN: 'blue',
  MANAGER: 'violet',
  ACCOUNTING: 'amber',
  REP: 'green',
};

// ป้ายสั้นบนไอคอนไฟล์ ตามชนิดไฟล์จริง
export function fileIcon(mimeType?: string | null): string {
  if (mimeType === 'application/pdf') return 'PDF';
  if (mimeType?.startsWith('image/')) return 'IMG';
  return 'FILE';
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// ชื่อและสีของสถานะจากตารางชื่อสถานะ ถ้าไม่มีในตารางคืนค่าเดิม
export function labelOf(map: Record<string, { text: string; tone: string }>, key: string): string {
  return map[key]?.text ?? key;
}
export function toneOf(map: Record<string, { text: string; tone: string }>, key: string): string {
  return map[key]?.tone ?? '';
}

// ยอดรวม VAT คิดจากยอดก่อน VAT กับอัตรา VAT เป็นเปอร์เซ็นต์
export function withVat(amount: number | null | undefined, rate: number | null | undefined): number {
  return Math.round((Number(amount) || 0) * (100 + (Number(rate) || 0))) / 100;
}

// ถอด VAT ออกจากราคารวม เก็บ 4 ตำแหน่ง คิดกลับแล้วได้ราคารวมเดิมพอดี
export function withoutVat(total: number | null | undefined, rate: number | null | undefined): number {
  return Math.round(((Number(total) || 0) * 1000000) / (100 + (Number(rate) || 0))) / 10000;
}

// ปัดเศษเป็นทศนิยมสี่ตำแหน่ง ใช้กับยอดก่อน VAT และ VAT แบบเดียวกับ Access
export function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}


// ข้อความของหนึ่งรายการ ใช้เหมือนกันทั้งหน้ารายละเอียดและใบพิมพ์
export function itemLine(e: { name: string; model: string | null; serialNo: string | null; qty: number }, unit = ''): string {
  return [e.name, e.model && `รุ่น ${e.model}`, e.serialNo && `S/N ${e.serialNo}`, e.qty > 1 && `จำนวน ${e.qty}${unit}`]
    .filter(Boolean).join(' ');
}

// ปัดเศษเป็นทศนิยมสองตำแหน่ง ใช้กับยอดเงิน
export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

// ช่วงวันที่สำหรับส่งไป server จากเดือนเริ่มต้นและเดือนสุดท้าย ช่องที่ว่างจะไม่ส่ง
export function monthRangeParams(monthFrom: string, monthTo: string) {
  return {
    date_from: monthFrom ? `${monthFrom}-01` : null,
    date_to: monthTo ? endOfMonth(monthTo) : null,
  };
}

// กลุ่มอายุหนี้ตามจำนวนเดือน ใช้สีและชื่อเดียวกันทุกหน้า
// ค่าสีจริงอยู่ในไฟล์ styles.css
export type MonthBucket = 'M0_2' | 'M3_5' | 'M6_8' | 'M9';
export const MONTH_BUCKETS: Record<MonthBucket, { label: string; color: string }> = {
  M0_2: { label: '0-2 เดือน', color: 'var(--age-0-2)' },
  M3_5: { label: '3-5 เดือน', color: 'var(--age-3-5)' },
  M6_8: { label: '6-8 เดือน', color: 'var(--age-6-8)' },
  M9: { label: '9 เดือนขึ้นไป', color: 'var(--age-9)' },
};

// สีของกลุ่มอายุหนี้ ใบที่ไม่มีวันที่ออกใช้สีเทา
export const NO_DATE_COLOR = 'var(--age-none)';
export const bucketColor = (bucket: string) => MONTH_BUCKETS[bucket as MonthBucket]?.color ?? NO_DATE_COLOR;
export const MONTH_BUCKET_ORDER: MonthBucket[] = ['M0_2', 'M3_5', 'M6_8', 'M9'];

// จำนวนเดือนนี้อยู่กลุ่มไหน
export function bucketOfMonths(months: number): MonthBucket {
  if (months <= 2) return 'M0_2';
  if (months <= 5) return 'M3_5';
  if (months <= 8) return 'M6_8';
  return 'M9';
}

const THAI_DIGITS = ['', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
const THAI_PLACES = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];

// อ่านเลขจำนวนเต็มไม่เกินหกหลักเป็นคำไทย
function readThaiChunk(digits: string): string {
  let text = '';
  const length = digits.length;
  for (let i = 0; i < length; i++) {
    const digit = Number(digits[i]);
    const place = length - i - 1;
    if (digit === 0) continue;
    if (place === 1 && digit === 1) text += 'สิบ';
    else if (place === 1 && digit === 2) text += 'ยี่สิบ';
    else if (place === 0 && digit === 1 && length > 1) text += 'เอ็ด';
    else text += THAI_DIGITS[digit] + THAI_PLACES[place];
  }
  return text;
}

// อ่านเลขจำนวนเต็มทุกขนาดเป็นคำไทย ตัดทีละหกหลักแล้วต่อด้วยคำว่าล้าน
function readThaiNumber(digits: string): string {
  digits = digits.replace(/^0+/, '');
  if (!digits) return '';
  if (digits.length <= 6) return readThaiChunk(digits);
  const head = digits.slice(0, digits.length - 6);
  const tail = digits.slice(-6);
  return readThaiNumber(head) + 'ล้าน' + readThaiChunk(tail);
}

// แปลงยอดเงินเป็นคำอ่านภาษาไทย เช่น 473000 เป็น สี่แสนเจ็ดหมื่นสามพันบาทถ้วน
export function thaiBahtText(value?: number | null): string {
  const satangTotal = Math.round(Math.abs(Number(value) || 0) * 100);
  const bahtPart = String(Math.floor(satangTotal / 100));
  const satangPart = satangTotal % 100;
  const bahtText = readThaiNumber(bahtPart);
  if (!bahtText && !satangPart) return 'ศูนย์บาทถ้วน';
  const prefix = bahtText ? bahtText + 'บาท' : '';
  return satangPart ? prefix + readThaiNumber(String(satangPart)) + 'สตางค์' : prefix + 'ถ้วน';
}

// เปอร์เซ็นต์เงินที่เข้าแล้ว เทียบกับเงินที่ต้องเข้าจริงหลังหัก ณ ที่จ่าย
export function collectedPercent(received: number, total: number, wht: number): number {
  const expected = Number(total) - Number(wht || 0);
  return expected > 0 ? (Number(received) / expected) * 100 : 0;
}

// แปลงวันที่เป็นตัวเลขไว้ใช้เรียงตาราง ไม่มีวันที่ได้ศูนย์
export const dayNumber = (date: string | null) => Number((date ?? '').replaceAll('-', ''));

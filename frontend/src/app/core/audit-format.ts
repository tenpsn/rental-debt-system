import {
  CHEQUE_DELIVERY_LABEL, CHEQUE_STATUS_LABEL, CONTRACT_STATUS_LABEL, CONTRACT_TYPE_LABEL, DELIVERY_STATUS_LABEL,
  BILLING_CYCLE_LABEL, DELIVERY_METHOD_LABEL, PAYMENT_METHOD_LABEL, RECEIPT_TYPE_LABEL, ROLE_LABEL, baht, fileSize, thaiDate, thaiDateTime,
} from './format';

export interface AuditLine {
  label: string;
  value: string;
  heading?: boolean;
}

// ชื่อประเภทข้อมูลภาษาไทย
export const ENTITY_LABEL: Record<string, string> = {
  INVOICE: 'ใบแจ้งหนี้',
  INVOICE_DELIVERY: 'ประวัติการจัดส่ง',
  RECEIPT: 'ใบเสร็จ',
  PAYMENT: 'รับชำระ',
  INVOICE_PAYMENT: 'รับชำระ',
  CHEQUE: 'เช็ค',
  CONTRACT: 'สัญญา',
  HOSPITAL: 'โรงพยาบาล',
  CATEGORY: 'หมวดหมู่สินค้า',
  ATTACHMENT: 'ไฟล์แนบ',
  USER: 'ผู้ใช้',
  AUTH: 'การเข้าสู่ระบบ',
  REGION: 'ภาค',
};

// ชื่อหัวข้อภาษาไทยของแต่ละช่อง
const FIELD_LABEL: Record<string, string> = {
  invoiceNo: 'เลขที่ใบแจ้งหนี้', invoice_no: 'เลขที่ใบแจ้งหนี้',
  receiptNo: 'เลขที่ใบเสร็จ', receiptType: 'แบบใบเสร็จ', invoiceNos: 'ใบแจ้งหนี้ในใบเสร็จ',
  contractNo: 'เลขที่สัญญา', contract_no: 'เลขที่สัญญา',
  chequeNo: 'เลขที่เช็ค', cheque_no: 'เลขที่เช็ค',
  bankName: 'ธนาคาร', bankBranch: 'สาขา',
  amount: 'ยอดก่อน VAT', vat: 'VAT', total: 'ยอดรวม', totalAmount: 'ยอดรวมทั้งหมด',
  allocatedTotal: 'ยอดตัดชำระรวม', outstandingBefore: 'ยอดค้างก่อนตัด',
  periodAmount: 'ค่าเช่าต่องวด', unitPrice: 'ราคาต่อหน่วย', unitName: 'หน่วย',
  usageQty: 'จำนวนที่ใช้', periodNo: 'งวดที่', count: 'จำนวน', periods: 'จำนวนงวด',
  issueDate: 'วันที่ออก', dueDate: 'วันครบกำหนด', billingDate: 'วันควรวางบิล', billingDatesChanged: 'จำนวนงวดที่แก้วันควรวางบิล', chequeDate: 'วันที่หน้าเช็ค', receivedDate: 'วันที่รับเช็ค',
  companyReceivedDate: 'วันที่ถึงบริษัท', depositedDate: 'วันที่นำฝาก', clearedDate: 'วันที่เงินเข้า', startDate: 'วันเริ่ม', endDate: 'วันสิ้นสุด',
  delivered_on: 'วันที่ส่ง', deliveredOn: 'วันที่ส่ง',
  method: 'วิธีส่ง', deliveryMethod: 'วิธีนำส่งเช็ค', status: 'สถานะ',
  recipient_type: 'ผู้รับ', recipientType: 'ผู้รับ', recipient_name: 'ชื่อผู้รับ', recipientName: 'ชื่อผู้รับ',
  courier_name: 'บริษัทขนส่ง', courierName: 'บริษัทขนส่ง', tracking_no: 'เลขพัสดุ', trackingNo: 'เลขพัสดุ',
  note: 'หมายเหตุ', title: 'ชื่อสัญญา',
  fileName: 'ชื่อไฟล์', sizeBytes: 'ขนาดไฟล์', size: 'ขนาดไฟล์', entityType: 'แนบกับ',
  contractType: 'ประเภทสัญญา', billingCycle: 'รอบการจ่าย', pricingMode: 'รูปแบบคิดเงิน',
  paymentTermDays: 'เครดิตเทอม (วัน)', vatRate: 'VAT (%)', priceIncludesVat: 'กรอกราคาแบบรวม VAT', whtRate: 'หัก ณ ที่จ่าย (%)', wht: 'ยอดหัก ณ ที่จ่าย',
  equipmentList: 'รายการ', regenerated: 'สร้างงวดใหม่',
  name: 'ชื่อ', code: 'รหัส', rule: 'มีอะไรบ้าง', province: 'จังหวัด', hospitalType: 'ประเภท',
  contactName: 'ผู้ประสานงาน', contactPhone: 'โทรศัพท์ผู้ประสานงาน', contactEmail: 'อีเมลผู้ประสานงาน', address: 'ที่อยู่',
  fullName: 'ชื่อ', email: 'อีเมล', role: 'ตำแหน่ง', phone: 'โทรศัพท์', isActive: 'สถานะ', isNma: 'กลุ่ม NMA',
  sortOrder: 'ลำดับการแสดง', categoryCode: 'หมวดหมู่สินค้า', taxId: 'เลขประจำตัวผู้เสียภาษี', description: 'รายละเอียด',
  paidAmount: 'จำนวนเงิน', paymentMethod: 'วิธีชำระ', paidOn: 'วันที่รับชำระ', reference: 'เลขอ้างอิง', expiresAt: 'ใช้ลิงก์ได้ถึง', cancelReason: 'เหตุผลที่ยกเลิก',
  creditNoteNo: 'เลขที่ใบลดหนี้', creditTotal: 'ยอดลดหนี้', creditReason: 'เหตุผลที่ลดหนี้', remainingAmount: 'ยอดคงเหลือของใบเดิม', replacesInvoiceNo: 'ออกแทนใบ',
  periodLabel: 'งวด', periodStart: 'วันเริ่มงวด', periodEnd: 'วันสิ้นสุดงวด', vatAmount: 'VAT', whtFlag: 'มีหัก ณ ที่จ่าย',
};

// ช่องที่เป็นรหัสภายในระบบ ไม่ต้องแสดงให้ผู้ใช้เห็น
const HIDDEN = new Set([
  'id', 'invoiceId', 'invoice_id', 'entityId', 'entity_id', 'hospitalId', 'hospital_id', 'contractId', 'contract_id',
  'periodId', 'period_id', 'periodIds', 'recorded_by', 'created_at', 'updated_at', 'uploaded_by', 'receivedBy',
  'password', 'stored_name', 'docNo', 'regionId', 'repId', 'sellerId', 'invoiceIds', 'equipment', 'invoices', 'allocations', 'deleted', 'before', 'after',
]);

const MONEY = new Set(['amount', 'paidAmount', 'vat', 'total', 'totalAmount', 'vatAmount', 'allocatedTotal', 'outstandingBefore', 'periodAmount', 'unitPrice', 'creditTotal', 'remainingAmount']);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function formatValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '';
  if (MONEY.has(key)) return baht(Number(value), 2);
  if (key === 'sizeBytes' || key === 'size') return fileSize(Number(value));
  if (key === 'method') return DELIVERY_METHOD_LABEL[String(value)] ?? String(value);
  if (key === 'paymentMethod') return PAYMENT_METHOD_LABEL[String(value)] ?? String(value);
  if (key === 'deliveryMethod') return CHEQUE_DELIVERY_LABEL[String(value)] ?? String(value);
  if (key === 'recipient_type' || key === 'recipientType') {
    return ({ REP: 'ผู้แทน', HOSPITAL: 'โรงพยาบาล', OTHER: 'อื่น ๆ' } as Record<string, string>)[String(value)] ?? String(value);
  }
  if (key === 'status') {
    const v = String(value);
    return CHEQUE_STATUS_LABEL[v]?.text ?? CONTRACT_STATUS_LABEL[v]?.text ?? DELIVERY_STATUS_LABEL[v]?.text ?? v;
  }
  if (key === 'entityType') return ENTITY_LABEL[String(value)] ?? String(value);
  if (key === 'contractType') return CONTRACT_TYPE_LABEL[String(value)] ?? String(value);
  if (key === 'receiptType') return RECEIPT_TYPE_LABEL[String(value)]?.text ?? String(value);
  if (key === 'invoiceNos' && Array.isArray(value)) return value.join(', ');
  if (key === 'billingCycle') return BILLING_CYCLE_LABEL[String(value)] ?? String(value);
  if (key === 'pricingMode') return value === 'PAY_PER_USE' ? 'จ่ายตามใช้' : value === 'FIXED' ? 'เหมารายงวด' : String(value);
  if (key === 'expiresAt') return thaiDateTime(String(value));
  if (key === 'role') return ROLE_LABEL[String(value)] ?? String(value);
  if (key === 'isActive') return value ? 'ใช้งาน' : 'ปิดใช้งาน';
  if (key === 'regenerated' || key === 'priceIncludesVat' || key === 'whtFlag' || key === 'isNma') return value ? 'ใช่' : 'ไม่';
  if (typeof value === 'string' && ISO_DATE.test(value.slice(0, 10)) && value.length <= 10) return thaiDate(value);
  if (typeof value === 'object') return '';
  return String(value);
}

// ลำดับการแสดงผล ฐานข้อมูลสลับลำดับช่องเอง จึงเรียงใหม่ให้อ่านง่าย
const ORDER = [
  'receiptNo', 'receiptType', 'invoiceNos', 'invoiceNo', 'invoice_no', 'contractNo', 'contract_no', 'chequeNo', 'cheque_no', 'name', 'fullName', 'code', 'email',
  'fileName', 'entityType', 'sizeBytes',
  'delivered_on', 'deliveredOn', 'issueDate', 'chequeDate', 'receivedDate', 'companyReceivedDate', 'depositedDate', 'clearedDate', 'startDate', 'endDate', 'dueDate', 'billingDate',
  'contractType', 'billingCycle', 'pricingMode', 'periodAmount', 'unitPrice', 'unitName', 'paymentTermDays', 'vatRate', 'priceIncludesVat', 'whtRate', 'periods',
  'method', 'deliveryMethod', 'recipient_type', 'recipientType', 'recipient_name', 'recipientName',
  'courier_name', 'courierName', 'tracking_no', 'trackingNo',
  'bankName', 'bankBranch', 'paidOn', 'paymentMethod', 'paidAmount', 'reference', 'amount', 'vat', 'total', 'totalAmount', 'allocatedTotal', 'count',
  'status', 'role', 'isActive', 'note',
];
const rank = (key: string) => {
  const i = ORDER.indexOf(key);
  return i < 0 ? ORDER.length : i;
};

// แปลงข้อมูลแบนหนึ่งชั้นเป็นบรรทัด ข้ามช่องที่ซ่อนและช่องว่าง
function flatLines(data: Record<string, unknown>): AuditLine[] {
  const lines: AuditLine[] = [];
  const entries = Object.entries(data).sort(([a], [b]) => rank(a) - rank(b));
  for (const [key, raw] of entries) {
    if (HIDDEN.has(key)) continue;
    let value = formatValue(key, raw);
    if (!value) continue;
    // ไฟล์แนบ บอกเลขที่เอกสารต่อท้ายประเภท เช่น ใบแจ้งหนี้ GD-IV69-12/001
    if (key === 'entityType' && data['docNo']) value += ' ' + String(data['docNo']);
    lines.push({ label: FIELD_LABEL[key] ?? key, value });
  }
  return lines;
}

// แปลงรายละเอียดของบันทึกการใช้งานหนึ่งรายการ เป็นบรรทัดภาษาไทยที่อ่านง่าย
export function describeAudit(payload: unknown, entityType = ''): AuditLine[] {
  if (!payload || typeof payload !== 'object') return [];
  const data = { ...(payload as Record<string, unknown>) };
  // เช็คและรับชำระใช้ชื่อช่องซ้ำกับใบแจ้งหนี้และการส่ง แต่ความหมายต่างกัน จึงแยกชื่อก่อนแสดง
  if (entityType === 'CHEQUE' || entityType === 'PAYMENT') {
    data['paidAmount'] = data['amount'];
    data['paymentMethod'] = data['method'];
    delete data['amount'];
    delete data['method'];
  }
  const lines = flatLines(data);

  // ข้อมูลที่ถูกลบ
  if (data['deleted'] && typeof data['deleted'] === 'object') {
    lines.push({ label: 'ข้อมูลที่ถูกลบ', value: '', heading: true }, ...flatLines(data['deleted'] as Record<string, unknown>));
  }

  // เปลี่ยนจากค่าเดิมเป็นค่าใหม่
  if (data['after'] && typeof data['after'] === 'object') {
    const before = (data['before'] ?? {}) as Record<string, unknown>;
    for (const [key, next] of Object.entries(data['after'] as Record<string, unknown>)) {
      if (HIDDEN.has(key)) continue;
      const nextText = formatValue(key, next);
      const prevText = formatValue(key, before[key]);
      if (!nextText && !prevText) continue;
      lines.push({ label: FIELD_LABEL[key] ?? key, value: prevText && prevText !== nextText ? `${prevText} → ${nextText || '—'}` : nextText });
    }
  }

  // รายการใบแจ้งหนี้ที่ออกพร้อมกันหลายใบ
  if (Array.isArray(data['invoices'])) {
    lines.push({ label: 'ใบแจ้งหนี้ที่ออก', value: '', heading: true });
    for (const inv of data['invoices'] as Record<string, unknown>[]) {
      const where = [inv['contractNo'], inv['periodNo'] ? `งวด ${inv['periodNo']}` : ''].filter(Boolean).join(' ');
      lines.push({ label: String(inv['invoiceNo'] ?? '—'), value: `${baht(Number(inv['total'] ?? 0), 2)}${where ? ` (${where})` : ''}` });
    }
  }

  // รายการตัดชำระของเช็ค
  if (Array.isArray(data['allocations'])) {
    lines.push({ label: 'ตัดชำระ', value: '', heading: true });
    for (const a of data['allocations'] as Record<string, unknown>[]) {
      lines.push({ label: String(a['invoiceNo'] ?? '—'), value: baht(Number(a['amount'] ?? 0), 2) });
    }
  }
  return lines;
}

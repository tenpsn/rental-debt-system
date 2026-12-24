export type Role = 'ADMIN' | 'MANAGER' | 'ACCOUNTING' | 'REP';

export interface User {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  regionId: number | null;
  regionName: string | null;
  phone?: string | null;
  isActive?: boolean;
  lastLoginAt?: string | null;
  hasPassword?: boolean;
  hospitalCount?: number;
}

// จังหวัดหรือผู้แทนเป็น null คือโรงพยาบาลที่ยังไม่ได้ระบุ
export interface RepArea {
  province: string | null;
  repId: string | null;
  hospitalCount: number;
}

// จังหวัดกับภาคที่สังกัด
export interface Province {
  name: string;
  regionName: string;
}

export interface Region {
  id: number;
  name: string;
}

export interface Hospital {
  id: string;
  code: string;
  name: string;
  hospitalType: string | null;
  province: string | null;
  repId: string | null;
  repName: string | null;
  address?: string | null;
  taxId?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  isActive: boolean;
  // อยู่ในกลุ่ม NMA โคราช
  isNma: boolean;
  activeContracts: number;
}

export interface Contract {
  id: string;
  contractNo: string;
  hospitalId: string;
  hospitalName: string;
  hospitalCode: string;
  repId: string | null;
  repName: string | null;
  province: string | null;
  contractType: 'LEASE' | 'PURCHASE_ORDER' | 'SHORT_TERM' | 'SALE' | 'HIRE';
  // หมวดหมู่สินค้าที่เลือกในหน้าสัญญา สัญญาเก่าอาจยังว่าง
  pickedGroup?: string | null;
  // หมวดที่ระบบจัดให้ ส่งมาเฉพาะหน้ารายละเอียดสัญญา
  autoGroup?: string | null;
  title: string | null;
  startDate: string;
  endDate: string;
  billingCycle: 'MONTHLY' | 'EVERY_10_DAYS' | 'EVERY_15_DAYS';
  pricingMode: 'FIXED' | 'PAY_PER_USE';
  periodAmount: number | null;
  unitPrice: number | null;
  unitName: string | null;
  paymentTermDays: number;
  vatRate: number;
  // ราคาที่เก็บเป็นก่อน VAT เสมอ ช่องนี้บอกว่าตอนกรอกเป็นราคารวม VAT
  priceIncludesVat: boolean;
  // หัก ณ ที่จ่าย ใช้เป็นค่าตั้งต้นตอนออกใบแจ้งหนี้
  whtRate: number;
  status: string;
  note: string | null;
  totalPeriods: number;
  invoicedPeriods: number;
  invoicedAmount: number;
  collectedAmount: number;
  whtAmount: number;
  outstandingAmount: number;
  nextDueDate: string | null;
}

export interface Period {
  id: string;
  periodNo: number;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  invoiceDueDate: string | null;
  expectedAmount: number | null;
  invoiceId: string | null;
  invoiceNo: string | null;
  invoiceAmount?: number | null;
  totalAmount: number | null;
  outstandingAmount: number | null;
  paymentState: string | null;
  hospitalReceivedOn: string | null;
  deliveryStage: string | null;
  daysOverdue: number;
  isOverdueUninvoiced: boolean;
  // ใบอื่นในงวดเดียวกัน มีเมื่อยกเลิกแล้วออกใบใหม่มากกว่า 1 ใบ
  otherInvoices: {
    invoiceId: string;
    invoiceNo: string;
    totalAmount: number;
    paymentState: string;
    deliveryStage: string | null;
  }[];
}

export interface ContractDetail extends Contract {
  remainingValue: number;
  invoicedNetAmount?: number;
  hospitalAddress: string | null;
  hospitalTaxId: string | null;
  hospitalContactName: string | null;
  periods: Period[];
  equipment: SavedItem[];
}

export interface Invoice {
  id: string;
  invoiceNo: string;
  // หมวดที่เลือกในใบ หมวดของสัญญาที่ผูกอยู่ และใบนี้มาจาก Access หรือไม่
  pickedGroup?: string | null;
  contractGroup?: string | null;
  fromAccess?: boolean;
  hospitalId: string;
  hospitalName: string;
  hospitalCode: string;
  contractId: string | null;
  contractNo: string | null;
  periodId: string | null;
  periodNo: number | null;
  periodStart: string | null;
  periodEnd: string | null;
  issueDate: string;
  dueDate: string;
  amount: number;
  vatAmount: number;
  totalAmount: number;
  usageQty: number | null;
  pricingMode: string;
  status: string;
  paymentState: 'NOT_SENT' | 'SENT' | 'PARTIAL' | 'AWAITING_CLEARANCE' | 'PAID' | 'CANCELLED';
  outstandingAmount: number;
  // ยอดที่ลดหนี้แล้ว รวม VAT
  creditTotal: number;
  unallocatedAmount: number;
  chequeReceivedAmount: number;
  clearedAmount: number;
  daysOverdue: number;
  hospitalReceivedOn: string | null;
  deliveryStage: string | null;
  attachmentCount: number;
  repId: string | null;
  repName: string | null;
  note: string | null;
  description: string | null;
  // หมวดและเช่าหรือขาย ระบบแยกให้เอง ค่าว่างคืองาน OUTSOURCE ที่ไม่แบ่งเช่าหรือขาย
  groupCode: string;
  deal: 'RENT' | 'SALE' | null;
  isNma: boolean;
  // หมวดที่ผู้ใช้เลือกเอง ค่าว่างคือให้ระบบจัดให้
  periodLabel: string | null;
  sellerId: string | null;
  sellerName: string | null;
  vatRate: number | null;
  whtRate: number;
  whtAmount: number;
  contractTitle: string | null;
  paymentTermDays: number | null;
  // ข้อมูลที่มาจาก Access เก็บตามที่พิมพ์
  whtFlag: boolean;
  contractNameText: string | null;
  statusText: string | null;
}

export interface InvoicePayment {
  id: string;
  // รหัสการรับเงินครั้งนั้น ใช้เปิดหน้ารายละเอียดและแนบสลิป
  paymentId: string;
  paidOn: string | null;
  method: 'TRANSFER' | 'CASH' | 'OTHER' | null;
  amount: number;
  reference: string | null;
  note: string | null;
  recordedByName: string | null;
  createdAt: string;
  // สลิปโอนเงินที่แนบไว้
  files: Attachment[];
}

// รายการรับชำระแบบโอนหรือเงินสด ใช้ในหน้ารวมการรับชำระ
// การรับชำระแบบโอนหรือเงินสด 1 ครั้ง ตัดชำระได้หลายใบแจ้งหนี้
export interface PaymentListRow {
  id: string;
  invoiceCount: number;
  invoiceNos: string;
  hospitalId: string;
  hospitalName: string;
  repName: string | null;
  paidOn: string | null;
  method: 'TRANSFER' | 'CASH' | 'OTHER' | null;
  amount: number;
  reference: string | null;
  note: string | null;
  recordedByName: string | null;
  slipCount: number;
  createdAt: string;
  status: 'ACTIVE' | 'CANCELLED';
  cancelReason: string | null;
  cancelledAt: string | null;
  cancelledByName: string | null;
}

// หมวดหมู่สินค้า ระบบแยกให้เองจากรายละเอียดสินค้า
// รหัสหมวดโคราช ระบบดูจากชื่อโรงพยาบาลเอง เลือกเป็นหมวดของสัญญาหรือใบแจ้งหนี้ไม่ได้
export const NMA_CODE = 'NMA';

// จำนวนใบแจ้งหนี้ของหมวดหนึ่ง
export interface CategoryCount {
  code: string;
  name: string;
  rentCount: number;
  saleCount: number;
  outsourceCount: number;
  invoiceCount: number;
}

export interface Category extends CategoryCount {
  rule: string;
  // หมวดของระบบลบไม่ได้
  isSystem: boolean;
  items: ProductItem[];
  // มีเฉพาะกลุ่ม NMA บอกว่าในกลุ่มมีหมวดละกี่ใบ
  breakdown?: CategoryCount[];
}

// รายการที่บันทึกไว้ในสัญญาหรือใบแจ้งหนี้
export interface SavedItem {
  id: string;
  name: string;
  model: string | null;
  serialNo: string | null;
  qty: number;
  // ราคาต่อหน่วยตามที่กรอก ว่างคือรวมอยู่ในราคาของรายการอื่นแล้ว
  unitPrice: number | null;
  note?: string | null;
}

// สินค้าในหมวด ใช้เป็นตัวเลือกช่องรายการในสัญญา
export interface ProductItem {
  name: string;
  models: string;
  groupCode?: string;
}

// หนึ่งแถวของรายงานใบแจ้งหนี้แบบ Access
export interface LedgerRow {
  id: string;
  invoiceNo: string;
  issueDate: string | null;
  hospitalId: string;
  hospitalName: string;
  description: string | null;
  contractNo: string | null;
  contractTitle: string | null;
  periodLabel: string | null;
  sellerName: string | null;
  amount: number;
  vatAmount: number;
  totalAmount: number;
  whtAmount: number;
  receivedAmount: number;
  outstandingAmount: number;
  paymentState: string;
  note: string | null;
}

export interface Delivery {
  id: string;
  deliveredOn: string;
  method: string;
  status: string;
  recipientType: string;
  recipientName: string | null;
  courierName: string | null;
  trackingNo: string | null;
  note: string | null;
  recordedByName: string | null;
  createdAt: string;
}

export interface Attachment {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface InvoiceDetail extends Invoice {
  // ใช้พิมพ์ใบแจ้งหนี้
  hospitalAddress: string | null;
  hospitalTaxId: string | null;
  hospitalContactName: string | null;
  unitName: string | null;
  // รายการสินค้าของใบ ใบเก่าและใบจาก Access ไม่มี ตอนพิมพ์จะใช้รายการของสัญญาแทน
  items: SavedItem[];
  contractItems: SavedItem[];
  // ราคาในรายการรวม VAT แล้วหรือไม่
  priceIncludesVat: boolean;
  deliveries: Delivery[];
  cheques: { id: string; chequeNo: string; bankName: string; amount: number; allocatedAmount: number; receivedDate: string; status: string; receivedByName: string | null }[];
  attachments: Attachment[];
  payments: InvoicePayment[];
  receipts: InvoiceReceiptRef[];
  creditNotes: CreditNote[];
  // ใบเดิมที่ใบนี้ออกแทน และใบใหม่ที่ออกแทนใบนี้
  replacesInvoice: RelatedInvoice | null;
  replacedBy: RelatedInvoice[];
}

export interface CreditNote {
  id: string;
  creditNoteNo: string;
  issueDate: string;
  reason: string;
  amount: number;
  vatAmount: number;
  totalAmount: number;
  createdByName: string | null;
}

// ใบลดหนี้ในหน้ารวม พร้อมใบเดิมและใบใหม่ที่ออกแทน
export interface CreditNoteRow extends CreditNote {
  invoiceId: string;
  invoiceNo: string;
  invoiceStatus: string;
  hospitalName: string;
  newInvoices: { id: string; invoiceNo: string }[];
}

export interface RelatedInvoice {
  id: string;
  invoiceNo: string;
  totalAmount: number;
  status: string;
}

// ใบเสร็จที่ออกให้ใบแจ้งหนี้ แสดงในหน้ารายละเอียดใบแจ้งหนี้
export interface InvoiceReceiptRef {
  id: string;
  receiptNo: string;
  receiptType: ReceiptType;
  issueDate: string;
  totalAmount: number;
  status: 'ISSUED' | 'CANCELLED';
}

export type ReceiptType = 'RECEIPT' | 'TAX_INVOICE';

export interface Receipt {
  id: string;
  receiptNo: string;
  receiptType: ReceiptType;
  hospitalId: string;
  hospitalName: string;
  issueDate: string;
  amount: number;
  vatAmount: number;
  totalAmount: number;
  status: 'ISSUED' | 'CANCELLED';
  note: string | null;
  cancelReason: string | null;
  cancelledAt: string | null;
  cancelledByName: string | null;
  createdByName: string | null;
  createdAt: string;
  invoiceCount: number;
  invoiceNos: string[];
}

export interface ReceiptDetail extends Receipt {
  // ข้อมูลลูกค้าที่ใช้พิมพ์ใบเสร็จ
  hospitalCode: string | null;
  hospitalAddress: string | null;
  hospitalTaxId: string | null;
  hospitalContactName: string | null;
  items: {
    invoiceId: string;
    invoiceNo: string;
    issueDate: string | null;
    description: string | null;
    periodLabel: string | null;
    amount: number;
    vatRate?: number | null;
    creditTotal: number;
    vatAmount: number;
    totalAmount: number;
    // ใช้พิมพ์ใบเสร็จ
    usageQty: number | null;
    pricingMode: string | null;
    unitName: string | null;
    contractTitle: string | null;
    paymentTermDays: number | null;
    items: SavedItem[];
    contractItems: SavedItem[];
    priceIncludesVat: boolean;
  }[];
}

// ใบแจ้งหนี้ที่ชำระครบแล้วและยังไม่มีใบเสร็จ
export interface EligibleInvoice {
  id: string;
  invoiceNo: string;
  issueDate: string | null;
  description: string | null;
  periodLabel: string | null;
  amount: number;
  vatAmount: number;
  totalAmount: number;
}

export interface Cheque {
  id: string;
  chequeNo: string;
  bankName: string;
  bankBranch: string | null;
  amount: number;
  chequeDate: string;
  receivedDate: string;
  receivedByName: string | null;
  hospitalId: string;
  hospitalName: string;
  repName: string | null;
  // ผู้แทนที่ดูแลโรงพยาบาลอยู่ตอนนี้ มีเฉพาะหน้ารายละเอียดเช็ค
  repId?: string | null;
  deliveryMethod: string;
  companyReceivedDate: string | null;
  depositedDate: string | null;
  clearedDate: string | null;
  status: string;
  note: string | null;
  allocatedAmount: number;
  invoiceCount: number;
  attachmentCount: number;
  atCompany: boolean;
  cancelReason: string | null;
  cancelledAt: string | null;
  cancelledByName: string | null;
}

export interface PaymentDetail extends PaymentListRow {
  allocatedAmount: number;
  allocations: AllocationRow[];
  attachments: Attachment[];
}

export interface ChequeDetail extends Cheque {
  allocations: AllocationRow[];
  attachments: Attachment[];
}

export interface AgingRow {
  bucket: string;
  label: string;
  count: number;
  amount: number;
}

export interface GroupRow {
  id: string;
  name: string;
  subLabel: string;
  hospitalCount: number;
  invoiceCount: number;
  invoiceAmount: number;
  chequeAmount: number;
  whtAmount: number;
  awaitingAmount: number;
  totalPeriods: number;
  invoicedPeriods: number;
  dueNotInvoicedPeriods: number;
  dueNotInvoicedAmount: number;
  collectionRate: number;
}

export interface Overview {
  asOf: string;
  kpi: {
    totalPeriods: number;
    notInvoicedPeriods: number;
    dueNotInvoicedPeriods: number;
    dueNotInvoicedAmount: number;
    invoiceCount: number;
    invoiceAmount: number;
    deliveredCount: number;
    undeliveredCount: number;
    undeliveredAmount: number;
    chequeAmount: number;
    whtAmount: number;
    awaitingCount: number;
    awaitingAmount: number;
    invoicesWithoutFile: number;
    collectionRate: number;
    deliveryRate: number;
    expiringSoonCount: number;
    pendingChequeAmount: number;
    pendingChequeCount: number;
  };
  aging: ByDeal<AgingRow[]>;
  byRep: ByDeal<GroupRow[]>;
  byCategory: ByDeal<CategoryRow[]>;
  // ตัวเลขในกล่องสรุป แยกเป็นเช่า ขาย และงานจ้าง
  kpiByDeal: { rent: KpiDeal; sale: KpiDeal; outsource: KpiDeal };
}

export interface KpiDeal {
  dueNotInvoicedPeriods: number;
  dueNotInvoicedAmount: number;
  invoiceCount: number;
  invoiceAmount: number;
  receivedAmount: number;
  awaitingCount: number;
  awaitingAmount: number;
  pendingChequeCount: number;
  pendingChequeAmount: number;
}

// ข้อมูลที่แยกตามปุ่ม เช่า ขาย งานจ้าง และรวม
export type DealKey = 'rent' | 'sale' | 'outsource' | 'all';
export type ByDeal<T> = Record<DealKey, T>;

export interface CategoryRow {
  code: string;
  name: string;
  invoiceCount: number;
  invoiceAmount: number;
  receivedAmount: number;
  whtAmount: number;
  outstandingAmount: number;
  outstandingCount: number;
  collectionRate: number;
}

export interface UninvoicedPeriod {
  id: string;
  contractId: string;
  contractNo: string;
  contractType: string;
  periodNo: number;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  estimatedAmount: number;
  pricingMode: string;
  daysOverdue: number;
  hospitalId: string;
  hospitalName: string;
  hospitalCode: string;
  repId: string | null;
  repName: string;
}

export interface UnpaidInvoice {
  id: string;
  invoiceNo: string;
  issueDate: string;
  dueDate: string;
  totalAmount: number;
  outstandingAmount: number;
  unallocatedAmount: number;
  daysOverdue: number;
  paymentState: string;
  hospitalReceivedOn: string | null;
  hospitalId: string;
  hospitalName: string;
  repName: string;
  contractNo: string;
}

export interface AuditLog {
  id: number;
  actorEmail: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  payload: unknown;
  ipAddress: string | null;
  createdAt: string;
}

export interface DeliveryCoverageRow {
  contractId: string | null;
  contractNo: string | null;
  hospitalId: string;
  hospitalName: string;
  repName: string;
  invoiceCount: number;
  deliveredCount: number;
  undeliveredCount: number;
}

// สรุประยะเวลาที่แต่ละโรงพยาบาลจ่ายเงิน นับเป็นเดือนตามปฏิทิน
export interface TimelinessHospital {
  hospitalId: string;
  hospitalName: string;
  repId: string | null;
  province: string | null;
  repName: string;
  total: number;
  paidCount: number;
  unpaidCount: number;
  avgMonths: number | null;
}

// ใบแจ้งหนี้หนึ่งใบ กับจำนวนเดือนจากเดือนที่ออกใบถึงเดือนที่ได้เช็คครบ หรือถึงเดือนนี้ถ้ายังไม่ได้
export interface TimelinessInvoice {
  id: string;
  invoiceNo: string;
  contractNo: string | null;
  periodNo: number | null;
  hospitalId: string;
  hospitalName: string;
  repName: string;
  totalAmount: number;
  issueDate: string;
  paidDate: string | null;
  paid: boolean;
  overdue: boolean;
  dueDate: string;
  months: number;
}

export interface PaymentTimeliness {
  hospitals: TimelinessHospital[];
  invoices: TimelinessInvoice[];
}

// หนึ่งแถวของการตัดชำระใบแจ้งหนี้ ใช้ทั้งเช็คและการรับชำระแบบโอนหรือเงินสด
export interface AllocationRow {
  id: string;
  invoiceId: string;
  invoiceNo: string;
  invoiceTotal: number;
  issueDate: string;
  dueDate: string;
  paymentState: string;
  amount: number;
}

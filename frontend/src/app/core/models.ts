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

export interface Region {
  id: number;
  code: string;
  name: string;
  hospitalCount: number;
}

export interface Hospital {
  id: string;
  code: string;
  name: string;
  hospitalType: string | null;
  province: string | null;
  regionId: number | null;
  regionName: string | null;
  repId: string | null;
  repName: string | null;
  address?: string | null;
  taxId?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  isActive: boolean;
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
  regionName: string | null;
  contractType: 'LEASE' | 'PURCHASE_ORDER' | 'SHORT_TERM' | 'SALE';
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
  status: string;
  note: string | null;
  categoryCode: string | null;
  totalPeriods: number;
  invoicedPeriods: number;
  invoicedAmount: number;
  collectedAmount: number;
  outstandingAmount: number;
  remainingValue: number;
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
  totalAmount: number | null;
  outstandingAmount: number | null;
  paymentState: string | null;
  lastDeliveredOn: string | null;
  daysOverdue: number;
  isOverdueUninvoiced: boolean;
}

export interface ContractDetail extends Contract {
  hospitalAddress: string | null;
  hospitalTaxId: string | null;
  hospitalContactName: string | null;
  periods: Period[];
  equipment: { id: string; name: string; model: string | null; serialNo: string | null; qty: number; note: string | null }[];
}

export interface Invoice {
  id: string;
  invoiceNo: string;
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
  unallocatedAmount: number;
  chequeReceivedAmount: number;
  clearedAmount: number;
  daysOverdue: number;
  lastDeliveredOn: string | null;
  deliveryCount: number;
  attachmentCount: number;
  repId: string | null;
  repName: string | null;
  note: string | null;
  description: string | null;
  categoryCode: string | null;
  categoryName: string | null;
  periodLabel: string | null;
  sellerId: string | null;
  sellerName: string | null;
  vatRate: number | null;
  whtRate: number;
  whtAmount: number;
  otherPaidAmount: number;
  lastPaidOn: string | null;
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

// หมวดหมู่สินค้า เหมือนตารางหมวดหมู่สินค้าใน Access
export interface Category {
  code: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  invoiceCount: number;
}

// หนึ่งแถวของรายงานใบแจ้งหนี้แบบ Access
export interface LedgerRow {
  id: string;
  invoiceNo: string;
  issueDate: string | null;
  hospitalId: string;
  hospitalName: string;
  description: string | null;
  categoryCode: string | null;
  categoryName: string | null;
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
  lastPaidOn: string | null;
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
  uploadedByName?: string | null;
  createdAt: string;
}

export interface InvoiceDetail extends Invoice {
  // ใช้พิมพ์ใบแจ้งหนี้
  hospitalAddress: string | null;
  hospitalTaxId: string | null;
  hospitalContactName: string | null;
  unitName: string | null;
  equipmentNames: string | null;
  deliveries: Delivery[];
  cheques: { id: string; chequeNo: string; bankName: string; amount: number; allocatedAmount: number; receivedDate: string; status: string; receivedByName: string | null }[];
  attachments: Attachment[];
  payments: InvoicePayment[];
  receipts: InvoiceReceiptRef[];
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
    vatAmount: number;
    totalAmount: number;
    // ใช้พิมพ์ใบเสร็จ
    usageQty: number | null;
    pricingMode: string | null;
    unitName: string | null;
    contractTitle: string | null;
    paymentTermDays: number | null;
    equipmentNames: string | null;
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
  lastPaidOn: string | null;
}

export interface Cheque {
  id: string;
  chequeNo: string;
  bankName: string;
  bankBranch: string | null;
  amount: number;
  chequeDate: string;
  receivedDate: string;
  receivedById: string | null;
  receivedByName: string | null;
  hospitalId: string;
  hospitalName: string;
  repName: string | null;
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
  awaitingAmount: number;
  invoiceOverdueCount: number;
  invoiceOverdueAmount: number;
  totalPeriods: number;
  invoicedPeriods: number;
  dueNotInvoicedPeriods: number;
  dueNotInvoicedAmount: number;
  remainingValue: number;
  collectionRate: number;
}

export interface Overview {
  asOf: string;
  kpi: {
    totalPeriods: number;
    invoicedPeriods: number;
    notInvoicedPeriods: number;
    dueNotInvoicedPeriods: number;
    dueNotInvoicedAmount: number;
    remainingValue: number;
    invoiceCount: number;
    invoiceAmount: number;
    deliveredCount: number;
    deliveredAmount: number;
    undeliveredCount: number;
    undeliveredAmount: number;
    chequeCount: number;
    chequeAmount: number;
    clearedAmount: number;
    awaitingCount: number;
    awaitingAmount: number;
    overdueCount: number;
    overdueAmount: number;
    invoicesWithoutFile: number;
    collectionRate: number;
    deliveryRate: number;
    activeCount: number;
    expiredCount: number;
    expiringSoonCount: number;
    pendingChequeAmount: number;
    pendingChequeCount: number;
  };
  aging: AgingRow[];
  byRep: GroupRow[];
  byHospital: GroupRow[];
  byCategory: CategoryRow[];
}

// สรุปตามหมวดหมู่สินค้า ใช้ในหน้าภาพรวม
export interface CategoryRow {
  code: string | null;
  name: string;
  invoiceCount: number;
  invoiceAmount: number;
  receivedAmount: number;
  outstandingAmount: number;
  outstandingCount: number;
  overdueAmount: number;
  pendingChequeAmount: number;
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
  regionName: string | null;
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
  lastDeliveredOn: string | null;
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
  contractId: string;
  contractNo: string;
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
  contractNo: string;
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

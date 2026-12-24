import { Injectable } from '@angular/core';
import { HttpClient, HttpContext, HttpParams } from '@angular/common/http';
import { SILENT_REQUEST } from './http-context';
import { map, tap } from 'rxjs';
import {
  AuditLog, Category, ProductItem, Cheque, ChequeDetail, LedgerRow, PaymentDetail, PaymentListRow, Contract, ContractDetail, DeliveryCoverageRow,
  AgingRow, GroupRow, Hospital, Invoice, InvoiceDetail, Overview, Province, Region, RepArea, UninvoicedPeriod,
  UnpaidInvoice, User,
  PaymentTimeliness, CreditNoteRow, EligibleInvoice, Receipt, ReceiptDetail, NMA_CODE,
} from './models';

type Params = Record<string, string | number | boolean | null | undefined>;

function toParams(params?: Params): HttpParams {
  let httpParams = new HttpParams();
  if (!params) return httpParams;
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== '') {
      httpParams = httpParams.set(key, String(value));
    }
  }
  return httpParams;
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  constructor(private http: HttpClient) {}

  // ---------- master ----------
  regions() {
    return this.http.get<Region[]>('/api/master/regions');
  }
  provinces() {
    return this.http.get<Province[]>('/api/master/provinces');
  }
  // คู่ของจังหวัดกับผู้แทนที่ดูแล ใช้ทำตัวเลือกในช่องกรอง
  repAreas() {
    return this.http.get<RepArea[]>('/api/master/rep-areas');
  }
  hospitals() {
    return this.http.get<Hospital[]>('/api/master/hospitals');
  }
  users() {
    return this.http.get<User[]>('/api/master/users');
  }
  // เฉพาะผู้ใช้ที่เป็นผู้แทน
  reps() {
    return this.users().pipe(map((list) => list.filter((u) => u.role === 'REP')));
  }
  createHospital(body: unknown) {
    return this.http.post<{ id: string }>('/api/master/hospitals', body);
  }
  updateHospital(id: string, body: unknown) {
    return this.http.patch(`/api/master/hospitals/${id}`, body);
  }
  createUser(body: unknown) {
    return this.http.post<{ id: string }>('/api/master/users', body);
  }
  updateUser(id: string, body: unknown) {
    return this.http.patch(`/api/master/users/${id}`, body);
  }
  createInviteLink(id: string) {
    return this.http.post<{ token: string; expiresAt: string }>(`/api/master/users/${id}/invite-link`, {});
  }
  // หน้าตั้งรหัสผ่านแสดงข้อความผิดพลาดเอง ไม่ต้องขึ้นแจ้งเตือนซ้ำ
  inviteInfo(token: string) {
    return this.http.get<{ email: string; fullName: string; expiresAt: string }>(`/api/auth/invite/${encodeURIComponent(token)}`, {
      context: new HttpContext().set(SILENT_REQUEST, true),
    });
  }
  setPasswordFromInvite(token: string, password: string) {
    return this.http.post<{ ok: boolean; email: string }>(`/api/auth/invite/${encodeURIComponent(token)}`, { password });
  }
  changePassword(body: { current_password: string; new_password: string }) {
    return this.http.post<{ ok: boolean; token: string }>('/api/auth/change-password', body);
  }

  categories() {
    return this.http.get<Category[]>('/api/master/categories');
  }
  // หมวดที่เลือกให้สัญญาหรือใบแจ้งหนี้ได้ ไม่รวมโคราช
  pickableCategories() {
    return this.categories().pipe(map((list) => list.filter((c) => c.code !== NMA_CODE)));
  }
  createCategory(body: unknown) {
    return this.http.post<{ code: string }>('/api/master/categories', body);
  }
  updateCategory(code: string, body: unknown) {
    return this.http.put<{ ok: boolean }>(`/api/master/categories/${encodeURIComponent(code)}`, body);
  }
  deleteCategory(code: string) {
    return this.http.delete<{ ok: boolean }>(`/api/master/categories/${encodeURIComponent(code)}`);
  }
  productItems() {
    return this.http.get<ProductItem[]>('/api/master/product-items');
  }

  // ---------- contracts ----------
  contracts(params?: Params) {
    return this.http.get<Contract[]>('/api/contracts', { params: toParams(params) });
  }
  contract(id: string) {
    return this.http.get<ContractDetail>(`/api/contracts/${id}`);
  }
  createContract(body: unknown) {
    return this.http.post<{ id: string; contractNo: string; periodCount: number }>('/api/contracts', body);
  }
  previewPeriods(params: Params) {
    return this.http.get<{ count: number; periods: { period_no: number; period_start: string; period_end: string; due_date: string }[] }>(
      '/api/contracts/preview-periods',
      { params: toParams(params) },
    );
  }
  updateContract(id: string, body: unknown, force = false) {
    return this.http.patch<{ ok: boolean; regenerated: boolean; cancelledInvoices: { invoiceNo: string; total: number }[] }>(
      `/api/contracts/${id}`,
      body,
      { params: force ? { force: 'true' } : {} },
    );
  }
  updatePeriodDueDate(contractId: string, periodId: string, dueDate: string) {
    return this.http.patch<{ ok: boolean; dueDate: string }>(`/api/contracts/${contractId}/periods/${periodId}`, { dueDate });
  }
  cancelContract(id: string) {
    return this.http.delete(`/api/contracts/${id}`);
  }

  // ---------- invoices ----------
  invoices(params?: Params) {
    return this.http.get<Invoice[]>('/api/invoices', { params: toParams(params) });
  }
  // ใบแจ้งหนี้ทีละหน้า พร้อมจำนวนทั้งหมดตามตัวกรอง
  invoicePage(params: Params) {
    return this.http.get<{ rows: Invoice[]; total: number; page: number; pageSize: number }>('/api/invoices', { params: toParams(params) });
  }
  invoice(id: string) {
    return this.http.get<InvoiceDetail>(`/api/invoices/${id}`);
  }
  createInvoice(body: unknown) {
    return this.http.post<{ id: string; invoiceNo: string; totalAmount: number }>('/api/invoices', body);
  }
  createInvoicesBulk(rows: unknown[]) {
    return this.http.post<{ id: string; invoiceNo: string; totalAmount: number }[]>('/api/invoices/bulk', { rows });
  }
  updateInvoice(id: string, body: unknown) {
    return this.http.patch<{ ok: boolean }>(`/api/invoices/${id}`, body);
  }
  // การรับชำระแบบโอนหรือเงินสด แต่ละครั้งตัดชำระได้หลายใบแจ้งหนี้
  createPayment(body: unknown) {
    return this.http.post<{ id: string }>('/api/payments', body);
  }
  payments(params?: Params) {
    return this.http.get<PaymentListRow[]>('/api/payments', { params: toParams(params) });
  }
  payment(id: string) {
    return this.http.get<PaymentDetail>(`/api/payments/${id}`);
  }
  cancelPayment(id: string, reason: string) {
    return this.http.post<{ ok: boolean }>(`/api/payments/${id}/cancel`, { reason });
  }
  // ยกเลิกใบแจ้งหนี้ พร้อมใบลดหนี้และใบใหม่ที่ออกแทน
  cancelInvoice(id: string, body: unknown) {
    return this.http.post<{ ok: boolean; cancelled: boolean; newInvoices: { id: string; invoiceNo: string }[] }>(`/api/invoices/${id}/cancel`, body);
  }
  addDelivery(invoiceId: string, body: unknown) {
    return this.http.post<{ id: string }>(`/api/invoices/${invoiceId}/deliveries`, body);
  }

  // ---------- cheques ----------
  cheques(params?: Params) {
    return this.http.get<Cheque[]>('/api/cheques', { params: toParams(params) });
  }
  cheque(id: string) {
    return this.http.get<ChequeDetail>(`/api/cheques/${id}`);
  }
  createCheque(body: unknown) {
    return this.http.post<{ id: string }>('/api/cheques', body);
  }
  cancelCheque(id: string, reason: string) {
    return this.http.post<{ ok: boolean }>(`/api/cheques/${id}/cancel`, { reason });
  }
  updateCheque(id: string, body: unknown) {
    return this.http.patch(`/api/cheques/${id}`, body);
  }

  // ---------- receipts ----------
  // ใบลดหนี้ทีละหน้า พร้อมยอดรวมของทุกใบตามตัวกรอง
  creditNotePage(params: Params) {
    return this.http.get<{
      rows: CreditNoteRow[]; total: number; page: number; pageSize: number;
      sums: { amount: number; vatAmount: number; totalAmount: number };
    }>('/api/credit-notes', { params: toParams(params) });
  }
  receiptPage(params: Params) {
    return this.http.get<{ rows: Receipt[]; total: number; page: number; pageSize: number }>('/api/receipts', { params: toParams(params) });
  }
  receipt(id: string) {
    return this.http.get<ReceiptDetail>(`/api/receipts/${id}`);
  }
  eligibleInvoices(hospitalId: string) {
    return this.http.get<EligibleInvoice[]>('/api/receipts/eligible-invoices', { params: toParams({ hospital_id: hospitalId }) });
  }
  createReceipt(body: unknown) {
    return this.http.post<{ id: string; receiptNo: string }>('/api/receipts', body);
  }
  cancelReceipt(id: string, reason: string) {
    return this.http.post<{ ok: boolean }>(`/api/receipts/${id}/cancel`, { reason });
  }

  // ---------- attachments ----------
  uploadAttachment(entityType: string, entityId: string, file: File) {
    const form = new FormData();
    form.append('entityType', entityType);
    form.append('entityId', entityId);
    form.append('file', file);
    return this.http.post<{ id: string; fileName: string }>('/api/attachments', form);
  }

  deleteDelivery(invoiceId: string, deliveryId: string) {
    return this.http.delete<{ ok: boolean }>(`/api/invoices/${invoiceId}/deliveries/${deliveryId}`);
  }

  deleteAttachment(id: string) {
    return this.http.delete<{ ok: boolean }>(`/api/attachments/${id}`);
  }

  // เปิดไฟล์แนบในแท็บใหม่ โดยดาวน์โหลดผ่าน header ที่มี token ไม่ใส่ token ใน URL
  // เปิดแท็บว่างไว้ก่อนตอนที่ผู้ใช้กด ไม่อย่างนั้น browser จะบล็อกป๊อปอัป
  openAttachment(id: string) {
    const tab = window.open('', '_blank');
    return this.http.get(`/api/attachments/${id}/download?inline=true`, { responseType: 'blob' }).pipe(
      tap({
        next: (blob) => {
          const url = URL.createObjectURL(blob);
          if (tab) tab.location.href = url;
          else window.location.href = url;
          setTimeout(() => URL.revokeObjectURL(url), 60_000);
        },
        error: () => tab?.close(),
      }),
    );
  }

  // ---------- reports ----------
  overview(params?: Params) {
    return this.http.get<Overview>('/api/reports/overview', { params: toParams(params) });
  }
  aging(params?: Params) {
    return this.http.get<AgingRow[]>('/api/reports/aging', { params: toParams(params) });
  }
  byRep(params?: Params) {
    return this.http.get<GroupRow[]>('/api/reports/by-rep', { params: toParams(params) });
  }
  byHospital(params?: Params) {
    return this.http.get<GroupRow[]>('/api/reports/by-hospital', { params: toParams(params) });
  }
  uninvoicedPeriods(params?: Params) {
    return this.http.get<UninvoicedPeriod[]>('/api/reports/uninvoiced-periods', { params: toParams(params) });
  }
  unpaidInvoices(params?: Params) {
    return this.http.get<UnpaidInvoice[]>('/api/reports/unpaid-invoices', { params: toParams(params) });
  }
  invoiceLedger(params?: Params) {
    return this.http.get<LedgerRow[]>('/api/reports/invoice-ledger', { params: toParams(params) });
  }
  deliveryCoverage(params?: Params) {
    return this.http.get<DeliveryCoverageRow[]>('/api/reports/delivery-coverage', { params: toParams(params) });
  }
  paymentTimeliness(params?: Params) {
    return this.http.get<PaymentTimeliness>('/api/reports/payment-timeliness', { params: toParams(params) });
  }
  // บันทึกการใช้งานทีละหน้า พร้อมจำนวนทั้งหมดตามตัวกรอง
  auditLogPage(params: Params) {
    return this.http.get<{ rows: AuditLog[]; total: number; page: number; pageSize: number }>('/api/reports/audit-logs', { params: toParams(params) });
  }
}

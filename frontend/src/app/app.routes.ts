import { Routes } from '@angular/router';
import { authGuard, adminGuard, auditGuard, editorGuard, invoiceGuard } from './core/auth.guard';
import { ShellComponent } from './layout/shell.component';

export const routes: Routes = [
  {
    path: 'login',
    loadComponent: () => import('./pages/login.component').then((m) => m.LoginComponent),
    title: 'เข้าสู่ระบบ',
  },
  {
    path: 'set-password/:token',
    loadComponent: () => import('./pages/set-password.component').then((m) => m.SetPasswordComponent),
    title: 'ตั้งรหัสผ่าน',
  },
  // หน้าพิมพ์ใบแจ้งหนี้และใบเสร็จ ใช้ฟอร์มเดียวกัน แสดงเต็มจอไม่มีเมนู
  // เพื่อพิมพ์หรือบันทึกเป็น PDF
  {
    path: 'print/invoice/:id',
    canActivate: [authGuard],
    title: 'ใบแจ้งหนี้',
    data: { kind: 'invoice' },
    loadComponent: () => import('./pages/receipt-print.component').then((m) => m.ReceiptPrintComponent),
  },
  {
    path: 'print/contract/:id',
    canActivate: [authGuard],
    title: 'ใบสั่งซื้อ',
    data: { kind: 'contract' },
    loadComponent: () => import('./pages/receipt-print.component').then((m) => m.ReceiptPrintComponent),
  },
  {
    path: 'print/receipt/:id',
    canActivate: [authGuard],
    title: 'ใบเสร็จรับเงิน',
    data: { kind: 'receipt' },
    loadComponent: () => import('./pages/receipt-print.component').then((m) => m.ReceiptPrintComponent),
  },
  {
    path: '',
    component: ShellComponent,
    canActivate: [authGuard],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
      {
        path: 'dashboard',
        data: { title: 'ภาพรวมการติดตามหนี้' },
        loadComponent: () => import('./pages/dashboard.component').then((m) => m.DashboardComponent),
      },
      {
        path: 'contracts',
        data: { title: 'สัญญาเช่า / ใบสั่งซื้อ' },
        loadComponent: () => import('./pages/contracts.component').then((m) => m.ContractsComponent),
      },
      {
        path: 'contracts/new',
        data: { title: 'สร้างสัญญาใหม่' },
        canActivate: [editorGuard],
        loadComponent: () => import('./pages/contract-form.component').then((m) => m.ContractFormComponent),
      },
      {
        path: 'contracts/:id/edit',
        data: { title: 'แก้ไขสัญญา' },
        canActivate: [editorGuard],
        loadComponent: () => import('./pages/contract-form.component').then((m) => m.ContractFormComponent),
      },
      {
        path: 'contracts/:id',
        data: { title: 'รายละเอียดสัญญา' },
        loadComponent: () => import('./pages/contract-detail.component').then((m) => m.ContractDetailComponent),
      },
      {
        path: 'invoices',
        data: { title: 'ใบแจ้งหนี้' },
        loadComponent: () => import('./pages/invoices.component').then((m) => m.InvoicesComponent),
      },
      {
        path: 'invoices/new',
        data: { title: 'บันทึกใบแจ้งหนี้' },
        canActivate: [invoiceGuard],
        loadComponent: () => import('./pages/invoice-entry.component').then((m) => m.InvoiceEntryComponent),
      },
      {
        path: 'invoices/:id',
        data: { title: 'รายละเอียดใบแจ้งหนี้' },
        loadComponent: () => import('./pages/invoice-detail.component').then((m) => m.InvoiceDetailComponent),
      },
      {
        path: 'cheques',
        data: { title: 'เช็ค / การรับชำระ' },
        loadComponent: () => import('./pages/cheques.component').then((m) => m.ChequesComponent),
      },
      {
        path: 'cheques/:id',
        data: { title: 'รายละเอียดเช็ค' },
        loadComponent: () => import('./pages/cheque-detail.component').then((m) => m.ChequeDetailComponent),
      },
      {
        path: 'payments/:id',
        data: { title: 'รายละเอียดการรับชำระ' },
        loadComponent: () => import('./pages/payment-detail.component').then((m) => m.PaymentDetailComponent),
      },
      {
        path: 'receipts',
        data: { title: 'ใบเสร็จ / ใบกำกับภาษี' },
        loadComponent: () => import('./pages/receipts.component').then((m) => m.ReceiptsComponent),
      },
      {
        path: 'receipts/:id',
        data: { title: 'รายละเอียดใบเสร็จ' },
        loadComponent: () => import('./pages/receipt-detail.component').then((m) => m.ReceiptDetailComponent),
      },
      {
        path: 'hospitals',
        data: { title: 'โรงพยาบาล' },
        loadComponent: () => import('./pages/hospitals.component').then((m) => m.HospitalsComponent),
      },
      {
        path: 'reports',
        data: { title: 'รายงานสรุปหนี้' },
        loadComponent: () => import('./pages/reports.component').then((m) => m.ReportsComponent),
      },
      {
        path: 'invoice-report',
        data: { title: 'รายงานใบแจ้งหนี้' },
        loadComponent: () => import('./pages/invoice-report.component').then((m) => m.InvoiceReportComponent),
      },
      {
        path: 'categories',
        data: { title: 'หมวดหมู่สินค้า' },
        loadComponent: () => import('./pages/categories.component').then((m) => m.CategoriesComponent),
      },
      {
        path: 'payment-chart',
        data: { title: 'กราฟการจ่ายเงิน' },
        loadComponent: () => import('./pages/payment-chart.component').then((m) => m.PaymentChartComponent),
      },
      {
        path: 'users',
        data: { title: 'ผู้ใช้งาน' },
        canActivate: [adminGuard],
        loadComponent: () => import('./pages/users.component').then((m) => m.UsersComponent),
      },
      {
        path: 'audit',
        data: { title: 'บันทึกการใช้งาน' },
        canActivate: [auditGuard],
        loadComponent: () => import('./pages/audit.component').then((m) => m.AuditComponent),
      },
    ],
  },
  { path: '**', redirectTo: 'dashboard' },
];

import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, ApiError } from '../lib/errors.js';
import { clampLimit, dateStr, isoDate, nonNegativeMoney, parse, positiveMoney } from '../lib/validate.js';
import { assertRepAccess, authorize } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { todayIso } from '../lib/dates.js';

const round2 = (v) => Math.round(Number(v) * 100) / 100;
const round4 = (v) => Math.round(Number(v) * 10000) / 10000;

const createSchema = z.object({
  contractId: z.string().uuid().optional().nullable(),
  hospitalId: z.string().uuid().optional().nullable(),
  periodId: z.string().uuid().optional().nullable(),
  invoiceNo: z.string().trim().max(60).optional().nullable(),
  issueDate: dateStr.optional().nullable(),
  amount: nonNegativeMoney.optional().nullable(),
  totalAmount: nonNegativeMoney.optional().nullable(),
  vatRate: z.number().min(0).max(100).optional().nullable(),
  whtRate: z.number().min(0).max(100).optional().nullable(),
  usageQty: z.number().nonnegative().max(10_000_000).optional().nullable(),
  description: z.string().max(2000).optional().nullable(),
  categoryCode: z.string().max(40).optional().nullable(),
  periodLabel: z.string().max(60).optional().nullable(),
  sellerId: z.string().uuid().optional().nullable(),
  paymentTermDays: z.number().int().min(0).max(365).optional().nullable(),
  note: z.string().optional().nullable(),
  // ข้อมูลที่ Access มีเป็นข้อความ เก็บไว้ตามที่พิมพ์
  contractName: z.string().max(500).optional().nullable(),
  sellerName: z.string().max(200).optional().nullable(),
  statusText: z.string().max(1000).optional().nullable(),
  whtFlag: z.boolean().optional().nullable(),
});

const updateSchema = z.object({
  note: z.string().optional().nullable(),
  usageQty: z.number().nonnegative().max(10_000_000).optional(),
  issueDate: dateStr.optional().nullable(),
  contractName: z.string().max(500).optional().nullable(),
  sellerName: z.string().max(200).optional().nullable(),
  statusText: z.string().max(1000).optional().nullable(),
  whtFlag: z.boolean().optional(),
  // เลขที่ใบแจ้งหนี้แก้ไม่ได้ รับไว้เพื่อแจ้งเตือนเมื่อมีคนส่งเลขใหม่มา
  invoiceNo: z.string().optional(),
  hospitalId: z.string().uuid().optional(),
  description: z.string().max(2000).optional().nullable(),
  categoryCode: z.string().max(40).optional().nullable(),
  periodLabel: z.string().max(60).optional().nullable(),
  sellerId: z.string().uuid().optional().nullable(),
  paymentTermDays: z.number().int().min(0).max(365).optional().nullable(),
  amount: nonNegativeMoney.optional(),
  totalAmount: nonNegativeMoney.optional(),
  vatRate: z.number().min(0).max(100).optional(),
  whtRate: z.number().min(0).max(100).optional(),
  // ผูกหรือย้ายไปสัญญาอื่นภายหลัง ส่ง null เพื่อถอดออกจากสัญญา
  contractId: z.string().uuid().optional().nullable(),
  periodId: z.string().uuid().optional().nullable(),
});

const paymentSchema = z.object({
  paidOn: dateStr.optional().nullable(),
  method: z.enum(['TRANSFER', 'CASH', 'OTHER']).optional().nullable(),
  amount: positiveMoney,
  reference: z.string().max(200).optional().nullable(),
  note: z.string().max(1000).optional().nullable(),
});

const deliverySchema = z.object({
  deliveredOn: dateStr,
  method: z.enum(['COURIER_TO_REP', 'COURIER_TO_HOSPITAL', 'HAND_TO_REP', 'HAND_TO_HOSPITAL', 'EMAIL', 'POST']),
  status: z.enum(['IN_TRANSIT', 'DELIVERED', 'ACKNOWLEDGED', 'RETURNED']).default('DELIVERED'),
  recipientType: z.enum(['REP', 'HOSPITAL', 'OTHER']).default('REP'),
  recipientName: z.string().optional().nullable(),
  courierName: z.string().optional().nullable(),
  trackingNo: z.string().optional().nullable(),
  note: z.string().optional().nullable(),
});

const mapInvoice = (v) => ({
  id: v.id,
  invoiceNo: v.invoice_no,
  hospitalId: v.hospital_id,
  hospitalName: v.hospital_name,
  hospitalCode: v.hospital_code,
  contractId: v.contract_id,
  contractNo: v.contract_no,
  periodId: v.period_id,
  periodNo: v.period_no,
  periodStart: v.period_start,
  periodEnd: v.period_end,
  issueDate: v.issue_date,
  dueDate: v.due_date,
  amount: v.amount,
  vatAmount: v.vat_amount,
  totalAmount: v.total_amount,
  usageQty: v.usage_qty,
  pricingMode: v.pricing_mode,
  status: v.status,
  paymentState: v.payment_state,
  outstandingAmount: v.outstanding_amount,
  unallocatedAmount: v.unallocated_amount,
  chequeReceivedAmount: v.cheque_received_amount,
  // ยอดที่ได้รับจริงแล้ว นับเช็คที่เงินเข้าแล้ว เงินโอน เงินสด และหัก ณ ที่จ่าย
  clearedAmount: v.cleared_amount,
  daysOverdue: Number(v.days_overdue || 0),
  lastDeliveredOn: v.last_delivered_on,
  deliveryCount: Number(v.delivery_count || 0),
  attachmentCount: Number(v.attachment_count || 0),
  repId: v.rep_id,
  repName: v.rep_name,
  note: v.note,
  description: v.description,
  categoryCode: v.category_code,
  categoryName: v.category_name,
  periodLabel: v.period_label,
  sellerId: v.seller_id,
  sellerName: v.seller_name,
  vatRate: v.vat_rate,
  whtRate: Number(v.wht_rate || 0),
  whtAmount: Number(v.wht_amount || 0),
  otherPaidAmount: Number(v.other_paid_amount || 0),
  lastPaidOn: v.last_paid_on,
  contractTitle: v.contract_title,
  whtFlag: !!v.wht_flag,
  contractNameText: v.contract_name_text,
  statusText: v.status_text,
  paymentTermDays: v.payment_term_days,
});

// ส่วนหน้าของเลขที่ใบแจ้งหนี้ตามเดือนของวันที่ เช่น GD-IV69-12/
// ปีเป็น พ.ศ. สองหลัก ลำดับรันใหม่ทุกเดือน
function invoicePrefix(issueDate) {
  const year = Number(String(issueDate).slice(0, 4));
  const month = String(issueDate).slice(5, 7);
  return `GD-IV${String((year + 543) % 100).padStart(2, '0')}-${month}/`;
}

// ลำดับสูงสุดที่ใช้ไปแล้วของเดือนนั้น
async function lastInvoiceSeq(client, prefix) {
  const { rows } = await client.query(
    `SELECT COALESCE(MAX(substring(invoice_no FROM length($1::text) + 1)::int), 0) AS n
       FROM invoices
      WHERE starts_with(invoice_no, $1::text) AND substring(invoice_no FROM length($1::text) + 1) ~ '^[0-9]{1,6}$'`,
    [prefix],
  );
  return Number(rows[0].n);
}

// เลขที่ใบแจ้งหนี้แบบเดียวกับ Access เช่น GD-IV69-12/004
async function nextInvoiceNo(client, issueDate) {
  const prefix = invoicePrefix(issueDate);
  // ล็อกเลขของเดือนนั้นไว้ กันสองคนได้เลขเดียวกันพร้อมกัน
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [prefix]);
  return `${prefix}${String((await lastInvoiceSeq(client, prefix)) + 1).padStart(3, '0')}`;
}

// หมวดหมู่ต้องมีอยู่และยังเปิดใช้งาน
async function assertActiveCategory(client, code) {
  if (!code) return;
  const { rows } = await client.query('SELECT is_active FROM product_categories WHERE code = $1', [code]);
  if (!rows.length) throw ApiError.badRequest(`ไม่พบหมวดหมู่ ${code}`);
  if (!rows[0].is_active) throw ApiError.badRequest(`หมวดหมู่ ${code} ถูกปิดใช้งานแล้ว`);
}

// คำนวณยอดก่อน VAT VAT และยอดรวม ถ้ากรอกยอดรวมมา จะถอด VAT ออกให้ยอดรวมตรงตามที่กรอก
function computeMoney({ amount, totalAmount, vatRate, whtRate }) {
  let net;
  let vat;
  let total;
  // ยอดก่อน VAT และ VAT ใช้ทศนิยม 4 ตำแหน่งเหมือน Access ยอดรวมใช้ 2 ตำแหน่ง
  // VAT คิดจากยอดรวมลบยอดก่อน VAT สองยอดนี้บวกกันจึงเท่ายอดรวมพอดีเสมอ
  if (totalAmount !== undefined && totalAmount !== null && (amount === undefined || amount === null)) {
    total = round2(totalAmount);
    net = round4((total * 100) / (100 + vatRate));
  } else {
    net = round4(amount);
    total = round2((net * (100 + vatRate)) / 100);
  }
  vat = round4(total - net);
  const wht = round2((net * (whtRate || 0)) / 100);
  return { amount: net, vat, total, wht };
}

// คำนวณวันครบกำหนดใหม่ จากวันที่โรงพยาบาลได้รับใบแจ้งหนี้ครั้งแรก บวกเครดิตเทอม
// ใบที่ไม่มีสัญญาใช้เครดิตเทอมของใบนั้น ถ้าไม่ได้กรอกใช้ 30 วัน
async function syncDueDate(client, invoiceId) {
  await client.query(
    `UPDATE invoices i SET due_date = (
        SELECT MIN(d.delivered_on) FROM invoice_deliveries d
         WHERE d.invoice_id = i.id AND d.status IN ('DELIVERED', 'ACKNOWLEDGED')
      ) + COALESCE((SELECT c.payment_term_days FROM contracts c WHERE c.id = i.contract_id), i.payment_term_days, 30)
      WHERE i.id = $1`,
    [invoiceId],
  );
}

// สร้างใบแจ้งหนี้ 1 ใบ ใช้ทั้งการออกทีละใบและการบันทึกหลายใบพร้อมกัน
async function createInvoice(client, b, userId) {
  let contract = null;
  if (b.contractId) {
    const { rows } = await client.query('SELECT * FROM contracts WHERE id = $1', [b.contractId]);
    contract = rows[0];
    if (!contract) throw ApiError.notFound('ไม่พบสัญญา');
    if (contract.status === 'CANCELLED') throw ApiError.conflict('สัญญานี้ถูกยกเลิกแล้ว ออกใบแจ้งหนี้ไม่ได้');
    if (b.hospitalId && contract.hospital_id && b.hospitalId !== contract.hospital_id) {
      throw ApiError.badRequest('สัญญาที่เลือกเป็นของลูกค้ารายอื่น');
    }
  }
  const hospitalId = contract?.hospital_id ?? b.hospitalId;
  if (!hospitalId) throw ApiError.badRequest('กรุณาเลือกลูกค้า');
  if (!contract?.hospital_id) {
    const h = await client.query('SELECT 1 FROM hospitals WHERE id = $1', [hospitalId]);
    if (!h.rowCount) throw ApiError.notFound('ไม่พบลูกค้า');
  }
  if (!contract && b.periodId) throw ApiError.badRequest('ต้องเลือกสัญญาก่อนจึงจะเลือกงวดได้');

  let period = null;
  if (b.periodId) {
    const pr = await client.query('SELECT * FROM contract_periods WHERE id = $1 AND contract_id = $2', [
      b.periodId,
      b.contractId,
    ]);
    period = pr.rows[0];
    if (!period) throw ApiError.badRequest('ไม่พบงวดในสัญญานี้');
    const exist = await client.query(
      `SELECT invoice_no FROM invoices WHERE period_id = $1 AND status <> 'CANCELLED'`,
      [b.periodId],
    );
    if (exist.rowCount) throw ApiError.conflict(`งวดนี้ถูกออกใบแจ้งหนี้แล้ว (${exist.rows[0].invoice_no})`);
  }

  const vatRate = b.vatRate ?? (contract ? Number(contract.vat_rate) : 7);
  let amount = b.amount;
  const hasTotal = b.totalAmount !== undefined && b.totalAmount !== null;
  if ((amount === undefined || amount === null) && !hasTotal) {
    if (contract?.pricing_mode === 'PAY_PER_USE') {
      if (b.usageQty === undefined || b.usageQty === null) {
        throw ApiError.badRequest('สัญญาแบบจ่ายตามใช้ต้องระบุจำนวนหน่วยหรือยอดเงิน');
      }
      amount = round2(b.usageQty * Number(contract.unit_price));
    } else {
      amount = period?.expected_amount ?? contract?.period_amount ?? null;
    }
    if (amount === null || amount === undefined) throw ApiError.badRequest('กรุณากรอกยอดเงิน');
  }
  const money = computeMoney({ amount, totalAmount: b.totalAmount, vatRate, whtRate: b.whtRate });
  if (!(money.total > 0)) throw ApiError.badRequest('ยอดใบแจ้งหนี้ต้องมากกว่า 0');

  const categoryCode = b.categoryCode || contract?.category_code || null;
  if (b.categoryCode) await assertActiveCategory(client, b.categoryCode);
  // ระบบรันเลขให้ทุกใบตามเดือนของวันที่ ใบที่ไม่มีวันที่ใช้เดือนของวันนี้
  const invoiceNo = await nextInvoiceNo(client, b.issueDate || todayIso());
  const whtFlag = b.whtFlag ?? (b.whtRate ?? 0) > 0;

  // ยังไม่มีวันครบกำหนดจนกว่าโรงพยาบาลจะได้รับใบแจ้งหนี้
  const ins = await client.query(
    `INSERT INTO invoices (invoice_no, hospital_id, contract_id, period_id, issue_date, due_date,
                           amount, vat_amount, total_amount, usage_qty, status, note, created_by,
                           description, category_code, period_label, seller_id, vat_rate, wht_rate, wht_amount,
                           payment_term_days, wht_flag, contract_name, seller_name, status_text)
     VALUES ($1,$2,$3,$4,$5,NULL,$6,$7,$8,$9,'ISSUED',$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23) RETURNING *`,
    [invoiceNo, hospitalId, contract?.id ?? null, b.periodId || null, b.issueDate ?? null,
     money.amount, money.vat, money.total, b.usageQty ?? null, b.note ?? null, userId,
     b.description ?? null, categoryCode, b.periodLabel ?? null, b.sellerId ?? null, vatRate,
     b.whtRate ?? 0, money.wht, contract ? null : (b.paymentTermDays ?? null),
     whtFlag, b.contractName ?? null, b.sellerName ?? null, b.statusText ?? null],
  );
  return ins.rows[0];
}

// ผูกใบแจ้งหนี้เข้ากับสัญญาและงวด หรือย้าย หรือถอดออก คืนค่าว่ามีการเปลี่ยนหรือไม่
// สัญญาต้องเป็นของลูกค้าเดียวกัน งวดต้องยังไม่มีใบแจ้งหนี้ใบอื่น
async function applyContractLink(client, inv, b, set) {
  if (b.contractId === undefined && b.periodId === undefined) return false;
  const contractId = b.contractId !== undefined ? b.contractId : inv.contract_id;
  // เปลี่ยนสัญญาแล้วงวดเดิมใช้ไม่ได้ ถ้าไม่ได้ระบุงวดใหม่ให้ล้างออก
  let periodId = b.periodId !== undefined ? b.periodId : contractId === inv.contract_id ? inv.period_id : null;
  if (!contractId) periodId = null;
  if (contractId === inv.contract_id && periodId === inv.period_id) return false;

  if (contractId && contractId !== inv.contract_id) {
    const { rows } = await client.query('SELECT hospital_id, status, category_code FROM contracts WHERE id = $1', [contractId]);
    const contract = rows[0];
    if (!contract) throw ApiError.notFound('ไม่พบสัญญา');
    if (contract.status === 'CANCELLED') throw ApiError.conflict('สัญญานี้ถูกยกเลิกแล้ว ผูกใบแจ้งหนี้ไม่ได้');
    const hospitalId = b.hospitalId ?? inv.hospital_id;
    if (contract.hospital_id && contract.hospital_id !== hospitalId) {
      throw ApiError.badRequest('สัญญาที่เลือกเป็นของลูกค้ารายอื่น');
    }
    // ใบที่ยังไม่มีหมวดหมู่ ใช้หมวดหมู่ของสัญญา
    if (!inv.category_code && b.categoryCode === undefined && contract.category_code) set('category_code', contract.category_code);
  }
  if (periodId) {
    const pr = await client.query('SELECT 1 FROM contract_periods WHERE id = $1 AND contract_id = $2', [periodId, contractId]);
    if (!pr.rowCount) throw ApiError.badRequest('ไม่พบงวดในสัญญานี้');
    const exist = await client.query(
      `SELECT invoice_no FROM invoices WHERE period_id = $1 AND status <> 'CANCELLED' AND id <> $2`,
      [periodId, inv.id],
    );
    if (exist.rowCount) throw ApiError.conflict(`งวดนี้มีใบแจ้งหนี้แล้ว (${exist.rows[0].invoice_no})`);
  }
  set('contract_id', contractId);
  set('period_id', periodId);
  return true;
}

// แปลงข้อผิดพลาดของแถวใดแถวหนึ่ง ให้บอกว่าเป็นแถวที่เท่าไร
function rowError(err, index, invoiceNo) {
  const prefix = `แถวที่ ${index + 1}: `;
  if (err instanceof ApiError) return new ApiError(err.status, err.code, prefix + err.message, err.details);
  if (err?.code === '23505') return ApiError.conflict(`${prefix}เลขที่ใบแจ้งหนี้ ${invoiceNo || ''} มีอยู่แล้ว`);
  if (err?.code === '23503') return ApiError.badRequest(`${prefix}ข้อมูลที่อ้างถึงไม่มีอยู่ในระบบ`);
  return err;
}

export default function invoiceRoutes(db) {
  const router = Router();

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const params = [];
      const where = ["v.status <> 'CANCELLED'"];
      if (req.user.role === 'REP') {
        params.push(req.user.id);
        where.push(`h.rep_id = $${params.length}`);
      } else if (req.query.rep_id) {
        params.push(req.query.rep_id);
        where.push(`h.rep_id = $${params.length}`);
      }
      if (req.query.hospital_id) {
        params.push(req.query.hospital_id);
        where.push(`v.hospital_id = $${params.length}`);
      }
      if (req.query.contract_id) {
        params.push(req.query.contract_id);
        where.push(`v.contract_id = $${params.length}`);
      }
      if (req.query.region_id) {
        params.push(Number(req.query.region_id));
        where.push(`h.region_id = $${params.length}`);
      }
      if (req.query.state) {
        params.push(req.query.state);
        where.push(`v.payment_state = $${params.length}`);
      }
      if (req.query.category) {
        params.push(req.query.category);
        where.push(`v.category_code = $${params.length}`);
      }
      // ค้างชำระ คือยังมียอดคงค้าง ไม่ว่าจะส่งแล้วหรือยัง
      if (req.query.outstanding === 'true') where.push('v.outstanding_amount > 0');
      if (req.query.search) {
        params.push(`%${req.query.search}%`);
        // ค้นได้ทั้งเลขใบแจ้งหนี้ เลข PO หรือสัญญา และเลขใบเสร็จที่ออกให้ใบนั้น
        const p = `$${params.length}`;
        where.push(`(v.invoice_no ILIKE ${p} OR h.name ILIKE ${p} OR v.description ILIKE ${p}
          OR v.contract_no ILIKE ${p} OR v.contract_name_text ILIKE ${p}
          OR EXISTS (SELECT 1 FROM receipt_items ri JOIN receipts r ON r.id = ri.receipt_id
                      WHERE ri.invoice_id = v.id AND r.receipt_no ILIKE ${p}))`);
      }
      if (req.query.date_from) {
        params.push(req.query.date_from);
        where.push(`v.issue_date >= $${params.length}`);
      }
      if (req.query.date_to) {
        params.push(req.query.date_to);
        where.push(`v.issue_date <= $${params.length}`);
      }

      // ส่งทีละหน้า เมื่อขอด้วย page_size จะได้จำนวนทั้งหมดกลับไปด้วย ข้อมูลมากแค่ไหนก็ดูได้ครบ
      // ถ้าไม่ส่ง page_size ใช้แบบเดิม คือส่งรายการล่าสุดไม่เกิน 1000 ใบ
      if (req.query.page_size) {
        const pageSize = clampLimit(req.query.page_size, 10, 200);
        const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
        const filterSql = `FROM v_invoice_receivable v JOIN hospitals h ON h.id = v.hospital_id WHERE ${where.join(' AND ')}`;
        const [list, count] = await Promise.all([
          db.query(
            `SELECT v.* ${filterSql}
              ORDER BY v.issue_date DESC NULLS LAST, v.invoice_no DESC
              LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
            params,
          ),
          db.query(`SELECT count(*)::int AS n ${filterSql}`, params),
        ]);
        return res.json({ rows: list.rows.map(mapInvoice), total: count.rows[0].n, page, pageSize });
      }

      const { rows } = await db.query(
        `SELECT v.* FROM v_invoice_receivable v
           JOIN hospitals h ON h.id = v.hospital_id
          WHERE ${where.join(' AND ')}
          ORDER BY v.issue_date DESC NULLS LAST, v.invoice_no DESC
          LIMIT 1000`,
        params,
      );
      res.json(rows.map(mapInvoice));
    }),
  );

  /** เลขที่ถัดไปของแต่ละเดือน ใช้เตือนเมื่อพิมพ์เลขเองข้ามลำดับ */
  router.get(
    '/next-numbers',
    authorize('ADMIN', 'ACCOUNTING', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const dates = String(req.query.dates || '').split(',').filter((d) => isoDate.test(d)).slice(0, 50);
      const prefixes = [...new Set(dates.map(invoicePrefix))];
      const out = [];
      for (const prefix of prefixes) {
        const last = await lastInvoiceSeq(db, prefix);
        out.push({ prefix, lastSeq: last, next: `${prefix}${String(last + 1).padStart(3, '0')}` });
      }
      res.json(out);
    }),
  );

  /** รายการรับชำระแบบโอนและเงินสดของทุกใบ ใช้ในหน้าเช็คและการรับชำระ */
  router.get(
    '/payments',
    asyncHandler(async (req, res) => {
      const params = [];
      const where = ["i.status <> 'CANCELLED'"];
      if (req.user.role === 'REP') {
        params.push(req.user.id);
        where.push(`h.rep_id = $${params.length}`);
      } else if (req.query.rep_id) {
        params.push(req.query.rep_id);
        where.push(`h.rep_id = $${params.length}`);
      }
      if (req.query.hospital_id) {
        params.push(req.query.hospital_id);
        where.push(`i.hospital_id = $${params.length}`);
      }
      if (req.query.method) {
        params.push(req.query.method);
        where.push(`p.method::text = $${params.length}`);
      }
      if (req.query.date_from) {
        params.push(req.query.date_from);
        where.push(`p.paid_on >= $${params.length}`);
      }
      if (req.query.date_to) {
        params.push(req.query.date_to);
        where.push(`p.paid_on <= $${params.length}`);
      }
      const { rows } = await db.query(
        `SELECT p.*, i.invoice_no, i.hospital_id, h.name AS hospital_name,
                u.full_name AS rep_name, rb.full_name AS recorded_by_name,
                (SELECT count(*) FROM attachments a WHERE a.entity_type = 'PAYMENT' AND a.entity_id = p.id)::int AS slip_count
           FROM invoice_payments p
           JOIN invoices i ON i.id = p.invoice_id
           JOIN hospitals h ON h.id = i.hospital_id
           LEFT JOIN users u ON u.id = h.rep_id
           LEFT JOIN users rb ON rb.id = p.recorded_by
          WHERE ${where.join(' AND ')}
          ORDER BY p.paid_on DESC NULLS LAST, p.created_at DESC
          LIMIT ${clampLimit(req.query.limit, 1000)}`,
        params,
      );
      res.json(
        rows.map((p) => ({
          id: p.id,
          invoiceId: p.invoice_id,
          invoiceNo: p.invoice_no,
          hospitalId: p.hospital_id,
          hospitalName: p.hospital_name,
          repName: p.rep_name,
          paidOn: p.paid_on,
          method: p.method,
          amount: p.amount,
          reference: p.reference,
          note: p.note,
          recordedByName: p.recorded_by_name,
          slipCount: p.slip_count,
          createdAt: p.created_at,
        })),
      );
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      await assertRepAccess(db, req.user, 'INVOICE', req.params.id);
      const { rows } = await db.query('SELECT * FROM v_invoice_receivable WHERE id = $1', [req.params.id]);
      const inv = rows[0];
      if (!inv) throw ApiError.notFound('ไม่พบใบแจ้งหนี้');

      const [deliveries, cheques, attachments, payments, receipts] = await Promise.all([
        db.query(
          `SELECT d.*, u.full_name AS recorded_by_name
             FROM invoice_deliveries d LEFT JOIN users u ON u.id = d.recorded_by
            WHERE d.invoice_id = $1 ORDER BY d.delivered_on DESC, d.created_at DESC`,
          [req.params.id],
        ),
        db.query(
          `SELECT ch.*, a.amount AS allocated_amount, u.full_name AS received_by_name
             FROM cheque_allocations a
             JOIN cheques ch ON ch.id = a.cheque_id
             LEFT JOIN users u ON u.id = ch.received_by
            WHERE a.invoice_id = $1 ORDER BY ch.received_date`,
          [req.params.id],
        ),
        db.query(
          `SELECT a.id, a.file_name, a.mime_type, a.size_bytes, a.created_at, u.full_name AS uploaded_by_name
             FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by
            WHERE a.entity_type = 'INVOICE' AND a.entity_id = $1 ORDER BY a.created_at`,
          [req.params.id],
        ),
        db.query(
          `SELECT p.*, u.full_name AS recorded_by_name,
                  COALESCE((SELECT json_agg(json_build_object('id', a.id, 'fileName', a.file_name, 'mimeType', a.mime_type,
                                                              'sizeBytes', a.size_bytes, 'createdAt', a.created_at)
                                            ORDER BY a.created_at)
                              FROM attachments a WHERE a.entity_type = 'PAYMENT' AND a.entity_id = p.id), '[]') AS files
             FROM invoice_payments p LEFT JOIN users u ON u.id = p.recorded_by
            WHERE p.invoice_id = $1 ORDER BY p.paid_on NULLS FIRST, p.created_at`,
          [req.params.id],
        ),
        // ใบเสร็จที่ออกให้ใบนี้ รวมใบที่ยกเลิกแล้ว
        db.query(
          `SELECT r.id, r.receipt_no, r.receipt_type, r.issue_date, r.total_amount, r.status
             FROM receipt_items ri JOIN receipts r ON r.id = ri.receipt_id
            WHERE ri.invoice_id = $1 ORDER BY r.created_at DESC`,
          [req.params.id],
        ),
      ]);

      res.json({
        ...mapInvoice(inv),
        payments: payments.rows.map((p) => ({
          id: p.id,
          paidOn: p.paid_on,
          method: p.method,
          amount: p.amount,
          reference: p.reference,
          note: p.note,
          recordedByName: p.recorded_by_name,
          createdAt: p.created_at,
          files: p.files,
        })),
        deliveries: deliveries.rows.map((d) => ({
          id: d.id,
          deliveredOn: d.delivered_on,
          method: d.method,
          status: d.status,
          recipientType: d.recipient_type,
          recipientName: d.recipient_name,
          courierName: d.courier_name,
          trackingNo: d.tracking_no,
          note: d.note,
          recordedByName: d.recorded_by_name,
          createdAt: d.created_at,
        })),
        cheques: cheques.rows.map((c) => ({
          id: c.id,
          chequeNo: c.cheque_no,
          bankName: c.bank_name,
          amount: c.amount,
          allocatedAmount: c.allocated_amount,
          receivedDate: c.received_date,
          status: c.status,
          receivedByName: c.received_by_name,
        })),
        receipts: receipts.rows.map((r) => ({
          id: r.id,
          receiptNo: r.receipt_no,
          receiptType: r.receipt_type,
          issueDate: r.issue_date,
          totalAmount: r.total_amount,
          status: r.status,
        })),
        attachments: attachments.rows.map((a) => ({
          id: a.id,
          fileName: a.file_name,
          mimeType: a.mime_type,
          sizeBytes: Number(a.size_bytes),
          uploadedByName: a.uploaded_by_name,
          createdAt: a.created_at,
        })),
      });
    }),
  );

  /** ออกใบแจ้งหนี้ 1 ใบ มีสัญญาหรือไม่มีก็ได้ */
  router.post(
    '/',
    authorize('ADMIN', 'ACCOUNTING', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const b = parse(createSchema, req.body);
      const created = await db.tx((client) => createInvoice(client, b, req.user.id));

      await audit(db, req, {
        action: 'CREATE',
        entityType: 'INVOICE',
        entityId: created.id,
        payload: { invoiceNo: created.invoice_no, total: created.total_amount, periodId: created.period_id },
      });
      res.status(201).json({ id: created.id, invoiceNo: created.invoice_no, totalAmount: created.total_amount });
    }),
  );

  /** บันทึกใบแจ้งหนี้หลายใบพร้อมกัน แบบกรอกเป็นตารางใน Access ถ้ามีแถวผิดจะไม่บันทึกเลยสักแถว */
  router.post(
    '/bulk',
    authorize('ADMIN', 'ACCOUNTING', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const { rows: input } = parse(
        z.object({ rows: z.array(z.unknown()).min(1, 'ไม่มีรายการที่จะบันทึก').max(200, 'บันทึกได้ครั้งละไม่เกิน 200 รายการ') }),
        req.body,
      );
      const parsed = input.map((row, index) => {
        try {
          return parse(createSchema, row);
        } catch (err) {
          throw rowError(err, index);
        }
      });

      const created = await db.tx(async (client) => {
        const out = [];
        for (const [index, b] of parsed.entries()) {
          try {
            out.push(await createInvoice(client, b, req.user.id));
          } catch (err) {
            throw rowError(err, index, b.invoiceNo);
          }
        }
        return out;
      });

      for (const c of created) {
        await audit(db, req, {
          action: 'CREATE',
          entityType: 'INVOICE',
          entityId: c.id,
          payload: { invoiceNo: c.invoice_no, total: c.total_amount, bulk: true },
        });
      }
      res.status(201).json(created.map((c) => ({ id: c.id, invoiceNo: c.invoice_no, totalAmount: c.total_amount })));
    }),
  );

  router.patch(
    '/:id',
    authorize('ADMIN', 'ACCOUNTING', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const parsed = parse(updateSchema, req.body);
      // เก็บเฉพาะช่องที่ส่งมาจริง
      const sent = req.body && typeof req.body === 'object' ? req.body : {};
      const b = Object.fromEntries(Object.entries(parsed).filter(([key]) => Object.hasOwn(sent, key)));
      if (!Object.keys(b).length) throw ApiError.badRequest('ไม่มีข้อมูลที่จะแก้ไข');

      const result = await db.tx(async (client) => {
        // ล็อกใบแจ้งหนี้ไว้ระหว่างแก้ ไม่ให้มีการตัดชำระแทรกเข้ามาพร้อมกัน
        const { rows } = await client.query(
          `SELECT i.*, c.pricing_mode, c.unit_price, c.vat_rate AS contract_vat_rate,
                  (SELECT COALESCE(SUM(amount), 0) FROM cheque_allocations a WHERE a.invoice_id = i.id) AS allocated,
                  (SELECT COALESCE(SUM(amount), 0) FROM invoice_payments p WHERE p.invoice_id = i.id) AS other_paid
             FROM invoices i LEFT JOIN contracts c ON c.id = i.contract_id
            WHERE i.id = $1 FOR UPDATE OF i`,
          [req.params.id],
        );
        const inv = rows[0];
        if (!inv) throw ApiError.notFound('ไม่พบใบแจ้งหนี้');
        if (inv.status === 'CANCELLED') throw ApiError.conflict('ใบแจ้งหนี้นี้ถูกยกเลิกแล้ว แก้ไขไม่ได้');
        if (b.invoiceNo !== undefined && b.invoiceNo !== inv.invoice_no) {
          throw ApiError.badRequest('เลขที่ใบแจ้งหนี้แก้ไขไม่ได้');
        }
        const received = Number(inv.allocated) + Number(inv.other_paid);

        const sets = [];
        const params = [];
        const set = (col, value) => {
          params.push(value);
          sets.push(`${col} = $${params.length}`);
        };

        if (b.categoryCode && b.categoryCode !== inv.category_code) await assertActiveCategory(client, b.categoryCode);
        const simple = {
          note: 'note', description: 'description', categoryCode: 'category_code', periodLabel: 'period_label',
          sellerId: 'seller_id', issueDate: 'issue_date',
          contractName: 'contract_name', sellerName: 'seller_name', statusText: 'status_text', whtFlag: 'wht_flag',
        };
        for (const [key, col] of Object.entries(simple)) {
          if (b[key] !== undefined) set(col, b[key] === '' ? null : b[key]);
        }

        // สัญญาหลังแก้ ถ้าไม่ได้ส่งมาใช้ของเดิม
        const nextContractId = b.contractId !== undefined ? b.contractId : inv.contract_id;
        const linkChanged = await applyContractLink(client, inv, b, set);

        if (b.hospitalId !== undefined && b.hospitalId !== inv.hospital_id) {
          if (nextContractId) throw ApiError.badRequest('ใบแจ้งหนี้ที่มีสัญญา เปลี่ยนลูกค้าไม่ได้');
          if (received > 0) throw ApiError.conflict('ใบแจ้งหนี้นี้มีการรับชำระแล้ว เปลี่ยนลูกค้าไม่ได้');
          set('hospital_id', b.hospitalId);
        }
        if (b.paymentTermDays !== undefined) {
          if (nextContractId) throw ApiError.badRequest('เครดิตเทอมของใบที่มีสัญญา ให้แก้ที่สัญญา');
          set('payment_term_days', b.paymentTermDays);
        }

        // แก้ยอดเงิน ต้องคำนวณยอดก่อน VAT VAT ยอดรวม และหัก ณ ที่จ่ายใหม่ให้ตรงกันเสมอ
        let money = null;
        const moneyKeys = ['usageQty', 'amount', 'totalAmount', 'vatRate'];
        const changesBase = moneyKeys.some((k) => b[k] !== undefined);
        if (changesBase || b.whtRate !== undefined) {
          if (changesBase && received > 0) {
            throw ApiError.conflict('ใบแจ้งหนี้นี้มีการรับชำระแล้ว แก้ยอดเงินไม่ได้');
          }
          const vatRate = b.vatRate ?? Number(inv.vat_rate ?? inv.contract_vat_rate ?? 7);
          let amount = Number(inv.amount);
          let totalAmount = null;
          if (b.usageQty !== undefined) {
            if (inv.pricing_mode !== 'PAY_PER_USE') {
              throw ApiError.badRequest('แก้จำนวนที่ใช้ได้เฉพาะสัญญาแบบจ่ายตามใช้');
            }
            amount = round2(Number(inv.unit_price) * b.usageQty);
            set('usage_qty', b.usageQty);
          } else if (b.amount !== undefined) {
            amount = b.amount;
          } else if (b.totalAmount !== undefined) {
            amount = null;
            totalAmount = b.totalAmount;
          }
          const whtRate = b.whtRate ?? Number(inv.wht_rate || 0);
          money = computeMoney({ amount, totalAmount, vatRate, whtRate });
          if (!(money.total > 0)) throw ApiError.badRequest('ยอดใบแจ้งหนี้ต้องมากกว่า 0');
          if (received + money.wht > money.total + 0.01) {
            throw ApiError.conflict('ยอดหัก ณ ที่จ่ายรวมกับยอดที่รับชำระแล้ว เกินยอดใบแจ้งหนี้');
          }
          set('amount', money.amount);
          set('vat_amount', money.vat);
          set('total_amount', money.total);
          set('vat_rate', vatRate);
          set('wht_rate', whtRate);
          // แก้อัตราหัก ณ ที่จ่ายแล้ว ให้ช่องติ๊กตรงกับอัตรา ยกเว้นส่งช่องติ๊กมาเอง
          if (b.whtRate !== undefined && b.whtFlag === undefined) set('wht_flag', whtRate > 0);
          set('wht_amount', money.wht);
        }

        params.push(req.params.id);
        // ค่าที่ส่งมาเหมือนเดิมทั้งหมด ไม่ต้องแก้อะไร
        if (sets.length) await client.query(`UPDATE invoices SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
        // เปลี่ยนสัญญาแล้วเครดิตเทอมอาจเปลี่ยน ต้องคำนวณวันครบกำหนดใหม่
        if (b.paymentTermDays !== undefined || linkChanged) await syncDueDate(client, req.params.id);
        return {
          before: {
            contractId: inv.contract_id, periodId: inv.period_id,
            invoiceNo: inv.invoice_no, note: inv.note, usageQty: inv.usage_qty, description: inv.description,
            categoryCode: inv.category_code, sellerId: inv.seller_id, issueDate: inv.issue_date,
            amount: Number(inv.amount), vat: Number(inv.vat_amount), total: Number(inv.total_amount),
            wht: Number(inv.wht_amount),
          },
          after: { ...b, ...(money ?? {}) },
          invoiceNo: inv.invoice_no,
        };
      });

      await audit(db, req, { action: 'UPDATE', entityType: 'INVOICE', entityId: req.params.id, payload: result });
      res.json({ ok: true });
    }),
  );

  router.post(
    '/:id/cancel',
    authorize('ADMIN', 'MANAGER', 'ACCOUNTING'),
    asyncHandler(async (req, res) => {
      const { rows } = await db.query(
        `SELECT (SELECT COALESCE(SUM(amount),0) FROM cheque_allocations WHERE invoice_id = $1)
              + (SELECT COALESCE(SUM(amount),0) FROM invoice_payments WHERE invoice_id = $1) AS paid`,
        [req.params.id],
      );
      if (Number(rows[0].paid) > 0) throw ApiError.conflict('ใบแจ้งหนี้นี้มีการรับชำระแล้ว ยกเลิกไม่ได้');
      // ยกเลิกเฉพาะใบที่ยังไม่ถูกยกเลิก ใบที่ยกเลิกไปแล้วจะไม่ถูกต่อท้ายหมายเหตุซ้ำ
      const upd = await db.query(
        `UPDATE invoices SET status = 'CANCELLED', note = COALESCE(note,'') || ' [ยกเลิก]'
          WHERE id = $1 AND status <> 'CANCELLED' RETURNING invoice_no, total_amount`,
        [req.params.id],
      );
      if (!upd.rowCount) {
        const exists = await db.query('SELECT 1 FROM invoices WHERE id = $1', [req.params.id]);
        if (!exists.rowCount) throw ApiError.notFound('ไม่พบใบแจ้งหนี้');
        throw ApiError.conflict('ใบแจ้งหนี้นี้ถูกยกเลิกไปแล้ว');
      }
      await audit(db, req, {
        action: 'CANCEL',
        entityType: 'INVOICE',
        entityId: req.params.id,
        payload: { invoiceNo: upd.rows[0].invoice_no, total: upd.rows[0].total_amount },
      });
      res.json({ ok: true });
    }),
  );

  /** บันทึกรับชำระแบบโอนเงิน เงินสด หรืออื่น ๆ ที่ไม่ใช่เช็ค */
  router.post(
    '/:id/payments',
    authorize('ADMIN', 'ACCOUNTING', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const b = parse(paymentSchema, req.body);
      const created = await db.tx(async (client) => {
        // ล็อกใบแจ้งหนี้ไว้ กันบันทึกรับเงินซ้อนกันจนเกินยอด
        const lock = await client.query('SELECT status FROM invoices WHERE id = $1 FOR UPDATE', [req.params.id]);
        if (!lock.rowCount) throw ApiError.notFound('ไม่พบใบแจ้งหนี้');
        if (lock.rows[0].status === 'CANCELLED') throw ApiError.conflict('ใบแจ้งหนี้นี้ถูกยกเลิกแล้ว');
        const { rows } = await client.query(
          'SELECT invoice_no, unallocated_amount FROM v_invoice_receivable WHERE id = $1',
          [req.params.id],
        );
        const remaining = round2(rows[0].unallocated_amount);
        if (round2(b.amount) > remaining + 0.01) {
          throw ApiError.badRequest(`ยอดรับชำระเกินยอดคงเหลือ (คงเหลือ ${remaining.toLocaleString('th-TH')} บาท)`);
        }
        const ins = await client.query(
          `INSERT INTO invoice_payments (invoice_id, paid_on, method, amount, reference, note, recorded_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
          [req.params.id, b.paidOn ?? null, b.method ?? null, b.amount, b.reference ?? null, b.note ?? null, req.user.id],
        );
        return { id: ins.rows[0].id, invoiceNo: rows[0].invoice_no };
      });
      await audit(db, req, {
        action: 'CREATE',
        entityType: 'INVOICE_PAYMENT',
        entityId: created.id,
        payload: { invoiceId: req.params.id, invoiceNo: created.invoiceNo, ...b },
      });
      res.status(201).json({ id: created.id });
    }),
  );

  router.delete(
    '/:invoiceId/payments/:paymentId',
    authorize('ADMIN', 'ACCOUNTING', 'MANAGER'),
    asyncHandler(async (req, res) => {
      // ลบรายการรับชำระพร้อมสลิปที่แนบไว้
      const { rows, files } = await db.tx(async (client) => {
        // ใบที่ออกใบเสร็จแล้ว ห้ามลบรายการรับชำระ ต้องยกเลิกใบเสร็จก่อน
        const rc = await client.query(
          `SELECT r.receipt_no FROM receipt_items ri JOIN receipts r ON r.id = ri.receipt_id
            WHERE ri.invoice_id = $1 AND ri.is_active LIMIT 1`,
          [req.params.invoiceId],
        );
        if (rc.rowCount) throw ApiError.conflict(`ใบแจ้งหนี้นี้ออกใบเสร็จแล้ว (${rc.rows[0].receipt_no}) ต้องยกเลิกใบเสร็จก่อน`);
        const del = await client.query(
          'DELETE FROM invoice_payments WHERE id = $1 AND invoice_id = $2 RETURNING *',
          [req.params.paymentId, req.params.invoiceId],
        );
        if (!del.rows.length) throw ApiError.notFound('ไม่พบรายการรับชำระ');
        const att = await client.query(
          `DELETE FROM attachments WHERE entity_type = 'PAYMENT' AND entity_id = $1 RETURNING stored_name, file_name`,
          [req.params.paymentId],
        );
        return { rows: del.rows, files: att.rows };
      });
      for (const f of files) fs.rmSync(path.join(config.uploadDir, f.stored_name), { force: true });
      await audit(db, req, {
        action: 'DELETE',
        entityType: 'INVOICE_PAYMENT',
        entityId: req.params.paymentId,
        payload: { invoiceId: req.params.invoiceId, deleted: rows[0], files: files.map((f) => f.file_name) },
      });
      res.json({ ok: true });
    }),
  );

  /** บันทึกการจัดส่งใบแจ้งหนี้ */
  router.post(
    '/:id/deliveries',
    authorize('ADMIN', 'ACCOUNTING', 'MANAGER', 'REP'),
    asyncHandler(async (req, res) => {
      await assertRepAccess(db, req.user, 'INVOICE', req.params.id);
      const b = parse(deliverySchema, req.body);
      const { rowCount } = await db.query('SELECT 1 FROM invoices WHERE id = $1', [req.params.id]);
      if (!rowCount) throw ApiError.notFound('ไม่พบใบแจ้งหนี้');

      const { rows } = await db.query(
        `INSERT INTO invoice_deliveries
           (invoice_id, delivered_on, method, status, recipient_type, recipient_name, courier_name, tracking_no, note, recorded_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [req.params.id, b.deliveredOn, b.method, b.status, b.recipientType, b.recipientName ?? null,
         b.courierName ?? null, b.trackingNo ?? null, b.note ?? null, req.user.id],
      );
      await syncDueDate(db, req.params.id);
      await audit(db, req, {
        action: 'CREATE',
        entityType: 'INVOICE_DELIVERY',
        entityId: rows[0].id,
        payload: { invoiceId: req.params.id, ...b },
      });
      res.status(201).json({ id: rows[0].id });
    }),
  );

  router.delete(
    '/:invoiceId/deliveries/:deliveryId',
    authorize('ADMIN', 'MANAGER'),
    asyncHandler(async (req, res) => {
      // บันทึกการใช้งานเฉพาะเมื่อลบได้จริง และเก็บรายละเอียดที่ถูกลบไว้
      const { rows } = await db.query(
        'DELETE FROM invoice_deliveries WHERE id = $1 AND invoice_id = $2 RETURNING *',
        [req.params.deliveryId, req.params.invoiceId],
      );
      if (!rows.length) throw ApiError.notFound('ไม่พบประวัติการจัดส่ง');
      await syncDueDate(db, req.params.invoiceId);
      await audit(db, req, {
        action: 'DELETE',
        entityType: 'INVOICE_DELIVERY',
        entityId: req.params.deliveryId,
        payload: { invoiceId: req.params.invoiceId, deleted: rows[0] },
      });
      res.json({ ok: true });
    }),
  );

  return router;
}

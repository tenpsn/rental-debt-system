import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, ApiError } from '../lib/errors.js';
import { dateStr, nonNegativePrice, parse } from '../lib/validate.js';
import { assertRepAccess, authorize } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { Filters, buildSet, ilikeAny } from '../lib/query.js';
import { assertPickableGroup } from '../lib/checks.js';
import { round2 } from '../lib/numbers.js';
import { insertItems, itemsLog, itemsSchema, itemsTotal, listItems, netOf, replaceItems } from '../lib/items.js';
import {
  regeneratePeriods, buildPeriods, openEndDate, syncPeriods, PERIOD_AVERAGE, PERIOD_HAS_INVOICE,
} from '../services/periods.js';
import { HIRE_CONTRACT_TYPE, classifyInvoices, contractGroupOf } from '../services/invoice-deal.js';
import { OUTSOURCE_GROUP } from '../lib/invoice-group.js';


// ชื่อช่องใน API กับคอลัมน์ในฐานข้อมูล
const COLUMN_OF = {
  contractNo: 'contract_no', hospitalId: 'hospital_id', contractType: 'contract_type', title: 'title',
  startDate: 'start_date', endDate: 'end_date', billingCycle: 'billing_cycle', pricingMode: 'pricing_mode',
  periodAmount: 'period_amount', unitPrice: 'unit_price', unitName: 'unit_name',
  paymentTermDays: 'payment_term_days', vatRate: 'vat_rate', priceIncludesVat: 'price_includes_vat', whtRate: 'wht_rate', status: 'status', note: 'note',
  pickedGroup: 'group_code',
};

// ช่องที่ถ้าเปลี่ยน บิลเดิมจะผิด ต้องยกเลิกแล้วออกใหม่
const TERM_FIELDS = [
  'hospitalId', 'startDate', 'endDate', 'billingCycle', 'pricingMode',
  'periodAmount', 'unitPrice', 'paymentTermDays', 'vatRate',
].map((key) => [key, COLUMN_OF[key]]);

// สัญญาจ้างไม่มียอดต่องวด ยอดแต่ละเดือนกรอกเองตอนออกใบแจ้งหนี้
function applyHireTerms(b) {
  b.pickedGroup = OUTSOURCE_GROUP;
  b.pricingMode = 'FIXED';
  b.periodAmount = null;
  b.unitPrice = null;
  b.unitName = null;
}

// เก็บเฉพาะช่องที่ส่งมาจริง ตัดค่าเริ่มต้นที่ระบบเติมให้ทิ้ง ไม่ให้ทับค่าเดิมของสัญญา
function onlySent(parsed, body) {
  const sent = body && typeof body === 'object' ? body : {};
  return Object.fromEntries(Object.entries(parsed).filter(([key]) => Object.hasOwn(sent, key)));
}

// สัญญาเหมารายงวดที่ไม่ใช่สัญญาจ้าง ต้องมีค่าเช่าต่องวดมากกว่าศูนย์
function assertPeriodAmount(contractType, pricingMode, periodAmount) {
  if (contractType === HIRE_CONTRACT_TYPE || pricingMode !== 'FIXED') return;
  if (!(Number(periodAmount) > 0)) throw ApiError.badRequest('กรุณากรอกค่าเช่าต่องวด');
}

// แบบเหมารายงวดใส่ราคาที่รายการได้ แบบจ่ายตามใช้มีราคาต่อหน่วยของสัญญาแล้ว
// ราคาของสัญญาจ้างใช้เติมตอนออกใบเท่านั้น ไม่นับเป็นยอดต่องวด
const usesItemPrices = (pricingMode) => pricingMode === 'FIXED';
const withoutPrices = (list) => list?.map((e) => ({ ...e, unitPrice: null }));

// แก้สัญญาที่มีราคาแยกรายการ ยอดต่องวดคือผลรวมของรายการ
// ถ้ายอดรวม VAT ไม่เปลี่ยน ใช้ยอดเดิม จะได้ไม่ต้องยกเลิกใบแจ้งหนี้เพราะเศษทศนิยม
function applyItemPrices(b, current, oldEquipment) {
  const total = itemsTotal(b.equipment ?? oldEquipment);
  if (total === null) return;
  const vatRate = Number(b.vatRate ?? current.vat_rate);
  const gross = (net) => round2((Number(net) * (100 + vatRate)) / 100);
  let net = netOf(total, b.priceIncludesVat ?? current.price_includes_vat, vatRate);
  if (b.equipment === undefined && b.periodAmount !== undefined && gross(b.periodAmount) !== gross(net)) {
    throw ApiError.badRequest('สัญญานี้มีราคาแยกรายการ ให้แก้ราคาที่รายการ');
  }
  const before = current.period_amount;
  if (before !== null && Math.abs(net - Number(before)) < 0.005 && gross(net) === gross(before)) net = Number(before);
  b.periodAmount = net;
}

// บันทึกสัญญาใหม่หนึ่งฉบับ
async function insertContract(client, c) {
  const { rows } = await client.query(
    `INSERT INTO contracts
       (contract_no, hospital_id, contract_type, title, start_date, end_date, billing_cycle,
        pricing_mode, period_amount, unit_price, unit_name, payment_term_days, vat_rate,
        status, note, created_by, price_includes_vat, wht_rate, group_code)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
     RETURNING *`,
    [
      c.contractNo, c.hospitalId ?? null, c.contractType, c.title ?? null, c.startDate ?? null, c.endDate ?? null, c.billingCycle,
      c.pricingMode, c.periodAmount ?? null, c.unitPrice ?? null, c.unitName ?? null,
      c.paymentTermDays, c.vatRate, c.status, c.note ?? null, c.createdBy,
      c.priceIncludesVat, c.whtRate, c.pickedGroup ?? null,
    ],
  );
  return rows[0];
}

// ใส่วันควรวางบิลที่แก้เองลงในงวดของสัญญา เฉพาะงวดที่ยังไม่ออกใบแจ้งหนี้
// วันที่ต้องไม่ก่อนวันเริ่มงวด ถ้าผิดเงื่อนไขจะไม่บันทึกทั้งสัญญา
async function applyPeriodDueDates(client, contractId, list) {
  if (!list?.length) return 0;
  let changed = 0;
  for (const item of list) {
    const { rows } = await client.query(
      `SELECT cp.id, cp.period_start, cp.due_date, ${PERIOD_HAS_INVOICE} AS invoiced
         FROM contract_periods cp WHERE cp.contract_id = $1 AND cp.period_no = $2`,
      [contractId, item.periodNo],
    );
    const period = rows[0];
    if (!period || period.invoiced || period.due_date === item.dueDate) continue;
    if (item.dueDate < period.period_start) {
      throw ApiError.badRequest(`วันควรวางบิลงวดที่ ${item.periodNo} ต้องไม่ก่อนวันเริ่มงวด`);
    }
    await client.query('UPDATE contract_periods SET due_date = $1 WHERE id = $2', [item.dueDate, period.id]);
    changed++;
  }
  return changed;
}

// เทียบค่าใหม่กับค่าเดิม ตัวเลขเทียบเป็นตัวเลข ค่าว่างถือว่าเท่ากัน
function sameValue(next, prev) {
  if ((next === null || next === '') && (prev === null || prev === undefined)) return true;
  if (typeof next === 'number' || typeof prev === 'number') return Number(next) === Number(prev);
  return String(next) === String(prev);
}

const contractSchema = z.object({
  // ผู้ใช้พิมพ์เลขที่สัญญาเอง ซ้ำกันได้เหมือนใน Access
  contractNo: z.string({ error: 'กรุณากรอกเลขที่สัญญา' }).trim().min(1, 'กรุณากรอกเลขที่สัญญา').max(100, 'เลขที่สัญญายาวเกินไป'),
  hospitalId: z.string().uuid('รหัสลูกค้าไม่ถูกต้อง').optional().nullable(),
  contractType: z.enum(['LEASE', 'PURCHASE_ORDER', 'SHORT_TERM', 'SALE', 'HIRE']).default('LEASE'),
  title: z.string().optional().nullable(),
  startDate: dateStr.optional().nullable(),
  endDate: dateStr.optional().nullable(),
  billingCycle: z.enum(['MONTHLY', 'EVERY_10_DAYS', 'EVERY_15_DAYS']).default('MONTHLY'),
  pricingMode: z.enum(['FIXED', 'PAY_PER_USE']).default('FIXED'),
  periodAmount: nonNegativePrice.optional().nullable(),
  unitPrice: nonNegativePrice.optional().nullable(),
  unitName: z.string().optional().nullable(),
  paymentTermDays: z.number().int().min(0).max(365).default(30),
  vatRate: z.number().min(0).max(100).default(7),
  // ราคาที่ส่งมาเป็นก่อน VAT เสมอ ช่องนี้บอกแค่ว่าผู้ใช้กรอกแบบรวม VAT
  priceIncludesVat: z.boolean().default(false),
  // ใช้กับใบแจ้งหนี้ที่ออกใหม่เท่านั้น แก้แล้วใบเดิมไม่เปลี่ยน
  whtRate: z.number().min(0).max(100).default(0),
  status: z.enum(['DRAFT', 'ACTIVE', 'COMPLETED', 'CANCELLED']).default('ACTIVE'),
  note: z.string().optional().nullable(),
  // หมวดหมู่สินค้าที่เลือกในหน้าสัญญา สัญญาจ้างล็อกเป็นงานจ้างเสมอ
  pickedGroup: z.string().max(40).optional().nullable().transform((v) => (v === '' ? null : v)),
  // วันควรวางบิลที่แก้เองรายงวด ใช้แทนวันสิ้นงวดที่ระบบสร้างให้
  periodDueDates: z
    .array(z.object({ periodNo: z.number().int().positive(), dueDate: dateStr }))
    .max(1000)
    .optional(),
  equipment: itemsSchema.optional(),
});

const mapContract = (c) => ({
  id: c.id,
  contractNo: c.contract_no,
  hospitalId: c.hospital_id,
  hospitalName: c.hospital_name,
  hospitalCode: c.hospital_code,
  repId: c.rep_id,
  repName: c.rep_name,
  province: c.province,
  contractType: c.contract_type,
  title: c.title,
  startDate: c.start_date,
  endDate: c.end_date,
  billingCycle: c.billing_cycle,
  pricingMode: c.pricing_mode,
  periodAmount: c.period_amount,
  unitPrice: c.unit_price,
  unitName: c.unit_name,
  paymentTermDays: c.payment_term_days,
  vatRate: c.vat_rate,
  priceIncludesVat: c.price_includes_vat,
  whtRate: c.wht_rate,
  status: c.status,
  note: c.note,
  pickedGroup: c.group_code ?? null,
  totalPeriods: Number(c.total_periods || 0),
  invoicedPeriods: Number(c.invoiced_periods || 0),
  invoicedAmount: Number(c.invoiced_amount || 0),
  // เงินที่เข้าแล้วจริง ไม่รวมหัก ณ ที่จ่าย ซึ่งแยกไว้อีกช่อง
  collectedAmount: Number(c.collected_amount || 0),
  whtAmount: Number(c.wht_total || 0),
  outstandingAmount: Number(c.outstanding_amount || 0),
  nextDueDate: c.next_due_date,
});

export default function contractRoutes(db) {
  const router = Router();

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const q = req.query;
      // ปกติซ่อนสัญญาที่ยกเลิก แต่ถ้าเลือกดูสถานะไหน หรือขอดูทั้งหมดรวมที่ยกเลิก ก็แสดงด้วย
      const showCancelled = q.status || q.include_cancelled === 'true';
      const { params, where } = new Filters(showCancelled ? ['TRUE'] : ["c.status <> 'CANCELLED'"])
        .rep(req)
        .eq('c.hospital_id', q.hospital_id)
        .province(q.province)
        .eq('c.status', q.status)
        // กรองตามประเภทสัญญา เช่น สัญญาเช่า หรือสัญญาขาย
        .eq('c.contract_type::text', q.type)
        // ค้นได้ทั้งเลขสัญญา เลขใบแจ้งหนี้ และเลขใบเสร็จของสัญญานั้น
        .search(q.search, ['c.contract_no', 'h.name'], (p) => [
          `EXISTS (SELECT 1 FROM invoices i
                    LEFT JOIN receipt_items ri ON ri.invoice_id = i.id
                    LEFT JOIN receipts r ON r.id = ri.receipt_id
                   WHERE i.contract_id = c.id AND ${ilikeAny(p, ['i.invoice_no', 'r.receipt_no'])})`,
        ]);

      const { rows } = await db.query(
        `SELECT c.*, h.name AS hospital_name, h.code AS hospital_code, h.rep_id,
                u.full_name AS rep_name, NULLIF(TRIM(h.province), '') AS province,
                per.total_periods, per.invoiced_periods, per.next_due_date,
                COALESCE(inv.invoiced_amount, 0) AS invoiced_amount,
                COALESCE(inv.collected_amount, 0) AS collected_amount,
                COALESCE(inv.wht_total, 0) AS wht_total,
                COALESCE(inv.outstanding_amount, 0) AS outstanding_amount
           FROM contracts c
           LEFT JOIN hospitals h ON h.id = c.hospital_id
           LEFT JOIN users u ON u.id = h.rep_id
           LEFT JOIN LATERAL (
             SELECT COUNT(*) AS total_periods,
                    COUNT(*) FILTER (WHERE inv.invoice_id IS NOT NULL) AS invoiced_periods,
                    MIN(cp.due_date) FILTER (WHERE inv.invoice_id IS NULL) AS next_due_date
               FROM contract_periods cp
               LEFT JOIN LATERAL (
                 SELECT i.id AS invoice_id FROM invoices i
                  WHERE i.period_id = cp.id AND i.status <> 'CANCELLED' LIMIT 1
               ) inv ON TRUE
              WHERE cp.contract_id = c.id
           ) per ON TRUE
           LEFT JOIN LATERAL (
             SELECT SUM(v.billed_total) AS invoiced_amount,
                    SUM(v.cleared_amount - v.wht_amount) AS collected_amount,
                    SUM(v.wht_amount) AS wht_total,
                    SUM(v.outstanding_amount) AS outstanding_amount
               FROM v_invoice_receivable v
              WHERE v.contract_id = c.id AND v.status <> 'CANCELLED'
           ) inv ON TRUE
          WHERE ${where.join(' AND ')}
          ORDER BY h.name, c.start_date DESC`,
        params,
      );
      res.json(rows.map(mapContract));
    }),
  );

  router.get(
    '/preview-periods',
    asyncHandler(async (req, res) => {
      const { start, end, cycle, term, mode, amount } = req.query;
      if (!start) throw ApiError.badRequest('ต้องระบุ start');
      // ไม่มีวันสิ้นสุด แสดงงวดถึงงวดปัจจุบัน
      const periods = buildPeriods({
        startDate: start,
        endDate: end || openEndDate(start, cycle || 'MONTHLY'),
        noLimit: !end,
        billingCycle: cycle || 'MONTHLY',
        paymentTermDays: Number(term || 30),
        pricingMode: mode || 'FIXED',
        periodAmount: amount ? Number(amount) : null,
      });
      res.json({ count: periods.length, periods });
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      await assertRepAccess(db, req.user, 'CONTRACT', req.params.id);
      const { rows } = await db.query(
        `SELECT c.*, h.name AS hospital_name, h.code AS hospital_code, h.province, h.rep_id,
                h.address AS hospital_address, h.tax_id AS hospital_tax_id, h.contact_name AS hospital_contact_name,
                u.full_name AS rep_name, NULLIF(TRIM(h.province), '') AS province
           FROM contracts c
           LEFT JOIN hospitals h ON h.id = c.hospital_id
           LEFT JOIN users u ON u.id = h.rep_id
          WHERE c.id = $1`,
        [req.params.id],
      );
      const contract = rows[0];
      if (!contract) throw ApiError.notFound('ไม่พบสัญญา');

      const [periods, equipment, estimate] = await Promise.all([
        db.query(
          `SELECT cp.*, v.id AS invoice_id, v.invoice_no, v.billed_net AS invoice_amount, v.billed_total AS total_amount, v.outstanding_amount,
                  v.payment_state, v.hospital_received_on, v.delivery_stage, v.days_overdue, v.cheque_received_amount, v.cleared_amount - v.wht_amount AS cash_amount, v.wht_amount,
                  v.due_date AS invoice_due_date,
                  (cp.due_date < CURRENT_DATE AND v.id IS NULL) AS is_overdue_uninvoiced
             FROM contract_periods cp
             LEFT JOIN v_invoice_receivable v ON v.period_id = cp.id AND v.status <> 'CANCELLED'
            WHERE cp.contract_id = $1
            ORDER BY cp.period_no, v.created_at, v.invoice_no`,
          [req.params.id],
        ),
        listItems(db, 'contract', req.params.id),
        db.query(
          `SELECT ${PERIOD_AVERAGE} AS avg_amount FROM invoices i WHERE i.contract_id = $1 AND i.status <> 'CANCELLED'`,
          [req.params.id],
        ),
      ]);
      // งวดแบบจ่ายตามใช้ที่ยังไม่ออกใบ ประมาณยอดจากค่าเฉลี่ย ให้ตรงกับหน้ารายการและหน้าภาพรวม
      // สัญญาจ้างไม่ประมาณ เพราะยอดแต่ละงวดไม่แน่นอน
      const avgAmount = contract.contract_type === HIRE_CONTRACT_TYPE ? 0 : Number(estimate.rows[0]?.avg_amount || 0);
      const estimatedRemaining = (rows) =>
        Math.round(rows.reduce((total, p) => total + Number(p.expected_amount ?? avgAmount), 0) * 100) / 100;

      // คำนวณยอดสรุปจากงวดทั้งหมด ให้ตรงกับหน้ารายการสัญญา
      const sumBy = (rows, key) =>
        Math.round(rows.reduce((total, row) => total + Number(row[key] || 0), 0) * 100) / 100;
      const invoicedRows = periods.rows.filter((p) => p.invoice_id);
      const uninvoicedRows = periods.rows.filter((p) => !p.invoice_id);
      // งวดที่แบ่งออกหลายใบมีหลายแถว รวมให้เหลืองวดละแถว
      const rowsOfPeriod = new Map();
      for (const p of periods.rows) rowsOfPeriod.set(p.id, [...(rowsOfPeriod.get(p.id) ?? []), p]);
      const periodGroups = [...rowsOfPeriod.values()];
      const uninvoicedDueDates = uninvoicedRows.map((p) => p.due_date).filter(Boolean).sort();

      // สัญญาที่ยังไม่เคยเลือกหมวด ส่งหมวดที่ระบบจัดไว้ไปเติมในหน้าแก้ไข
      const autoGroup = contract.group_code ? null : contractGroupOf(await classifyInvoices(db), contract.id);

      res.json({
        ...mapContract(contract),
        autoGroup,
        // ข้อมูลโรงพยาบาลสำหรับพิมพ์ใบสั่งซื้อ
        hospitalAddress: contract.hospital_address,
        hospitalTaxId: contract.hospital_tax_id,
        hospitalContactName: contract.hospital_contact_name,
        totalPeriods: periodGroups.length,
        invoicedPeriods: periodGroups.length - uninvoicedRows.length,
        invoicedAmount: sumBy(invoicedRows, 'total_amount'),
        invoicedNetAmount: sumBy(invoicedRows, 'invoice_amount'),
        collectedAmount: sumBy(invoicedRows, 'cash_amount'),
        whtAmount: sumBy(invoicedRows, 'wht_amount'),
        outstandingAmount: sumBy(invoicedRows, 'outstanding_amount'),
        remainingValue: estimatedRemaining(uninvoicedRows),
        nextDueDate: uninvoicedDueDates[0] || null,
        periods: periodGroups.map(([p, ...others]) => ({
          id: p.id,
          periodNo: p.period_no,
          periodStart: p.period_start,
          periodEnd: p.period_end,
          dueDate: p.due_date,
          invoiceDueDate: p.invoice_due_date,
          expectedAmount: p.expected_amount,
          invoiceId: p.invoice_id,
          invoiceNo: p.invoice_no,
          invoiceAmount: p.invoice_amount,
          totalAmount: p.total_amount,
          outstandingAmount: p.outstanding_amount,
          paymentState: p.payment_state,
          hospitalReceivedOn: p.hospital_received_on,
          deliveryStage: p.delivery_stage,
          daysOverdue: Number(p.days_overdue || 0),
          isOverdueUninvoiced: p.is_overdue_uninvoiced,
          // ใบอื่นในงวดเดียวกัน มีเมื่อยกเลิกแล้วออกใบใหม่มากกว่า 1 ใบ
          otherInvoices: others.map((o) => ({
            invoiceId: o.invoice_id,
            invoiceNo: o.invoice_no,
            totalAmount: o.total_amount,
            paymentState: o.payment_state,
            deliveryStage: o.delivery_stage,
          })),
        })),
        equipment,
      });
    }),
  );

  router.post(
    '/',
    authorize('ADMIN', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const b = parse(contractSchema, req.body);
      if (b.startDate && b.endDate && b.endDate < b.startDate) {
        throw ApiError.badRequest('วันสิ้นสุดต้องไม่ก่อนวันเริ่ม');
      }

      const created = await db.tx(async (client) => {
        if (b.contractType === HIRE_CONTRACT_TYPE) applyHireTerms(b);
        if (!usesItemPrices(b.pricingMode)) b.equipment = withoutPrices(b.equipment);
        // ใส่ราคาที่รายการแล้ว ยอดต่องวดคือผลรวมของรายการเสมอ
        const total = b.contractType === HIRE_CONTRACT_TYPE ? null : itemsTotal(b.equipment);
        if (total !== null) b.periodAmount = netOf(total, b.priceIncludesVat, b.vatRate);
        assertPeriodAmount(b.contractType, b.pricingMode, b.periodAmount);
        await assertPickableGroup(client, b.pickedGroup);
        const contract = await insertContract(client, { ...b, createdBy: req.user.id });
        const periodCount = await regeneratePeriods(client, contract);
        await applyPeriodDueDates(client, contract.id, b.periodDueDates);
        await insertItems(client, 'contract', contract.id, b.equipment);
        return { contract, periodCount };
      });

      await audit(db, req, {
        action: 'CREATE',
        entityType: 'CONTRACT',
        entityId: created.contract.id,
        payload: {
          ...Object.fromEntries(Object.entries(b).filter(([k]) => k !== 'periodDueDates')),
          contractNo: created.contract.contract_no,
          periods: created.periodCount,
          ...(b.periodDueDates?.length ? { billingDatesChanged: b.periodDueDates.length } : {}),
        },
      });
      res.status(201).json({ id: created.contract.id, contractNo: created.contract.contract_no, periodCount: created.periodCount });
    }),
  );

  router.patch(
    '/:id',
    authorize('ADMIN', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const b = onlySent(parse(contractSchema.partial(), req.body), req.body);
      // ยกเลิกสัญญาต้องทำผ่านปุ่มยกเลิก ซึ่งตรวจหนี้ค้างก่อน
      if (b.status === 'CANCELLED') throw ApiError.badRequest('ยกเลิกสัญญาได้จากปุ่มยกเลิกสัญญาเท่านั้น');
      const result = await db.tx(async (client) => {
        const { rows } = await client.query('SELECT * FROM contracts WHERE id = $1 FOR UPDATE', [req.params.id]);
        const current = rows[0];
        if (!current) throw ApiError.notFound('ไม่พบสัญญา');
        const isHire = (b.contractType ?? current.contract_type) === HIRE_CONTRACT_TYPE;
        if (isHire) applyHireTerms(b);
        const oldEquipment = await listItems(client, 'contract', current.id);
        if (!usesItemPrices(b.pricingMode ?? current.pricing_mode)) {
          // เปลี่ยนมาเป็นแบบที่ไม่ใช้ราคาที่รายการ ล้างราคาเดิมออกด้วย
          if (b.equipment || itemsTotal(oldEquipment) !== null) b.equipment = withoutPrices(b.equipment ?? oldEquipment);
        } else if (!isHire && ['equipment', 'periodAmount', 'priceIncludesVat', 'vatRate', 'contractType'].some((key) => b[key] !== undefined)) {
          applyItemPrices(b, current, oldEquipment);
        }
        // ตรวจค่าเช่าต่องวดเมื่อแก้ราคา รูปแบบ หรือประเภท สัญญาเดิมที่ไม่มีค่าเช่าและไม่ได้แก้ยังบันทึกได้
        const priceTouched = [['periodAmount', 'period_amount'], ['pricingMode', 'pricing_mode'], ['contractType', 'contract_type']]
          .some(([key, col]) => b[key] !== undefined && !sameValue(b[key], current[col]));
        if (priceTouched) {
          assertPeriodAmount(
            b.contractType ?? current.contract_type,
            b.pricingMode ?? current.pricing_mode,
            b.periodAmount !== undefined ? b.periodAmount : current.period_amount,
          );
        }
        if (b.pickedGroup && b.pickedGroup !== current.group_code) await assertPickableGroup(client, b.pickedGroup);

        const { sets, params } = buildSet(b, COLUMN_OF);
        if (!sets.length && b.equipment === undefined && b.periodDueDates === undefined) {
          throw ApiError.badRequest('ไม่มีข้อมูลที่จะแก้ไข');
        }
        // แก้แค่รายการเครื่อง ไม่มีช่องอื่นเปลี่ยน
        if (!sets.length) sets.push('updated_at = now()');
        params.push(req.params.id);
        const updated = await client.query(
          `UPDATE contracts SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING *`,
          params,
        );
        const contract = updated.rows[0];

        // เปลี่ยนเป็นหรือจากสัญญาจ้าง ราคาเปลี่ยนตามประเภท ไม่ต้องยกเลิกใบแจ้งหนี้เดิม
        const hireChanged = (current.contract_type === HIRE_CONTRACT_TYPE) !== (contract.contract_type === HIRE_CONTRACT_TYPE);
        const priceKeys = hireChanged ? ['pricingMode', 'periodAmount', 'unitPrice'] : [];
        // เงื่อนไขที่กระทบยอดเงินหรืองวด ถ้าเปลี่ยนจริงต้องสร้างงวดใหม่และออกบิลใหม่
        const changedTerms = TERM_FIELDS.filter(
          ([key, col]) => !priceKeys.includes(key) && b[key] !== undefined && !sameValue(b[key], current[col]),
        );
        // เปลี่ยนแค่วันสิ้นสุด เช่น ปิดสัญญาที่ไม่มีวันสิ้นสุด ปรับงวดท้ายโดยไม่ยกเลิกใบแจ้งหนี้เดิม
        const onlyEndDate = changedTerms.length === 1 && changedTerms[0][0] === 'endDate' && !!contract.start_date;
        const termsChanged = changedTerms.length > 0 && !onlyEndDate;
        if (onlyEndDate) await syncPeriods(client, contract);
        // ปรับยอดของงวดที่ยังไม่ออกใบให้ตรงประเภทใหม่
        if (hireChanged && !termsChanged) {
          await client.query(
            `UPDATE contract_periods cp
                SET expected_amount = CASE WHEN $2 OR $3 = 'PAY_PER_USE' THEN NULL ELSE COALESCE($4::numeric, 0) END
              WHERE cp.contract_id = $1
                AND NOT ${PERIOD_HAS_INVOICE}`,
            [contract.id, contract.contract_type === HIRE_CONTRACT_TYPE, contract.pricing_mode, contract.period_amount],
          );
        }

        let regenerated = false;
        let cancelledInvoices = [];
        if (termsChanged) {
          // ล็อกใบแจ้งหนี้ก่อน แล้วค่อยอ่านยอดรับชำระ จะได้เห็นเงินที่เพิ่งบันทึกระหว่างรอล็อก
          await client.query(
            `SELECT id FROM invoices WHERE contract_id = $1 AND status <> 'CANCELLED' ORDER BY id FOR UPDATE`,
            [contract.id],
          );
          const { rows: active } = await client.query(
            `SELECT i.id, i.invoice_no, i.total_amount,
                    (SELECT COUNT(*) FROM cheque_allocations a JOIN cheques ch ON ch.id = a.cheque_id
                      WHERE a.invoice_id = i.id AND ch.status NOT IN ('BOUNCED', 'RETURNED', 'CANCELLED'))::int AS cheque_count,
                    (SELECT COUNT(*) FROM invoice_payments ip WHERE ip.invoice_id = i.id)::int AS payment_count,
                    (SELECT r.receipt_no FROM receipt_items ri JOIN receipts r ON r.id = ri.receipt_id
                      WHERE ri.invoice_id = i.id AND ri.is_active LIMIT 1) AS receipt_no
               FROM invoices i WHERE i.contract_id = $1 AND i.status <> 'CANCELLED'
              ORDER BY i.invoice_no`,
            [contract.id],
          );
          // บิลที่ออกใบเสร็จแล้ว ต้องยกเลิกใบเสร็จก่อน
          const withReceipt = active.filter((i) => i.receipt_no).map((i) => `${i.invoice_no} (${i.receipt_no})`);
          if (withReceipt.length) {
            throw ApiError.conflict(
              `แก้เงื่อนไขไม่ได้ เพราะใบแจ้งหนี้ ${withReceipt.join(', ')} ออกใบเสร็จแล้ว ต้องยกเลิกใบเสร็จก่อน`,
            );
          }
          // บิลที่รับเช็คหรือรับเงินโอนเงินสดแล้ว ยกเลิกเองไม่ได้ ต้องยกเลิกรายการรับเงินก่อน
          const withCheque = active.filter((i) => i.cheque_count > 0).map((i) => i.invoice_no);
          if (withCheque.length) {
            throw ApiError.conflict(
              `แก้เงื่อนไขไม่ได้ เพราะใบแจ้งหนี้ ${withCheque.join(', ')} รับเช็คแล้ว ต้องยกเลิกเช็คก่อน`,
            );
          }
          const withPayment = active.filter((i) => i.payment_count > 0).map((i) => i.invoice_no);
          if (withPayment.length) {
            throw ApiError.conflict(
              `แก้เงื่อนไขไม่ได้ เพราะใบแจ้งหนี้ ${withPayment.join(', ')} รับชำระแล้ว ต้องยกเลิกรายการรับชำระก่อน`,
            );
          }
          if (active.length && req.query.force !== 'true') {
            throw ApiError.conflict(
              `สัญญานี้ออกใบแจ้งหนี้แล้ว ${active.length} ใบ ต้องยืนยันให้ระบบยกเลิกใบเดิมก่อนแก้เงื่อนไข`,
              { invoices: active.length, invoiceNos: active.map((i) => i.invoice_no) },
            );
          }
          if (active.length) {
            await client.query(
              `UPDATE invoices SET status = 'CANCELLED', note = COALESCE(note || ' ', '') || '[ยกเลิกเพราะแก้สัญญา]'
                WHERE id = ANY($1)`,
              [active.map((i) => i.id)],
            );
            cancelledInvoices = active.map((i) => ({ invoiceNo: i.invoice_no, total: Number(i.total_amount) }));
          }
          await regeneratePeriods(client, contract);
          regenerated = true;
        }
        // วันควรวางบิลที่แก้เองในหน้าแก้ไขสัญญา ใส่หลังสร้างงวดใหม่ จะได้ไม่หาย
        const dueDatesChanged = await applyPeriodDueDates(client, contract.id, b.periodDueDates);
        // รายการเครื่อง ส่งมาเมื่อไรแทนที่ของเดิมทั้งหมด ไม่กระทบงวดและใบแจ้งหนี้
        let equipmentChange = null;
        if (b.equipment !== undefined) {
          await replaceItems(client, 'contract', contract.id, b.equipment);
          equipmentChange = { before: itemsLog(oldEquipment), after: itemsLog(b.equipment) };
        }
        return { contract, regenerated, cancelledInvoices, before: current, equipmentChange, dueDatesChanged };
      });

      await audit(db, req, {
        action: 'UPDATE',
        entityType: 'CONTRACT',
        entityId: req.params.id,
        payload: {
          contractNo: result.contract.contract_no,
          before: {
            ...Object.fromEntries(Object.keys(b).filter((k) => COLUMN_OF[k]).map((k) => [k, result.before[COLUMN_OF[k]]])),
            ...(result.equipmentChange ? { equipmentList: result.equipmentChange.before } : {}),
          },
          after: {
            ...Object.fromEntries(Object.entries(b).filter(([k]) => k !== 'equipment' && k !== 'periodDueDates')),
            ...(result.equipmentChange ? { equipmentList: result.equipmentChange.after } : {}),
          },
          regenerated: result.regenerated,
          ...(result.dueDatesChanged ? { billingDatesChanged: result.dueDatesChanged } : {}),
          ...(result.cancelledInvoices.length ? { invoices: result.cancelledInvoices } : {}),
        },
      });
      res.json({ ok: true, regenerated: result.regenerated, cancelledInvoices: result.cancelledInvoices });
    }),
  );

  /**
   * แก้วันควรวางบิลของงวดเดียว เช่น สัญญากำหนดให้งวดแรกส่งมอบช้ากว่าวันสิ้นงวด
   * แก้ได้เฉพาะงวดที่ยังไม่ได้ออกใบแจ้งหนี้ ถ้าแก้วันที่หรือรอบของสัญญาภายหลัง งวดจะถูกสร้างใหม่และค่านี้จะหายไป
   */
  router.patch(
    '/:id/periods/:periodId',
    authorize('ADMIN', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const b = parse(z.object({ dueDate: dateStr }), req.body);

      const result = await db.tx(async (client) => {
        const { rows } = await client.query(
          `SELECT cp.id, cp.period_no, cp.period_start, cp.due_date, c.contract_no, c.status,
                  ${PERIOD_HAS_INVOICE} AS invoiced
             FROM contract_periods cp JOIN contracts c ON c.id = cp.contract_id
            WHERE cp.id = $1 AND cp.contract_id = $2
            FOR UPDATE OF cp`,
          [req.params.periodId, req.params.id],
        );
        const period = rows[0];
        if (!period) throw ApiError.notFound('ไม่พบงวดนี้ในสัญญา');
        if (period.status === 'CANCELLED') throw ApiError.conflict('สัญญานี้ถูกยกเลิกแล้ว แก้งวดไม่ได้');
        if (period.invoiced) throw ApiError.conflict('งวดนี้ออกใบแจ้งหนี้แล้ว แก้วันควรวางบิลไม่ได้');
        if (b.dueDate < period.period_start) {
          throw ApiError.badRequest('วันควรวางบิลต้องไม่ก่อนวันเริ่มงวด');
        }
        await client.query('UPDATE contract_periods SET due_date = $1 WHERE id = $2', [b.dueDate, period.id]);
        return period;
      });

      await audit(db, req, {
        action: 'UPDATE',
        entityType: 'CONTRACT',
        entityId: req.params.id,
        payload: {
          contractNo: result.contract_no,
          periodNo: result.period_no,
          before: { billingDate: result.due_date },
          after: { billingDate: b.dueDate },
        },
      });
      res.json({ ok: true, dueDate: b.dueDate });
    }),
  );
;

  router.delete(
    '/:id',
    authorize('ADMIN', 'MANAGER'),
    asyncHandler(async (req, res) => {
      // ยกเลิกสัญญาไม่ได้ ถ้ายังมีใบแจ้งหนี้ค้างชำระ เพราะหนี้นั้นยังต้องเก็บ
      // ต้องรับชำระหรือยกเลิกใบแจ้งหนี้ให้หมดก่อน สัญญาที่ยกเลิกจะได้ไม่มีหนี้ค้างซ่อนอยู่
      // ล็อกสัญญาไว้ก่อนตรวจ กันมีคนออกใบแจ้งหนี้ใหม่ระหว่างยกเลิก
      const contractNo = await db.tx(async (client) => {
        const { rows } = await client.query('SELECT contract_no, status FROM contracts WHERE id = $1 FOR UPDATE', [req.params.id]);
        if (!rows[0]) throw ApiError.notFound('ไม่พบสัญญา');
        if (rows[0].status === 'CANCELLED') throw ApiError.conflict('สัญญานี้ถูกยกเลิกไปแล้ว');
        const open = await client.query(
          `SELECT COUNT(*)::int AS n
             FROM v_invoice_receivable WHERE contract_id = $1 AND status <> 'CANCELLED' AND outstanding_amount > 0`,
          [req.params.id],
        );
        if (open.rows[0].n > 0) {
          throw ApiError.conflict(
            `สัญญานี้ยังมีใบแจ้งหนี้ค้างชำระ ${open.rows[0].n} ใบ กรุณารับชำระหรือยกเลิกใบแจ้งหนี้ก่อนยกเลิกสัญญา`,
          );
        }
        await client.query(`UPDATE contracts SET status = 'CANCELLED' WHERE id = $1`, [req.params.id]);
        return rows[0].contract_no;
      });
      // บันทึกการใช้งานเฉพาะเมื่อยกเลิกได้จริง
      await audit(db, req, {
        action: 'CANCEL',
        entityType: 'CONTRACT',
        entityId: req.params.id,
        payload: { contractNo },
      });
      res.json({ ok: true });
    }),
  );

  return router;
}

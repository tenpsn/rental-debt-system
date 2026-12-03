import { Router } from 'express';
import { todayIso } from '../lib/dates.js';
import { z } from 'zod';
import { asyncHandler, ApiError } from '../lib/errors.js';
import { clampLimit, dateStr, nonNegativeMoney, parse, positiveMoney } from '../lib/validate.js';
import { assertRepAccess, authorize } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { ilikeAny, searchClause } from '../lib/query.js';
import { regeneratePeriods, buildPeriods, openEndDate, syncPeriods } from '../services/periods.js';


// ชื่อช่องใน API กับคอลัมน์ในฐานข้อมูล
const COLUMN_OF = {
  contractNo: 'contract_no', hospitalId: 'hospital_id', contractType: 'contract_type', title: 'title',
  startDate: 'start_date', endDate: 'end_date', billingCycle: 'billing_cycle', pricingMode: 'pricing_mode',
  periodAmount: 'period_amount', unitPrice: 'unit_price', unitName: 'unit_name',
  paymentTermDays: 'payment_term_days', vatRate: 'vat_rate', status: 'status', note: 'note',
  categoryCode: 'category_code',
};

// ช่องที่ถ้าเปลี่ยน บิลเดิมจะผิด ต้องยกเลิกแล้วออกใหม่
const TERM_FIELDS = [
  'hospitalId', 'startDate', 'endDate', 'billingCycle', 'pricingMode',
  'periodAmount', 'unitPrice', 'paymentTermDays', 'vatRate',
].map((key) => [key, COLUMN_OF[key]]);

// หมวดหมู่ต้องมีอยู่และยังเปิดใช้งาน
async function assertActiveCategory(client, code) {
  if (!code) return;
  const { rows } = await client.query('SELECT is_active FROM product_categories WHERE code = $1', [code]);
  if (!rows.length) throw ApiError.badRequest(`ไม่พบหมวดหมู่ ${code}`);
  if (!rows[0].is_active) throw ApiError.badRequest(`หมวดหมู่ ${code} ถูกปิดใช้งานแล้ว`);
}

// เก็บเฉพาะช่องที่ส่งมาจริง ตัดค่าเริ่มต้นที่ระบบเติมให้ทิ้ง ไม่ให้ทับค่าเดิมของสัญญา
function onlySent(parsed, body) {
  const sent = body && typeof body === 'object' ? body : {};
  return Object.fromEntries(Object.entries(parsed).filter(([key]) => Object.hasOwn(sent, key)));
}

// ใส่วันควรวางบิลที่แก้เองลงในงวดของสัญญา เฉพาะงวดที่ยังไม่ออกใบแจ้งหนี้
// วันที่ต้องไม่ก่อนวันเริ่มงวด ถ้าผิดเงื่อนไขจะไม่บันทึกทั้งสัญญา
async function applyPeriodDueDates(client, contractId, list) {
  if (!list?.length) return 0;
  let changed = 0;
  for (const item of list) {
    const { rows } = await client.query(
      `SELECT cp.id, cp.period_start, cp.due_date,
              EXISTS (SELECT 1 FROM invoices i WHERE i.period_id = cp.id AND i.status <> 'CANCELLED') AS invoiced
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

// สรุปรายการเครื่องเป็นข้อความเดียว ไว้เก็บในบันทึกการใช้งาน
function equipmentText(rows) {
  if (!rows.length) return 'ไม่มี';
  return rows
    .map((e) => [e.name, e.model, e.serialNo ?? e.serial_no ? `(${e.serialNo ?? e.serial_no})` : '', `x${e.qty}`].filter(Boolean).join(' '))
    .join(', ');
}

// เทียบค่าใหม่กับค่าเดิม ตัวเลขเทียบเป็นตัวเลข ค่าว่างถือว่าเท่ากัน
function sameValue(next, prev) {
  if ((next === null || next === '') && (prev === null || prev === undefined)) return true;
  if (typeof next === 'number' || typeof prev === 'number') return Number(next) === Number(prev);
  return String(next) === String(prev);
}

const contractSchema = z.object({
  // ระบบรันเลขที่สัญญาให้เอง ค่าที่ส่งมาจะไม่ถูกใช้
  contractNo: z.string().optional().nullable(),
  hospitalId: z.string().uuid('รหัสลูกค้าไม่ถูกต้อง').optional().nullable(),
  contractType: z.enum(['LEASE', 'PURCHASE_ORDER', 'SHORT_TERM', 'SALE']).default('LEASE'),
  title: z.string().optional().nullable(),
  startDate: dateStr.optional().nullable(),
  endDate: dateStr.optional().nullable(),
  billingCycle: z.enum(['MONTHLY', 'EVERY_10_DAYS', 'EVERY_15_DAYS']).default('MONTHLY'),
  pricingMode: z.enum(['FIXED', 'PAY_PER_USE']).default('FIXED'),
  periodAmount: nonNegativeMoney.optional().nullable(),
  unitPrice: nonNegativeMoney.optional().nullable(),
  unitName: z.string().optional().nullable(),
  paymentTermDays: z.number().int().min(0).max(365).default(30),
  vatRate: z.number().min(0).max(100).default(7),
  status: z.enum(['DRAFT', 'ACTIVE', 'COMPLETED', 'CANCELLED']).default('ACTIVE'),
  renewalOfId: z.string().uuid().optional().nullable(),
  note: z.string().optional().nullable(),
  categoryCode: z.string().max(40).optional().nullable(),
  // วันควรวางบิลที่แก้เองรายงวด ใช้แทนวันสิ้นงวดที่ระบบสร้างให้
  periodDueDates: z
    .array(z.object({ periodNo: z.number().int().positive(), dueDate: dateStr }))
    .max(1000)
    .optional(),
  equipment: z
    .array(
      z.object({
        name: z.string().min(1),
        model: z.string().optional().nullable(),
        serialNo: z.string().optional().nullable(),
        qty: z.number().int().positive().max(100000).default(1),
        note: z.string().optional().nullable(),
      }),
    )
    .optional(),
});

const mapContract = (c) => ({
  id: c.id,
  contractNo: c.contract_no,
  hospitalId: c.hospital_id,
  hospitalName: c.hospital_name,
  hospitalCode: c.hospital_code,
  repId: c.rep_id,
  repName: c.rep_name,
  regionName: c.region_name,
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
  status: c.status,
  note: c.note,
  categoryCode: c.category_code,
  totalPeriods: Number(c.total_periods || 0),
  invoicedPeriods: Number(c.invoiced_periods || 0),
  invoicedAmount: Number(c.invoiced_amount || 0),
  collectedAmount: Number(c.collected_amount || 0),
  outstandingAmount: Number(c.outstanding_amount || 0),
  remainingValue: Number(c.remaining_value || 0),
  nextDueDate: c.next_due_date,
});

// เลขที่สัญญาถัดไป รันตามเดือนของวันที่สร้าง เช่น GD-CT69-12/001
// ล็อกเลขของเดือนนั้นไว้ กันสองคนได้เลขเดียวกันพร้อมกัน
function contractPrefix() {
  const today = todayIso();
  const year = Number(today.slice(0, 4));
  return `GD-CT${String((year + 543) % 100).padStart(2, '0')}-${today.slice(5, 7)}/`;
}

// เลขที่สัญญาถัดไปที่จะได้ ใช้แสดงในหน้าจอก่อนบันทึก ไม่ล็อกเลข
async function peekContractNo(client) {
  const prefix = contractPrefix();
  const { rows } = await client.query(
    `SELECT COALESCE(MAX(substring(contract_no FROM length($1::text) + 1)::int), 0) AS n
       FROM contracts
      WHERE starts_with(contract_no, $1::text) AND substring(contract_no FROM length($1::text) + 1) ~ '^[0-9]{1,6}$'`,
    [prefix],
  );
  return `${prefix}${String(Number(rows[0].n) + 1).padStart(3, '0')}`;
}

async function nextContractNo(client) {
  const prefix = contractPrefix();
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [prefix]);
  const { rows } = await client.query(
    `SELECT COALESCE(MAX(substring(contract_no FROM length($1::text) + 1)::int), 0) AS n
       FROM contracts
      WHERE starts_with(contract_no, $1::text) AND substring(contract_no FROM length($1::text) + 1) ~ '^[0-9]{1,6}$'`,
    [prefix],
  );
  return `${prefix}${String(Number(rows[0].n) + 1).padStart(3, '0')}`;
}

export default function contractRoutes(db) {
  const router = Router();

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const params = [];
      // ปกติซ่อนสัญญาที่ยกเลิก แต่ถ้าเลือกดูสถานะไหน หรือขอดูทั้งหมดรวมที่ยกเลิก ก็แสดงด้วย
      const showCancelled = req.query.status || req.query.include_cancelled === 'true';
      const where = showCancelled ? ['TRUE'] : ["c.status <> 'CANCELLED'"];
      if (req.user.role === 'REP') {
        params.push(req.user.id);
        where.push(`h.rep_id = $${params.length}`);
      } else if (req.query.rep_id) {
        params.push(req.query.rep_id);
        where.push(`h.rep_id = $${params.length}`);
      }
      if (req.query.hospital_id) {
        params.push(req.query.hospital_id);
        where.push(`c.hospital_id = $${params.length}`);
      }
      if (req.query.region_id) {
        params.push(Number(req.query.region_id));
        where.push(`h.region_id = $${params.length}`);
      }
      if (req.query.status) {
        params.push(req.query.status);
        where.push(`c.status = $${params.length}`);
      }
      // กรองตามประเภทสัญญา เช่น สัญญาเช่า หรือสัญญาขาย
      if (req.query.type) {
        params.push(req.query.type);
        where.push(`c.contract_type::text = $${params.length}`);
      }
      if (req.query.search) {
        // ค้นได้ทั้งเลขสัญญา เลขใบแจ้งหนี้ และเลขใบเสร็จของสัญญานั้น
        where.push(searchClause(params, req.query.search, ['c.contract_no', 'h.name'], (p) => [
          `EXISTS (SELECT 1 FROM invoices i
                    LEFT JOIN receipt_items ri ON ri.invoice_id = i.id
                    LEFT JOIN receipts r ON r.id = ri.receipt_id
                   WHERE i.contract_id = c.id AND ${ilikeAny(p, ['i.invoice_no', 'r.receipt_no'])})`,
        ]));
      }

      const { rows } = await db.query(
        `SELECT c.*, h.name AS hospital_name, h.code AS hospital_code, h.rep_id,
                u.full_name AS rep_name, r.name AS region_name,
                per.total_periods, per.invoiced_periods, per.remaining_value, per.next_due_date,
                COALESCE(inv.invoiced_amount, 0) AS invoiced_amount,
                COALESCE(inv.collected_amount, 0) AS collected_amount,
                COALESCE(inv.outstanding_amount, 0) AS outstanding_amount
           FROM contracts c
           LEFT JOIN hospitals h ON h.id = c.hospital_id
           LEFT JOIN users u ON u.id = h.rep_id
           LEFT JOIN regions r ON r.id = h.region_id
           -- งวดแบบจ่ายตามใช้ยังไม่รู้ยอด ประมาณจากค่าเฉลี่ยใบแจ้งหนี้ของสัญญานั้น แบบเดียวกับหน้าภาพรวม
           LEFT JOIN LATERAL (
             SELECT AVG(i.amount) AS avg_amount FROM invoices i
              WHERE i.contract_id = c.id AND i.status <> 'CANCELLED'
           ) est ON TRUE
           LEFT JOIN LATERAL (
             SELECT COUNT(*) AS total_periods,
                    COUNT(*) FILTER (WHERE inv.invoice_id IS NOT NULL) AS invoiced_periods,
                    COALESCE(SUM(COALESCE(cp.expected_amount, est.avg_amount, 0)) FILTER (WHERE inv.invoice_id IS NULL), 0) AS remaining_value,
                    MIN(cp.due_date) FILTER (WHERE inv.invoice_id IS NULL) AS next_due_date
               FROM contract_periods cp
               LEFT JOIN LATERAL (
                 SELECT i.id AS invoice_id FROM invoices i
                  WHERE i.period_id = cp.id AND i.status <> 'CANCELLED' LIMIT 1
               ) inv ON TRUE
              WHERE cp.contract_id = c.id
           ) per ON TRUE
           LEFT JOIN LATERAL (
             SELECT SUM(v.total_amount) AS invoiced_amount,
                    SUM(v.cleared_amount) AS collected_amount,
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

  /** เลขที่สัญญาถัดไป แสดงให้ดูก่อนบันทึก */
  router.get(
    '/next-number',
    asyncHandler(async (_req, res) => {
      res.json({ next: await peekContractNo(db) });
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
                u.full_name AS rep_name, r.name AS region_name
           FROM contracts c
           LEFT JOIN hospitals h ON h.id = c.hospital_id
           LEFT JOIN users u ON u.id = h.rep_id
           LEFT JOIN regions r ON r.id = h.region_id
          WHERE c.id = $1`,
        [req.params.id],
      );
      const contract = rows[0];
      if (!contract) throw ApiError.notFound('ไม่พบสัญญา');

      const [periods, equipment, estimate] = await Promise.all([
        db.query(
          `SELECT cp.*, v.id AS invoice_id, v.invoice_no, v.total_amount, v.outstanding_amount,
                  v.payment_state, v.last_delivered_on, v.days_overdue, v.cheque_received_amount, v.cleared_amount,
                  v.due_date AS invoice_due_date,
                  (cp.due_date < CURRENT_DATE AND v.id IS NULL) AS is_overdue_uninvoiced
             FROM contract_periods cp
             LEFT JOIN v_invoice_receivable v ON v.period_id = cp.id AND v.status <> 'CANCELLED'
            WHERE cp.contract_id = $1
            ORDER BY cp.period_no`,
          [req.params.id],
        ),
        db.query('SELECT * FROM equipment WHERE contract_id = $1 ORDER BY name', [req.params.id]),
        db.query(
          `SELECT AVG(amount) AS avg_amount FROM invoices WHERE contract_id = $1 AND status <> 'CANCELLED'`,
          [req.params.id],
        ),
      ]);
      // งวดแบบจ่ายตามใช้ที่ยังไม่ออกใบ ประมาณยอดจากค่าเฉลี่ย ให้ตรงกับหน้ารายการและหน้าภาพรวม
      const avgAmount = Number(estimate.rows[0]?.avg_amount || 0);
      const estimatedRemaining = (rows) =>
        Math.round(rows.reduce((total, p) => total + Number(p.expected_amount ?? avgAmount), 0) * 100) / 100;

      // คำนวณยอดสรุปจากงวดทั้งหมด ให้ตรงกับหน้ารายการสัญญา
      const sumBy = (rows, key) =>
        Math.round(rows.reduce((total, row) => total + Number(row[key] || 0), 0) * 100) / 100;
      const invoicedRows = periods.rows.filter((p) => p.invoice_id);
      const uninvoicedRows = periods.rows.filter((p) => !p.invoice_id);
      const uninvoicedDueDates = uninvoicedRows.map((p) => p.due_date).filter(Boolean).sort();

      res.json({
        ...mapContract(contract),
        // ข้อมูลโรงพยาบาลสำหรับพิมพ์ใบสั่งซื้อ
        hospitalAddress: contract.hospital_address,
        hospitalTaxId: contract.hospital_tax_id,
        hospitalContactName: contract.hospital_contact_name,
        totalPeriods: periods.rowCount,
        invoicedPeriods: invoicedRows.length,
        invoicedAmount: sumBy(invoicedRows, 'total_amount'),
        collectedAmount: sumBy(invoicedRows, 'cleared_amount'),
        outstandingAmount: sumBy(invoicedRows, 'outstanding_amount'),
        remainingValue: estimatedRemaining(uninvoicedRows),
        nextDueDate: uninvoicedDueDates[0] || null,
        periods: periods.rows.map((p) => ({
          id: p.id,
          periodNo: p.period_no,
          periodStart: p.period_start,
          periodEnd: p.period_end,
          dueDate: p.due_date,
          invoiceDueDate: p.invoice_due_date,
          expectedAmount: p.expected_amount,
          invoiceId: p.invoice_id,
          invoiceNo: p.invoice_no,
          totalAmount: p.total_amount,
          outstandingAmount: p.outstanding_amount,
          paymentState: p.payment_state,
          lastDeliveredOn: p.last_delivered_on,
          daysOverdue: Number(p.days_overdue || 0),
          isOverdueUninvoiced: p.is_overdue_uninvoiced,
        })),
        equipment: equipment.rows.map((e) => ({
          id: e.id, name: e.name, model: e.model, serialNo: e.serial_no, qty: e.qty, note: e.note,
        })),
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
        await assertActiveCategory(client, b.categoryCode);
        const { rows } = await client.query(
          `INSERT INTO contracts
             (contract_no, hospital_id, contract_type, title, start_date, end_date, billing_cycle,
              pricing_mode, period_amount, unit_price, unit_name, payment_term_days, vat_rate,
              status, renewal_of_id, note, created_by, category_code)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
           RETURNING *`,
          [
            await nextContractNo(client), b.hospitalId ?? null, b.contractType, b.title, b.startDate ?? null, b.endDate ?? null, b.billingCycle,
            b.pricingMode, b.periodAmount ?? null, b.unitPrice ?? null, b.unitName ?? null,
            b.paymentTermDays, b.vatRate, b.status, b.renewalOfId ?? null, b.note ?? null, req.user.id,
            b.categoryCode || null,
          ],
        );
        const contract = rows[0];
        const periodCount = await regeneratePeriods(client, contract);
        await applyPeriodDueDates(client, contract.id, b.periodDueDates);
        for (const e of b.equipment || []) {
          await client.query(
            `INSERT INTO equipment (contract_id, name, model, serial_no, qty, note) VALUES ($1,$2,$3,$4,$5,$6)`,
            [contract.id, e.name, e.model ?? null, e.serialNo ?? null, e.qty, e.note ?? null],
          );
        }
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
      const result = await db.tx(async (client) => {
        const { rows } = await client.query('SELECT * FROM contracts WHERE id = $1 FOR UPDATE', [req.params.id]);
        const current = rows[0];
        if (!current) throw ApiError.notFound('ไม่พบสัญญา');
        // เลขที่สัญญาระบบเป็นคนออก บันทึกแล้วแก้ไม่ได้
        if (b.contractNo !== undefined && b.contractNo !== current.contract_no) {
          throw ApiError.badRequest('เลขที่สัญญาแก้ไขไม่ได้');
        }
        delete b.contractNo;
        if (b.categoryCode && b.categoryCode !== current.category_code) await assertActiveCategory(client, b.categoryCode);

        const sets = [];
        const params = [];
        for (const [key, col] of Object.entries(COLUMN_OF)) {
          if (b[key] !== undefined) {
            params.push(b[key]);
            sets.push(`${col} = $${params.length}`);
          }
        }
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

        // เงื่อนไขที่กระทบยอดเงินหรืองวด ถ้าเปลี่ยนจริงต้องสร้างงวดใหม่และออกบิลใหม่
        const changedTerms = TERM_FIELDS.filter(([key, col]) => b[key] !== undefined && !sameValue(b[key], current[col]));
        // เปลี่ยนแค่วันสิ้นสุด เช่น ปิดสัญญาที่ไม่มีวันสิ้นสุด ปรับงวดท้ายโดยไม่ยกเลิกใบแจ้งหนี้เดิม
        const onlyEndDate = changedTerms.length === 1 && changedTerms[0][0] === 'endDate' && !!contract.start_date;
        const termsChanged = changedTerms.length > 0 && !onlyEndDate;
        if (onlyEndDate) await syncPeriods(client, contract);

        let regenerated = false;
        let cancelledInvoices = [];
        if (termsChanged) {
          const { rows: active } = await client.query(
            `SELECT i.id, i.invoice_no, i.total_amount,
                    (SELECT COUNT(*) FROM cheque_allocations a JOIN cheques ch ON ch.id = a.cheque_id
                      WHERE a.invoice_id = i.id AND ch.status NOT IN ('BOUNCED', 'RETURNED', 'CANCELLED'))::int AS cheque_count,
                    (SELECT COUNT(*) FROM invoice_payments ip WHERE ip.invoice_id = i.id)::int AS payment_count,
                    (SELECT r.receipt_no FROM receipt_items ri JOIN receipts r ON r.id = ri.receipt_id
                      WHERE ri.invoice_id = i.id AND ri.is_active LIMIT 1) AS receipt_no
               FROM invoices i WHERE i.contract_id = $1 AND i.status <> 'CANCELLED'
              ORDER BY i.invoice_no FOR UPDATE OF i`,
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
          const { rows: oldEquipment } = await client.query(
            'DELETE FROM equipment WHERE contract_id = $1 RETURNING name, model, serial_no, qty',
            [contract.id],
          );
          for (const e of b.equipment) {
            await client.query(
              `INSERT INTO equipment (contract_id, name, model, serial_no, qty, note) VALUES ($1,$2,$3,$4,$5,$6)`,
              [contract.id, e.name.trim(), e.model ?? null, e.serialNo ?? null, e.qty, e.note ?? null],
            );
          }
          equipmentChange = { before: equipmentText(oldEquipment), after: equipmentText(b.equipment) };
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
                  EXISTS (SELECT 1 FROM invoices i WHERE i.period_id = cp.id AND i.status <> 'CANCELLED') AS invoiced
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

  /** ต่อสัญญาใหม่จากสัญญาเดิม (คัดลอกเงื่อนไข + เครื่อง) */
  router.post(
    '/:id/renew',
    authorize('ADMIN', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const b = onlySent(parse(contractSchema.partial({ contractNo: true, hospitalId: true }).extend({
        startDate: dateStr,
        endDate: dateStr,
      }), req.body), req.body);

      const created = await db.tx(async (client) => {
        const { rows } = await client.query('SELECT * FROM contracts WHERE id = $1', [req.params.id]);
        const prev = rows[0];
        if (!prev) throw ApiError.notFound('ไม่พบสัญญาเดิม');
        if (prev.status === 'CANCELLED') throw ApiError.conflict('สัญญานี้ถูกยกเลิกแล้ว ต่อสัญญาไม่ได้');
        // สัญญาต่อเนื่องต้องเริ่มหลังวันสิ้นสุดสัญญาเดิม ไม่อย่างนั้นจะมีงวดซ้อนกันและเก็บเงินซ้ำ
        if (b.startDate <= prev.end_date) {
          throw ApiError.badRequest('สัญญาต่อเนื่องต้องเริ่มหลังวันสิ้นสุดสัญญาเดิม');
        }

        const { rows: newRows } = await client.query(
          `INSERT INTO contracts
             (contract_no, hospital_id, contract_type, title, start_date, end_date, billing_cycle,
              pricing_mode, period_amount, unit_price, unit_name, payment_term_days, vat_rate, status,
              renewal_of_id, note, created_by, category_code)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'ACTIVE',$14,$15,$16,$17)
           RETURNING *`,
          [
            await nextContractNo(client), b.hospitalId || prev.hospital_id, b.contractType || prev.contract_type,
            b.title ?? prev.title, b.startDate, b.endDate, b.billingCycle || prev.billing_cycle,
            b.pricingMode || prev.pricing_mode, b.periodAmount ?? prev.period_amount,
            b.unitPrice ?? prev.unit_price, b.unitName ?? prev.unit_name,
            b.paymentTermDays ?? prev.payment_term_days, b.vatRate ?? prev.vat_rate,
            prev.id, b.note ?? null, req.user.id, b.categoryCode ?? prev.category_code,
          ],
        );
        const contract = newRows[0];
        const periodCount = await regeneratePeriods(client, contract);
        await client.query(
          `INSERT INTO equipment (contract_id, name, model, serial_no, qty, note)
           SELECT $1, name, model, serial_no, qty, note FROM equipment WHERE contract_id = $2`,
          [contract.id, prev.id],
        );
        return { contract, periodCount };
      });

      await audit(db, req, {
        action: 'RENEW',
        entityType: 'CONTRACT',
        entityId: created.contract.id,
        payload: { from: req.params.id, contractNo: created.contract.contract_no, periods: created.periodCount },
      });
      res.status(201).json({ id: created.contract.id, contractNo: created.contract.contract_no, periodCount: created.periodCount });
    }),
  );

  router.delete(
    '/:id',
    authorize('ADMIN', 'MANAGER'),
    asyncHandler(async (req, res) => {
      // ยกเลิกสัญญาไม่ได้ ถ้ายังมีใบแจ้งหนี้ค้างชำระ เพราะหนี้นั้นยังต้องเก็บ
      // ต้องรับชำระหรือยกเลิกใบแจ้งหนี้ให้หมดก่อน สัญญาที่ยกเลิกจะได้ไม่มีหนี้ค้างซ่อนอยู่
      const open = await db.query(
        `SELECT COUNT(*)::int AS n, COALESCE(SUM(outstanding_amount), 0) AS amount
           FROM v_invoice_receivable WHERE contract_id = $1 AND status <> 'CANCELLED' AND outstanding_amount > 0`,
        [req.params.id],
      );
      if (open.rows[0].n > 0) {
        throw ApiError.conflict(
          `สัญญานี้ยังมีใบแจ้งหนี้ค้างชำระ ${open.rows[0].n} ใบ กรุณารับชำระหรือยกเลิกใบแจ้งหนี้ก่อนยกเลิกสัญญา`,
        );
      }
      // บันทึกการใช้งานเฉพาะเมื่อยกเลิกได้จริง
      const upd = await db.query(
        `UPDATE contracts SET status = 'CANCELLED' WHERE id = $1 AND status <> 'CANCELLED'
         RETURNING contract_no, status`,
        [req.params.id],
      );
      if (!upd.rowCount) {
        const exists = await db.query('SELECT 1 FROM contracts WHERE id = $1', [req.params.id]);
        if (!exists.rowCount) throw ApiError.notFound('ไม่พบสัญญา');
        throw ApiError.conflict('สัญญานี้ถูกยกเลิกไปแล้ว');
      }
      await audit(db, req, {
        action: 'CANCEL',
        entityType: 'CONTRACT',
        entityId: req.params.id,
        payload: { contractNo: upd.rows[0].contract_no },
      });
      res.json({ ok: true });
    }),
  );

  return router;
}

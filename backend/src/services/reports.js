/**
 * บริการคำนวณรายงาน/สรุปภาพรวม
 *
 * หลักการคิด (ตรงตามข้อกำหนดธุรกิจ)
 * - งวดที่เลยกำหนดวางบิล = งวดที่ due_date (วันสิ้นงวด) ผ่านไปแล้ว และยังไม่มีใบแจ้งหนี้ที่ใช้งานอยู่
 * - มูลค่าคงเหลือในสัญญา = ผลรวมของงวดที่ยังไม่แจ้งหนี้ × มูลค่างวด
 *     FIXED        → period_amount
 *     PAY_PER_USE  → ค่าเฉลี่ยยอดใบแจ้งหนี้ต่องวดของสัญญานั้น (ถ้ายังไม่มีประวัติ = 0)
 * - รับเช็คแล้ว = มีเช็คที่ยังไม่ถูกคืน/เด้ง ผูกกับใบแจ้งหนี้
 * - อายุหนี้ (aging) นับเป็นเดือนตามปฏิทิน จากเดือนที่ออกใบแจ้งหนี้ ถึงเดือนปัจจุบัน แบ่งเป็น 0-2, 3-5, 6-8 และ 9 เดือนขึ้นไป
 */

import { todayIso } from '../lib/dates.js';
import { ilikeAny } from '../lib/query.js';

const num = (v) => (v === null || v === undefined ? 0 : Number(v));
const round2 = (v) => Math.round(num(v) * 100) / 100;

class Params {
  constructor() {
    this.values = [];
  }
  add(value) {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

// ตัวกรองหมวดหมู่ รับ 3 แบบ คือ รหัสหมวด, NOT:รหัสหมวด คือทุกหมวดยกเว้นหมวดนั้น และ NONE คือยังไม่ระบุหมวด
function categoryPart(p, category, column) {
  if (!category || !column) return null;
  if (category === 'NONE') return `${column} IS NULL`;
  if (category.startsWith('NOT:')) return `(${column} IS NULL OR ${column} <> ${p.add(category.slice(4))})`;
  return `${column} = ${p.add(category)}`;
}

// ขอบเขตข้อมูลตามภาค ผู้แทน โรงพยาบาล สัญญา และหมวดหมู่
// หมวดหมู่ใช้คอลัมน์ที่ส่งมา รายงานตามใบแจ้งหนี้ใช้หมวดของใบ รายงานตามงวดใช้หมวดของสัญญา
function scopeClause(p, { repId, regionId, hospitalId, contractId, category } = {}, prefix = 'h', categoryColumn = null) {
  const parts = [];
  const cat = categoryPart(p, category, categoryColumn);
  if (cat) parts.push(cat);
  if (repId) parts.push(`${prefix}.rep_id = ${p.add(repId)}`);
  if (regionId) parts.push(`${prefix}.region_id = ${p.add(regionId)}`);
  if (hospitalId) parts.push(`${prefix}.id = ${p.add(hospitalId)}`);
  if (contractId) parts.push(`c.id = ${p.add(contractId)}`);
  return parts.length ? ` AND ${parts.join(' AND ')}` : '';
}

// จำกัดจำนวนแถวเฉพาะเมื่อขอมา ถ้าไม่ส่งจำนวนมา ส่งกลับครบทุกแถว
function limitClause(p, value) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? `LIMIT ${p.add(n)}` : '';
}

// กรองช่วงวันที่ออกใบแจ้งหนี้ ใบที่ไม่มีวันที่ออกนับรวมทุกครั้ง
// เพราะเป็นหนี้จริงที่ไม่รู้ว่าอยู่เดือนไหน จะได้ไม่หายจากรายงาน
function issueDateClause(p, column, filters) {
  const inner = dateClause(p, column, filters);
  return inner ? ` AND (${column} IS NULL OR (${inner.replace(/^ AND /, '')}))` : '';
}

function dateClause(p, column, { dateFrom, dateTo } = {}) {
  const parts = [];
  if (dateFrom) parts.push(`${column} >= ${p.add(dateFrom)}`);
  if (dateTo) parts.push(`${column} <= ${p.add(dateTo)}`);
  return parts.length ? ` AND ${parts.join(' AND ')}` : '';
}

// งวดสัญญา ณ วันที่เลือก งวดที่ออกใบแจ้งหนี้หลังวันนั้น ถือว่ายังไม่ได้แจ้งหนี้
const periodsCte = (asOfRef) => `
  base AS (
    SELECT cp.id, cp.contract_id, cp.period_no, cp.period_start, cp.period_end, cp.due_date,
           cp.expected_amount, c.pricing_mode, c.period_amount,
           inv.invoice_id,
           COALESCE(cp.expected_amount, est.avg_amount, 0) AS estimated_amount
      FROM contract_periods cp
      JOIN contracts c ON c.id = cp.contract_id
      JOIN hospitals h ON h.id = c.hospital_id
      LEFT JOIN LATERAL (
             SELECT i.id AS invoice_id FROM invoices i
              WHERE i.period_id = cp.id AND i.status <> 'CANCELLED' AND i.issue_date <= ${asOfRef}::date
              LIMIT 1
           ) inv ON TRUE
      LEFT JOIN LATERAL (
             SELECT AVG(i.amount) AS avg_amount FROM invoices i
              WHERE i.contract_id = cp.contract_id AND i.status <> 'CANCELLED'
           ) est ON TRUE
     WHERE c.status <> 'CANCELLED'
`;

// ใบแจ้งหนี้ ณ วันที่เลือก ใช้แทน v_invoice_receivable ในรายงาน ตัวเลขทุกตัวจะได้อิงวันเดียวกัน
// นับเฉพาะใบที่ออกภายในวันนั้น เช็คที่รับภายในวันนั้น การส่งภายในวันนั้น และอายุหนี้นับถึงวันนั้น
// เช็คนับว่าเงินเข้า เมื่อวันที่เงินเข้าอยู่ภายในวันที่เลือก
function invoicesAsOfCte(asOfRef) {
  return `inv AS (
    SELECT i.id, i.invoice_no, i.hospital_id, i.contract_id, i.period_id,
           i.issue_date, rcv.due_date, i.amount, i.total_amount, i.status,
           i.category_code, i.wht_amount,
           -- เช็คที่รับแล้วแต่เงินยังไม่เข้า
           (COALESCE(paid.allocated, 0) - COALESCE(paid.cleared, 0))::numeric(14,2) AS pending_cheque_amount,
           (COALESCE(paid.allocated, 0) + COALESCE(oth.paid, 0))::numeric(14,2) AS cheque_received_amount,
           (COALESCE(paid.cleared, 0) + COALESCE(oth.paid, 0) + i.wht_amount)::numeric(14,2) AS cleared_amount,
           -- หนี้ค้างนับจากเช็คที่เงินเข้าแล้ว เงินโอน และยอดหัก ณ ที่จ่าย
           (i.total_amount - COALESCE(paid.cleared, 0) - COALESCE(oth.paid, 0) - i.wht_amount)::numeric(14,2) AS outstanding_amount,
           (i.total_amount - COALESCE(paid.allocated, 0) - COALESCE(oth.paid, 0) - i.wht_amount)::numeric(14,2) AS unallocated_amount,
           deliv.last_delivered_on,
           COALESCE(att.n, 0) AS attachment_count,
           COALESCE(GREATEST(${asOfRef}::date - rcv.due_date, 0), 0) AS days_overdue,
           CASE
             WHEN i.status = 'CANCELLED' THEN 'CANCELLED'
             WHEN COALESCE(paid.cleared, 0) + COALESCE(oth.paid, 0) + i.wht_amount >= i.total_amount THEN 'PAID'
             WHEN COALESCE(paid.allocated, 0) + COALESCE(oth.paid, 0) + i.wht_amount >= i.total_amount THEN 'AWAITING_CLEARANCE'
             WHEN COALESCE(paid.cleared, 0) + COALESCE(oth.paid, 0) > 0 THEN 'PARTIAL'
             WHEN COALESCE(paid.allocated, 0) > 0 THEN 'AWAITING_CLEARANCE'
             WHEN deliv.last_delivered_on IS NOT NULL THEN 'SENT'
             ELSE 'NOT_SENT'
           END AS payment_state
      FROM invoices i
      LEFT JOIN LATERAL (
        SELECT SUM(a.amount) AS allocated,
               SUM(CASE WHEN ch.status = 'CLEARED' AND COALESCE(ch.cleared_date, ch.received_date) <= ${asOfRef}::date
                        THEN a.amount ELSE 0 END) AS cleared
          FROM cheque_allocations a JOIN cheques ch ON ch.id = a.cheque_id
         WHERE a.invoice_id = i.id AND ch.status NOT IN ('BOUNCED', 'RETURNED', 'CANCELLED')
           AND ch.received_date <= ${asOfRef}::date
      ) paid ON TRUE
      LEFT JOIN LATERAL (
        SELECT SUM(ip.amount) AS paid FROM invoice_payments ip
         WHERE ip.invoice_id = i.id AND (ip.paid_on IS NULL OR ip.paid_on <= ${asOfRef}::date)
      ) oth ON TRUE
      LEFT JOIN LATERAL (
        SELECT MAX(d.delivered_on) AS last_delivered_on FROM invoice_deliveries d
         WHERE d.invoice_id = i.id AND d.status <> 'RETURNED' AND d.delivered_on <= ${asOfRef}::date
      ) deliv ON TRUE
      LEFT JOIN LATERAL (
        SELECT COUNT(*) AS n FROM attachments at WHERE at.entity_type = 'INVOICE' AND at.entity_id = i.id
      ) att ON TRUE
      -- วันครบกำหนด ณ วันที่เลือก นับจากวันที่โรงพยาบาลได้รับครั้งแรกภายในวันนั้น
      -- การส่งให้ผู้แทนไม่นับ
      LEFT JOIN LATERAL (
        SELECT MIN(d.delivered_on)
               + COALESCE((SELECT ct.payment_term_days FROM contracts ct WHERE ct.id = i.contract_id), i.payment_term_days, 30) AS due_date
          FROM invoice_deliveries d
         WHERE d.invoice_id = i.id AND d.status IN ('DELIVERED', 'ACKNOWLEDGED') AND d.recipient_type = 'HOSPITAL'
           AND d.delivered_on <= ${asOfRef}::date
        HAVING MIN(d.delivered_on) IS NOT NULL
      ) rcv ON TRUE
     WHERE (i.issue_date IS NULL OR i.issue_date <= ${asOfRef}::date)
  )`;
}

export function createReportsService(db) {
  async function periodMetrics(filters = {}) {
    const p = new Params();
    const filter = scopeClause(p, filters, 'h', 'c.category_code');
    // เลือกช่วงเดือนแล้ว นับเฉพาะงวดที่เริ่มในช่วงนั้น
    const dates = dateClause(p, 'cp.period_start', filters);
    const asOf = p.add(filters.asOf || todayIso());

    const sql = `
      WITH ${periodsCte(asOf)} ${filter} ${dates}
      )
      SELECT
        COUNT(*)::int                                                              AS total_periods,
        COUNT(invoice_id)::int                                                     AS invoiced_periods,
        (COUNT(*) - COUNT(invoice_id))::int                                        AS not_invoiced_periods,
        COUNT(*) FILTER (WHERE invoice_id IS NULL AND period_start <= ${asOf})::int AS due_not_invoiced_periods,
        COALESCE(SUM(estimated_amount) FILTER (WHERE invoice_id IS NULL AND period_start <= ${asOf}), 0) AS due_not_invoiced_amount,
        COALESCE(SUM(estimated_amount) FILTER (WHERE invoice_id IS NULL), 0)       AS remaining_value,
        COUNT(*) FILTER (WHERE invoice_id IS NULL AND due_date <= ${asOf} AND due_date > ${asOf} - 30)::int AS overdue_1_30,
        COUNT(*) FILTER (WHERE invoice_id IS NULL AND due_date <= ${asOf} - 30 AND due_date > ${asOf} - 60)::int AS overdue_31_60,
        COUNT(*) FILTER (WHERE invoice_id IS NULL AND due_date <= ${asOf} - 60)::int AS overdue_60_plus
      FROM base`;
    const { rows } = await db.query(sql, p.values);
    const r = rows[0] || {};
    return {
      totalPeriods: num(r.total_periods),
      invoicedPeriods: num(r.invoiced_periods),
      notInvoicedPeriods: num(r.not_invoiced_periods),
      dueNotInvoicedPeriods: num(r.due_not_invoiced_periods),
      dueNotInvoicedAmount: round2(r.due_not_invoiced_amount),
      remainingValue: round2(r.remaining_value),
    };
  }

  async function invoiceMetrics(filters = {}) {
    const p = new Params();
    const filter = scopeClause(p, filters, 'h', 'v.category_code');
    const dates = issueDateClause(p, 'v.issue_date', filters);
    const asOf = p.add(filters.asOf || todayIso());

    const sql = `
      WITH ${invoicesAsOfCte(asOf)}
      SELECT
        COUNT(*) FILTER (WHERE v.status <> 'CANCELLED')::int AS invoice_count,
        COALESCE(SUM(v.total_amount) FILTER (WHERE v.status <> 'CANCELLED'), 0) AS invoice_amount,
        COUNT(*) FILTER (WHERE v.status <> 'CANCELLED' AND v.last_delivered_on IS NOT NULL)::int AS delivered_count,
        COALESCE(SUM(v.total_amount) FILTER (WHERE v.status <> 'CANCELLED' AND v.last_delivered_on IS NOT NULL), 0) AS delivered_amount,
        COUNT(*) FILTER (WHERE v.status <> 'CANCELLED' AND v.last_delivered_on IS NULL)::int AS undelivered_count,
        COALESCE(SUM(v.total_amount) FILTER (WHERE v.status <> 'CANCELLED' AND v.last_delivered_on IS NULL), 0) AS undelivered_amount,
        -- รับชำระแล้ว นับเฉพาะเงินที่เข้าแล้ว เช็คที่ยังไม่เข้าไม่นับ
        COUNT(*) FILTER (WHERE v.status <> 'CANCELLED' AND v.cleared_amount > 0)::int AS cheque_count,
        COALESCE(SUM(v.cleared_amount) FILTER (WHERE v.status <> 'CANCELLED'), 0) AS cheque_amount,
        COALESCE(SUM(v.cleared_amount) FILTER (WHERE v.status <> 'CANCELLED'), 0) AS cleared_amount,
        COUNT(*) FILTER (WHERE v.status <> 'CANCELLED' AND v.outstanding_amount > 0)::int AS awaiting_count,
        COALESCE(SUM(v.outstanding_amount) FILTER (WHERE v.status <> 'CANCELLED'), 0) AS awaiting_amount,
        COUNT(*) FILTER (WHERE v.status <> 'CANCELLED' AND v.days_overdue > 0 AND v.outstanding_amount > 0)::int AS overdue_count,
        COALESCE(SUM(v.outstanding_amount) FILTER (WHERE v.status <> 'CANCELLED' AND v.days_overdue > 0), 0) AS overdue_amount,
        COUNT(*) FILTER (WHERE v.status <> 'CANCELLED' AND v.attachment_count = 0)::int AS invoices_without_file,
        COALESCE(SUM(v.pending_cheque_amount) FILTER (WHERE v.status <> 'CANCELLED'), 0) AS pending_cheque_amount
      FROM inv v
      JOIN hospitals h ON h.id = v.hospital_id
      LEFT JOIN contracts c ON c.id = v.contract_id
      WHERE TRUE ${filter} ${dates}`;
    const { rows } = await db.query(sql, p.values);
    const r = rows[0] || {};
    return {
      invoiceCount: num(r.invoice_count),
      invoiceAmount: round2(r.invoice_amount),
      deliveredCount: num(r.delivered_count),
      deliveredAmount: round2(r.delivered_amount),
      undeliveredCount: num(r.undelivered_count),
      undeliveredAmount: round2(r.undelivered_amount),
      chequeCount: num(r.cheque_count),
      chequeAmount: round2(r.cheque_amount),
      clearedAmount: round2(r.cleared_amount),
      awaitingCount: num(r.awaiting_count),
      awaitingAmount: round2(r.awaiting_amount),
      overdueCount: num(r.overdue_count),
      overdueAmount: round2(r.overdue_amount),
      invoicesWithoutFile: num(r.invoices_without_file),
      pendingChequeAmount: round2(r.pending_cheque_amount),
    };
  }

  async function aging(filters = {}) {
    const p = new Params();
    const filter = scopeClause(p, filters, 'h', 'v.category_code');
    const dates = issueDateClause(p, 'v.issue_date', filters);
    const asOf = p.add(filters.asOf || todayIso());
    const sql = `
      WITH ${invoicesAsOfCte(asOf)}
      -- นับเดือนตามปฏิทิน จากเดือนที่ออกใบแจ้งหนี้ถึงเดือนของวันที่ดูรายงาน แบบเดียวกับหน้ากราฟการจ่ายเงิน
      SELECT
        CASE
          WHEN months IS NULL THEN 'NONE'
          WHEN months <= 2 THEN 'M0_2'
          WHEN months <= 5 THEN 'M3_5'
          WHEN months <= 8 THEN 'M6_8'
          ELSE 'M9'
        END AS bucket,
        COUNT(*)::int AS count,
        COALESCE(SUM(v.outstanding_amount), 0) AS amount
      FROM (
        SELECT v.*,
               (EXTRACT(YEAR FROM ${asOf}::date) * 12 + EXTRACT(MONTH FROM ${asOf}::date))
             - (EXTRACT(YEAR FROM v.issue_date) * 12 + EXTRACT(MONTH FROM v.issue_date)) AS months
          FROM inv v
      ) v
      JOIN hospitals h ON h.id = v.hospital_id
      LEFT JOIN contracts c ON c.id = v.contract_id
      WHERE v.status <> 'CANCELLED' AND v.outstanding_amount > 0 ${filter} ${dates}
      GROUP BY 1`;
    const { rows } = await db.query(sql, p.values);
    const labels = {
      M0_2: '0-2 เดือน',
      M3_5: '3-5 เดือน',
      M6_8: '6-8 เดือน',
      M9: '9 เดือนขึ้นไป',
      NONE: 'ไม่มีวันที่ออก',
    };
    const map = new Map(rows.map((r) => [r.bucket, r]));
    // กลุ่มไม่มีวันที่ออก แสดงเฉพาะเมื่อมีใบ
    const order = ['M0_2', 'M3_5', 'M6_8', 'M9', ...(map.has('NONE') ? ['NONE'] : [])];
    return order.map((key) => {
      const hit = map.get(key);
      return {
        bucket: key,
        label: labels[key],
        count: num(hit?.count),
        amount: round2(hit?.amount),
      };
    });
  }

  async function contractSummary(filters = {}) {
    const p = new Params();
    const filter = scopeClause(p, filters, 'h', 'c.category_code');
    const asOf = p.add(filters.asOf || todayIso());
    const sql = `
      SELECT
        COUNT(*) FILTER (WHERE c.status = 'ACTIVE')::int AS active_count,
        COUNT(*) FILTER (WHERE c.status <> 'CANCELLED' AND c.end_date < ${asOf})::int AS expired_count,
        COUNT(*) FILTER (WHERE c.status <> 'CANCELLED' AND c.end_date BETWEEN ${asOf} AND ${asOf}::date + 90)::int AS expiring_soon
      FROM contracts c
      JOIN hospitals h ON h.id = c.hospital_id
      WHERE c.status <> 'CANCELLED' ${filter}`;
    const { rows } = await db.query(sql, p.values);
    const r = rows[0] || {};
    return {
      activeCount: num(r.active_count),
      expiredCount: num(r.expired_count),
      expiringSoonCount: num(r.expiring_soon),
    };
  }

  /** รายงานแยกตามผู้แทน (dimension = 'rep') หรือตามโรงพยาบาล (dimension = 'hospital') */
  async function grouped(filters = {}, dimension = 'rep') {
    const isRep = dimension === 'rep';
    const asOf = filters.asOf || todayIso();
    const groupExpr = isRep ? 'h.rep_id' : 'h.id';

    // --- 1) ตัวชี้วัดจากใบแจ้งหนี้ ---
    const p1 = new Params();
    const filter1 = scopeClause(p1, filters, 'h', 'v.category_code');
    const dates1 = issueDateClause(p1, 'v.issue_date', filters);
    const asOf1 = p1.add(asOf);
    const invSql = `
      WITH ${invoicesAsOfCte(asOf1)}
      SELECT
        ${groupExpr} AS group_id,
        ${isRep ? "COALESCE(u.full_name, 'ยังไม่กำหนดผู้แทน')" : 'h.name'} AS group_name,
        ${isRep ? 'r.name' : "COALESCE(u.full_name, 'ยังไม่กำหนดผู้แทน')"} AS sub_label,
        COUNT(DISTINCT h.id)::int AS hospital_count,
        COUNT(*) FILTER (WHERE v.status <> 'CANCELLED')::int AS invoice_count,
        COALESCE(SUM(v.total_amount) FILTER (WHERE v.status <> 'CANCELLED'), 0) AS invoice_amount,
        COALESCE(SUM(v.cleared_amount) FILTER (WHERE v.status <> 'CANCELLED'), 0) AS cheque_amount,
        COALESCE(SUM(v.outstanding_amount) FILTER (WHERE v.status <> 'CANCELLED'), 0) AS awaiting_amount,
        COUNT(*) FILTER (WHERE v.status <> 'CANCELLED' AND v.days_overdue > 0 AND v.outstanding_amount > 0)::int AS overdue_count,
        COALESCE(SUM(v.outstanding_amount) FILTER (WHERE v.status <> 'CANCELLED' AND v.days_overdue > 0), 0) AS overdue_amount
      FROM inv v
      JOIN hospitals h ON h.id = v.hospital_id
      LEFT JOIN contracts c ON c.id = v.contract_id
      ${isRep ? 'LEFT JOIN users u ON u.id = h.rep_id LEFT JOIN regions r ON r.id = u.region_id' : 'LEFT JOIN users u ON u.id = h.rep_id'}
      WHERE TRUE ${filter1} ${dates1}
      GROUP BY 1,2,3`;

    // --- 2) ตัวชี้วัดจากงวดสัญญา ---
    const p2 = new Params();
    const filter2 = scopeClause(p2, filters, 'h', 'c.category_code');
    // เลือกช่วงเดือนแล้ว นับเฉพาะงวดที่เริ่มในช่วงนั้น เหมือนตัวชี้วัดงวดในหน้าภาพรวม
    const dates2 = dateClause(p2, 'cp.period_start', filters);
    const asOfRef = p2.add(asOf);
    const perSql = `
      WITH ${periodsCte(asOfRef)} ${filter2} ${dates2}
      )
      SELECT ${groupExpr} AS group_id,
             ${isRep ? "COALESCE(u.full_name, 'ยังไม่กำหนดผู้แทน')" : 'h.name'} AS group_name,
             ${isRep ? 'r.name' : "COALESCE(u.full_name, 'ยังไม่กำหนดผู้แทน')"} AS sub_label,
             COUNT(DISTINCT h.id)::int AS hospital_count,
             COUNT(*)::int AS total_periods,
             COUNT(invoice_id)::int AS invoiced_periods,
             COUNT(*) FILTER (WHERE invoice_id IS NULL AND period_start <= ${asOfRef}::date)::int AS due_not_invoiced_periods,
             COALESCE(SUM(estimated_amount) FILTER (WHERE invoice_id IS NULL AND period_start <= ${asOfRef}::date), 0) AS due_not_invoiced_amount,
             COALESCE(SUM(estimated_amount) FILTER (WHERE invoice_id IS NULL), 0) AS remaining_value
        FROM base
        JOIN contracts c ON c.id = base.contract_id
        JOIN hospitals h ON h.id = c.hospital_id
        ${isRep ? 'LEFT JOIN users u ON u.id = h.rep_id LEFT JOIN regions r ON r.id = u.region_id' : 'LEFT JOIN users u ON u.id = h.rep_id'}
       GROUP BY 1, 2, 3`;

    const [inv, per] = await Promise.all([
      db.query(invSql, p1.values),
      db.query(perSql, p2.values),
    ]);

    const perMap = new Map(per.rows.map((r) => [String(r.group_id), r]));
    const rows = inv.rows.map((r) => {
      const pm = perMap.get(String(r.group_id)) || {};
      return {
        id: r.group_id,
        name: r.group_name,
        subLabel: r.sub_label,
        hospitalCount: num(r.hospital_count),
        invoiceCount: num(r.invoice_count),
        invoiceAmount: round2(r.invoice_amount),
        chequeAmount: round2(r.cheque_amount),
        awaitingAmount: round2(r.awaiting_amount),
        invoiceOverdueCount: num(r.overdue_count),
        invoiceOverdueAmount: round2(r.overdue_amount),
        totalPeriods: num(pm.total_periods),
        invoicedPeriods: num(pm.invoiced_periods),
        dueNotInvoicedPeriods: num(pm.due_not_invoiced_periods),
        dueNotInvoicedAmount: round2(pm.due_not_invoiced_amount),
        remainingValue: round2(pm.remaining_value),
        collectionRate: num(r.invoice_amount) > 0 ? round2((num(r.cheque_amount) / num(r.invoice_amount)) * 100) : 0,
      };
    });

    // ผู้แทนหรือโรงพยาบาลที่ยังไม่มีใบแจ้งหนี้เลย แต่มีงวดในสัญญา ต้องแสดงด้วย
    // ใช้ชื่อจริงของผู้แทนหรือโรงพยาบาล ทั้งรายงานตามผู้แทนและตามโรงพยาบาล
    for (const pr of per.rows) {
      const key = String(pr.group_id);
      if (!rows.some((r) => String(r.id) === key)) {
        rows.push({
          id: pr.group_id,
          name: pr.group_name,
          subLabel: pr.sub_label ?? '',
          hospitalCount: num(pr.hospital_count),
          invoiceCount: 0,
          invoiceAmount: 0,
          chequeAmount: 0,
          awaitingAmount: 0,
          invoiceOverdueCount: 0,
          invoiceOverdueAmount: 0,
          totalPeriods: num(pr.total_periods),
          invoicedPeriods: num(pr.invoiced_periods),
          dueNotInvoicedPeriods: num(pr.due_not_invoiced_periods),
          dueNotInvoicedAmount: round2(pr.due_not_invoiced_amount),
          remainingValue: round2(pr.remaining_value),
          collectionRate: 0,
        });
      }
    }

    return rows;
  }

  /** จำนวนเช็คที่รับแล้วแต่เงินยังไม่เข้า ณ วันที่เลือก นับเฉพาะเช็คที่ตัดชำระใบแจ้งหนี้ในขอบเขตที่เลือก */
  async function pendingCheques(filters = {}) {
    const p = new Params();
    const filter = scopeClause(p, filters, 'h', 'i.category_code');
    const dates = issueDateClause(p, 'i.issue_date', filters);
    const asOf = p.add(filters.asOf || todayIso());
    const { rows } = await db.query(
      `SELECT COUNT(DISTINCT ch.id)::int AS cheque_count
         FROM cheque_allocations a
         JOIN cheques ch ON ch.id = a.cheque_id
         JOIN invoices i ON i.id = a.invoice_id
         JOIN hospitals h ON h.id = i.hospital_id
         LEFT JOIN contracts c ON c.id = i.contract_id
        WHERE i.status <> 'CANCELLED' AND ch.received_date <= ${asOf}::date
          AND (ch.status IN ('RECEIVED', 'DEPOSITED')
               OR (ch.status = 'CLEARED' AND COALESCE(ch.cleared_date, ch.received_date) > ${asOf}::date))
          ${filter} ${dates}`,
      p.values,
    );
    return num(rows[0]?.cheque_count);
  }

  /** สรุปตามหมวดหมู่สินค้า ใบที่ยังไม่ระบุหมวดรวมไว้แถวเดียว */
  async function byCategory(filters = {}) {
    const p = new Params();
    const filter = scopeClause(p, filters, 'h', 'v.category_code');
    const dates = issueDateClause(p, 'v.issue_date', filters);
    const asOf = p.add(filters.asOf || todayIso());
    const { rows } = await db.query(
      `WITH ${invoicesAsOfCte(asOf)}
       SELECT v.category_code, pc.name AS category_name, MIN(pc.sort_order) AS sort_order,
              COUNT(*)::int AS invoice_count,
              COALESCE(SUM(v.total_amount), 0) AS invoice_amount,
              COALESCE(SUM(v.cleared_amount), 0) AS received_amount,
              COALESCE(SUM(v.outstanding_amount), 0) AS outstanding_amount,
              COUNT(*) FILTER (WHERE v.outstanding_amount > 0)::int AS outstanding_count,
              COALESCE(SUM(v.outstanding_amount) FILTER (WHERE v.days_overdue > 0), 0) AS overdue_amount,
              COALESCE(SUM(v.pending_cheque_amount), 0) AS pending_cheque_amount
         FROM inv v
         JOIN hospitals h ON h.id = v.hospital_id
         LEFT JOIN contracts c ON c.id = v.contract_id
         LEFT JOIN product_categories pc ON pc.code = v.category_code
        WHERE v.status <> 'CANCELLED' ${filter} ${dates}
        GROUP BY v.category_code, pc.name
        ORDER BY (v.category_code IS NULL), MIN(pc.sort_order), v.category_code`,
      p.values,
    );
    return rows.map((r) => ({
      code: r.category_code,
      name: r.category_name ?? 'ยังไม่ระบุหมวด',
      invoiceCount: num(r.invoice_count),
      invoiceAmount: round2(r.invoice_amount),
      receivedAmount: round2(r.received_amount),
      outstandingAmount: round2(r.outstanding_amount),
      outstandingCount: num(r.outstanding_count),
      overdueAmount: round2(r.overdue_amount),
      pendingChequeAmount: round2(r.pending_cheque_amount),
      collectionRate: num(r.invoice_amount) > 0 ? round2((num(r.received_amount) / num(r.invoice_amount)) * 100) : 0,
    }));
  }

  async function overview(filters = {}) {
    const [periods, invoices, age, contracts, byRep, byHospital, categories, pendingChequeCount] = await Promise.all([
      periodMetrics(filters),
      invoiceMetrics(filters),
      aging(filters),
      contractSummary(filters),
      grouped(filters, 'rep'),
      grouped(filters, 'hospital'),
      byCategory(filters),
      pendingCheques(filters),
    ]);

    const collectionRate =
      invoices.invoiceAmount > 0 ? round2((invoices.chequeAmount / invoices.invoiceAmount) * 100) : 0;
    const deliveryRate =
      invoices.invoiceCount > 0 ? round2((invoices.deliveredCount / invoices.invoiceCount) * 100) : 0;

    return {
      asOf: filters.asOf || todayIso(),
      filters,
      kpi: { ...periods, ...invoices, collectionRate, deliveryRate, ...contracts, pendingChequeCount },
      byCategory: categories,
      aging: age,
      byRep: byRep.sort((a, b) => b.awaitingAmount - a.awaitingAmount),
      byHospital: byHospital.sort((a, b) => b.awaitingAmount - a.awaitingAmount),
    };
  }

  /** รายการงวดที่ถึงกำหนดแล้วแต่ยังไม่แจ้งหนี้ (ใช้ติดตามงาน) */
  async function uninvoicedPeriods(filters = {}) {
    const p = new Params();
    const filter = scopeClause(p, filters, 'h', 'c.category_code');
    const dates = dateClause(p, 'cp.period_start', filters);
    const asOf = p.add(filters.asOf || todayIso());
    const sql = `
      WITH ${periodsCte(asOf)} ${filter} ${dates}
      )
      SELECT b.id, b.contract_id, b.period_no, b.period_start, b.period_end, b.due_date,
             b.estimated_amount, b.pricing_mode,
             (${asOf}::date - b.due_date) AS days_overdue,
             c.contract_no, c.contract_type,
             h.id AS hospital_id, h.name AS hospital_name, h.code AS hospital_code,
             h.rep_id, COALESCE(u.full_name, 'ยังไม่กำหนดผู้แทน') AS rep_name,
             r.name AS region_name
        FROM base b
        JOIN contracts c ON c.id = b.contract_id
        JOIN hospitals h ON h.id = c.hospital_id
        LEFT JOIN users u ON u.id = h.rep_id
        LEFT JOIN regions r ON r.id = h.region_id
       WHERE b.invoice_id IS NULL AND b.period_start <= ${asOf}
       ORDER BY b.due_date ASC
       ${limitClause(p, filters.limit)}`;
    const { rows } = await db.query(sql, p.values);
    return rows.map((r) => ({
      id: r.id,
      contractId: r.contract_id,
      contractNo: r.contract_no,
      contractType: r.contract_type,
      periodNo: r.period_no,
      periodStart: r.period_start,
      periodEnd: r.period_end,
      dueDate: r.due_date,
      estimatedAmount: round2(r.estimated_amount),
      pricingMode: r.pricing_mode,
      daysOverdue: num(r.days_overdue),
      hospitalId: r.hospital_id,
      hospitalName: r.hospital_name,
      hospitalCode: r.hospital_code,
      repId: r.rep_id,
      repName: r.rep_name,
      regionName: r.region_name,
    }));
  }

  /** ใบแจ้งหนี้ที่ยังไม่ได้รับเช็ค เรียงตามอายุหนี้ */
  async function unpaidInvoices(filters = {}) {
    const p = new Params();
    const filter = scopeClause(p, filters, 'h', 'v.category_code');
    const dates = issueDateClause(p, 'v.issue_date', filters);
    const asOf = p.add(filters.asOf || todayIso());
    const sql = `
      WITH ${invoicesAsOfCte(asOf)}
      SELECT v.id, v.invoice_no, v.issue_date, v.due_date, v.total_amount, v.outstanding_amount, v.unallocated_amount,
             v.days_overdue, v.payment_state, v.last_delivered_on,
             h.id AS hospital_id, h.name AS hospital_name,
             COALESCE(u.full_name, 'ยังไม่กำหนดผู้แทน') AS rep_name,
             c.contract_no
        FROM inv v
        JOIN hospitals h ON h.id = v.hospital_id
        LEFT JOIN contracts c ON c.id = v.contract_id
        LEFT JOIN users u ON u.id = h.rep_id
       WHERE v.status <> 'CANCELLED' AND v.outstanding_amount > 0 ${filter} ${dates}
         ${filters.needsCheque ? 'AND v.unallocated_amount > 0' : ''}
       ORDER BY v.due_date ASC
       ${limitClause(p, filters.limit)}`;
    const { rows } = await db.query(sql, p.values);
    return rows.map((r) => ({
      id: r.id,
      invoiceNo: r.invoice_no,
      issueDate: r.issue_date,
      dueDate: r.due_date,
      totalAmount: round2(r.total_amount),
      outstandingAmount: round2(r.outstanding_amount),
      unallocatedAmount: round2(r.unallocated_amount),
      daysOverdue: num(r.days_overdue),
      paymentState: r.payment_state,
      lastDeliveredOn: r.last_delivered_on,
      hospitalId: r.hospital_id,
      hospitalName: r.hospital_name,
      repName: r.rep_name,
      contractNo: r.contract_no,
    }));
  }

  /** ความครบถ้วนของการส่งใบแจ้งหนี้ แยกตามสัญญา */
  async function deliveryCoverage(filters = {}) {
    const p = new Params();
    const filter = scopeClause(p, filters, 'h', 'c.category_code');
    // เลือกช่วงเดือนแล้ว นับเฉพาะใบแจ้งหนี้ที่ออกในช่วงนั้น
    const dates = issueDateClause(p, 'v.issue_date', filters);
    const asOf = p.add(filters.asOf || todayIso());
    const sql = `
      WITH ${invoicesAsOfCte(asOf)}
      SELECT c.id AS contract_id, c.contract_no, h.name AS hospital_name,
             COALESCE(u.full_name,'ยังไม่กำหนดผู้แทน') AS rep_name,
             COUNT(v.id)::int AS invoice_count,
             COUNT(v.last_delivered_on)::int AS delivered_count,
             (COUNT(v.id) - COUNT(v.last_delivered_on))::int AS undelivered_count
        FROM contracts c
        JOIN hospitals h ON h.id = c.hospital_id
        LEFT JOIN users u ON u.id = h.rep_id
        LEFT JOIN inv v ON v.contract_id = c.id AND v.status <> 'CANCELLED' ${dates}
       WHERE c.status <> 'CANCELLED' ${filter}
       GROUP BY 1,2,3,4
      -- แสดงเฉพาะสัญญาที่ยังมีใบแจ้งหนี้ที่ยังไม่ได้บันทึกการส่ง
      HAVING COUNT(v.id) - COUNT(v.last_delivered_on) > 0
       ORDER BY undelivered_count DESC, invoice_count DESC`;
    const { rows } = await db.query(sql, p.values);
    return rows.map((r) => ({
      contractId: r.contract_id,
      contractNo: r.contract_no,
      hospitalName: r.hospital_name,
      repName: r.rep_name,
      invoiceCount: num(r.invoice_count),
      deliveredCount: num(r.delivered_count),
      undeliveredCount: num(r.undelivered_count),
    }));
  }

  /**
   * ระยะเวลาที่โรงพยาบาลจ่ายเงิน นับเป็นเดือนตามปฏิทิน จากเดือนที่ออกใบแจ้งหนี้ถึงเดือนที่เงินเข้าครบ
   * เช่น ออกเดือนมกราคม เงินเข้าเดือนพฤศจิกายน นับเป็น 10 เดือน ไม่ว่าจะเป็นวันที่เท่าไร
   * ใบที่เงินยังเข้าไม่ครบ นับถึงเดือนของวันที่ดูรายงาน
   * วันจ่ายคือวันที่เงินเข้าก้อนที่ทำให้ยอดครบ เช็คนับวันที่เงินเข้า เงินโอนนับวันที่ได้รับ
   */
  async function paymentTimeliness(filters = {}) {
    const p = new Params();
    const filter = scopeClause(p, filters, 'h', 'i.category_code');
    const asOfDate = filters.asOf || todayIso();
    const asOf = p.add(asOfDate);
    const sql = `
      WITH receipts AS (
        -- เช็คนับวันที่เงินเข้า เงินโอนและเงินสดนับวันที่ได้รับ
        SELECT a.invoice_id, ch.cleared_date AS received_date, ch.id::text AS ref, a.amount
          FROM cheque_allocations a JOIN cheques ch ON ch.id = a.cheque_id
         WHERE ch.status = 'CLEARED' AND ch.cleared_date IS NOT NULL AND ch.cleared_date <= ${asOf}::date
        UNION ALL
        SELECT ip.invoice_id, ip.paid_on, ip.id::text, ip.amount
          FROM invoice_payments ip
         WHERE ip.paid_on <= ${asOf}::date
      ),
      paid AS (
        SELECT r.invoice_id, r.received_date,
               SUM(r.amount) OVER (PARTITION BY r.invoice_id ORDER BY r.received_date, r.ref) AS running_total
          FROM receipts r
      )
      SELECT i.id, i.invoice_no, i.total_amount, i.hospital_id, i.issue_date,
             -- วันครบกำหนด ถ้ายังไม่มีให้นับเครดิตจากวันออกใบ
             COALESCE(i.due_date, i.issue_date + COALESCE(c.payment_term_days, i.payment_term_days, 30))::text AS due_date,
             c.contract_no, cp.period_no,
             h.name AS hospital_name, COALESCE(u.full_name, 'ยังไม่กำหนดผู้แทน') AS rep_name,
             (SELECT MIN(pd.received_date) FROM paid pd
               WHERE pd.invoice_id = i.id AND pd.running_total + i.wht_amount >= i.total_amount) AS paid_date
        FROM invoices i
        LEFT JOIN contracts c ON c.id = i.contract_id
        JOIN hospitals h ON h.id = i.hospital_id
        LEFT JOIN users u ON u.id = h.rep_id
        LEFT JOIN contract_periods cp ON cp.id = i.period_id
       -- ไม่นับใบแจ้งหนี้ที่ยกเลิก และไม่นับสัญญาที่ถูกยกเลิก
       WHERE i.status <> 'CANCELLED' AND (c.id IS NULL OR c.status <> 'CANCELLED')
         AND i.issue_date IS NOT NULL AND i.issue_date <= ${asOf}::date ${filter}
         AND NOT EXISTS (SELECT 1 FROM invoice_payments ipx WHERE ipx.invoice_id = i.id AND ipx.paid_on IS NULL)
       ORDER BY h.name, i.issue_date, c.contract_no, cp.period_no`;
    const { rows } = await db.query(sql, p.values);

    // จำนวนเดือนตามปฏิทินระหว่างสองวัน ดูแค่ปีกับเดือน ไม่สนวันที่
    const monthIndex = (iso) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;

    const invoices = rows.map((r) => ({
      id: r.id,
      invoiceNo: r.invoice_no,
      contractNo: r.contract_no,
      periodNo: r.period_no,
      hospitalId: r.hospital_id,
      hospitalName: r.hospital_name,
      repName: r.rep_name,
      totalAmount: round2(r.total_amount),
      issueDate: r.issue_date,
      paidDate: r.paid_date,
      paid: !!r.paid_date,
      // ยังไม่ชำระครบและเลยวันครบกำหนดแล้ว นับรวมในค่าเฉลี่ยด้วย
      overdue: !r.paid_date && r.due_date < asOfDate,
      dueDate: r.due_date,
      months: Math.max(0, monthIndex(r.paid_date || asOfDate) - monthIndex(r.issue_date)),
    }));

    const byHospital = new Map();
    for (const inv of invoices) {
      let h = byHospital.get(inv.hospitalId);
      if (!h) {
        h = { hospitalId: inv.hospitalId, hospitalName: inv.hospitalName, repName: inv.repName,
              total: 0, paidCount: 0, unpaidCount: 0, countedTotal: 0, countedMonths: 0 };
        byHospital.set(inv.hospitalId, h);
      }
      h.total++;
      if (inv.paid) h.paidCount++;
      else h.unpaidCount++;
      if (inv.paid || inv.overdue) {
        h.countedTotal++;
        h.countedMonths += inv.months;
      }
    }
    const hospitals = [...byHospital.values()].map(({ countedTotal, countedMonths, ...h }) => ({
      ...h,
      // ค่าเฉลี่ยเดือนจากใบที่ชำระครบ รวมกับใบที่ค้างเลยกำหนด ซึ่งนับถึงเดือนนี้
      avgMonths: countedTotal ? round2(countedMonths / countedTotal) : null,
    }));
    hospitals.sort((a, b) => (b.avgMonths ?? -1) - (a.avgMonths ?? -1) || b.unpaidCount - a.unpaidCount);

    return { hospitals, invoices };
  }

  /**
   * รายงานใบแจ้งหนี้แบบเดียวกับรายงานใน Access
   * หมวดหมู่ส่งมาได้ 3 แบบ คือ รหัสหมวด, NOT:รหัสหมวด คือทุกหมวดยกเว้นหมวดนั้น และ NONE คือยังไม่ระบุหมวด
   */
  async function invoiceLedger(filters = {}) {
    const p = new Params();
    const filter = scopeClause(p, filters);
    const dates = issueDateClause(p, 'v.issue_date', filters);
    const parts = [];
    const category = filters.category || '';
    if (category === 'NONE') parts.push('v.category_code IS NULL');
    else if (category.startsWith('NOT:')) {
      parts.push(`(v.category_code IS NULL OR v.category_code <> ${p.add(category.slice(4))})`);
    } else if (category) parts.push(`v.category_code = ${p.add(category)}`);
    if (filters.paid === 'unpaid') parts.push('v.outstanding_amount > 0');
    if (filters.paid === 'paid') parts.push('v.outstanding_amount <= 0');
    if (filters.sellerId) parts.push(`COALESCE(v.seller_id, v.rep_id) = ${p.add(filters.sellerId)}`);
    if (filters.search) {
      const ref = p.add(`%${filters.search}%`);
      parts.push(ilikeAny(ref, ['v.invoice_no', 'h.name', 'v.description', 'c.contract_no']));
    }
    const extra = parts.length ? ` AND ${parts.join(' AND ')}` : '';
    const sql = `
      SELECT v.*, c.title AS contract_title_full
        FROM v_invoice_receivable v
        JOIN hospitals h ON h.id = v.hospital_id
        LEFT JOIN contracts c ON c.id = v.contract_id
       WHERE v.status <> 'CANCELLED' ${filter} ${dates} ${extra}
       ORDER BY v.issue_date, v.invoice_no
       ${limitClause(p, filters.limit)}`;
    const { rows } = await db.query(sql, p.values);
    return rows.map((r) => ({
      id: r.id,
      invoiceNo: r.invoice_no,
      issueDate: r.issue_date,
      hospitalId: r.hospital_id,
      hospitalName: r.hospital_name,
      description: r.description,
      categoryCode: r.category_code,
      categoryName: r.category_name,
      contractNo: r.contract_no,
      // ชื่อสัญญา ใช้ของสัญญาในระบบก่อน ถ้าไม่มีใช้ชื่อที่พิมพ์มาจาก Access
      contractTitle: r.contract_title ?? r.contract_name_text,
      periodLabel: r.period_label ?? (r.period_no ? String(r.period_no) : null),
      sellerName: r.seller_name,
      // ยอดก่อน VAT และ VAT ส่งทศนิยม 4 ตำแหน่งตามที่เก็บ ไม่ปัด
      amount: num(r.amount),
      vatAmount: num(r.vat_amount),
      totalAmount: round2(r.total_amount),
      whtAmount: round2(r.wht_amount),
      receivedAmount: round2(num(r.cleared_amount) - num(r.wht_amount)),
      outstandingAmount: round2(r.outstanding_amount),
      paymentState: r.payment_state,
      lastPaidOn: r.last_paid_on,
      note: r.note,
    }));
  }

  return { overview, byCategory, pendingCheques, periodMetrics, invoiceMetrics, aging, contractSummary, grouped, uninvoicedPeriods, unpaidInvoices, deliveryCoverage, paymentTimeliness, invoiceLedger };
}

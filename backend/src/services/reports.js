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
import { round2 } from '../lib/numbers.js';
import { NMA_GROUP, OUTSOURCE_GROUP } from '../lib/invoice-group.js';
import { classifyInvoices, groupOf, idFilters } from './invoice-deal.js';

const num = (v) => (v === null || v === undefined ? 0 : Number(v));

class Params {
  constructor() {
    this.values = [];
  }
  add(value) {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

const SALE_CONTRACT = "c.contract_type::text IN ('SALE', 'PURCHASE_ORDER')";
// สัญญาในระบบมีแค่เช่ากับขาย งานจ้างจึงไม่มีงวดของสัญญา
const CONTRACT_OF_DEAL = { SALE: SALE_CONTRACT, RENT: `NOT ${SALE_CONTRACT}`, OUTSOURCE: 'FALSE' };

// ขอบเขตข้อมูลตามภาค จังหวัด ผู้แทน โรงพยาบาล สัญญา และหมวดหมู่
// idColumn คือรหัสใบแจ้งหนี้หรือรหัสสัญญา ใช้กรองหมวดหมู่และเช่าหรือขาย ตามรายการที่แยกไว้แล้ว
function scopeClause(p, { repId, province, hospitalId, contractId, deal, invoiceIds, contractIds } = {}, prefix = 'h', idColumn = null) {
  const parts = [];
  const byContract = idColumn === 'c.id';
  const ids = byContract ? contractIds : invoiceIds;
  if (idColumn && ids) parts.push(`${idColumn} = ANY(${p.add(ids)}::uuid[])`);
  // งวดสัญญายังไม่มีใบแจ้งหนี้ จึงแบ่งเช่ากับขายตามประเภทของสัญญา
  if (byContract && deal) parts.push(CONTRACT_OF_DEAL[deal]);
  if (repId) parts.push(`${prefix}.rep_id = ${p.add(repId)}`);
  // NONE คือโรงพยาบาลที่ยังไม่ระบุจังหวัด
  if (province === 'NONE') parts.push(`COALESCE(TRIM(${prefix}.province), '') = ''`);
  else if (province) parts.push(`TRIM(${prefix}.province) = ${p.add(province)}`);
  if (hospitalId) parts.push(`${prefix}.id = ${p.add(hospitalId)}`);
  if (contractId) parts.push(`c.id = ${p.add(contractId)}`);
  return parts.length ? ` AND ${parts.join(' AND ')}` : '';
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
           -- นับว่าส่งแล้วเมื่อโรงพยาบาลได้รับเท่านั้น
           rcv.hospital_received_on,
           COALESCE(att.n, 0) AS attachment_count,
           COALESCE(GREATEST(${asOfRef}::date - rcv.due_date, 0), 0) AS days_overdue,
           CASE
             WHEN i.status = 'CANCELLED' THEN 'CANCELLED'
             WHEN COALESCE(paid.cleared, 0) + COALESCE(oth.paid, 0) + i.wht_amount >= i.total_amount THEN 'PAID'
             WHEN COALESCE(paid.allocated, 0) + COALESCE(oth.paid, 0) + i.wht_amount >= i.total_amount THEN 'AWAITING_CLEARANCE'
             WHEN COALESCE(paid.cleared, 0) + COALESCE(oth.paid, 0) > 0 THEN 'PARTIAL'
             WHEN COALESCE(paid.allocated, 0) > 0 THEN 'AWAITING_CLEARANCE'
             WHEN rcv.hospital_received_on IS NOT NULL THEN 'SENT'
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
        SELECT COUNT(*) AS n FROM attachments at WHERE at.entity_type = 'INVOICE' AND at.entity_id = i.id
      ) att ON TRUE
      -- วันครบกำหนด ณ วันที่เลือก นับจากวันที่โรงพยาบาลได้รับครั้งแรกภายในวันนั้น
      -- การส่งให้ผู้แทนไม่นับ
      LEFT JOIN LATERAL (
        SELECT MIN(d.delivered_on) AS hospital_received_on,
               MIN(d.delivered_on)
               + COALESCE((SELECT ct.payment_term_days FROM contracts ct WHERE ct.id = i.contract_id), i.payment_term_days, 30) AS due_date
          FROM invoice_deliveries d
         WHERE d.invoice_id = i.id AND d.status IN ('DELIVERED', 'ACKNOWLEDGED') AND d.recipient_type = 'HOSPITAL'
           AND d.delivered_on <= ${asOfRef}::date
        HAVING MIN(d.delivered_on) IS NOT NULL
      ) rcv ON TRUE
     WHERE (i.issue_date IS NULL OR i.issue_date <= ${asOfRef}::date)
  )`;
}

// อัตราจัดเก็บ เทียบเงินที่เข้าแล้วกับเงินที่ต้องเข้าจริง
// หัก ณ ที่จ่าย ลูกค้านำส่งสรรพากร ไม่ได้เข้าบัญชีเรา จึงไม่นับทั้งสองฝั่ง
function collectionRateOf(received, invoiced, wht) {
  const expected = num(invoiced) - num(wht);
  return expected > 0 ? round2((num(received) / expected) * 100) : 0;
}

export function createReportsService(db) {
  async function periodMetrics(filters = {}) {
    const p = new Params();
    const filter = scopeClause(p, filters, 'h', 'c.id');
    // เลือกช่วงเดือนแล้ว นับเฉพาะงวดที่เริ่มในช่วงนั้น
    const dates = dateClause(p, 'cp.period_start', filters);
    const asOf = p.add(filters.asOf || todayIso());

    const sql = `
      WITH ${periodsCte(asOf)} ${filter} ${dates}
      )
      SELECT
        ${SALE_CONTRACT} AS is_sale,
        COUNT(*)::int                                                              AS total_periods,
        (COUNT(*) - COUNT(invoice_id))::int                                        AS not_invoiced_periods,
        COUNT(*) FILTER (WHERE invoice_id IS NULL AND period_start <= ${asOf})::int AS due_not_invoiced_periods,
        COALESCE(SUM(estimated_amount) FILTER (WHERE invoice_id IS NULL AND period_start <= ${asOf}), 0) AS due_not_invoiced_amount
      FROM base JOIN contracts c ON c.id = base.contract_id
      GROUP BY 1`;
    const { rows } = await db.query(sql, p.values);
    const sum = (list, key) => list.reduce((total, r) => total + num(r[key]), 0);
    const dueOf = (list) => ({
      dueNotInvoicedPeriods: sum(list, 'due_not_invoiced_periods'),
      dueNotInvoicedAmount: round2(sum(list, 'due_not_invoiced_amount')),
    });
    return {
      totals: {
        totalPeriods: sum(rows, 'total_periods'),
        notInvoicedPeriods: sum(rows, 'not_invoiced_periods'),
        ...dueOf(rows),
      },
      // แบ่งเช่ากับขายตามประเภทของสัญญา
      rent: dueOf(rows.filter((r) => !r.is_sale)),
      sale: dueOf(rows.filter((r) => r.is_sale)),
    };
  }

  async function invoiceMetrics(filters = {}) {
    const p = new Params();
    const filter = scopeClause(p, filters, 'h', 'v.id');
    const dates = issueDateClause(p, 'v.issue_date', filters);
    const asOf = p.add(filters.asOf || todayIso());

    const sql = `
      WITH ${invoicesAsOfCte(asOf)}
      SELECT
        COUNT(*) FILTER (WHERE v.status <> 'CANCELLED')::int AS invoice_count,
        COALESCE(SUM(v.total_amount) FILTER (WHERE v.status <> 'CANCELLED'), 0) AS invoice_amount,
        COUNT(*) FILTER (WHERE v.status <> 'CANCELLED' AND v.hospital_received_on IS NOT NULL)::int AS delivered_count,
        COUNT(*) FILTER (WHERE v.status <> 'CANCELLED' AND v.hospital_received_on IS NULL)::int AS undelivered_count,
        COALESCE(SUM(v.total_amount) FILTER (WHERE v.status <> 'CANCELLED' AND v.hospital_received_on IS NULL), 0) AS undelivered_amount,
        -- รับชำระแล้ว นับเฉพาะเงินที่เข้าแล้ว เช็คที่ยังไม่เข้ากับหัก ณ ที่จ่ายไม่นับ
        COALESCE(SUM(v.cleared_amount - v.wht_amount) FILTER (WHERE v.status <> 'CANCELLED'), 0) AS cheque_amount,
        COALESCE(SUM(v.wht_amount) FILTER (WHERE v.status <> 'CANCELLED'), 0) AS wht_amount,
        COUNT(*) FILTER (WHERE v.status <> 'CANCELLED' AND v.outstanding_amount > 0)::int AS awaiting_count,
        COALESCE(SUM(v.outstanding_amount) FILTER (WHERE v.status <> 'CANCELLED'), 0) AS awaiting_amount,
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
      undeliveredCount: num(r.undelivered_count),
      undeliveredAmount: round2(r.undelivered_amount),
      chequeAmount: round2(r.cheque_amount),
      whtAmount: round2(r.wht_amount),
      awaitingCount: num(r.awaiting_count),
      awaitingAmount: round2(r.awaiting_amount),
      invoicesWithoutFile: num(r.invoices_without_file),
      pendingChequeAmount: round2(r.pending_cheque_amount),
    };
  }

  async function aging(filters = {}) {
    const p = new Params();
    const filter = scopeClause(p, filters, 'h', 'v.id');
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
    const filter = scopeClause(p, filters, 'h', 'c.id');
    const asOf = p.add(filters.asOf || todayIso());
    const sql = `
      SELECT
        COUNT(*) FILTER (WHERE c.status <> 'CANCELLED' AND c.end_date BETWEEN ${asOf} AND ${asOf}::date + 90)::int AS expiring_soon
      FROM contracts c
      JOIN hospitals h ON h.id = c.hospital_id
      WHERE c.status <> 'CANCELLED' ${filter}`;
    const { rows } = await db.query(sql, p.values);
    const r = rows[0] || {};
    return {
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
    const filter1 = scopeClause(p1, filters, 'h', 'v.id');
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
        COALESCE(SUM(v.cleared_amount - v.wht_amount) FILTER (WHERE v.status <> 'CANCELLED'), 0) AS cheque_amount,
        COALESCE(SUM(v.wht_amount) FILTER (WHERE v.status <> 'CANCELLED'), 0) AS wht_amount,
        COALESCE(SUM(v.outstanding_amount) FILTER (WHERE v.status <> 'CANCELLED'), 0) AS awaiting_amount
      FROM inv v
      JOIN hospitals h ON h.id = v.hospital_id
      LEFT JOIN contracts c ON c.id = v.contract_id
      LEFT JOIN users u ON u.id = h.rep_id
      LEFT JOIN regions r ON r.id = u.region_id
      WHERE TRUE ${filter1} ${dates1}
      GROUP BY 1,2,3`;

    // --- 2) ตัวชี้วัดจากงวดสัญญา ---
    const p2 = new Params();
    const filter2 = scopeClause(p2, filters, 'h', 'c.id');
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
             COALESCE(SUM(estimated_amount) FILTER (WHERE invoice_id IS NULL AND period_start <= ${asOfRef}::date), 0) AS due_not_invoiced_amount
        FROM base
        JOIN contracts c ON c.id = base.contract_id
        JOIN hospitals h ON h.id = c.hospital_id
        LEFT JOIN users u ON u.id = h.rep_id
        LEFT JOIN regions r ON r.id = u.region_id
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
        whtAmount: round2(r.wht_amount),
        awaitingAmount: round2(r.awaiting_amount),
        totalPeriods: num(pm.total_periods),
        invoicedPeriods: num(pm.invoiced_periods),
        dueNotInvoicedPeriods: num(pm.due_not_invoiced_periods),
        dueNotInvoicedAmount: round2(pm.due_not_invoiced_amount),
        collectionRate: collectionRateOf(r.cheque_amount, r.invoice_amount, r.wht_amount),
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
          whtAmount: 0,
          awaitingAmount: 0,
          totalPeriods: num(pr.total_periods),
          invoicedPeriods: num(pr.invoiced_periods),
          dueNotInvoicedPeriods: num(pr.due_not_invoiced_periods),
          dueNotInvoicedAmount: round2(pr.due_not_invoiced_amount),
          collectionRate: 0,
        });
      }
    }

    return rows;
  }

  /** สรุปตามกลุ่มสินค้า แยกเป็นเช่า ขาย งานจ้าง และรวม พร้อมยอดของกล่องสรุป */
  async function byCategory(filters, classes) {
    const p = new Params();
    const filter = scopeClause(p, filters, 'h', 'v.id');
    const dates = issueDateClause(p, 'v.issue_date', filters);
    const asOf = p.add(filters.asOf || todayIso());
    const { rows } = await db.query(
      `WITH ${invoicesAsOfCte(asOf)}
       SELECT v.id, v.total_amount, v.cleared_amount, v.wht_amount, v.outstanding_amount, v.pending_cheque_amount,
              -- เช็คที่รับแล้วแต่เงินยังไม่เข้า ณ วันที่เลือก
              CASE WHEN v.pending_cheque_amount > 0 THEN ARRAY(
                SELECT a.cheque_id::text FROM cheque_allocations a JOIN cheques ch ON ch.id = a.cheque_id
                 WHERE a.invoice_id = v.id AND ch.received_date <= ${asOf}::date
                   AND (ch.status IN ('RECEIVED', 'DEPOSITED')
                        OR (ch.status = 'CLEARED' AND COALESCE(ch.cleared_date, ch.received_date) > ${asOf}::date))
              ) END AS pending_cheque_ids
         FROM inv v
         JOIN hospitals h ON h.id = v.hospital_id
         LEFT JOIN contracts c ON c.id = v.contract_id
        WHERE v.status <> 'CANCELLED' ${filter} ${dates}`,
      p.values,
    );

    const newTotals = () => ({ count: 0, amount: 0, received: 0, wht: 0, outstanding: 0, outstandingCount: 0 });
    const newTab = () => new Map(classes.groups.map((g) => [g.code, newTotals()]));
    const tabs = { RENT: newTab(), SALE: newTab(), OUTSOURCE: newTab(), ALL: newTab() };
    const newDeal = () => ({ ...newTotals(), pendingAmount: 0, cheques: new Set() });
    const deals = { RENT: newDeal(), SALE: newDeal(), OUTSOURCE: newDeal() };
    const pendingCheques = new Set();
    const addInvoice = (t, r) => {
      t.count += 1;
      t.amount += num(r.total_amount);
      t.received += num(r.cleared_amount) - num(r.wht_amount);
      t.wht += num(r.wht_amount);
      t.outstanding += num(r.outstanding_amount);
      if (num(r.outstanding_amount) > 0) t.outstandingCount += 1;
    };
    for (const r of rows) {
      const { groupCode: group, deal: found, isNma: nma } = groupOf(classes, r.id);
      const deal = found ?? 'OUTSOURCE';
      for (const tab of [tabs[deal], tabs.ALL]) {
        for (const code of nma ? [group, NMA_GROUP.code] : [group]) addInvoice(tab.get(code), r);
      }
      const dealTotals = deals[deal];
      addInvoice(dealTotals, r);
      dealTotals.pendingAmount += num(r.pending_cheque_amount);
      for (const id of r.pending_cheque_ids ?? []) {
        dealTotals.cheques.add(id);
        pendingCheques.add(id);
      }
    }

    const toRow = (tab, { code, name }) => {
      const t = tab.get(code);
      return {
        code,
        name,
        invoiceCount: t.count,
        invoiceAmount: round2(t.amount),
        receivedAmount: round2(t.received),
        whtAmount: round2(t.wht),
        outstandingAmount: round2(t.outstanding),
        outstandingCount: t.outstandingCount,
        collectionRate: collectionRateOf(t.received, t.amount, t.wht),
      };
    };
    // หมวดที่เพิ่มเองและปิดใช้งานแล้ว แสดงเฉพาะเมื่อยังมีใบอยู่
    const groups = classes.groups.filter((g) => g.isActive !== false || tabs.ALL.get(g.code).count > 0);
    const dealGroups = groups.filter((g) => g.code !== OUTSOURCE_GROUP);
    // แท็บงานจ้างแสดงกลุ่ม OUTSOURCE และหมวดอื่นที่มีใบงานจ้างอยู่
    const outsourceGroups = groups.filter((g) => g.code === OUTSOURCE_GROUP || tabs.OUTSOURCE.get(g.code).count > 0);
    const toDeal = (t) => ({
      invoiceCount: t.count,
      invoiceAmount: round2(t.amount),
      receivedAmount: round2(t.received),
      awaitingCount: t.outstandingCount,
      awaitingAmount: round2(t.outstanding),
      pendingChequeCount: t.cheques.size,
      pendingChequeAmount: round2(t.pendingAmount),
    });
    return {
      categories: {
        rent: dealGroups.map((g) => toRow(tabs.RENT, g)),
        sale: dealGroups.map((g) => toRow(tabs.SALE, g)),
        outsource: outsourceGroups.map((g) => toRow(tabs.OUTSOURCE, g)),
        all: groups.map((g) => toRow(tabs.ALL, g)),
      },
      deals: { rent: toDeal(deals.RENT), sale: toDeal(deals.SALE), outsource: toDeal(deals.OUTSOURCE) },
      pendingChequeCount: pendingCheques.size,
    };
  }

  async function overview(filters = {}) {
    const classes = await classifyInvoices(db);
    const scopeOf = (tab) => ({ ...filters, ...idFilters(classes, { tab, category: filters.category }) });
    const everyDeal = scopeOf('all');
    // ตัวเลขชุดเดียวกันสำหรับปุ่มเช่า ขาย งานจ้าง และรวม
    const perDeal = async (report) => {
      const [all, rent, sale, outsource] = await Promise.all([
        report(everyDeal), report(scopeOf('rent')), report(scopeOf('sale')), report(scopeOf('outsource')),
      ]);
      return { rent, sale, outsource, all };
    };
    const repsByDebt = async (scope) =>
      (await grouped(scope, 'rep')).sort((a, b) => b.awaitingAmount - a.awaitingAmount);
    const [periods, invoices, age, contracts, byRep, groups] = await Promise.all([
      periodMetrics(everyDeal),
      invoiceMetrics(everyDeal),
      perDeal(aging),
      contractSummary(everyDeal),
      perDeal(repsByDebt),
      byCategory(everyDeal, classes),
    ]);

    const collectionRate = collectionRateOf(invoices.chequeAmount, invoices.invoiceAmount, invoices.whtAmount);
    const deliveryRate =
      invoices.invoiceCount > 0 ? round2((invoices.deliveredCount / invoices.invoiceCount) * 100) : 0;

    return {
      asOf: filters.asOf || todayIso(),
      kpi: {
        ...periods.totals, ...invoices, collectionRate, deliveryRate, ...contracts,
        pendingChequeCount: groups.pendingChequeCount,
      },
      // งวดที่ยังไม่แจ้งหนี้มีแค่เช่ากับขาย เพราะมาจากสัญญา
      kpiByDeal: {
        rent: { ...groups.deals.rent, ...periods.rent },
        sale: { ...groups.deals.sale, ...periods.sale },
        outsource: { ...groups.deals.outsource, dueNotInvoicedPeriods: 0, dueNotInvoicedAmount: 0 },
      },
      byCategory: groups.categories,
      aging: age,
      byRep,
    };
  }

  /** รายการงวดที่ถึงกำหนดแล้วแต่ยังไม่แจ้งหนี้ (ใช้ติดตามงาน) */
  async function uninvoicedPeriods(filters = {}) {
    const p = new Params();
    const filter = scopeClause(p, filters, 'h', 'c.id');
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
             h.rep_id, COALESCE(u.full_name, 'ยังไม่กำหนดผู้แทน') AS rep_name
        FROM base b
        JOIN contracts c ON c.id = b.contract_id
        JOIN hospitals h ON h.id = c.hospital_id
        LEFT JOIN users u ON u.id = h.rep_id
       WHERE b.invoice_id IS NULL AND b.period_start <= ${asOf}
       ORDER BY b.due_date ASC`;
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
    }));
  }

  /** ใบแจ้งหนี้ที่ยังไม่ได้รับเช็ค เรียงตามอายุหนี้ */
  async function unpaidInvoices(filters = {}) {
    const p = new Params();
    const filter = scopeClause(p, filters, 'h', 'v.id');
    const dates = issueDateClause(p, 'v.issue_date', filters);
    const asOf = p.add(filters.asOf || todayIso());
    const sql = `
      WITH ${invoicesAsOfCte(asOf)}
      SELECT v.id, v.invoice_no, v.issue_date, v.due_date, v.total_amount, v.outstanding_amount, v.unallocated_amount,
             v.days_overdue, v.payment_state, v.hospital_received_on,
             h.id AS hospital_id, h.name AS hospital_name,
             COALESCE(u.full_name, 'ยังไม่กำหนดผู้แทน') AS rep_name,
             c.contract_no
        FROM inv v
        JOIN hospitals h ON h.id = v.hospital_id
        LEFT JOIN contracts c ON c.id = v.contract_id
        LEFT JOIN users u ON u.id = h.rep_id
       WHERE v.status <> 'CANCELLED' AND v.outstanding_amount > 0 ${filter} ${dates}
         ${filters.needsCheque ? 'AND v.unallocated_amount > 0' : ''}
       ORDER BY v.due_date ASC`;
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
      hospitalReceivedOn: r.hospital_received_on,
      hospitalId: r.hospital_id,
      hospitalName: r.hospital_name,
      repName: r.rep_name,
      contractNo: r.contract_no,
    }));
  }

  /** ความครบถ้วนของการส่งใบแจ้งหนี้ แยกตามสัญญา */
  async function deliveryCoverage(filters = {}) {
    const p = new Params();
    const filter = scopeClause(p, filters, 'h', 'v.id');
    // เลือกช่วงเดือนแล้ว นับเฉพาะใบแจ้งหนี้ที่ออกในช่วงนั้น
    const dates = issueDateClause(p, 'v.issue_date', filters);
    const asOf = p.add(filters.asOf || todayIso());
    // ใบที่มีสัญญานับทุกใบ ใบที่ไม่มีสัญญารวมเป็นแถวของแต่ละโรงพยาบาล
    // และนับเฉพาะใบที่ยังไม่ได้รับเงิน ใบเก่าที่จ่ายแล้วไม่ต้องตามส่ง
    const sql = `
      WITH ${invoicesAsOfCte(asOf)}
      SELECT c.id AS contract_id, c.contract_no, h.id AS hospital_id, h.name AS hospital_name,
             COALESCE(u.full_name,'ยังไม่กำหนดผู้แทน') AS rep_name,
             COUNT(*)::int AS invoice_count,
             COUNT(v.hospital_received_on)::int AS delivered_count,
             (COUNT(*) - COUNT(v.hospital_received_on))::int AS undelivered_count
        FROM inv v
        LEFT JOIN contracts c ON c.id = v.contract_id
        JOIN hospitals h ON h.id = COALESCE(c.hospital_id, v.hospital_id)
        LEFT JOIN users u ON u.id = h.rep_id
       WHERE v.status <> 'CANCELLED'
         AND (c.status <> 'CANCELLED' OR (v.contract_id IS NULL AND v.outstanding_amount > 0))
         ${filter} ${dates}
       GROUP BY 1,2,3,4,5
       -- สัญญาที่ส่งครบแล้วอยู่ท้ายตาราง
       ORDER BY undelivered_count DESC, invoice_count DESC, h.name, c.contract_no, c.id`;
    const { rows } = await db.query(sql, p.values);
    return rows.map((r) => ({
      contractId: r.contract_id,
      contractNo: r.contract_no,
      hospitalId: r.hospital_id,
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
    const filter = scopeClause(p, filters, 'h', 'i.id');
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
             h.name AS hospital_name, h.rep_id, h.province, COALESCE(u.full_name, 'ยังไม่กำหนดผู้แทน') AS rep_name,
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
      repId: r.rep_id,
      province: r.province,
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
              repId: inv.repId, province: inv.province,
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
   */
  async function invoiceLedger(filters = {}) {
    const p = new Params();
    const filter = scopeClause(p, filters, 'h', 'v.id');
    const dates = issueDateClause(p, 'v.issue_date', filters);
    const parts = [];
    if (filters.paid === 'unpaid') parts.push('v.outstanding_amount > 0');
    if (filters.paid === 'paid') parts.push('v.outstanding_amount <= 0');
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
       ORDER BY v.issue_date, v.invoice_no`;
    const { rows } = await db.query(sql, p.values);
    return rows.map((r) => ({
      id: r.id,
      invoiceNo: r.invoice_no,
      issueDate: r.issue_date,
      hospitalId: r.hospital_id,
      hospitalName: r.hospital_name,
      description: r.description,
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
      note: r.note,
    }));
  }

  return { overview, aging, grouped, uninvoicedPeriods, unpaidInvoices, deliveryCoverage, paymentTimeliness, invoiceLedger };
}

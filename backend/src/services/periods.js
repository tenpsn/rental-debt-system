/**
 * สร้างงวดการเรียกเก็บเงินจากช่วงสัญญา + รอบการจ่าย
 * - MONTHLY        : ตัดงวดตามเดือนปฏิทิน (งวดแรกเริ่มวันที่เริ่มสัญญา)
 * - EVERY_10_DAYS  : ตัดตามปฏิทิน วันที่ 1 ถึง 10, 11 ถึง 20, 21 ถึงสิ้นเดือน
 * - EVERY_15_DAYS  : ตัดตามปฏิทิน วันที่ 1 ถึง 15, 16 ถึงสิ้นเดือน
 * งวดแรกเริ่มวันที่เริ่มสัญญา และเก็บเต็มงวดเสมอ ไม่ว่าเริ่มวันไหน
 */

import { ApiError } from '../lib/errors.js';
import { todayIso } from '../lib/dates.js';
import { HIRE_CONTRACT_TYPE } from './invoice-deal.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_CONTRACT_DAYS = 3660;

// เงื่อนไข SQL ว่างวด cp ออกใบแจ้งหนี้ที่ยังไม่ยกเลิกแล้ว
export const PERIOD_HAS_INVOICE = "EXISTS (SELECT 1 FROM invoices i WHERE i.period_id = cp.id AND i.status <> 'CANCELLED')";

// ยอดเฉลี่ยต่องวดของใบแจ้งหนี้ i งวดที่แบ่งออกหลายใบนับเป็นงวดเดียว
export const PERIOD_AVERAGE = 'SUM(i.amount - i.credit_net) / NULLIF(COUNT(DISTINCT COALESCE(i.period_id, i.id)), 0)';

export function toDate(value) {
  if (value instanceof Date) return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
  const [y, m, d] = String(value).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function fmt(date) {
  return date.toISOString().slice(0, 10);
}

export function addDays(date, days) {
  return new Date(date.getTime() + days * DAY_MS);
}

function endOfMonth(date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
}

// วันที่ตัดงวดในแต่ละเดือน วันสุดท้ายของเดือนตัดเสมอ
const CUT_DAYS = { EVERY_10_DAYS: [10, 20], EVERY_15_DAYS: [15] };

// หาวันสิ้นงวดตามปฏิทิน จากวันเริ่มงวด
function calendarPeriodEnd(cursor, cutDays) {
  const day = cursor.getUTCDate();
  const cut = cutDays.find((d) => day <= d);
  if (cut === undefined) return endOfMonth(cursor);
  return new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), cut));
}

/**
 * @returns {Array<{period_no:number, period_start:string, period_end:string, due_date:string, expected_amount:number|null}>}
 */
export function buildPeriods({
  startDate,
  endDate,
  billingCycle = 'MONTHLY',
  paymentTermDays = 30,
  pricingMode = 'FIXED',
  periodAmount = null,
  // ยอดแต่ละงวดไม่เท่ากัน กรอกเองตอนออกใบแจ้งหนี้
  variableAmount = false,
  // สัญญาไม่มีวันสิ้นสุด ไม่จำกัดความยาว 10 ปี
  noLimit = false,
}) {
  const start = toDate(startDate);
  const end = toDate(endDate);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw ApiError.badRequest('วันที่เริ่มหรือวันที่สิ้นสุดสัญญาไม่ถูกต้อง');
  }
  if (end < start) throw ApiError.badRequest('วันที่สิ้นสุดสัญญาต้องไม่น้อยกว่าวันที่เริ่ม');
  // สัญญายาวสุด 10 ปี กันการสร้างงวดจำนวนมากเกินจนเครื่องช้า
  if (!noLimit && end.getTime() - start.getTime() > MAX_CONTRACT_DAYS * DAY_MS) {
    throw ApiError.badRequest('สัญญายาวได้ไม่เกิน 10 ปี');
  }

  const periods = [];
  let cursor = start;
  let no = 1;

  while (cursor <= end) {
    let periodEnd;
    if (billingCycle === 'MONTHLY') {
      periodEnd = endOfMonth(cursor);
    } else {
      const cutDays = CUT_DAYS[billingCycle];
      if (!cutDays) throw ApiError.badRequest('รอบการจ่ายไม่ถูกต้อง');
      periodEnd = calendarPeriodEnd(cursor, cutDays);
    }
    if (periodEnd > end) periodEnd = end;

    // วันควรวางบิลของงวด คือวันสิ้นงวด ส่วนวันครบกำหนดชำระนับจากวันที่โรงพยาบาลได้รับใบแจ้งหนี้
    const dueDate = periodEnd;
    periods.push({
      period_no: no,
      period_start: fmt(cursor),
      period_end: fmt(periodEnd),
      due_date: fmt(dueDate),
      expected_amount: variableAmount || pricingMode === 'PAY_PER_USE' ? null : Number(periodAmount ?? 0),
    });

    cursor = addDays(periodEnd, 1);
    no += 1;
  }

  return periods;
}

// วันสิ้นงวดของงวดที่มีวันนี้อยู่ ใช้เป็นปลายทางของสัญญาที่ไม่มีวันสิ้นสุด
// ถ้าสัญญายังไม่เริ่ม ใช้งวดแรกของสัญญา
export function openEndDate(startDate, billingCycle, today = todayIso()) {
  const start = toDate(startDate);
  const now = toDate(today);
  const base = now < start ? start : now;
  if (billingCycle === 'MONTHLY') return fmt(endOfMonth(base));
  return fmt(calendarPeriodEnd(base, CUT_DAYS[billingCycle] ?? []));
}

// งวดที่สัญญาควรมี สัญญาไม่มีวันสิ้นสุดสร้างงวดถึงงวดปัจจุบัน สัญญาไม่มีวันเริ่มไม่มีงวด
function targetPeriods(contract) {
  if (!contract.start_date) return [];
  const open = !contract.end_date;
  return buildPeriods({
    startDate: contract.start_date,
    endDate: open ? openEndDate(contract.start_date, contract.billing_cycle) : contract.end_date,
    billingCycle: contract.billing_cycle,
    paymentTermDays: contract.payment_term_days,
    pricingMode: contract.pricing_mode,
    periodAmount: contract.period_amount,
    variableAmount: contract.contract_type === HIRE_CONTRACT_TYPE,
    noLimit: open,
  });
}

// เพิ่มงวดหนึ่งงวดของสัญญา
function insertPeriod(client, contractId, p) {
  return client.query(
    `INSERT INTO contract_periods (contract_id, period_no, period_start, period_end, due_date, expected_amount)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [contractId, p.period_no, p.period_start, p.period_end, p.due_date, p.expected_amount],
  );
}

/** แทนที่งวดทั้งหมดของสัญญา (ใช้เมื่อแก้ไขช่วงสัญญา/รอบจ่าย) */
export async function regeneratePeriods(client, contract) {
  const periods = targetPeriods(contract);
  await client.query('DELETE FROM contract_periods WHERE contract_id = $1', [contract.id]);
  for (const p of periods) await insertPeriod(client, contract.id, p);
  return periods.length;
}

// ปรับงวดให้ตรงกับวันสิ้นสุดใหม่ โดยไม่ลบงวดเดิมที่ยังใช้อยู่ และไม่ยกเลิกใบแจ้งหนี้
// ใช้เมื่อแก้เฉพาะวันสิ้นสุด และใช้เพิ่มงวดใหม่ให้สัญญาที่ไม่มีวันสิ้นสุด
export async function syncPeriods(client, contract) {
  const target = targetPeriods(contract);
  const { rows: existing } = await client.query(
    `SELECT cp.*, ${PERIOD_HAS_INVOICE} AS has_invoice
       FROM contract_periods cp WHERE cp.contract_id = $1 ORDER BY cp.period_no`,
    [contract.id],
  );
  // งวดที่เกินวันสิ้นสุดใหม่ ลบได้เฉพาะงวดที่ยังไม่ออกใบแจ้งหนี้
  const extra = existing.filter((p) => p.period_no > target.length);
  const billed = extra.filter((p) => p.has_invoice).map((p) => p.period_no);
  if (billed.length) {
    throw ApiError.conflict(`งวดที่ ${billed.join(', ')} ออกใบแจ้งหนี้แล้ว ตั้งวันสิ้นสุดก่อนงวดนั้นไม่ได้`);
  }
  if (extra.length) {
    await client.query('DELETE FROM contract_periods WHERE id = ANY($1)', [extra.map((p) => p.id)]);
  }
  const byNo = new Map(existing.map((p) => [p.period_no, p]));
  for (const t of target) {
    const e = byNo.get(t.period_no);
    if (!e) {
      await insertPeriod(client, contract.id, t);
    } else if (e.period_end !== t.period_end) {
      // งวดสุดท้ายยาวขึ้นหรือสั้นลง วันควรวางบิลที่แก้เองไว้ให้คงเดิม
      const dueDate = e.due_date === e.period_end ? t.due_date : e.due_date;
      await client.query('UPDATE contract_periods SET period_end = $2, due_date = $3 WHERE id = $1', [e.id, t.period_end, dueDate]);
    }
  }
  return target.length;
}

// เพิ่มงวดใหม่ให้ทุกสัญญาที่ไม่มีวันสิ้นสุดและยังใช้งาน ให้มีงวดถึงงวดปัจจุบันเสมอ
// สัญญาจาก Access ที่ไม่มีวันเริ่ม ไม่ถูกแตะ
export async function extendOpenContracts(db) {
  const { rows } = await db.query(
    `SELECT id FROM contracts WHERE start_date IS NOT NULL AND end_date IS NULL AND status = 'ACTIVE'`,
  );
  let added = 0;
  for (const { id } of rows) {
    added += await db.tx(async (client) => {
      const { rows: locked } = await client.query(
        `SELECT * FROM contracts WHERE id = $1 AND start_date IS NOT NULL AND end_date IS NULL AND status = 'ACTIVE' FOR UPDATE`,
        [id],
      );
      if (!locked[0]) return 0;
      const before = await client.query('SELECT count(*)::int AS n FROM contract_periods WHERE contract_id = $1', [id]);
      const after = await syncPeriods(client, locked[0]);
      return after - before.rows[0].n;
    });
  }
  return added;
}

import { ApiError } from './errors.js';
import { lockInvoices } from './locks.js';
import { round2 } from './numbers.js';

// หมวดที่เลือกให้สัญญาหรือใบแจ้งหนี้ต้องมีอยู่ และไม่ใช่โคราช เพราะโคราชเป็นป้ายบอกโรงพยาบาล
export async function assertPickableGroup(client, code) {
  if (!code) return;
  if (code === 'NMA') throw ApiError.badRequest('เลือกหมวดโคราชไม่ได้ ระบบดูจากกลุ่ม NMA ที่ติ๊กไว้ในหน้าโรงพยาบาล');
  const { rowCount } = await client.query('SELECT 1 FROM product_groups WHERE code = $1', [code]);
  if (!rowCount) throw ApiError.badRequest(`ไม่พบหมวดหมู่ ${code}`);
}

// ใบแจ้งหนี้ที่ออกใบเสร็จแล้ว ห้ามแก้ยอดรับชำระ ต้องยกเลิกใบเสร็จก่อน
// table คือตารางตัดชำระ column คือคอลัมน์ที่ชี้ไปยังเช็คหรือรายการรับชำระ ทั้งสองมาจากโค้ดเท่านั้น
export async function assertNoActiveReceipt(client, { table, column, id, message }) {
  const { rows } = await client.query(
    `SELECT r.receipt_no FROM ${table} a
       JOIN receipt_items ri ON ri.invoice_id = a.invoice_id AND ri.is_active
       JOIN receipts r ON r.id = ri.receipt_id
      WHERE a.${column} = $1 LIMIT 1`,
    [id],
  );
  if (rows.length) throw ApiError.conflict(`${message} (${rows[0].receipt_no}) ต้องยกเลิกใบเสร็จก่อน`);
}

// ล็อกใบแจ้งหนี้ทุกใบที่เช็คหรือรายการรับชำระนี้ตัดไว้ แล้วดูว่ามีใบไหนออกใบเสร็จแล้วหรือไม่
// ใช้ก่อนย้อนสถานะหรือยกเลิก กันคนอื่นออกใบเสร็จแทรกเข้ามา
export async function lockAndAssertNoActiveReceipt(client, options) {
  const { rows } = await client.query(`SELECT invoice_id FROM ${options.table} WHERE ${options.column} = $1`, [options.id]);
  await lockInvoices(client, rows.map((r) => r.invoice_id));
  await assertNoActiveReceipt(client, options);
}

// ตรวจรายการตัดชำระของเช็คหรือเงินโอน ใบแจ้งหนี้ต้องมีอยู่ เป็นของโรงพยาบาลเดียวกัน และยอดไม่เกินยอดค้าง
// ล็อกใบแจ้งหนี้ไว้ก่อน กันบันทึกซ้อนกันจนเกินยอด คืนรายละเอียดไว้บันทึกประวัติ
export async function validateAllocations(client, hospitalId, allocations) {
  if (new Set(allocations.map((a) => a.invoiceId)).size !== allocations.length) {
    throw ApiError.badRequest('เลือกใบแจ้งหนี้ซ้ำกัน');
  }
  await lockInvoices(client, allocations.map((a) => a.invoiceId));
  const details = [];
  for (const a of allocations) {
    const inv = await client.query(
      'SELECT invoice_no, hospital_id, status, unallocated_amount FROM v_invoice_receivable WHERE id = $1',
      [a.invoiceId],
    );
    const row = inv.rows[0];
    if (!row) throw ApiError.badRequest('ไม่พบใบแจ้งหนี้');
    if (row.status === 'CANCELLED') throw ApiError.conflict(`ใบแจ้งหนี้ ${row.invoice_no} ถูกยกเลิกแล้ว`);
    if (row.hospital_id !== hospitalId) {
      throw ApiError.badRequest(`ใบแจ้งหนี้ ${row.invoice_no} ไม่ได้เป็นของโรงพยาบาลที่เลือก`);
    }
    const remaining = round2(row.unallocated_amount);
    const amount = round2(a.amount);
    if (amount > remaining + 0.005) {
      throw ApiError.badRequest(`ยอดตัดชำระ ${row.invoice_no} เกินยอดคงเหลือ (คงเหลือ ${remaining.toLocaleString('th-TH')} บาท)`);
    }
    details.push({ invoiceNo: row.invoice_no, amount, outstandingBefore: remaining });
  }
  return details;
}

// คำสั่งแก้ไม่โดนแถวไหน ดูว่าเพราะไม่มีรายการนี้ หรือเพราะสถานะไม่ตรง แล้วแจ้งให้ตรงสาเหตุ
export async function throwMissingOr(db, table, id, notFoundMessage, otherwise) {
  const { rowCount } = await db.query(`SELECT 1 FROM ${table} WHERE id = $1`, [id]);
  if (!rowCount) throw ApiError.notFound(notFoundMessage);
  throw otherwise;
}

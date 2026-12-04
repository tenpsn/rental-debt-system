import { ApiError } from './errors.js';

// หมวดหมู่ต้องมีอยู่และยังเปิดใช้งาน
export async function assertActiveCategory(client, code) {
  if (!code) return;
  const { rows } = await client.query('SELECT is_active FROM product_categories WHERE code = $1', [code]);
  if (!rows.length) throw ApiError.badRequest(`ไม่พบหมวดหมู่ ${code}`);
  if (!rows[0].is_active) throw ApiError.badRequest(`หมวดหมู่ ${code} ถูกปิดใช้งานแล้ว`);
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

// คำสั่งแก้ไม่โดนแถวไหน ดูว่าเพราะไม่มีรายการนี้ หรือเพราะสถานะไม่ตรง แล้วแจ้งให้ตรงสาเหตุ
export async function throwMissingOr(db, table, id, notFoundMessage, otherwise) {
  const { rowCount } = await db.query(`SELECT 1 FROM ${table} WHERE id = $1`, [id]);
  if (!rowCount) throw ApiError.notFound(notFoundMessage);
  throw otherwise;
}

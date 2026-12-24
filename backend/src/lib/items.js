import { z } from 'zod';
import { ApiError } from './errors.js';
import { round2, round4 } from './numbers.js';
import { MAX_MONEY, nonNegativePrice } from './validate.js';

// รายการของสัญญาและของใบแจ้งหนี้ใช้รูปแบบเดียวกัน แต่เก็บคนละตาราง
const TABLE_OF = {
  contract: { table: 'equipment', column: 'contract_id' },
  invoice: { table: 'invoice_items', column: 'invoice_id' },
};

export const itemsSchema = z.array(
  z.object({
    name: z.string().trim().min(1, 'กรุณากรอกชื่อรายการ'),
    model: z.string().optional().nullable(),
    serialNo: z.string().optional().nullable(),
    qty: z.number().int().positive().max(100000).default(1),
    // ราคาต่อหน่วยตามที่กรอก ว่างคือรวมอยู่ในราคาของรายการอื่นแล้ว
    unitPrice: nonNegativePrice.optional().nullable(),
    note: z.string().optional().nullable(),
  }),
).max(500, 'ใส่รายการได้ไม่เกิน 500 รายการ');

export const mapItem = (e) => ({
  id: e.id, name: e.name, model: e.model, serialNo: e.serial_no, qty: e.qty, unitPrice: e.unit_price, note: e.note,
});

/** รายการของสัญญาหรือใบแจ้งหนี้ เรียงตามลำดับที่กรอก */
export async function listItems(client, owner, ownerId) {
  const { table, column } = TABLE_OF[owner];
  const { rows } = await client.query(`SELECT * FROM ${table} WHERE ${column} = $1 ORDER BY line_no`, [ownerId]);
  return rows.map(mapItem);
}

export async function insertItems(client, owner, ownerId, list) {
  const { table, column } = TABLE_OF[owner];
  for (const e of list || []) {
    await client.query(
      `INSERT INTO ${table} (${column}, name, model, serial_no, qty, unit_price, note) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [ownerId, e.name, e.model ?? null, e.serialNo ?? null, e.qty, e.unitPrice ?? null, e.note ?? null],
    );
  }
}

/** แทนที่รายการเดิมทั้งหมด */
export async function replaceItems(client, owner, ownerId, list) {
  const { table, column } = TABLE_OF[owner];
  await client.query(`DELETE FROM ${table} WHERE ${column} = $1`, [ownerId]);
  await insertItems(client, owner, ownerId, list);
}

/** ยอดรวมของทุกรายการ คืนค่าว่างเมื่อไม่มีรายการไหนใส่ราคา */
export function itemsTotal(list) {
  const priced = (list ?? []).filter((e) => e.unitPrice !== null && e.unitPrice !== undefined);
  if (!priced.length) return null;
  const total = round2(priced.reduce((sum, e) => sum + round2(e.qty * e.unitPrice), 0));
  if (total > MAX_MONEY) throw ApiError.badRequest('จำนวนเงินมากเกินไป');
  return total;
}

/** ยอดก่อน VAT ของยอดรวมที่กรอก ถ้ากรอกแบบรวม VAT จะถอดออกให้ */
export const netOf = (total, includesVat, vatRate) => (includesVat ? round4((total * 100) / (100 + Number(vatRate))) : total);

/** สรุปทุกรายการเป็นข้อความเดียว ใช้เป็นรายละเอียดของใบแจ้งหนี้ */
export function itemsText(list, { withPrice = false } = {}) {
  return list
    .map((e) => [
      e.name,
      e.model && `รุ่น ${e.model}`,
      e.serialNo && `S/N ${e.serialNo}`,
      e.qty > 1 && `จำนวน ${e.qty}`,
      withPrice && e.unitPrice != null && `ราคา ${Number(e.unitPrice).toLocaleString('en-US')}`,
    ].filter(Boolean).join(' '))
    .join(', ');
}

/** ข้อความรายการพร้อมราคา ไว้เก็บในบันทึกการใช้งาน */
export const itemsLog = (list) => itemsText(list, { withPrice: true }) || 'ไม่มี';

// รายการทั้งหมดในช่องเดียว ใช้ในคิวรีที่ดึงหลายใบพร้อมกัน ref คือคอลัมน์รหัสในคิวรีหลัก มาจากโค้ดเท่านั้น
export const itemsJson = (owner, ref) => {
  const { table, column } = TABLE_OF[owner];
  return `COALESCE((SELECT json_agg(e ORDER BY e.line_no) FROM ${table} e WHERE e.${column} = ${ref}), '[]')`;
};

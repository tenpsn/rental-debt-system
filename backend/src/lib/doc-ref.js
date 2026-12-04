// หาเลขที่หรือชื่อของเอกสารที่ไฟล์แนบอยู่ เอาไว้แสดงในบันทึกการใช้งาน
// รับได้หลายรายการพร้อมกัน คืนค่าเป็น Map ที่ใช้ประเภทกับรหัสเป็นกุญแจ
const QUERIES = {
  INVOICE: 'SELECT id, invoice_no AS ref FROM invoices WHERE id = ANY($1::uuid[])',
  CHEQUE: 'SELECT id, cheque_no AS ref FROM cheques WHERE id = ANY($1::uuid[])',
  CONTRACT: 'SELECT id, contract_no AS ref FROM contracts WHERE id = ANY($1::uuid[])',
  HOSPITAL: 'SELECT id, name AS ref FROM hospitals WHERE id = ANY($1::uuid[])',
  RECEIPT: 'SELECT id, receipt_no AS ref FROM receipts WHERE id = ANY($1::uuid[])',
  PAYMENT: `SELECT p.id, COALESCE(h.name || ' ', '') || 'ยอด ' || to_char(p.amount, 'FM999,999,999,990.00') || ' บาท' AS ref
              FROM payments p LEFT JOIN hospitals h ON h.id = p.hospital_id WHERE p.id = ANY($1::uuid[])`,
};

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const docKey = (entityType, entityId) => `${entityType}:${entityId}`;

export async function lookupDocRefs(db, items) {
  const result = new Map();
  const byType = new Map();
  for (const { entityType, entityId } of items) {
    if (!QUERIES[entityType] || !UUID_PATTERN.test(String(entityId ?? ''))) continue;
    if (!byType.has(entityType)) byType.set(entityType, new Set());
    byType.get(entityType).add(String(entityId));
  }
  for (const [entityType, ids] of byType) {
    const { rows } = await db.query(QUERIES[entityType], [[...ids]]);
    for (const r of rows) result.set(docKey(entityType, r.id), r.ref);
  }
  return result;
}

export async function lookupDocRef(db, entityType, entityId) {
  const refs = await lookupDocRefs(db, [{ entityType, entityId }]);
  return refs.get(docKey(entityType, entityId)) ?? null;
}

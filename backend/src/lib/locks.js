// ล็อกใบแจ้งหนี้ไว้จนจบรายการ กันคนอื่นตัดชำระหรือออกใบเสร็จแทรกเข้ามาพร้อมกัน
// ล็อกเรียงตามรหัสเสมอ กันสองรายการรอกันเองจนค้าง
export async function lockInvoices(client, invoiceIds) {
  const ids = [...new Set(invoiceIds)].sort();
  if (!ids.length) return;
  await client.query('SELECT id FROM invoices WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [ids]);
}

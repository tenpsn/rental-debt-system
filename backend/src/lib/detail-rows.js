// ไฟล์แนบของเอกสารหนึ่งรายการ เรียงจากไฟล์ที่แนบก่อน
export async function listAttachments(db, entityType, entityId) {
  const { rows } = await db.query(
    `SELECT id, file_name, mime_type, size_bytes, created_at
       FROM attachments WHERE entity_type = $1 AND entity_id = $2 ORDER BY created_at`,
    [entityType, entityId],
  );
  return rows.map((a) => ({
    id: a.id,
    fileName: a.file_name,
    mimeType: a.mime_type,
    sizeBytes: Number(a.size_bytes),
    createdAt: a.created_at,
  }));
}

// ใบแจ้งหนี้ที่ถูกตัดชำระ ใช้ทั้งหน้ารายละเอียดเช็คและรายละเอียดการรับชำระ
export const mapAllocation = (a) => ({
  id: a.id,
  invoiceId: a.invoice_id,
  invoiceNo: a.invoice_no,
  invoiceTotal: a.total_amount,
  issueDate: a.issue_date,
  dueDate: a.due_date,
  paymentState: a.payment_state,
  amount: a.amount,
});

// ใบลดหนี้หนึ่งใบ ใช้ทั้งหน้าใบแจ้งหนี้และหน้ารวมใบลดหนี้
export const mapCreditNote = (c) => ({
  id: c.id,
  creditNoteNo: c.credit_note_no,
  issueDate: c.issue_date,
  reason: c.reason,
  amount: c.amount,
  vatAmount: c.vat_amount,
  totalAmount: c.total_amount,
  createdByName: c.created_by_name,
});

import { Router } from 'express';
import { asyncHandler } from '../lib/errors.js';
import { mapCreditNote } from '../lib/detail-rows.js';
import { Filters, listOrder, paginate } from '../lib/query.js';

const FROM_SQL = `FROM credit_notes cn
    JOIN invoices i ON i.id = cn.invoice_id
    JOIN hospitals h ON h.id = i.hospital_id
    LEFT JOIN contracts c ON c.id = i.contract_id
    LEFT JOIN users u ON u.id = cn.created_by`;

const mapListRow = (r) => ({
  ...mapCreditNote(r),
  invoiceId: r.invoice_id,
  invoiceNo: r.invoice_no,
  invoiceStatus: r.invoice_status,
  hospitalName: r.hospital_name,
  newInvoices: r.new_invoices,
});

// คอลัมน์ที่กดเรียงได้ ถ้าไม่ได้เลือกหรือไม่รู้จัก ให้เรียงใบล่าสุดก่อน
const SORT_COLUMNS = { issueDate: 'cn.issue_date', totalAmount: 'cn.total_amount' };

export default function creditNoteRoutes(db) {
  const router = Router();

  /** รายการใบลดหนี้ทีละหน้า พร้อมยอดรวมทั้งหมดตามตัวกรอง ผู้แทนเห็นเฉพาะโรงพยาบาลที่ดูแล */
  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const q = req.query;
      const { params, where } = new Filters(['TRUE'])
        .rep(req)
        .eq('i.hospital_id', q.hospital_id)
        .province(q.province)
        .dateRange('cn.issue_date', q)
        .search(q.search, ['cn.credit_note_no', 'cn.reason', 'i.invoice_no', 'h.name', 'c.contract_no', 'i.contract_name'], (p) => [
          `EXISTS (SELECT 1 FROM invoices n WHERE n.replaces_invoice_id = i.id AND n.invoice_no ILIKE ${p})`,
        ]);
      const filterSql = `${FROM_SQL} WHERE ${where.join(' AND ')}`;
      const [page, sums] = await Promise.all([
        paginate(db, {
          selectSql: `SELECT cn.*, i.invoice_no, i.status AS invoice_status, h.name AS hospital_name, u.full_name AS created_by_name,
                             COALESCE((SELECT json_agg(json_build_object('id', n.id, 'invoiceNo', n.invoice_no) ORDER BY n.created_at, n.invoice_no)
                                         FROM invoices n WHERE n.replaces_invoice_id = i.id), '[]') AS new_invoices
                        ${filterSql} ORDER BY ${listOrder(SORT_COLUMNS, 'cn.credit_note_no', q)}`,
          countSql: `SELECT count(*)::int AS n ${filterSql}`,
          params,
          query: q,
          mapRow: mapListRow,
        }),
        db.query(
          `SELECT COALESCE(SUM(cn.amount), 0) AS amount, COALESCE(SUM(cn.vat_amount), 0) AS vat,
                  COALESCE(SUM(cn.total_amount), 0) AS total ${filterSql}`,
          params,
        ),
      ]);
      const s = sums.rows[0];
      res.json({ ...page, sums: { amount: s.amount, vatAmount: s.vat, totalAmount: s.total } });
    }),
  );

  return router;
}

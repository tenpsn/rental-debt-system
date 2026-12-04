import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, ApiError } from '../lib/errors.js';
import { cancelSchema, dateStr, isoDate as isoDateRe, parse } from '../lib/validate.js';
import { todayIso } from '../lib/dates.js';
import { authorize } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { lockInvoices } from '../lib/locks.js';
import { Filters, ilikeAny, paginate } from '../lib/query.js';
import { throwMissingOr } from '../lib/checks.js';
import { docPrefix, nextDocNo } from '../lib/doc-no.js';

const round2 = (v) => Math.round(Number(v) * 100) / 100;
const round4 = (v) => Math.round(Number(v) * 10000) / 10000;

// ตัวย่อหน้าเลขที่ของแต่ละแบบ ใบเสร็จธรรมดาคือ RE ใบกำกับภาษีคือ TX
const TYPE_CODE = { RECEIPT: 'RE', TAX_INVOICE: 'TX' };

const createSchema = z.object({
  hospitalId: z.string().uuid(),
  receiptType: z.enum(['RECEIPT', 'TAX_INVOICE']),
  issueDate: dateStr,
  invoiceIds: z.array(z.string().uuid()).min(1, 'กรุณาเลือกใบแจ้งหนี้อย่างน้อย 1 ใบ').max(200),
  note: z.string().max(1000).optional().nullable(),
});

// เลขที่ใบเสร็จถัดไป เช่น GD-RE69-12/001 รันใหม่ทุกเดือน แยกชุดตามแบบ
// lock เป็นเท็จใช้แสดงในหน้าจอก่อนบันทึก ไม่ล็อกเลข
const nextReceiptNo = (client, type, issueDate, lock = true) =>
  nextDocNo(client, 'receipts', 'receipt_no', docPrefix(TYPE_CODE[type], issueDate), lock);

const mapReceipt = (r) => ({
  id: r.id,
  receiptNo: r.receipt_no,
  receiptType: r.receipt_type,
  hospitalId: r.hospital_id,
  hospitalName: r.hospital_name,
  issueDate: r.issue_date,
  amount: r.amount,
  vatAmount: r.vat_amount,
  totalAmount: r.total_amount,
  status: r.status,
  note: r.note,
  cancelReason: r.cancel_reason,
  cancelledAt: r.cancelled_at,
  cancelledByName: r.cancelled_by_name ?? null,
  createdByName: r.created_by_name ?? null,
  createdAt: r.created_at,
  invoiceCount: Number(r.invoice_count || 0),
  invoiceNos: r.invoice_nos ?? [],
});

const RECEIPT_SELECT = `
  SELECT r.*, h.name AS hospital_name, cu.full_name AS created_by_name, xu.full_name AS cancelled_by_name,
         (SELECT count(*) FROM receipt_items ri WHERE ri.receipt_id = r.id) AS invoice_count,
         (SELECT array_agg(i.invoice_no ORDER BY i.invoice_no)
            FROM receipt_items ri JOIN invoices i ON i.id = ri.invoice_id WHERE ri.receipt_id = r.id) AS invoice_nos
    FROM receipts r
    JOIN hospitals h ON h.id = r.hospital_id
    LEFT JOIN users cu ON cu.id = r.created_by
    LEFT JOIN users xu ON xu.id = r.cancelled_by`;

export default function receiptRoutes(db) {
  const router = Router();

  /** รายการใบเสร็จทีละหน้า ผู้แทนเห็นเฉพาะโรงพยาบาลที่ตัวเองดูแล */
  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const q = req.query;
      const { params, where } = new Filters(['TRUE'])
        .eq('h.rep_id', req.user.role === 'REP' ? req.user.id : null)
        .eq('r.hospital_id', q.hospital_id)
        .eq('r.receipt_type::text', q.type)
        .eq('r.status', q.status)
        .dateRange('r.issue_date', q)
        .search(q.search, ['r.receipt_no', 'h.name'], (p) => [
          `EXISTS (SELECT 1 FROM receipt_items ri JOIN invoices i ON i.id = ri.invoice_id
                     LEFT JOIN contracts c ON c.id = i.contract_id
                    WHERE ri.receipt_id = r.id
                      AND ${ilikeAny(p, ['i.invoice_no', 'c.contract_no', 'i.contract_name'])})`,
        ]);
      const whereSql = where.join(' AND ');
      res.json(await paginate(db, {
        selectSql: `${RECEIPT_SELECT} WHERE ${whereSql} ORDER BY r.issue_date DESC, r.receipt_no DESC`,
        countSql: `SELECT count(*)::int AS n FROM receipts r JOIN hospitals h ON h.id = r.hospital_id WHERE ${whereSql}`,
        params,
        query: req.query,
        mapRow: mapReceipt,
      }));
    }),
  );

  /** เลขที่ใบเสร็จถัดไปตามแบบและวันที่ แสดงให้ดูก่อนบันทึก */
  router.get(
    '/next-number',
    asyncHandler(async (req, res) => {
      const { type } = parse(z.object({ type: z.enum(['RECEIPT', 'TAX_INVOICE']) }), req.query);
      const date = isoDateRe.test(String(req.query.date || '')) ? String(req.query.date) : todayIso();
      res.json({ next: await nextReceiptNo(db, type, date, false) });
    }),
  );

  /** ใบแจ้งหนี้ที่ชำระครบแล้วและยังไม่มีใบเสร็จ ใช้เลือกตอนออกใบเสร็จ */
  router.get(
    '/eligible-invoices',
    authorize('ADMIN', 'ACCOUNTING', 'MANAGER'),
    asyncHandler(async (req, res) => {
      if (!req.query.hospital_id) return res.json([]);
      const { rows } = await db.query(
        `SELECT v.id, v.invoice_no, v.issue_date, v.description, v.period_label, v.period_no,
                v.amount, v.vat_amount, v.total_amount, v.last_paid_on
           FROM v_invoice_receivable v
          WHERE v.hospital_id = $1 AND v.payment_state = 'PAID'
            AND NOT EXISTS (SELECT 1 FROM receipt_items ri WHERE ri.invoice_id = v.id AND ri.is_active)
          ORDER BY v.issue_date NULLS LAST, v.invoice_no`,
        [req.query.hospital_id],
      );
      res.json(
        rows.map((v) => ({
          id: v.id,
          invoiceNo: v.invoice_no,
          issueDate: v.issue_date,
          description: v.description,
          periodLabel: v.period_label ?? (v.period_no ? `งวด ${v.period_no}` : null),
          amount: v.amount,
          vatAmount: v.vat_amount,
          totalAmount: v.total_amount,
          lastPaidOn: v.last_paid_on,
        })),
      );
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const { rows } = await db.query(`${RECEIPT_SELECT} WHERE r.id = $1`, [req.params.id]);
      const receipt = rows[0];
      if (!receipt) throw ApiError.notFound('ไม่พบใบเสร็จ');
      // ผู้แทนดูได้เฉพาะของโรงพยาบาลที่ตัวเองดูแล ถ้าไม่ใช่ตอบว่าไม่พบ
      if (req.user.role === 'REP') {
        const own = await db.query('SELECT 1 FROM hospitals WHERE id = $1 AND rep_id = $2', [receipt.hospital_id, req.user.id]);
        if (!own.rowCount) throw ApiError.notFound('ไม่พบใบเสร็จ');
      }
      const items = await db.query(
        `SELECT ri.*, i.invoice_no, i.issue_date, i.description, i.period_label, i.usage_qty,
                c.pricing_mode, c.unit_name, c.title AS contract_title, c.payment_term_days,
                (SELECT string_agg(e.name
                                   || COALESCE(' รุ่น ' || NULLIF(e.model, ''), '')
                                   || COALESCE(' S/N ' || NULLIF(e.serial_no, ''), '')
                                   || CASE WHEN e.qty > 1 THEN ' จำนวน ' || e.qty || ' เครื่อง' ELSE '' END,
                                 chr(10) ORDER BY e.name)
                   FROM equipment e WHERE e.contract_id = i.contract_id) AS equipment_names
           FROM receipt_items ri JOIN invoices i ON i.id = ri.invoice_id
           LEFT JOIN contracts c ON c.id = i.contract_id
          WHERE ri.receipt_id = $1 ORDER BY i.invoice_no`,
        [req.params.id],
      );
      // ข้อมูลลูกค้าที่ใช้พิมพ์ใบเสร็จ
      const hospital = await db.query('SELECT code, address, tax_id, contact_name FROM hospitals WHERE id = $1', [
        receipt.hospital_id,
      ]);
      const h = hospital.rows[0] || {};
      res.json({
        ...mapReceipt(receipt),
        hospitalCode: h.code ?? null,
        hospitalAddress: h.address ?? null,
        hospitalTaxId: h.tax_id ?? null,
        hospitalContactName: h.contact_name ?? null,
        items: items.rows.map((it) => ({
          invoiceId: it.invoice_id,
          invoiceNo: it.invoice_no,
          issueDate: it.issue_date,
          description: it.description,
          periodLabel: it.period_label,
          amount: it.amount,
          vatAmount: it.vat_amount,
          totalAmount: it.total_amount,
          usageQty: it.usage_qty,
          pricingMode: it.pricing_mode,
          unitName: it.unit_name,
          contractTitle: it.contract_title,
          paymentTermDays: it.payment_term_days,
          equipmentNames: it.equipment_names,
        })),
      });
    }),
  );

  /** ออกใบเสร็จ 1 ใบ จากใบแจ้งหนี้ที่ชำระครบแล้วของโรงพยาบาลเดียวกัน */
  router.post(
    '/',
    authorize('ADMIN', 'ACCOUNTING', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const b = parse(createSchema, req.body);
      const invoiceIds = [...new Set(b.invoiceIds)];

      const created = await db.tx(async (client) => {
        // ล็อกใบแจ้งหนี้ที่เลือกไว้ กันสองคนออกใบเสร็จให้ใบเดียวกันพร้อมกัน
        await lockInvoices(client, invoiceIds);
        const { rows: invoices } = await client.query(
          `SELECT v.id, v.invoice_no, v.hospital_id, v.payment_state, v.amount, v.vat_amount, v.total_amount,
                  (SELECT r.receipt_no FROM receipt_items ri JOIN receipts r ON r.id = ri.receipt_id
                    WHERE ri.invoice_id = v.id AND ri.is_active LIMIT 1) AS active_receipt_no
             FROM v_invoice_receivable v WHERE v.id = ANY($1::uuid[]) ORDER BY v.invoice_no`,
          [invoiceIds],
        );
        if (invoices.length !== invoiceIds.length) throw ApiError.badRequest('ไม่พบใบแจ้งหนี้บางใบที่เลือก');
        for (const inv of invoices) {
          if (inv.hospital_id !== b.hospitalId) throw ApiError.badRequest(`ใบแจ้งหนี้ ${inv.invoice_no} เป็นของลูกค้ารายอื่น`);
          if (inv.active_receipt_no) {
            throw ApiError.conflict(`ใบแจ้งหนี้ ${inv.invoice_no} ออกใบเสร็จไปแล้ว (${inv.active_receipt_no})`);
          }
          if (inv.payment_state !== 'PAID') throw ApiError.conflict(`ใบแจ้งหนี้ ${inv.invoice_no} ยังชำระไม่ครบ`);
        }

        const amount = round4(invoices.reduce((s, i) => s + Number(i.amount), 0));
        const vat = round4(invoices.reduce((s, i) => s + Number(i.vat_amount), 0));
        const total = round2(invoices.reduce((s, i) => s + Number(i.total_amount), 0));
        const receiptNo = await nextReceiptNo(client, b.receiptType, b.issueDate);

        const ins = await client.query(
          `INSERT INTO receipts (receipt_no, receipt_type, hospital_id, issue_date, amount, vat_amount, total_amount, note, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, receipt_no`,
          [receiptNo, b.receiptType, b.hospitalId, b.issueDate, amount, vat, total, b.note ?? null, req.user.id],
        );
        const receipt = ins.rows[0];
        for (const inv of invoices) {
          await client.query(
            `INSERT INTO receipt_items (receipt_id, invoice_id, amount, vat_amount, total_amount)
             VALUES ($1,$2,$3,$4,$5)`,
            [receipt.id, inv.id, inv.amount, inv.vat_amount, inv.total_amount],
          );
        }
        return { id: receipt.id, receiptNo: receipt.receipt_no, total, invoiceNos: invoices.map((i) => i.invoice_no) };
      });

      await audit(db, req, {
        action: 'CREATE',
        entityType: 'RECEIPT',
        entityId: created.id,
        payload: { receiptNo: created.receiptNo, receiptType: b.receiptType, issueDate: b.issueDate, total: created.total, invoiceNos: created.invoiceNos },
      });
      res.status(201).json({ id: created.id, receiptNo: created.receiptNo });
    }),
  );

  /** ยกเลิกใบเสร็จ เลขเดิมเก็บไว้ไม่นำกลับมาใช้ ใบแจ้งหนี้ในใบนี้ออกใบเสร็จใหม่ได้ */
  router.post(
    '/:id/cancel',
    authorize('ADMIN', 'ACCOUNTING', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const b = parse(cancelSchema, req.body ?? {});
      const result = await db.tx(async (client) => {
        const upd = await client.query(
          `UPDATE receipts SET status = 'CANCELLED', cancel_reason = $2, cancelled_at = now(), cancelled_by = $3
            WHERE id = $1 AND status <> 'CANCELLED' RETURNING receipt_no, total_amount`,
          [req.params.id, b.reason || null, req.user.id],
        );
        if (!upd.rowCount) {
          await throwMissingOr(client, 'receipts', req.params.id, 'ไม่พบใบเสร็จ', ApiError.conflict('ใบเสร็จนี้ถูกยกเลิกไปแล้ว'));
        }
        await client.query('UPDATE receipt_items SET is_active = FALSE WHERE receipt_id = $1', [req.params.id]);
        return upd.rows[0];
      });
      await audit(db, req, {
        action: 'CANCEL',
        entityType: 'RECEIPT',
        entityId: req.params.id,
        payload: { receiptNo: result.receipt_no, total: result.total_amount, note: b.reason || null },
      });
      res.json({ ok: true });
    }),
  );

  return router;
}

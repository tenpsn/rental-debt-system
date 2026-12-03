import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, ApiError } from '../lib/errors.js';
import { dateStr, parse, positiveMoney } from '../lib/validate.js';
import { assertRepAccess, authorize } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { lockInvoices } from '../lib/locks.js';

const round2 = (v) => Math.round(Number(v) * 100) / 100;

// รับชำระแบบโอนหรือเงินสด 1 ครั้ง ตัดชำระได้หลายใบแจ้งหนี้
const createSchema = z.object({
  hospitalId: z.string().uuid(),
  paidOn: dateStr.optional().nullable(),
  method: z.enum(['TRANSFER', 'CASH', 'OTHER']).optional().nullable(),
  amount: positiveMoney,
  reference: z.string().max(200).optional().nullable(),
  note: z.string().max(1000).optional().nullable(),
  allocations: z.array(z.object({ invoiceId: z.string().uuid(), amount: positiveMoney })).min(1, 'กรุณาเลือกใบแจ้งหนี้อย่างน้อย 1 ใบ'),
});

const mapPayment = (p) => ({
  id: p.id,
  hospitalId: p.hospital_id,
  hospitalName: p.hospital_name,
  repName: p.rep_name,
  paidOn: p.paid_on,
  method: p.method,
  amount: p.amount,
  reference: p.reference,
  note: p.note,
  recordedByName: p.recorded_by_name,
  createdAt: p.created_at,
  invoiceCount: Number(p.invoice_count || 0),
  invoiceNos: p.invoice_nos || '',
  slipCount: Number(p.slip_count || 0),
  status: p.status,
  cancelReason: p.cancel_reason,
  cancelledAt: p.cancelled_at,
  cancelledByName: p.cancelled_by_name ?? null,
});

const cancelSchema = z.object({
  reason: z.string().trim().max(1000).optional().nullable(),
});

export default function paymentRoutes(db) {
  const router = Router();

  /** รายการรับชำระแบบโอนและเงินสด หนึ่งแถวต่อการรับเงินหนึ่งครั้ง */
  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const params = [];
      const where = [];
      if (req.user.role === 'REP') {
        params.push(req.user.id);
        where.push(`h.rep_id = $${params.length}`);
      } else if (req.query.rep_id) {
        params.push(req.query.rep_id);
        where.push(`h.rep_id = $${params.length}`);
      }
      if (req.query.hospital_id) {
        params.push(req.query.hospital_id);
        where.push(`p.hospital_id = $${params.length}`);
      }
      if (req.query.method) {
        params.push(req.query.method);
        where.push(`p.method::text = $${params.length}`);
      }
      if (req.query.status === 'ACTIVE' || req.query.status === 'CANCELLED') {
        params.push(req.query.status);
        where.push(`p.status = $${params.length}`);
      }
      if (req.query.date_from) {
        params.push(req.query.date_from);
        where.push(`p.paid_on >= $${params.length}`);
      }
      if (req.query.date_to) {
        params.push(req.query.date_to);
        where.push(`p.paid_on <= $${params.length}`);
      }
      // นับเฉพาะใบแจ้งหนี้ที่ยังไม่ยกเลิก การรับเงินที่ไม่มีใบเหลือจะไม่แสดง
      // รายการที่ยกเลิกแล้วยังแสดงอยู่ ใช้ใบแจ้งหนี้ที่เก็บไว้ตอนยกเลิก
      where.push(`(p.status = 'CANCELLED' OR al.invoice_count > 0)`);
      const { rows } = await db.query(
        `SELECT p.*, h.name AS hospital_name, u.full_name AS rep_name, rb.full_name AS recorded_by_name,
                CASE WHEN p.status = 'CANCELLED' THEN jsonb_array_length(COALESCE(p.cancelled_allocations, '[]'::jsonb)) ELSE al.invoice_count END AS invoice_count,
                CASE WHEN p.status = 'CANCELLED'
                     THEN (SELECT string_agg(x->>'invoiceNo', ', ' ORDER BY x->>'invoiceNo') FROM jsonb_array_elements(COALESCE(p.cancelled_allocations, '[]'::jsonb)) x)
                     ELSE al.invoice_nos END AS invoice_nos,
                (SELECT count(*) FROM attachments a WHERE a.entity_type = 'PAYMENT' AND a.entity_id = p.id)::int AS slip_count
           FROM payments p
           LEFT JOIN LATERAL (
             SELECT count(*) AS invoice_count, string_agg(i.invoice_no, ', ' ORDER BY i.invoice_no) AS invoice_nos
               FROM invoice_payments ip JOIN invoices i ON i.id = ip.invoice_id
              WHERE ip.payment_id = p.id AND i.status <> 'CANCELLED'
           ) al ON TRUE
           LEFT JOIN hospitals h ON h.id = p.hospital_id
           LEFT JOIN users u ON u.id = h.rep_id
           LEFT JOIN users rb ON rb.id = p.recorded_by
          WHERE ${where.join(' AND ')}
          ORDER BY p.paid_on DESC NULLS LAST, p.created_at DESC`,
        params,
      );
      res.json(rows.map(mapPayment));
    }),
  );

  /** รายละเอียดการรับชำระ พร้อมใบแจ้งหนี้ที่ตัดชำระ และสลิป */
  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      await assertRepAccess(db, req.user, 'PAYMENT', req.params.id);
      const { rows } = await db.query(
        `SELECT p.*, h.name AS hospital_name, u.full_name AS rep_name, rb.full_name AS recorded_by_name,
                xu.full_name AS cancelled_by_name
           FROM payments p
           LEFT JOIN hospitals h ON h.id = p.hospital_id
           LEFT JOIN users u ON u.id = h.rep_id
           LEFT JOIN users rb ON rb.id = p.recorded_by
           LEFT JOIN users xu ON xu.id = p.cancelled_by
          WHERE p.id = $1`,
        [req.params.id],
      );
      const payment = rows[0];
      if (!payment) throw ApiError.notFound('ไม่พบรายการรับชำระ');

      // รายการที่ยกเลิกแล้ว ดึงใบแจ้งหนี้จากที่เก็บไว้ตอนยกเลิก
      const allocationQuery = payment.status === 'CANCELLED'
        ? db.query(
          `SELECT v.id, v.id AS invoice_id, (x->>'amount')::numeric AS amount, v.invoice_no, v.total_amount,
                  v.issue_date, v.due_date, v.payment_state
             FROM jsonb_array_elements(COALESCE($1::jsonb, '[]'::jsonb)) x
             JOIN v_invoice_receivable v ON v.id = (x->>'invoiceId')::uuid
            ORDER BY v.invoice_no`,
          [JSON.stringify(payment.cancelled_allocations ?? [])],
        )
        : db.query(
          `SELECT ip.id, ip.invoice_id, ip.amount, v.invoice_no, v.total_amount, v.issue_date, v.due_date, v.payment_state
             FROM invoice_payments ip
             JOIN v_invoice_receivable v ON v.id = ip.invoice_id
            WHERE ip.payment_id = $1 ORDER BY v.invoice_no`,
          [req.params.id],
        );
      const [allocations, attachments] = await Promise.all([
        allocationQuery,
        db.query(
          `SELECT a.id, a.file_name, a.mime_type, a.size_bytes, a.created_at, u.full_name AS uploaded_by_name
             FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by
            WHERE a.entity_type = 'PAYMENT' AND a.entity_id = $1 ORDER BY a.created_at`,
          [req.params.id],
        ),
      ]);

      res.json({
        ...mapPayment(payment),
        invoiceCount: allocations.rowCount,
        allocatedAmount: round2(allocations.rows.reduce((sum, a) => sum + Number(a.amount), 0)),
        slipCount: attachments.rowCount,
        allocations: allocations.rows.map((a) => ({
          id: a.id,
          invoiceId: a.invoice_id,
          invoiceNo: a.invoice_no,
          invoiceTotal: a.total_amount,
          issueDate: a.issue_date,
          dueDate: a.due_date,
          paymentState: a.payment_state,
          amount: a.amount,
        })),
        attachments: attachments.rows.map((a) => ({
          id: a.id,
          fileName: a.file_name,
          mimeType: a.mime_type,
          sizeBytes: Number(a.size_bytes),
          uploadedByName: a.uploaded_by_name,
          createdAt: a.created_at,
        })),
      });
    }),
  );

  /** บันทึกรับชำระแบบโอนหรือเงินสด ยอดตัดชำระรวมต้องเท่ากับยอดเงินที่ได้รับ */
  router.post(
    '/',
    authorize('ADMIN', 'ACCOUNTING', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const b = parse(createSchema, req.body);
      const totalAllocated = round2(b.allocations.reduce((sum, a) => sum + a.amount, 0));
      if (Math.abs(totalAllocated - round2(b.amount)) > 0.01) {
        throw ApiError.badRequest('ยอดตัดชำระรวมต้องเท่ากับจำนวนเงินที่ได้รับ');
      }
      if (new Set(b.allocations.map((a) => a.invoiceId)).size !== b.allocations.length) {
        throw ApiError.badRequest('เลือกใบแจ้งหนี้ซ้ำกัน');
      }

      const created = await db.tx(async (client) => {
        const h = await client.query('SELECT 1 FROM hospitals WHERE id = $1', [b.hospitalId]);
        if (!h.rowCount) throw ApiError.badRequest('ไม่พบโรงพยาบาล');

        await lockInvoices(client, b.allocations.map((a) => a.invoiceId));
        const details = [];
        for (const a of b.allocations) {
          // ล็อกใบแจ้งหนี้ไว้ กันบันทึกรับเงินซ้อนกันจนเกินยอด
          const lock = await client.query('SELECT status FROM invoices WHERE id = $1 FOR UPDATE', [a.invoiceId]);
          if (!lock.rowCount) throw ApiError.badRequest('ไม่พบใบแจ้งหนี้');
          if (lock.rows[0].status === 'CANCELLED') throw ApiError.conflict('มีใบแจ้งหนี้ที่ถูกยกเลิกแล้ว');
          const inv = await client.query(
            'SELECT invoice_no, hospital_id, unallocated_amount FROM v_invoice_receivable WHERE id = $1',
            [a.invoiceId],
          );
          const row = inv.rows[0];
          if (row.hospital_id !== b.hospitalId) {
            throw ApiError.badRequest(`ใบแจ้งหนี้ ${row.invoice_no} ไม่ได้เป็นของโรงพยาบาลที่เลือก`);
          }
          const remaining = round2(row.unallocated_amount);
          if (round2(a.amount) > remaining + 0.01) {
            throw ApiError.badRequest(`ยอดตัดชำระ ${row.invoice_no} เกินยอดคงเหลือ (คงเหลือ ${remaining.toLocaleString('th-TH')} บาท)`);
          }
          details.push({ invoiceNo: row.invoice_no, amount: round2(a.amount) });
        }

        const ins = await client.query(
          `INSERT INTO payments (hospital_id, paid_on, method, amount, reference, note, recorded_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
          [b.hospitalId, b.paidOn ?? null, b.method ?? null, b.amount, b.reference ?? null, b.note ?? null, req.user.id],
        );
        const paymentId = ins.rows[0].id;
        for (const a of b.allocations) {
          await client.query(
            `INSERT INTO invoice_payments (payment_id, invoice_id, paid_on, method, amount, reference, note, recorded_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [paymentId, a.invoiceId, b.paidOn ?? null, b.method ?? null, a.amount, b.reference ?? null, b.note ?? null, req.user.id],
          );
        }
        return { paymentId, details };
      });

      await audit(db, req, {
        action: 'CREATE',
        entityType: 'PAYMENT',
        entityId: created.paymentId,
        payload: {
          hospitalId: b.hospitalId, paidOn: b.paidOn, method: b.method, amount: b.amount,
          reference: b.reference, note: b.note, allocations: created.details,
        },
      });
      res.status(201).json({ id: created.paymentId });
    }),
  );

  /** ยกเลิกการรับชำระ เก็บประวัติและสลิปไว้ ยอดที่ตัดชำระคืนกลับไปที่ใบแจ้งหนี้ */
  router.post(
    '/:id/cancel',
    authorize('ADMIN', 'ACCOUNTING', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const b = parse(cancelSchema, req.body ?? {});
      const result = await db.tx(async (client) => {
        const { rows } = await client.query('SELECT * FROM payments WHERE id = $1 FOR UPDATE', [req.params.id]);
        const payment = rows[0];
        if (!payment) throw ApiError.notFound('ไม่พบรายการรับชำระ');
        if (payment.status === 'CANCELLED') throw ApiError.conflict('รายการรับชำระนี้ยกเลิกไปแล้ว');
        const inv = await client.query('SELECT invoice_id FROM invoice_payments WHERE payment_id = $1', [payment.id]);
        await lockInvoices(client, inv.rows.map((r) => r.invoice_id));
        // ใบที่ออกใบเสร็จแล้ว ห้ามยกเลิกรายการรับชำระ ต้องยกเลิกใบเสร็จก่อน
        const rc = await client.query(
          `SELECT r.receipt_no FROM invoice_payments ip
             JOIN receipt_items ri ON ri.invoice_id = ip.invoice_id AND ri.is_active
             JOIN receipts r ON r.id = ri.receipt_id
            WHERE ip.payment_id = $1 LIMIT 1`,
          [payment.id],
        );
        if (rc.rowCount) throw ApiError.conflict(`มีใบแจ้งหนี้ที่ออกใบเสร็จแล้ว (${rc.rows[0].receipt_no}) ต้องยกเลิกใบเสร็จก่อน`);
        const allocations = await client.query(
          `SELECT ip.invoice_id, ip.amount, i.invoice_no FROM invoice_payments ip JOIN invoices i ON i.id = ip.invoice_id
            WHERE ip.payment_id = $1 ORDER BY i.invoice_no`,
          [payment.id],
        );
        const kept = allocations.rows.map((a) => ({ invoiceId: a.invoice_id, invoiceNo: a.invoice_no, amount: Number(a.amount) }));
        // ลบยอดตัดชำระออกจากใบแจ้งหนี้ แต่เก็บรายการไว้ที่หัวเพื่อดูย้อนหลัง
        await client.query('DELETE FROM invoice_payments WHERE payment_id = $1', [payment.id]);
        await client.query(
          `UPDATE payments SET status = 'CANCELLED', cancel_reason = $2, cancelled_at = now(), cancelled_by = $3,
                  cancelled_allocations = $4::jsonb
            WHERE id = $1`,
          [payment.id, b.reason || null, req.user.id, JSON.stringify(kept)],
        );
        return { payment, kept };
      });

      const p = result.payment;
      await audit(db, req, {
        action: 'CANCEL',
        entityType: 'PAYMENT',
        entityId: req.params.id,
        payload: {
          paidOn: p.paid_on, method: p.method, amount: Number(p.amount), reference: p.reference, hospitalId: p.hospital_id,
          reason: b.reason || null,
          allocations: result.kept.map((a) => ({ invoiceNo: a.invoiceNo, amount: a.amount })),
        },
      });
      res.json({ ok: true });
    }),
  );

  return router;
}

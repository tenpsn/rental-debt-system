import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, ApiError } from '../lib/errors.js';
import { clampLimit, dateStr, nonNegativeMoney, parse, positiveMoney } from '../lib/validate.js';
import { assertRepAccess, authorize } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { lockInvoices } from '../lib/locks.js';

const round2 = (v) => Math.round(Number(v) * 100) / 100;

const createSchema = z.object({
  chequeNo: z.string().min(1, 'กรุณากรอกเลขที่เช็ค'),
  bankName: z.string().min(1, 'กรุณากรอกธนาคาร'),
  bankBranch: z.string().optional().nullable(),
  amount: positiveMoney,
  chequeDate: dateStr,
  receivedDate: dateStr,
  receivedBy: z.string().uuid().optional().nullable(),
  hospitalId: z.string().uuid(),
  deliveryMethod: z.enum(['REP_PICKUP', 'SENT_TO_COMPANY', 'REP_TO_COMPANY', 'HAND_DELIVERED']).default('REP_PICKUP'),
  companyReceivedDate: dateStr.optional().nullable(),
  note: z.string().optional().nullable(),
  allocations: z
    .array(z.object({ invoiceId: z.string().uuid(), amount: positiveMoney }))
    .default([]),
});

// สถานะถัดไปที่เปลี่ยนได้ เช็คต้องเดินตามลำดับ ผู้ดูแลระบบเท่านั้นที่ย้อนหรือข้ามขั้นได้
export const NEXT_CHEQUE_STATUS = {
  RECEIVED: ['DEPOSITED', 'RETURNED'],
  DEPOSITED: ['CLEARED', 'BOUNCED'],
  CLEARED: [],
  BOUNCED: [],
  RETURNED: [],
  CANCELLED: [],
};

const cancelSchema = z.object({
  reason: z.string().trim().max(1000).optional().nullable(),
});

const mapCheque = (c) => ({
  id: c.id,
  chequeNo: c.cheque_no,
  bankName: c.bank_name,
  bankBranch: c.bank_branch,
  amount: c.amount,
  chequeDate: c.cheque_date,
  receivedDate: c.received_date,
  receivedById: c.received_by,
  receivedByName: c.received_by_name,
  hospitalId: c.hospital_id,
  hospitalName: c.hospital_name,
  repName: c.rep_name,
  deliveryMethod: c.delivery_method,
  companyReceivedDate: c.company_received_date,
  depositedDate: c.deposited_date,
  clearedDate: c.cleared_date,
  status: c.status,
  note: c.note,
  allocatedAmount: Number(c.allocated_amount || 0),
  invoiceCount: Number(c.invoice_count || 0),
  attachmentCount: Number(c.attachment_count || 0),
  atCompany: Boolean(c.company_received_date),
  cancelReason: c.cancel_reason ?? null,
  cancelledAt: c.cancelled_at ?? null,
  cancelledByName: c.cancelled_by_name ?? null,
});

export default function chequeRoutes(db) {
  const router = Router();

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const params = [];
      const where = ['TRUE'];
      if (req.user.role === 'REP') {
        params.push(req.user.id);
        where.push(`(h.rep_id = $${params.length} OR ch.received_by = $${params.length})`);
      } else if (req.query.rep_id) {
        params.push(req.query.rep_id);
        where.push(`h.rep_id = $${params.length}`);
      }
      if (req.query.hospital_id) {
        params.push(req.query.hospital_id);
        where.push(`ch.hospital_id = $${params.length}`);
      }
      if (req.query.status) {
        params.push(req.query.status);
        where.push(`ch.status = $${params.length}`);
      }
      if (req.query.date_from) {
        params.push(req.query.date_from);
        where.push(`ch.received_date >= $${params.length}`);
      }
      if (req.query.date_to) {
        params.push(req.query.date_to);
        where.push(`ch.received_date <= $${params.length}`);
      }
      if (req.query.not_at_company === 'true') where.push('ch.company_received_date IS NULL');
      if (req.query.search) {
        params.push(`%${req.query.search}%`);
        where.push(`(ch.cheque_no ILIKE $${params.length} OR ch.bank_name ILIKE $${params.length} OR h.name ILIKE $${params.length})`);
      }

      const { rows } = await db.query(
        `SELECT ch.*, h.name AS hospital_name, u.full_name AS received_by_name, rp.full_name AS rep_name,
                COALESCE(a.allocated_amount, 0) AS allocated_amount,
                COALESCE(a.invoice_count, 0) AS invoice_count,
                COALESCE(att.n, 0) AS attachment_count
           FROM cheques ch
           JOIN hospitals h ON h.id = ch.hospital_id
           LEFT JOIN users u ON u.id = ch.received_by
           LEFT JOIN users rp ON rp.id = h.rep_id
           LEFT JOIN LATERAL (
             SELECT SUM(amount) AS allocated_amount, COUNT(*) AS invoice_count
               FROM cheque_allocations WHERE cheque_id = ch.id
           ) a ON TRUE
           LEFT JOIN LATERAL (
             SELECT COUNT(*) AS n FROM attachments WHERE entity_type = 'CHEQUE' AND entity_id = ch.id
           ) att ON TRUE
          WHERE ${where.join(' AND ')}
          ORDER BY ch.received_date DESC, ch.created_at DESC`,
        params,
      );
      res.json(rows.map(mapCheque));
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      await assertRepAccess(db, req.user, 'CHEQUE', req.params.id);
      const { rows } = await db.query(
        `SELECT ch.*, h.name AS hospital_name, u.full_name AS received_by_name, rp.full_name AS rep_name,
                xu.full_name AS cancelled_by_name, COALESCE(a.allocated_amount, 0) AS allocated_amount
           FROM cheques ch
           JOIN hospitals h ON h.id = ch.hospital_id
           LEFT JOIN users u ON u.id = ch.received_by
           LEFT JOIN users rp ON rp.id = h.rep_id
           LEFT JOIN users xu ON xu.id = ch.cancelled_by
           LEFT JOIN LATERAL (SELECT SUM(amount) AS allocated_amount FROM cheque_allocations WHERE cheque_id = ch.id) a ON TRUE
          WHERE ch.id = $1`,
        [req.params.id],
      );
      const cheque = rows[0];
      if (!cheque) throw ApiError.notFound('ไม่พบเช็ค');

      const [allocations, attachments] = await Promise.all([
        db.query(
          `SELECT a.*, v.invoice_no, v.total_amount, v.issue_date, v.due_date, v.payment_state
             FROM cheque_allocations a
             JOIN v_invoice_receivable v ON v.id = a.invoice_id
            WHERE a.cheque_id = $1 ORDER BY v.invoice_no`,
          [req.params.id],
        ),
        db.query(
          `SELECT a.id, a.file_name, a.mime_type, a.size_bytes, a.created_at, u.full_name AS uploaded_by_name
             FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by
            WHERE a.entity_type = 'CHEQUE' AND a.entity_id = $1 ORDER BY a.created_at`,
          [req.params.id],
        ),
      ]);

      res.json({
        ...mapCheque(cheque),
        // นับจำนวนใบแจ้งหนี้จากรายการตัดชำระจริง
        invoiceCount: allocations.rowCount,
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

  router.post(
    '/',
    authorize('ADMIN', 'ACCOUNTING', 'MANAGER', 'REP'),
    asyncHandler(async (req, res) => {
      const b = parse(createSchema, req.body);

      const created = await db.tx(async (client) => {
        const h = await client.query('SELECT rep_id FROM hospitals WHERE id = $1', [b.hospitalId]);
        if (!h.rowCount) throw ApiError.badRequest('ไม่พบโรงพยาบาล');
        if (req.user.role === 'REP' && h.rows[0].rep_id !== req.user.id) {
          throw ApiError.forbidden('รับเช็คได้เฉพาะโรงพยาบาลในพื้นที่ที่รับผิดชอบ');
        }

        const totalAllocated = round2(b.allocations.reduce((sum, a) => sum + a.amount, 0));
        if (totalAllocated > round2(b.amount) + 0.01) {
          throw ApiError.badRequest('ยอดตัดชำระรวมมากกว่ายอดเช็ค');
        }

        await lockInvoices(client, b.allocations.map((a) => a.invoiceId));
        const allocationDetails = [];
        for (const a of b.allocations) {
          const inv = await client.query(
            `SELECT v.id, v.invoice_no, v.hospital_id, v.unallocated_amount FROM v_invoice_receivable v
              WHERE v.id = $1 AND v.status <> 'CANCELLED'`,
            [a.invoiceId],
          );
          if (!inv.rowCount) throw ApiError.badRequest(`ไม่พบใบแจ้งหนี้ ${a.invoiceId}`);
          allocationDetails.push({
            invoiceNo: inv.rows[0].invoice_no,
            amount: round2(a.amount),
            outstandingBefore: round2(inv.rows[0].unallocated_amount),
          });
          if (inv.rows[0].hospital_id !== b.hospitalId) {
            throw ApiError.badRequest('ใบแจ้งหนี้ไม่ได้เป็นของโรงพยาบาลเดียวกับเช็ค');
          }
          if (round2(a.amount) > round2(inv.rows[0].unallocated_amount) + 0.01) {
            throw ApiError.badRequest('ยอดตัดชำระมากกว่ายอดค้างของใบแจ้งหนี้');
          }
        }

        // ผู้แทนบันทึกได้เฉพาะเช็คที่ตัวเองเป็นคนรับ คนอื่นระบุผู้รับได้
        const receivedBy = req.user.role === 'REP' ? req.user.id : b.receivedBy || req.user.id;
        const ins = await client.query(
          `INSERT INTO cheques (cheque_no, bank_name, bank_branch, amount, cheque_date, received_date,
                               received_by, hospital_id, delivery_method, company_received_date, note)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
          [b.chequeNo, b.bankName, b.bankBranch ?? null, b.amount, b.chequeDate, b.receivedDate,
           receivedBy, b.hospitalId, b.deliveryMethod, b.companyReceivedDate ?? null, b.note ?? null],
        );
        const cheque = ins.rows[0];

        for (const a of b.allocations) {
          await client.query('INSERT INTO cheque_allocations (cheque_id, invoice_id, amount) VALUES ($1,$2,$3)', [
            cheque.id,
            a.invoiceId,
            a.amount,
          ]);
        }
        return { cheque, allocationDetails };
      });

      // บันทึกให้รู้ว่าเช็คใบนี้ตัดชำระใบแจ้งหนี้ใบไหน ใบละเท่าไร
      await audit(db, req, {
        action: 'CREATE',
        entityType: 'CHEQUE',
        entityId: created.cheque.id,
        payload: {
          chequeNo: b.chequeNo,
          bankName: b.bankName,
          amount: b.amount,
          chequeDate: b.chequeDate,
          hospitalId: b.hospitalId,
          allocatedTotal: round2(created.allocationDetails.reduce((sum, a) => sum + a.amount, 0)),
          allocations: created.allocationDetails,
        },
      });
      res.status(201).json({ id: created.cheque.id });
    }),
  );

  router.patch(
    '/:id',
    authorize('ADMIN', 'ACCOUNTING', 'MANAGER', 'REP'),
    asyncHandler(async (req, res) => {
      // ผู้แทนแก้ได้เฉพาะเช็คของโรงพยาบาลที่ตัวเองดูแลอยู่ตอนนี้
      // ถ้าย้ายโรงพยาบาลไปให้คนอื่นแล้ว ผู้แทนคนเก่าแก้ไม่ได้
      if (req.user.role === 'REP') {
        const owner = await db.query(
          'SELECT h.rep_id FROM cheques ch JOIN hospitals h ON h.id = ch.hospital_id WHERE ch.id = $1',
          [req.params.id],
        );
        if (!owner.rowCount || owner.rows[0].rep_id !== req.user.id) throw ApiError.notFound('ไม่พบเช็ค');
      }
      const b = parse(
        z.object({
          status: z.enum(['RECEIVED', 'DEPOSITED', 'CLEARED', 'BOUNCED', 'RETURNED']).optional(),
          companyReceivedDate: dateStr.optional().nullable(),
          depositedDate: dateStr.optional().nullable(),
          clearedDate: dateStr.optional().nullable(),
          note: z.string().optional().nullable(),
        }),
        req.body,
      );
      const sets = [];
      const params = [];
      if (b.status) { params.push(b.status); sets.push(`status = $${params.length}`); }
      if (b.companyReceivedDate !== undefined) { params.push(b.companyReceivedDate); sets.push(`company_received_date = $${params.length}`); }
      if (b.note !== undefined) { params.push(b.note); sets.push(`note = $${params.length}`); }
      if (!sets.length && b.depositedDate === undefined && b.clearedDate === undefined) throw ApiError.badRequest('ไม่มีข้อมูลที่จะแก้ไข');
      // เก็บค่าเดิมไว้ เพื่อบันทึกว่าเปลี่ยนจากอะไรเป็นอะไร
      const before = await db.query(
        'SELECT cheque_no, status, company_received_date, deposited_date, cleared_date, received_date, note FROM cheques WHERE id = $1',
        [req.params.id],
      );
      if (!before.rowCount) throw ApiError.notFound('ไม่พบเช็ค');
      const fromStatus = before.rows[0].status;
      // เช็คที่ยกเลิกแล้ว แก้ไขอะไรไม่ได้อีก
      if (fromStatus === 'CANCELLED') throw ApiError.conflict('เช็คนี้ยกเลิกแล้ว แก้ไขไม่ได้');
      if (b.status && b.status !== fromStatus && !['ADMIN', 'MANAGER'].includes(req.user.role)
          && !NEXT_CHEQUE_STATUS[fromStatus].includes(b.status)) {
        throw ApiError.conflict('สถานะเช็คต้องเปลี่ยนตามลำดับ รับเช็ค นำฝาก แล้วเงินเข้าหรือเด้ง ถ้ากดผิดให้ผู้ดูแลระบบหรือผู้จัดการแก้');
      }
      // วันที่นำฝาก ตอนเปลี่ยนเป็นนำฝากแล้วถ้าไม่ระบุใช้วันนี้ ถ้าย้อนกลับไปรับเช็คแล้วให้ล้างทิ้ง
      let depositedDate = b.depositedDate;
      // ต้องระบุวันที่นำฝาก ยกเว้นเคยนำฝากแล้ว เช่น ผู้ดูแลระบบย้อนจากเงินเข้า ให้ใช้วันที่เดิม
      if (b.status === 'DEPOSITED' && fromStatus !== 'DEPOSITED' && !depositedDate && !before.rows[0].deposited_date) {
        throw ApiError.badRequest('กรุณาระบุวันที่นำฝาก');
      }
      if (b.status === 'RECEIVED' || b.status === 'RETURNED') depositedDate = null;
      if (depositedDate && depositedDate < before.rows[0].received_date) {
        throw ApiError.badRequest('วันที่นำฝากต้องไม่อยู่ก่อนวันที่รับเช็ค');
      }
      if (depositedDate !== undefined) { params.push(depositedDate); sets.push(`deposited_date = $${params.length}`); }

      // วันที่เงินเข้า ต้องระบุตอนเปลี่ยนเป็นเงินเข้าแล้ว ถ้าเปลี่ยนเป็นสถานะอื่นให้ล้างทิ้ง
      let clearedDate = b.clearedDate;
      if (b.status === 'CLEARED' && fromStatus !== 'CLEARED' && !clearedDate) {
        throw ApiError.badRequest('กรุณาระบุวันที่เงินเข้า');
      }
      if (b.status && b.status !== 'CLEARED') clearedDate = null;
      const earliest = (depositedDate === undefined ? before.rows[0].deposited_date : depositedDate) || before.rows[0].received_date;
      if (clearedDate && clearedDate < earliest) {
        throw ApiError.badRequest('วันที่เงินเข้าต้องไม่อยู่ก่อนวันที่นำฝากหรือวันที่รับเช็ค');
      }
      if (clearedDate !== undefined) { params.push(clearedDate); sets.push(`cleared_date = $${params.length}`); }
      params.push(req.params.id);
      // เปลี่ยนได้เฉพาะเมื่อสถานะยังเป็นค่าเดิม กันคนสองคนกดพร้อมกัน
      params.push(fromStatus);
      const rowCount = await db.tx(async (client) => {
        // เช็คที่เงินเข้าแล้วและออกใบเสร็จไปแล้ว ห้ามย้อนสถานะ ต้องยกเลิกใบเสร็จก่อน
        if (fromStatus === 'CLEARED' && b.status && b.status !== 'CLEARED') {
          const inv = await client.query('SELECT invoice_id FROM cheque_allocations WHERE cheque_id = $1', [req.params.id]);
          await lockInvoices(client, inv.rows.map((r) => r.invoice_id));
          const rc = await client.query(
            `SELECT r.receipt_no FROM cheque_allocations a
               JOIN receipt_items ri ON ri.invoice_id = a.invoice_id AND ri.is_active
               JOIN receipts r ON r.id = ri.receipt_id
              WHERE a.cheque_id = $1 LIMIT 1`,
            [req.params.id],
          );
          if (rc.rowCount) throw ApiError.conflict(`ใบแจ้งหนี้ของเช็คนี้ออกใบเสร็จแล้ว (${rc.rows[0].receipt_no}) ต้องยกเลิกใบเสร็จก่อน`);
        }
        const upd = await client.query(
          `UPDATE cheques SET ${sets.join(', ')} WHERE id = $${params.length - 1} AND status = $${params.length}`,
          params,
        );
        return upd.rowCount;
      });
      if (!rowCount) throw ApiError.conflict('สถานะเช็คถูกเปลี่ยนไปแล้ว กรุณาโหลดหน้าใหม่');
      const old = before.rows[0];
      await audit(db, req, {
        action: 'UPDATE',
        entityType: 'CHEQUE',
        entityId: req.params.id,
        payload: {
          chequeNo: old.cheque_no,
          before: {
            status: old.status, companyReceivedDate: old.company_received_date,
            depositedDate: old.deposited_date, clearedDate: old.cleared_date, note: old.note,
          },
          after: {
            ...b,
            ...(depositedDate !== undefined ? { depositedDate } : {}),
            ...(clearedDate !== undefined ? { clearedDate } : {}),
          },
        },
      });
      res.json({ ok: true });
    }),
  );

  /** ยกเลิกเช็คที่บันทึกผิด เก็บประวัติและไฟล์ไว้ ยอดที่ตัดชำระคืนกลับไปที่ใบแจ้งหนี้ */
  router.post(
    '/:id/cancel',
    authorize('ADMIN', 'ACCOUNTING', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const b = parse(cancelSchema, req.body ?? {});
      const result = await db.tx(async (client) => {
        const { rows } = await client.query('SELECT * FROM cheques WHERE id = $1 FOR UPDATE', [req.params.id]);
        const cheque = rows[0];
        if (!cheque) throw ApiError.notFound('ไม่พบเช็ค');
        if (cheque.status === 'CANCELLED') throw ApiError.conflict('เช็คนี้ยกเลิกไปแล้ว');
        const inv = await client.query('SELECT invoice_id FROM cheque_allocations WHERE cheque_id = $1', [cheque.id]);
        await lockInvoices(client, inv.rows.map((r) => r.invoice_id));
        // ใบแจ้งหนี้ของเช็คนี้ออกใบเสร็จแล้ว ห้ามยกเลิก ต้องยกเลิกใบเสร็จก่อน
        const rc = await client.query(
          `SELECT r.receipt_no FROM cheque_allocations a
             JOIN receipt_items ri ON ri.invoice_id = a.invoice_id AND ri.is_active
             JOIN receipts r ON r.id = ri.receipt_id
            WHERE a.cheque_id = $1 LIMIT 1`,
          [cheque.id],
        );
        if (rc.rowCount) throw ApiError.conflict(`ใบแจ้งหนี้ของเช็คนี้ออกใบเสร็จแล้ว (${rc.rows[0].receipt_no}) ต้องยกเลิกใบเสร็จก่อน`);
        const allocations = await client.query(
          `SELECT a.amount, i.invoice_no FROM cheque_allocations a JOIN invoices i ON i.id = a.invoice_id
            WHERE a.cheque_id = $1 ORDER BY i.invoice_no`,
          [cheque.id],
        );
        // รายการตัดชำระยังเก็บไว้ แต่เช็คที่ยกเลิกจะไม่ถูกนับเป็นยอดชำระ
        await client.query(
          `UPDATE cheques SET status = 'CANCELLED', cancel_reason = $2, cancelled_at = now(), cancelled_by = $3
            WHERE id = $1`,
          [cheque.id, b.reason || null, req.user.id],
        );
        return { cheque, allocations: allocations.rows };
      });

      const c = result.cheque;
      await audit(db, req, {
        action: 'CANCEL',
        entityType: 'CHEQUE',
        entityId: req.params.id,
        payload: {
          chequeNo: c.cheque_no, bankName: c.bank_name, amount: Number(c.amount), fromStatus: c.status,
          reason: b.reason || null,
          allocations: result.allocations.map((a) => ({ invoiceNo: a.invoice_no, amount: Number(a.amount) })),
        },
      });
      res.json({ ok: true });
    }),
  );

  return router;
}

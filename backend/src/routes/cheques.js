import { Router } from 'express';
import { z } from 'zod';
import { listAttachments, mapAllocation } from '../lib/detail-rows.js';
import { asyncHandler, ApiError } from '../lib/errors.js';
import { cancelSchema, dateStr, parse, pastDate, positiveMoney } from '../lib/validate.js';
import { assertRepAccess, authorize } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { Filters } from '../lib/query.js';
import { lockAndAssertNoActiveReceipt, validateAllocations } from '../lib/checks.js';
import { round2 } from '../lib/numbers.js';

const createSchema = z.object({
  chequeNo: z.string().min(1, 'กรุณากรอกเลขที่เช็ค'),
  bankName: z.string().min(1, 'กรุณากรอกธนาคาร'),
  bankBranch: z.string().optional().nullable(),
  amount: positiveMoney,
  // วันที่หน้าเช็คลงล่วงหน้าได้ วันที่อื่นเป็นเรื่องที่เกิดขึ้นแล้ว ต้องไม่เกินวันนี้
  chequeDate: dateStr,
  receivedDate: pastDate('วันที่รับเช็ค'),
  receivedBy: z.string().uuid().optional().nullable(),
  hospitalId: z.string().uuid(),
  deliveryMethod: z.enum(['REP_PICKUP', 'SENT_TO_COMPANY', 'REP_TO_COMPANY', 'HAND_DELIVERED']).default('REP_PICKUP'),
  companyReceivedDate: pastDate('วันที่ถึงบริษัท').optional().nullable(),
  status: z.enum(['RECEIVED', 'DEPOSITED', 'CLEARED', 'BOUNCED', 'RETURNED']).default('RECEIVED'),
  depositedDate: pastDate('วันที่นำฝาก').optional().nullable(),
  clearedDate: pastDate('วันที่เงินเข้า').optional().nullable(),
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

// บันทึกเช็คย้อนหลังให้เลือกสถานะได้เลย แต่ต้องมีวันที่ของทุกขั้นที่ผ่านมาแล้ว
// คืนวันที่นำฝากและวันที่เงินเข้าที่ตรงกับสถานะ
function datesForNewCheque(b) {
  const needsDeposit = ['DEPOSITED', 'CLEARED', 'BOUNCED'].includes(b.status);
  const deposited = needsDeposit ? b.depositedDate : null;
  const cleared = b.status === 'CLEARED' ? b.clearedDate : null;
  if (needsDeposit && !deposited) throw ApiError.badRequest('กรุณาระบุวันที่นำฝาก');
  if (b.status === 'CLEARED' && !cleared) throw ApiError.badRequest('กรุณาระบุวันที่เงินเข้า');
  if (deposited && deposited < b.receivedDate) throw ApiError.badRequest('วันที่นำฝากต้องไม่อยู่ก่อนวันที่รับเช็ค');
  if (cleared && cleared < deposited) throw ApiError.badRequest('วันที่เงินเข้าต้องไม่อยู่ก่อนวันที่นำฝาก');
  return { deposited, cleared };
}

// ผู้แทนเปลี่ยนเช็คเป็นเงินเข้าแล้วไม่ได้ ต้องให้บัญชีหรือผู้ดูแลยืนยันยอดเงินเข้าเอง
function assertCanClear(user, status) {
  if (user.role === 'REP' && status === 'CLEARED') throw ApiError.forbidden('ผู้แทนเปลี่ยนเช็คเป็นเงินเข้าแล้วไม่ได้');
}

// สถานะที่ไม่นับเป็นยอดชำระ คือเช็คเด้งหรือคืนลูกค้า
const INACTIVE_CHEQUE_STATUS = ['BOUNCED', 'RETURNED'];

const mapCheque = (c) => ({
  id: c.id,
  chequeNo: c.cheque_no,
  bankName: c.bank_name,
  bankBranch: c.bank_branch,
  amount: c.amount,
  chequeDate: c.cheque_date,
  receivedDate: c.received_date,
  receivedByName: c.received_by_name,
  hospitalId: c.hospital_id,
  hospitalName: c.hospital_name,
  repName: c.rep_name,
  repId: c.rep_id ?? null,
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
      const q = req.query;
      // ผู้แทนเห็นเช็คของโรงพยาบาลที่ตัวเองดูแล และเช็คที่ตัวเองเป็นคนรับ
      const { params, where } = new Filters(['TRUE'])
        .rep(req, 'h.rep_id', (ref) => `(h.rep_id = ${ref} OR ch.received_by = ${ref})`)
        .eq('ch.hospital_id', q.hospital_id)
        .province(q.province)
        .eq('ch.status', q.status)
        .dateRange('ch.received_date', q)
        .raw('ch.company_received_date IS NULL', q.not_at_company === 'true')
        .search(q.search, ['ch.cheque_no', 'ch.bank_name', 'h.name']);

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
        `SELECT ch.*, h.name AS hospital_name, h.rep_id, u.full_name AS received_by_name, rp.full_name AS rep_name,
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
        listAttachments(db, 'CHEQUE', req.params.id),
      ]);

      res.json({
        ...mapCheque(cheque),
        // นับจำนวนใบแจ้งหนี้จากรายการตัดชำระจริง
        invoiceCount: allocations.rowCount,
        allocations: allocations.rows.map(mapAllocation),
        attachments,
      });
    }),
  );

  router.post(
    '/',
    authorize('ADMIN', 'ACCOUNTING', 'MANAGER', 'REP'),
    asyncHandler(async (req, res) => {
      const b = parse(createSchema, req.body);
      assertCanClear(req.user, b.status);
      const { deposited, cleared } = datesForNewCheque(b);

      const created = await db.tx(async (client) => {
        const h = await client.query('SELECT rep_id FROM hospitals WHERE id = $1', [b.hospitalId]);
        if (!h.rowCount) throw ApiError.badRequest('ไม่พบโรงพยาบาล');
        if (req.user.role === 'REP' && h.rows[0].rep_id !== req.user.id) {
          throw ApiError.forbidden('รับเช็คได้เฉพาะโรงพยาบาลในพื้นที่ที่รับผิดชอบ');
        }

        const totalAllocated = round2(b.allocations.reduce((sum, a) => sum + a.amount, 0));
        if (totalAllocated > round2(b.amount) + 0.005) {
          throw ApiError.badRequest('ยอดตัดชำระรวมมากกว่ายอดเช็ค');
        }
        const allocationDetails = await validateAllocations(client, b.hospitalId, b.allocations);

        // ผู้แทนบันทึกได้เฉพาะเช็คที่ตัวเองเป็นคนรับ คนอื่นระบุผู้รับได้
        const receivedBy = req.user.role === 'REP' ? req.user.id : b.receivedBy || req.user.id;
        const ins = await client.query(
          `INSERT INTO cheques (cheque_no, bank_name, bank_branch, amount, cheque_date, received_date,
                               received_by, hospital_id, delivery_method, company_received_date, note,
                               status, deposited_date, cleared_date)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
          [b.chequeNo, b.bankName, b.bankBranch ?? null, b.amount, b.chequeDate, b.receivedDate,
           receivedBy, b.hospitalId, b.deliveryMethod, b.companyReceivedDate ?? null, b.note ?? null,
           b.status, deposited, cleared],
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
          status: b.status,
          ...(deposited ? { depositedDate: deposited } : {}),
          ...(cleared ? { clearedDate: cleared } : {}),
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
          companyReceivedDate: pastDate('วันที่ถึงบริษัท').optional().nullable(),
          depositedDate: pastDate('วันที่นำฝาก').optional().nullable(),
          clearedDate: pastDate('วันที่เงินเข้า').optional().nullable(),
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
        'SELECT cheque_no, hospital_id, status, company_received_date, deposited_date, cleared_date, received_date, note FROM cheques WHERE id = $1',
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
      if (b.status !== fromStatus) assertCanClear(req.user, b.status);
      // วันที่เงินเข้าใช้คิดยอดในรายงาน ผู้แทนแก้เองไม่ได้ รวมถึงวันที่นำฝากของเช็คที่เงินเข้าแล้ว
      if (req.user.role === 'REP' && (b.clearedDate !== undefined || (fromStatus === 'CLEARED' && b.depositedDate !== undefined))) {
        throw ApiError.forbidden('ผู้แทนแก้วันที่เงินเข้าหรือวันที่นำฝากของเช็คที่เงินเข้าแล้วไม่ได้');
      }
      // เช็คที่เงินเข้าแล้วต้องมีวันที่เงินเข้าเสมอ ส่วนเช็คที่เงินยังไม่เข้าต้องไม่มี
      const nextStatus = b.status ?? fromStatus;
      if (nextStatus === 'CLEARED' && b.clearedDate === null) throw ApiError.badRequest('กรุณาระบุวันที่เงินเข้า');
      if (nextStatus !== 'CLEARED' && b.clearedDate) throw ApiError.badRequest('ใส่วันที่เงินเข้าได้เฉพาะเช็คที่เงินเข้าแล้ว');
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
      // เงินเข้าแล้วต้องมีวันที่นำฝากเสมอ ถ้ายังไม่เคยนำฝากต้องระบุมาด้วย
      if (b.status === 'CLEARED' && fromStatus !== 'CLEARED' && !(depositedDate === undefined ? before.rows[0].deposited_date : depositedDate)) {
        throw ApiError.badRequest('กรุณาระบุวันที่นำฝาก');
      }
      if (b.status && b.status !== 'CLEARED') clearedDate = null;
      const earliest = (depositedDate === undefined ? before.rows[0].deposited_date : depositedDate) || before.rows[0].received_date;
      // แก้วันที่นำฝากอย่างเดียว ต้องเทียบกับวันที่เงินเข้าเดิมด้วย
      const finalCleared = clearedDate === undefined ? before.rows[0].cleared_date : clearedDate;
      if ((clearedDate || depositedDate) && finalCleared && finalCleared < earliest) {
        throw ApiError.badRequest('วันที่เงินเข้าต้องไม่อยู่ก่อนวันที่นำฝากหรือวันที่รับเช็ค');
      }
      if (clearedDate !== undefined) { params.push(clearedDate); sets.push(`cleared_date = $${params.length}`); }
      params.push(req.params.id);
      // เปลี่ยนได้เฉพาะเมื่อสถานะยังเป็นค่าเดิม กันคนสองคนกดพร้อมกัน
      params.push(fromStatus);
      const rowCount = await db.tx(async (client) => {
        // เช็คที่เงินเข้าแล้วและออกใบเสร็จไปแล้ว ห้ามย้อนสถานะ ต้องยกเลิกใบเสร็จก่อน
        if (fromStatus === 'CLEARED' && b.status && b.status !== 'CLEARED') {
          await lockAndAssertNoActiveReceipt(client, {
            table: 'cheque_allocations', column: 'cheque_id', id: req.params.id, message: 'ใบแจ้งหนี้ของเช็คนี้ออกใบเสร็จแล้ว',
          });
        }
        // เช็คเด้งหรือคืนแล้วกลับมานับยอดอีกครั้ง ต้องดูว่ายอดยังไม่เกินยอดค้างของใบแจ้งหนี้
        if (INACTIVE_CHEQUE_STATUS.includes(fromStatus) && b.status && !INACTIVE_CHEQUE_STATUS.includes(b.status)) {
          const allocs = await client.query('SELECT invoice_id, amount FROM cheque_allocations WHERE cheque_id = $1', [req.params.id]);
          await validateAllocations(client, before.rows[0].hospital_id,
            allocs.rows.map((a) => ({ invoiceId: a.invoice_id, amount: Number(a.amount) })));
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
        // ใบแจ้งหนี้ของเช็คนี้ออกใบเสร็จแล้ว ห้ามยกเลิก ต้องยกเลิกใบเสร็จก่อน
        // เช็คเด้งหรือคืนแล้วไม่ได้นับเป็นยอดชำระ จึงยกเลิกได้เลย
        if (!INACTIVE_CHEQUE_STATUS.includes(cheque.status)) {
          await lockAndAssertNoActiveReceipt(client, {
            table: 'cheque_allocations', column: 'cheque_id', id: cheque.id, message: 'ใบแจ้งหนี้ของเช็คนี้ออกใบเสร็จแล้ว',
          });
        }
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

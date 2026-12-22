import { Router } from 'express';
import { asyncHandler } from '../lib/errors.js';
import { authorize } from '../middleware/auth.js';
import { createReportsService } from '../services/reports.js';
import { classifyInvoices, idFilters, isDealTab } from '../services/invoice-deal.js';
import { docKey, lookupDocRefs } from '../lib/doc-ref.js';
import { Filters, paginate } from '../lib/query.js';

function filtersFrom(req) {
  const f = {
    repId: req.query.rep_id || null,
    province: req.query.province || null,
    hospitalId: req.query.hospital_id || null,
    contractId: req.query.contract_id || null,
    dateFrom: req.query.date_from || null,
    dateTo: req.query.date_to || null,
    asOf: req.query.as_of || null,
    category: req.query.category || '',
  };
  // ผู้แทนเห็นเฉพาะพื้นที่ของตัวเอง
  if (req.user.role === 'REP') {
    f.repId = req.user.id;
  }
  return f;
}

export default function reportRoutes(db) {
  const router = Router();
  const reports = createReportsService(db);
  // ตัวกรองทั่วไป รวมกับหมวดหมู่และปุ่มเช่า ขาย งานจ้าง รวม ไม่ได้เลือกสองอย่างนี้ไม่ต้องแยกหมวด
  const scopedFilters = async (req) => {
    const filters = filtersFrom(req);
    const { deal: tab } = req.query;
    if (!filters.category && !isDealTab(tab)) return filters;
    return { ...filters, ...idFilters(await classifyInvoices(db), { tab, category: filters.category }) };
  };

  router.get('/overview', asyncHandler(async (req, res) => {
    res.json(await reports.overview(filtersFrom(req)));
  }));

  router.get('/aging', asyncHandler(async (req, res) => {
    res.json(await reports.aging(await scopedFilters(req)));
  }));

  router.get('/by-rep', asyncHandler(async (req, res) => {
    res.json(await reports.grouped(await scopedFilters(req), 'rep'));
  }));

  router.get('/by-hospital', asyncHandler(async (req, res) => {
    res.json(await reports.grouped(await scopedFilters(req), 'hospital'));
  }));

  router.get('/uninvoiced-periods', asyncHandler(async (req, res) => {
    res.json(await reports.uninvoicedPeriods(await scopedFilters(req)));
  }));

  router.get('/unpaid-invoices', asyncHandler(async (req, res) => {
    res.json(await reports.unpaidInvoices({
      ...(await scopedFilters(req)),
      needsCheque: req.query.needs_cheque === 'true',
    }));
  }));

  router.get('/payment-timeliness', asyncHandler(async (req, res) => {
    res.json(await reports.paymentTimeliness(await scopedFilters(req)));
  }));

  router.get('/invoice-ledger', asyncHandler(async (req, res) => {
    res.json(await reports.invoiceLedger({
      ...(await scopedFilters(req)),
      paid: req.query.paid || '',
      search: req.query.search || '',
    }));
  }));

  router.get('/delivery-coverage', asyncHandler(async (req, res) => {
    res.json(await reports.deliveryCoverage(await scopedFilters(req)));
  }));

  router.get(
    '/audit-logs',
    authorize('ADMIN'),
    asyncHandler(async (req, res) => {
      const { params, where } = new Filters(['TRUE'])
        .eq('entity_type', req.query.entity_type)
        .eq('action', req.query.action)
        .search(req.query.search, ['actor_email', 'entity_id']);
      // ส่งทีละหน้าพร้อมจำนวนทั้งหมด บันทึกมีมาก ไม่ส่งทั้งตารางทีเดียว
      const filterSql = `FROM audit_logs WHERE ${where.join(' AND ')}`;
      const { rows, ...pageInfo } = await paginate(db, {
        selectSql: `SELECT id, actor_email, action, entity_type, entity_id, payload, ip_address, created_at
           ${filterSql} ORDER BY created_at DESC, id DESC`,
        countSql: `SELECT count(*)::int AS n ${filterSql}`,
        params,
        query: req.query,
      });
      // บันทึกไฟล์แนบรุ่นเก่าไม่ได้เก็บเลขที่เอกสาร ให้หาจากเอกสารที่ยังอยู่
      const missing = rows
        .filter((r) => r.entity_type === 'ATTACHMENT' && r.payload?.entityId && !r.payload.docNo)
        .map((r) => ({ entityType: r.payload.entityType, entityId: r.payload.entityId }));
      const refs = missing.length ? await lookupDocRefs(db, missing) : new Map();
      for (const r of rows) {
        if (r.entity_type !== 'ATTACHMENT' || !r.payload?.entityId || r.payload.docNo) continue;
        const ref = refs.get(docKey(r.payload.entityType, r.payload.entityId));
        if (ref) r.payload = { ...r.payload, docNo: ref };
      }
      res.json({
        ...pageInfo,
        rows: rows.map((r) => ({
          id: Number(r.id),
          actorEmail: r.actor_email,
          action: r.action,
          entityType: r.entity_type,
          entityId: r.entity_id,
          payload: r.payload,
          ipAddress: r.ip_address,
          createdAt: r.created_at,
        })),
      });
    }),
  );

  return router;
}

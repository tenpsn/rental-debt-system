import { Router } from 'express';
import { asyncHandler } from '../lib/errors.js';
import { authorize } from '../middleware/auth.js';
import { createReportsService } from '../services/reports.js';
import { docKey, lookupDocRefs } from '../lib/doc-ref.js';
import { searchClause } from '../lib/query.js';

function filtersFrom(req) {
  const f = {
    regionId: req.query.region_id ? Number(req.query.region_id) : null,
    repId: req.query.rep_id || null,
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
    f.regionId = null;
  }
  return f;
}

export default function reportRoutes(db) {
  const router = Router();
  const reports = createReportsService(db);

  router.get('/overview', asyncHandler(async (req, res) => {
    res.json(await reports.overview(filtersFrom(req)));
  }));

  router.get('/aging', asyncHandler(async (req, res) => {
    res.json(await reports.aging(filtersFrom(req)));
  }));

  router.get('/by-rep', asyncHandler(async (req, res) => {
    res.json(await reports.grouped(filtersFrom(req), 'rep'));
  }));

  router.get('/by-hospital', asyncHandler(async (req, res) => {
    res.json(await reports.grouped(filtersFrom(req), 'hospital'));
  }));

  router.get('/uninvoiced-periods', asyncHandler(async (req, res) => {
    res.json(await reports.uninvoicedPeriods({ ...filtersFrom(req), limit: req.query.limit }));
  }));

  router.get('/unpaid-invoices', asyncHandler(async (req, res) => {
    res.json(await reports.unpaidInvoices({
      ...filtersFrom(req),
      limit: req.query.limit,
      needsCheque: req.query.needs_cheque === 'true',
    }));
  }));

  router.get('/payment-timeliness', asyncHandler(async (req, res) => {
    res.json(await reports.paymentTimeliness(filtersFrom(req)));
  }));

  router.get('/invoice-ledger', asyncHandler(async (req, res) => {
    res.json(await reports.invoiceLedger({
      ...filtersFrom(req),
      category: req.query.category || '',
      paid: req.query.paid || '',
      sellerId: req.query.seller_id || null,
      search: req.query.search || '',
      limit: req.query.limit,
    }));
  }));

  router.get('/delivery-coverage', asyncHandler(async (req, res) => {
    res.json(await reports.deliveryCoverage(filtersFrom(req)));
  }));

  router.get(
    '/audit-logs',
    authorize('ADMIN'),
    asyncHandler(async (req, res) => {
      const params = [];
      const where = ['TRUE'];
      if (req.query.entity_type) {
        params.push(req.query.entity_type);
        where.push(`entity_type = $${params.length}`);
      }
      if (req.query.action) {
        params.push(req.query.action);
        where.push(`action = $${params.length}`);
      }
      if (req.query.search) {
        where.push(searchClause(params, req.query.search, ['actor_email', 'entity_id']));
      }
      const { rows } = await db.query(
        `SELECT id, actor_email, action, entity_type, entity_id, payload, ip_address, created_at
           FROM audit_logs WHERE ${where.join(' AND ')}
          ORDER BY created_at DESC`,
        params,
      );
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
      res.json(
        rows.map((r) => ({
          id: Number(r.id),
          actorEmail: r.actor_email,
          action: r.action,
          entityType: r.entity_type,
          entityId: r.entity_id,
          payload: r.payload,
          ipAddress: r.ip_address,
          createdAt: r.created_at,
        })),
      );
    }),
  );

  return router;
}

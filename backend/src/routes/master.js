import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { asyncHandler, ApiError } from '../lib/errors.js';
import { parse } from '../lib/validate.js';
import { authorize } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { INVITE_DAYS, newInviteToken, hashInviteToken, unusablePassword } from '../lib/invite.js';

const hospitalSchema = z.object({
  // รหัสลูกค้าไม่บังคับ เพราะ Access ไม่มีรหัสลูกค้า
  code: z.string().trim().max(50).optional().nullable().transform((v) => (v === '' ? null : v)),
  name: z.string().min(1, 'กรุณากรอกชื่อโรงพยาบาล'),
  hospitalType: z.string().optional().nullable(),
  province: z.string().optional().nullable(),
  regionId: z.number().int().optional().nullable(),
  repId: z.string().uuid().optional().nullable(),
  address: z.string().optional().nullable(),
  // เลขผู้เสียภาษีเป็นตัวเลข 13 หลัก หรือเว้นว่าง
  taxId: z.string().trim().regex(/^(\d{13})?$/, 'เลขประจำตัวผู้เสียภาษีต้องเป็นตัวเลข 13 หลัก').optional().nullable()
    .transform((v) => (v === '' ? null : v)),
  contactName: z.string().optional().nullable(),
  contactPhone: z.string().optional().nullable(),
  contactEmail: z.string().optional().nullable(),
  isActive: z.boolean().optional(),
});

const categorySchema = z.object({
  code: z.string().trim().min(1, 'กรุณากรอกรหัสหมวดหมู่').max(40),
  name: z.string().trim().min(1, 'กรุณากรอกชื่อหมวดหมู่').max(200),
  sortOrder: z.number().int().min(0).max(9999).optional(),
  isActive: z.boolean().optional(),
});

const userSchema = z.object({
  email: z.string().email(),
  fullName: z.string().min(1),
  role: z.enum(['ADMIN', 'MANAGER', 'REP', 'ACCOUNTING']),
  regionId: z.number().int().optional().nullable(),
  phone: z.string().optional().nullable(),
  password: z.string().min(8).optional(),
  isActive: z.boolean().optional(),
});

// ผู้แทนพื้นที่ต้องมีภาคเสมอ บทบาทอื่นไม่ต้องมี
function assertRepRegion(role, regionId) {
  if (role === 'REP' && !regionId) throw ApiError.badRequest('กรุณาเลือกภาคของผู้แทนพื้นที่');
}

export default function masterRoutes(db) {
  const router = Router();

  // ---------- regions ----------
  router.get(
    '/regions',
    asyncHandler(async (_req, res) => {
      const { rows } = await db.query(
        `SELECT r.id, r.code, r.name,
                (SELECT count(*) FROM hospitals h WHERE h.region_id = r.id AND h.is_active)::int AS hospital_count
           FROM regions r ORDER BY r.id`,
      );
      res.json(rows.map((r) => ({ id: r.id, code: r.code, name: r.name, hospitalCount: r.hospital_count })));
    }),
  );

  // ---------- hospitals ----------
  router.get(
    '/hospitals',
    asyncHandler(async (req, res) => {
      const params = [];
      const where = ['TRUE'];
      if (req.user.role === 'REP') {
        params.push(req.user.id);
        where.push(`h.rep_id = $${params.length}`);
      } else if (req.query.rep_id) {
        params.push(req.query.rep_id);
        where.push(`h.rep_id = $${params.length}`);
      }
      if (req.query.region_id) {
        params.push(Number(req.query.region_id));
        where.push(`h.region_id = $${params.length}`);
      }
      if (req.query.search) {
        params.push(`%${req.query.search}%`);
        where.push(`(h.name ILIKE $${params.length} OR h.code ILIKE $${params.length})`);
      }
      const { rows } = await db.query(
        `SELECT h.*, r.name AS region_name, u.full_name AS rep_name,
                (SELECT count(*) FROM contracts c WHERE c.hospital_id = h.id AND c.status = 'ACTIVE')::int AS active_contracts
           FROM hospitals h
           LEFT JOIN regions r ON r.id = h.region_id
           LEFT JOIN users u ON u.id = h.rep_id
          WHERE ${where.join(' AND ')}
          ORDER BY h.name`,
        params,
      );
      res.json(
        rows.map((h) => ({
          id: h.id,
          code: h.code,
          name: h.name,
          hospitalType: h.hospital_type,
          province: h.province,
          regionId: h.region_id,
          regionName: h.region_name,
          repId: h.rep_id,
          repName: h.rep_name,
          address: h.address,
          taxId: h.tax_id,
          contactName: h.contact_name,
          contactPhone: h.contact_phone,
          contactEmail: h.contact_email,
          isActive: h.is_active,
          activeContracts: h.active_contracts,
        })),
      );
    }),
  );

  router.post(
    '/hospitals',
    authorize('ADMIN', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const b = parse(hospitalSchema, req.body);
      const { rows } = await db.query(
        `INSERT INTO hospitals (code, name, hospital_type, province, region_id, rep_id, address, contact_name, contact_phone, contact_email, tax_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [b.code, b.name, b.hospitalType, b.province, b.regionId, b.repId, b.address, b.contactName, b.contactPhone, b.contactEmail, b.taxId ?? null],
      );
      await audit(db, req, { action: 'CREATE', entityType: 'HOSPITAL', entityId: rows[0].id, payload: b });
      res.status(201).json({ id: rows[0].id });
    }),
  );

  router.patch(
    '/hospitals/:id',
    authorize('ADMIN', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const b = parse(hospitalSchema.partial(), req.body);
      const map = {
        code: 'code', name: 'name', hospitalType: 'hospital_type', province: 'province',
        regionId: 'region_id', repId: 'rep_id', address: 'address', contactName: 'contact_name',
        contactPhone: 'contact_phone', contactEmail: 'contact_email', isActive: 'is_active', taxId: 'tax_id',
      };
      const sets = [];
      const params = [];
      for (const [key, col] of Object.entries(map)) {
        if (b[key] !== undefined) {
          params.push(b[key]);
          sets.push(`${col} = $${params.length}`);
        }
      }
      if (!sets.length) throw ApiError.badRequest('ไม่มีข้อมูลที่จะแก้ไข');
      params.push(req.params.id);
      const { rowCount } = await db.query(`UPDATE hospitals SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
      if (!rowCount) throw ApiError.notFound('ไม่พบโรงพยาบาล');
      await audit(db, req, { action: 'UPDATE', entityType: 'HOSPITAL', entityId: req.params.id, payload: b });
      res.json({ ok: true });
    }),
  );

  // ---------- หมวดหมู่สินค้า ----------
  router.get(
    '/categories',
    asyncHandler(async (_req, res) => {
      const { rows } = await db.query(
        `SELECT pc.*,
                (SELECT count(*) FROM invoices i WHERE i.category_code = pc.code AND i.status <> 'CANCELLED')::int AS invoice_count
           FROM product_categories pc ORDER BY pc.sort_order, pc.code`,
      );
      res.json(
        rows.map((c) => ({
          code: c.code, name: c.name, sortOrder: c.sort_order, isActive: c.is_active, invoiceCount: c.invoice_count,
        })),
      );
    }),
  );

  router.post(
    '/categories',
    authorize('ADMIN', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const b = parse(categorySchema, req.body);
      const { rowCount } = await db.query(
        `INSERT INTO product_categories (code, name, sort_order) VALUES ($1,$2,$3) ON CONFLICT (code) DO NOTHING`,
        [b.code, b.name, b.sortOrder ?? 0],
      );
      if (!rowCount) throw ApiError.conflict('รหัสหมวดหมู่นี้มีอยู่แล้ว');
      await audit(db, req, { action: 'CREATE', entityType: 'CATEGORY', entityId: b.code, payload: b });
      res.status(201).json({ code: b.code });
    }),
  );

  router.patch(
    '/categories/:code',
    authorize('ADMIN', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const b = parse(categorySchema.partial(), req.body);
      const map = { code: 'code', name: 'name', sortOrder: 'sort_order', isActive: 'is_active' };
      const sets = [];
      const params = [];
      for (const [key, col] of Object.entries(map)) {
        if (b[key] !== undefined) {
          params.push(b[key]);
          sets.push(`${col} = $${params.length}`);
        }
      }
      if (!sets.length) throw ApiError.badRequest('ไม่มีข้อมูลที่จะแก้ไข');
      params.push(req.params.code);
      const { rowCount } = await db.query(
        `UPDATE product_categories SET ${sets.join(', ')} WHERE code = $${params.length}`,
        params,
      );
      if (!rowCount) throw ApiError.notFound('ไม่พบหมวดหมู่');
      await audit(db, req, { action: 'UPDATE', entityType: 'CATEGORY', entityId: req.params.code, payload: b });
      res.json({ ok: true });
    }),
  );

  // ---------- users ----------
  router.get(
    '/users',
    asyncHandler(async (req, res) => {
      // คนที่ไม่ใช่ผู้ดูแลระบบ เห็นแค่ชื่อและตำแหน่ง ไว้ใช้กรองตามผู้แทน
      if (req.user.role !== 'ADMIN') {
        const { rows } = await db.query(
          `SELECT id, full_name, role, region_id FROM users WHERE is_active ORDER BY role, full_name`,
        );
        return res.json(rows.map((u) => ({ id: u.id, fullName: u.full_name, role: u.role, regionId: u.region_id })));
      }
      const { rows } = await db.query(
        `SELECT u.id, u.email, u.full_name, u.role, u.region_id, u.phone, u.is_active, u.last_login_at, u.password_set,
                r.name AS region_name,
                (SELECT count(*) FROM hospitals h WHERE h.rep_id = u.id)::int AS hospital_count
           FROM users u LEFT JOIN regions r ON r.id = u.region_id
          ORDER BY u.role, u.full_name`,
      );
      res.json(
        rows.map((u) => ({
          id: u.id,
          email: u.email,
          fullName: u.full_name,
          role: u.role,
          regionId: u.region_id,
          regionName: u.region_name,
          phone: u.phone,
          isActive: u.is_active,
          lastLoginAt: u.last_login_at,
          hasPassword: u.password_set,
          hospitalCount: u.hospital_count,
        })),
      );
    }),
  );

  router.post(
    '/users',
    authorize('ADMIN'),
    asyncHandler(async (req, res) => {
      const b = parse(userSchema, req.body);
      assertRepRegion(b.role, b.regionId);
      // ไม่ใส่รหัสผ่าน ผู้ใช้จะเข้าระบบไม่ได้จนกว่าจะตั้งรหัสเองผ่านลิงก์
      const hash = await bcrypt.hash(b.password || unusablePassword(), 10);
      const { rows } = await db.query(
        `INSERT INTO users (email, password_hash, full_name, role, region_id, phone, password_set)
         VALUES (lower($1),$2,$3,$4,$5,$6,$7) RETURNING id`,
        [b.email, hash, b.fullName, b.role, b.regionId, b.phone, !!b.password],
      );
      await audit(db, req, { action: 'CREATE', entityType: 'USER', entityId: rows[0].id, payload: { ...b, password: undefined } });
      res.status(201).json({ id: rows[0].id });
    }),
  );

  router.patch(
    '/users/:id',
    authorize('ADMIN'),
    asyncHandler(async (req, res) => {
      const b = parse(userSchema.partial(), req.body);
      const { rows: current } = await db.query('SELECT role, region_id FROM users WHERE id = $1', [req.params.id]);
      if (!current.length) throw ApiError.notFound('ไม่พบผู้ใช้');
      assertRepRegion(b.role ?? current[0].role, b.regionId !== undefined ? b.regionId : current[0].region_id);
      const sets = [];
      // เปลี่ยนบทบาทแล้วให้ทุกเครื่องที่เข้าระบบอยู่ต้องเข้าใหม่ เมนูและสิทธิ์จะได้ตรงกับบทบาทใหม่
      if (b.role !== undefined && b.role !== current[0].role) {
        sets.push(`sessions_revoked_at = date_trunc('second', now())`);
      }
      const params = [];
      const map = { email: 'email', fullName: 'full_name', role: 'role', regionId: 'region_id', phone: 'phone', isActive: 'is_active' };
      for (const [key, col] of Object.entries(map)) {
        if (b[key] !== undefined) {
          params.push(b[key]);
          sets.push(`${col} = $${params.length}`);
        }
      }
      if (b.password) {
        params.push(await bcrypt.hash(b.password, 10));
        sets.push(`password_hash = $${params.length}`);
        // ผู้ดูแลตั้งรหัสใหม่ให้ token เดิมของผู้ใช้นั้นใช้ไม่ได้ทันที
        sets.push(`password_changed_at = date_trunc('second', now())`);
        sets.push('password_set = TRUE', 'invite_token_hash = NULL', 'invite_expires_at = NULL');
      }
      if (!sets.length) throw ApiError.badRequest('ไม่มีข้อมูลที่จะแก้ไข');
      params.push(req.params.id);
      const { rowCount } = await db.query(`UPDATE users SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
      if (!rowCount) throw ApiError.notFound('ไม่พบผู้ใช้');
      await audit(db, req, { action: 'UPDATE', entityType: 'USER', entityId: req.params.id, payload: { ...b, password: undefined } });
      res.json({ ok: true });
    }),
  );

  // สร้างลิงก์ตั้งรหัสผ่านให้ผู้ใช้ที่ยังไม่มีรหัส ลิงก์เก่าของคนนี้จะใช้ไม่ได้ทันที
  router.post(
    '/users/:id/invite-link',
    authorize('ADMIN'),
    asyncHandler(async (req, res) => {
      const token = newInviteToken();
      const { rows } = await db.query(
        `UPDATE users SET invite_token_hash = $1, invite_expires_at = now() + make_interval(days => $2)
          WHERE id = $3 AND NOT password_set RETURNING email, invite_expires_at`,
        [hashInviteToken(token), INVITE_DAYS, req.params.id],
      );
      if (!rows.length) {
        const { rowCount } = await db.query('SELECT 1 FROM users WHERE id = $1', [req.params.id]);
        if (!rowCount) throw ApiError.notFound('ไม่พบผู้ใช้');
        throw ApiError.badRequest('ผู้ใช้นี้ตั้งรหัสผ่านแล้ว');
      }
      await audit(db, req, {
        action: 'INVITE_LINK',
        entityType: 'USER',
        entityId: req.params.id,
        payload: { email: rows[0].email, expiresAt: rows[0].invite_expires_at },
      });
      res.json({ token, expiresAt: rows[0].invite_expires_at });
    }),
  );

  return router;
}

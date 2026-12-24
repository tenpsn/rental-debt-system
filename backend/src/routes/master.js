import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { asyncHandler, ApiError } from '../lib/errors.js';
import { parse } from '../lib/validate.js';
import { authorize } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { Filters, buildSet, updateRow } from '../lib/query.js';
import { throwMissingOr } from '../lib/checks.js';
import { NMA_GROUP } from '../lib/invoice-group.js';
import { classifyInvoices, groupOf } from '../services/invoice-deal.js';
import { INVITE_DAYS, newInviteToken, hashInviteToken, unusablePassword } from '../lib/invite.js';

const hospitalSchema = z.object({
  // รหัสลูกค้าไม่บังคับ เพราะ Access ไม่มีรหัสลูกค้า
  code: z.string().trim().max(50).optional().nullable().transform((v) => (v === '' ? null : v)),
  name: z.string().min(1, 'กรุณากรอกชื่อโรงพยาบาล'),
  hospitalType: z.string().optional().nullable(),
  // ภาคไม่ต้องส่งมา ฐานข้อมูลใส่ให้เองจากจังหวัด
  province: z.string().trim().optional().nullable().transform((v) => (v === '' ? null : v)),
  repId: z.string().uuid().optional().nullable(),
  address: z.string().optional().nullable(),
  // เลขผู้เสียภาษีเป็นตัวเลข 13 หลัก หรือเว้นว่าง
  taxId: z.string().trim().regex(/^(\d{13})?$/, 'เลขประจำตัวผู้เสียภาษีต้องเป็นตัวเลข 13 หลัก').optional().nullable()
    .transform((v) => (v === '' ? null : v)),
  contactName: z.string().optional().nullable(),
  contactPhone: z.string().optional().nullable(),
  contactEmail: z.string().optional().nullable(),
  isActive: z.boolean().optional(),
  // อยู่ในกลุ่ม NMA โคราช
  isNma: z.boolean().optional(),
});

// ชื่อหมวด คำอธิบาย และสินค้าในหมวด ส่งมาทั้งชุดทุกครั้ง
const categorySchema = z.object({
  name: z.string().trim().min(1, 'กรุณากรอกชื่อหมวด').max(200),
  rule: z.string().trim().max(1000).default(''),
  items: z
    .array(z.object({
      name: z.string().trim().min(1, 'กรุณากรอกชื่อสินค้า').max(200),
      models: z.string().trim().max(500).optional().nullable(),
    }))
    .max(500)
    .default([]),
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
        `SELECT r.id, r.name
           FROM regions r
          WHERE EXISTS (SELECT 1 FROM provinces p WHERE p.region_id = r.id)
          ORDER BY r.sort_order`,
      );
      res.json(rows);
    }),
  );

  // ---------- provinces ----------
  router.get(
    '/provinces',
    asyncHandler(async (_req, res) => {
      const { rows } = await db.query(
        `SELECT p.name, r.name AS region_name
           FROM provinces p JOIN regions r ON r.id = p.region_id
          ORDER BY p.name COLLATE "th-x-icu"`,
      );
      res.json(rows.map((p) => ({ name: p.name, regionName: p.region_name })));
    }),
  );

  // ---------- rep areas ----------
  // คู่ของจังหวัดกับผู้แทนที่ดูแลโรงพยาบาลในจังหวัดนั้น ใช้ทำตัวเลือกในช่องกรอง
  router.get(
    '/rep-areas',
    asyncHandler(async (req, res) => {
      const { params, where } = new Filters(['TRUE']).rep(req);
      const { rows } = await db.query(
        `SELECT NULLIF(TRIM(h.province), '') AS province, h.rep_id, count(*)::int AS hospital_count
           FROM hospitals h
          WHERE ${where.join(' AND ')}
          GROUP BY 1, 2 ORDER BY NULLIF(TRIM(h.province), '') COLLATE "th-x-icu" NULLS LAST`,
        params,
      );
      res.json(rows.map((r) => ({ province: r.province, repId: r.rep_id, hospitalCount: r.hospital_count })));
    }),
  );

  // ---------- hospitals ----------
  router.get(
    '/hospitals',
    asyncHandler(async (req, res) => {
      const { params, where } = new Filters(['TRUE']).rep(req);
      const { rows } = await db.query(
        `SELECT h.*, u.full_name AS rep_name,
                (SELECT count(*) FROM contracts c WHERE c.hospital_id = h.id AND c.status = 'ACTIVE')::int AS active_contracts
           FROM hospitals h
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
          repId: h.rep_id,
          repName: h.rep_name,
          address: h.address,
          taxId: h.tax_id,
          contactName: h.contact_name,
          contactPhone: h.contact_phone,
          contactEmail: h.contact_email,
          isActive: h.is_active,
          isNma: h.is_nma,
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
        `INSERT INTO hospitals (code, name, hospital_type, province, rep_id, address, contact_name, contact_phone, contact_email, tax_id, is_nma)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [b.code, b.name, b.hospitalType, b.province, b.repId, b.address, b.contactName, b.contactPhone, b.contactEmail, b.taxId ?? null, b.isNma ?? false],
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
        repId: 'rep_id', address: 'address', contactName: 'contact_name',
        contactPhone: 'contact_phone', contactEmail: 'contact_email', isActive: 'is_active', taxId: 'tax_id',
        isNma: 'is_nma',
      };
      await updateRow(db, { table: 'hospitals', key: req.params.id, body: b, map, notFound: 'ไม่พบโรงพยาบาล' });
      await audit(db, req, { action: 'UPDATE', entityType: 'HOSPITAL', entityId: req.params.id, payload: b });
      res.json({ ok: true });
    }),
  );

  // ---------- หมวดหมู่สินค้า ----------
  // หมวดของระบบแก้ได้แค่ชื่อ คำอธิบาย และสินค้าในหมวด หมวดที่ผู้ใช้เพิ่มเองลบได้
  router.get(
    '/categories',
    asyncHandler(async (req, res) => {
      // ผู้แทนนับเฉพาะใบแจ้งหนี้ของโรงพยาบาลที่ตัวเองดูแล
      const { params, where } = new Filters(["i.status <> 'CANCELLED'"]).rep(req);
      const [classes, active, items] = await Promise.all([
        classifyInvoices(db),
        db.query(
          `SELECT i.id FROM invoices i JOIN hospitals h ON h.id = i.hospital_id WHERE ${where.join(' AND ')}`,
          params,
        ),
        productItems(),
      ]);
      // ใบที่ไม่ใช่เช่าหรือขายนับเป็นงานจ้าง แบบเดียวกับหน้ารายงาน
      const dealKey = { RENT: 'rentCount', SALE: 'saleCount', OUTSOURCE: 'outsourceCount' };
      const emptyCounts = () => new Map(classes.groups.map((g) => [g.code, { rentCount: 0, saleCount: 0, outsourceCount: 0, invoiceCount: 0 }]));
      const counts = emptyCounts();
      // ใบของกลุ่มโคราชแยกตามหมวดสินค้า
      const nmaCounts = emptyCounts();
      for (const { id } of active.rows) {
        const { groupCode, deal, isNma } = groupOf(classes, id);
        const targets = [counts.get(groupCode)];
        if (isNma) targets.push(counts.get(NMA_GROUP.code), nmaCounts.get(groupCode));
        for (const count of targets) {
          count.invoiceCount += 1;
          count[dealKey[deal ?? 'OUTSOURCE']] += 1;
        }
      }
      const nmaBreakdown = classes.groups
        .map((g) => ({ code: g.code, name: g.name, ...nmaCounts.get(g.code) }))
        .filter((g) => g.invoiceCount);
      res.json(classes.groups.map((g) => ({
        ...g,
        ...counts.get(g.code),
        ...(g.code === NMA_GROUP.code ? { breakdown: nmaBreakdown } : {}),
        items: items.filter((i) => i.groupCode === g.code).map(({ name, models }) => ({ name, models })),
      })));
    }),
  );

  // สินค้าทุกหมวด ใช้เป็นตัวเลือกช่องรายการในสัญญา
  async function productItems() {
    const { rows } = await db.query(
      `SELECT pi.group_code, pi.name, pi.models FROM product_items pi
         JOIN product_groups pg ON pg.code = pi.group_code
        ORDER BY pg.sort_order, pg.created_at, pi.sort_order, pi.id`,
    );
    return rows.map((r) => ({ groupCode: r.group_code, name: r.name, models: r.models ?? '' }));
  }

  router.get(
    '/product-items',
    asyncHandler(async (req, res) => {
      res.json(await productItems());
    }),
  );

  // บันทึกสินค้าในหมวดใหม่ทั้งชุด ตามลำดับที่ส่งมา
  async function saveItems(client, code, items) {
    await client.query('DELETE FROM product_items WHERE group_code = $1', [code]);
    for (const [index, item] of items.entries()) {
      await client.query(
        'INSERT INTO product_items (group_code, name, models, sort_order) VALUES ($1,$2,$3,$4)',
        [code, item.name, item.models || null, index + 1],
      );
    }
  }

  router.post(
    '/categories',
    authorize('ADMIN', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const b = parse(categorySchema.extend({ code: z.string().trim().min(1, 'กรุณากรอกรหัสหมวด').max(30) }), req.body);
      await db.tx(async (client) => {
        // หมวดใหม่อยู่ก่อนโคราช งานจ้าง และอื่นๆ
        await client.query(
          `INSERT INTO product_groups (code, name, rule, sort_order)
           VALUES ($1,$2,$3,(SELECT COALESCE(MAX(sort_order), 0) + 1 FROM product_groups WHERE sort_order < 90))`,
          [b.code, b.name, b.rule],
        );
        await saveItems(client, b.code, b.items);
      });
      await audit(db, req, { action: 'CREATE', entityType: 'CATEGORY', entityId: b.code, payload: b });
      res.status(201).json({ code: b.code });
    }),
  );

  router.put(
    '/categories/:code',
    authorize('ADMIN', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const b = parse(categorySchema, req.body);
      await db.tx(async (client) => {
        const { rowCount } = await client.query(
          'UPDATE product_groups SET name = $2, rule = $3 WHERE code = $1',
          [req.params.code, b.name, b.rule],
        );
        if (!rowCount) throw ApiError.notFound('ไม่พบหมวดหมู่');
        await saveItems(client, req.params.code, b.items);
      });
      await audit(db, req, { action: 'UPDATE', entityType: 'CATEGORY', entityId: req.params.code, payload: b });
      res.json({ ok: true });
    }),
  );

  router.delete(
    '/categories/:code',
    authorize('ADMIN', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const { rows } = await db.query('SELECT is_system FROM product_groups WHERE code = $1', [req.params.code]);
      if (!rows.length) throw ApiError.notFound('ไม่พบหมวดหมู่');
      if (rows[0].is_system) throw ApiError.badRequest('หมวดของระบบลบไม่ได้');
      // หมวดที่ยังมีสัญญาหรือใบแจ้งหนี้ใช้อยู่ ลบแล้วสัญญาและใบนั้นจะไม่มีหมวด จึงไม่ให้ลบ
      const { rows: used } = await db.query(
        `SELECT (SELECT count(*) FROM contracts WHERE group_code = $1)::int AS contracts,
                (SELECT count(*) FROM invoices WHERE group_code = $1)::int AS invoices`,
        [req.params.code],
      );
      const { contracts, invoices } = used[0];
      if (contracts || invoices) {
        const parts = [contracts && `สัญญา ${contracts} ฉบับ`, invoices && `ใบแจ้งหนี้ ${invoices} ใบ`].filter(Boolean);
        throw ApiError.conflict(`หมวดนี้ยังใช้อยู่ใน${parts.join(' และ ')} เปลี่ยนหมวดของรายการเหล่านั้นก่อนจึงจะลบได้`);
      }
      await db.query('DELETE FROM product_groups WHERE code = $1', [req.params.code]);
      await audit(db, req, { action: 'DELETE', entityType: 'CATEGORY', entityId: req.params.code });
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
      // เก็บอีเมลเป็นตัวพิมพ์เล็กเสมอ กันอีเมลซ้ำที่ต่างแค่ตัวพิมพ์
      if (b.email) b.email = b.email.toLowerCase();
      const { rows: current } = await db.query('SELECT role, region_id, is_active FROM users WHERE id = $1', [req.params.id]);
      if (!current.length) throw ApiError.notFound('ไม่พบผู้ใช้');
      assertRepRegion(b.role ?? current[0].role, b.regionId !== undefined ? b.regionId : current[0].region_id);
      const roleChanged = b.role !== undefined && b.role !== current[0].role;
      const activeChanged = b.isActive !== undefined && b.isActive !== current[0].is_active;
      // ห้ามเปลี่ยนบทบาทหรือปิดบัญชีของตัวเอง กันผู้ดูแลล็อกตัวเองออกจากระบบ
      if (req.params.id.toLowerCase() === req.user.id && (roleChanged || activeChanged)) {
        throw ApiError.badRequest('ไม่สามารถเปลี่ยนบทบาทหรือปิดบัญชีของตัวเองได้');
      }
      // ต้องเหลือผู้ดูแลระบบที่ใช้งานได้อย่างน้อยหนึ่งคนเสมอ
      const wasActiveAdmin = current[0].role === 'ADMIN' && current[0].is_active;
      const staysActiveAdmin = (b.role ?? current[0].role) === 'ADMIN' && (b.isActive ?? current[0].is_active);
      if (wasActiveAdmin && !staysActiveAdmin) {
        const { rows: admins } = await db.query(
          `SELECT count(*)::int AS n FROM users WHERE role = 'ADMIN' AND is_active AND id <> $1`,
          [req.params.id],
        );
        if (!admins[0].n) throw ApiError.badRequest('ต้องมีผู้ดูแลระบบที่ใช้งานได้อย่างน้อยหนึ่งคน');
      }
      const map = { email: 'email', fullName: 'full_name', role: 'role', regionId: 'region_id', phone: 'phone', isActive: 'is_active' };
      const { sets, params } = buildSet(b, map);
      // เปลี่ยนบทบาทหรือเปิดปิดบัญชีแล้วให้ทุกเครื่องที่เข้าระบบอยู่ต้องเข้าใหม่
      // token เก่าที่ออกก่อนปิดบัญชีจะไม่กลับมาใช้ได้เมื่อเปิดบัญชีอีกครั้ง
      if (roleChanged || activeChanged) {
        sets.push(`sessions_revoked_at = date_trunc('second', now())`);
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
        await throwMissingOr(db, 'users', req.params.id, 'ไม่พบผู้ใช้', ApiError.badRequest('ผู้ใช้นี้ตั้งรหัสผ่านแล้ว'));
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

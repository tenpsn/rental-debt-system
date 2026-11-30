import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { asyncHandler, ApiError } from '../lib/errors.js';
import { parse } from '../lib/validate.js';
import { signToken, authenticate } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { assertNotLocked, recordFailure, recordSuccess } from '../lib/login-guard.js';
import { hashInviteToken } from '../lib/invite.js';

// รหัสผ่านปลอมไว้ใช้ตรวจตอนไม่พบผู้ใช้ เวลาที่ใช้จะเท่ากับกรณีพบผู้ใช้
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

const loginSchema = z.object({
  email: z.string().email('อีเมลไม่ถูกต้อง'),
  password: z.string().min(1, 'กรุณากรอกรหัสผ่าน'),
});

const setPasswordSchema = z.object({
  password: z.string().min(8, 'รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร'),
});

const changePasswordSchema = z.object({
  current_password: z.string().min(1),
  new_password: z.string().min(8, 'รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร'),
});

export default function authRoutes(db) {
  const router = Router();

  router.post(
    '/login',
    asyncHandler(async (req, res) => {
      const body = parse(loginSchema, req.body);
      assertNotLocked(body.email, req.ip);
      const { rows } = await db.query(
        `SELECT u.*, r.name AS region_name
           FROM users u LEFT JOIN regions r ON r.id = u.region_id
          WHERE lower(u.email) = lower($1)`,
        [body.email],
      );
      const user = rows[0];
      // ตรวจรหัสผ่านทุกครั้งแม้ไม่พบผู้ใช้ เวลาตอบกลับจะได้ไม่บอกว่ามีอีเมลนี้ในระบบหรือไม่
      const ok = await bcrypt.compare(body.password, user?.password_hash ?? DUMMY_HASH);
      if (!user || !ok) {
        recordFailure(body.email, req.ip);
        throw ApiError.unauthorized('อีเมลหรือรหัสผ่านไม่ถูกต้อง');
      }
      // บอกว่าบัญชีถูกปิดเฉพาะคนที่ใส่รหัสถูก คนเดารหัสจะไม่รู้ว่ามีบัญชีนี้
      if (!user.is_active) {
        throw ApiError.forbidden('บัญชีถูกปิดการใช้งาน กรุณาติดต่อผู้ดูแลระบบ');
      }
      recordSuccess(body.email);

      await db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
      req.user = { id: user.id, email: user.email, role: user.role };
      await audit(db, req, { action: 'LOGIN', entityType: 'USER', entityId: user.id });

      res.json({
        token: signToken(user),
        user: {
          id: user.id,
          email: user.email,
          fullName: user.full_name,
          role: user.role,
          regionId: user.region_id,
          regionName: user.region_name,
        },
      });
    }),
  );

  router.get(
    '/me',
    authenticate(db),
    asyncHandler(async (req, res) => {
      const { rows } = await db.query(
        `SELECT u.id, u.email, u.full_name, u.role, u.region_id, u.phone, r.name AS region_name
           FROM users u LEFT JOIN regions r ON r.id = u.region_id WHERE u.id = $1`,
        [req.user.id],
      );
      const u = rows[0];
      res.json({
        id: u.id,
        email: u.email,
        fullName: u.full_name,
        role: u.role,
        regionId: u.region_id,
        regionName: u.region_name,
        phone: u.phone,
      });
    }),
  );

  router.post(
    '/change-password',
    authenticate(db),
    asyncHandler(async (req, res) => {
      const body = parse(changePasswordSchema, req.body);
      const { rows } = await db.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
      const ok = await bcrypt.compare(body.current_password, rows[0].password_hash);
      if (!ok) throw ApiError.badRequest('รหัสผ่านปัจจุบันไม่ถูกต้อง');
      const hash = await bcrypt.hash(body.new_password, 10);
      // บันทึกเวลาเปลี่ยนรหัส token เก่าทุกอันของผู้ใช้นี้จะใช้ไม่ได้ทันที
      const { rows: updated } = await db.query(
        `UPDATE users SET password_hash = $1, password_changed_at = date_trunc('second', now())
          WHERE id = $2 RETURNING id, email, role`,
        [hash, req.user.id],
      );
      await audit(db, req, { action: 'CHANGE_PASSWORD', entityType: 'USER', entityId: req.user.id });
      // ส่ง token ใหม่กลับไป เครื่องที่เปลี่ยนรหัสจะได้ใช้งานต่อได้โดยไม่ต้องล็อกอินใหม่
      res.json({ ok: true, token: signToken(updated[0]) });
    }),
  );

  // เปิดลิงก์ตั้งรหัสผ่าน ตรวจว่าลิงก์ยังใช้ได้ แล้วบอกว่าเป็นบัญชีของใคร
  router.get(
    '/invite/:token',
    asyncHandler(async (req, res) => {
      const user = await findInvitedUser(db, req.params.token);
      res.json({ email: user.email, fullName: user.full_name, expiresAt: user.invite_expires_at });
    }),
  );

  // ตั้งรหัสผ่านจากลิงก์ ตั้งเสร็จลิงก์นี้ใช้ไม่ได้อีก
  router.post(
    '/invite/:token',
    asyncHandler(async (req, res) => {
      const body = parse(setPasswordSchema, req.body);
      const user = await findInvitedUser(db, req.params.token);
      const hash = await bcrypt.hash(body.password, 10);
      const { rowCount } = await db.query(
        `UPDATE users SET password_hash = $1, password_changed_at = date_trunc('second', now()),
                password_set = TRUE, invite_token_hash = NULL, invite_expires_at = NULL
          WHERE id = $2 AND invite_token_hash = $3`,
        [hash, user.id, hashInviteToken(req.params.token)],
      );
      if (!rowCount) throw ApiError.badRequest(INVITE_INVALID);
      req.user = { id: user.id, email: user.email, role: user.role };
      await audit(db, req, { action: 'SET_PASSWORD', entityType: 'USER', entityId: user.id });
      res.json({ ok: true, email: user.email });
    }),
  );

  return router;
}

const INVITE_INVALID = 'ลิงก์นี้ใช้ไม่ได้หรือหมดอายุแล้ว กรุณาขอลิงก์ใหม่จากผู้ดูแลระบบ';

// หาผู้ใช้จากลิงก์ ต้องเป็นลิงก์ล่าสุด ยังไม่หมดอายุ และบัญชียังเปิดใช้งาน
async function findInvitedUser(db, token) {
  const { rows } = await db.query(
    `SELECT id, email, full_name, role, invite_expires_at FROM users
      WHERE invite_token_hash = $1 AND invite_expires_at > now() AND is_active`,
    [hashInviteToken(token)],
  );
  if (!rows.length) throw ApiError.badRequest(INVITE_INVALID);
  return rows[0];
}

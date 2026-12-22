import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { ApiError, asyncHandler } from '../lib/errors.js';

export function signToken(user) {
  return jwt.sign(
    { sub: user.id, email: user.email, role: user.role },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn },
  );
}

export function authenticate(db) {
  return asyncHandler(async (req, _res, next) => {
    // รับ token จาก header เท่านั้น ไม่รับจาก URL เพราะ URL ถูกเก็บใน log และประวัติ browser
    const header = req.get('authorization') || '';
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) throw ApiError.unauthorized();

    let payload;
    try {
      payload = jwt.verify(token, config.jwtSecret);
    } catch {
      throw ApiError.unauthorized('Token ไม่ถูกต้องหรือหมดอายุ');
    }

    const { rows } = await db.query(
      `SELECT id, email, full_name, role, region_id, is_active, password_changed_at, sessions_revoked_at
         FROM users WHERE id = $1`,
      [payload.sub],
    );
    const user = rows[0];
    if (!user || !user.is_active) throw ApiError.unauthorized('บัญชีถูกปิดการใช้งาน');
    // token ที่ออกก่อนเปลี่ยนรหัสผ่านครั้งล่าสุด ใช้ไม่ได้แล้ว
    if (issuedBefore(payload, user.password_changed_at)) {
      throw ApiError.unauthorized('รหัสผ่านถูกเปลี่ยนแล้ว กรุณาเข้าสู่ระบบใหม่');
    }
    // token ที่ออกก่อนผู้ดูแลเปลี่ยนบทบาทหรือเปิดปิดบัญชี ใช้ไม่ได้แล้ว
    if (issuedBefore(payload, user.sessions_revoked_at)) {
      throw ApiError.unauthorized('บัญชีถูกเปลี่ยนสิทธิ์หรือสถานะ กรุณาเข้าสู่ระบบใหม่');
    }
    delete user.password_changed_at;
    delete user.sessions_revoked_at;
    req.user = user;
    next();
  });
}

// token ออกก่อนเวลาที่กำหนดหรือไม่ ถ้าไม่มีเวลากำหนดถือว่ายังใช้ได้
function issuedBefore(payload, time) {
  return !!time && payload.iat < Math.floor(new Date(time).getTime() / 1000);
}

export function authorize(...roles) {
  return (req, _res, next) => {
    if (!req.user) return next(ApiError.unauthorized());
    if (roles.length && !roles.includes(req.user.role)) {
      return next(ApiError.forbidden());
    }
    next();
  };
}

/** ผู้ใช้ระดับบริหารเห็นทุกพื้นที่ / ผู้แทนเห็นเฉพาะโรงพยาบาลที่ตัวเองดูแล */
export function isScopedRep(user) {
  return user.role === 'REP';
}

// หาผู้แทนที่ดูแลเอกสารที่ผูกกับโรงพยาบาล receivedBy คือคอลัมน์ผู้รับเอกสาร ถ้ามี
const ownerQuery = (table, receivedBy = 'NULL::uuid') =>
  `SELECT h.rep_id, ${receivedBy} AS received_by FROM ${table} d JOIN hospitals h ON h.id = d.hospital_id WHERE d.id = $1`;

// หาผู้แทนที่ดูแลเอกสารแต่ละประเภท
const OWNER_QUERY = {
  HOSPITAL: 'SELECT h.rep_id, NULL::uuid AS received_by FROM hospitals h WHERE h.id = $1',
  CONTRACT: ownerQuery('contracts'),
  INVOICE: ownerQuery('invoices'),
  PAYMENT: ownerQuery('payments'),
  CHEQUE: ownerQuery('cheques', 'd.received_by'),
};

// ผู้แทนเปิดหรือแก้ได้เฉพาะเอกสารของโรงพยาบาลที่ตัวเองดูแล
// ถ้าไม่ใช่ของตัวเองให้ตอบว่าไม่พบ เพื่อไม่ให้รู้ว่ามีเอกสารนี้อยู่
export async function assertRepAccess(db, user, entityType, id) {
  if (!isScopedRep(user)) return;
  const query = OWNER_QUERY[entityType];
  if (!query) throw ApiError.forbidden();
  const { rows } = await db.query(query, [id]);
  const owner = rows[0];
  if (!owner || (owner.rep_id !== user.id && owner.received_by !== user.id)) {
    throw ApiError.notFound('ไม่พบข้อมูล');
  }
}

import crypto from 'node:crypto';

// ลิงก์ตั้งรหัสผ่านใช้ได้กี่วัน
export const INVITE_DAYS = 7;

// สร้างรหัสสุ่มสำหรับใส่ในลิงก์ ส่งให้ผู้ใช้ได้ แต่ในฐานข้อมูลเก็บแค่ค่าแฮช
export function newInviteToken() {
  return crypto.randomBytes(32).toString('base64url');
}

// แปลงรหัสในลิงก์เป็นค่าแฮช ใช้ทั้งตอนบันทึกและตอนตรวจ
export function hashInviteToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

// รหัสผ่านสุ่มที่ไม่มีใครรู้ ใช้กับบัญชีใหม่ที่ยังไม่ได้ตั้งรหัสผ่านเอง
export function unusablePassword() {
  return crypto.randomBytes(32).toString('hex');
}

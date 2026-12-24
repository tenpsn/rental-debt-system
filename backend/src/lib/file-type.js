import fs from 'node:fs';
import path from 'node:path';

// ชนิดไฟล์ที่รับ กับนามสกุลที่ใช้ได้ ตัวแรกคือนามสกุลที่ระบบใช้ตั้งชื่อ
export const EXTENSIONS_BY_MIME = {
  'application/pdf': ['.pdf'],
  'image/jpeg': ['.jpg', '.jpeg', '.jfif'],
  'image/png': ['.png'],
  'image/tiff': ['.tif', '.tiff'],
  'image/webp': ['.webp'],
};
const KNOWN_EXTENSIONS = Object.values(EXTENSIONS_BY_MIME).flat();

// ดูชนิดไฟล์จากเนื้อไฟล์จริง ไม่เชื่อชนิดที่เครื่องผู้ใช้ส่งมา ไม่รู้จักให้คืนค่าว่าง
export function detectMime(filePath) {
  const head = Buffer.alloc(1024);
  const fd = fs.openSync(filePath, 'r');
  try {
    fs.readSync(fd, head, 0, head.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  const hex = head.toString('hex', 0, 8);
  if (hex.startsWith('ffd8ff')) return 'image/jpeg';
  if (hex === '89504e470d0a1a0a') return 'image/png';
  if (hex.startsWith('49492a00') || hex.startsWith('4d4d002a')) return 'image/tiff';
  if (head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  // ไฟล์โปรแกรมขึ้นต้นด้วย MZ ห้ามนับเป็น PDF แม้มีข้อความ PDF อยู่ข้างใน
  if (!hex.startsWith('4d5a') && head.includes('%PDF-')) return 'application/pdf';
  return null;
}

// ชื่อไฟล์ที่นามสกุลตรงกับชนิดไฟล์เสมอ กันไฟล์ถูกโหลดไปเป็นไฟล์โปรแกรม
export function safeFileName(name, mime) {
  const allowed = EXTENSIONS_BY_MIME[mime];
  if (!allowed) return name;
  const ext = path.extname(name).toLowerCase();
  if (allowed.includes(ext)) return name;
  const base = KNOWN_EXTENSIONS.includes(ext) ? name.slice(0, -ext.length) : name;
  return base + allowed[0];
}

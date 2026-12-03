import { clampLimit } from './validate.js';

// เงื่อนไขค้นหาคำเดียวในหลายคอลัมน์ ตรงคอลัมน์ไหนก็ได้
// ref คือตำแหน่งค่าค้นหาที่ใส่ไว้แล้ว เช่น $3
export function ilikeAny(ref, columns, extra = []) {
  return `(${[...columns.map((column) => `${column} ILIKE ${ref}`), ...extra].join(' OR ')})`;
}

// ใส่คำค้นลงในรายการค่าแล้วคืนเงื่อนไขค้นหา
// extra ใช้เพิ่มเงื่อนไขที่ซับซ้อน เช่น ค้นในเอกสารที่ผูกกัน
export function searchClause(params, search, columns, extra = () => []) {
  params.push(`%${search}%`);
  const ref = `$${params.length}`;
  return ilikeAny(ref, columns, extra(ref));
}

// อ่านเลขหน้าและจำนวนต่อหน้าจากคำขอ
export function readPage(query, fallbackSize = 10, maxSize = 200) {
  const pageSize = clampLimit(query.page_size, fallbackSize, maxSize);
  const page = Math.max(1, Math.floor(Number(query.page) || 1));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

// ดึงข้อมูลทีละหน้าพร้อมจำนวนทั้งหมด selectSql ต้องเรียงลำดับไว้แล้ว
// countSql ต้องคืนคอลัมน์ชื่อ n
export async function paginate(db, { selectSql, countSql, params, query, mapRow = (row) => row }) {
  const { page, pageSize, offset } = readPage(query);
  const [list, count] = await Promise.all([
    db.query(`${selectSql} LIMIT ${pageSize} OFFSET ${offset}`, params),
    db.query(countSql, params),
  ]);
  return { rows: list.rows.map(mapRow), total: count.rows[0].n, page, pageSize };
}

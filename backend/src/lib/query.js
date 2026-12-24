import { clampLimit } from './validate.js';
import { ApiError } from './errors.js';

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

// ลำดับของหน้ารายการ columns คือชื่อในคำขอคู่กับคอลัมน์จริง ต้องมี issueDate
// ไม่ได้เลือกหรือชื่อไม่รู้จัก เรียงใบล่าสุดก่อน แถวที่ไม่มีค่าอยู่ท้ายเสมอ
export function listOrder(columns, noColumn, { sort, dir }) {
  const latest = columns.issueDate;
  const column = Object.hasOwn(columns, sort ?? '') ? columns[sort] : latest;
  const direction = dir === 'asc' ? 'ASC' : 'DESC';
  if (column === latest) return `${latest} ${direction} NULLS LAST, ${noColumn} ${direction}`;
  return `${column} ${direction} NULLS LAST, ${latest} DESC NULLS LAST, ${noColumn} DESC`;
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

// สร้างส่วน SET ของคำสั่ง UPDATE เฉพาะช่องที่ส่งมา map คือชื่อช่องในคำขอคู่กับชื่อคอลัมน์
export function buildSet(body, map) {
  const sets = [];
  const params = [];
  for (const [key, column] of Object.entries(map)) {
    if (body[key] === undefined) continue;
    params.push(body[key]);
    sets.push(`${column} = $${params.length}`);
  }
  return { sets, params };
}

// แก้ข้อมูลหนึ่งแถวเฉพาะช่องที่ส่งมา ไม่มีช่องให้แก้หรือไม่พบแถวจะแจ้งข้อผิดพลาด
export async function updateRow(db, { table, keyColumn = 'id', key, body, map, notFound }) {
  const { sets, params } = buildSet(body, map);
  if (!sets.length) throw ApiError.badRequest('ไม่มีข้อมูลที่จะแก้ไข');
  params.push(key);
  const { rowCount } = await db.query(`UPDATE ${table} SET ${sets.join(', ')} WHERE ${keyColumn} = $${params.length}`, params);
  if (!rowCount) throw ApiError.notFound(notFound);
}

// ตัวช่วยสร้างเงื่อนไข WHERE ของหน้ารายการ เก็บค่าที่จะส่งไปฐานข้อมูลไว้ใน params
// เพิ่มเงื่อนไขเฉพาะตัวกรองที่มีค่า ตัวที่ว่างจะข้ามไป
export class Filters {
  constructor(where = []) {
    this.params = [];
    this.where = [...where];
  }

  // ใส่ค่าแล้วคืนตำแหน่งของค่านั้น เช่น $3
  add(value) {
    this.params.push(value);
    return `$${this.params.length}`;
  }

  // ถ้ามีค่า เพิ่มเงื่อนไขที่สร้างจากตำแหน่งของค่า
  when(value, toSql) {
    if (value !== undefined && value !== null && value !== '') this.where.push(toSql(this.add(value)));
    return this;
  }

  // คอลัมน์ต้องเท่ากับค่าที่เลือก
  eq(column, value) {
    return this.when(value, (ref) => `${column} = ${ref}`);
  }

  // ช่วงวันที่จาก date_from ถึง date_to ในคำขอ
  dateRange(column, query) {
    this.when(query.date_from, (ref) => `${column} >= ${ref}`);
    return this.when(query.date_to, (ref) => `${column} <= ${ref}`);
  }

  // ผู้แทนเห็นเฉพาะของตัวเอง คนอื่นกรองตามผู้แทนที่เลือกได้
  // repSql ใช้เมื่อผู้แทนเห็นได้มากกว่าโรงพยาบาลที่ตัวเองดูแล
  rep(req, column = 'h.rep_id', repSql = (ref) => `${column} = ${ref}`) {
    if (req.user.role === 'REP') return this.when(req.user.id, repSql);
    return this.eq(column, req.query.rep_id);
  }

  // กรองตามจังหวัดของโรงพยาบาล ค่า NONE คือโรงพยาบาลที่ยังไม่ได้ระบุจังหวัด
  province(value, column = 'h.province') {
    if (value === 'NONE') return this.raw(`COALESCE(TRIM(${column}), '') = ''`);
    return this.eq(`TRIM(${column})`, value);
  }

  // ค้นหาคำเดียวในหลายคอลัมน์
  search(text, columns, extra) {
    if (text) this.where.push(searchClause(this.params, text, columns, extra));
    return this;
  }

  // เพิ่มเงื่อนไขที่ไม่ต้องใช้ค่า เช่น ยอดคงค้างมากกว่าศูนย์
  raw(sql, enabled = true) {
    if (enabled) this.where.push(sql);
    return this;
  }
}

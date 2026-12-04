// ส่วนหน้าของเลขที่เอกสารตามรหัสเอกสารและเดือนของวันที่ เช่น GD-IV69-12/
// ปีเป็น พ.ศ. สองหลัก ลำดับรันใหม่ทุกเดือน
export function docPrefix(code, isoDate) {
  const year = Number(String(isoDate).slice(0, 4));
  return `GD-${code}${String((year + 543) % 100).padStart(2, '0')}-${String(isoDate).slice(5, 7)}/`;
}

// ต่อลำดับเข้ากับส่วนหน้า ลำดับมีอย่างน้อยสามหลัก เช่น GD-IV69-12/004
export const formatDocNo = (prefix, seq) => `${prefix}${String(seq).padStart(3, '0')}`;

// ลำดับสูงสุดที่ใช้ไปแล้วของเลขที่ที่ขึ้นต้นด้วย prefix
// ชื่อตารางและคอลัมน์มาจากโค้ดเท่านั้น ไม่ได้มาจากผู้ใช้
export async function lastSeq(client, table, column, prefix) {
  const { rows } = await client.query(
    `SELECT COALESCE(MAX(substring(${column} FROM length($1::text) + 1)::int), 0) AS n
       FROM ${table}
      WHERE starts_with(${column}, $1::text) AND substring(${column} FROM length($1::text) + 1) ~ '^[0-9]{1,6}$'`,
    [prefix],
  );
  return Number(rows[0].n);
}

// เลขที่ถัดไป ถ้า lock เป็นจริงจะล็อกเลขของเดือนนั้นจนจบ transaction กันสองคนได้เลขเดียวกัน
// ถ้าไม่ล็อกใช้แสดงในหน้าจอก่อนบันทึกเท่านั้น
export async function nextDocNo(client, table, column, prefix, lock = true) {
  if (lock) await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [prefix]);
  return formatDocNo(prefix, (await lastSeq(client, table, column, prefix)) + 1);
}

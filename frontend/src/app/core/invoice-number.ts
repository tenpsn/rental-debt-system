// ตรวจเลขที่ใบแจ้งหนี้ที่พิมพ์เอง เทียบกับเลขถัดไปของเดือนนั้น
// คืนรายการคำเตือน ถ้าไม่มีอะไรผิดปกติจะได้รายการว่าง

export interface NextNumber {
  prefix: string;
  lastSeq: number;
  next: string;
}

// ส่วนหน้าของเลขตามเดือนของวันที่ แบบเดียวกับที่ระบบออกเลขให้
export function invoicePrefix(issueDate: string): string {
  const year = Number(issueDate.slice(0, 4));
  return `GD-IV${String((year + 543) % 100).padStart(2, '0')}-${issueDate.slice(5, 7)}/`;
}

export function numberWarnings(
  rows: { label: string; invoiceNo: string; issueDate: string }[],
  nextNumbers: NextNumber[],
): string[] {
  const warnings: string[] = [];
  // ลำดับที่คาดไว้ของแต่ละเดือน เลขที่พิมพ์เองต่อกันจะได้ไม่ถูกเตือนซ้ำ
  const expected = new Map(nextNumbers.map((n) => [n.prefix, n.lastSeq + 1]));
  const typed = rows
    .filter((r) => r.invoiceNo.trim())
    .map((r) => ({ ...r, invoiceNo: r.invoiceNo.trim() }))
    .sort((a, b) => a.invoiceNo.localeCompare(b.invoiceNo));

  for (const r of typed) {
    const prefix = invoicePrefix(r.issueDate);
    const match = /^(GD-IV\d{2}-\d{2}\/)(\d+)$/.exec(r.invoiceNo);
    if (!match) {
      warnings.push(`${r.label}: เลข ${r.invoiceNo} ไม่ใช่รูปแบบ ${prefix}xxx`);
      continue;
    }
    if (match[1] !== prefix) {
      warnings.push(`${r.label}: เลข ${r.invoiceNo} ไม่ตรงกับเดือนของวันที่ (ควรขึ้นต้นด้วย ${prefix})`);
      continue;
    }
    const seq = Number(match[2]);
    const want = expected.get(prefix) ?? 1;
    if (seq > want) {
      warnings.push(`${r.label}: เลข ${r.invoiceNo} ข้ามลำดับ เลขถัดไปควรเป็น ${prefix}${String(want).padStart(3, '0')}`);
    }
    expected.set(prefix, Math.max(want, seq + 1));
  }
  return warnings;
}

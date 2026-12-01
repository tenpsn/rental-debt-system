import type { Workbook, Worksheet } from 'exceljs';

// ฟอนต์มาตรฐานของไฟล์ Excel ทุกไฟล์ในระบบ
// ใช้ Tahoma เพราะมีในทุกเครื่อง Windows และตัวเลขอ่านชัด
export const EXCEL_FONT = { name: 'Tahoma', size: 11 };
export const EXCEL_TITLE_FONT = { ...EXCEL_FONT, size: 14, bold: true };
export const EXCEL_DATE = 'dd/mm/yyyy';
export const EXCEL_MONEY = '#,##0.00';
export const EXCEL_COUNT = '#,##0';

export type ExcelValue = string | number | Date | null;

// คอลัมน์ของตาราง ถ้าตั้ง sum ไว้ แถวรวมท้ายตารางจะใช้สูตรบวกของ Excel
export interface ExcelColumn<T> {
  label: string;
  format?: string;
  sum?: boolean;
  value: (row: T) => ExcelValue;
}

// โหลดไลบรารี Excel ตอนจะใช้เท่านั้น หน้าเว็บจะได้ไม่ช้า
export async function createWorkbook(): Promise<Workbook> {
  const { Workbook } = (await import('exceljs')).default;
  return new Workbook();
}

// แปลงวันที่แบบ ปปปป-ดด-วว เป็นวันที่ของ Excel
export function excelDate(iso: string | null | undefined): Date | null {
  return iso ? new Date(iso.slice(0, 10) + 'T00:00:00Z') : null;
}

// ใส่ชื่อรายงานสองบรรทัดบนสุด แล้วหัวตารางที่แถว 4
export function addSheetHeader(sheet: Worksheet, title: string, subtitle: string, labels: { label: string; numeric: boolean }[]) {
  const last = labels.length;
  sheet.mergeCells(1, 1, 1, last);
  sheet.getCell(1, 1).value = title;
  sheet.getCell(1, 1).font = EXCEL_TITLE_FONT;
  sheet.mergeCells(2, 1, 2, last);
  sheet.getCell(2, 1).value = subtitle;
  sheet.getCell(2, 1).font = EXCEL_FONT;
  const header = sheet.getRow(4);
  labels.forEach((c, i) => {
    const cell = header.getCell(i + 1);
    cell.value = c.label;
    cell.font = { ...EXCEL_FONT, bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCE8F7' } };
    cell.alignment = { horizontal: c.numeric ? 'right' : 'left' };
    cell.border = { bottom: { style: 'thin' } };
  });
}

// ทำให้แถวเป็นแถวยอดรวม ตัวหนา มีพื้นสี และเส้นด้านบน
export function styleTotalRow(sheet: Worksheet, rowNumber: number) {
  const row = sheet.getRow(rowNumber);
  row.font = { ...EXCEL_FONT, bold: true };
  row.eachCell({ includeEmpty: true }, (cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE3E8EF' } };
    cell.border = { top: { style: 'thin' } };
  });
}

// สระและวรรณยุกต์ไทยที่อยู่บนหรือล่างตัวอักษร ไม่กินความกว้าง
const THAI_MARKS = /[ัิ-ฺ็-๎]/g;
const MAX_WIDTH = 60;

// ความยาวของข้อความในช่อง ตามที่ Excel จะแสดงจริง
function shownLength(value: unknown, numFmt: string | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  if (value instanceof Date) return 10;
  if (typeof value === 'number') {
    if (numFmt?.includes('%')) return 7;
    const decimals = numFmt?.includes('0.00##') ? 4 : numFmt?.includes('0.00') ? 2 : 0;
    return value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).length;
  }
  return String(value).replace(THAI_MARKS, '').length;
}

// ปรับความกว้างทุกคอลัมน์ให้พอดีกับข้อมูล นับตั้งแต่แถวหัวตารางลงไป
// ช่องที่ข้อความยาวเกินจะตัดขึ้นบรรทัดใหม่ แถวรวมที่เป็นสูตรเผื่อที่ให้ตัวเลขที่ใหญ่กว่าแถวอื่น
export function autoFitColumns(sheet: Worksheet, fromRow = 4) {
  const widest = new Map<number, number>();
  const hasFormula = new Set<number>();
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber < fromRow) return;
    row.eachCell((cell, col) => {
      if (cell.isMerged) return;
      const value = cell.value;
      if (value && typeof value === 'object' && 'formula' in value) {
        hasFormula.add(col);
        return;
      }
      widest.set(col, Math.max(widest.get(col) ?? 0, shownLength(value, cell.numFmt)));
    });
  });
  // Tahoma กว้างกว่าฟอนต์ปกติของ Excel เล็กน้อย จึงคูณเผื่อไว้
  for (const [col, length] of widest) {
    const chars = length + (hasFormula.has(col) ? 3 : 0);
    const width = Math.min(Math.max(Math.ceil(chars * 1.15) + 2, 8), MAX_WIDTH);
    sheet.getColumn(col).width = width;
    if (width === MAX_WIDTH) {
      sheet.getColumn(col).eachCell((cell, rowNumber) => {
        if (rowNumber > fromRow && !cell.isMerged) cell.alignment = { ...cell.alignment, wrapText: true, vertical: 'top' };
      });
    }
  }
}

// สร้างชีตตารางหนึ่งชีต มีหัวรายงาน หัวตาราง ข้อมูล และแถวรวมท้ายตาราง
export function addTableSheet<T>(book: Workbook, name: string, title: string, subtitle: string, columns: ExcelColumn<T>[], rows: T[]) {
  const sheet = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 4 }] });
  addSheetHeader(sheet, title, subtitle, columns.map((c) => ({ label: c.label, numeric: !!c.format && c.format !== EXCEL_DATE })));
  for (const r of rows) sheet.addRow(columns.map((c) => c.value(r))).font = EXCEL_FONT;

  if (columns.some((c) => c.sum)) {
    const first = 5;
    const last = first + rows.length - 1;
    const total = sheet.addRow(
      columns.map((c, i) => {
        if (c.sum) {
          const letter = sheet.getColumn(i + 1).letter;
          return rows.length ? { formula: `SUM(${letter}${first}:${letter}${last})` } : 0;
        }
        return i === 0 ? `รวม ${rows.length.toLocaleString()} รายการ` : null;
      }),
    );
    styleTotalRow(sheet, total.number);
  }

  columns.forEach((c, i) => {
    if (c.format) sheet.getColumn(i + 1).numFmt = c.format;
  });
  autoFitColumns(sheet);
  sheet.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '4:4' };
  return sheet;
}

// สร้างไฟล์จากสมุดงานแล้วสั่งดาวน์โหลดในเบราว์เซอร์
export async function downloadWorkbook(book: Workbook, fileName: string) {
  const buffer = await book.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

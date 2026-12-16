// ปัดเศษเป็นทศนิยมสองตำแหน่ง ใช้กับยอดเงิน ไม่มีค่าให้นับเป็นศูนย์
export const round2 = (v) => Math.round(Number(v ?? 0) * 100) / 100;
// ปัดเศษเป็นทศนิยมสี่ตำแหน่ง ใช้กับยอดก่อน VAT และ VAT
export const round4 = (v) => Math.round(Number(v ?? 0) * 10000) / 10000;

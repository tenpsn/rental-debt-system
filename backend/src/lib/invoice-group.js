// แยกกลุ่มใบแจ้งหนี้จากรายละเอียดสินค้า และบอกว่าเป็นเช่าหรือขาย
// ใบที่ข้อความไม่ชัดเข้ากลุ่ม ETC ส่วนงานจ้างรายเดือนเข้า OUTSOURCE ซึ่งไม่แบ่งเช่าหรือขาย

// rule คือคำอธิบายสั้นๆ ที่แสดงในหน้าหมวดหมู่สินค้า
export const GROUPS = [
  { code: 'DR/PACS', name: 'CR, DR และ PACS', rule: 'CR, DR, PACS และ CR ฟันของโรงพยาบาลที่เช่า PACS หรือ DR อยู่ด้วย' },
  { code: 'DENTAL', name: 'งานฟัน', rule: 'เครื่องเอกซเรย์ฟัน และ CR ฟันที่ไม่ได้เช่าคู่กับ PACS หรือ DR' },
  { code: 'จ่ายยา', name: 'ระบบและเครื่องจ่ายยา', rule: 'เครื่องจัดยา เครื่องจ่ายยา ตู้ยา และซองยา' },
  { code: 'SERVICE', name: 'ซ่อมและบำรุงรักษา', rule: 'ค่าซ่อม ค่าบริการ ค่าบำรุงรักษา ค่าติดตั้ง และค่าเดินทาง' },
  { code: 'XRAY', name: 'เครื่องเอกซเรย์และเครื่องมือแพทย์', rule: 'เครื่องเอกซเรย์ทั่วไป C-arm เครื่อง CT อัลตราซาวด์ แมมโมแกรม EKG และเครื่องมือแพทย์อื่น' },
  { code: 'ETC', name: 'อื่นๆ', rule: 'Imaging Plate ซองกันน้ำลาย อะไหล่ เสื้อตะกั่ว UPS คอมพิวเตอร์ ค่าบูธ และรายการที่ไม่เข้าหมวดอื่น' },
  { code: 'OUTSOURCE', name: 'งานจ้าง', rule: 'CT และ Mobile รายเดือน ค่าอ่านฟิล์ม ค่าตรวจ และคนไข้ชำระเงินเอง' },
];
export const OTHER_GROUP = 'ETC';
export const OUTSOURCE_GROUP = 'OUTSOURCE';
export const NMA_GROUP = {
  code: 'NMA', name: 'โคราช', rule: 'โรงพยาบาลในโคราช รวมทุกหมวดของโรงพยาบาลเหล่านั้น',
};

// รหัสที่ระบบใช้อยู่แล้ว รวมรหัสเดิมจาก Access หมวดที่ผู้ใช้เพิ่มเองห้ามใช้ซ้ำ
const RESERVED_CODES = new Set([...GROUPS.map((g) => g.code), NMA_GROUP.code, 'CR']);
export const isReservedCode = (code) => RESERVED_CODES.has(code.toUpperCase());

const RENT = /เช่า|\brent/i;
const MONTHLY = /(ม\.?ค|ก\.?พ|มี\.?ค|เม\.?ย|พ\.*ค|มิ\.?ย|ก\.?ค|ส\.?ค|ก\.?ย|ต\.?ค|พ\.*ย|ธ\.?ค)\.?\s*\d|ประจำเดือน/;
const MAIN_RENTAL = /PACS|\bDR\b|\bCR\b/i;
// เครื่องอ่านแผ่นฟัน ใช้แยกว่าเช่าคู่กับ PACS หรือเช่าอย่างเดียว
const DENTAL_CR = /CS\s*-?\s*7[26]00/i;

const SALES_COORDINATION = /ประสานงานขาย/;
const READING = /บริการตรวจ\s*ULTRA|จ้างเหมาอ่าน|แพทย์อ่าน|จ้างเอกซเรย์ปอด|อ่านและรายงาน|ค่าตรวจ(?!ห้อง|เช็ค|สอบ)|รักษาพยาบาล|ชำระเงินเอง/;
const SCAN = /^\W*(CT|mobile|MRI|mam+o?gra?|camera|echo|ultrasound|check ?up)\b/i;
// คำว่า MA นับเฉพาะตอนอยู่ต้นข้อความ ไม่ให้สับสนกับหน่วย mA ของเครื่องเอกซเรย์
const SERVICE = /ซ่อม|ซ่อท|บำรุง|บริการ|ตรวจเช็ค|ค่าตรวจสอบ|ตรวจกรม|maint|maiont|repair|service|สอบเทียบ|calibra|^\W*(ค่า\s*)?MA\b|\bPM\b|ค่าแรง|ค่าเดินทาง|ค่าขนส่ง|ย้าย|stand ?by|ค่าติดตั้ง|จ้างติดตั้ง|ค่าเซ็?ท|ค่า\s*set|อัพเกรด|upgrade|แก้ไขระบบ|ค่าเปลี่ยน|เปลี่ยนถ่าน|เครื่องเสีย|จ้างเหมาปรับปรุง|ค่าตรวจห้อง/i;
const PLATE_OR_SLEEVE = /imaging|น้ำลาย/i;
const DRUG = /จ่ายยา|จัดยา|ซองยา|เม็ดยา|ตรวจสอบ.*ยา|RFID|AP-?\s?Med|SE-?\s?Med|CD-?\/?\s?Med|BD-?\s?Med|EL-?\s?Med|autobag|conveyor|dispensing|drug|medicine cabinet|yulim|predx|tablet|cartoning|binding station/i;
const DR_PACS = /PACS|picture arch|\bDR\b|\bCR\b|DRX|careray|sigma|prima|\bFCR\b|DRGEM|detector|แฟลตพาแนล|computed radiography/i;
const CONSUMABLE = /imaging|imaing|\bimai|plate|น้ำลาย|กันน้ำ|sleeve|shealth|ฟิล์ม|film|\bIP\b/i;
const DENTAL = /CS\s*-?\s*\d{4}|(?<!\d)(2100|2200|7000|7200|7600|8000|8100|8200|9000|9300|9600)\s*(SC|C|D)?\b|RVG|ฟัน|ในช่องปาก|นอกช่องปาก|ทันตกรรม|พาโน|pano|rextar|resun|portx|porx|VX-?\s?\d|bite block|ที่กัด|applicator|appicator|dental/i;

// เครื่องฟันที่ยังอยู่ใน DENTAL ส่วนแผ่น ซอง อะไหล่ และของใช้ฟันไปอยู่ ETC
const DENTAL_MACHINE = /(?<!\d)7[26]00(?!\d)|76000|8[012]00|9[0356]00|พาโน|pano|3D|นอกช่องปาก|cone beam|2[12]00|CS\s?220\b|RVG|port|porx|rextar|resun|VX-?\s?\d|ในช่องปาก|7000|6[12]00|5[12]00/i;
const DENTAL_PART = /อะไหล่|ลูกกลิ้ง|roller|เซน?เซอร์|sensor|หัวหลอด|เลเซอร์|laser|บอร์ด|board|battery|แบตเตอ|สาย|cable|adapter|อแดป|สวิต|switch|มอเตอร์|motor|หลอด|tube|รองคาง|remote|รีโมท|dongle|key|ฝาครอบ|holder|ขาตั้ง/i;
const DENTAL_SUPPLY = /imag?ing|imaing|\bimai|plate|เพลท|\bIP\b|น้ำลาย|กันน้ำ|sleeve|shealth/i;
const MAIN_PART = /อะไหล่|battery|แบตเตอรี่/i;

const C_ARM = /c-?arm/i;
// ขายเป็นเครื่อง ไม่ใช่ค่าตรวจรายเดือน ชื่อ CT ตามด้วยชื่อโรงพยาบาลล้วนคือขายเครื่อง
const SCAN_MACHINE = /Medison|Philips Echo|^US |^CT รพ\.[^\s\d]+$|^Mam+o?graphy$|CT มือสอง|^เครื่องเอ็?กซเรย์คอมพิวเตอร์|^U\/S|^เครื่องตรวจอวัยวะ|^ultrasound (?!เดือน|dop)|^เครื่อง ?(ultra|mammo)|แมมโม|^เครื่องเอ็?กซเรย์เต้านม|อัลตร.?าซาวด์/i;
const FEE = /^ค่าตรวจ|^บริการ|อ่าน/;
const OUTSOURCE = /ชำระเงินเอง|^[\s(]*(CT|mobile|echo|camera|check ?up|mam+o?gra?m?|ultrasound|MRI)(?![a-z])|อ่าน(?!และแปลง|แผ่น|รับ|และแปรผลภาพทาง)|ค่าตรวจ|บริการตรวจ|รักษาพยาบาล|เอกซเรย์ปอด/i;
const ACCESSORY = /ตะกั่ว|ตะกัว|กันรังสี|thyroid|UPS|stabilizer|สำรองไฟ|รักษาแรงดัน|คอมพิวเตอร์|computer|server|notebook|nutanix|software|โปรแกรม(?!วิเคราะห์)|ซอฟท์แวร์|จอ(?!รับ)|monitor|จัดเก็บข้อมูล|booth|บูธ|support|fund|toyota|nissan|honda|ทะเบียน|รถ|อะไหล่|remote|column|card\b|sensor|source|motion|inverter|head stop|แผ่นเหล็ก|board|assembly|collimator|battery|แบตเตอรี่|เก้าอี้|solenoid|resistive/i;
const MEDICAL_DEVICE = /EKG|ECG|คลื่นไฟฟ้าหัวใจ|ความดัน|ตู้อบ|อบอุ่นทารก|ดูด|หัวใจ|ออกซิเจน|สัญญาณชีพ|เตียง|ทารก|infusion|defib|กระตุก|CPR|จี้ห้ามเลือด/i;
const XRAY = /เอ็?กซ?เรย์|x-?ray|\bport|shimadzu|samsung|\d+\s*mA\b|MX\d/i;

const clean = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

/** ใบนี้เป็นค่าเช่า PACS หรือ DR หรือ CR หรือไม่ ใช้หาโรงพยาบาลที่เช่าชุดหลัก */
export function isMainRental(description) {
  const text = clean(description);
  return RENT.test(text) && MAIN_RENTAL.test(text);
}

/** รายการที่ไม่เข้าหมวดหลัก แยกเป็น XRAY OUTSOURCE หรือ ETC */
function classifyRemaining(text) {
  if (C_ARM.test(text)) return 'XRAY';
  if (SCAN_MACHINE.test(text) && !FEE.test(text)) return 'XRAY';
  if (OUTSOURCE.test(text)) return OUTSOURCE_GROUP;
  if (MEDICAL_DEVICE.test(text)) return 'XRAY';
  if (XRAY.test(text) && !ACCESSORY.test(text)) return 'XRAY';
  return OTHER_GROUP;
}

/** เครื่องฟันอยู่ DENTAL แผ่น ซอง อะไหล่ และของใช้ฟันอยู่ ETC */
function classifyDentalSale(text) {
  if (DENTAL_SUPPLY.test(text)) return OTHER_GROUP;
  const isPart = DENTAL_PART.test(text) && !/เครื่องเอกซเรย์ฟัน.*\//.test(text) && !/RVG/i.test(text);
  return !isPart && DENTAL_MACHINE.test(text) ? 'DENTAL' : OTHER_GROUP;
}

/** คืนกลุ่มและประเภท RENT หรือ SALE ส่วนกลุ่ม OUTSOURCE ประเภทเป็นค่าว่าง */
export function classifyInvoice(description, hospitalRentsMain = false) {
  const text = clean(description);
  const rent = (group) => ({ group, deal: 'RENT' });
  const sale = (group) => ({ group, deal: 'SALE' });
  const remaining = () => {
    const group = classifyRemaining(text);
    return { group, deal: group === OUTSOURCE_GROUP ? null : 'SALE' };
  };

  if (RENT.test(text)) {
    if (MAIN_RENTAL.test(text)) return rent('DR/PACS');
    if (DENTAL_CR.test(text)) return rent(hospitalRentsMain ? 'DR/PACS' : 'DENTAL');
    if (DRUG.test(text)) return rent('จ่ายยา');
    if (DENTAL.test(text)) return rent('DENTAL');
    if (/เช่าอ่าน/.test(text)) return { group: OUTSOURCE_GROUP, deal: null };
    return rent(C_ARM.test(text) || XRAY.test(text) ? 'XRAY' : OTHER_GROUP);
  }

  const monthly = MONTHLY.test(text);
  if (SALES_COORDINATION.test(text) || READING.test(text)) return remaining();
  if (SCAN.test(text) && (monthly || /\d/.test(text))) return remaining();
  if (SERVICE.test(text) && !PLATE_OR_SLEEVE.test(text)) return sale('SERVICE');
  // เก็บเงินรายเดือนแต่ไม่ได้เขียนว่าเช่า ถือเป็นค่าเช่า
  if (DRUG.test(text)) return monthly ? rent('จ่ายยา') : sale('จ่ายยา');
  if (monthly && /CS\s*-?\s*\d{4}/i.test(text)) {
    return rent(DENTAL_CR.test(text) && hospitalRentsMain ? 'DR/PACS' : 'DENTAL');
  }
  if (DR_PACS.test(text)) return sale(MAIN_PART.test(text) ? OTHER_GROUP : 'DR/PACS');
  if (CONSUMABLE.test(text) && !/ตะกั่ว/.test(text)) return sale(classifyDentalSale(text));
  if (DENTAL.test(text)) return sale(classifyDentalSale(text));
  return remaining();
}

// โรงพยาบาลในโคราชตามสัญญา NMA 01 ถึง NMA 32 รวมชื่ออื่นที่ใช้เรียกแห่งเดียวกัน
const NMA_PLACES = /ขามทะเลสอ|ขามสะแกแสง|(พยาบาล|รพ\.)\s*คง(?![ก-๙])|ครบุรี|จักราช|ชุมพวง|ด่านขุนทด|หลวงพ่อคูณ|บัวลาย|บัวใหญ่|บ้านเหลื่อม|ประทาย|ปักธงชัย|พระทองคำ|ปากช่องนานา|มกุฏคีรีวัน|ลำทะเมนชัย|วังน้ำเขียว|สีดา|สูงเนิน|หนองบุญมาก|ห้วยแถลง|เฉลิมพระเกียรติ\s*นครราชสีมา|เทพรัตน์นครราชสีมา|เทพารักษ์|เมืองยาง|เสิงสาง|แก้งสนามนาง|โชคชัย|โนนสูง|โนนแดง|โนนไทย|สีคิ้ว|ตำบลมะค่า/;

/** ใบของกลุ่มโคราช ใบชุดนี้ยังนับอยู่ในกลุ่มหลักของตัวเองด้วย */
export function isNma({ categoryCode, hospitalName, description, group }) {
  if (categoryCode === 'NMA') return true;
  const name = clean(hospitalName);
  if (/^(โรงพยาบาล|โรงพาบาล|รพ)/.test(name)) return NMA_PLACES.test(name);
  // เครื่องที่ขายผ่านบริษัทลีสซิ่ง ดูชื่อโรงพยาบาลจากรายละเอียดสินค้า
  const text = clean(description);
  return /ลีส|ลีซ/.test(name) && group === 'DR/PACS' && (NMA_PLACES.test(text) || /โคราช/.test(text));
}

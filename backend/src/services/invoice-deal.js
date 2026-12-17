import { GROUPS, NMA_GROUP, OTHER_GROUP, classifyInvoice, isMainRental, isNma } from '../lib/invoice-group.js';

// ค่าจากปุ่มในหน้าเว็บ คู่กับประเภทของใบ ค่าอื่นคือรวมทุกใบ
const DEAL_OF_TAB = { rent: 'RENT', sale: 'SALE', outsource: 'OUTSOURCE' };
export const isDealTab = (tab) => Object.hasOwn(DEAL_OF_TAB, tab ?? '');

// หมวดเดิมของสัญญา ใช้เมื่อสัญญายังไม่มีใบแจ้งหนี้ให้ดูรายละเอียดสินค้า
const GROUP_OF_OLD_CATEGORY = { CR: 'DR/PACS', NMA: 'DR/PACS', DENTAL: 'DENTAL' };

const UNKNOWN = { group: OTHER_GROUP, deal: 'SALE', nma: false };

/** แยกหมวดและเช่าหรือขายของทุกใบ ไม่ขึ้นกับตัวกรอง หมวดของใบจะได้ไม่เปลี่ยนไปมา */
export async function classifyInvoices(db) {
  const [{ rows }, contracts] = await Promise.all([
    db.query(
      `SELECT i.id, i.hospital_id, i.contract_id, h.name AS hospital_name, i.description, i.category_code
         FROM invoices i JOIN hospitals h ON h.id = i.hospital_id`,
    ),
    db.query(
      `SELECT c.id, c.title, c.category_code, h.name AS hospital_name
         FROM contracts c JOIN hospitals h ON h.id = c.hospital_id`,
    ),
  ]);
  const renterNames = [...new Set(rows.filter((r) => isMainRental(r.description)).map((r) => r.hospital_name))];
  // โรงพยาบาลเดียวกันบางแห่งมีทั้งชื่อย่อและชื่อเต็ม จึงเทียบจากต้นชื่อ
  const rentsMain = new Map();
  const byId = new Map();
  const byContract = new Map();
  for (const r of rows) {
    if (!rentsMain.has(r.hospital_id)) {
      rentsMain.set(r.hospital_id, renterNames.some((full) => full.startsWith(r.hospital_name.trim())));
    }
    const auto = classifyInvoice(r.description, rentsMain.get(r.hospital_id));
    const nma = isNma({
      categoryCode: r.category_code, hospitalName: r.hospital_name, description: r.description, group: auto.group,
    });
    const found = { group: auto.group, deal: auto.deal, nma };
    byId.set(r.id, found);
    if (r.contract_id) byContract.set(r.contract_id, [...(byContract.get(r.contract_id) ?? []), found]);
  }
  // สัญญาใช้หมวดของใบแจ้งหนี้ในสัญญา ถ้ายังไม่มีใบให้ดูจากชื่อสัญญา แล้วจึงดูหมวดเดิม
  for (const c of contracts.rows) {
    if (byContract.has(c.id)) continue;
    const fromTitle = classifyInvoice(`เช่า ${c.title ?? ''}`).group;
    const nma = isNma({ categoryCode: c.category_code, hospitalName: c.hospital_name, description: c.title });
    const group = fromTitle !== OTHER_GROUP ? fromTitle : GROUP_OF_OLD_CATEGORY[c.category_code] ?? OTHER_GROUP;
    byContract.set(c.id, [{ group, deal: null, nma }]);
  }
  // โคราช งานจ้าง และอื่นๆ อยู่ท้ายรายการตามลำดับนี้
  const tail = [NMA_GROUP, ...['OUTSOURCE', OTHER_GROUP].map((code) => GROUPS.find((g) => g.code === code))];
  const groups = [...GROUPS.filter((g) => !tail.includes(g)), ...tail];
  return { byId, byContract, groups };
}

// ตัวเลือกหมวดเดียว คือชื่อหมวด หรือ NOT: ตามด้วยชื่อหมวด คือทุกหมวดยกเว้นหมวดนั้น
function singleMatcher(category) {
  const except = category.startsWith('NOT:');
  const code = except ? category.slice(4) : category;
  const inGroup = (x) => (code === NMA_GROUP.code ? x.nma : x.group === code);
  return except ? (x) => !inGroup(x) : inGroup;
}

// หมวดที่ติ๊กเลือกส่งมาเป็นรายการ JSON ใบต้องอยู่ในหมวดที่เลือก
// โคราชกรองแยก NMA คือเฉพาะโคราช NOT:NMA คือไม่รวมโคราช
function listMatcher(codes) {
  const isNmaCode = (c) => c.replace(/^NOT:/, '') === NMA_GROUP.code;
  const nmaRules = codes.filter(isNmaCode).map(singleMatcher);
  const groups = new Set(codes.filter((c) => !isNmaCode(c)));
  return (x) => groups.has(x.group) && nmaRules.every((rule) => rule(x));
}

function categoryMatcher(category) {
  if (!category) return () => true;
  if (category.startsWith('[')) {
    try {
      const codes = JSON.parse(category);
      if (Array.isArray(codes)) return listMatcher(codes.map(String));
    } catch {
      // ไม่ใช่รายการ ใช้แบบหมวดเดียว
    }
  }
  return singleMatcher(category);
}

/** รหัสใบและรหัสสัญญาตามหมวดและปุ่มเช่า ขาย งานจ้าง ที่เลือก ไม่ได้เลือกอะไรคืนค่าว่าง คือไม่ต้องกรอง */
export function idFilters({ byId, byContract }, { tab, category } = {}) {
  const deal = isDealTab(tab) ? DEAL_OF_TAB[tab] : undefined;
  const matches = categoryMatcher(category);
  return {
    deal,
    invoiceIds: deal || category
      ? [...byId].filter(([, x]) => (!deal || (x.deal ?? 'OUTSOURCE') === deal) && matches(x)).map(([id]) => id)
      : null,
    contractIds: category
      ? [...byContract].filter(([, list]) => list.some(matches)).map(([id]) => id)
      : null,
  };
}

/** หมวด เช่าหรือขาย และโคราช ของใบเดียว ส่งให้หน้าเว็บแสดง */
export function groupOf({ byId }, invoiceId) {
  const { group, deal, nma } = byId.get(invoiceId) ?? UNKNOWN;
  return { groupCode: group, deal, isNma: nma };
}

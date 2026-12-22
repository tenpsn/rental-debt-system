import { GROUPS, NMA_GROUP, OTHER_GROUP, OUTSOURCE_GROUP, classifyInvoice, isNma } from '../lib/invoice-group.js';

// ค่าจากปุ่มในหน้าเว็บ คู่กับประเภทของใบ ค่าอื่นคือรวมทุกใบ
const DEAL_OF_TAB = { rent: 'RENT', sale: 'SALE', outsource: 'OUTSOURCE' };
export const isDealTab = (tab) => Object.hasOwn(DEAL_OF_TAB, tab ?? '');

const UNKNOWN = { group: OTHER_GROUP, deal: 'SALE', nma: false };

// สัญญาประเภทนี้เป็นการขาย สัญญาจ้างเป็นงานจ้าง ประเภทอื่นเป็นการเช่า
export const SALE_CONTRACT_TYPES = ['SALE', 'PURCHASE_ORDER'];
export const HIRE_CONTRACT_TYPE = 'HIRE';

/** แยกหมวดและเช่าหรือขายของทุกใบ ไม่ขึ้นกับตัวกรอง หมวดของใบจะได้ไม่เปลี่ยนไปมา */
export async function classifyInvoices(db) {
  const [{ rows }, contracts, saved] = await Promise.all([
    db.query(
      `SELECT i.id, i.hospital_id, i.contract_id, h.name AS hospital_name, h.is_nma, i.description,
              i.import_batch, i.group_code, c.contract_type
         FROM invoices i JOIN hospitals h ON h.id = i.hospital_id
         LEFT JOIN contracts c ON c.id = i.contract_id`,
    ),
    db.query(
      `SELECT c.id, c.title, c.group_code, h.name AS hospital_name, h.is_nma
         FROM contracts c JOIN hospitals h ON h.id = c.hospital_id`,
    ),
    db.query('SELECT code, name, rule, is_system FROM product_groups ORDER BY sort_order, created_at'),
  ]);
  // หมวดหมู่สินค้าที่เลือกในหน้าสัญญา
  const pickedGroup = new Map(contracts.rows.filter((c) => c.group_code).map((c) => [c.id, c.group_code]));
  const byId = new Map();
  const byContract = new Map();
  // ใบที่สร้างในเว็บใช้หมวดที่เลือกไว้ ใบจาก Access ใช้กฎอ่านข้อความแบบเดิม
  const webInvoiceGroup = (r) => {
    if (r.import_batch) return null;
    // หมวดใช้หมวดของสัญญาก่อน แล้วจึงใช้หมวดที่เลือกในใบ
    // ใบเก่าที่ยังไม่มีหมวดทั้งสองแบบ อ่านจากข้อความในใบแทน
    const group = pickedGroup.get(r.contract_id) ?? r.group_code ?? classifyInvoice(r.description).group;
    // ใบที่ผูกสัญญา เช่าขายหรืองานจ้างดูจากประเภทเอกสาร ใบที่ไม่ผูกดูจากข้อความ
    if (group === OUTSOURCE_GROUP || r.contract_type === HIRE_CONTRACT_TYPE) return { group, deal: null };
    if (r.contract_id) return { group, deal: SALE_CONTRACT_TYPES.includes(r.contract_type) ? 'SALE' : 'RENT' };
    return { group, deal: classifyInvoice(r.description).deal ?? 'SALE' };
  };
  for (const r of rows) {
    const auto = webInvoiceGroup(r) ?? classifyInvoice(r.description);
    const nma = isNma({ isNmaHospital: r.is_nma, hospitalName: r.hospital_name, description: r.description, group: auto.group });
    const found = { group: auto.group, deal: auto.deal, nma };
    byId.set(r.id, found);
    if (r.contract_id) byContract.set(r.contract_id, [...(byContract.get(r.contract_id) ?? []), found]);
  }
  // สัญญาที่เลือกหมวดไว้ใช้หมวดนั้น ที่ยังไม่เลือกใช้หมวดของใบแจ้งหนี้ในสัญญา
  // ถ้ายังไม่มีใบให้ดูชื่อสัญญา
  for (const c of contracts.rows) {
    if (c.group_code) {
      const nma = isNma({ isNmaHospital: c.is_nma, hospitalName: c.hospital_name, description: c.title, group: c.group_code });
      byContract.set(c.id, [{ group: c.group_code, deal: null, nma }]);
      continue;
    }
    if (byContract.has(c.id)) continue;
    const fromTitle = classifyInvoice(`เช่า ${c.title ?? ''}`).group;
    const nma = isNma({ isNmaHospital: c.is_nma, hospitalName: c.hospital_name, description: c.title });
    byContract.set(c.id, [{ group: fromTitle, deal: null, nma }]);
  }
  return { byId, byContract, groups: groupList(saved.rows) };
}

/** ชื่อและคำอธิบายหมวดที่แก้ไว้ในหน้าหมวดหมู่สินค้า ถ้ายังไม่มีในฐานข้อมูลใช้ค่าตั้งต้นในโค้ด */
function groupList(saved) {
  if (saved.length) return saved.map((g) => ({ code: g.code, name: g.name, rule: g.rule, isSystem: g.is_system }));
  // โคราช งานจ้าง และอื่นๆ อยู่ท้ายรายการตามลำดับนี้
  const tail = [NMA_GROUP, ...['OUTSOURCE', OTHER_GROUP].map((code) => GROUPS.find((g) => g.code === code))];
  return [...GROUPS.filter((g) => !tail.includes(g)), ...tail].map((g) => ({ ...g, isSystem: true }));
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

/** หมวดที่พบมากที่สุดของสัญญา ใช้เติมช่องหมวดหมู่ในหน้าแก้ไขสัญญาที่ยังไม่เคยเลือก */
export function contractGroupOf({ byContract }, contractId) {
  const counts = new Map();
  for (const { group } of byContract.get(contractId) ?? []) counts.set(group, (counts.get(group) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** หมวด เช่าหรือขาย และโคราช ของใบเดียว ส่งให้หน้าเว็บแสดง */
export function groupOf({ byId }, invoiceId) {
  const { group, deal, nma } = byId.get(invoiceId) ?? UNKNOWN;
  return { groupCode: group, deal, isNma: nma };
}

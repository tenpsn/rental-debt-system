import { Router } from 'express';
import { z } from 'zod';
import { listAttachments, mapCreditNote } from '../lib/detail-rows.js';
import { asyncHandler, ApiError } from '../lib/errors.js';
import { nonNegativeMoney, parse, pastDate, positiveMoney } from '../lib/validate.js';
import { assertRepAccess, authorize } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { Filters, listOrder, paginate } from '../lib/query.js';
import { round2, round4 } from '../lib/numbers.js';
import { classifyInvoices, groupOf, idFilters } from '../services/invoice-deal.js';
import { assertNoActiveReceipt, assertPickableGroup } from '../lib/checks.js';
import { lockInvoices } from '../lib/locks.js';
import {
  insertItems, itemsLog, itemsSchema, itemsText, itemsTotal, listItems, replaceItems,
} from '../lib/items.js';

// ผู้ใช้พิมพ์เลขที่ใบแจ้งหนี้เอง ห้ามซ้ำกับใบอื่น
const invoiceNoSchema = z.string({ error: 'กรุณากรอกเลขที่ใบแจ้งหนี้' }).trim()
  .min(1, 'กรุณากรอกเลขที่ใบแจ้งหนี้').max(60, 'เลขที่ใบแจ้งหนี้ยาวเกินไป');

// ยอดที่รับชำระแล้วของใบ นับเฉพาะเช็คที่ยังใช้ได้ รวมเงินโอนและเงินสด
// ref คือคอลัมน์หรือพารามิเตอร์รหัสใบแจ้งหนี้ มาจากโค้ดเท่านั้น
const receivedSql = (ref) => `(SELECT COALESCE(SUM(a.amount), 0) FROM cheque_allocations a JOIN cheques ch ON ch.id = a.cheque_id
      WHERE a.invoice_id = ${ref} AND ch.status NOT IN ('BOUNCED', 'RETURNED', 'CANCELLED'))
    + (SELECT COALESCE(SUM(p.amount), 0) FROM invoice_payments p WHERE p.invoice_id = ${ref})`;

// งวดหนึ่งมีใบแจ้งหนี้ที่ยังไม่ยกเลิกได้ใบเดียว ไม่นับใบที่กำลังแก้อยู่
async function assertPeriodFree(client, periodId, exceptInvoiceId = null) {
  const exist = await client.query(
    `SELECT invoice_no FROM invoices WHERE period_id = $1 AND status <> 'CANCELLED' AND id IS DISTINCT FROM $2::uuid`,
    [periodId, exceptInvoiceId],
  );
  if (exist.rowCount) throw ApiError.conflict(`งวดนี้มีใบแจ้งหนี้แล้ว (${exist.rows[0].invoice_no})`);
}

const pickedGroupSchema = z.string().max(40).optional().nullable().transform((v) => (v === '' ? null : v));

// ใบที่สร้างในเว็บต้องมีหมวด ถ้าผูกสัญญาที่มีหมวดแล้วใช้หมวดของสัญญา
async function assertInvoiceGroup(client, pickedGroup, contractGroup) {
  if (contractGroup) return;
  if (!pickedGroup) throw ApiError.badRequest('กรุณาเลือกหมวดหมู่สินค้า');
  await assertPickableGroup(client, pickedGroup);
}

const createSchema = z.object({
  contractId: z.string().uuid().optional().nullable(),
  hospitalId: z.string().uuid().optional().nullable(),
  periodId: z.string().uuid().optional().nullable(),
  invoiceNo: invoiceNoSchema,
  issueDate: pastDate('วันที่ใบแจ้งหนี้').optional().nullable(),
  amount: nonNegativeMoney.optional().nullable(),
  totalAmount: nonNegativeMoney.optional().nullable(),
  vatRate: z.number().min(0).max(100).optional().nullable(),
  whtRate: z.number().min(0).max(100).optional().nullable(),
  usageQty: z.number().nonnegative().max(10_000_000).optional().nullable(),
  description: z.string().max(2000).optional().nullable(),
  periodLabel: z.string().max(60).optional().nullable(),
  sellerId: z.string().uuid().optional().nullable(),
  paymentTermDays: z.number().int().min(0).max(365).optional().nullable(),
  note: z.string().optional().nullable(),
  // หมวดหมู่สินค้า ต้องเลือกเมื่อไม่มีสัญญา หรือสัญญายังไม่มีหมวด
  pickedGroup: pickedGroupSchema,
  // รายการสินค้า ถ้าส่งมา ระบบสรุปเป็นรายละเอียดของใบให้เอง
  // ถ้ารายการมีราคา ยอดของใบคือผลรวมของรายการ
  items: itemsSchema.optional(),
  priceIncludesVat: z.boolean().default(false),
  // ข้อมูลที่ Access มีเป็นข้อความ เก็บไว้ตามที่พิมพ์
  contractName: z.string().max(500).optional().nullable(),
  sellerName: z.string().max(200).optional().nullable(),
  statusText: z.string().max(1000).optional().nullable(),
  whtFlag: z.boolean().optional().nullable(),
});

const updateSchema = z.object({
  note: z.string().optional().nullable(),
  usageQty: z.number().nonnegative().max(10_000_000).optional(),
  issueDate: pastDate('วันที่ใบแจ้งหนี้').optional().nullable(),
  contractName: z.string().max(500).optional().nullable(),
  sellerName: z.string().max(200).optional().nullable(),
  statusText: z.string().max(1000).optional().nullable(),
  whtFlag: z.boolean().optional(),
  invoiceNo: invoiceNoSchema.optional(),
  hospitalId: z.string().uuid().optional(),
  description: z.string().max(2000).optional().nullable(),
  periodLabel: z.string().max(60).optional().nullable(),
  sellerId: z.string().uuid().optional().nullable(),
  paymentTermDays: z.number().int().min(0).max(365).optional().nullable(),
  amount: nonNegativeMoney.optional(),
  totalAmount: nonNegativeMoney.optional(),
  vatRate: z.number().min(0).max(100).optional(),
  whtRate: z.number().min(0).max(100).optional(),
  pickedGroup: pickedGroupSchema,
  // ส่งมาเมื่อไรแทนที่รายการเดิมทั้งหมด
  items: itemsSchema.optional(),
  priceIncludesVat: z.boolean().optional(),
  // ผูกหรือย้ายไปสัญญาอื่นภายหลัง ส่ง null เพื่อถอดออกจากสัญญา
  contractId: z.string().uuid().optional().nullable(),
  periodId: z.string().uuid().optional().nullable(),
});

// ยกเลิกใบ ออกใบลดหนี้และใบใหม่แทนได้ในครั้งเดียว ไม่ส่งอะไรมาคือยกเลิกอย่างเดียว
const cancelInvoiceSchema = z.object({
  creditNote: z.object({
    creditNoteNo: z.string({ error: 'กรุณากรอกเลขที่ใบลดหนี้' }).trim()
      .min(1, 'กรุณากรอกเลขที่ใบลดหนี้').max(60, 'เลขที่ใบลดหนี้ยาวเกินไป'),
    issueDate: pastDate('วันที่ใบลดหนี้'),
    reason: z.string({ error: 'กรุณากรอกเหตุผลที่ลดหนี้' }).trim().min(1, 'กรุณากรอกเหตุผลที่ลดหนี้').max(1000),
    totalAmount: positiveMoney,
  }).optional().nullable(),
  newInvoices: z.array(z.object({
    invoiceNo: invoiceNoSchema,
    issueDate: pastDate('วันที่ใบแจ้งหนี้ใบใหม่'),
    totalAmount: positiveMoney,
  })).max(4, 'ออกใบใหม่ได้ไม่เกิน 4 ใบ').default([]),
});

const deliverySchema = z.object({
  deliveredOn: pastDate('วันที่ส่ง'),
  method: z.enum(['COURIER_TO_REP', 'COURIER_TO_HOSPITAL', 'HAND_TO_REP', 'HAND_TO_HOSPITAL', 'EMAIL', 'POST']),
  status: z.enum(['IN_TRANSIT', 'DELIVERED', 'ACKNOWLEDGED', 'RETURNED']).default('DELIVERED'),
  recipientType: z.enum(['REP', 'HOSPITAL', 'OTHER']).default('REP'),
  recipientName: z.string().optional().nullable(),
  courierName: z.string().optional().nullable(),
  trackingNo: z.string().optional().nullable(),
  note: z.string().optional().nullable(),
});

const mapInvoice = (v) => ({
  id: v.id,
  invoiceNo: v.invoice_no,
  hospitalId: v.hospital_id,
  hospitalName: v.hospital_name,
  hospitalCode: v.hospital_code,
  contractId: v.contract_id,
  // หมวดที่เลือกในใบ และหมวดของสัญญาที่ผูกอยู่ ใช้ตัดสินว่าแสดงช่องหมวดหรือไม่
  pickedGroup: v.group_code ?? null,
  contractGroup: v.contract_group ?? null,
  // ใบที่นำเข้าจาก Access ไม่ต้องเลือกหมวด
  fromAccess: Boolean(v.import_batch),
  contractNo: v.contract_no,
  periodId: v.period_id,
  periodNo: v.period_no,
  periodStart: v.period_start,
  periodEnd: v.period_end,
  issueDate: v.issue_date,
  dueDate: v.due_date,
  amount: v.amount,
  vatAmount: v.vat_amount,
  totalAmount: v.total_amount,
  usageQty: v.usage_qty,
  pricingMode: v.pricing_mode,
  status: v.status,
  paymentState: v.payment_state,
  outstandingAmount: v.outstanding_amount,
  // ยอดที่ลดหนี้แล้ว รวม VAT
  creditTotal: v.credit_total,
  unallocatedAmount: v.unallocated_amount,
  chequeReceivedAmount: v.cheque_received_amount,
  // ยอดที่ได้รับจริงแล้ว นับเช็คที่เงินเข้าแล้ว เงินโอน เงินสด และหัก ณ ที่จ่าย
  clearedAmount: v.cleared_amount,
  daysOverdue: Number(v.days_overdue || 0),
  hospitalReceivedOn: v.hospital_received_on,
  deliveryStage: v.delivery_stage,
  attachmentCount: Number(v.attachment_count || 0),
  repId: v.rep_id,
  repName: v.rep_name,
  note: v.note,
  description: v.description,
  periodLabel: v.period_label,
  sellerId: v.seller_id,
  sellerName: v.seller_name,
  vatRate: v.vat_rate,
  whtRate: Number(v.wht_rate || 0),
  whtAmount: Number(v.wht_amount || 0),
  contractTitle: v.contract_title,
  whtFlag: !!v.wht_flag,
  contractNameText: v.contract_name_text,
  statusText: v.status_text,
  paymentTermDays: v.payment_term_days,
});

const mapRelated = (r) => ({ id: r.id, invoiceNo: r.invoice_no, totalAmount: r.total_amount, status: r.status });

// คำนวณยอดก่อน VAT VAT และยอดรวม ถ้ากรอกยอดรวมมา จะถอด VAT ออกให้ยอดรวมตรงตามที่กรอก
function computeMoney({ amount, totalAmount, vatRate, whtRate }) {
  let net;
  let vat;
  let total;
  // ยอดก่อน VAT และ VAT ใช้ทศนิยม 4 ตำแหน่งเหมือน Access ยอดรวมใช้ 2 ตำแหน่ง
  // VAT คิดจากยอดรวมลบยอดก่อน VAT สองยอดนี้บวกกันจึงเท่ายอดรวมพอดีเสมอ
  if (totalAmount !== undefined && totalAmount !== null && (amount === undefined || amount === null)) {
    total = round2(totalAmount);
    net = round4((total * 100) / (100 + vatRate));
  } else {
    net = round4(amount);
    // สูตรเดียวกับหน้าจอ ยอดรวมจะได้ปัดเศษตรงกัน
    total = Math.round(net * (100 + vatRate)) / 100;
  }
  vat = round4(total - net);
  const wht = round2((net * (whtRate || 0)) / 100);
  return { amount: net, vat, total, wht };
}

// ยอดของสัญญาจ่ายตามใช้ ถ้าราคารวม VAT ให้คูณจากราคารวม ยอดรวมจะตรงกับราคาที่ตกลงกัน
function usageMoney(qty, { unitPrice, contractVatRate, includesVat }) {
  if (!includesVat) return { amount: round2(qty * Number(unitPrice)), totalAmount: null };
  const grossPrice = round2((Number(unitPrice) * (100 + Number(contractVatRate))) / 100);
  return { amount: null, totalAmount: round2(qty * grossPrice) };
}

// คำนวณวันครบกำหนดจากวันที่โรงพยาบาลได้รับครั้งแรก บวกเครดิตเทอม
// การส่งให้ผู้แทนไม่นับ เครดิตเทอมใช้ของสัญญาก่อน ถ้าไม่มีใช้ของใบ ถ้าไม่ได้กรอกใช้ 30 วัน
async function syncDueDate(client, invoiceId) {
  await client.query(
    `UPDATE invoices i SET due_date = (
        SELECT MIN(d.delivered_on) FROM invoice_deliveries d
         WHERE d.invoice_id = i.id AND d.status IN ('DELIVERED', 'ACKNOWLEDGED')
           AND d.recipient_type = 'HOSPITAL'
      ) + COALESCE((SELECT c.payment_term_days FROM contracts c WHERE c.id = i.contract_id), i.payment_term_days, 30)
      WHERE i.id = $1`,
    [invoiceId],
  );
}

// ออกใบจากสัญญาโดยไม่ได้ส่งรายการและยอดมา ใช้รายการพร้อมราคาของสัญญา
async function contractItems(client, contract, b) {
  if (!contract || b.items?.length || (b.amount ?? b.totalAmount ?? b.usageQty ?? null) !== null) return null;
  if (contract.pricing_mode !== 'FIXED') return null;
  const items = await listItems(client, 'contract', contract.id);
  return itemsTotal(items) === null ? null : items;
}

// แก้ใบที่มีราคาแยกรายการ ยอดของใบคือผลรวมของรายการ ถ้ายอดไม่เปลี่ยนจะไม่แตะช่องเงินเลย
// จึงแก้ชื่อหรือรุ่นของใบที่รับชำระแล้วได้
function applyItemPrices(b, inv, oldItems, set) {
  const hadPrices = itemsTotal(oldItems) !== null;
  const total = itemsTotal(b.items ?? oldItems);
  if (hadPrices && b.items === undefined && [b.amount, b.totalAmount, b.usageQty].some((v) => v !== undefined)) {
    throw ApiError.badRequest('ใบนี้มีราคาแยกรายการ ให้แก้ราคาที่รายการ');
  }
  if (total === null) {
    if (hadPrices) throw ApiError.badRequest('กรุณาใส่ราคาอย่างน้อย 1 รายการ');
    return;
  }
  if (b.items === undefined && b.vatRate === undefined && b.priceIncludesVat === undefined) return;
  const includesVat = b.priceIncludesVat ?? inv.item_price_includes_vat;
  const oldRate = Number(inv.vat_rate ?? inv.contract_vat_rate ?? 7);
  const vatRate = b.vatRate ?? oldRate;
  const typed = includesVat ? { totalAmount: total } : { amount: total };
  const money = computeMoney({ ...typed, vatRate });
  for (const key of ['amount', 'totalAmount', 'usageQty']) delete b[key];
  const same = vatRate === oldRate && money.total === Number(inv.total_amount) && Math.abs(money.amount - Number(inv.amount)) < 0.005;
  if (same) delete b.vatRate;
  else Object.assign(b, typed);
  set('price_includes_vat', includesVat);
}

// สร้างใบแจ้งหนี้ 1 ใบ ใช้ทั้งการออกทีละใบและการบันทึกหลายใบพร้อมกัน
// replacesId คือใบเดิมที่ใบนี้ออกแทน ใช้งวดเดียวกับใบเดิมได้
async function createInvoice(client, b, userId, replacesId = null) {
  let contract = null;
  if (b.contractId) {
    // ล็อกสัญญาไว้ กันมีคนยกเลิกหรือแก้สัญญาระหว่างออกใบ
    const { rows } = await client.query('SELECT * FROM contracts WHERE id = $1 FOR SHARE', [b.contractId]);
    contract = rows[0];
    if (!contract) throw ApiError.notFound('ไม่พบสัญญา');
    if (contract.status === 'CANCELLED') throw ApiError.conflict('สัญญานี้ถูกยกเลิกแล้ว ออกใบแจ้งหนี้ไม่ได้');
    if (b.hospitalId && contract.hospital_id && b.hospitalId !== contract.hospital_id) {
      throw ApiError.badRequest('สัญญาที่เลือกเป็นของลูกค้ารายอื่น');
    }
  }
  const hospitalId = contract?.hospital_id ?? b.hospitalId;
  if (!hospitalId) throw ApiError.badRequest('กรุณาเลือกลูกค้า');
  if (!contract?.hospital_id) {
    const h = await client.query('SELECT 1 FROM hospitals WHERE id = $1', [hospitalId]);
    if (!h.rowCount) throw ApiError.notFound('ไม่พบลูกค้า');
  }
  if (!contract && b.periodId) throw ApiError.badRequest('ต้องเลือกสัญญาก่อนจึงจะเลือกงวดได้');

  let period = null;
  if (b.periodId) {
    const pr = await client.query('SELECT * FROM contract_periods WHERE id = $1 AND contract_id = $2', [
      b.periodId,
      b.contractId,
    ]);
    period = pr.rows[0];
    if (!period) throw ApiError.badRequest('ไม่พบงวดในสัญญานี้');
    if (!replacesId) await assertPeriodFree(client, b.periodId);
  }

  const vatRate = b.vatRate ?? (contract ? Number(contract.vat_rate) : 7);
  const fromContract = await contractItems(client, contract, b);
  const items = fromContract ?? b.items;
  const includesVat = fromContract ? contract.price_includes_vat : b.priceIncludesVat;
  const itemTotal = itemsTotal(items);
  let amount = b.amount;
  let totalAmount = b.totalAmount;
  if (itemTotal !== null) {
    amount = includesVat ? null : itemTotal;
    totalAmount = includesVat ? itemTotal : null;
  }
  const hasTotal = totalAmount !== undefined && totalAmount !== null;
  if ((amount === undefined || amount === null) && !hasTotal) {
    if (contract?.pricing_mode === 'PAY_PER_USE') {
      if (b.usageQty === undefined || b.usageQty === null) {
        throw ApiError.badRequest('สัญญาแบบจ่ายตามใช้ต้องระบุจำนวนหน่วยหรือยอดเงิน');
      }
      ({ amount, totalAmount } = usageMoney(b.usageQty, {
        unitPrice: contract.unit_price, contractVatRate: contract.vat_rate, includesVat: contract.price_includes_vat,
      }));
    } else {
      amount = period?.expected_amount ?? contract?.period_amount ?? null;
    }
    if ((amount ?? totalAmount ?? null) === null) throw ApiError.badRequest('กรุณากรอกยอดเงิน');
  }
  // ถ้าไม่ได้ส่งอัตราหัก ณ ที่จ่ายมา ใช้ของสัญญา
  const whtRate = b.whtRate ?? Number(contract?.wht_rate ?? 0);
  const money = computeMoney({ amount, totalAmount, vatRate, whtRate });
  if (!(money.total > 0)) throw ApiError.badRequest('ยอดใบแจ้งหนี้ต้องมากกว่า 0');

  const whtFlag = b.whtFlag ?? whtRate > 0;
  await assertInvoiceGroup(client, b.pickedGroup, contract?.group_code);

  // ยังไม่มีวันครบกำหนดจนกว่าโรงพยาบาลจะได้รับใบแจ้งหนี้
  const ins = await client.query(
    `INSERT INTO invoices (invoice_no, hospital_id, contract_id, period_id, issue_date, due_date,
                           amount, vat_amount, total_amount, usage_qty, status, note, created_by,
                           description, period_label, seller_id, vat_rate, wht_rate, wht_amount,
                           payment_term_days, wht_flag, contract_name, seller_name, status_text, group_code, price_includes_vat,
                           replaces_invoice_id)
     VALUES ($1,$2,$3,$4,$5,NULL,$6,$7,$8,$9,'ISSUED',$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25) RETURNING *`,
    [b.invoiceNo, hospitalId, contract?.id ?? null, b.periodId || null, b.issueDate ?? null,
     money.amount, money.vat, money.total, b.usageQty ?? null, b.note ?? null, userId,
     items?.length ? itemsText(items) : b.description ?? null, b.periodLabel ?? null, b.sellerId ?? null, vatRate,
     whtRate, money.wht, contract ? null : (b.paymentTermDays ?? null),
     whtFlag, b.contractName ?? null, b.sellerName ?? null, b.statusText ?? null,
     contract?.group_code ? null : b.pickedGroup, itemTotal !== null && includesVat, replacesId],
  );
  await insertItems(client, 'invoice', ins.rows[0].id, items);
  return ins.rows[0];
}

// ออกใบลดหนี้ของใบ inv ลดได้ไม่เกินยอดที่ยังเหลือ คืนยอดของใบหลังลดหนี้
async function createCreditNote(client, inv, b, userId) {
  const remaining = round2(Number(inv.total_amount) - Number(inv.credit_total));
  const remainingNet = round4(Number(inv.amount) - Number(inv.credit_net));
  if (b.totalAmount > remaining) {
    throw ApiError.badRequest(`ยอดลดหนี้เกินยอดของใบแจ้งหนี้ (ลดได้ไม่เกิน ${remaining.toLocaleString('th-TH')} บาท)`);
  }
  const left = round2(remaining - b.totalAmount);
  // แบ่งยอดก่อน VAT ตามสัดส่วนของใบเดิม ลดเต็มยอดจะตรงกับใบเดิมพอดี
  const net = left === 0 ? remainingNet : round4((remainingNet * b.totalAmount) / remaining);
  await client.query(
    `INSERT INTO credit_notes (credit_note_no, invoice_id, issue_date, reason, amount, vat_amount, total_amount, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [b.creditNoteNo, inv.id, b.issueDate, b.reason, net, round4(b.totalAmount - net), b.totalAmount, userId],
  ).catch((err) => {
    if (err?.code === '23505') throw ApiError.conflict(`เลขที่ใบลดหนี้ ${b.creditNoteNo} มีอยู่แล้ว`);
    throw err;
  });
  // หัก ณ ที่จ่ายลดตามสัดส่วนของยอดที่เหลือ ใบที่ถูกยกเลิกคงยอดเดิมไว้
  await client.query(
    'UPDATE invoices SET credit_total = credit_total + $2, credit_net = credit_net + $3, wht_amount = $4 WHERE id = $1',
    [inv.id, b.totalAmount, net, left === 0 ? inv.wht_amount : round2((Number(inv.wht_amount) * left) / remaining)],
  );
  return { creditNoteNo: b.creditNoteNo, left };
}

// ออกใบใหม่แทนใบเดิม ข้อมูลลูกค้า สัญญา งวด และรายการใช้ของใบเดิม
async function createReplacements(client, inv, list, { groupCode, userId }) {
  const items = await listItems(client, 'invoice', inv.id);
  const created = [];
  for (const [index, n] of list.entries()) {
    // ราคาแยกรายการใช้ต่อได้เฉพาะเมื่อออกใบเดียวยอดเท่าเดิม ถ้ายอดเปลี่ยนให้เหลือแค่ชื่อรายการ
    const sameTotal = list.length === 1 && n.totalAmount === Number(inv.total_amount);
    try {
      created.push(await createInvoice(client, {
        ...n,
        contractId: inv.contract_id,
        hospitalId: inv.hospital_id,
        periodId: inv.period_id,
        vatRate: inv.vat_rate === null ? null : Number(inv.vat_rate),
        whtRate: Number(inv.wht_rate || 0),
        whtFlag: inv.wht_flag,
        usageQty: sameTotal ? inv.usage_qty : null,
        description: inv.description,
        periodLabel: inv.period_label,
        sellerId: inv.seller_id,
        paymentTermDays: inv.payment_term_days,
        contractName: inv.contract_name,
        sellerName: inv.seller_name,
        pickedGroup: inv.group_code ?? groupCode,
        items: sameTotal ? items : items.map((e) => ({ ...e, unitPrice: null })),
        priceIncludesVat: inv.price_includes_vat,
      }, userId, inv.id));
    } catch (err) {
      throw rowError(err, index, n.invoiceNo, 'ใบใหม่ใบที่');
    }
  }
  return created;
}

// ผูกใบแจ้งหนี้เข้ากับสัญญาและงวด หรือย้าย หรือถอดออก คืนค่าว่ามีการเปลี่ยนหรือไม่
// สัญญาต้องเป็นของลูกค้าเดียวกัน งวดต้องยังไม่มีใบแจ้งหนี้ใบอื่น
async function applyContractLink(client, inv, b, set) {
  if (b.contractId === undefined && b.periodId === undefined) return false;
  const contractId = b.contractId !== undefined ? b.contractId : inv.contract_id;
  // เปลี่ยนสัญญาแล้วงวดเดิมใช้ไม่ได้ ถ้าไม่ได้ระบุงวดใหม่ให้ล้างออก
  let periodId = b.periodId !== undefined ? b.periodId : contractId === inv.contract_id ? inv.period_id : null;
  if (!contractId) periodId = null;
  if (contractId === inv.contract_id && periodId === inv.period_id) return false;

  if (contractId && contractId !== inv.contract_id) {
    const { rows } = await client.query('SELECT hospital_id, status FROM contracts WHERE id = $1 FOR SHARE', [contractId]);
    const contract = rows[0];
    if (!contract) throw ApiError.notFound('ไม่พบสัญญา');
    if (contract.status === 'CANCELLED') throw ApiError.conflict('สัญญานี้ถูกยกเลิกแล้ว ผูกใบแจ้งหนี้ไม่ได้');
    const hospitalId = b.hospitalId ?? inv.hospital_id;
    if (contract.hospital_id && contract.hospital_id !== hospitalId) {
      throw ApiError.badRequest('สัญญาที่เลือกเป็นของลูกค้ารายอื่น');
    }
  }
  if (periodId) {
    const pr = await client.query('SELECT 1 FROM contract_periods WHERE id = $1 AND contract_id = $2', [periodId, contractId]);
    if (!pr.rowCount) throw ApiError.badRequest('ไม่พบงวดในสัญญานี้');
    await assertPeriodFree(client, periodId, inv.id);
  }
  set('contract_id', contractId);
  set('period_id', periodId);
  return true;
}

// แปลงข้อผิดพลาดของแถวใดแถวหนึ่ง ให้บอกว่าเป็นแถวที่เท่าไร
function rowError(err, index, invoiceNo, label = 'แถวที่') {
  const prefix = `${label} ${index + 1}: `;
  if (err instanceof ApiError) return new ApiError(err.status, err.code, prefix + err.message, err.details);
  if (err?.constraint === 'uq_invoice_single_period') return ApiError.conflict(`${prefix}งวดนี้ออกใบแจ้งหนี้ไปแล้ว`);
  if (err?.code === '23505') return ApiError.conflict(`${prefix}เลขที่ใบแจ้งหนี้ ${invoiceNo || ''} มีอยู่แล้ว`);
  if (err?.code === '23503') return ApiError.badRequest(`${prefix}ข้อมูลที่อ้างถึงไม่มีอยู่ในระบบ`);
  return err;
}

// คอลัมน์ที่หน้ารายการกดเรียงได้ ชื่อในคำขอคู่กับคอลัมน์จริง
const SORT_COLUMNS = {
  issueDate: 'v.issue_date',
  dueDate: 'v.due_date',
  totalAmount: 'v.total_amount',
  // ใบที่ยกเลิกไม่นับเป็นหนี้ ให้อยู่ท้ายเสมอ
  outstandingAmount: "CASE WHEN v.status <> 'CANCELLED' THEN v.outstanding_amount END",
  daysOverdue: 'v.days_overdue',
};

// วิวใบแจ้งหนี้มีข้อมูลโรงพยาบาลอยู่แล้ว ขาดแค่จังหวัด จึงหาเฉพาะจังหวัด
// ห้ามต่อตารางโรงพยาบาลซ้ำ จะช้ามากเมื่อกรองแล้วเหลือใบจำนวนมาก
const HOSPITAL_PROVINCE = '(SELECT hp.province FROM hospitals hp WHERE hp.id = v.hospital_id)';

export default function invoiceRoutes(db) {
  const router = Router();

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const q = req.query;
      const classes = await classifyInvoices(db);
      const { invoiceIds } = idFilters(classes, { tab: q.deal, category: q.category });
      const toInvoice = (v) => ({ ...mapInvoice(v), ...groupOf(classes, v.id) });
      // ปกติซ่อนใบที่ยกเลิก ถ้าเลือกดูใบที่ยกเลิก หรือขอดูทั้งหมดรวมที่ยกเลิก ก็แสดงด้วย
      const showCancelled = q.state === 'CANCELLED' || q.include_cancelled === 'true';
      const { params, where } = new Filters(showCancelled ? ['TRUE'] : ["v.status <> 'CANCELLED'"])
        .rep(req, 'v.rep_id')
        .eq('v.hospital_id', q.hospital_id)
        .eq('v.contract_id', q.contract_id)
        .province(q.province, HOSPITAL_PROVINCE)
        // ส่งแล้วยังไม่ชำระ รวมใบที่ชำระบางส่วนและใบที่รอเงินเข้า เพราะยังเป็นหนี้ค้าง
        .raw("v.payment_state IN ('SENT', 'PARTIAL', 'AWAITING_CLEARANCE')", q.state === 'SENT_UNPAID')
        .eq('v.payment_state', q.state === 'SENT_UNPAID' ? null : q.state)
        // หมวดหมู่และเช่าหรือขาย แยกจากรายละเอียดสินค้า
        .when(invoiceIds, (ref) => `v.id = ANY(${ref}::uuid[])`)
        // ค้นได้ทั้งเลขใบแจ้งหนี้ เลข PO หรือสัญญา และเลขใบเสร็จที่ออกให้ใบนั้น
        .search(q.search, ['v.invoice_no', 'v.hospital_name', 'v.description', 'v.contract_no', 'v.contract_name_text'], (p) => [
          `EXISTS (SELECT 1 FROM receipt_items ri JOIN receipts r ON r.id = ri.receipt_id
                    WHERE ri.invoice_id = v.id AND r.receipt_no ILIKE ${p})`,
          `EXISTS (SELECT 1 FROM credit_notes cn WHERE cn.invoice_id = v.id AND cn.credit_note_no ILIKE ${p})`,
        ])
        .dateRange('v.issue_date', q);

      // ส่งทีละหน้า เมื่อขอด้วย page_size จะได้จำนวนทั้งหมดกลับไปด้วย ข้อมูลมากแค่ไหนก็ดูได้ครบ
      // ถ้าไม่ส่ง page_size ใช้แบบเดิม คือส่งรายการล่าสุดไม่เกิน 1000 ใบ
      if (req.query.page_size) {
        const filterSql = `FROM v_invoice_receivable v WHERE ${where.join(' AND ')}`;
        return res.json(await paginate(db, {
          selectSql: `SELECT v.* ${filterSql} ORDER BY ${listOrder(SORT_COLUMNS, 'v.invoice_no', q)}`,
          countSql: `SELECT count(*)::int AS n ${filterSql}`,
          params,
          query: req.query,
          mapRow: toInvoice,
        }));
      }

      const { rows } = await db.query(
        `SELECT v.* FROM v_invoice_receivable v
          WHERE ${where.join(' AND ')}
          ORDER BY v.issue_date DESC NULLS LAST, v.invoice_no DESC`,
        params,
      );
      res.json(rows.map(toInvoice));
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      await assertRepAccess(db, req.user, 'INVOICE', req.params.id);
      const { rows } = await db.query('SELECT * FROM v_invoice_receivable WHERE id = $1', [req.params.id]);
      const inv = rows[0];
      if (!inv) throw ApiError.notFound('ไม่พบใบแจ้งหนี้');

      const [deliveries, cheques, attachments, payments, receipts, extra, items, contractItemList, creditNotes, related] = await Promise.all([
        db.query(
          `SELECT d.*, u.full_name AS recorded_by_name
             FROM invoice_deliveries d LEFT JOIN users u ON u.id = d.recorded_by
            WHERE d.invoice_id = $1 ORDER BY d.delivered_on DESC, d.created_at DESC`,
          [req.params.id],
        ),
        db.query(
          `SELECT ch.*, a.amount AS allocated_amount, u.full_name AS received_by_name
             FROM cheque_allocations a
             JOIN cheques ch ON ch.id = a.cheque_id
             LEFT JOIN users u ON u.id = ch.received_by
            WHERE a.invoice_id = $1 ORDER BY ch.received_date`,
          [req.params.id],
        ),
        listAttachments(db, 'INVOICE', req.params.id),
        db.query(
          `SELECT p.*, u.full_name AS recorded_by_name,
                  COALESCE((SELECT json_agg(json_build_object('id', a.id, 'fileName', a.file_name, 'mimeType', a.mime_type,
                                                              'sizeBytes', a.size_bytes, 'createdAt', a.created_at)
                                            ORDER BY a.created_at)
                              FROM attachments a WHERE a.entity_type = 'PAYMENT' AND a.entity_id = p.payment_id), '[]') AS files
             FROM invoice_payments p LEFT JOIN users u ON u.id = p.recorded_by
            WHERE p.invoice_id = $1 ORDER BY p.paid_on NULLS FIRST, p.created_at`,
          [req.params.id],
        ),
        // ใบเสร็จที่ออกให้ใบนี้ รวมใบที่ยกเลิกแล้ว
        db.query(
          `SELECT r.id, r.receipt_no, r.receipt_type, r.issue_date, r.total_amount, r.status
             FROM receipt_items ri JOIN receipts r ON r.id = ri.receipt_id
            WHERE ri.invoice_id = $1 ORDER BY r.created_at DESC`,
          [req.params.id],
        ),
        // ข้อมูลที่ใช้พิมพ์ใบแจ้งหนี้ ที่อยู่ เลขภาษี ผู้ประสานงาน
        // และหน่วยของสัญญา
        db.query(
          `SELECT h.address, h.tax_id, h.contact_name, c.unit_name, i.price_includes_vat
             FROM invoices i
             LEFT JOIN hospitals h ON h.id = i.hospital_id
             LEFT JOIN contracts c ON c.id = i.contract_id
            WHERE i.id = $1`,
          [req.params.id],
        ),
        listItems(db, 'invoice', req.params.id),
        listItems(db, 'contract', inv.contract_id),
        db.query(
          `SELECT cn.*, u.full_name AS created_by_name FROM credit_notes cn LEFT JOIN users u ON u.id = cn.created_by
            WHERE cn.invoice_id = $1 ORDER BY cn.created_at`,
          [req.params.id],
        ),
        // ใบเดิมที่ใบนี้ออกแทน และใบใหม่ที่ออกแทนใบนี้
        db.query(
          `SELECT i.id, i.invoice_no, i.total_amount, i.status, i.replaces_invoice_id IS NOT DISTINCT FROM $1::uuid AS is_new
             FROM invoices i
            WHERE i.replaces_invoice_id = $1 OR i.id = (SELECT x.replaces_invoice_id FROM invoices x WHERE x.id = $1)
            ORDER BY i.created_at, i.invoice_no`,
          [req.params.id],
        ),
      ]);

      res.json({
        ...mapInvoice(inv),
        ...groupOf(await classifyInvoices(db), inv.id),
        hospitalAddress: extra.rows[0]?.address ?? null,
        hospitalTaxId: extra.rows[0]?.tax_id ?? null,
        hospitalContactName: extra.rows[0]?.contact_name ?? null,
        unitName: extra.rows[0]?.unit_name ?? null,
        items,
        contractItems: contractItemList,
        creditNotes: creditNotes.rows.map(mapCreditNote),
        replacesInvoice: related.rows.filter((r) => !r.is_new).map(mapRelated)[0] ?? null,
        replacedBy: related.rows.filter((r) => r.is_new).map(mapRelated),
        priceIncludesVat: extra.rows[0]?.price_includes_vat ?? false,
        payments: payments.rows.map((p) => ({
          id: p.id,
          paymentId: p.payment_id,
          paidOn: p.paid_on,
          method: p.method,
          amount: p.amount,
          reference: p.reference,
          note: p.note,
          recordedByName: p.recorded_by_name,
          createdAt: p.created_at,
          files: p.files,
        })),
        deliveries: deliveries.rows.map((d) => ({
          id: d.id,
          deliveredOn: d.delivered_on,
          method: d.method,
          status: d.status,
          recipientType: d.recipient_type,
          recipientName: d.recipient_name,
          courierName: d.courier_name,
          trackingNo: d.tracking_no,
          note: d.note,
          recordedByName: d.recorded_by_name,
          createdAt: d.created_at,
        })),
        cheques: cheques.rows.map((c) => ({
          id: c.id,
          chequeNo: c.cheque_no,
          bankName: c.bank_name,
          amount: c.amount,
          allocatedAmount: c.allocated_amount,
          receivedDate: c.received_date,
          status: c.status,
          receivedByName: c.received_by_name,
        })),
        receipts: receipts.rows.map((r) => ({
          id: r.id,
          receiptNo: r.receipt_no,
          receiptType: r.receipt_type,
          issueDate: r.issue_date,
          totalAmount: r.total_amount,
          status: r.status,
        })),
        attachments,
      });
    }),
  );

  /** ออกใบแจ้งหนี้ 1 ใบ มีสัญญาหรือไม่มีก็ได้ */
  router.post(
    '/',
    authorize('ADMIN', 'ACCOUNTING', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const b = parse(createSchema, req.body);
      const created = await db.tx((client) => createInvoice(client, b, req.user.id));

      await audit(db, req, {
        action: 'CREATE',
        entityType: 'INVOICE',
        entityId: created.id,
        payload: { invoiceNo: created.invoice_no, total: created.total_amount, periodId: created.period_id },
      });
      res.status(201).json({ id: created.id, invoiceNo: created.invoice_no, totalAmount: created.total_amount });
    }),
  );

  /** บันทึกใบแจ้งหนี้หลายใบพร้อมกัน แบบกรอกเป็นตารางใน Access ถ้ามีแถวผิดจะไม่บันทึกเลยสักแถว */
  router.post(
    '/bulk',
    authorize('ADMIN', 'ACCOUNTING', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const { rows: input } = parse(
        z.object({ rows: z.array(z.unknown()).min(1, 'ไม่มีรายการที่จะบันทึก').max(200, 'บันทึกได้ครั้งละไม่เกิน 200 รายการ') }),
        req.body,
      );
      const parsed = input.map((row, index) => {
        try {
          return parse(createSchema, row);
        } catch (err) {
          throw rowError(err, index);
        }
      });

      const created = await db.tx(async (client) => {
        const out = [];
        for (const [index, b] of parsed.entries()) {
          try {
            out.push(await createInvoice(client, b, req.user.id));
          } catch (err) {
            throw rowError(err, index, b.invoiceNo);
          }
        }
        return out;
      });

      for (const c of created) {
        await audit(db, req, {
          action: 'CREATE',
          entityType: 'INVOICE',
          entityId: c.id,
          payload: { invoiceNo: c.invoice_no, total: c.total_amount, bulk: true },
        });
      }
      res.status(201).json(created.map((c) => ({ id: c.id, invoiceNo: c.invoice_no, totalAmount: c.total_amount })));
    }),
  );

  router.patch(
    '/:id',
    authorize('ADMIN', 'ACCOUNTING', 'MANAGER'),
    asyncHandler(async (req, res) => {
      const parsed = parse(updateSchema, req.body);
      // เก็บเฉพาะช่องที่ส่งมาจริง
      const sent = req.body && typeof req.body === 'object' ? req.body : {};
      const b = Object.fromEntries(Object.entries(parsed).filter(([key]) => Object.hasOwn(sent, key)));
      if (!Object.keys(b).length) throw ApiError.badRequest('ไม่มีข้อมูลที่จะแก้ไข');

      const result = await db.tx(async (client) => {
        // ล็อกใบแจ้งหนี้ก่อน แล้วค่อยอ่านยอดรับชำระ จะได้เห็นเงินที่เพิ่งบันทึกระหว่างรอล็อก
        await lockInvoices(client, [req.params.id]);
        const { rows } = await client.query(
          `SELECT i.*, i.price_includes_vat AS item_price_includes_vat, c.pricing_mode, c.unit_price, c.vat_rate AS contract_vat_rate, c.price_includes_vat,
                  ${receivedSql('i.id')} AS received
             FROM invoices i LEFT JOIN contracts c ON c.id = i.contract_id
            WHERE i.id = $1`,
          [req.params.id],
        );
        const inv = rows[0];
        if (!inv) throw ApiError.notFound('ไม่พบใบแจ้งหนี้');
        if (inv.status === 'CANCELLED') throw ApiError.conflict('ใบแจ้งหนี้นี้ถูกยกเลิกแล้ว แก้ไขไม่ได้');
        const received = Number(inv.received);

        const sets = [];
        const params = [];
        const set = (col, value) => {
          params.push(value);
          sets.push(`${col} = $${params.length}`);
        };

        const simple = {
          invoiceNo: 'invoice_no', note: 'note', description: 'description', periodLabel: 'period_label',
          sellerId: 'seller_id', issueDate: 'issue_date',
          contractName: 'contract_name', sellerName: 'seller_name', statusText: 'status_text', whtFlag: 'wht_flag',
        };
        for (const [key, col] of Object.entries(simple)) {
          if (b[key] !== undefined && !(key === 'description' && b.items)) set(col, b[key] === '' ? null : b[key]);
        }

        const oldItems = await listItems(client, 'invoice', inv.id);
        applyItemPrices(b, inv, oldItems, set);
        // แก้รายการแล้ว รายละเอียดของใบต้องตรงกับรายการเสมอ
        const { items, ...fields } = b;
        if (items !== undefined) {
          await replaceItems(client, 'invoice', inv.id, items);
          fields.description = itemsText(items) || null;
          set('description', fields.description);
        } else if (b.description !== undefined && oldItems.length) {
          throw ApiError.badRequest('ใบนี้มีรายการสินค้าแล้ว ให้แก้ที่รายการ');
        }

        // สัญญาหลังแก้ ถ้าไม่ได้ส่งมาใช้ของเดิม
        const nextContractId = b.contractId !== undefined ? b.contractId : inv.contract_id;
        const linkChanged = await applyContractLink(client, inv, b, set);

        // ใบที่สร้างในเว็บ เปลี่ยนหมวดหรือเปลี่ยนสัญญา ต้องมีหมวดเสมอ ใบจาก Access ไม่ต้อง
        if (b.pickedGroup !== undefined) set('group_code', b.pickedGroup);
        if (!inv.import_batch && (b.pickedGroup !== undefined || linkChanged)) {
          const { rows: next } = nextContractId
            ? await client.query('SELECT group_code FROM contracts WHERE id = $1', [nextContractId])
            : { rows: [] };
          const pickedGroup = b.pickedGroup !== undefined ? b.pickedGroup : inv.group_code;
          await assertInvoiceGroup(client, pickedGroup, next[0]?.group_code);
        }

        if (b.hospitalId !== undefined && b.hospitalId !== inv.hospital_id) {
          if (received > 0) throw ApiError.conflict('ใบแจ้งหนี้นี้มีการรับชำระแล้ว เปลี่ยนลูกค้าไม่ได้');
          if (Number(inv.credit_total) > 0) throw ApiError.conflict('ใบแจ้งหนี้นี้ออกใบลดหนี้แล้ว เปลี่ยนลูกค้าไม่ได้');
          // ใบที่มีสัญญา เปลี่ยนลูกค้าได้เมื่อเลือกสัญญาของลูกค้าใหม่พร้อมกัน หรือถอดสัญญาออก
          if (nextContractId && nextContractId === inv.contract_id) {
            throw ApiError.badRequest('ใบแจ้งหนี้ที่มีสัญญา เปลี่ยนลูกค้าได้เมื่อเลือกสัญญาของลูกค้าใหม่ หรือถอดสัญญาออก');
          }
          set('hospital_id', b.hospitalId);
        }
        if (b.paymentTermDays !== undefined) {
          if (nextContractId) throw ApiError.badRequest('เครดิตเทอมของใบที่มีสัญญา ให้แก้ที่สัญญา');
          set('payment_term_days', b.paymentTermDays);
        }

        // แก้ยอดเงิน ต้องคำนวณยอดก่อน VAT VAT ยอดรวม และหัก ณ ที่จ่ายใหม่ให้ตรงกันเสมอ
        let money = null;
        const moneyKeys = ['usageQty', 'amount', 'totalAmount', 'vatRate'];
        const changesBase = moneyKeys.some((k) => b[k] !== undefined);
        const whtRate = b.whtRate ?? Number(inv.wht_rate || 0);
        if (changesBase || b.whtRate !== undefined) {
          if (Number(inv.credit_total) > 0) throw ApiError.conflict('ใบแจ้งหนี้นี้ออกใบลดหนี้แล้ว แก้ยอดเงินไม่ได้');
          if (changesBase && received > 0) {
            throw ApiError.conflict('ใบแจ้งหนี้นี้มีการรับชำระแล้ว แก้ยอดเงินไม่ได้');
          }
          // ออกใบเสร็จแล้ว ยอดในใบเสร็จต้องตรงกับใบแจ้งหนี้ จึงห้ามแก้ยอดทุกแบบ
          await assertNoActiveReceipt(client, {
            table: 'receipt_items', column: 'invoice_id', id: inv.id,
            message: 'ใบแจ้งหนี้นี้ออกใบเสร็จแล้ว แก้ยอดเงินไม่ได้',
          });
        }
        if (changesBase) {
          const vatRate = b.vatRate ?? Number(inv.vat_rate ?? inv.contract_vat_rate ?? 7);
          let amount = Number(inv.amount);
          let totalAmount = null;
          if (b.usageQty !== undefined) {
            if (inv.pricing_mode !== 'PAY_PER_USE') {
              throw ApiError.badRequest('แก้จำนวนที่ใช้ได้เฉพาะสัญญาแบบจ่ายตามใช้');
            }
            ({ amount, totalAmount } = usageMoney(b.usageQty, {
              unitPrice: inv.unit_price, contractVatRate: inv.contract_vat_rate, includesVat: inv.price_includes_vat,
            }));
            set('usage_qty', b.usageQty);
          } else if (b.amount !== undefined) {
            amount = b.amount;
          } else if (b.totalAmount !== undefined) {
            amount = null;
            totalAmount = b.totalAmount;
          }
          money = computeMoney({ amount, totalAmount, vatRate, whtRate });
          if (!(money.total > 0)) throw ApiError.badRequest('ยอดใบแจ้งหนี้ต้องมากกว่า 0');
          set('amount', money.amount);
          set('vat_amount', money.vat);
          set('total_amount', money.total);
          set('vat_rate', vatRate);
        } else if (b.whtRate !== undefined) {
          // แก้แค่หัก ณ ที่จ่าย คงยอดเดิมไว้ทั้งหมด ยอดจาก Access จะได้ไม่เปลี่ยน
          money = { wht: round2((Number(inv.amount) * whtRate) / 100), total: Number(inv.total_amount) };
        }
        if (money) {
          if (received + money.wht > money.total + 0.01) {
            throw ApiError.conflict('ยอดหัก ณ ที่จ่ายรวมกับยอดที่รับชำระแล้ว เกินยอดใบแจ้งหนี้');
          }
          set('wht_rate', whtRate);
          // แก้อัตราหัก ณ ที่จ่ายแล้ว ให้ช่องติ๊กตรงกับอัตรา ยกเว้นส่งช่องติ๊กมาเอง
          if (b.whtRate !== undefined && b.whtFlag === undefined) set('wht_flag', whtRate > 0);
          set('wht_amount', money.wht);
        }

        params.push(req.params.id);
        // ค่าที่ส่งมาเหมือนเดิมทั้งหมด ไม่ต้องแก้อะไร
        if (sets.length) await client.query(`UPDATE invoices SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
        // เปลี่ยนสัญญาแล้วเครดิตเทอมอาจเปลี่ยน ต้องคำนวณวันครบกำหนดใหม่
        if (b.paymentTermDays !== undefined || linkChanged) await syncDueDate(client, req.params.id);
        return {
          before: {
            contractId: inv.contract_id, periodId: inv.period_id,
            invoiceNo: inv.invoice_no, note: inv.note, usageQty: inv.usage_qty, description: inv.description,
            sellerId: inv.seller_id, issueDate: inv.issue_date,
            amount: Number(inv.amount), vat: Number(inv.vat_amount), total: Number(inv.total_amount),
            wht: Number(inv.wht_amount), ...(items ? { equipmentList: itemsLog(oldItems) } : {}),
          },
          after: { ...fields, ...(money ?? {}), ...(items ? { equipmentList: itemsLog(items) } : {}) },
          invoiceNo: b.invoiceNo ?? inv.invoice_no,
        };
      });

      await audit(db, req, { action: 'UPDATE', entityType: 'INVOICE', entityId: req.params.id, payload: result });
      res.json({ ok: true });
    }),
  );

  /**
   * ยกเลิกใบแจ้งหนี้ พร้อมออกใบลดหนี้และใบใหม่แทนได้ไม่เกิน 4 ใบ ผิดข้อไหนจะไม่บันทึกเลย
   * ถ้าลดหนี้ไม่เต็มยอด ใบเดิมไม่ถูกยกเลิก และยังค้างส่วนที่เหลือ
   */
  router.post(
    '/:id/cancel',
    authorize('ADMIN', 'MANAGER', 'ACCOUNTING'),
    asyncHandler(async (req, res) => {
      const b = parse(cancelInvoiceSchema, req.body ?? {});
      // ใบจาก Access ไม่มีหมวดที่เลือกไว้ ใบใหม่จึงใช้หมวดที่ระบบจัดให้
      const groupCode = b.newInvoices.length ? groupOf(await classifyInvoices(db), req.params.id).groupCode : null;
      const result = await db.tx(async (client) => {
        // ออกใบใหม่ต้องใช้สัญญาด้วย ล็อกสัญญาก่อนใบแจ้งหนี้ ลำดับเดียวกับตอนแก้สัญญา กันรอกันเองจนค้าง
        if (b.newInvoices.length) {
          await client.query(
            'SELECT 1 FROM contracts WHERE id = (SELECT contract_id FROM invoices WHERE id = $1) FOR SHARE',
            [req.params.id],
          );
        }
        // ล็อกใบแจ้งหนี้ไว้ก่อน กันมีการรับเงินแทรกเข้ามาระหว่างยกเลิก
        const lock = await client.query('SELECT * FROM invoices WHERE id = $1 FOR UPDATE', [req.params.id]);
        const inv = lock.rows[0];
        if (!inv) throw ApiError.notFound('ไม่พบใบแจ้งหนี้');
        if (inv.status === 'CANCELLED') throw ApiError.conflict('ใบแจ้งหนี้นี้ถูกยกเลิกไปแล้ว');
        // นับเฉพาะเช็คที่ยังใช้ได้ เช็คที่เด้ง คืน หรือยกเลิกแล้วไม่นับ
        const { rows } = await client.query(`SELECT ${receivedSql('$1')} AS paid`, [inv.id]);
        if (Number(rows[0].paid) > 0) throw ApiError.conflict('ใบแจ้งหนี้นี้มีการรับชำระแล้ว ยกเลิกไม่ได้');
        await assertNoActiveReceipt(client, {
          table: 'receipt_items', column: 'invoice_id', id: inv.id, message: 'ใบแจ้งหนี้นี้ออกใบเสร็จแล้ว',
        });

        const creditNote = b.creditNote ? await createCreditNote(client, inv, b.creditNote, req.user.id) : null;
        const cancelled = !creditNote || creditNote.left === 0;
        if (cancelled) {
          await client.query(
            `UPDATE invoices SET status = 'CANCELLED', note = COALESCE(note,'') || ' [ยกเลิก]' WHERE id = $1`,
            [inv.id],
          );
        }
        const created = await createReplacements(client, inv, b.newInvoices, { groupCode, userId: req.user.id });
        return { inv, creditNote, cancelled, created };
      });

      const { inv, creditNote, cancelled, created } = result;
      await audit(db, req, {
        action: cancelled ? 'CANCEL' : 'UPDATE',
        entityType: 'INVOICE',
        entityId: inv.id,
        payload: {
          invoiceNo: inv.invoice_no,
          total: inv.total_amount,
          ...(creditNote ? {
            creditNoteNo: creditNote.creditNoteNo, creditTotal: b.creditNote.totalAmount,
            creditReason: b.creditNote.reason, remainingAmount: creditNote.left,
          } : {}),
          ...(created.length ? { invoices: created.map((c) => ({ invoiceNo: c.invoice_no, total: c.total_amount })) } : {}),
        },
      });
      for (const c of created) {
        await audit(db, req, {
          action: 'CREATE',
          entityType: 'INVOICE',
          entityId: c.id,
          payload: { invoiceNo: c.invoice_no, total: c.total_amount, replacesInvoiceNo: inv.invoice_no },
        });
      }
      res.json({
        ok: true,
        cancelled,
        newInvoices: created.map((c) => ({ id: c.id, invoiceNo: c.invoice_no, totalAmount: c.total_amount })),
      });
    }),
  );

  /** บันทึกการจัดส่งใบแจ้งหนี้ */
  router.post(
    '/:id/deliveries',
    authorize('ADMIN', 'ACCOUNTING', 'MANAGER', 'REP'),
    asyncHandler(async (req, res) => {
      await assertRepAccess(db, req.user, 'INVOICE', req.params.id);
      const b = parse(deliverySchema, req.body);
      const inv = await db.query('SELECT status FROM invoices WHERE id = $1', [req.params.id]);
      if (!inv.rowCount) throw ApiError.notFound('ไม่พบใบแจ้งหนี้');
      // ใบแจ้งหนี้ที่ยกเลิกแล้วไม่ต้องส่งให้ลูกค้า จึงบันทึกการจัดส่งไม่ได้
      if (inv.rows[0].status === 'CANCELLED') throw ApiError.conflict('ใบแจ้งหนี้นี้ถูกยกเลิกแล้ว บันทึกการจัดส่งไม่ได้');

      const { rows } = await db.query(
        `INSERT INTO invoice_deliveries
           (invoice_id, delivered_on, method, status, recipient_type, recipient_name, courier_name, tracking_no, note, recorded_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [req.params.id, b.deliveredOn, b.method, b.status, b.recipientType, b.recipientName ?? null,
         b.courierName ?? null, b.trackingNo ?? null, b.note ?? null, req.user.id],
      );
      await syncDueDate(db, req.params.id);
      await audit(db, req, {
        action: 'CREATE',
        entityType: 'INVOICE_DELIVERY',
        entityId: rows[0].id,
        payload: { invoiceId: req.params.id, ...b },
      });
      res.status(201).json({ id: rows[0].id });
    }),
  );

  router.delete(
    '/:invoiceId/deliveries/:deliveryId',
    authorize('ADMIN', 'MANAGER'),
    asyncHandler(async (req, res) => {
      // บันทึกการใช้งานเฉพาะเมื่อลบได้จริง และเก็บรายละเอียดที่ถูกลบไว้
      const { rows } = await db.query(
        'DELETE FROM invoice_deliveries WHERE id = $1 AND invoice_id = $2 RETURNING *',
        [req.params.deliveryId, req.params.invoiceId],
      );
      if (!rows.length) throw ApiError.notFound('ไม่พบประวัติการจัดส่ง');
      await syncDueDate(db, req.params.invoiceId);
      await audit(db, req, {
        action: 'DELETE',
        entityType: 'INVOICE_DELIVERY',
        entityId: req.params.deliveryId,
        payload: { invoiceId: req.params.invoiceId, deleted: rows[0] },
      });
      res.json({ ok: true });
    }),
  );

  return router;
}

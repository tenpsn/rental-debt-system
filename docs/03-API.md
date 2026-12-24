# เอกสาร API (REST)

Base URL: `http://<host>:3000/api`
ทุก endpoint (ยกเว้น login) ต้องส่ง header `Authorization: Bearer <token>`
ระบบรับ token ทาง header เท่านั้น ไม่รับทาง query string (ดาวน์โหลดไฟล์ก็ต้องส่ง header)

token จะใช้ไม่ได้ทันทีเมื่อผู้ใช้เปลี่ยนรหัสผ่าน หรือแอดมินตั้งรหัสผ่านใหม่ให้

## auth

| Method | Path | สิทธิ์ | คำอธิบาย |
| --- | --- | --- | --- |
| POST | `/auth/login` | สาธารณะ | body `{email, password}` → `{token, user}` |
| GET | `/auth/me` | ทุกคน | ข้อมูลผู้ใช้ปัจจุบัน หน้าเว็บเรียกทุก 1 นาทีและเมื่อกลับมาที่แท็บ เพื่อตรวจว่าบัญชียังใช้ได้ ตอบ 401 ถ้าบัญชีถูกปิด เปลี่ยนรหัส หรือเปลี่ยนบทบาท |
| POST | `/auth/change-password` | ทุกคน | `{current_password, new_password}` → `{ok, token}` (token ใหม่ ใช้แทนอันเดิม) |
| GET | `/auth/invite/:token` | ไม่ต้องล็อกอิน | ตรวจลิงก์ตั้งรหัสผ่าน → `{email, fullName, expiresAt}` ลิงก์ผิดหรือหมดอายุตอบ 400 |
| POST | `/auth/invite/:token` | ไม่ต้องล็อกอิน | `{password}` (≥ 8 ตัวอักษร) ตั้งรหัสผ่าน ลิงก์ใช้ได้ครั้งเดียว → `{ok, email}` |

การล็อกเมื่อล็อกอินผิด: ผิด 5 ครั้งต่ออีเมล หรือ 20 ครั้งต่อ IP ภายใน 15 นาที จะถูกล็อก 5 นาที ตอบ `429 TOO_MANY_ATTEMPTS`
(เก็บในหน่วยความจำ รีสตาร์ทเซิร์ฟเวอร์แล้วล้าง)

## master

| Method | Path | สิทธิ์ | คำอธิบาย |
| --- | --- | --- | --- |
| GET | `/master/regions` | ทุกคน | 10 ภาค |
| GET | `/master/provinces` | ทุกคน | 77 จังหวัด + ภาคที่สังกัด |
| GET | `/master/rep-areas?rep_id` | ทุกคน (REP เห็นเฉพาะพื้นที่) | คู่จังหวัดกับผู้แทนที่ดูแล + จำนวนโรงพยาบาล |
| GET | `/master/hospitals` | ทุกคน (REP เห็นเฉพาะพื้นที่) | รายการโรงพยาบาล |
| POST | `/master/hospitals` | ADMIN, MANAGER | สร้างโรงพยาบาล ภาคไม่ต้องส่ง ระบบใส่ให้จากจังหวัด ส่ง `isNma: true` ถ้าอยู่ในกลุ่ม NMA |
| PATCH | `/master/hospitals/:id` | ADMIN, MANAGER | แก้ไข |
| GET | `/master/users` | ทุกคน | ADMIN ได้ข้อมูลเต็ม ตำแหน่งอื่นได้แค่ `{id, fullName, role, regionId}` ของผู้ใช้ที่เปิดใช้งาน |
| POST | `/master/users` | ADMIN | สร้างผู้ใช้ (ไม่ส่ง password ได้ ผู้ใช้จะเข้าระบบไม่ได้จนกว่าจะตั้งรหัสจากลิงก์) |
| POST | `/master/users/:id/invite-link` | ADMIN | สร้างลิงก์ตั้งรหัสผ่าน → `{token, expiresAt}` ลิงก์คือ `/set-password/<token>` อายุ 7 วัน ลิงก์เก่าใช้ไม่ได้ทันที ผู้ใช้ที่ตั้งรหัสแล้วตอบ 400 |
| PATCH | `/master/users/:id` | ADMIN | แก้ไขผู้ใช้ / ตั้งรหัสผ่านใหม่ อีเมลเก็บเป็นตัวพิมพ์เล็กเสมอ |

## contracts

| Method | Path | สิทธิ์ | คำอธิบาย |
| --- | --- | --- | --- |
| GET | `/contracts?search&province&rep_id&hospital_id&status` | ทุกคน (REP เห็นเฉพาะพื้นที่) | รายการสัญญา + สรุปงวด/มูลค่า |
| GET | `/contracts/preview-periods?start&end&cycle&term&mode&amount` | ทุกคน | ดูก่อนว่าจะได้กี่งวด (ไม่บันทึก) |
| GET | `/contracts/:id` | ทุกคน (REP เฉพาะพื้นที่) | รายละเอียด + งวดทั้งหมด + เครื่อง + ยอดสรุป |
| POST | `/contracts` | ADMIN, MANAGER | สร้างสัญญา (สร้างงวดอัตโนมัติ) |
| PATCH | `/contracts/:id?force=true` | ADMIN, MANAGER | แก้ไขสัญญา (ดูหมายเหตุด้านล่าง) |
| DELETE | `/contracts/:id` | ADMIN, MANAGER | ยกเลิกสัญญา (เปลี่ยนสถานะเป็น CANCELLED ไม่ลบข้อมูล) |

เงื่อนไข

- วันสิ้นสุดต้องไม่ก่อนวันเริ่ม และสัญญายาวได้ไม่เกิน 10 ปี
- วันที่ต้องเป็นวันที่มีอยู่จริง รูปแบบ `YYYY-MM-DD` ระหว่างปี 2000–2100
- จำนวนเงินมีทศนิยมได้ไม่เกิน 2 ตำแหน่ง ยกเว้น `periodAmount` และ `unitPrice` ได้ถึง 4 ตำแหน่ง
- `contractNo` ผู้ใช้พิมพ์เอง บังคับส่งตอนสร้างสัญญา ซ้ำกันได้ แก้ผ่าน PATCH ได้
- `whtRate` ของสัญญาเป็นค่าตั้งต้นของใบแจ้งหนี้ใหม่ ถ้า `POST /invoices` ไม่ส่ง `whtRate` จะใช้ของสัญญา แก้แล้วไม่สร้างงวดใหม่และไม่กระทบใบเดิม
- `periodAmount` และ `unitPrice` เป็นราคาก่อน VAT เสมอ `priceIncludesVat: true` บอกว่าผู้ใช้กรอกเป็นราคารวม VAT (เช่น กรอก 100 ส่ง `93.4579`)
- PATCH ที่เปลี่ยนค่าจริงของ `hospitalId`, `startDate`, `endDate`, `billingCycle`, `pricingMode`, `periodAmount`, `unitPrice`, `paymentTermDays` หรือ `vatRate` จะสร้างงวดใหม่ทั้งหมด
  - ถ้ามีใบแจ้งหนี้ที่รับเช็คแล้ว (เช็คที่ไม่เด้งหรือไม่ถูกคืน) ตอบ 409 แก้ไม่ได้
  - ถ้ามีใบแจ้งหนี้อยู่ ตอบ 409 พร้อม `details: {invoices, invoiceNos}` ต้องส่ง `?force=true` เพื่อยืนยัน
  - ส่ง `force=true` แล้ว ระบบยกเลิกใบแจ้งหนี้เดิมทั้งหมดของสัญญา ตอบ `{ok, regenerated, cancelledInvoices: [{invoiceNo, total}]}`
- PATCH ที่ส่ง `equipment` จะแทนที่รายการเครื่องทั้งหมดของสัญญา ไม่กระทบงวดและใบแจ้งหนี้
- `dueDate` ของงวด (`periods[].dueDate`) คือวันควรวางบิล = วันสิ้นงวด ส่วนงวดที่ออกบิลแล้วมี `invoiceDueDate` เป็นวันครบกำหนดชำระของใบแจ้งหนี้
- งวดทุก 10 วันตัดที่วันที่ 10, 20, สิ้นเดือน ทุก 15 วันตัดที่วันที่ 15, สิ้นเดือน งวดที่ไม่เต็มรอบเก็บเต็มงวด
- GET รายการ: ถ้าไม่ส่ง `status` จะไม่แสดงสัญญาที่ยกเลิก ส่ง `status=CANCELLED` เพื่อดูสัญญาที่ยกเลิก
- DELETE: ตอบ 409 ถ้ายังมีใบแจ้งหนี้ค้างชำระ หรือสัญญาถูกยกเลิกไปแล้ว

ตัวอย่าง body สร้างสัญญา

```json
{
  "contractNo": "CT-2569-018",
  "hospitalId": "uuid",
  "contractType": "LEASE",
  "startDate": "2026-10-01",
  "endDate": "2027-09-30",
  "billingCycle": "MONTHLY",
  "pricingMode": "FIXED",
  "periodAmount": 30000,
  "paymentTermDays": 30,
  "vatRate": 7,
  "priceIncludesVat": false,
  "whtRate": 0,
  "equipment": [{ "name": "Digital X-Ray", "model": "XR-200", "serialNo": "SN001", "qty": 1, "unitPrice": 30000 }]
}
```

ค่า `contractType`: `LEASE`, `PURCHASE_ORDER`, `SHORT_TERM`, `SALE`
ค่า `billingCycle`: `MONTHLY`, `EVERY_10_DAYS`, `EVERY_15_DAYS`
ค่า `pricingMode`: `FIXED` (เหมารายงวด), `PAY_PER_USE` (จ่ายตามใช้ ต้องมี `unitPrice`)

## invoices

| Method | Path | สิทธิ์ | คำอธิบาย |
| --- | --- | --- | --- |
| GET | `/invoices?search&hospital_id&contract_id&province&rep_id&state&date_from&date_to&sort&dir` | ทุกคน (REP เห็นเฉพาะพื้นที่) | รายการใบแจ้งหนี้ + สถานะ |
| GET | `/invoices/:id` | ทุกคน (REP เฉพาะพื้นที่) | รายละเอียด + ประวัติส่ง + เช็ค + ไฟล์แนบ |
| POST | `/invoices` | ADMIN, MANAGER, ACCOUNTING | ออกใบแจ้งหนี้ (ดู body ด้านล่าง) |
| PATCH | `/invoices/:id` | ADMIN, MANAGER, ACCOUNTING | แก้ `{invoiceNo?, note?, usageQty?, ...}` |
| POST | `/invoices/:id/cancel` | ADMIN, MANAGER, ACCOUNTING | ยกเลิกใบแจ้งหนี้ พร้อมออกใบลดหนี้และใบใหม่แทน |
| POST | `/invoices/:id/deliveries` | ทุกคน (REP เฉพาะพื้นที่) | บันทึกการจัดส่ง |
| DELETE | `/invoices/:invoiceId/deliveries/:deliveryId` | ADMIN, MANAGER | ลบประวัติการจัดส่งที่ไม่ถูกต้อง |

- `POST /invoices/:id/cancel` ส่ง `{creditNote?: {creditNoteNo, issueDate, reason, totalAmount}, newInvoices?: [{invoiceNo, issueDate, totalAmount}]}` ใบใหม่ไม่เกิน 4 ใบ ไม่ส่งอะไรเลยคือยกเลิกอย่างเดียว
  - ถ้า `creditNote.totalAmount` น้อยกว่ายอดที่เหลือของใบ ใบเดิมไม่ถูกยกเลิก ตอบ `cancelled: false` และค้างส่วนที่เหลือ
  - ตอบ `{ok, cancelled, newInvoices: [{id, invoiceNo, totalAmount}]}` ผิดข้อไหนจะไม่บันทึกเลยทั้งหมด
- `GET /credit-notes?search&hospital_id&province&rep_id&date_from&date_to&sort&dir&page&page_size` ทุกคน (REP เห็นเฉพาะพื้นที่) ตอบ `{rows, total, page, pageSize, sums: {amount, vatAmount, totalAmount}}` โดย `sums` รวมทุกใบตามตัวกรอง
- `GET /invoices/:id` มี `creditTotal`, `creditNotes`, `replacesInvoice` และ `replacedBy`
- `invoiceNo` ผู้ใช้พิมพ์เอง บังคับส่งตอนสร้าง ห้ามซ้ำกับใบอื่นรวมใบที่ยกเลิก ถ้าซ้ำตอบ 409 แก้ผ่าน PATCH ได้

ค่า `sort` (ใช้เมื่อส่ง `page_size`): `issueDate` (ค่าเริ่มต้น), `dueDate`, `totalAmount`, `outstandingAmount`, `daysOverdue` ส่วน `dir`: `asc` หรือ `desc` (ค่าเริ่มต้น)

ค่า `state`: `SENT_UNPAID` (ใช้กรองอย่างเดียว รวม `SENT`, `PARTIAL`, `AWAITING_CLEARANCE`), `NOT_SENT` (ยังไม่ส่ง), `SENT` (ส่งแล้ว), `PARTIAL` (รับเช็คบางส่วน), `AWAITING_CLEARANCE` (ได้เช็คครบแต่เงินยังไม่เข้า), `PAID` (เงินเข้าครบ), `CANCELLED`

- `outstandingAmount` ยอดค้างจริง = ยอดใบ − เช็คที่สถานะ `CLEARED` เท่านั้น
- `unallocatedAmount` ยอดที่ยังรับเช็คมาตัดได้ = ยอดใบ − เช็คที่รับแล้วทุกใบที่ไม่เด้งหรือถูกคืน

body ออกใบแจ้งหนี้

```json
{
  "contractId": "uuid",
  "periodId": "uuid",
  "issueDate": "2026-11-01",
  "usageQty": 120,
  "items": [{ "name": "On Call", "model": "CS7600", "serialNo": "555", "qty": 1, "unitPrice": 3000 }],
  "priceIncludesVat": false,
  "note": ""
}
```

- `dueDate` ระบบคำนวณเอง กรอกเองไม่ได้ = วันที่ส่งถึงครั้งแรก (การจัดส่งสถานะ `DELIVERED` หรือ `ACKNOWLEDGED`) + เครดิตเทอมของสัญญา
  ยังส่งไม่ถึงจะเป็น `null` และ `daysOverdue` เป็น 0 ระบบคำนวณใหม่ทุกครั้งที่เพิ่มหรือลบประวัติการจัดส่ง
- `usageQty` ใช้กับสัญญาจ่ายตามใช้ ระบบคิด `amount = usageQty × unitPrice`
- ออกใบแจ้งหนี้ให้สัญญาที่ยกเลิกแล้วไม่ได้ (409)
- `items` รายการสินค้าของใบ ไม่ส่งก็ได้ ถ้าส่งมาระบบสรุปเป็น `description` ให้เอง PATCH ที่ส่ง `items` จะแทนที่รายการเดิมทั้งหมด
- `unitPrice` ในรายการคือราคาต่อหน่วยตามที่กรอก รวม VAT หรือไม่ดูจาก `priceIncludesVat` เว้นว่างคือรวมในรายการอื่นแล้ว
  - ถ้ามีรายการที่ใส่ราคา ยอดของใบและ `periodAmount` ของสัญญาคือผลรวมของรายการเสมอ แก้ยอดตรง ๆ ไม่ได้
  - สัญญาจ้างเก็บราคาที่รายการได้ แต่ใช้เติมตอนออกใบเท่านั้น `periodAmount` เป็น `null` เสมอ
  - สัญญาจ่ายตามใช้ไม่เก็บราคาที่รายการ
  - ออกใบจากสัญญาเหมารายงวดหรือสัญญาจ้างโดยไม่ส่งรายการและยอด ระบบใช้รายการพร้อมราคาของสัญญา
- ใบที่ไม่มี `items` ตอนพิมพ์ใช้รายการของสัญญา ถ้าไม่มีสัญญาใช้ `description`
- PATCH แก้ `usageQty` ได้เฉพาะสัญญาจ่ายตามใช้และยังไม่มีการตัดชำระ ระบบคำนวณยอดและ VAT ใหม่ให้
- ยกเลิกใบที่ยกเลิกไปแล้วตอบ 409

body บันทึกการจัดส่ง

```json
{
  "deliveredOn": "2026-11-20",
  "method": "COURIER_TO_REP",
  "status": "DELIVERED",
  "recipientType": "REP",
  "recipientName": "สมชาย วัฒนกิจ",
  "courierName": "Kerry Express",
  "trackingNo": "TH760012330",
  "note": "ฝากผู้แทนนำส่ง รพ."
}
```

ค่า `method`: `COURIER_TO_REP`, `COURIER_TO_HOSPITAL`, `HAND_TO_REP`, `HAND_TO_HOSPITAL`, `EMAIL`, `POST`
ค่า `status`: `IN_TRANSIT`, `DELIVERED`, `ACKNOWLEDGED`, `RETURNED`
ค่า `recipientType`: `REP`, `HOSPITAL`, `OTHER`

## cheques

| Method | Path | สิทธิ์ | คำอธิบาย |
| --- | --- | --- | --- |
| GET | `/cheques?search&status&hospital_id&rep_id&province&date_from&date_to&not_at_company=true` | ทุกคน (REP เห็นเฉพาะพื้นที่) | รายการเช็ค |
| GET | `/cheques/:id` | ทุกคน (REP เฉพาะพื้นที่ หรือเช็คที่ตัวเองรับ) | รายละเอียด + รายการตัดชำระ + ไฟล์แนบ |
| POST | `/cheques` | ADMIN, MANAGER, ACCOUNTING, REP | บันทึกเช็ค + ตัดชำระ ส่ง `status` `depositedDate` `clearedDate` ได้ถ้าบันทึกย้อนหลัง (REP บันทึกเป็นผู้รับเช็คเองเสมอ) |
| PATCH | `/cheques/:id` | ADMIN, MANAGER, ACCOUNTING | แก้สถานะ / วันที่ถึงบริษัท / วันที่นำฝาก (`depositedDate`) / วันที่เงินเข้า (`clearedDate`) / หมายเหตุ |

body บันทึกเช็ค

```json
{
  "chequeNo": "2045118",
  "bankName": "ธนาคารกรุงไทย",
  "bankBranch": "สาขาบางรัก",
  "amount": 32100,
  "chequeDate": "2026-11-30",
  "receivedDate": "2026-11-20",
  "hospitalId": "uuid",
  "deliveryMethod": "REP_PICKUP",
  "companyReceivedDate": "2026-11-22",
  "allocations": [{ "invoiceId": "uuid", "amount": 32100 }]
}
```

ค่า `deliveryMethod`: `REP_PICKUP`, `SENT_TO_COMPANY`, `REP_TO_COMPANY`, `HAND_DELIVERED`
ค่า `status` (PATCH): `RECEIVED`, `DEPOSITED`, `CLEARED`, `BOUNCED`, `RETURNED`

ลำดับสถานะ (ยกเว้น ADMIN ที่เปลี่ยนได้ทุกแบบ): `RECEIVED` → `DEPOSITED` หรือ `RETURNED`, `DEPOSITED` → `CLEARED` หรือ `BOUNCED` เปลี่ยนผิดลำดับตอบ 409
ถ้ามีคนเปลี่ยนสถานะไปก่อนระหว่างนั้น ตอบ 409 ให้โหลดหน้าใหม่
เปลี่ยนเป็น `DEPOSITED` ต้องส่ง `depositedDate` (ไม่ส่งตอบ 400 ยกเว้นเช็คเคยมีวันที่นำฝากอยู่แล้ว) วันที่นำฝากต้องไม่ก่อน `receivedDate` และถูกล้างเมื่อกลับไป `RECEIVED` หรือ `RETURNED`
เปลี่ยนเป็น `CLEARED` ต้องส่ง `clearedDate` (ไม่ส่งตอบ 400) วันที่เงินเข้าต้องไม่ก่อนวันที่นำฝาก (หรือวันที่รับเช็คถ้าไม่มี) และถูกล้างเมื่อเปลี่ยนเป็นสถานะอื่น เช็คที่เงินเข้าแล้วลบ `clearedDate` ไม่ได้ และ REP แก้ `clearedDate` ไม่ได้ (ตอบ 403)
วันที่รับเช็ค วันที่ถึงบริษัท วันที่นำฝาก วันที่เงินเข้า วันที่ได้รับเงิน วันที่ใบลดหนี้ วันที่ใบแจ้งหนี้ วันที่ส่ง และวันที่ออกใบเสร็จ ต้องไม่เกินวันนี้ (ตอบ 422)
รายงานที่ส่ง `as_of` นับเช็คว่าเงินเข้าเมื่อ `clearedDate` ≤ `as_of` และหักเฉพาะใบลดหนี้ที่ `issueDate` ≤ `as_of`

การตรวจสอบ: ยอดตัดชำระรวมต้อง ≤ ยอดเช็ค, แต่ละใบต้องเป็นของโรงพยาบาลเดียวกัน และ ≤ `unallocatedAmount` ของใบนั้น (เช็คที่รอขึ้นเงินก็นับแล้ว กันตัดชำระซ้ำ), จำนวนเงินทศนิยมไม่เกิน 2 ตำแหน่ง

## attachments

| Method | Path | สิทธิ์ | คำอธิบาย |
| --- | --- | --- | --- |
| POST | `/attachments` | ทุกคน (REP เฉพาะพื้นที่) | multipart: `entityType` (INVOICE/CHEQUE/CONTRACT/HOSPITAL), `entityId`, `file` ตรวจชนิดจากเนื้อไฟล์จริง และปรับนามสกุลให้ตรงกับชนิด |
| GET | `/attachments/:id/download?inline=true` | ทุกคน (REP เฉพาะพื้นที่) | ดาวน์โหลด/เปิดดูไฟล์ |
| DELETE | `/attachments/:id` | ADMIN, MANAGER | ลบไฟล์ |

- ต้องส่งช่อง `entityType` และ `entityId` ก่อนช่อง `file` ในฟอร์ม
- รับเฉพาะ PDF, JPEG, PNG, TIFF, WEBP ขนาด ≤ `MAX_UPLOAD_MB` (ค่าเริ่มต้น 10 MB) เกินขนาดตอบ 413
- ระบบตั้งชื่อไฟล์ที่เก็บเองตามชนิดไฟล์ ไม่ใช้ชื่อหรือนามสกุลที่ส่งมา

## reports

| Method | Path | คำอธิบาย |
| --- | --- | --- |
| GET | `/reports/overview` | KPI ทั้งหมด + aging + byRep + byCategory |
| GET | `/reports/aging` | ยอดค้างแบ่งช่วงอายุหนี้ |
| GET | `/reports/by-rep` | สรุปตามผู้แทน |
| GET | `/reports/by-hospital` | สรุปตามโรงพยาบาล |
| GET | `/reports/uninvoiced-periods` | งวดที่ถึงรอบแล้วยังไม่แจ้งหนี้ |
| GET | `/reports/unpaid-invoices?needs_cheque=true` | ใบแจ้งหนี้ที่เงินยังไม่เข้า (`needs_cheque=true` เอาเฉพาะใบที่ยังรับเช็คเพิ่มได้) |
| — | `POST /contracts`, `PATCH /contracts/:id` | รับ `periodDueDates: [{ periodNo, dueDate }]` เพิ่มได้ ใช้แก้วันควรวางบิลรายงวดพร้อมกับบันทึกสัญญา ใส่หลังสร้างงวดใหม่ จึงไม่หายเมื่อแก้เงื่อนไขสัญญา |
| PATCH | `/contracts/:id/periods/:periodId` | แก้วันควรวางบิลของงวดเดียว body `{ dueDate }` (ADMIN, MANAGER) เฉพาะงวดที่ยังไม่ออกใบแจ้งหนี้ และต้องไม่ก่อนวันเริ่มงวด |
| GET | `/reports/delivery-coverage` | ความครบถ้วนของการบันทึกการส่ง |
| GET | `/reports/payment-timeliness?as_of&province&rep_id` | ระยะเวลาที่โรงพยาบาลจ่ายเงิน นับเป็นเดือนตามปฏิทิน จากเดือนที่ออกใบแจ้งหนี้ถึงเดือนที่รับเช็คครบยอด ใบที่ยังไม่ได้เช็คนับถึงเดือนของ `as_of` ไม่นับใบแจ้งหนี้และสัญญาที่ยกเลิก คืน `hospitals` (สรุปต่อ รพ. มี `repId`, `province` และ `avgMonths` คิดจากใบที่ชำระครบรวมกับใบที่ค้างเลยกำหนด) และ `invoices` (รายใบ มี `months`, `paid`, `overdue`, `dueDate`) |
| GET | `/reports/audit-logs?action&entity_type&search` | บันทึกการใช้งาน (ADMIN) |

- ทุก endpoint ของ reports รับตัวกรอง `province` (`NONE` = ยังไม่ระบุจังหวัด), `rep_id`, `hospital_id`, `contract_id`, `date_from`, `date_to`
- `as_of` (YYYY-MM-DD) คำนวณย้อนหลัง ณ วันนั้น นับเฉพาะใบแจ้งหนี้ที่ออก เช็คที่รับ และการส่งที่เกิดขึ้นภายในวันนั้น ไม่ส่งจะใช้วันนี้ตามเวลาประเทศไทย
- REP เห็นเฉพาะข้อมูลของตัวเองเสมอ ไม่ว่าจะส่งตัวกรองอะไรมา


## รูปแบบ error

```json
{ "error": { "message": "รายละเอียดภาษาไทย", "code": "VALIDATION_ERROR", "details": [] } }
```

| HTTP | ความหมาย |
| --- | --- |
| 400 | ข้อมูลรูปแบบผิด เช่น JSON เสีย วันที่ไม่มีจริง ตัวเลขเกินช่วง หรือผิดเงื่อนไขทางธุรกิจ |
| 401 | ไม่ได้เข้าสู่ระบบ / token หมดอายุ / เปลี่ยนรหัสผ่านไปแล้ว |
| 403 | ตำแหน่งนี้ไม่มีสิทธิ์ |
| 404 | ไม่พบข้อมูล หรือเป็นข้อมูลนอกพื้นที่ของผู้แทน |
| 409 | ข้อมูลขัดแย้ง เช่น เลขที่ซ้ำ ออกใบแจ้งหนี้ซ้ำงวดเดิม ยกเลิกซ้ำ (ข้อความภาษาไทย) |
| 413 | ไฟล์ใหญ่เกินกำหนด |
| 422 | ข้อมูลไม่ผ่านการตรวจ (`VALIDATION_ERROR`) — `details` บอกฟิลด์ที่ผิด |
| 429 | ล็อกอินผิดหลายครั้ง ถูกล็อกชั่วคราว |

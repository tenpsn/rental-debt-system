# ระบบบันทึกและติดตามหนี้จากการเช่าเครื่อง (Rental Debt Tracking)

ระบบสำหรับบริษัทที่ให้เช่าเครื่องมือแพทย์แก่โรงพยาบาลรัฐ ใช้บันทึก**สัญญา/ใบสั่งจ้าง**, **งวดการเรียกเก็บ**, **ใบแจ้งหนี้**, **การจัดส่งเอกสาร** และ**เช็คที่รับชำระ** พร้อมรายงานสรุปภาพรวม รายผู้แทน รายโรงพยาบาล อายุหนี้ และรายการที่ยังไม่ได้ดำเนินการ

## ความสามารถหลัก

| กลุ่มงาน | รายละเอียด |
| --- | --- |
| สัญญา | สัญญาเช่า / ใบสั่งจ้าง / สัญญาระยะสั้น, เหมารายงวด (fixed rate) หรือจ่ายตามใช้ (pay per use), รอบจ่ายรายเดือน หรือทุก 10/15 วัน, สร้างงวดอัตโนมัติ, ต่อสัญญา |
| ใบแจ้งหนี้ | ออกใบแจ้งหนี้รายงวด หรือออกย้อนหลังหลายงวดพร้อมกัน, เลขรันอัตโนมัติ `INV-YYYYMM-NNNN`, ยกเลิกใบแจ้งหนี้ |
| การติดตามส่งเอกสาร | บันทึกทุกครั้งที่ส่ง (วิธีส่ง, ขนส่ง, เลขพัสดุ, ผู้รับ) ดูย้อนหลังได้ว่าไปเมื่อไร อย่างไร ถึงใคร |
| เช็ค | บันทึกเช็คพร้อมตัดชำระหลายใบแจ้งหนี้, ระบุวิธีนำส่ง (ผู้แทนเข้าไปรับ / รพ. ส่งมา / ผู้แทนนำส่งบริษัท), ติดตามสถานะ รับเช็ค → นำฝาก → เงินเข้า / เด้ง |
| ไฟล์แนบ | แนบ PDF ใบแจ้งหนี้ และไฟล์ scan เช็ค (PDF/รูปภาพ ≤ 10 MB) |
| รายงาน | ภาพรวม KPI, แยกตามผู้แทน, แยกตามโรงพยาบาล, อายุหนี้ 30/60/90/90+, ความครบถ้วนของการส่ง, งวดที่ยังไม่แจ้งหนี้, ใบแจ้งหนี้ที่ยังไม่ได้รับเช็ค, ส่งออก Excel |
| ผู้ใช้ | 4 บทบาท: ผู้ดูแลระบบ, ผู้จัดการ, ฝ่ายบัญชี, ผู้แทนพื้นที่ (เห็นเฉพาะพื้นที่ตัวเอง) |
| ตรวจสอบย้อนหลัง | ทุกการสร้าง/แก้ไข/อัปโหลด ถูกบันทึกใน `audit_logs` และไฟล์ log |

## เทคโนโลยี

- **PostgreSQL 14+** — ตาราง, view `v_invoice_receivable`, trigger `updated_at`
- **Node.js 20+ / Express 4** — REST API, JWT, Zod validation, Multer upload, Pino log
- **Angular 20** — standalone components, signals, Thai Buddhist-era date formatting

## เริ่มใช้งานเร็ว

ต้องติดตั้ง PostgreSQL ก่อน แล้วสร้างฐานข้อมูลเปล่าชื่อ `rental_debt`

```bash
cd backend
npm install
cp .env.example .env     # แก้ DB_PASSWORD และใส่ JWT_SECRET แบบสุ่ม (ดูวิธีสร้างในไฟล์)
psql -U postgres -d rental_debt -f db/schema.sql   # สร้างตาราง
npm run dev              # start API ที่ :3000
```

```bash
cd frontend
npm install
npm start                # http://localhost:4200 (proxy /api → localhost:3000)
```

หลังรัน `db/schema.sql` จะมีบัญชี admin@medrental.co.th รหัสผ่าน P@ssw0rd ดูหัวข้อ 7 ในคู่มือการติดตั้ง

> รายละเอียดการติดตั้งแบบ production (PostgreSQL จริง, Nginx, systemd) อยู่ใน `docs/01-คู่มือการติดตั้ง.md`
> รายละเอียดการใช้งานทุกหน้าจออยู่ใน `docs/02-คู่มือการใช้งาน.md`

## รันด้วย Docker

ระบบแยกเป็น 3 ส่วน คือ ฐานข้อมูล PostgreSQL 18 (`db`) หลังบ้าน (`backend`) และหน้าเว็บ (`frontend`)
เครื่องที่จะติดตั้งมีแค่ Docker ก็พอ ไม่ต้องลง PostgreSQL หรือ Node.js

```bash
# ครั้งแรก
cp .env.example .env                       # แล้วตั้ง DB_PASSWORD ให้เดายาก
cp backend/.env.example backend/.env       # แล้วตั้ง JWT_SECRET
docker compose up -d --build               # build และเปิดทั้ง 3 ส่วน
# เปิด http://<ที่อยู่เครื่อง>:4200  (API อยู่ที่ :3000/api)

docker compose ps                 # ดูสถานะทุกส่วน
docker compose logs -f backend    # ดู log ของ API
docker compose down               # ปิดระบบ ข้อมูลยังอยู่
```

- เปิดครั้งแรกที่ฐานข้อมูลยังว่าง ระบบจะสร้างตารางจาก `backend/db/schema.sql` ให้เอง พร้อมบัญชี admin เริ่มต้น
- ค่าฐานข้อมูลอ่านจาก `.env` ที่โฟลเดอร์หลัก ค่า DB ใน `backend/.env` ไม่ถูกใช้ตอนรันใน Docker
- ฐานข้อมูลไม่เปิดพอร์ตออกนอกเครื่อง มีแค่หลังบ้านที่เข้าได้
- หน้าเว็บ (nginx) เปิดที่พอร์ต 4200 และ API ที่พอร์ต 3000 เปลี่ยนได้ที่ `WEB_PORT` และ `API_PORT` ใน `.env`
- หน้าเว็บส่งคำขอ `/api` ต่อไปที่ backend ภายใน Docker เอง ส่วนพอร์ต 3000 เปิดไว้สำหรับเรียก API ตรง
- ถ้าเปิด `npm start` (4200) แบบเดิมพร้อมกัน พอร์ตจะชนกัน ให้ปิดอย่างใดอย่างหนึ่ง

### ที่เก็บข้อมูล

ข้อมูลทั้งหมดเก็บในโฟลเดอร์ `DATA_DIR` บนเครื่องจริง นอก Docker (ค่าเริ่มต้น `./data`)
ลบ container ลบ image หรือลง Docker ใหม่ ข้อมูลก็ไม่หาย

| โฟลเดอร์ | เก็บอะไร |
|---|---|
| `postgres/` | ไฟล์ฐานข้อมูล |
| `uploads/` | ไฟล์แนบ แยกตามประเภทเอกสาร แล้วแยกย่อยเป็น ปี/เดือน/วัน |
| `logs/` | log ของหลังบ้าน |

- ถ้าเซิร์ฟเวอร์มี partition แยกไว้เก็บข้อมูล ให้ตั้ง `DATA_DIR` ใน `.env` เช่น `DATA_DIR=/data/rental-debt`
- เซิร์ฟเวอร์ Linux ต้องให้สิทธิ์โฟลเดอร์ไฟล์แนบและ log กับผู้ใช้ของหลังบ้าน ก่อนเปิดครั้งแรก
  ```bash
  mkdir -p ./data/uploads ./data/logs && sudo chown -R 1000:1000 ./data/uploads ./data/logs
  ```
- ห้ามลบโฟลเดอร์ `DATA_DIR` และห้ามแก้ไฟล์ใน `postgres/` เอง

### ย้ายข้อมูลจากฐานข้อมูลเดิมเข้า Docker

1. เครื่องเดิม สำรองฐานข้อมูลออกเป็นไฟล์ (Windows)
   ```powershell
   & "C:\Program Files\PostgreSQL\18\bin\pg_dump.exe" -h localhost -U postgres -d rental_debt -Fc -f rental_debt.dump
   ```
2. คัดลอก `rental_debt.dump` และโฟลเดอร์ `data/uploads` (ไฟล์แนบ) ไปที่เครื่องใหม่
3. เครื่องใหม่ เปิดเฉพาะฐานข้อมูล แล้วนำข้อมูลเข้า (`--clean` จะลบตารางว่างที่สร้างไว้ก่อน แล้วใส่ของจริงแทน)
   ```bash
   docker compose up -d db
   docker compose exec -T db pg_restore -U postgres -d rental_debt --clean --if-exists --no-owner < rental_debt.dump
   docker compose up -d --build
   ```

### สำรองข้อมูลจากฐานข้อมูลใน Docker

```bash
docker compose exec -T db pg_dump -U postgres -d rental_debt -Fc > backup.dump
```

- สำรองไฟล์ dump คู่กับโฟลเดอร์ `uploads` เสมอ เพราะรายการไฟล์แนบอยู่ในฐานข้อมูล
- แก้โค้ดแล้วต้องรัน `docker compose up -d --build` ใหม่ ระหว่างพัฒนายังใช้ `npm run dev` / `npm start` แบบเดิมได้

## โครงสร้างโปรเจกต์

```
rental-debt-system/
├── backend/
│   ├── db/schema.sql        # schema ทั้งหมด (idempotent — รันซ้ำได้)
│   ├── src/                 # API (config, routes, services, middleware)
│   └── logs/, uploads/      # เกิดตอนรัน (ไม่ commit)
└── frontend/src/app/
    ├── core/                # models, api service, auth, interceptor, format
    ├── layout/              # shell (sidebar + topbar)
    └── pages/               # 13 หน้า: dashboard, contracts, invoices, cheques, ...
```

## เอกสาร

- [คู่มือการติดตั้ง](docs/01-คู่มือการติดตั้ง.md)
- [คู่มือการใช้งาน](docs/02-คู่มือการใช้งาน.md)
- [เอกสาร API](docs/03-API.md)

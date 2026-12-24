-- =============================================================================
-- ระบบบันทึกและติดตามหนี้จากการเช่าเครื่อง (Rental Debt Tracking System)
-- PostgreSQL schema  —  version 1.0
-- ใช้งาน: psql -U <user> -d rental_debt -f backend/db/schema.sql
-- =============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- running number สำหรับเลขที่ใบแจ้งหนี้
CREATE SEQUENCE IF NOT EXISTS invoice_no_seq START 1;

-- ---------------------------------------------------------------------------
-- ENUM types
-- ---------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('ADMIN', 'MANAGER', 'REP', 'ACCOUNTING');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE contract_type AS ENUM ('LEASE', 'PURCHASE_ORDER', 'SHORT_TERM');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE billing_cycle AS ENUM ('MONTHLY', 'EVERY_10_DAYS', 'EVERY_15_DAYS');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE pricing_mode AS ENUM ('FIXED', 'PAY_PER_USE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE contract_status AS ENUM ('DRAFT', 'ACTIVE', 'COMPLETED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE invoice_status AS ENUM ('DRAFT', 'ISSUED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE delivery_method AS ENUM (
    'COURIER_TO_REP',      -- บริษัทส่งผ่านขนส่งไปให้ผู้แทนพื้นที่
    'COURIER_TO_HOSPITAL', -- บริษัทส่งผ่านขนส่งไปที่โรงพยาบาลโดยตรง
    'HAND_TO_REP',         -- ผู้แทนมารับที่บริษัท
    'HAND_TO_HOSPITAL',    -- พนักงานนำไปส่งที่โรงพยาบาล
    'EMAIL',               -- ส่งทางอีเมล
    'POST'                 -- ไปรษณีย์
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE delivery_status AS ENUM ('IN_TRANSIT', 'DELIVERED', 'ACKNOWLEDGED', 'RETURNED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE cheque_status AS ENUM ('RECEIVED', 'DEPOSITED', 'CLEARED', 'BOUNCED', 'RETURNED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- ยกเลิกเช็คที่บันทึกผิดแทนการลบ เก็บประวัติไว้
ALTER TYPE cheque_status ADD VALUE IF NOT EXISTS 'CANCELLED';

DO $$ BEGIN
  CREATE TYPE cheque_delivery AS ENUM (
    'REP_PICKUP',       -- ผู้แทนเข้าไปรับที่โรงพยาบาล
    'SENT_TO_COMPANY',  -- โรงพยาบาลส่งมาที่บริษัท
    'REP_TO_COMPANY',   -- ผู้แทนนำเช็คเข้ามาที่บริษัท
    'HAND_DELIVERED'    -- นำส่งด้วยตนเอง
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------------------------------------------------------------------
-- ข้อมูลพื้นฐาน
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS regions (
  id          SERIAL PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- สิบภาคตามเขตที่บริษัทแบ่งให้ผู้แทน เลขท้ายคือลำดับที่แสดงในช่องเลือก
ALTER TABLE regions ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 99;
INSERT INTO regions (code, name, sort_order) VALUES
  ('NU', 'ภาคเหนือบน', 1),
  ('NL', 'ภาคเหนือล่าง', 2),
  ('C', 'ภาคกลาง', 3),
  ('W', 'ภาคตะวันตก', 4),
  ('E', 'ภาคตะวันออก', 5),
  ('NES', 'ภาคอีสานใต้', 6),
  ('NEN', 'ภาคอีสานเหนือ', 7),
  ('NEM', 'ภาคอีสาน', 8),
  ('S', 'ภาคใต้', 9),
  ('BKK', 'ส่วนกลาง', 10)
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, sort_order = EXCLUDED.sort_order;

CREATE TABLE IF NOT EXISTS users (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email          TEXT NOT NULL UNIQUE,
  password_hash  TEXT NOT NULL,
  full_name      TEXT NOT NULL,
  role           user_role NOT NULL DEFAULT 'REP',
  region_id      INTEGER REFERENCES regions(id) ON DELETE SET NULL,
  phone          TEXT,
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at  TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- เวลาที่เปลี่ยนรหัสผ่านล่าสุด token ที่ออกก่อนเวลานี้จะใช้ไม่ได้
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;

-- ลิงก์ตั้งรหัสผ่านที่ผู้ดูแลส่งให้ผู้ใช้ เก็บแค่ค่าแฮชของลิงก์ ใช้ได้ครั้งเดียวและมีวันหมดอายุ
ALTER TABLE users ADD COLUMN IF NOT EXISTS invite_token_hash TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS invite_expires_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_invite_token ON users(invite_token_hash) WHERE invite_token_hash IS NOT NULL;
-- ผู้ใช้ตั้งรหัสผ่านแล้วหรือยัง บัญชีที่สร้างโดยไม่ใส่รหัสจะเป็น FALSE จนกว่าจะตั้งรหัสจากลิงก์
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_set BOOLEAN NOT NULL DEFAULT TRUE;
-- เวลาที่ผู้ดูแลเปลี่ยนบทบาท token ที่ออกก่อนเวลานี้ใช้ไม่ได้ ทุกเครื่องต้องเข้าระบบใหม่
ALTER TABLE users ADD COLUMN IF NOT EXISTS sessions_revoked_at TIMESTAMPTZ;

-- เก็บอีเมลเป็นตัวพิมพ์เล็กเสมอ กันอีเมลซ้ำที่ต่างแค่ตัวพิมพ์
-- ถ้ามีคนใช้อีเมลเดียวกันอยู่แล้วจะไม่แตะ ให้ผู้ดูแลแก้เอง
UPDATE users u SET email = lower(u.email)
 WHERE u.email <> lower(u.email)
   AND NOT EXISTS (SELECT 1 FROM users o WHERE o.id <> u.id AND lower(o.email) = lower(u.email));

-- บัญชีผู้ดูแลระบบคนแรก รหัสผ่านเริ่มต้นคือ P@ssw0rd
-- สร้างเฉพาะตอนที่ยังไม่มีผู้ใช้ในระบบเลย เปลี่ยนอีเมลแล้วรันซ้ำ บัญชีนี้จะไม่กลับมาอีก
INSERT INTO users (email, password_hash, full_name, role)
SELECT 'admin@medrental.co.th', '$2a$10$Feh7DsVXiTMwSNaiJZNPTOt9ue.uM2j3MwAqgtimqGsi5R7rcXxqK', 'ผู้ดูแลระบบ', 'ADMIN'
 WHERE NOT EXISTS (SELECT 1 FROM users);

CREATE TABLE IF NOT EXISTS hospitals (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code           TEXT NOT NULL UNIQUE,          -- รหัสโรงพยาบาล / รหัสหน่วยงาน
  name           TEXT NOT NULL,
  hospital_type  TEXT,                          -- รพ.ศูนย์ / รพ.ทั่วไป / รพช. ฯลฯ
  province       TEXT,
  region_id      INTEGER REFERENCES regions(id) ON DELETE SET NULL,
  rep_id         UUID REFERENCES users(id) ON DELETE SET NULL,   -- ผู้แทนที่ดูแล
  address        TEXT,
  contact_name   TEXT,
  contact_phone  TEXT,
  contact_email  TEXT,
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_hospitals_region ON hospitals(region_id);
CREATE INDEX IF NOT EXISTS idx_hospitals_rep ON hospitals(rep_id);

-- จังหวัดทั้งหมดและภาคที่สังกัด ใช้หาภาคของโรงพยาบาลจากจังหวัด
-- ถ้าบริษัทย้ายจังหวัดไปภาคอื่น แก้รายการนี้แล้วรันไฟล์นี้ซ้ำ
CREATE TABLE IF NOT EXISTS provinces (
  name       TEXT PRIMARY KEY,
  region_id  INTEGER NOT NULL REFERENCES regions(id)
);
INSERT INTO provinces (name, region_id)
SELECT unnest(m.names), r.id
  FROM (VALUES
  ('NU', ARRAY['เชียงราย', 'เชียงใหม่', 'น่าน', 'แม่ฮ่องสอน', 'พะเยา', 'ลำปาง', 'ลำพูน']),
  ('NL', ARRAY['ตาก', 'สุโขทัย', 'กำแพงเพชร', 'พิษณุโลก', 'พิจิตร', 'แพร่', 'อุตรดิตถ์']),
  ('C', ARRAY['นครสวรรค์', 'อุทัยธานี', 'ชัยนาท', 'สระบุรี', 'ลพบุรี', 'เพชรบูรณ์', 'สิงห์บุรี', 'อ่างทอง', 'พระนครศรีอยุธยา']),
  ('W', ARRAY['นครปฐม', 'กาญจนบุรี', 'เพชรบุรี', 'ราชบุรี', 'สุพรรณบุรี', 'สมุทรสงคราม', 'ประจวบคีรีขันธ์']),
  ('E', ARRAY['ฉะเชิงเทรา', 'ชลบุรี', 'ระยอง', 'จันทบุรี', 'ตราด', 'นครนายก', 'ปราจีนบุรี', 'สระแก้ว']),
  ('NES', ARRAY['ชัยภูมิ', 'นครราชสีมา', 'บุรีรัมย์', 'สุรินทร์', 'ศรีสะเกษ', 'อุบลราชธานี']),
  ('NEN', ARRAY['เลย', 'หนองบัวลำภู', 'อุดรธานี', 'หนองคาย', 'บึงกาฬ', 'สกลนคร', 'มุกดาหาร', 'นครพนม']),
  ('NEM', ARRAY['ขอนแก่น', 'กาฬสินธุ์', 'ร้อยเอ็ด', 'ยโสธร', 'อำนาจเจริญ', 'มหาสารคาม']),
  ('S', ARRAY['ชุมพร', 'สุราษฎร์ธานี', 'นครศรีธรรมราช', 'พัทลุง', 'สงขลา', 'ปัตตานี', 'นราธิวาส', 'ยะลา', 'สตูล', 'ตรัง', 'กระบี่', 'พังงา', 'ระนอง', 'ภูเก็ต']),
  ('BKK', ARRAY['กรุงเทพมหานคร', 'นนทบุรี', 'ปทุมธานี', 'สมุทรปราการ', 'สมุทรสาคร'])
  ) AS m(region_code, names)
  JOIN regions r ON r.code = m.region_code
ON CONFLICT (name) DO UPDATE SET region_id = EXCLUDED.region_id;

-- ใส่ภาคให้โรงพยาบาลเองจากจังหวัด ทุกครั้งที่เพิ่มหรือแก้จังหวัด
-- จังหวัดว่างหรือไม่อยู่ในรายการ ภาคจะว่างด้วย
CREATE OR REPLACE FUNCTION set_hospital_region() RETURNS TRIGGER AS $$
BEGIN
  NEW.region_id = (SELECT p.region_id FROM provinces p WHERE p.name = TRIM(NEW.province));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_hospital_region ON hospitals;
CREATE TRIGGER trg_hospital_region BEFORE INSERT OR UPDATE OF province, region_id ON hospitals
  FOR EACH ROW EXECUTE FUNCTION set_hospital_region();

-- ปรับภาคของโรงพยาบาลเดิมให้ตรงกับรายการจังหวัด
UPDATE hospitals h SET region_id = p.region_id
  FROM provinces p WHERE p.name = TRIM(h.province) AND h.region_id IS DISTINCT FROM p.region_id;

-- ลบภาคแบบเดิมที่ถูกแบ่งย่อยแล้ว ถ้ายังมีผู้ใช้หรือโรงพยาบาลอ้างถึงอยู่จะเก็บไว้ก่อน
DELETE FROM regions r
 WHERE r.code IN ('N', 'NE')
   AND NOT EXISTS (SELECT 1 FROM users u WHERE u.region_id = r.id)
   AND NOT EXISTS (SELECT 1 FROM hospitals h WHERE h.region_id = r.id);

-- ---------------------------------------------------------------------------
-- สัญญาเช่า / ใบสั่งซื้อ
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS contracts (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_no         TEXT NOT NULL UNIQUE,
  hospital_id         UUID NOT NULL REFERENCES hospitals(id) ON DELETE RESTRICT,
  contract_type       contract_type NOT NULL DEFAULT 'LEASE',
  title               TEXT,
  start_date          DATE NOT NULL,
  end_date            DATE NOT NULL,
  billing_cycle       billing_cycle NOT NULL DEFAULT 'MONTHLY',
  pricing_mode        pricing_mode NOT NULL DEFAULT 'FIXED',
  period_amount       NUMERIC(14,2),            -- ค่าเช่าต่องวด (แบบ FIXED)
  unit_price          NUMERIC(14,2),            -- ราคาต่อหน่วย (แบบ PAY_PER_USE เช่น บาท/ภาพ)
  unit_name           TEXT,                     -- ชื่อหน่วย เช่น 'ภาพ', 'ครั้ง', 'รายการ'
  payment_term_days   INTEGER NOT NULL DEFAULT 30,
  vat_rate            NUMERIC(5,2) NOT NULL DEFAULT 7,
  status              contract_status NOT NULL DEFAULT 'ACTIVE',
  note                TEXT,
  created_by          UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_contract_dates CHECK (end_date >= start_date),
  CONSTRAINT chk_fixed_amount CHECK (pricing_mode <> 'FIXED' OR period_amount IS NOT NULL),
  CONSTRAINT chk_ppu_unit CHECK (pricing_mode <> 'PAY_PER_USE' OR unit_price IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_contracts_hospital ON contracts(hospital_id);
CREATE INDEX IF NOT EXISTS idx_contracts_status ON contracts(status);
-- เลิกใช้ปุ่มต่อสัญญาแล้ว ลบช่องที่เคยเก็บว่าต่อมาจากสัญญาไหน
ALTER TABLE contracts DROP COLUMN IF EXISTS renewal_of_id;

-- เครื่องที่ให้เช่า (1 สัญญามีได้หลายเครื่อง)
CREATE TABLE IF NOT EXISTS equipment (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id  UUID NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  model        TEXT,
  serial_no    TEXT,
  qty          INTEGER NOT NULL DEFAULT 1,
  note         TEXT
);
CREATE INDEX IF NOT EXISTS idx_equipment_contract ON equipment(contract_id);
-- ราคาต่อหน่วยของแต่ละรายการตามที่กรอก และลำดับที่กรอก ว่างคือรวมอยู่ในราคารายการอื่น
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS unit_price NUMERIC(16,4);
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS line_no INTEGER GENERATED ALWAYS AS IDENTITY;

-- งวดการเรียกเก็บ (สร้างอัตโนมัติจากช่วงสัญญา + รอบการจ่าย)
CREATE TABLE IF NOT EXISTS contract_periods (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id      UUID NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  period_no        INTEGER NOT NULL,
  period_start     DATE NOT NULL,
  period_end       DATE NOT NULL,
  due_date         DATE NOT NULL,               -- วันครบกำหนดชำระ
  expected_amount  NUMERIC(14,2),               -- NULL = pay per use (ทราบยอดตอนออกใบแจ้งหนี้)
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_contract_period UNIQUE (contract_id, period_no),
  CONSTRAINT chk_period_dates CHECK (period_end >= period_start)
);
CREATE INDEX IF NOT EXISTS idx_periods_contract ON contract_periods(contract_id);
CREATE INDEX IF NOT EXISTS idx_periods_due ON contract_periods(due_date);

-- ---------------------------------------------------------------------------
-- ใบแจ้งหนี้
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS invoices (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_no    TEXT NOT NULL UNIQUE,
  hospital_id   UUID NOT NULL REFERENCES hospitals(id) ON DELETE RESTRICT,
  contract_id   UUID NOT NULL REFERENCES contracts(id) ON DELETE RESTRICT,
  period_id     UUID REFERENCES contract_periods(id) ON DELETE SET NULL,
  issue_date    DATE NOT NULL DEFAULT CURRENT_DATE,
  due_date      DATE NOT NULL,
  amount        NUMERIC(14,2) NOT NULL,          -- ยอดก่อน VAT
  vat_amount    NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_amount  NUMERIC(14,2) NOT NULL,          -- ยอดรวม
  usage_qty     NUMERIC(14,2),                   -- จำนวนหน่วย (pay per use) เช่น จำนวนภาพ
  status        invoice_status NOT NULL DEFAULT 'ISSUED',
  note          TEXT,
  created_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_invoice_amount CHECK (amount >= 0 AND total_amount >= 0)
);
CREATE INDEX IF NOT EXISTS idx_invoices_contract ON invoices(contract_id);
CREATE INDEX IF NOT EXISTS idx_invoices_hospital ON invoices(hospital_id);
CREATE INDEX IF NOT EXISTS idx_invoices_issue ON invoices(issue_date);
-- ใบที่ออกแทนใบเดิมตอนยกเลิกหรือลดหนี้ ชี้กลับไปที่ใบเดิม
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS replaces_invoice_id UUID REFERENCES invoices(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_invoices_replaces ON invoices(replaces_invoice_id);
-- ยอดที่ลดหนี้แล้ว รวม VAT และก่อน VAT ยอดของใบเดิมไม่ถูกแก้
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS credit_total NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS credit_net NUMERIC(16,4) NOT NULL DEFAULT 0;
-- 1 งวด ออกใบแจ้งหนี้ได้ 1 ใบ ยกเลิกแล้วออกใหม่ได้
-- ยกเว้นใบที่ออกแทนใบเดิม แบ่งเป็นหลายใบในงวดเดียวกันได้
DROP INDEX IF EXISTS uq_invoice_active_period;
CREATE UNIQUE INDEX IF NOT EXISTS uq_invoice_single_period
  ON invoices(period_id) WHERE status <> 'CANCELLED' AND period_id IS NOT NULL AND replaces_invoice_id IS NULL;

-- ใบลดหนี้ ออกจากใบแจ้งหนี้ 1 ใบ ลดเต็มยอดหรือบางส่วนก็ได้
CREATE TABLE IF NOT EXISTS credit_notes (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  credit_note_no  TEXT NOT NULL UNIQUE,
  invoice_id      UUID NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  issue_date      DATE NOT NULL,
  reason          TEXT NOT NULL,
  amount          NUMERIC(16,4) NOT NULL,
  vat_amount      NUMERIC(16,4) NOT NULL DEFAULT 0,
  total_amount    NUMERIC(14,2) NOT NULL CHECK (total_amount > 0),
  created_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_credit_notes_invoice ON credit_notes(invoice_id);

-- รายการสินค้าของใบแจ้งหนี้ ใบเก่าและใบจาก Access ไม่มีรายการ ใช้ข้อความรายละเอียดแทน
CREATE TABLE IF NOT EXISTS invoice_items (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id   UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  line_no      INTEGER GENERATED ALWAYS AS IDENTITY,
  name         TEXT NOT NULL,
  model        TEXT,
  serial_no    TEXT,
  qty          INTEGER NOT NULL DEFAULT 1,
  note         TEXT
);
CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice ON invoice_items(invoice_id);
ALTER TABLE invoice_items ADD COLUMN IF NOT EXISTS unit_price NUMERIC(16,4);
-- ราคาในรายการของใบนี้กรอกแบบรวม VAT แล้วหรือไม่
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS price_includes_vat BOOLEAN NOT NULL DEFAULT FALSE;

-- ประวัติการจัดส่งใบแจ้งหนี้ (สอบย้อนหลังได้ว่า ส่งเมื่อไร วิธีใด ถึงใคร)
CREATE TABLE IF NOT EXISTS invoice_deliveries (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id      UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  delivered_on    DATE NOT NULL DEFAULT CURRENT_DATE,
  method          delivery_method NOT NULL,
  status          delivery_status NOT NULL DEFAULT 'DELIVERED',
  recipient_type  TEXT NOT NULL DEFAULT 'REP',   -- REP | HOSPITAL | OTHER
  recipient_name  TEXT,
  courier_name    TEXT,
  tracking_no     TEXT,
  note            TEXT,
  recorded_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_deliveries_invoice ON invoice_deliveries(invoice_id);

-- ---------------------------------------------------------------------------
-- เช็ค และการตัดชำระ
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cheques (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cheque_no              TEXT NOT NULL,
  bank_name              TEXT NOT NULL,
  bank_branch            TEXT,
  amount                 NUMERIC(14,2) NOT NULL,
  cheque_date            DATE NOT NULL,           -- วันที่หน้าเช็ค
  received_date          DATE NOT NULL,           -- วันที่รับเช็ค
  received_by            UUID REFERENCES users(id) ON DELETE SET NULL,   -- ผู้แทนผู้รับ
  hospital_id            UUID NOT NULL REFERENCES hospitals(id) ON DELETE RESTRICT,
  delivery_method        cheque_delivery NOT NULL DEFAULT 'REP_PICKUP',
  company_received_date  DATE,                    -- วันที่เช็คเข้าถึงบริษัท
  status                 cheque_status NOT NULL DEFAULT 'RECEIVED',
  note                   TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_cheque_amount CHECK (amount > 0),
  CONSTRAINT uq_cheque_no_bank UNIQUE (bank_name, cheque_no)
);
-- วันที่นำเช็คเข้าฝากธนาคาร บันทึกตอนเปลี่ยนสถานะเป็นนำฝากแล้ว
ALTER TABLE cheques ADD COLUMN IF NOT EXISTS deposited_date DATE;
-- วันที่เงินเข้าบัญชี บันทึกตอนเปลี่ยนสถานะเป็นเงินเข้าแล้ว รายงานย้อนหลังใช้วันนี้
ALTER TABLE cheques ADD COLUMN IF NOT EXISTS cleared_date DATE;
-- เช็คที่เงินเข้าก่อนมีช่องนี้ ใช้วันที่แก้ไขล่าสุดแทน
UPDATE cheques SET cleared_date = GREATEST(received_date, (updated_at AT TIME ZONE 'Asia/Bangkok')::date)
 WHERE status = 'CLEARED' AND cleared_date IS NULL;
CREATE INDEX IF NOT EXISTS idx_cheques_hospital ON cheques(hospital_id);
CREATE INDEX IF NOT EXISTS idx_cheques_received ON cheques(received_date);

CREATE TABLE IF NOT EXISTS cheque_allocations (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cheque_id   UUID NOT NULL REFERENCES cheques(id) ON DELETE CASCADE,
  invoice_id  UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  amount      NUMERIC(14,2) NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_allocation UNIQUE (cheque_id, invoice_id),
  CONSTRAINT chk_allocation_amount CHECK (amount > 0)
);
CREATE INDEX IF NOT EXISTS idx_alloc_invoice ON cheque_allocations(invoice_id);

-- ---------------------------------------------------------------------------
-- ไฟล์แนบ (PDF ใบแจ้งหนี้ / scan เช็ค)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS attachments (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type  TEXT NOT NULL CHECK (entity_type IN ('INVOICE', 'CHEQUE', 'CONTRACT', 'HOSPITAL', 'PAYMENT')),
  entity_id    UUID NOT NULL,
  file_name    TEXT NOT NULL,        -- ชื่อไฟล์เดิม
  stored_name  TEXT NOT NULL,        -- ชื่อไฟล์บนดิสก์ (uuid)
  mime_type    TEXT NOT NULL,
  size_bytes   BIGINT NOT NULL,
  uploaded_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_attachments_entity ON attachments(entity_type, entity_id);

-- ---------------------------------------------------------------------------
-- Audit log (เก็บทุกการเปลี่ยนแปลงข้อมูล)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_logs (
  id           BIGSERIAL PRIMARY KEY,
  actor_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_email  TEXT,
  action       TEXT NOT NULL,
  entity_type  TEXT NOT NULL,
  entity_id    TEXT,
  payload      JSONB,
  ip_address   TEXT,
  user_agent   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);

-- ---------------------------------------------------------------------------
-- Trigger: updated_at
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['users','hospitals','contracts','invoices','cheques'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_touch_%1$s ON %1$s', t);
    EXECUTE format('CREATE TRIGGER trg_touch_%1$s BEFORE UPDATE ON %1$s
                    FOR EACH ROW EXECUTE FUNCTION touch_updated_at()', t);
  END LOOP;
END $$;

COMMIT;

-- ---------------------------------------------------------------------------
-- ส่วนที่เพิ่มให้ใช้งานได้เหมือนโปรแกรม Access เดิม รันซ้ำได้
-- ---------------------------------------------------------------------------
-- ใบแจ้งหนี้ออกได้โดยไม่ต้องมีสัญญา เช่น ใบขายเครื่อง
ALTER TABLE invoices ALTER COLUMN contract_id DROP NOT NULL;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS period_label TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS seller_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS vat_rate NUMERIC(5,2);
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS wht_rate NUMERIC(5,2) NOT NULL DEFAULT 0;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS wht_amount NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS payment_term_days INTEGER;
CREATE INDEX IF NOT EXISTS idx_invoices_issue_date ON invoices(issue_date);

-- รับชำระแบบไม่ใช่เช็ค เช่น โอนเงิน หรือเงินสด
DO $$ BEGIN
  CREATE TYPE payment_method AS ENUM ('TRANSFER', 'CASH', 'OTHER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS invoice_payments (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id   UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  paid_on      DATE NOT NULL,
  method       payment_method NOT NULL DEFAULT 'TRANSFER',
  amount       NUMERIC(14,2) NOT NULL,
  reference    TEXT,
  note         TEXT,
  recorded_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_payment_amount CHECK (amount > 0)
);
CREATE INDEX IF NOT EXISTS idx_invoice_payments_invoice ON invoice_payments(invoice_id);

-- แนบไฟล์สลิปโอนเงินกับรายการรับชำระได้
ALTER TABLE attachments DROP CONSTRAINT IF EXISTS attachments_entity_type_check;
ALTER TABLE attachments ADD CONSTRAINT attachments_entity_type_check
  CHECK (entity_type IN ('INVOICE', 'CHEQUE', 'CONTRACT', 'HOSPITAL', 'PAYMENT'));

-- ยึดข้อมูลตาม Access เป็นหลัก ช่องที่ Access ไม่มี ไม่บังคับกรอกทั้งระบบ
ALTER TABLE invoices ALTER COLUMN issue_date DROP NOT NULL;
ALTER TABLE invoices ALTER COLUMN issue_date DROP DEFAULT;
ALTER TABLE hospitals ALTER COLUMN code DROP NOT NULL;
ALTER TABLE contracts ALTER COLUMN hospital_id DROP NOT NULL;
ALTER TABLE contracts ALTER COLUMN start_date DROP NOT NULL;
ALTER TABLE contracts ALTER COLUMN end_date DROP NOT NULL;
-- ยอดต่องวดและราคาต่อหน่วยของสัญญาไม่บังคับ เพราะสัญญาใน Access ไม่มียอด
ALTER TABLE contracts DROP CONSTRAINT IF EXISTS chk_fixed_amount;
ALTER TABLE contracts DROP CONSTRAINT IF EXISTS chk_ppu_unit;
-- เลขที่สัญญาใน Access ซ้ำกันได้
ALTER TABLE contracts DROP CONSTRAINT IF EXISTS contracts_contract_no_key;
CREATE INDEX IF NOT EXISTS idx_contracts_contract_no ON contracts(contract_no);
ALTER TABLE invoice_payments ALTER COLUMN paid_on DROP NOT NULL;
ALTER TABLE invoice_payments ALTER COLUMN method DROP NOT NULL;
ALTER TABLE invoice_payments ALTER COLUMN method DROP DEFAULT;

-- ข้อมูลที่ Access มี แต่ระบบเดิมไม่มีที่เก็บ
-- หัก ณ ที่จ่าย ใน Access มีแค่ติ๊ก ไม่มีอัตราและยอด
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS wht_flag BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS contract_name TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS seller_name TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS status_text TEXT;
UPDATE invoices SET wht_flag = TRUE WHERE wht_amount > 0 AND NOT wht_flag;
-- ยอดก่อน VAT และ VAT เก็บทศนิยม 4 ตำแหน่งเหมือน Access ยอดรวมยังเป็น 2 ตำแหน่ง
-- ต้องลบ view ก่อนเปลี่ยนชนิดข้อมูล view จะถูกสร้างใหม่ด้านล่าง
DROP VIEW IF EXISTS v_invoice_receivable;
ALTER TABLE invoices ALTER COLUMN amount TYPE NUMERIC(16,4);
ALTER TABLE invoices ALTER COLUMN vat_amount TYPE NUMERIC(16,4);
-- ราคาในสัญญาเก็บก่อน VAT เสมอ ใช้ทศนิยม 4 ตำแหน่ง ราคาที่ถอด VAT ออกแล้วจะคิดกลับได้ยอดเดิมพอดี
ALTER TABLE contracts ALTER COLUMN period_amount TYPE NUMERIC(16,4);
ALTER TABLE contracts ALTER COLUMN unit_price TYPE NUMERIC(16,4);
ALTER TABLE contract_periods ALTER COLUMN expected_amount TYPE NUMERIC(16,4);
-- ผู้ใช้กรอกราคาแบบรวม VAT หรือไม่ ใช้แสดงในฟอร์มให้ตรงกับที่กรอก
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS price_includes_vat BOOLEAN NOT NULL DEFAULT FALSE;
-- หัก ณ ที่จ่ายเป็นเปอร์เซ็นต์ ใช้เป็นค่าตั้งต้นตอนออกใบแจ้งหนี้ของสัญญา
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS wht_rate NUMERIC(5,2) NOT NULL DEFAULT 0;
-- หมวดที่พิมพ์เองใน Access ซึ่งไม่ตรงกับรหัสหมวด เก็บข้อความไว้ตามที่พิมพ์
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS category_text TEXT;

-- รอบการนำเข้าจาก Access ใช้ลบเฉพาะชุดที่นำเข้าแล้วนำเข้าใหม่ได้ โดยไม่กระทบข้อมูลที่กรอกในระบบ
ALTER TABLE hospitals ADD COLUMN IF NOT EXISTS import_batch TEXT;
-- ชื่อชุดที่เติมจังหวัดและภาคจากรายชื่อกระทรวง ใช้ย้อนกลับได้ทั้งชุด
ALTER TABLE hospitals ADD COLUMN IF NOT EXISTS geo_batch TEXT;
-- โรงพยาบาลในกลุ่ม NMA โคราช ติ๊กเลือกได้ในหน้าโรงพยาบาล
-- ติ๊กแห่งเดิมให้ครั้งเดียวตอนเพิ่มช่องนี้ รันซ้ำแล้วไม่ทับที่ผู้ใช้เลือกไว้
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'hospitals' AND column_name = 'is_nma') THEN
    ALTER TABLE hospitals ADD COLUMN is_nma BOOLEAN NOT NULL DEFAULT FALSE;
    UPDATE hospitals SET is_nma = TRUE
     WHERE name ~ '^\s*(โรงพยาบาล|โรงพาบาล|รพ)'
       AND name ~ 'ขามทะเลสอ|ขามสะแกแสง|(พยาบาล|รพ\.)\s*คง(?![ก-๙])|ครบุรี|จักราช|ชุมพวง|ด่านขุนทด|หลวงพ่อคูณ|บัวลาย|บัวใหญ่|บ้านเหลื่อม|ประทาย|ปักธงชัย|พระทองคำ|ปากช่องนานา|มกุฏคีรีวัน|ลำทะเมนชัย|วังน้ำเขียว|สีดา|สูงเนิน|หนองบุญมาก|ห้วยแถลง|เฉลิมพระเกียรติ\s*นครราชสีมา|เทพรัตน์นครราชสีมา|เทพารักษ์|เมืองยาง|เสิงสาง|แก้งสนามนาง|โชคชัย|โนนสูง|โนนแดง|โนนไทย|สีคิ้ว|ตำบลมะค่า';
  END IF;
END $$;
-- ชื่อชุดที่เติมลูกค้าและค่าเช่าของสัญญาจากใบแจ้งหนี้ ใช้ย้อนกลับได้ทั้งชุด
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS fill_batch TEXT;
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS import_batch TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS import_batch TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS import_row INTEGER;
ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS import_batch TEXT;
CREATE INDEX IF NOT EXISTS idx_invoices_import_batch ON invoices(import_batch) WHERE import_batch IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Views คำนวณสถานะ (ใช้ร่วมกันทั้ง API และรายงาน)
-- ---------------------------------------------------------------------------
-- due_date ของงวด คือวันควรวางบิล ระบบใส่วันสิ้นงวดให้ตอนสร้างงวด
-- ผู้ใช้แก้วันเองได้ จึงห้ามตั้งค่าทับในไฟล์นี้

-- วันครบกำหนดนับจากวันที่โรงพยาบาลได้รับครั้งแรก บวกเครดิตเทอม การส่งให้ผู้แทนไม่นับ
-- ถ้าโรงพยาบาลยังไม่ได้รับจะไม่มีวันครบกำหนด รันซ้ำได้ ค่าจะคำนวณใหม่ให้ตรงเสมอ
ALTER TABLE invoices ALTER COLUMN due_date DROP NOT NULL;
UPDATE invoices i SET due_date = r.due
  FROM (
    SELECT i2.id,
           (SELECT MIN(d.delivered_on) FROM invoice_deliveries d
             WHERE d.invoice_id = i2.id AND d.status IN ('DELIVERED', 'ACKNOWLEDGED')
               AND d.recipient_type = 'HOSPITAL')
           + COALESCE(c.payment_term_days, i2.payment_term_days, 30) AS due
      FROM invoices i2 LEFT JOIN contracts c ON c.id = i2.contract_id
  ) r
 WHERE r.id = i.id AND i.due_date IS DISTINCT FROM r.due;

-- ยอดที่ถือว่าชำระแล้ว นับรวม เช็ค เงินโอน และยอดหัก ณ ที่จ่าย
-- ใบที่ไม่มีสัญญาก็ต้องแสดง จึงต่อกับสัญญาแบบไม่บังคับ
-- หมวดหมู่สินค้าที่เลือกในใบแจ้งหนี้ที่สร้างในเว็บ ใบจาก Access ไม่มีค่านี้
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS group_code TEXT;
-- หมวดหมู่สินค้าของสัญญา ต้องมีก่อนสร้างวิว ส่วนการผูกกับตารางหมวดใส่ท้ายไฟล์
ALTER TABLE contracts ADD COLUMN IF NOT EXISTS group_code TEXT;

DROP VIEW IF EXISTS v_invoice_receivable;
CREATE VIEW v_invoice_receivable AS
SELECT
  i.id, i.invoice_no, i.hospital_id, i.contract_id, i.period_id,
  i.issue_date, i.due_date, i.amount, i.vat_amount, i.total_amount,
  i.usage_qty, i.status, i.note, i.created_at,
  h.name AS hospital_name, h.code AS hospital_code,
  h.rep_id, h.region_id,
  c.contract_no, c.pricing_mode, COALESCE(c.payment_term_days, i.payment_term_days, 30) AS payment_term_days,
  p.period_no, p.period_start, p.period_end,
  (COALESCE(chq.allocated, 0) + COALESCE(oth.paid, 0) + i.wht_amount)::numeric(14,2) AS allocated_amount,
  (COALESCE(chq.cleared, 0) + COALESCE(oth.paid, 0) + i.wht_amount)::numeric(14,2)   AS cleared_amount,
  (COALESCE(chq.allocated, 0) + COALESCE(oth.paid, 0))::numeric(14,2)               AS cheque_received_amount,
  -- หนี้ค้างนับจากเช็คที่เงินเข้าแล้ว เงินโอน และยอดหัก ณ ที่จ่าย
  (i.total_amount - i.credit_total - COALESCE(chq.cleared, 0) - COALESCE(oth.paid, 0) - i.wht_amount)::numeric(14,2) AS outstanding_amount,
  -- วันที่โรงพยาบาลได้รับครั้งแรก และขั้นตอนการส่งล่าสุด
  deliv.hospital_received_on,
  deliv.delivery_stage,
  COALESCE(deliv.delivery_count, 0) AS delivery_count,
  COALESCE(att.attachment_count, 0) AS attachment_count,
  CASE
    WHEN i.status = 'CANCELLED' THEN 'CANCELLED'
    WHEN COALESCE(chq.cleared, 0) + COALESCE(oth.paid, 0) + i.wht_amount >= i.total_amount - i.credit_total THEN 'PAID'
    WHEN COALESCE(chq.allocated, 0) + COALESCE(oth.paid, 0) + i.wht_amount >= i.total_amount - i.credit_total THEN 'AWAITING_CLEARANCE'
    -- ชำระบางส่วน นับเฉพาะเงินที่เข้าแล้ว ถ้ามีแค่เช็คที่ยังไม่เข้า ถือว่ารอเงินเข้า
    WHEN COALESCE(chq.cleared, 0) + COALESCE(oth.paid, 0) > 0 THEN 'PARTIAL'
    WHEN COALESCE(chq.allocated, 0) > 0 THEN 'AWAITING_CLEARANCE'
    WHEN deliv.hospital_received_on IS NOT NULL THEN 'SENT'
    ELSE 'NOT_SENT'
  END AS payment_state,
  COALESCE(GREATEST(CURRENT_DATE - i.due_date, 0), 0) AS days_overdue,
  u.full_name AS rep_name,
  -- ยอดที่ยังรับเช็คมาตัดได้ นับเช็คที่รับแล้วทุกใบที่ยังไม่เด้ง กันตัดชำระซ้ำ
  (i.total_amount - i.credit_total - COALESCE(chq.allocated, 0) - COALESCE(oth.paid, 0) - i.wht_amount)::numeric(14,2) AS unallocated_amount,
  i.description, i.period_label,
  -- ผู้ขาย ใช้ผู้ใช้ที่เลือกไว้ก่อน ถ้าไม่มีใช้ชื่อที่พิมพ์มาจาก Access แล้วจึงใช้ผู้แทนของลูกค้า
  i.seller_id, COALESCE(s.full_name, i.seller_name, u.full_name) AS seller_name,
  i.vat_rate, i.wht_rate, i.wht_amount,
  COALESCE(oth.paid, 0)::numeric(14,2) AS other_paid_amount,
  oth.last_paid_on,
  c.title AS contract_title, c.group_code AS contract_group,
  i.wht_flag, i.contract_name AS contract_name_text, i.status_text,
  i.category_text, i.import_batch, i.group_code,
  -- ยอดที่ลดหนี้แล้ว และยอดของใบหลังหักใบลดหนี้
  i.credit_total,
  (i.amount - i.credit_net) AS billed_net,
  (i.total_amount - i.credit_total) AS billed_total
FROM invoices i
JOIN hospitals h ON h.id = i.hospital_id
LEFT JOIN users u ON u.id = h.rep_id
LEFT JOIN users s ON s.id = i.seller_id
LEFT JOIN contracts c ON c.id = i.contract_id
LEFT JOIN contract_periods p ON p.id = i.period_id
LEFT JOIN LATERAL (
  SELECT
    SUM(a.amount) AS allocated,
    SUM(CASE WHEN ch.status = 'CLEARED' THEN a.amount ELSE 0 END) AS cleared
  FROM cheque_allocations a
  JOIN cheques ch ON ch.id = a.cheque_id
  WHERE a.invoice_id = i.id AND ch.status NOT IN ('BOUNCED', 'RETURNED', 'CANCELLED')
) chq ON TRUE
LEFT JOIN LATERAL (
  SELECT SUM(ip.amount) AS paid, MAX(ip.paid_on) AS last_paid_on
  FROM invoice_payments ip
  WHERE ip.invoice_id = i.id
) oth ON TRUE
LEFT JOIN LATERAL (
  SELECT
    x.hospital_received_on,
    x.delivery_count,
    -- ถึงโรงพยาบาลแล้วให้คงไว้ ถ้ายังไม่ถึงดูจากการส่งครั้งล่าสุด
    CASE WHEN x.hospital_received_on IS NOT NULL THEN 'HOSPITAL' ELSE x.latest_stage END AS delivery_stage
  FROM (
    SELECT
      MIN(d.delivered_on) FILTER (WHERE d.status IN ('DELIVERED', 'ACKNOWLEDGED') AND d.recipient_type = 'HOSPITAL') AS hospital_received_on,
      COUNT(*) FILTER (WHERE d.status <> 'RETURNED') AS delivery_count,
      (ARRAY_AGG(CASE
         WHEN d.status IN ('RETURNED', 'IN_TRANSIT') THEN d.status::text
         WHEN d.recipient_type = 'REP' THEN 'AT_REP'
         ELSE 'OTHER'
       END ORDER BY d.delivered_on DESC, d.created_at DESC))[1] AS latest_stage
    FROM invoice_deliveries d
    WHERE d.invoice_id = i.id
  ) x
) deliv ON TRUE
LEFT JOIN LATERAL (
  SELECT COUNT(*) AS attachment_count
  FROM attachments at
  WHERE at.entity_type = 'INVOICE' AND at.entity_id = i.id
) att ON TRUE;

-- ---------------------------------------------------------------------------
-- ใบเสร็จรับเงิน และใบกำกับภาษีพร้อมใบเสร็จ ออกหลังโรงพยาบาลจ่ายเงินครบ รันซ้ำได้
-- ---------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE receipt_type AS ENUM ('RECEIPT', 'TAX_INVOICE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ใบเสร็จ 1 ใบ รวมใบแจ้งหนี้ของโรงพยาบาลเดียวกันได้หลายใบ
CREATE TABLE IF NOT EXISTS receipts (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_no     TEXT NOT NULL UNIQUE,
  receipt_type   receipt_type NOT NULL,
  hospital_id    UUID NOT NULL REFERENCES hospitals(id) ON DELETE RESTRICT,
  issue_date     DATE NOT NULL,
  amount         NUMERIC(16,4) NOT NULL,
  vat_amount     NUMERIC(16,4) NOT NULL DEFAULT 0,
  total_amount   NUMERIC(14,2) NOT NULL,
  status         TEXT NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'CANCELLED')),
  note           TEXT,
  cancel_reason  TEXT,
  cancelled_at   TIMESTAMPTZ,
  cancelled_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  created_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_receipts_hospital ON receipts(hospital_id);
CREATE INDEX IF NOT EXISTS idx_receipts_issue_date ON receipts(issue_date);
DROP TRIGGER IF EXISTS trg_touch_receipts ON receipts;
CREATE TRIGGER trg_touch_receipts BEFORE UPDATE ON receipts FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ใบแจ้งหนี้ที่อยู่ในใบเสร็จแต่ละใบ
-- is_active เป็นเท็จเมื่อใบเสร็จถูกยกเลิก ใบแจ้งหนี้นั้นจึงออกใบเสร็จใหม่ได้
CREATE TABLE IF NOT EXISTS receipt_items (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id    UUID NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
  invoice_id    UUID NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  amount        NUMERIC(16,4) NOT NULL,
  vat_amount    NUMERIC(16,4) NOT NULL DEFAULT 0,
  total_amount  NUMERIC(14,2) NOT NULL,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  CONSTRAINT uq_receipt_item UNIQUE (receipt_id, invoice_id)
);
CREATE INDEX IF NOT EXISTS idx_receipt_items_invoice ON receipt_items(invoice_id);
-- ใบแจ้งหนี้ 1 ใบ มีใบเสร็จที่ยังไม่ยกเลิกได้ใบเดียว
CREATE UNIQUE INDEX IF NOT EXISTS uq_receipt_item_active_invoice
  ON receipt_items(invoice_id) WHERE is_active;

-- สัญญาขาย เครื่องเป็นของโรงพยาบาลตั้งแต่ส่งมอบ รันซ้ำได้
ALTER TYPE contract_type ADD VALUE IF NOT EXISTS 'SALE';
-- สัญญาจ้าง เช่น CT รายเดือน ใบแจ้งหนี้ของสัญญานี้อยู่แท็บงานจ้าง ไม่แบ่งเช่าหรือขาย
ALTER TYPE contract_type ADD VALUE IF NOT EXISTS 'HIRE';

-- เลขประจำตัวผู้เสียภาษีของโรงพยาบาล ใช้พิมพ์บนใบเสร็จ
ALTER TABLE hospitals ADD COLUMN IF NOT EXISTS tax_id TEXT;

-- การรับชำระแบบโอนหรือเงินสด 1 ครั้ง ตัดชำระได้หลายใบแจ้งหนี้ เหมือนเช็ค รันซ้ำได้
-- แถวใน invoice_payments คือยอดที่ตัดชำระแต่ละใบ
CREATE TABLE IF NOT EXISTS payments (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id   UUID REFERENCES hospitals(id) ON DELETE RESTRICT,
  paid_on       DATE,
  method        payment_method,
  amount        NUMERIC(14,2) NOT NULL,
  reference     TEXT,
  note          TEXT,
  recorded_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  import_batch  TEXT
);
CREATE INDEX IF NOT EXISTS idx_payments_hospital ON payments(hospital_id);
ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS payment_id UUID REFERENCES payments(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_invoice_payments_payment ON invoice_payments(payment_id);
-- รายการเก่าที่ยังไม่มีหัว สร้างหัวให้ทีละรายการ ใช้รหัสเดียวกัน สลิปที่แนบไว้เดิมจึงยังตรงกัน
INSERT INTO payments (id, hospital_id, paid_on, method, amount, reference, note, recorded_by, created_at, import_batch)
SELECT ip.id, i.hospital_id, ip.paid_on, ip.method, ip.amount, ip.reference, ip.note, ip.recorded_by, ip.created_at, ip.import_batch
  FROM invoice_payments ip JOIN invoices i ON i.id = ip.invoice_id
 WHERE ip.payment_id IS NULL
ON CONFLICT (id) DO NOTHING;
UPDATE invoice_payments SET payment_id = id WHERE payment_id IS NULL;

-- ยกเลิกการรับชำระแทนการลบ เก็บประวัติไว้ ยอดที่เคยตัดชำระเก็บไว้ในหัวรายการ
ALTER TABLE payments ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CANCELLED'));
ALTER TABLE payments ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS cancelled_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS cancelled_allocations JSONB;

-- เหตุผล เวลา และผู้ยกเลิกเช็ค
ALTER TABLE cheques ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
ALTER TABLE cheques ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
ALTER TABLE cheques ADD COLUMN IF NOT EXISTS cancelled_by UUID REFERENCES users(id) ON DELETE SET NULL;

-- หมวดสินค้าที่แก้ชื่อและคำอธิบายได้จากหน้าหมวดหมู่สินค้า
-- หมวดของระบบใช้กฎแยกใบแจ้งหนี้ในโค้ด ลบไม่ได้ หมวดที่ผู้ใช้เพิ่มลบได้
CREATE TABLE IF NOT EXISTS product_groups (
  code        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  rule        TEXT NOT NULL DEFAULT '',
  sort_order  INTEGER NOT NULL DEFAULT 0,
  is_system   BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO product_groups (code, name, rule, sort_order, is_system) VALUES
  ('DR/PACS', 'CR, DR และ PACS', 'CR, DR, PACS และ CR ฟันที่อยู่ในใบเดียวกับ PACS หรือ DR', 1, TRUE),
  ('DENTAL', 'งานฟัน', 'เครื่องเอกซเรย์ฟัน และ CR ฟันที่ไม่ได้อยู่ในใบเดียวกับ PACS หรือ DR', 2, TRUE),
  ('จ่ายยา', 'ระบบและเครื่องจ่ายยา', 'เครื่องจัดยา เครื่องจ่ายยา ตู้ยา และซองยา', 3, TRUE),
  ('SERVICE', 'ซ่อมและบำรุงรักษา', 'ค่าซ่อม ค่าบริการ ค่าบำรุงรักษา ค่าติดตั้ง ค่าเดินทาง และอะไหล่ทุกเครื่อง', 4, TRUE),
  ('XRAY', 'เครื่องเอกซเรย์และเครื่องมือแพทย์', 'เครื่องเอกซเรย์ทั่วไป C-arm เครื่อง CT อัลตราซาวด์ แมมโมแกรม EKG และเครื่องมือแพทย์อื่น', 5, TRUE),
  ('NMA', 'โคราช', 'โรงพยาบาลในโคราช รวมทุกหมวดของโรงพยาบาลเหล่านั้น', 90, TRUE),
  ('OUTSOURCE', 'งานจ้าง', 'CT และ Mobile รายเดือน ค่าอ่านฟิล์ม ค่าตรวจ และคนไข้ชำระเงินเอง', 91, TRUE),
  ('ETC', 'อื่นๆ', 'Imaging Plate ซองกันน้ำลาย เสื้อตะกั่ว UPS คอมพิวเตอร์ ค่าบูธ และรายการที่ไม่เข้าหมวดอื่น', 92, TRUE)
ON CONFLICT (code) DO NOTHING;

-- สินค้าในแต่ละหมวด ใช้เป็นตัวเลือกช่องรายการในสัญญา
CREATE TABLE IF NOT EXISTS product_items (
  id          SERIAL PRIMARY KEY,
  group_code  TEXT NOT NULL REFERENCES product_groups(code) ON UPDATE CASCADE ON DELETE CASCADE,
  name        TEXT NOT NULL,
  models      TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_product_items_group ON product_items(group_code);
-- ใส่รายการตั้งต้นจากไฟล์สรุปประเภทใบแจ้งหนี้ ครั้งเดียวตอนตารางยังว่าง
INSERT INTO product_items (group_code, name, models, sort_order)
SELECT v.group_code, v.name, NULLIF(v.models, ''), v.sort_order
  FROM (VALUES
    ('DR/PACS', 'PACS', '', 1),
    ('DR/PACS', 'DR', 'Careray, Carestream Focus', 2),
    ('DR/PACS', 'CR', 'Konica Sigma 2, Fuji Prima T2', 3),
    ('DR/PACS', 'เครื่องเอกซเรย์พร้อม DR', 'DRX Compass, DRX Revolution, DRGEM', 4),
    ('DENTAL', 'CR ฟัน', 'CS7200, CS7600', 1),
    ('DENTAL', 'เครื่องเอกซเรย์ฟัน นอกช่องปาก', 'CS8100SC, CS8100SC 3D, CS8200SC, CS9600, CS9600SC, 9000C', 2),
    ('DENTAL', 'เครื่องเอกซเรย์ฟัน ในช่องปาก', 'CS2200, RVG, Portable', 3),
    ('จ่ายยา', 'ระบบจ่ายยา', '', 1),
    ('จ่ายยา', 'เครื่องจ่ายยา OPD', '', 2),
    ('จ่ายยา', 'เครื่องจ่ายยา IPD', '', 3),
    ('จ่ายยา', 'เครื่องจัดยา / จ่ายยา', 'SE-Med, CD-Med, BD-Med, EL-Med', 4),
    ('จ่ายยา', 'เครื่องนับเม็ดยา', '', 5),
    ('จ่ายยา', 'ซองยา', '', 6),
    ('จ่ายยา', 'หมึกพิมพ์', '', 7),
    ('จ่ายยา', 'ตะกร้า', '', 8),
    ('SERVICE', 'Service Contract รวมอะไหล่', '', 1),
    ('SERVICE', 'Service Contract ไม่รวมอะไหล่', '', 2),
    ('SERVICE', 'On Call', '', 3),
    ('SERVICE', 'ค่าซ่อม', '', 4),
    ('SERVICE', 'ค่าเปลี่ยนอะไหล่', '', 5),
    ('SERVICE', 'ค่าตรวจเช็คเครื่อง', '', 6),
    ('SERVICE', 'ค่า Stand by ตรวจกรมวิทย์', '', 7),
    ('SERVICE', 'ค่าย้ายเครื่อง', '', 8),
    ('SERVICE', 'ค่าติดตั้งเครื่อง', '', 9),
    ('SERVICE', 'ค่าลงโปรแกรม', '', 10),
    ('SERVICE', 'ค่าซ่อมคอมพิวเตอร์', '', 11),
    ('SERVICE', 'บริการอื่นๆ', '', 12),
    ('SERVICE', 'ลูกกลิ้ง (อะไหล่ DENTAL)', '', 13),
    ('SERVICE', 'เซนเซอร์ (อะไหล่ DENTAL)', '', 14),
    ('SERVICE', 'หัวหลอด (อะไหล่ DENTAL)', '', 15),
    ('SERVICE', 'บอร์ด (อะไหล่ DENTAL)', '', 16),
    ('SERVICE', 'อะไหล่ DRX', '', 17),
    ('SERVICE', 'แบตเตอรี่ DRX', '', 18),
    ('SERVICE', 'อะไหล่อื่นๆ', '', 19),
    ('XRAY', 'C-arm', '', 1),
    ('XRAY', 'เครื่องเอกซเรย์ทั่วไป', '300 mA, 500 mA, 1000 mA', 2),
    ('XRAY', 'เครื่องเอกซเรย์ Portable', '', 3),
    ('XRAY', 'เครื่อง CT', '', 4),
    ('XRAY', 'Ultrasound', '', 5),
    ('XRAY', 'Mammogram', '', 6),
    ('XRAY', 'EKG', '', 7),
    ('XRAY', 'เครื่องวัดความดัน', '', 8),
    ('XRAY', 'ตู้อบเด็ก', '', 9),
    ('XRAY', 'เครื่องมือแพทย์อื่นๆ', '', 10),
    ('OUTSOURCE', 'CT รายเดือน', '', 1),
    ('OUTSOURCE', 'Mobile รายเดือน', '', 2),
    ('OUTSOURCE', 'ค่าอ่านฟิล์ม', '', 3),
    ('OUTSOURCE', 'ค่าตรวจ Camera', '', 4),
    ('OUTSOURCE', 'ค่าตรวจ Echo', '', 5),
    ('OUTSOURCE', 'ชำระเงินเอง', '', 6),
    ('ETC', 'Imaging Plate', 'size 0, size 2', 1),
    ('ETC', 'ซองกันน้ำลาย', 'เบอร์ 0, เบอร์ 2', 2),
    ('ETC', 'Micro Applicator', '', 7),
    ('ETC', 'Bite Block', '', 8),
    ('ETC', 'ฟิล์ม', '', 9),
    ('ETC', 'เครื่อง CS3600', '', 10),
    ('ETC', 'ชุดทันตกรรมเคลื่อนที่', '', 11),
    ('ETC', 'เสื้อตะกั่ว', '', 15),
    ('ETC', 'ฉากตะกั่ว', '', 16),
    ('ETC', 'ปลอกคอกันรังสี', '', 17),
    ('ETC', 'UPS', '', 18),
    ('ETC', 'Stabilizer', '', 19),
    ('ETC', 'คอมพิวเตอร์', '', 20),
    ('ETC', 'Server', '', 21),
    ('ETC', 'ค่าบูธ', '', 22),
    ('ETC', 'รถยนต์', '', 23),
    ('ETC', 'ค่าประสานงานขาย', '', 24),
    ('ETC', 'เงินมัดจำ', '', 25),
    ('ETC', 'เก้าอี้ถ่ายเอกซเรย์', '', 26),
    ('ETC', 'เครื่องอ่านแผ่น', '', 27),
    ('ETC', 'อื่นๆ', '', 28)
  ) AS v(group_code, name, models, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM product_items);

-- ย้ายอะไหล่จากหมวด ETC ไป SERVICE ทำครั้งเดียว รันซ้ำแล้วไม่ทับที่ผู้ใช้แก้ไว้
UPDATE product_items SET group_code = 'SERVICE', sort_order = sort_order + 10
 WHERE group_code = 'ETC'
   AND name IN ('ลูกกลิ้ง (อะไหล่ DENTAL)', 'เซนเซอร์ (อะไหล่ DENTAL)', 'หัวหลอด (อะไหล่ DENTAL)', 'บอร์ด (อะไหล่ DENTAL)', 'อะไหล่ DRX', 'แบตเตอรี่ DRX', 'อะไหล่อื่นๆ')
   AND NOT EXISTS (SELECT 1 FROM product_items p WHERE p.group_code = 'SERVICE' AND p.name IN ('อะไหล่ DRX', 'อะไหล่อื่นๆ'));
-- แยกค่าบำรุงรักษาเป็นแบบรวมอะไหล่และไม่รวมอะไหล่ และเพิ่ม On Call ทำครั้งเดียว
WITH renamed AS (
  UPDATE product_items SET name = 'Service Contract รวมอะไหล่'
   WHERE group_code = 'SERVICE' AND name = 'ค่าบำรุงรักษา (MA / PM)'
  RETURNING id, sort_order
), shifted AS (
  UPDATE product_items p SET sort_order = p.sort_order + 2
    FROM renamed r
   WHERE p.group_code = 'SERVICE' AND p.id <> r.id AND p.sort_order > r.sort_order
)
INSERT INTO product_items (group_code, name, sort_order)
SELECT 'SERVICE', v.name, r.sort_order + v.step
  FROM renamed r, (VALUES ('Service Contract ไม่รวมอะไหล่', 1), ('On Call', 2)) AS v(name, step);
UPDATE product_groups SET rule = 'ค่าซ่อม ค่าบริการ ค่าบำรุงรักษา ค่าติดตั้ง ค่าเดินทาง และอะไหล่ทุกเครื่อง'
 WHERE code = 'SERVICE' AND rule = 'ค่าซ่อม ค่าบริการ ค่าบำรุงรักษา ค่าติดตั้ง และค่าเดินทาง';
UPDATE product_groups SET rule = 'Imaging Plate ซองกันน้ำลาย เสื้อตะกั่ว UPS คอมพิวเตอร์ ค่าบูธ และรายการที่ไม่เข้าหมวดอื่น'
 WHERE code = 'ETC' AND rule = 'Imaging Plate ซองกันน้ำลาย อะไหล่ เสื้อตะกั่ว UPS คอมพิวเตอร์ ค่าบูธ และรายการที่ไม่เข้าหมวดอื่น';

-- หมวดของสัญญาต้องเป็นหมวดที่มีอยู่ ใส่หลังสร้างตารางหมวดแล้ว
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_group_code_fkey') THEN
    ALTER TABLE contracts ADD CONSTRAINT contracts_group_code_fkey FOREIGN KEY (group_code)
      REFERENCES product_groups(code) ON UPDATE CASCADE ON DELETE SET NULL;
  END IF;
END $$;

-- หมวดหมู่แบบเก่าจาก Access เปลี่ยนเป็นหมวดหมู่สินค้าของสัญญา แล้วลบของเก่าทิ้ง
-- CR กับโคราชเป็น DR/PACS ส่วน DENTAL กับ ETC ใช้รหัสเดิม โคราชดูจากชื่อโรงพยาบาลแทน
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'contracts' AND column_name = 'category_code') THEN
    UPDATE contracts
       SET group_code = CASE category_code WHEN 'CR' THEN 'DR/PACS' WHEN 'NMA' THEN 'DR/PACS' ELSE category_code END
     WHERE group_code IS NULL AND category_code IN ('CR', 'NMA', 'DENTAL', 'ETC');
  END IF;
END $$;
ALTER TABLE contracts DROP COLUMN IF EXISTS category_code;
ALTER TABLE invoices DROP COLUMN IF EXISTS category_code;
DROP TABLE IF EXISTS product_categories;

-- หมวดในใบแจ้งหนี้ต้องเป็นหมวดที่มีอยู่ ใส่หลังสร้างตารางหมวดแล้ว
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_group_code_fkey') THEN
    ALTER TABLE invoices ADD CONSTRAINT invoices_group_code_fkey FOREIGN KEY (group_code)
      REFERENCES product_groups(code) ON UPDATE CASCADE ON DELETE SET NULL;
  END IF;
END $$;

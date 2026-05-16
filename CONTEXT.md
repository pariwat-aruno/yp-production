# CONTEXT.md — YP Production

> **สำคัญ:** AI / Claude Code ต้องอ่านไฟล์นี้ก่อนทำงานบน project นี้ทุกครั้ง
> ห้ามใช้ศัพท์ที่ไม่ตรงกับที่จดไว้ในนี้

---

## 1. Project Identity

- **ชื่อ:** `yp-production`
- **ชื่อไทย:** ระบบสั่งผลิตและติดตามงานผลิต
- **Description:** LIFF mini-app สำหรับสั่งผลิต batch หลัก (in-house + รับจ้างผลิต OEM) ดึง BOM จาก RD App · เบิกสารจาก Stock App · trace ผ่านทุกขั้นถึง lot วัตถุดิบ
- **Type:** Mini app (ไม่ใช่ enterprise)
- **Stack:** Google Sheet + Apps Script + LINE Messaging API + LIFF + GitHub Pages
- **โรงงาน:** YP (รับจ้างผลิต + แบรนด์ตัวเอง)

---

## 2. Glossary — ศัพท์ที่ใช้ใน project นี้

| คำที่ใช้ในระบบ | คำเทคนิค (ห้ามใช้) | ความหมาย |
|---|---|---|
| **ใบสั่งผลิต** | job order / work order / production order | คำสั่งให้ผลิต batch หนึ่งครั้ง |
| **สูตร** | BOM / formula / recipe | รายการสารและสัดส่วนสำหรับผลิต 1 ขวด (ดึงจาก RD App) |
| **batch** | lot / production batch | ผลิตภัณฑ์ที่ผลิตในรอบเดียว (เช่น ครีม 10kg/รอบ) |
| **สาร** | material / ingredient / raw material | วัตถุดิบ (เหมือนกับ Stock App) |
| **ล็อตสาร** | material lot | ล็อตของสารที่เบิกจากคลัง (เหมือนกับ Stock App) |
| **จอง lot** | lot reservation / lock | สำรอง lot สารไว้สำหรับ job order ก่อนเบิกจริง |
| **เบิกซ้ำ** | re-issue / re-pick | กรณีผลิตผิด ต้องเบิกเพิ่ม ต้องผ่าน Owner approve |
| **ปิดงาน** | close job / complete | Staff รายงาน batch ผลิตเสร็จ |
| **ปิดสมบูรณ์** | finalize / sign-off | PM อนุมัติปิดงาน + รับเข้าคลัง |
| **yield** | yield / efficiency | qty จริง ÷ qty BOM (%) |
| **In-house** | internal production | ผลิต Vorda (แบรนด์ตัวเอง) → เข้าคลัง |
| **OEM** | contract manufacturing | รับจ้างผลิตให้ลูกค้าแบรนด์อื่น |
| **ลูกค้า OEM** | OEM customer / vendor | แบรนด์อื่นที่จ้างโรงงานเราผลิตให้ |
| **เจ้าของ** | owner / admin / boss | พี่ปุ้ย (อนุมัติ OEM order, ดู dashboard, แก้ย้อนหลัง) |
| **PM** | production manager / supervisor | ผู้จัดการฝ่ายผลิต (สร้าง job, assign staff, ปิด job) |
| **พนักงานผลิต** | production staff / operator / worker | คนทำงานในไลน์ผลิต (1-3 คน) |
| **ผู้เยี่ยมชม** | visitor / guest | คนที่ยังไม่ pair |
| **รหัสจับคู่** | pairing code | code 6 หลักสำหรับ pair LINE userId กับ employee/vendor |
| **คัดลอก User ID** | copy user id | ปุ่มที่ผู้ใช้กดคัดลอก LINE userId ส่งให้ admin |
| **สินค้ากึ่งสำเร็จ** | finished bulk / semi-finished | batch ผลิตเสร็จแต่ยังไม่บรรจุ |

**กฎ:** ใน code, comment, doc, message ทั้งหมดใช้คอลัมน์ซ้าย ห้ามคอลัมน์กลาง (ตัวแปรในโค้ดอังกฤษได้แต่ map ตรง)

---

## 3. Roles & Permissions

| Role | จำนวน | ทำได้ | ทำไม่ได้ |
|---|---|---|---|
| **เจ้าของ (Owner)** | 1 (พี่ปุ้ย) | ทุกอย่าง + dashboard + ดูต้นทุน + แก้ย้อนหลัง + จัดการ OEM + approve OEM job + approve hold job + audit | — |
| **PM** | 1 | สร้างใบสั่งผลิต · อนุมัติ in-house ตัวเอง · assign staff · เลือก/override lot · ปิดสมบูรณ์ · อัปเดต OEM status | approve OEM order · ดูต้นทุน · แก้ย้อนหลัง · จัดการ OEM list |
| **พนักงานผลิต (Staff)** | 1-3 | ดูใบสั่งผลิตที่ assign · กดเริ่มผลิต · ถ่ายรูป QC · ปิดงาน + บันทึก qty จริง · รายงานปัญหา | สร้างใบสั่งผลิต · ดูใบสั่งที่ไม่ใช่ของตัวเอง · approve อะไร |
| **ลูกค้า OEM** | หลาย | ดูใบสั่งผลิตของ vendor ตัวเองเท่านั้น · อัปเดต OEM status (ส่งสาร/ผลิต/ส่งกลับ) · อัปโหลด receipt/spec sheet | ทุกอย่างของ vendor อื่น · in-house jobs · admin functions |
| **ผู้เยี่ยมชม (Visitor)** | ไม่กำหนด | เปิดหน้า pair + ดู User ID | ทุกอย่างที่เหลือ |

**กฎเข้าระบบ:**
- ผู้ใช้ทุกคนระบุตัวตนด้วย LINE User ID (จาก LIFF)
- เจ้าของระบุใน Sheet Config row `owner_line_user_ids`
- Staff/PM: pair กับ row ใน `Employees` (track ปกติ)
- ลูกค้า OEM: pair กับ row ใน `OEM_Vendors` (track แยก · Sheet ต่างหาก)

---

## 4. Data Model

### Sheet: `Employees` — พนักงาน (Staff/PM/Owner)
| Column | Type | ตัวอย่าง | หมายเหตุ |
|---|---|---|---|
| `emp_code` | string | `EMP-0001` | running, PK |
| `name` | string | `สมชาย ใจดี` | |
| `role` | enum | `owner` / `pm` / `staff` | |
| `is_active` | boolean | `TRUE` | offboard = FALSE |
| `created_at` | datetime | ISO 8601 +07:00 | |
| `created_by` | string | LINE userId | |

### Sheet: `User_Map` — staff pairing (line_user_id ↔ emp_code)
| Column | Type | หมายเหตุ |
|---|---|---|
| `line_user_id` | string | unique จาก LIFF |
| `emp_code` | string | FK → Employees |
| `paired_at` | datetime | |
| `is_active` | boolean | |

### Sheet: `Pairing_Codes` — staff pairing codes
| Column | Type | หมายเหตุ |
|---|---|---|
| `code` | string | 6 หลัก |
| `emp_code` | string | FK |
| `created_at` | datetime | |
| `expires_at` | datetime | +24h |
| `status` | enum | `active / used / expired / revoked` |
| `redeemed_at` | datetime | nullable |
| `redeemed_by_line_user_id` | string | nullable |
| `failed_attempts` | int | block ≥ 5 |

### Sheet: `OEM_Vendors` — ลูกค้า OEM
| Column | Type | ตัวอย่าง | หมายเหตุ |
|---|---|---|---|
| `vendor_id` | string | `VND-0001` | running, PK |
| `name` | string | `แบรนด์ ABC จำกัด` | |
| `contact_person` | string | `คุณสมหญิง` | |
| `phone` | string | | |
| `note` | string | | |
| `is_active` | boolean | | |
| `created_at` | datetime | | |
| `created_by` | string | Owner LINE userId | |

### Sheet: `Vendor_User_Map` — OEM pairing (line_user_id ↔ vendor_id)
| Column | Type | หมายเหตุ |
|---|---|---|
| `line_user_id` | string | |
| `vendor_id` | string | FK → OEM_Vendors |
| `paired_at` | datetime | |
| `is_active` | boolean | |

### Sheet: `Vendor_Pairing_Codes` — OEM pairing codes (แยกจาก staff)
| Column | Type | หมายเหตุ |
|---|---|---|
| `code` | string | 6 หลัก |
| `vendor_id` | string | FK |
| `created_at` | datetime | |
| `expires_at` | datetime | +24h |
| `status` | enum | `active / used / expired / revoked` |
| `redeemed_at` | datetime | nullable |
| `redeemed_by_line_user_id` | string | nullable |
| `failed_attempts` | int | |

### Sheet: `Job_Orders` — ใบสั่งผลิต
| Column | Type | ตัวอย่าง | หมายเหตุ |
|---|---|---|---|
| `job_id` | string | `JOB-20260515-0001` | running per day, PK |
| `vendor_type` | enum | `in_house` / `oem` | |
| `oem_vendor_id` | string | FK → OEM_Vendors | nullable (เฉพาะ OEM) |
| `finished_material_id` | string | FK → Stock.Materials | สินค้าที่จะผลิต |
| `recipe_id` | string | `RCP-001` | FK → RD App (สูตร) |
| `qty_planned` | number | `100` | ตาม BOM × multiplier |
| `qty_actual` | number | `97` | nullable, set ตอนปิด |
| `yield_pct` | number | `97.0` | คำนวณตอนปิด |
| `unit` | string | `kg` | จาก BOM |
| `source` | enum | `manual` / `sales_app` / `min_stock` | สำหรับอนาคต |
| `status` | enum | ดู section 5 | |
| `created_by` | string | LINE userId (PM) | |
| `created_at` | datetime | | |
| `approved_by` | string | nullable (PM/Owner) | |
| `approved_at` | datetime | nullable | |
| `assigned_to_emp_code` | string | nullable | staff ที่รับงาน |
| `started_at` | datetime | nullable | |
| `completed_at` | datetime | nullable | staff ปิดงาน |
| `finalized_at` | datetime | nullable | PM ปิดสมบูรณ์ |
| `cost_total` | number | nullable | สำหรับ Owner dashboard |
| `note` | string | | |

### Sheet: `Job_Materials` — รายการสารที่ต้องเบิกสำหรับแต่ละ job
| Column | Type | หมายเหตุ |
|---|---|---|
| `job_material_id` | string | `JMT-YYYYMMDD-XXXX` |
| `job_id` | string | FK → Job_Orders |
| `material_id` | string | FK → Stock.Materials |
| `qty_planned` | number | จาก BOM |
| `qty_actual` | number | nullable, set ตอนเบิกจริง |
| `lot_id` | string | FK → Stock.Inventory_Lots (ที่ PM เลือก) |
| `reservation_id` | string | FK → Stock.Lot_Reservations |
| `status` | enum | `reserved / issued / returned / consumed` |
| `created_at` | datetime | |

### Sheet: `Job_QC_Photos` — รูป QC ระหว่างผลิต
| Column | Type | หมายเหตุ |
|---|---|---|
| `qc_id` | string | `QC-YYYYMMDD-XXXX` |
| `job_id` | string | FK |
| `taken_by_line_user_id` | string | |
| `photo_url` | string | Drive thumbnail URL |
| `stage` | enum | `start / middle / end / failed` |
| `note` | string | |
| `taken_at` | datetime | |

### Sheet: `Job_Notes` — รายงานปัญหา / hold job
| Column | Type | หมายเหตุ |
|---|---|---|
| `note_id` | string | `NOTE-YYYYMMDD-XXXX` |
| `job_id` | string | FK |
| `type` | enum | `report_issue / request_reissue / cancel_request` |
| `reported_by_line_user_id` | string | |
| `note` | string | |
| `status` | enum | `open / resolved / approved / rejected` |
| `decided_by_line_user_id` | string | nullable |
| `decided_at` | datetime | nullable |
| `created_at` | datetime | |

### Sheet: `OEM_Status_Updates` — ประวัติ status จาก OEM customer
| Column | Type | หมายเหตุ |
|---|---|---|
| `update_id` | string | `OEMU-YYYYMMDD-XXXX` |
| `job_id` | string | FK |
| `vendor_id` | string | FK |
| `status` | enum | `material_received / in_progress / shipped_back / received` |
| `note` | string | |
| `receipt_url` | string | Drive URL (optional) |
| `updated_by_line_user_id` | string | |
| `created_at` | datetime | |

### Sheet: `Pending_Changes` — approval queue
| Column | Type | หมายเหตุ |
|---|---|---|
| `pending_id` | string | `PND-YYYYMMDD-XXXX` |
| `type` | enum | `oem_job / hold_job / reissue_material / cancel_job` |
| `payload_json` | string | JSON ของคำขอ |
| `proposed_by_line_user_id` | string | |
| `proposed_at` | datetime | |
| `status` | enum | `pending / approved / rejected` |
| `decided_by_line_user_id` | string | nullable |
| `decided_at` | datetime | nullable |
| `decision_note` | string | |

### Sheet: `Audit_Log` — บันทึก action (auto by router)
| Column | Type | หมายเหตุ |
|---|---|---|
| `timestamp` | datetime | |
| `line_user_id` | string | |
| `emp_code_or_vendor_id` | string | (lookup) |
| `action` | string | `create_job / approve_job / start_production / ...` |
| `payload_summary` | string | JSON shortened |
| `result` | enum | `ok / error` |

### Sheet: `Logs` — error log (มาตรฐาน)
| timestamp | level | function | message | payload |

### Sheet: `Config` — settings
| key | value (ตัวอย่าง) | note |
|---|---|---|
| `owner_line_user_ids` | `U...` | comma-separated |
| `alert_stale_job_days` | `7` | job ค้างเกิน X วันแจ้ง |
| `alert_low_yield_pct` | `95` | yield < % แจ้ง |
| `alert_hour` | `8` | ส่ง alert เช้า |
| `summary_hour` | `18` | ส่ง summary เย็น |
| `pairing_code_ttl_hours` | `24` | |
| `pairing_max_failed_attempts` | `5` | |
| `brand_name` | `YP Production` | |
| `stock_app_sheet_id` | `XXXX` | cross-Sheet read |
| `rd_app_sheet_id` | `XXXX` | cross-Sheet read |

---

## 5. ID Schemes + Status Enums

### ID Formats
| Entity | Format | ตัวอย่าง |
|---|---|---|
| Employee | `EMP-XXXX` | `EMP-0001` |
| Vendor | `VND-XXXX` | `VND-0001` |
| Job Order | `JOB-YYYYMMDD-XXXX` | `JOB-20260515-0001` |
| Job Material | `JMT-YYYYMMDD-XXXX` | `JMT-20260515-0001` |
| QC Photo | `QC-YYYYMMDD-XXXX` | `QC-20260515-0001` |
| Job Note | `NOTE-YYYYMMDD-XXXX` | `NOTE-20260515-0001` |
| OEM Update | `OEMU-YYYYMMDD-XXXX` | `OEMU-20260515-0001` |
| Pending | `PND-YYYYMMDD-XXXX` | `PND-20260515-0001` |
| Pairing code (staff) | 6 digits | `438217` |
| Pairing code (vendor) | 6 digits | `729104` |

### Job Order Status State Machine
```
pending_approval     ← PM สร้าง (in-house auto-approved)
        ↓
  ┌─────┴──────┐
  │            │
approved   rejected (Owner ปฏิเสธ OEM)
  │
  ↓
assigned        ← PM assign staff
  │
  ↓
in_progress     ← Staff กดเริ่ม
  │
  ├─ on_hold    ← ผลิตผิด, รอ Owner approve เบิกซ้ำ
  │     │
  │     ↓ (approved)
  │     ↩ (กลับมา in_progress)
  │
  ├─ cancelled  ← สารหมด หรือ Staff cancel
  │     (auto-return reservations)
  │
  ↓
completed       ← Staff ปิดงาน + รายงาน qty
  │
  ↓
finalized       ← PM ปิดสมบูรณ์ + รับเข้าคลัง (Stock App)
```

---

## 6. Conventions

1. **ภาษา:** Comment ไทย, ตัวแปร/function อังกฤษ
2. **Error handling:** ทุก function Apps Script try-catch + log Sheet `Logs`
3. **Idempotent:** setup functions รันซ้ำได้ปลอดภัย
4. **Timeout:** Apps Script ต้องจบใน 6 นาที
5. **Secrets:** Script Properties (LINE_CHANNEL_ACCESS_TOKEN, LINE_CHANNEL_SECRET, SHEET_ID, DRIVE_FOLDER_ID, STOCK_SHEET_ID, RD_SHEET_ID, LIFF_IDs)
6. **Time zone:** Asia/Bangkok ISO 8601 +07:00
7. **Cross-Sheet:** อ่าน Stock App + RD App ผ่าน Sheet ID ใน Script Properties
8. **Lot reservation:** เมื่อ PM สร้าง job → reserve lot ทันที (lock); ถ้า cancel → release
9. **FIFO suggestion:** lot ใกล้หมดอายุ → suggest ก่อน · PM override ได้ตอนสร้าง
10. **Image storage:** Drive folder `/YP-Production/<YYYY-MM>/<qc|oem-receipt>/`

---

## 7. Approval Streams

| Stream | Actor → Approver | กี่ชั้น | implement ที่ |
|---|---|---|---|
| Pair (Staff) | Visitor → PM/Owner | 1 | Pairing.gs |
| Pair (Vendor) | OEM Visitor → Owner | 1 | VendorPairing.gs |
| In-house job | PM → (auto-approve) | 0 | Job.gs |
| **OEM job** | PM → **Owner** | 1 | Job.gs + Approval.gs |
| **Hold job (เบิกซ้ำ)** | PM/Staff → Owner | 1 | Approval.gs |
| Cancel job (สารหมด) | Staff → PM | 1 | Approval.gs |

---

## 8. Triggers

| Trigger | When | implement |
|---|---|---|
| `expirePairingCodes` (staff) | daily 00:00 | Pairing.gs |
| `expireVendorPairingCodes` | daily 00:00 | VendorPairing.gs |
| `alertStaleJobs` | daily 08:00 | Alert.gs |
| `alertSlowOEM` | daily 08:00 | Alert.gs |
| `dailySummary` | daily 18:00 | Alert.gs |
| `weeklySummary` | Sunday 18:00 | Alert.gs |
| `alertLowYield` | event (หลังปิดสมบูรณ์) | Alert.gs (called by Job.gs) |

---

## 9. Cross-App Integration

### อ่านจาก RD App
- `getRecipe(recipe_id)` → return BOM (รายการสาร + สัดส่วน)
- ใช้ตอน PM สร้าง job

### อ่าน-เขียน Stock App
- **อ่าน:** `getLotsForMaterial(material_id)` → return lots คงเหลือ (sorted FIFO)
- **เขียน reserve:** `reserveLot(lot_id, qty, job_id)` → lock lot
- **เขียน release:** `releaseLot(reservation_id)` → unlock (case cancel/return)
- **เขียน issue:** `issueMaterialFromJob(job_material_id)` → หักจริง + create Movement
- **เขียน receive finished:** `receiveFinishedFromJob(job_id, qty)` → รับเข้าคลัง (type=`finished_bulk`, tag oem_job_id ถ้า OEM)
- **เขียน issue to OEM customer:** `issueFinishedToOEM(job_id)` → เบิกออก (ส่งให้ลูกค้า)

### Stock App ต้องอัพเดต (เพิ่มใน TASKS)
1. เพิ่ม column `type` ใน `Materials` (`raw_material` / `finished_bulk`)
2. เพิ่ม column `oem_job_id` ใน `Inventory_Lots` (nullable)
3. เพิ่ม Sheet `Lot_Reservations` (lot_id · reserved_by_job_id · qty · created_at · status)
4. เพิ่ม endpoints: `reserveLot` · `releaseLot` · receive/issue สำหรับ programmatic call จาก Production App

---

## 10. ห้ามทำ (Out of Scope)

- ❌ Authentication เกินกว่า LINE Login
- ❌ Real-time websocket / live update
- ❌ Mobile native app
- ❌ Custom domain / SSL
- ❌ เปลี่ยน stack เป็น Firebase / Supabase / AWS
- ❌ บรรจุภัณฑ์ (ขวด/หลอด/ซอง) — Phase 2
- ❌ Production scheduling (Gantt) — Phase 2
- ❌ Cost optimization / supplier selection — Phase 2
- ❌ Multi-line/multi-shift — สำหรับทีม 1-3 คน
- ❌ Quality grade ระดับเชิงลึก — แค่ pass/fail
- ❌ Sales App integration (ทำตอน Sales App มี — ตอนนี้ PM input manual)
- ❌ Auto-deduct ตอนสั่งผลิต — ใช้ reservation pattern แทน

ถ้าผู้ใช้ขอเหล่านี้ → ตอบ "ออก scope mini app — Phase 2"

---

## 11. Brand & UI

- Logo: `liff/img/logo.jpg`
- ชื่อ: YP Production (config ใน Script Properties `brand_name`)
- Palette: cherry red (`#c8102e` primary / `#9a0c24` dark) — ตรงกับ Stock App
- Style: minimal professional — **ห้าม emoji** (ยกเว้น `⚠️` warning)
- ทุก LIFF page: logo + brand text + footer brand
- ทุก flex card: header logo + brand
- **บังคับ QC photos** อย่างน้อย 1 ใบ ใช้ camera.js (getUserMedia + stamp) — ห้าม `<input type=file>`

---

## 12. ขั้นต่อไป

หลัง CONTEXT.md เสร็จ:
1. Copy ไปวาง GitHub repo root → ตั้งชื่อ `CONTEXT.md`
2. ดูไฟล์ `docs/architecture.md` ที่สร้างพร้อมกัน
3. ดูไฟล์ `TASKS.md` ที่สร้างพร้อมกัน

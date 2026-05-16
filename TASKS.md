# TASKS.md — YP Production

> Claude Code อ่านไฟล์นี้คู่กับ CONTEXT.md + docs/architecture.md
> ทำทีละ task ตามลำดับ ห้ามข้าม dependency
> หลังเสร็จแต่ละ task → `clasp push` (apps-script) หรือ `git push` (liff/)

## วิธีใช้
1. หยิบ task แรกที่ยังไม่ติ๊ก
2. อ่าน acceptance criteria
3. Implement
4. ทดสอบตาม criteria
5. ติ๊ก ✅ → task ถัดไป

---

## Phase 0: Stock App Update (Prerequisite)

> **สำคัญ:** ทำใน Stock App repo ก่อน — Production App ต้องใช้

### TASK-S01: เพิ่ม column `type` ใน Stock `Materials`
- **ทำ:** Migration script ใน Stock App
  - เพิ่ม column `type` ใน Sheet `Materials` (header + default = `raw_material`)
  - update `SHEET_HEADERS` ใน `Setup.gs`
- **Acceptance:**
  - [ ] Sheet `Materials` มี column `type`
  - [ ] data เก่าทั้งหมด default = `raw_material`
  - [ ] `listMaterials` filter by type ได้
- **Depends on:** —

### TASK-S02: เพิ่ม column `oem_job_id` ใน Stock `Inventory_Lots`
- **ทำ:** เพิ่ม column ใน Sheet `Inventory_Lots` (nullable)
- **Acceptance:**
  - [ ] Sheet มี column `oem_job_id`
  - [ ] data เก่า = empty (in-house lot)
- **Depends on:** —

### TASK-S03: สร้าง Sheet `Lot_Reservations` ใน Stock App
- **ทำ:** เพิ่ม Sheet ใหม่ + headers
  ```
  reservation_id · lot_id · qty_reserved · reserved_by_job_id ·
  status · created_at · released_at
  ```
- **Acceptance:**
  - [ ] Sheet มี + headers ครบ
  - [ ] เพิ่มใน `SHEET_HEADERS`
- **Depends on:** —

### TASK-S04: เพิ่ม endpoints `reserveLot` + `releaseLot`
- **ทำ:** เพิ่มใน `Stock.gs`
  - `reserveLot({lot_id, qty, job_id})` — check lot.qty_remaining ≥ qty + create reservation + lock
  - `releaseLot({reservation_id})` — set status=`released` + unlock qty
- **Acceptance:**
  - [ ] reserve สำเร็จ → reservation row + lot.qty_reserved += qty
  - [ ] 2nd reserve เกิน → error `insufficient_qty`
  - [ ] release → status=released + qty_reserved -= qty
- **Depends on:** TASK-S03

### TASK-S05: เพิ่ม endpoints `issueMaterialFromJob` + `receiveFinishedFromJob` + `issueFinishedToOEM`
- **ทำ:** เพิ่มใน `Stock.gs` (programmatic — ไม่ต้องการรูป 3 ใบเหมือน LIFF)
  - `issueMaterialFromJob({job_material_id})` — convert reservation → actual issue + Movement
  - `receiveFinishedFromJob({job_id, material_id, qty, type, oem_job_id?})` — create finished_bulk lot + Movement
  - `issueFinishedToOEM({job_id})` — เบิกออก finished_bulk + Movement
- **Acceptance:**
  - [ ] ใช้ได้ programmatic (ไม่ต้องการ images)
  - [ ] Audit_Log มี source=`production_app`
  - [ ] ผ่าน Verification เฉพาะ X-API-KEY header
- **Depends on:** TASK-S04

### TASK-S06: Deploy Stock App version ใหม่ + Test
- **ทำ:** `clasp push --force` + Apps Script deploy
- **Acceptance:**
  - [ ] เรียก 5 endpoints จาก curl ได้
  - [ ] data integrity ตาม end-to-end test
- **Depends on:** TASK-S01 ถึง S05

---

## Phase 1: YP Production Setup

### TASK-01: สร้าง Google Sheet "YP Production DB"
- **ทำ:** สร้าง Sheet เปล่า + ตั้งชื่อ
- **Acceptance:**
  - [ ] copy SHEET_ID
  - [ ] ส่ง ID ให้ Claude Code (ใส่ใน Script Properties)
- **By:** พี่ปุ้ย

### TASK-02: สร้าง Drive folder "YP-Production"
- **ทำ:** สร้าง folder ใน Drive + share ให้ Apps Script
- **Acceptance:**
  - [ ] copy DRIVE_FOLDER_ID
- **By:** พี่ปุ้ย

### TASK-03: Apps Script project + clasp setup
- **ทำ:** Claude Code
  ```bash
  cd apps-script
  npm install --save-dev @google/clasp
  ./node_modules/.bin/clasp create-script --type standalone --title "yp-production-backend"
  ```
- **Acceptance:**
  - [ ] `.clasp.json` ถูกสร้าง
- **Depends on:** —
- **By:** Claude Code

### TASK-04: Copy foundation files
- **ทำ:** Copy `Logger.gs · LineApi.gs · Utils.gs · DriveStore.gs · Reminder.gs` จาก Stock App template
- **Acceptance:**
  - [ ] 5 ไฟล์อยู่ใน apps-script/
  - [ ] `clasp push` สำเร็จ
- **Depends on:** TASK-03
- **By:** Claude Code

### TASK-05: Setup.gs — SHEET_HEADERS + CONFIG_DEFAULTS
- **ทำ:** สร้าง `Setup.gs` ตาม CONTEXT § 4 (15 sheets)
  - SHEET_HEADERS object
  - CONFIG_DEFAULTS array
  - NON_SECRET_PROPS list (10 keys: SHEET_ID, DRIVE_FOLDER_ID, STOCK_SHEET_ID, RD_SHEET_ID, 7 LIFF_IDs, BRAND_NAME)
- **Acceptance:**
  - [ ] schema ตรงกับ CONTEXT § 4 ทุก column
- **Depends on:** TASK-04
- **By:** Claude Code

### TASK-06: Setup functions
- **ทำ:** เพิ่ม `setupDatabase() · seedConfig() · setupDrive() · setupProperties() · setupAll()`
- **Acceptance:**
  - [ ] รัน `setupAll()` 1 ครั้งสร้าง 15 sheets + 9 config defaults
  - [ ] idempotent (รันซ้ำได้ปลอดภัย)
- **Depends on:** TASK-05
- **By:** Claude Code

### TASK-07: Config.gs (Stock App pattern)
- **ทำ:** Copy + customize Config.gs (รองรับ `getConfig()` · `getConfig(key)` · `getConfig(key, default)`)
- **Acceptance:**
  - [ ] `isOwner()` ใช้ได้
  - [ ] `pushToAllOwners()` ใช้ได้
  - [ ] cache 5 นาที
- **Depends on:** TASK-06
- **By:** Claude Code

---

## Phase 2: Pairing Modules

### TASK-08: Pairing.gs (Staff)
- **ทำ:** Copy จาก Stock App + customize role check (`owner / pm / staff`)
  - `getMe(payload)` — เพิ่ม `is_pm` field
  - `isPairedStaff(lineUserId)` — check role IN (staff, pm, owner)
  - `isPM(lineUserId)` — เพิ่ม helper
  - `issuePairingCode` · `redeemPairingCode` · `expirePairingCodes`
- **Acceptance:**
  - [ ] role hierarchy ถูกต้อง (owner > pm > staff)
  - [ ] daily trigger 00:00 ตั้งได้
- **Depends on:** TASK-07
- **By:** Claude Code

### TASK-09: VendorPairing.gs (OEM — parallel track)
- **ทำ:** Pattern เหมือน Pairing.gs แต่ใช้ Sheet ต่างกัน:
  - `OEM_Vendors` แทน `Employees`
  - `Vendor_User_Map` แทน `User_Map`
  - `Vendor_Pairing_Codes` แทน `Pairing_Codes`
  - functions: `getVendorMe · isVendor · issueVendorCode · redeemVendorCode · expireVendorCodes`
- **Acceptance:**
  - [ ] vendor ไม่สามารถ pair ผ่าน staff endpoint (และกลับกัน)
  - [ ] daily trigger expire ทำงาน
- **Depends on:** TASK-08
- **By:** Claude Code

---

## Phase 3: Cross-App Integration

### TASK-10: CrossApp.gs — RD reader
- **ทำ:** เพิ่ม function `getRecipeFromRD(recipe_id)` → return `{materials: [{material_id, qty_per_unit, unit}], yield_expected}`
- **Acceptance:**
  - [ ] เรียก RD App Sheet จาก RD_SHEET_ID ใน Config
  - [ ] handle case recipe_id ไม่มี → return error
- **Depends on:** TASK-07
- **By:** Claude Code

### TASK-11: CrossApp.gs — Stock reader
- **ทำ:** เพิ่ม functions:
  - `getLotsForMaterials(material_ids[])` → batch read lots
  - `getStockMaterials()` → list สาร (filter type=raw_material)
- **Acceptance:**
  - [ ] batch query ใน 1 call → return lots ของทุก material
  - [ ] sort by expire_date ASC (FIFO)
- **Depends on:** TASK-10
- **By:** Claude Code

### TASK-12: CrossApp.gs — Stock writer (HTTP client)
- **ทำ:** call Stock App Web App URL ผ่าน UrlFetchApp:
  - `callStockReserveLot(lot_id, qty, job_id)`
  - `callStockReleaseLot(reservation_id)`
  - `callStockIssueMaterial(job_material_id)`
  - `callStockReceiveFinished(...)`
  - `callStockIssueToOEM(job_id)`
- **Acceptance:**
  - [ ] retry 3 ครั้ง exponential
  - [ ] log success/error ลง Logs
- **Depends on:** TASK-S06
- **By:** Claude Code

---

## Phase 4: Job Order Management

### TASK-13: Job.gs — createInHouseJob
- **ทำ:** `createInHouseJob(payload, lineUserId)` — isPM check
  - validate finished_material_id + recipe_id + qty > 0
  - call `getRecipeFromRD` → BOM
  - calculate qty needed per material
  - **call reserveLot สำหรับทุก lot ที่ PM เลือก**
  - create `Job_Orders` row (status=`assigned`)
  - create `Job_Materials` rows
  - push flex → assigned staff
- **Acceptance:**
  - [ ] reservation IDs เก็บใน Job_Materials
  - [ ] ถ้า reserve fail → rollback (release ที่ reserve ไปแล้ว)
- **Depends on:** TASK-11, TASK-12
- **By:** Claude Code

### TASK-14: Job.gs — createOEMJob
- **ทำ:** `createOEMJob(payload, lineUserId)` — isPM check
  - เพิ่ม vendor_id validation
  - reserveLot ทันที (lock lot)
  - create job status=`pending_approval`
  - create `Pending_Changes` (type=oem_job)
  - push flex → Owner
- **Acceptance:**
  - [ ] reservation ถูก lock แม้ pending
  - [ ] Owner ได้ flex
- **Depends on:** TASK-13
- **By:** Claude Code

### TASK-15: Approval.gs — approveOEMJob / rejectOEMJob
- **ทำ:** Owner only
  - approve: status=`approved` → push staff + vendor
  - reject: status=`rejected` + **release reservations**
- **Acceptance:**
  - [ ] reject → ทุก reservation ของ job นั้น = released
  - [ ] approve → push 3 ทาง (staff, vendor, log)
- **Depends on:** TASK-14
- **By:** Claude Code

### TASK-16: Job.gs — listJobs / listMyJobs
- **ทำ:**
  - `listJobs({lineUserId, filter})` — Owner/PM ดูทั้งหมด
  - `listMyJobs({lineUserId})` — Staff ดูที่ assign ตัวเอง
  - `listMyOEMJobs({lineUserId})` — Vendor ดู job ของ vendor ตัวเอง
- **Acceptance:**
  - [ ] permission check: staff ห้ามเห็น job ของคนอื่น
  - [ ] vendor ห้ามเห็น job ของ vendor อื่น
- **Depends on:** TASK-15
- **By:** Claude Code

### TASK-17: Job.gs — startJob
- **ทำ:** Staff only (must be assigned_to)
  - status=`in_progress`
  - **call issueMaterialFromJob** สำหรับทุก Job_Material → convert reservation → actual issue
  - set `started_at`
- **Acceptance:**
  - [ ] reservation → status=consumed + actual Movement ใน Stock
  - [ ] staff ที่ไม่ใช่ assigned ห้ามเรียก
- **Depends on:** TASK-16
- **By:** Claude Code

### TASK-18: Job.gs — addQCPhoto
- **ทำ:** upload รูป QC สด (camera.js + stamp) ไป Drive `/qc/`
  - validate stage (start/middle/end/failed)
  - return URL thumbnail
- **Acceptance:**
  - [ ] รูปขึ้น Drive ครบ
  - [ ] Job_QC_Photos มี row พร้อม URL
- **Depends on:** TASK-17
- **By:** Claude Code

### TASK-19: Job.gs — closeJob (Staff)
- **ทำ:** Staff ปิดงาน + กรอก qty_actual
  - validate: qty_actual > 0 + มีรูป QC ≥ 1 ใบ
  - status=`completed`
  - set `completed_at`
  - push flex → PM
- **Acceptance:**
  - [ ] block ถ้า qty=0 หรือไม่มีรูป
  - [ ] PM ได้ flex
- **Depends on:** TASK-18
- **By:** Claude Code

### TASK-20: Job.gs — finalizeJob (PM)
- **ทำ:** PM ปิดสมบูรณ์
  - calc yield_pct = qty_actual / qty_planned × 100
  - status=`finalized`
  - **ถ้า in_house:** call Stock receiveFinishedFromJob (type=finished_bulk, oem_job_id=null)
  - **ถ้า OEM:** call Stock receiveFinishedFromJob (tag oem_job_id) + call issueFinishedToOEM ทันที
  - ถ้า yield < threshold → trigger alertLowYield
  - push flex → Owner + Staff (+ Vendor ถ้า OEM)
- **Acceptance:**
  - [ ] yield คำนวณถูก
  - [ ] in-house → finished_bulk เข้าคลังอยู่
  - [ ] OEM → เข้าคลังแล้วเบิกออกทันที (มี Movement 2 ตัว)
- **Depends on:** TASK-19
- **By:** Claude Code

### TASK-21: Job.gs — cancelJob
- **ทำ:** Staff/PM cancel
  - status=`cancelled`
  - **release reservations ทั้งหมด**
  - ถ้า issue ไปแล้ว → ต้อง create return Movements
  - push flex → relevant parties
- **Acceptance:**
  - [ ] reservations ทั้งหมด released
  - [ ] issued materials → return ใน Stock
- **Depends on:** TASK-20
- **By:** Claude Code

---

## Phase 5: Approval Flows

### TASK-22: Approval.gs — requestReissue / approveReissue
- **ทำ:**
  - `requestReissue(job_id, materials[], note)` — PM ขอเบิกซ้ำ → status=`on_hold` + Pending_Changes
  - `approveReissue(pending_id)` — Owner approve → reserve + issue เพิ่ม + status back to in_progress
- **Acceptance:**
  - [ ] on_hold ห้าม Staff continue ผลิต
  - [ ] approve กลับเป็น in_progress + Stock มี Movement เพิ่ม
- **Depends on:** TASK-20
- **By:** Claude Code

### TASK-23: Approval.gs — reportIssue
- **ทำ:** Staff รายงานปัญหา (ไม่ block job)
  - insert `Job_Notes` (type=`report_issue`)
  - push flex → PM
- **Acceptance:**
  - [ ] PM ได้ flex พร้อมรายละเอียด
- **Depends on:** TASK-22
- **By:** Claude Code

---

## Phase 6: OEM Vendor Flow

### TASK-24: OEMStatus.gs — updateOEMStatus
- **ทื:** Vendor only (must own job)
  - validate vendor ทำได้แค่ job ของตัวเอง
  - insert `OEM_Status_Updates`
  - optional: อัปโหลด receipt → Drive
  - push flex → PM + Owner
- **Acceptance:**
  - [ ] vendor A ห้ามอัปเดต vendor B's job
  - [ ] PM + Owner ได้ flex
- **Depends on:** TASK-09
- **By:** Claude Code

### TASK-25: OEMVendor.gs — Owner admin functions
- **ทำ:**
  - `listVendors` (Owner)
  - `addVendor` (Owner)
  - `issueVendorPairingCode` (Owner)
  - `softDeleteVendor` (Owner)
- **Acceptance:**
  - [ ] Owner only
- **Depends on:** TASK-09
- **By:** Claude Code

---

## Phase 7: Alerts + Dashboard

### TASK-26: Alert.gs — alertStaleJobs
- **ทำ:** daily 08:00 — หา job ที่ status ∈ {approved, assigned} > X วัน (default 7) → flex → Owner
- **Acceptance:**
  - [ ] ไม่ alert job in_progress
  - [ ] ใช้ Config `alert_stale_job_days`
- **Depends on:** TASK-20
- **By:** Claude Code

### TASK-27: Alert.gs — alertLowYield (event)
- **ทำ:** called by `finalizeJob` ถ้า yield < threshold → flex → Owner
- **Acceptance:**
  - [ ] ใช้ Config `alert_low_yield_pct` (default 95)
  - [ ] flex มี yield + qty_actual + qty_planned
- **Depends on:** TASK-20
- **By:** Claude Code

### TASK-28: Alert.gs — alertSlowOEM
- **ทำ:** daily 08:00 — หา OEM job ที่ pending_approval + created > X days → flex Owner; หรือ OEM job ที่ approved/assigned แต่ไม่มี OEM_Status_Updates > X days → flex Owner
- **Acceptance:**
  - [ ] crawl `OEM_Status_Updates` ดู last_update_at
- **Depends on:** TASK-24
- **By:** Claude Code

### TASK-29: Alert.gs — dailySummary + weeklySummary
- **ทำ:**
  - daily 18:00: count job เปิด/ปิด/in_progress/finalized วันนี้ → flex Owner
  - Sunday 18:00: yield avg + total qty produced สัปดาห์นี้ → flex Owner
- **Acceptance:**
  - [ ] 2 triggers แยก
  - [ ] sum ถูกต้อง
- **Depends on:** TASK-26
- **By:** Claude Code

### TASK-30: Alert.gs — setupAlertTriggers()
- **ทำ:** delete + recreate 4 time-based triggers
  - alertStaleJobs (daily 08:00)
  - alertSlowOEM (daily 08:00)
  - dailySummary (daily 18:00)
  - weeklySummary (Sunday 18:00)
- **Acceptance:**
  - [ ] รัน 1 ครั้ง → 4 triggers ปรากฏใน Apps Script editor
- **Depends on:** TASK-29
- **By:** Claude Code

### TASK-31: Dashboard.gs — Owner KPIs
- **ทำ:** `getOwnerDashboard()` Owner only
  - total jobs this month (in-house vs OEM)
  - avg yield this month
  - on-time rate
  - jobs in progress / pending / completed
  - top issues (Job_Notes count)
- **Acceptance:**
  - [ ] cache 5 นาที (KPI compute หนัก)
- **Depends on:** TASK-30
- **By:** Claude Code

---

## Phase 8: Flex Cards + WebApp Router

### TASK-32: FlexCard.gs — all cards
- **ทำ:** build helpers (cherry palette):
  - `buildJobReceiptCard` — job created/approved/finalized
  - `buildPendingApprovalCard` — OEM job approval / reissue approval
  - `buildAlertStaleCard` — alertStaleJobs
  - `buildAlertLowYieldCard`
  - `buildAlertSlowOEMCard`
  - `buildDailySummaryCard`
  - `buildWeeklySummaryCard`
  - `buildJobReadyForFinalizeCard` — push PM
- **Acceptance:**
  - [ ] ทุก card มี header logo + brand + footer
  - [ ] ห้าม emoji ยกเว้น ⚠️
- **Depends on:** TASK-31
- **By:** Claude Code

### TASK-33: WebApp.gs — router + audit
- **ทำ:** doPost router + dispatchAction switch
  - actions list:
    - Pairing: getMe, redeemPairing
    - Vendor pairing: getVendorMe, redeemVendorPairing
    - Job (Staff): listMyJobs, startJob, addQCPhoto, closeJob, reportIssue
    - Job (PM): createInHouseJob, createOEMJob, finalizeJob, cancelJob, listJobs, requestReissue
    - Job (Owner): approveOEMJob, rejectOEMJob, approveReissue, getOwnerDashboard
    - OEM (Vendor): listMyOEMJobs, updateOEMStatus
    - Vendor admin (Owner): listVendors, addVendor, issueVendorPairingCode, softDeleteVendor
    - Cross-app: getRecipeFromRD, getStockMaterials, getLotsForMaterials
  - audit logger wrapper
- **Acceptance:**
  - [ ] ทุก action ผ่าน audit
  - [ ] unknown action → return error
- **Depends on:** TASK-32
- **By:** Claude Code

---

## Phase 9: LIFF Frontend

### TASK-34: Foundation files
- **ทำ:** Copy `css/style.css · js/api.js · js/auth.js · js/utils.js · js/camera.js` จาก Stock App template
  - update `config.js` ใส่ 8 LIFF_IDs placeholder
- **Acceptance:**
  - [ ] foundation modules พร้อมใช้ใน LIFF pages
- **Depends on:** —
- **By:** Claude Code

### TASK-35: liff/myid.html
- **ทำ:** Copy + adapt จาก Stock App (เปลี่ยน LIFF_ID_MYID)
- **Acceptance:**
  - [ ] แสดง LINE userId + ปุ่ม copy
- **Depends on:** TASK-34
- **By:** Claude Code

### TASK-36: liff/pair-staff.html
- **ทำ:** Pair flow สำหรับ staff/PM (เหมือน Stock App pair.html)
  - call `getMe` → ถ้า paired → ปิด
  - ถ้าไม่ paired → ใส่รหัส 6 หลัก → call `redeemPairing`
  - แสดง User ID + ปุ่มคัดลอก
- **Acceptance:**
  - [ ] pair ครั้งเดียวเข้าระบบได้
- **Depends on:** TASK-35
- **By:** Claude Code

### TASK-37: liff/pair-vendor.html
- **ทำ:** Pair flow สำหรับ OEM vendor (parallel)
  - call `getVendorMe` instead of `getMe`
  - call `redeemVendorPairing`
- **Acceptance:**
  - [ ] vendor pair สำเร็จเข้า vendor-jobs ได้
- **Depends on:** TASK-36
- **By:** Claude Code

### TASK-38: liff/my-jobs.html (Staff)
- **ทำ:**
  - list job ที่ assign ตัวเอง (status approved/assigned/in_progress)
  - tap job → ไป job-detail.html
  - badge สี: pending=เทา · assigned=ฟ้า · in_progress=ส้ม · completed=เขียว
- **Acceptance:**
  - [ ] reload ใหม่เห็น job ปัจจุบัน
  - [ ] permission staff ไม่เห็น job ของคนอื่น
- **Depends on:** TASK-37
- **By:** Claude Code

### TASK-39: liff/job-detail.html (Staff produce flow)
- **ทำ:**
  - ดู job: รายการสาร + lot ที่ reserve + qty
  - ปุ่ม "เริ่มผลิต" → call startJob
  - ระหว่างผลิต: ปุ่มถ่ายรูป QC (camera.js + stamp · stage select start/middle/end/failed)
  - กรอก qty_actual + ปุ่ม "ปิดงาน" → call closeJob
  - validate มีรูป QC ≥ 1 ใบก่อนปิดงาน
  - ปุ่ม "รายงานปัญหา" → call reportIssue
  - ปุ่ม "Cancel งาน" → call cancelJob (ถาม confirm)
- **Acceptance:**
  - [ ] ห้ามปิดงานถ้าไม่มีรูป QC
  - [ ] camera.js ทำงาน + stamp ติด
  - [ ] cancel → confirm dialog
- **Depends on:** TASK-38
- **By:** Claude Code

### TASK-40: liff/create-job.html (PM)
- **ทำ:**
  - select vendor_type (in_house / oem)
  - ถ้า OEM → select vendor
  - select finished_material + qty + recipe_id
  - **call getRecipeFromRD** → แสดง BOM
  - **call getLotsForMaterials** → แสดง lot suggestion (FIFO)
  - PM override lot ได้ (dropdown ต่อสาร)
  - select assigned_to (staff)
  - ปุ่ม "สร้าง" (in-house = auto-approve) / "ขออนุมัติ Owner" (OEM)
- **Acceptance:**
  - [ ] BOM ดึงจาก RD ถูก
  - [ ] lots ดึงจาก Stock ถูก
  - [ ] in-house สร้างได้เลย · OEM → pending
- **Depends on:** TASK-39
- **By:** Claude Code

### TASK-41: liff/finalize.html (PM)
- **ทำ:**
  - list jobs status=`completed`
  - tap job → ดูรูป QC + qty_actual
  - calc yield preview
  - ปุ่ม "ปิดสมบูรณ์" → call finalizeJob (confirm dialog ถ้า yield < 95%)
- **Acceptance:**
  - [ ] finalize → job ขึ้น Stock App ทันที (in-house) / เบิกออก OEM (ถ้า OEM)
- **Depends on:** TASK-40
- **By:** Claude Code

### TASK-42: liff/owner-admin.html (Owner — 5 tabs)
- **ทำ:** verify isOwner first, 5 tabs:
  1. **Dashboard** — KPIs (call getOwnerDashboard)
  2. **OEM Vendors** — list + add + issue pairing code + soft-delete
  3. **Approvals** — list pending (OEM job + reissue) + approve/reject
  4. **All Jobs** — list ทั้งหมด + filter + cancel
  5. **Audit** — Audit_Log latest 100
- **Acceptance:**
  - [ ] not_owner → "คุณไม่มีสิทธิ์"
  - [ ] dashboard cache 5 นาที
- **Depends on:** TASK-41
- **By:** Claude Code

### TASK-43: liff/vendor-jobs.html (OEM)
- **ทำ:**
  - call getVendorMe (vendor-aware)
  - list job ของ vendor ตัวเอง
  - tap job → status update form
  - select status (material_received / in_progress / shipped_back / received)
  - กรอก note
  - optional: ถ่ายรูป receipt (camera.js)
  - submit → call updateOEMStatus
- **Acceptance:**
  - [ ] vendor A เห็นแต่ job ของ vendor A
  - [ ] PM + Owner ได้ flex
- **Depends on:** TASK-42
- **By:** Claude Code

---

## Phase 10: Rich Menu + Deploy

### TASK-44: scripts/setup_rich_menu.py
- **ทำ:** Adapt จาก Stock App
  - sections: my-jobs / create-job / finalize / admin (สีเข้ม)
  - 4 ปุ่ม + admin ปุ่มที่ 5 (สำหรับ Owner)
- **Acceptance:**
  - [ ] รัน script → rich menu ขึ้น LINE
- **Depends on:** —
- **By:** Claude Code

### TASK-45: Deploy Apps Script Web App
- **ทำ:** Apps Script editor → Deploy → New → Web app → Execute as: Me / Access: Anyone
- **Acceptance:**
  - [ ] Web App URL ใช้ได้
- **By:** พี่ปุ้ย

### TASK-46: Update LIFF config + GitHub Pages
- **ทำ:**
  - update `liff/js/config.js` API_URL + 8 LIFF_IDs
  - `git push` → GitHub Pages auto-deploy
- **Acceptance:**
  - [ ] 8 LIFF URLs เปิดได้ในเบราว์เซอร์
- **Depends on:** TASK-45
- **By:** Claude Code + พี่ปุ้ย

### TASK-47: Update LINE Developers
- **ทำ:**
  - update 8 LIFF endpoint URLs
  - set webhook URL = Apps Script Web App URL
- **By:** พี่ปุ้ย

### TASK-48: Setup all triggers
- **ทำ:** รันใน Apps Script editor:
  - `setupPairingTrigger()` (staff codes expire)
  - `setupVendorPairingTrigger()`
  - `setupAlertTriggers()` (4 alerts)
- **Acceptance:**
  - [ ] Triggers tab ใน Apps Script editor มี 6 triggers
- **Depends on:** TASK-47
- **By:** Claude Code

---

## Phase 11: Test End-to-End

### TASK-49: Test In-house Flow
- **ทำ:** end-to-end test
  - Owner เพิ่ม PM + 1 Staff
  - Owner ออก pairing code → PM/Staff pair
  - PM สร้าง in-house job → Staff รับ → ผลิต → ปิดงาน → PM finalize
  - ตรวจ Stock App ว่ามี finished_bulk เข้า + raw materials หัก
- **Acceptance:**
  - [ ] ทุกขั้นไม่มี error
  - [ ] Stock App data ถูกต้อง

### TASK-50: Test OEM Flow
- **ทำ:** end-to-end test
  - Owner เพิ่ม OEM vendor + ออก pairing code
  - Vendor pair
  - PM สร้าง OEM job → Owner approve → Staff ผลิต → ปิดงาน → PM finalize
  - ตรวจ Stock App: finished_bulk เข้าแล้วเบิกออก (Movement 2 ตัว)
  - Vendor อัปเดต status "received"
- **Acceptance:**
  - [ ] ทุกขั้นไม่มี error

### TASK-51: Test Edge Cases
- **ทำ:** 
  - cancel job → reservations released
  - request reissue → Owner approve → continue
  - report issue → PM ได้ flex
  - 2 PM แย่ง lot เดียวกัน → 2nd ได้ error
- **Acceptance:**
  - [ ] ทุก edge case ผ่าน

### TASK-52: Train ทีม
- **ทำ:** สอน PM + Staff + 1 OEM vendor test
- **By:** พี่ปุ้ย + Claude Code (เขียน user guide)

---

## Definition of Done

- [ ] ทุก task ติ๊กครบ
- [ ] In-house + OEM flows ผ่าน end-to-end
- [ ] Daily/weekly alerts ทำงาน
- [ ] Owner dashboard แสดง KPIs
- [ ] Stock App + RD App integration ทำงาน
- [ ] CONTEXT.md ตรงกับ implementation
- [ ] commit + push GitHub
- [ ] ส่ง LIFF URLs ให้ทีม

---

## Notes สำคัญสำหรับ Claude Code

1. **clasp push** หลังแก้ .gs ทุกครั้ง — ห้ามบอกพี่ปุ้ยให้ push เอง
2. **setupProperties()** ต้องมี — พี่ปุ้ยรันครั้งเดียวจบ ห้ามใส่ properties manual
3. **คัดลอก User ID button** บน pair-staff.html + pair-vendor.html — ห้ามขาด
4. **ห้าม `<input type="file">`** สำหรับ QC + OEM receipt — ใช้ camera.js เท่านั้น
5. **Flex Message เท่านั้น** — ห้าม plain text push (ยกเว้น `/id` command response)
6. **try-catch ทุก function** + log ลง `Logs`
7. **Cross-app calls** ต้องมี retry 3 ครั้ง + log
8. **Stock App update** (Phase 0) ต้องเสร็จก่อน Phase 4
9. **OEM และ Staff pairing ใช้ Sheet ต่างกัน** — ห้าม mix
10. **เวลา reserve fail ต้อง rollback** ทุกตัวที่ reserve ไปแล้ว

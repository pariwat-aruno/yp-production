# CLAUDE.md — YP Production

> **อ่านไฟล์นี้ก่อนเริ่มทำงานบน project นี้ทุกครั้ง**

---

## 1. Stack ที่บังคับใช้

| Layer | ใช้อะไร |
|---|---|
| Frontend (LIFF) | GitHub Pages (vanilla HTML + ES module) |
| Backend (API) | Google Apps Script Web App (doPost JSON) |
| Database | Google Sheet (15 tabs) |
| File storage | Google Drive (`/YP-Production/<YYYY-MM>/<qc\|oem-receipt>/`) |
| Channel | LINE Messaging API + LIFF + rich menu |
| CI/CD | GitHub Actions (pages.yml) |

**ห้าม:**
- ห้าม host LIFF บน Apps Script HtmlService
- ห้าม commit secret (token/secret) ลง git
- ห้าม set deployment access ผ่าน clasp
- ห้ามใช้ `<input type="file">` — ใช้ camera.js (getUserMedia) เท่านั้น

---

## 2. โครงสร้าง project

```
yp-production/
├── CONTEXT.md              # glossary + 15 sheets data model (บังคับใช้)
├── TASKS.md                # 52 tasks ใน 11 phases
├── README.md
├── CLAUDE.md               # ไฟล์นี้
├── docs/architecture.md    # Mermaid + 8 flows + setup plan
├── .github/workflows/pages.yml
├── .gitignore
├── apps-script/            # backend (clasp push)
│   ├── appsscript.json
│   ├── package.json
│   ├── .claspignore
│   ├── Setup.gs            # ⚠️ schema 15 sheets + config defaults
│   ├── Logger.gs           # foundation
│   ├── Config.gs           # foundation (รองรับ getConfig(key, default))
│   ├── Utils.gs            # foundation + formatISOBangkok
│   ├── LineApi.gs          # foundation
│   ├── DriveStore.gs       # foundation (year-month/sub-folder)
│   ├── Reminder.gs         # stub (Production ใช้ Alert.gs)
│   ├── WebApp.gs           # router 30+ actions + audit
│   ├── FlexCard.gs         # ⚠️ project cards
│   ├── Pairing.gs          # staff/PM/owner pairing (Sheet: Employees)
│   ├── VendorPairing.gs    # OEM vendor pairing (Sheet: OEM_Vendors — parallel track)
│   ├── Job.gs              # createJob/start/close/finalize/cancel
│   ├── Approval.gs         # OEM job + reissue + cancel approval
│   ├── OEMStatus.gs        # vendor status updates
│   ├── OEMVendor.gs        # owner manages OEM vendors
│   ├── CrossApp.gs         # Stock + RD App readers + writers (HTTP client)
│   ├── Alert.gs            # 4 triggers (stale/yield/slow-oem/summary)
│   └── Dashboard.gs        # Owner KPIs
├── liff/                   # frontend (GitHub Pages)
│   ├── css/style.css
│   ├── js/{config,api,auth,utils,camera}.js
│   ├── img/logo.jpg        # ⚠️ ต้องวางเอง
│   ├── myid.html           # ดู User ID
│   ├── pair-staff.html     # pair บัญชี staff/PM
│   ├── pair-vendor.html    # pair บัญชี OEM
│   ├── my-jobs.html        # Staff list งานที่ assign
│   ├── job-detail.html     # Staff produce flow (start/QC/close)
│   ├── create-job.html     # PM สร้างใบสั่งผลิต
│   ├── finalize.html       # PM ปิดสมบูรณ์
│   ├── owner-admin.html    # Owner 5 tabs
│   └── vendor-jobs.html    # OEM vendor view + update status
└── scripts/setup_rich_menu.py
```

---

## 3. Phased workflow (เคร่งครัด — ดู TASKS.md)

- **Phase 0**: Stock App update (เพิ่ม column + Lot_Reservations + 5 endpoints)
- **Phase 1**: Setup database/Drive/Properties
- **Phase 2**: Pairing modules (staff + vendor parallel)
- **Phase 3**: Cross-app integration (RD reader + Stock reader/writer)
- **Phase 4**: Job order management
- **Phase 5**: Approval flows
- **Phase 6**: OEM vendor flow
- **Phase 7**: Alerts + Dashboard
- **Phase 8**: FlexCard + WebApp router
- **Phase 9**: LIFF frontend
- **Phase 10**: Rich menu + Deploy
- **Phase 11**: End-to-end test

---

## 4. Workflow per code change

```
แก้ local
   ↓
clasp push --force                      # อัพ HEAD
   ↓
clasp create-version "<desc>"           # snapshot
   ↓
[ผู้ใช้] Apps Script → Deploy → Manage  # UI deploy
```

**สำคัญ:** Claude Code ต้องเป็นคน `clasp push` เอง ทุกครั้งที่แก้ code — ห้ามบอกพี่ปุ้ยให้ push เอง

---

## 5. Conventions (บังคับ)

### Code
- Comment ไทย, function/var อังกฤษ
- ทุก function try-catch + log Sheet `Logs`
- Datetime: `Asia/Bangkok` ISO 8601 พร้อม `+07:00` (`formatISOBangkok()`)
- Idempotent setup functions
- ID format: ดู CONTEXT.md § 5

### Config separation
- **Script Properties** = secret + IDs (ACCESS_TOKEN, SECRET, SHEET_ID, DRIVE_FOLDER_ID, STOCK_SHEET_ID, RD_SHEET_ID, 7 LIFF_IDs, BRAND_NAME)
- **Sheet `Config`** = settings ที่ Owner แก้เองได้ (owner_line_user_ids, alert_*, summary_*)

### Brand & UI
- Cherry red palette (#c8102e primary, #9a0c24 dark)
- ห้าม emoji ยกเว้น ⚠️
- Logo + brand text ทุกหน้า + flex card

### Camera (anti-fraud)
- `getUserMedia` (camera.js) — ห้าม `<input type=file>`
- `captureFromVideoWithStamp(videoEl, label)` ฝัง timestamp + brand
- QC: บังคับอย่างน้อย 1 รูป ก่อน Staff ปิดงาน
- OEM receipt: optional (Vendor อัปเดต status)

---

## 6. Access control — 5 ระดับ + 3 layers

### ชั้น 1 — LIFF apps แยกตัว
- **Staff LIFF** (3): my-jobs · job-detail · pair-staff
- **PM LIFF** (2): create-job · finalize
- **Owner LIFF** (1): owner-admin
- **Vendor LIFF** (2): pair-vendor · vendor-jobs
- + myid.html shared

### ชั้น 2 — Rich menu
- 4 ปุ่มหลัก + 1 admin (สีเข้ม) สำหรับ Owner
- Vendor ไม่ใช้ rich menu — ใช้ deep link ของ vendor-jobs.html

### ชั้น 3 — Backend verify
- `isPairedStaff(lineUserId)` — staff/pm/owner
- `isPM(lineUserId)` — pm or owner
- `isOwner(lineUserId)` — owner only
- `isVendor(lineUserId)` — vendor (parallel track)
- `getVendorId(lineUserId)` — return vendor_id ของ vendor นั้น

**สำคัญ:** Vendor flow ทุกตัวต้องเช็คว่า job เป็นของ vendor_id ตรงกัน — ห้าม vendor A เห็น job ของ vendor B

---

## 7. Pairing flow

### Staff/PM/Owner Pairing
ดู CONTEXT.md § 7 — pattern เหมือน Stock App

### OEM Vendor Pairing (parallel track)
1. Owner เปิด admin → tab "OEM Vendors" → เพิ่ม vendor (name, contact)
2. กดปุ่ม "ออกรหัส" → ระบบ generate code 6 หลัก
3. Owner ส่ง code ให้ลูกค้า OEM ทาง LINE / email
4. Vendor เปิด pair-vendor.html → ใส่ code → call `redeemVendorPairing`
5. ระบบ insert `Vendor_User_Map` → vendor ใช้งานได้

**กฎสำคัญ:**
- Vendor ใช้ Sheet ต่าง (OEM_Vendors / Vendor_User_Map / Vendor_Pairing_Codes)
- ห้ามใช้ Sheet ของ Employees
- Vendor มี LIFF เฉพาะ (pair-vendor + vendor-jobs) ห้ามเข้า Staff/PM LIFF ได้

---

## 8. Cross-App Integration (สำคัญ)

### Production App ↔ Stock App
**อ่านผ่าน Sheet cross-read:**
- `getLotsForMaterials(material_ids[])` — batch query
- `getStockMaterials(type='raw_material')` — list สาร

**เขียนผ่าน Stock App Web App (HTTP):**
- `reserveLot` · `releaseLot` (lock/unlock lot)
- `issueMaterialFromJob` (เบิกออก programmatic)
- `receiveFinishedFromJob` (รับสารผลิตเสร็จเข้าคลัง)
- `issueFinishedToOEM` (เบิกออกส่งให้ OEM customer)

**ต้องมี API key** ใน Stock App ตอบกลับ (Production App ส่ง `X-API-KEY` header)

### Production App ↔ RD App
**อ่านผ่าน Sheet cross-read:**
- `getRecipeFromRD(recipe_id)` — return BOM

---

## 9. Gotchas (เจอจริงตอน build Stock App)

| ปัญหา | สาเหตุ | วิธีแก้ |
|---|---|---|
| LIFF + Apps Script HtmlService = iframe sandbox block | webview bridge | host LIFF บน GitHub Pages |
| GitHub Pages บน private repo = paid | GitHub Free | repo ต้องเป็น public |
| `clasp create-deployment` reset access | clasp 3.x | ใช้ UI deploy |
| Web App POST → 302 redirect | normal | browser fetch + LINE webhook follow |
| LINE webhook Verify = 302 fail | LINE Verify ไม่ follow | ignore |
| Sheet `08:00` กลายเป็น Date object | Sheets auto-convert | format → 'HH:mm' string |
| Drive `/view` URL ใน Flex ไม่ render | Drive HTML viewer | แปลง → `/thumbnail?id=...&sz=w800` |
| iOS file input show gallery แม้ใส่ capture | browser ignore hint | ใช้ getUserMedia |
| Apps Script timeout 6 นาที | upload หลายรูปช้า | sequential + log progress |
| Cross-Sheet read ช้า | quota call | cache 5 นาที |

---

## 10. Test pattern

ทุก flow ต้องมี:
- `testCreateInHouseJob_()` bypass auth
- `previewJobReadyForFinalizeCard_()` ส่ง flex preview
- `testFinalizeJob_()` mock yield calc

DEV mode:
- `DEV_MOCK_LIFF: true` ใน config.js → ทดสอบ browser ปกติ

---

## 11. ห้ามทำ (Out of Scope MVP)

- ❌ บรรจุภัณฑ์ (ขวด/หลอด/ซอง) — Phase 2
- ❌ Production scheduling (Gantt) — Phase 2
- ❌ Cost optimization — Phase 2
- ❌ Multi-line/multi-shift — สำหรับทีม 1-3 คน
- ❌ Sales App integration — รอ Sales App เสร็จ
- ❌ Quality grade ระดับเชิงลึก — แค่ pass/fail
- ❌ Auto-deduct ตอนสั่งผลิต — ใช้ reservation pattern แทน

ถ้าขอเหล่านี้ → "ออก scope MVP — Phase 2"

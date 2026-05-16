# Architecture — YP Production

> **Status:** Draft v1
> **อ่านก่อน:** [CONTEXT.md](../CONTEXT.md)

---

## 1. ภาพรวมระบบ

```mermaid
graph TD
    subgraph "Channels"
        STAFF[พนักงานผลิต<br/>1-3 คน]
        PM[PM<br/>1 คน]
        OWNER[เจ้าของ<br/>พี่ปุ้ย]
        VENDOR[ลูกค้า OEM<br/>หลายราย]
    end

    subgraph "LIFF Apps - GitHub Pages"
        L_STAFF[Staff LIFF<br/>list-jobs/start/qc/close]
        L_PM[PM LIFF<br/>create/assign/finalize]
        L_OWNER[Owner LIFF<br/>dashboard/approve/audit]
        L_VENDOR[OEM Vendor LIFF<br/>my-jobs/status-update]
        L_PAIR[Pair LIFF<br/>staff + vendor]
    end

    subgraph "Backend - Apps Script Web App"
        APPS[YP Production API<br/>doPost router]
    end

    subgraph "Data Layer"
        SHEET[(YP Production DB<br/>12 sheets)]
        DRIVE[(Drive<br/>QC photos +<br/>OEM receipts)]
    end

    subgraph "Cross-App"
        STOCK[(Stock App DB<br/>cross-Sheet)]
        RD[(RD App DB<br/>cross-Sheet)]
        SALES[(Sales App<br/>future)]
    end

    subgraph "Notifications"
        LINE[LINE Messaging API]
    end

    subgraph "Triggers"
        T[Time-based Triggers<br/>daily 08:00 / 18:00]
    end

    STAFF -->|rich menu| L_STAFF
    PM -->|rich menu| L_PM
    OWNER -->|rich menu| L_OWNER
    VENDOR -->|deep link| L_VENDOR
    STAFF & PM & OWNER & VENDOR -->|first time| L_PAIR

    L_STAFF & L_PM & L_OWNER & L_VENDOR & L_PAIR -->|POST JSON| APPS

    APPS -->|verify role| APPS
    APPS -->|read/write| SHEET
    APPS -->|upload images| DRIVE

    APPS -->|cross-Sheet| STOCK
    APPS -->|cross-Sheet| RD
    SALES -.future.->|trigger jobs| APPS

    APPS -->|push flex| LINE
    LINE -->|ส่ง flex card| OWNER & PM & STAFF & VENDOR

    T -->|run daily| APPS

    style SHEET fill:#34a853,color:#fff
    style STOCK fill:#fbbc04,color:#000
    style RD fill:#fbbc04,color:#000
    style SALES fill:#cccccc,color:#666,stroke-dasharray:5
    style LINE fill:#00B900,color:#fff
    style DRIVE fill:#4285f4,color:#fff
```

**Legend:**
- 🟢 YP Production DB = ฐานข้อมูลหลัก
- 🟡 Cross-app Sheets = อ่าน-เขียนข้าม (Stock, RD)
- ⚪ Sales App = อนาคต (placeholder)
- 🟢 LINE = notification channel

---

## 2. Data Flows — 8 flows หลัก

### Flow A: Pairing (Staff/PM)
ดู Stock App architecture — pattern เหมือนกันทุกประการ
ต่างแค่ Sheet `Employees` มี role enum `owner / pm / staff`

### Flow B: Pairing (OEM Vendor)
| # | Step | ใครทำ | ปลายทาง |
|---|---|---|---|
| 1 | Owner เปิด admin tab "OEM Vendors" → เพิ่ม vendor | Owner | `OEM_Vendors` |
| 2 | Owner กด "ออกรหัส" → ระบบ generate code 6 หลัก | Owner | `Vendor_Pairing_Codes` |
| 3 | Owner ส่ง code ให้ลูกค้า OEM ทาง LINE/email | manual | — |
| 4 | ลูกค้า OEM เปิด LIFF pair-vendor.html → ใส่ code | Vendor | APPS `redeemVendorPairing` |
| 5 | ระบบ verify + insert `Vendor_User_Map` | APPS | Sheet |
| 6 | ลูกค้า OEM เปิด LIFF my-jobs.html ดู job ของตัวเองได้ | Vendor | APPS `getMyOEMJobs` |

### Flow C: สร้าง In-house Job Order
| # | Step | ใครทำ | ปลายทาง |
|---|---|---|---|
| 1 | PM เปิด LIFF create-job.html → กด "+ ใบสั่งใหม่" | PM | LIFF |
| 2 | เลือก type=in_house | PM | LIFF |
| 3 | เลือกสินค้า (finished_bulk) + qty + recipe_id | PM | LIFF |
| 4 | LIFF call `getRecipe(recipe_id)` → ดึง BOM จาก RD App | LIFF→APPS | RD Sheet |
| 5 | LIFF call `getLotsForBOM(materials[])` → ดึง lots จาก Stock | LIFF→APPS | Stock Sheet |
| 6 | LIFF แสดง lot แต่ละสาร (FIFO ที่เลือก default) — PM override ได้ | PM | LIFF |
| 7 | กด "สร้าง + อนุมัติ" → call `createInHouseJob` | LIFF→APPS | APPS |
| 8 | APPS verify isPM + create job + reserveLots (cross-app to Stock) | APPS | Sheet + Stock |
| 9 | status = `assigned` (PM ระบุ assigned_to_emp_code ตอนสร้าง) | APPS | Sheet |
| 10 | push flex "งานใหม่" → Staff ที่ assign | APPS | LINE |

### Flow D: สร้าง OEM Job Order (multi-level approval)
| # | Step | ใครทำ | ปลายทาง |
|---|---|---|---|
| 1-6 | เหมือน Flow C แต่ type=oem + เลือก oem_vendor_id | PM | LIFF |
| 7 | กด "ส่งขออนุมัติจาก Owner" → call `proposeOEMJob` | LIFF→APPS | APPS |
| 8 | APPS create job (status=`pending_approval`) + insert `Pending_Changes` | APPS | Sheet |
| 9 | reserve lots ทันที (lock ป้องกัน lot ถูกแย่ง) | APPS | Stock |
| 10 | push flex "OEM Job รออนุมัติ" → Owner | APPS | LINE |
| 11 | Owner เปิด admin → approve | Owner | LIFF |
| 12 | APPS update job status=`assigned` + push staff + push vendor | APPS | LINE |

### Flow E: Staff ผลิต batch
| # | Step | ใครทำ | ปลายทาง |
|---|---|---|---|
| 1 | Staff เปิด LIFF my-jobs.html → เห็น job ที่ assign | Staff | LIFF |
| 2 | กด job → ดูรายการสาร + lot ที่ reserve | Staff | LIFF |
| 3 | กด "เริ่มผลิต" → call `startJob` → status=`in_progress` | LIFF→APPS | Sheet |
| 4 | APPS issue materials (cross-app: hit Stock App `issueMaterialFromJob`) | APPS | Stock |
| 5 | Staff ถ่ายรูป QC (start/middle/end) ระหว่างผลิต | Staff | LIFF (camera.js) |
| 6 | call `addQCPhoto(job_id, stage, photo)` | LIFF→APPS | Drive + Sheet |
| 7 | กด "ปิดงาน" + กรอก qty จริง → call `closeJob` | LIFF→APPS | APPS |
| 8 | APPS validate (qty > 0, มีรูป QC อย่างน้อย 1) + status=`completed` | APPS | Sheet |
| 9 | push flex "งานเสร็จ รอ PM ปิดสมบูรณ์" → PM | APPS | LINE |

### Flow F: PM ปิดสมบูรณ์ (Finalize)
| # | Step | ใครทำ | ปลายทาง |
|---|---|---|---|
| 1 | PM เปิด LIFF finalize.html → เห็น jobs `completed` | PM | LIFF |
| 2 | กด job → review qty + รูป QC + yield calc | PM | LIFF |
| 3 | กด "ปิดสมบูรณ์" → call `finalizeJob` | LIFF→APPS | APPS |
| 4 | APPS calculate yield_pct + status=`finalized` | APPS | Sheet |
| 5 | **ถ้า in_house:** call Stock `receiveFinishedFromJob(job_id, qty)` → เข้าคลัง type=finished_bulk | APPS | Stock |
| 6 | **ถ้า OEM:** call Stock `receiveFinishedFromJob` (tag oem_job_id) → เข้าคลังชั่วคราว | APPS | Stock |
| 7 | **ถ้า OEM:** call Stock `issueFinishedToOEM` (เบิกออกส่งลูกค้า) | APPS | Stock |
| 8 | ถ้า yield < threshold → trigger `alertLowYield` → push Owner | APPS | LINE |
| 9 | push flex "งานปิดสมบูรณ์" → Staff + Owner (+ Vendor ถ้า OEM) | APPS | LINE |

### Flow G: Hold Job (เบิกซ้ำกรณีผลิตผิด)
| # | Step | ใครทำ | ปลายทาง |
|---|---|---|---|
| 1 | Staff รายงานปัญหา → call `reportIssue(job_id, note)` | Staff | APPS |
| 2 | PM ตรวจสอบ → ตัดสินใจขอ Owner approve เบิกซ้ำ | PM | LIFF |
| 3 | PM กด "ขออนุมัติเบิกซ้ำ" → call `requestReissue(job_id, materials[])` | PM | APPS |
| 4 | APPS create `Pending_Changes` (type=reissue_material) + job status=`on_hold` | APPS | Sheet |
| 5 | push flex "ขอเบิกสารซ้ำ" → Owner | APPS | LINE |
| 6 | Owner approve → call `approveReissue` | Owner | APPS |
| 7 | APPS reserve + issue เพิ่ม + status กลับเป็น `in_progress` | APPS | Stock |
| 8 | push flex "อนุมัติแล้ว" → PM + Staff | APPS | LINE |

### Flow H: OEM Customer อัปเดต Status
| # | Step | ใครทำ | ปลายทาง |
|---|---|---|---|
| 1 | OEM เปิด LIFF my-jobs.html → เห็น job ของ vendor ตัวเอง | Vendor | LIFF |
| 2 | กด job → กรอก status update (material_received / in_progress / shipped_back) | Vendor | LIFF |
| 3 | (option) อัปโหลด receipt/spec sheet | Vendor | LIFF (camera.js) |
| 4 | call `updateOEMStatus` | LIFF→APPS | APPS |
| 5 | APPS insert `OEM_Status_Updates` | APPS | Sheet |
| 6 | push flex "ลูกค้า OEM อัปเดต" → PM + Owner | APPS | LINE |

---

## 3. Sheet Structure

ดู [CONTEXT.md § 4 Data Model](../CONTEXT.md#4-data-model)

**สรุป 12 sheets:**
1. `Employees` (foundation pattern)
2. `User_Map`
3. `Pairing_Codes`
4. `OEM_Vendors` (project)
5. `Vendor_User_Map` (project — parallel pairing track)
6. `Vendor_Pairing_Codes` (project)
7. `Job_Orders` (project — core entity)
8. `Job_Materials` (project)
9. `Job_QC_Photos` (project)
10. `Job_Notes` (project)
11. `OEM_Status_Updates` (project)
12. `Pending_Changes` (foundation pattern)
13. `Audit_Log` (foundation)
14. `Logs` (foundation)
15. `Config` (foundation)

(15 sheets รวม audit/logs/config)

---

## 4. Drive Structure

```
/YP-Production/                              # root (DRIVE_FOLDER_ID)
├── 2026-05/
│   ├── qc/
│   │   ├── QC-20260515-0001.jpg
│   │   └── ...
│   └── oem-receipt/
│       ├── OEMU-20260515-0001.jpg
│       └── ...
└── 2026-06/
    └── ...
```

**Permission:** anyone with link (เพราะ Flex Message thumbnail ต้องเข้าถึงได้)

---

## 5. Cross-App Integration

### Read from RD App
```javascript
// Production calls RD
const recipe = readRDSheet(RD_SHEET_ID).getRecipe(recipe_id);
// returns { recipe_id, name, materials: [{material_id, qty_per_unit, unit}], yield_expected }
```

### Read + Write Stock App
**Stock App must add 5 new endpoints (TASK กลุ่ม Stock App update):**
- `reserveLot({lot_id, qty, job_id})` — lock lot
- `releaseLot({reservation_id})` — unlock
- `issueMaterialFromJob({job_material_id})` — หักจริง (เบิกออก programmatic)
- `receiveFinishedFromJob({job_id, material_id, qty, type, oem_job_id?})` — รับเข้าคลัง
- `issueFinishedToOEM({job_id})` — เบิกออกส่งลูกค้า OEM

**Stock App schema changes:**
1. `Materials.type` (`raw_material` / `finished_bulk`)
2. `Inventory_Lots.oem_job_id` (nullable, สำหรับ OEM finished)
3. New Sheet `Lot_Reservations` (`reservation_id` · `lot_id` · `qty` · `reserved_by_job_id` · `status` · `created_at`)

### Sales App (future)
- Production App รับ trigger จาก Sales App ได้ผ่าน `createJobFromOrder(order_id)` (endpoint placeholder)
- ตอนนี้ MVP: PM input manual ผ่าน LIFF

---

## 6. Setup Plan

### Day 0 — Stock App Update (prerequisite)
- [ ] **Step A:** เพิ่ม column `type` ใน Stock App `Materials` + migration default `raw_material`
- [ ] **Step B:** เพิ่ม column `oem_job_id` ใน Stock App `Inventory_Lots`
- [ ] **Step C:** สร้าง Sheet `Lot_Reservations` ใน Stock App
- [ ] **Step D:** เพิ่ม 5 endpoints ใหม่ใน Stock App
- [ ] **Step E:** deploy Stock App version ใหม่ + test endpoints

### Day 1 Morning — Foundation Setup
- [ ] **Step 1:** สร้าง Google Sheet "YP Production DB" + copy SHEET_ID
- [ ] **Step 2:** สร้าง Drive folder "YP-Production" + copy DRIVE_FOLDER_ID
- [ ] **Step 3:** สร้าง Apps Script project + clasp setup + push foundation files
- [ ] **Step 4:** ตั้ง Script Properties (SHEET_ID, DRIVE_FOLDER_ID, STOCK_SHEET_ID, RD_SHEET_ID)
- [ ] **Step 5:** รัน `setupDatabase()` → สร้าง 15 sheets
- [ ] **Step 6:** รัน `seedConfig()` → ใส่ค่า default
- [ ] **Step 7:** รัน `setupDrive()` → set permission
- [ ] **Step 8:** สร้าง LINE Messaging API channel + ใส่ ACCESS_TOKEN + SECRET ใน Script Properties
- [ ] **Step 9:** สร้าง 7 LIFF apps (pair-staff / pair-vendor / my-jobs / create-job / finalize / owner-admin / vendor-jobs)

### Day 1 Afternoon — Backend Build
- [ ] **Step 10:** Build `Pairing.gs` (staff)
- [ ] **Step 11:** Build `VendorPairing.gs` (OEM)
- [ ] **Step 12:** Build `Job.gs` (create/start/close/finalize/cancel)
- [ ] **Step 13:** Build `Approval.gs` (OEM approval / hold job / reissue)
- [ ] **Step 14:** Build `OEMStatus.gs` (vendor updates)
- [ ] **Step 15:** Build `Alert.gs` (4 triggers)
- [ ] **Step 16:** Build `FlexCard.gs` (job receipt / pending / alert cards)
- [ ] **Step 17:** Build `CrossApp.gs` (Stock + RD reads/writes)
- [ ] **Step 18:** Update `WebApp.gs` router + audit logger
- [ ] **Step 19:** Build `Dashboard.gs` (Owner KPIs)

### Day 2 Morning — LIFF Frontend
- [ ] **Step 20:** Build `pair-staff.html`
- [ ] **Step 21:** Build `pair-vendor.html`
- [ ] **Step 22:** Build `my-jobs.html` (Staff)
- [ ] **Step 23:** Build `job-detail.html` (Staff produce flow)
- [ ] **Step 24:** Build `create-job.html` (PM)
- [ ] **Step 25:** Build `finalize.html` (PM)
- [ ] **Step 26:** Build `owner-admin.html` (Owner — 5 tabs)
- [ ] **Step 27:** Build `vendor-jobs.html` (OEM)
- [ ] **Step 28:** Build `myid.html`

### Day 2 Afternoon — Deploy + Test
- [ ] **Step 29:** Deploy Apps Script Web App "Anyone"
- [ ] **Step 30:** update `liff/js/config.js` API_URL + 8 LIFF_IDs
- [ ] **Step 31:** push GitHub + verify GitHub Pages
- [ ] **Step 32:** update 8 LIFF endpoint URLs ใน LINE Developers
- [ ] **Step 33:** set LINE webhook URL
- [ ] **Step 34:** สร้าง rich menu image + รัน setup_rich_menu.py

### Day 3 — Triggers + Train
- [ ] **Step 35:** รัน `setupAlertTriggers()` (4 triggers)
- [ ] **Step 36:** test end-to-end ทุก flow
- [ ] **Step 37:** เพิ่ม Owner + PM + Staff + 1 OEM vendor test
- [ ] **Step 38:** train ทีม

---

## 7. Edge Cases

| สถานการณ์ | วิธีรับมือ | implement |
|---|---|---|
| RD App offline / recipe หาย | retry + error message "ดึงสูตรไม่สำเร็จ — ตรวจสอบ RD App" | CrossApp.gs |
| Stock App offline ตอน reserve | error → ห้าม create job | Job.gs |
| 2 PM สร้าง job ใช้ lot เดียวกัน (race) | `Lot_Reservations` first-come — 2nd ได้ error | Stock App reserveLot |
| PM cancel job ที่ approve แล้ว | release reservations + audit | Job.gs |
| Staff ปิดงาน qty=0 | block + ขอให้ใช้ "cancel" แทน | Job.gs validate |
| Staff ปิดงานไม่มีรูป QC | block — บังคับอย่างน้อย 1 รูป | Job.gs validate |
| Staff ลืม cancel กลางทาง · job ค้าง | trigger `alertStaleJobs` (08:00 daily) | Alert.gs |
| Yield < 95% | trigger `alertLowYield` (event-driven) | Alert.gs |
| OEM ส่งของกลับช้า | trigger `alertSlowOEM` (08:00 daily) | Alert.gs |
| OEM ไม่อัปเดต status เลย | PM อัปเดตเอง (มี role override) | OEMStatus.gs |
| Apps Script timeout | upload รูปทีละใบ (sequential) + log progress | Job.gs |
| LINE push fail | retry 3 ครั้ง exponential | LineApi.gs |
| Owner reject OEM job หลัง reserve lot | release reservations + audit | Approval.gs |
| Reissue ระหว่าง finalized | block — ต้องสร้าง job ใหม่ | Job.gs |

---

## 8. Next Steps

- [ ] Copy `architecture.md` ไปวาง GitHub `docs/architecture.md`
- [ ] ดู `TASKS.md` ที่สร้างพร้อมกัน
- [ ] ส่งให้ Claude Code build ทีละ task

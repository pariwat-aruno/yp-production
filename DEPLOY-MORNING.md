# 🌅 DEPLOY ตอนเช้า — Phase 12 Stage Workflow

> สำหรับพี่ปุ้ย — ตื่นมาทำตามลำดับ ใช้เวลา ~15 นาที

ผมทำเสร็จทั้งหมดแล้ว: **backend + frontend + migration function + sample data + QA staff**
- doc design ละเอียดที่ [`docs/stage-workflow.md`](docs/stage-workflow.md)
- code commit + push GitHub แล้ว (รอ pages.yml deploy auto)
- ⚠️ apps-script ยังไม่ได้ push ขึ้น Apps Script editor — clasp auth หมดอายุ (ต้องทำเอง step 1)

---

## ✅ Step 1 — `clasp login` ใน terminal (1 นาที)

```bash
cd ~/Downloads/yp-production/apps-script
./node_modules/.bin/clasp login
# จะเปิด browser → login → กลับมา terminal เห็น "Logged in"
./node_modules/.bin/clasp push --force
# จะ push 17 ไฟล์ (16 .gs + appsscript.json)
```

---

## ✅ Step 2 — รัน 4 functions ใน Apps Script editor (5 นาที)

เปิด [Production App](https://script.google.com/d/1PF-T-B8NsT7WOXPpM-b7tBl6jTyXN2s47HIAjTSY7WGcp2NMv3tm5dAL/edit)

ไฟล์ **`Setup.gs`** → dropdown เลือก function → กด Run ▶ ทีละอัน:

1. **`setupDatabase`** — สร้าง Sheet ใหม่: `Production_Stages`, `Stage_Photos` + อัปเดต headers `Job_Orders` (มี `current_stage`)
2. **`dropOldJobs`** — เคลียร์ Job_Orders, Job_Materials, Job_Notes, Pending_Changes, Production_Stages, Stage_Photos
3. **`addQAStaff`** — เพิ่ม EMP-0011 "QA สมศรี" (role=qa)
4. **`reSeedSampleDataV2`** — seed 10 jobs ใหม่ + 90 stages + ~270 รูป placeholder + 3 pending (รวม 1 rework รออนุมัติ)

ดู Logs ทุก function ว่า success

---

## ✅ Step 3 — (Optional) ลบ tab เก่าใน Google Sheet (2 นาที)

เปิด [YP Production DB](https://docs.google.com/spreadsheets/d/1Fl-XK2VJEM7udfbtjL2V_ZlKltC62Y5kXz3X3zr8GLE/edit)

คลิกขวา → Delete sheet สำหรับ:
- `Job_QC_Photos` (deprecated, ใช้ Stage_Photos แทน)
- `Vendor_User_Map` (vendor portal ตัดออกแล้ว)
- `Vendor_Pairing_Codes` (vendor portal ตัดออกแล้ว)
- `OEM_Status_Updates` (vendor portal ตัดออกแล้ว)

> ⚠️ ถ้าไม่อยาก delete — ปล่อยไว้ก็ได้ (ไม่กระทบ)

---

## ✅ Step 4 — Test ใน LINE (5 นาที)

เปิด LINE OA "YP Production" → กดเมนู Rich Menu:

### 4.1 "งานของฉัน" → https://liff.line.me/2010105875-2YxJb93z
ควรเห็น:
- **2 stages** (in_progress + pending) ที่พร้อมรับ:
  - JOB-0005: "ผสม" (mixing) — in_progress 2/4 รูป
  - JOB-0006: "ลงกล่อง" (boxing) — in_progress 2/4 รูป
  - JOB-0008: "ชั่งตวง" (weighing) — pending
- Filter chip: "ทั้งหมด" / "งาน Staff" / "QA"

### 4.2 กด stage ใดสาก → job-detail.html
- เห็น **progress bar 10 stages** สีๆ
- **Current stage box** สีแดง — pulsing
- ปุ่ม "เริ่ม stage" (ถ้า pending) หรือกล้อง + "เสร็จ stage" (ถ้า in_progress)
- ปุ่ม "ขอ Rework" — เปิด modal เลือก stage กลับ

### 4.3 ทดสอบถ่ายรูป
- กด "เปิดกล้องถ่ายรูป" → camera live
- กด "ถ่ายรูป" → upload + photo_count++ (รูปจะมี stamp 3 บรรทัด: stage + batch / actor + time / brand)
- ครบ 4 ใบ → ปุ่ม "เสร็จ stage" enable

### 4.4 "OEM Tracking" → https://liff.line.me/2010105875-nSZaKcAO
ควรเห็น 5 OEM jobs (จาก seed) — PM แก้ due_date / PO ได้

### 4.5 "ADMIN" → Approvals tab → https://liff.line.me/2010105875-XrO6M2Dv
ควรเห็น 3 pending:
- OEM Job: JOB-0009 (รออนุมัติ)
- ⚠️ ขอ Rework: JOB-0007 filling_secondary → bulk_waiting (เหตุผล: สูตรไม่ตรง spec)
- ⚠️ OEM Issue Failed: JOB-0002 (Stock API timeout)

→ ทดสอบกด "อนุมัติ" rework → ดู JOB-0007 stage reset

---

## 📋 สรุปการเปลี่ยนแปลง

### Workflow ใหม่
- **เดิม:** PM สร้าง job → assign 1 staff → staff ทำเอง 1 คน (startJob → addQCPhoto → closeJob → PM finalize)
- **ใหม่:** PM สร้าง job → ระบบสร้าง 10 stages → **ใครก็เข้ามาทำ stage ที่เปิดได้** (station-based) → QA ทำ stage สุดท้าย → PM finalize

### 10 Stages (strict order)
1. ชั่งตวง (weighing) — staff
2. ผสม (mixing) — staff
3. รอบรรจุ (bulk_waiting) — staff
4. บรรจุ 1 (filling_primary) — staff
5. บรรจุ 2 (filling_secondary) — staff
6. ลงกล่อง (boxing) — staff
7. ฟิล์มหด (shrink_wrap) — staff
8. ยิงล๊อต (lot_stamping) — staff
9. ลงลัง (cartoning) — staff
10. ตรวจ QA (qa_inspect) — **qa เท่านั้น**

### Rules
- **ทุก stage ต้องถ่ายรูป ≥ 4 ใบ** ก่อนกดเสร็จ
- **ทุกรูปมี stamp 3 บรรทัด:** `stage·batch` / `actor·datetime` / `brand`
- **หลายคนทำ stage เดียวกันได้** (idempotent)
- **Rework:** Staff ขอย้อน → PM/Owner approve → stage reset (เก็บรูปเก่า + rework_round++)
- **QA stage:** เฉพาะ role=qa หรือ owner (test ด้วย EMP-0011 QA สมศรี)

### Files ที่เปลี่ยน
- backend: `Stages.gs` (ใหม่), `Setup.gs`, `Config.gs`, `Job.gs`, `WebApp.gs`, `OEMVendor.gs`, `Approval.gs`, `FlexCard.gs`
- frontend: `my-jobs.html`, `job-detail.html`, `finalize.html`, `create-job.html`, `owner-admin.html`, `js/camera.js`
- ลบ: `OEMStatus.gs`, `VendorPairing.gs`, `pair-vendor.html`, `vendor-jobs.html` (จาก phase ก่อน)

### Backlog ที่ยังไม่ทำ (Phase 13 — เก็บไว้ตอนต่อ)
- QA pair บัญชี (ยังต้องเข้าผ่าน Owner Admin manual หรือ owner test แทน)
- Trigger expire pairing rework
- Optimize photo_count update concurrency (อาจ race ถ้า 5 staff ถ่ายพร้อมกัน — minor)
- Rich menu icon เพิ่ม QA tab?

---

## 🆘 ถ้ามีปัญหา

- `clasp login` fail → ลอง `./node_modules/.bin/clasp logout` แล้ว `clasp login` ใหม่
- รัน function แล้ว error "Range out of bounds" → schema ยังเป็นแบบเก่า → รัน `setupDatabase` ใหม่
- LIFF เปิดเห็น blank → DevTools (LINE app: shake → "View Source") → ส่ง screenshot
- รูปไม่ stamp → check `camera.js` line 71-77 — ส่ง `stageLabel/batchNo/actorName` หรือไม่

---

## 💚 Code ทั้งหมดอยู่ที่
- GitHub: https://github.com/pariwat-aruno/yp-production
- Apps Script: [Production App](https://script.google.com/d/1PF-T-B8NsT7WOXPpM-b7tBl6jTyXN2s47HIAjTSY7WGcp2NMv3tm5dAL/edit)
- Sheet: [YP Production DB](https://docs.google.com/spreadsheets/d/1Fl-XK2VJEM7udfbtjL2V_ZlKltC62Y5kXz3X3zr8GLE/edit)
- LIFF: เปิดผ่าน Rich Menu ใน LINE OA "YP Production"

ฝันดีครับ 🌙 — ตื่นมา 4 steps จบ

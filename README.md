# YP Production — ระบบสั่งผลิตและติดตามงานผลิต

LIFF mini-app สำหรับสั่งผลิต batch หลัก (in-house + รับจ้างผลิต OEM) ดึง BOM จาก RD App · เบิกสารจาก Stock App · trace ผ่านทุกขั้นถึง lot วัตถุดิบ

**Stack:** GitHub Pages (LIFF) + Apps Script (API) + Google Sheet (DB) + LINE Messaging API + Drive (รูปภาพ)

---

## ⚠️ อ่านก่อนเริ่ม

| ไฟล์ | อ่านเมื่อไหร่ |
|---|---|
| **CLAUDE.md** | Claude Code อ่านก่อนเขียน code ทุกครั้ง |
| **CONTEXT.md** | ทุกคน — glossary + role + 15-sheet data model |
| **TASKS.md** | Claude Code — 52 tasks ใน 11 phases |
| **docs/architecture.md** | ก่อน implement — เข้าใจ 8 data flows |

---

## Features (MVP)

| Feature | Role | Description |
|---|---|---|
| **Pairing (Staff)** | Visitor → Owner | คนใหม่ใส่ code 6 หลักเพื่อ pair บัญชี LINE |
| **Pairing (OEM Vendor)** | Owner → Vendor | parallel pairing track สำหรับลูกค้า OEM |
| **In-house Job** | PM | สร้าง job · auto-approve · assign staff · reserve lots |
| **OEM Job** | PM → Owner → Vendor | สร้าง job · Owner approve · vendor track status |
| **ผลิต batch** | Staff | start → QC photos (camera + stamp) → close + qty |
| **ปิดสมบูรณ์** | PM | finalize → calc yield → push Stock App รับเข้าคลัง |
| **Approval flows** | varies | OEM job / Hold job (เบิกซ้ำ) / Cancel job |
| **Vendor status** | Vendor | อัปเดต status: material_received / in_progress / shipped_back |
| **Alerts** | Owner | stale jobs / low yield / slow OEM / daily+weekly summary |
| **Dashboard** | Owner | KPIs: yield · on-time · jobs by status |

---

## ⚠️ Phase 0 — Stock App Update (Prerequisite)

ก่อนเริ่ม Production App ต้อง update Stock App:
1. เพิ่ม column `type` ใน `Materials` (`raw_material` / `finished_bulk`)
2. เพิ่ม column `oem_job_id` ใน `Inventory_Lots`
3. สร้าง Sheet `Lot_Reservations`
4. เพิ่ม 5 endpoints: reserveLot · releaseLot · issueMaterialFromJob · receiveFinishedFromJob · issueFinishedToOEM

ดู TASKS.md Phase 0 (TASK-S01 ถึง S06)

---

## Workflow ขั้นตอนทำงาน (Claude Code)

```
1. อ่าน CLAUDE.md (recipe + gotchas)
   ↓
2. อ่าน CONTEXT.md (glossary + data model)
   ↓
3. อ่าน docs/architecture.md (8 flows)
   ↓
4. ทำ TASK-S01 ถึง S06 ใน Stock App ก่อน (Phase 0)
   ↓
5. กลับมาทำ TASK-01 ใน Production App
   ↓
6. ทำต่อจนถึง TASK-52
```

---

## Manual setup ที่ Claude ทำให้ไม่ได้

- [ ] สร้าง Google Sheet "YP Production DB" + copy SHEET_ID
- [ ] สร้าง Google Drive folder "YP-Production" + copy DRIVE_FOLDER_ID
- [ ] สร้าง LINE OA + Messaging API channel
- [ ] สร้าง 8 LIFF apps (myid + pair-staff + pair-vendor + my-jobs + job-detail + create-job + finalize + owner-admin + vendor-jobs)
- [ ] วาง `liff/img/logo.jpg`
- [ ] ตั้ง Script Properties: LINE_CHANNEL_ACCESS_TOKEN + LINE_CHANNEL_SECRET (UI manual)
- [ ] Deploy Apps Script Web App "Anyone" (UI)
- [ ] Enable GitHub Pages
- [ ] Set LINE webhook URL

---

## เริ่มทำงาน (Claude Code)

```bash
cd ~/Downloads/yp-production
claude
```

บอก Claude Code:
> "อ่าน CLAUDE.md, CONTEXT.md, docs/architecture.md, TASKS.md แล้วเริ่มจาก TASK-S01 (Phase 0 ใน Stock App)"

---

## Timeline (~3 วัน)

| Day | Time | งาน |
|---|---|---|
| 1 | Morning | Phase 0 (Stock App update) + Phase 1 (Setup) |
| 1 | Afternoon | Phase 2-4 (Pairing + CrossApp + Job) |
| 2 | Morning | Phase 5-7 (Approval + OEM + Alert/Dashboard) |
| 2 | Afternoon | Phase 8-9 (FlexCard + LIFF frontend) |
| 3 | Morning | Phase 10-11 (Deploy + Test) + Train |

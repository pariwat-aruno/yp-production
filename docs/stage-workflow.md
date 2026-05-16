# Stage Workflow Design — 10-Stage Production

> ✅ **Sign-off questions answered (2026-05-16):**
> - Q1 → รวม QA stage 10+11 เป็น stage เดียว (10 stages รวม)
> - Q2 → Rework: เก็บรูปเก่า + เพิ่ม `rework_round` field
> - Q3 → Reserve lot ทันทีตอน createJob (เหมือนเดิม)
> - Q4 → Rework lock ทั้ง job (status='on_hold')

> Redesign จาก single-staff job → station-based multi-stage workflow

---

## 1. Stages (10 — strict order, option B)

| # | Code | Thai | Role | หมายเหตุ |
|---|---|---|---|---|
| 1 | `weighing` | ชั่งตวง | staff | ชั่งวัตถุดิบตาม BOM |
| 2 | `mixing` | ผสม | staff | ผสมเป็น finished bulk |
| 3 | `bulk_waiting` | รอบรรจุ | staff | bulk เสร็จ รอลง packaging |
| 4 | `filling_primary` | บรรจุ 1 | staff | ลงภาชนะหลัก (ขวด/หลอด) |
| 5 | `filling_secondary` | บรรจุ 2 | staff | ลง secondary (sleeve/sticker) |
| 6 | `boxing` | ลงกล่อง | staff | ใส่กล่อง product แต่ละชิ้น |
| 7 | `shrink_wrap` | ฟิล์มหด | staff | wrap ฟิล์ม |
| 8 | `lot_stamping` | ยิงล๊อต | staff | ยิงเลขล๊อตที่กล่อง |
| 9 | `cartoning` | ลงลัง | staff | แพ็คลังใหญ่ |
| 10 | `qa_inspect` | ตรวจ QA + พร้อมส่งออก | **qa** | QA inspect → sign-off → job.status='completed' |

**Strict order:** ห้ามข้าม stage — backend block `startStage` ถ้า `stage_code ≠ job.current_stage`

---

## 2. Roles (เพิ่ม `qa`)

```
owner > pm > qa > staff
```

- **staff** — ทำ stage 1-9
- **qa** — ทำ stage 10-11 (และดูทุก stage ได้)
- **pm** — สร้าง job + finalize + อนุมัติ rework
- **owner** — ทั้งหมด

`isPairedStaff(uid)` รวม role ทั้ง 4

---

## 3. Photo requirements

**ทุก stage ต้อง ≥ 4 รูป** ก่อน `completeStage`

### Stamp ในรูป (ฝังลงในภาพ tamper-resistant)
```
{stage_label} · {job_id}
{actor_name} · {YYYY-MM-DD HH:mm:ss}
YP PRODUCTION
```

ตัวอย่าง:
```
ชั่งตวง · JOB-20260516-0008
มาลี · 2026-05-16 14:30:45
YP PRODUCTION
```

ใช้ `camera.js#captureFromVideoWithStamp` (เพิ่ม args: `actorName`, `batchNo`)
ห้าม `<input type="file">` — ใช้ `getUserMedia` เท่านั้น (anti-fraud)

---

## 4. Schema changes

### `Job_Orders` (เปลี่ยน)
- **ลบ** `assigned_to_emp_code` (station-based, ไม่ต้อง assign คนเดียว)
- **เพิ่ม** `current_stage` (`weighing` ตอนสร้าง, advance อัตโนมัติ)

### `Production_Stages` (Sheet ใหม่)
1 row ต่อ (job_id, stage) — auto-create 10 rows ตอน createJob

```
stage_id, job_id, stage_code, stage_order,
status,              // pending | in_progress | completed
started_at, completed_at,
photo_count, note,
rework_round         // 0 = original, ++ ทุกครั้งที่ approveRework reset stage นี้
```

### `Stage_Photos` (Sheet ใหม่ — แทน `Job_QC_Photos`)
```
photo_id, job_id, stage_code,
taken_by_line_user_id, photo_url,
note, taken_at,
rework_round       // 0 = original, 1+ = หลัง rework รอบที่ N
```

`addStagePhoto` ใส่ค่าตาม `stage.rework_round` ปัจจุบัน (เก็บใน Production_Stages)

### `Job_QC_Photos` — **deprecated** (ปล่อย tab ไว้ ไม่ใช้ schema เดิม)

### `Pending_Changes` — เพิ่ม `type='rework'`

---

## 5. Actions (backend)

| Action | Role | Behavior |
|---|---|---|
| `listAvailableStages` | paired | stages ที่ status≠completed + stage_code=job.current_stage + role-matched |
| `startStage(job_id, stage_code)` | role ตรง | idempotent — set status=in_progress (หลายคนทำพร้อมกันได้ = D) |
| `addStagePhoto(job_id, stage_code, image)` | role ตรง | upload + photo_count++ |
| `completeStage(job_id, stage_code)` | role ตรง | ตรวจ photo_count ≥ 4 → completed → auto-advance |
| `getJobStageProgress(job_id)` | paired | progress bar data: ทุก stage + photos grouped |
| `requestRework(job_id, back_to_stage, reason)` | Staff | insert Pending_Changes type='rework' + flex PM/Owner |
| `approveRework(pending_id)` | PM/Owner | reset stages from back_to_stage → current_stage (status=pending, clear photos? — see §7) |
| `rejectRework(pending_id, reason)` | PM/Owner | Pending status=rejected |

---

## 6. Auto-advance

- `completeStage(stage_N)` → `job.current_stage = stage_{N+1}` (ถ้ามี)
- `startStage(weighing)` ครั้งแรก (จาก status=assigned/approved) → bump `job.status='in_progress'` + `started_at`
- `completeStage(qa_inspect)` (stage 10 — สุดท้าย) → `job.status='completed'` + `completed_at` → push flex "พร้อม finalize" ให้ PM
- PM `finalizeJob` ต่อไปเหมือนเดิม (Stock อัพเดต)

---

## 7. Rework flow

### กรณีใช้
ระหว่าง stage 5 (บรรจุ 2) staff พบของเสีย → ต้องย้อนกลับไป stage 3 (รอบรรจุ) เพื่อ rework

### Flow
1. **Staff** เปิด job-detail (กำลังทำ stage 5) → กดปุ่ม "ขอ rework"
2. **เลือก** stage ที่จะกลับไป (back_to_stage) + กรอกเหตุผล
3. → backend insert `Pending_Changes` type='rework' + push flex card → PM/Owner
4. **Job locked** — staff อื่นเข้า stage นี้ไม่ได้ (job.status='on_hold')
5. PM/Owner เปิด Owner Admin → Approvals tab → กด approve/reject
6. **Approve**: reset stages from `back_to_stage` to `current_stage` (status=pending, clear started/completed timestamps, **rework_round++, reset photo_count=0**) → `job.current_stage = back_to_stage` → `job.status='in_progress'`
   - รูปเก่าเก็บใน Stage_Photos (มี `rework_round` เดิม) — frontend แสดง history toggle
   - รูปใหม่ที่ถ่ายหลัง approve ใช้ `rework_round` ใหม่
   - ต้องถ่ายครบ 4 ใบในรอบใหม่ก่อน completeStage อีกครั้ง
7. **Reject**: Pending status=rejected → job.status กลับ in_progress (continue ตามเดิม)

### Flex card to PM/Owner
```
⚠️ ขอ Rework
Job: JOB-20260516-0008
ปัจจุบัน: บรรจุ 2 (stage 5)
ขอกลับ: รอบรรจุ (stage 3)
เหตุผล: สูตรไม่ตรง spec
ผู้ขอ: มาลี
[Approve] [Reject]
```

---

## 8. UI changes (LIFF)

### `my-jobs.html` — เปลี่ยน
- **เดิม**: list jobs ที่ assign ตัวเอง
- **ใหม่**: list **available stages** (call `listAvailableStages`)
- Group: stage รวมๆ ของแต่ละ job (ถ้าหลาย stage อยู่ใน job เดียวกัน show 1 บรรทัด พร้อม stage label)
- กดเข้า → job-detail

### `job-detail.html` — overhaul
- **Progress bar** 11 stages พร้อมไอคอน:
  - ✓ completed (สีเขียว)
  - ⬤ in_progress (สีส้ม)
  - ○ pending (สีเทา)
- **Current stage section** — ถ้า user มีสิทธิ์ทำ stage ปัจจุบัน:
  - ปุ่ม "เริ่ม stage" (ถ้ายังไม่ in_progress)
  - กล้องสด + ปุ่มถ่าย (count รูปสะสมในรอบนี้)
  - ปุ่ม "เสร็จ stage" (disabled ถ้า photo_count < 4)
  - ปุ่ม "ขอ rework" (link → form เลือก back_to_stage)
- **Photo gallery per stage** — click stage ที่ completed → ดูรูปย้อนหลัง
- **Job metadata**: vendor (ถ้า OEM), qty, due_date, PO

### `create-job.html` — เล็กน้อย
- **ลบ field** "มอบหมายให้พนักงาน" (station-based แล้ว ไม่ต้อง assign)
- เพิ่ม note: "หลังสร้าง — staff คนใดก็เข้ามาทำ weighing ก่อน"

---

## 9. Migration

1. **ลบ** Sheet `Job_QC_Photos` (manual ใน Google Sheet)
2. **รัน `setupDatabase`** ใหม่ → สร้าง `Production_Stages`, `Stage_Photos`
3. **Migration script** `migrateJobsToStages()`:
   - Existing jobs status=`assigned`/`approved`/`pending_approval` → current_stage='weighing', stages ทั้ง 11 = pending
   - Existing jobs status=`in_progress` → current_stage='weighing' (ไม่รู้แน่ว่าอยู่ stage ไหน, ให้ staff รับใหม่)
   - Existing jobs status=`completed`/`finalized` → ทุก stages = completed (history)
   - Existing jobs status=`cancelled` → ไม่สร้าง stages
4. **Re-seed** sample data: 10 jobs + stages พร้อม (บางอันมี stages เสร็จแล้วบางอัน)

---

## 10. Backlog (lines = tasks)

### Backend (Phase 12-A)
- [ ] **TASK-S12.1** — `Setup.gs`: เพิ่ม `Production_Stages` (พร้อม `rework_round`) + `Stage_Photos` (พร้อม `rework_round`) ใน SHEET_HEADERS, แก้ `Job_Orders` (ลบ `assigned_to_emp_code` + เพิ่ม `current_stage`)
- [ ] **TASK-S12.2** — เพิ่ม role `qa` (Pairing.gs `redeemPairingCode` validate, Config.gs `isQA()` helper, OEMVendor.gs `addEmployee` รับ role qa)
- [ ] **TASK-S12.3** — `Stages.gs` ใหม่: `STAGES` (10), `createStagesForJob_`, `canDoStage_`, `listAvailableStages`, `startStage`, `addStagePhoto`, `completeStage`, `getJobStageProgress`
- [ ] **TASK-S12.4** — `Job.gs`: `createInHouseJob`/`createOEMJob` เรียก `createStagesForJob_`, ลบ `assigned_to_emp_code` payload, ลบ `startJob`/`addQCPhoto`/`closeJob` (deprecate)
- [ ] **TASK-S12.5** — `WebApp.gs`: routes ใหม่ (5 actions stage + 3 rework)

### Backend (Phase 12-B — Rework)
- [ ] **TASK-S12.6** — `Stages.gs`: `requestRework`, `approveRework`, `rejectRework`
- [ ] **TASK-S12.7** — `FlexCard.gs`: `buildReworkRequestCard`

### Frontend (Phase 12-C)
- [ ] **TASK-S12.8** — `camera.js`: `captureFromVideoWithStamp(videoEl, opts)` — opts = {stageLabel, actorName, batchNo}, stamp 3 lines
- [ ] **TASK-S12.9** — `my-jobs.html`: list stages (call `listAvailableStages`)
- [ ] **TASK-S12.10** — `job-detail.html`: progress bar 11 stages + current stage section + photo gallery + rework button
- [ ] **TASK-S12.11** — `create-job.html`: ลบ field `assigned_to_emp_code`
- [ ] **TASK-S12.12** — `owner-admin.html`: Approvals tab รองรับ type=rework

### Migration + Test (Phase 12-D)
- [ ] **TASK-S12.13** — `migrateJobsToStages()` function ใน Setup.gs
- [ ] **TASK-S12.14** — `reSeedSampleData()` — drop seed เดิม + sample ใหม่ที่มี stages
- [ ] **TASK-S12.15** — End-to-end test: สร้าง job → staff weighing → ... → QA pass → PM finalize
- [ ] **TASK-S12.16** — Test rework flow: ระหว่าง stage 5 ขอกลับ stage 3 → PM approve → continue

---

## 11. Risks / Known limits

1. **Stage_Photos size** — 10 stages × ≥4 รูป = ≥ 40 รูป/job. ที่ 100 jobs/month = 4,000 รูป → Drive folder จะใหญ่ ค่อยจัด lifecycle archive (out of MVP scope)
2. **Concurrent staff** (D=หลายคน) — ถ้า 2 คนกด completeStage พร้อมกัน → first wins, second ได้ error `stage_not_active` (idempotent ปลอดภัย)
3. **Rework rounds tracking** — ทุกครั้งที่ approveRework สำหรับ stage ใด stage นั้น `rework_round++`. รูปจาก round ก่อนคงอยู่ใน Stage_Photos ตามเลข round เดิม. ใน job-detail แสดง dropdown "ดูรอบที่..."
4. **Stage 1 (weighing) reserve race** — Reserve lot ทันทีตอน createJob → ป้องกัน 2 PM แย่ง lot. แต่ถ้า PM cancel job ก่อน weighing → ต้อง release reservation (มี logic ใน cancelJob อยู่แล้ว)

---

## 12. Sign-off

อ่านครบ + OK ก่อน implement → ผม start Phase 12-A

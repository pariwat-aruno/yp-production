/**
 * Stages.gs — 10-stage production workflow (strict order B)
 *
 * Stage 1-9: role staff (paired staff/qa/pm/owner ทำได้)
 * Stage 10: qa_inspect (QA + sign-off รวมเป็น stage เดียว) — role qa เท่านั้น
 *
 * ทุกรูป stamp: date, time, actor_name, batch=job_id (camera.js)
 * ทุก stage ≥ 4 รูปก่อน completeStage
 * หลายคนทำ stage เดียวกันได้ (idempotent startStage = D)
 *
 * Auto-advance: completeStage(N) → current_stage = stage N+1
 *               completeStage(qa_inspect = 10) → job.status = 'completed' → push flex PM
 *
 * Rework: เก็บรูปเก่า + rework_round++ ตอน approveRework
 */

// ========== Constants ==========

const STAGES = [
  { code: 'weighing',          order: 1,  label: 'ชั่งตวง',           role: 'staff' },
  { code: 'mixing',            order: 2,  label: 'ผสม',               role: 'staff' },
  { code: 'bulk_waiting',      order: 3,  label: 'รอบรรจุ',           role: 'staff' },
  { code: 'filling_primary',   order: 4,  label: 'บรรจุ 1',          role: 'staff' },
  { code: 'filling_secondary', order: 5,  label: 'บรรจุ 2',          role: 'staff' },
  { code: 'boxing',            order: 6,  label: 'ลงกล่อง',           role: 'staff' },
  { code: 'shrink_wrap',       order: 7,  label: 'ฟิล์มหด',           role: 'staff' },
  { code: 'lot_stamping',      order: 8,  label: 'ยิงล๊อต',           role: 'staff' },
  { code: 'cartoning',         order: 9,  label: 'ลงลัง',             role: 'staff' },
  { code: 'qa_inspect',        order: 10, label: 'ตรวจ QA',          role: 'qa' },
];

const MIN_PHOTOS_PER_STAGE = 4;

function stageByCode_(code) {
  return STAGES.find(s => s.code === code) || null;
}

function nextStage_(code) {
  const s = stageByCode_(code);
  if (!s) return null;
  return STAGES.find(x => x.order === s.order + 1) || null;
}

/**
 * ตรวจว่า user มีสิทธิทำ stage นี้ไหม
 *   staff stage: paired staff/qa/pm/owner ได้
 *   qa stage: ต้องเป็น qa หรือ owner
 */
function canDoStage_(lineUserId, stageCode) {
  const stage = stageByCode_(stageCode);
  if (!stage) return false;
  if (isOwner(lineUserId)) return true;
  const info = getPairedInfo_(lineUserId);
  if (!info.paired || !info.is_active) return false;
  if (stage.role === 'qa') {
    return info.role === 'qa' || info.role === 'owner';
  }
  return ['staff', 'qa', 'pm', 'owner'].indexOf(info.role) >= 0;
}

// ========== Auto-create stages ตอน createJob ==========

/**
 * เรียกจาก Job.gs createInHouseJob / createOEMJob
 * Insert 10 rows ใน Production_Stages (idempotent — skip ถ้า job มี stages อยู่แล้ว)
 *   stage 1 (weighing) = pending (พร้อมรับ)
 *   stage 2-10 = pending (เปิดรับเมื่อ stage ก่อนหน้า completed)
 *   rework_round = 0
 */
function createStagesForJob_(ss, jobId) {
  const sh = ss.getSheetByName('Production_Stages');
  const data = sh.getDataRange().getValues();
  if (data.slice(1).some(r => r[1] === jobId)) {
    return 0;  // already exists
  }

  const stageIds = nextIdBatch(ss, 'Production_Stages', 'STG', true, STAGES.length);
  const rows = STAGES.map((s, idx) => [
    stageIds[idx], jobId, s.code, s.order,
    'pending', '', '',
    0, '',
    0,  // rework_round
  ]);
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, 10).setValues(rows);
  return rows.length;
}

// ========== Actions ==========

/**
 * listAvailableStages — list stages ที่พร้อมรับ (current_stage ของ job + role-matched)
 *
 * Return stages array sorted by job created_at DESC
 */
function listAvailableStages(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isPairedStaff(lineUserId) && !isOwner(lineUserId)) {
      return { ok: false, error: 'not_paired_staff' };
    }

    const info = getPairedInfo_(lineUserId);
    const role = info.role || (isOwner(lineUserId) ? 'owner' : 'staff');

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const jobsData = ss.getSheetByName('Job_Orders').getDataRange().getValues();
    const stagesData = ss.getSheetByName('Production_Stages').getDataRange().getValues();
    const jobHeaders = jobsData[0];
    const csCol = jobHeaders.indexOf('current_stage');
    const statusCol = jobHeaders.indexOf('status');
    const createdAtCol = jobHeaders.indexOf('created_at');
    const noteCol = jobHeaders.indexOf('note');
    const vendorCol = jobHeaders.indexOf('oem_vendor_id');
    const vendorTypeCol = jobHeaders.indexOf('vendor_type');
    const matCol = jobHeaders.indexOf('finished_material_id');
    const qtyCol = jobHeaders.indexOf('qty_planned');
    const unitCol = jobHeaders.indexOf('unit');
    const dueCol = jobHeaders.indexOf('due_date');

    // join vendor name
    const vendorData = ss.getSheetByName('OEM_Vendors').getDataRange().getValues();
    const vendorById = {};
    vendorData.slice(1).forEach(r => { vendorById[r[0]] = r[1]; });

    // job map
    const jobById = {};
    for (let i = 1; i < jobsData.length; i++) {
      jobById[jobsData[i][0]] = jobsData[i];
    }

    const result = [];
    for (let i = 1; i < stagesData.length; i++) {
      const r = stagesData[i];
      const stageCode = r[2];
      const stageStatus = r[4];
      if (stageStatus === 'completed') continue;

      const jobRow = jobById[r[1]];
      if (!jobRow) continue;
      const jobStatus = jobRow[statusCol];
      if (['approved','assigned','in_progress','on_hold'].indexOf(jobStatus) === -1) continue;

      const currentStage = jobRow[csCol];
      if (currentStage !== stageCode) continue;

      const stage = stageByCode_(stageCode);
      if (!stage) continue;

      // role filter (ตาม stage.role)
      if (stage.role === 'qa' && !(role === 'qa' || role === 'owner')) continue;

      result.push({
        job_id: r[1],
        vendor_type: jobRow[vendorTypeCol],
        oem_vendor_id: jobRow[vendorCol],
        vendor_name: vendorById[jobRow[vendorCol]] || '',
        finished_material_id: jobRow[matCol],
        qty_planned: jobRow[qtyCol],
        unit: jobRow[unitCol],
        due_date: jobRow[dueCol],
        stage_code: stageCode,
        stage_label: stage.label,
        stage_order: r[3],
        status: stageStatus,
        photo_count: parseInt(r[7], 10) || 0,
        started_at: r[5],
        rework_round: parseInt(r[9], 10) || 0,
        job_status: jobStatus,
        note: jobRow[noteCol],
        created_at: jobRow[createdAtCol],
      });
    }

    result.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    return { ok: true, stages: result, min_photos: MIN_PHOTOS_PER_STAGE };
  } catch (e) {
    logError('listAvailableStages', e.message, payload);
    return { ok: false, error: e.message };
  }
}

/**
 * startStage — staff/qa เริ่มทำงาน stage นี้
 * idempotent: ถ้า status=in_progress อยู่แล้ว → return ok (D=หลายคนทำพร้อมกันได้)
 */
function startStage(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    const jobId = payload && payload.job_id;
    const stageCode = payload && payload.stage_code;
    if (!jobId || !stageCode) return { ok: false, error: 'missing_args' };
    if (!canDoStage_(lineUserId, stageCode)) return { ok: false, error: 'forbidden' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const jobRef = findJobRow_(ss, jobId);
    if (!jobRef) return { ok: false, error: 'job_not_found' };
    const jobHeaders = ss.getSheetByName('Job_Orders').getDataRange().getValues()[0];
    const job = rowToJobObject_(jobHeaders, jobRef.row);

    if (['cancelled', 'finalized', 'completed'].indexOf(job.status) >= 0) {
      return { ok: false, error: 'job_closed', current: job.status };
    }
    if (job.status === 'on_hold') {
      return { ok: false, error: 'job_on_hold' };  // รอ rework approve
    }
    if (job.current_stage !== stageCode) {
      return { ok: false, error: 'wrong_stage', expected: job.current_stage, requested: stageCode };
    }

    // หา Production_Stages row
    const sh = ss.getSheetByName('Production_Stages');
    const data = sh.getDataRange().getValues();
    let rowIdx = -1;
    for (let i = 1; i < data.length; i++) {
      if (data[i][1] === jobId && data[i][2] === stageCode) {
        rowIdx = i; break;
      }
    }
    if (rowIdx === -1) return { ok: false, error: 'stage_row_not_found' };

    const now = new Date();
    const status = data[rowIdx][4];
    if (status === 'in_progress') {
      return { ok: true, status: 'in_progress', already_started: true };
    }
    if (status === 'completed') {
      return { ok: false, error: 'stage_already_completed' };
    }

    sh.getRange(rowIdx + 1, 5).setValue('in_progress');
    sh.getRange(rowIdx + 1, 6).setValue(formatISOBangkok(now));

    // ถ้าเป็น stage แรก (weighing) และ job.status='assigned'/'approved' → bump job to in_progress + started_at
    const statusCol = jobHeaders.indexOf('status') + 1;
    const startedCol = jobHeaders.indexOf('started_at') + 1;
    if (stageCode === 'weighing' && ['assigned','approved'].indexOf(job.status) >= 0) {
      ss.getSheetByName('Job_Orders').getRange(jobRef.idx, statusCol).setValue('in_progress');
      if (!job.started_at) {
        ss.getSheetByName('Job_Orders').getRange(jobRef.idx, startedCol).setValue(formatISOBangkok(now));
      }
    }

    logInfo('startStage', `${jobId} stage=${stageCode} by=${lineUserId}`);
    return { ok: true, status: 'in_progress' };
  } catch (e) {
    logError('startStage', e.message, payload);
    return { ok: false, error: e.message };
  }
}

/**
 * addStagePhoto — ถ่ายรูปเก็บ
 * Validate: stage.status=in_progress + canDo
 * Increment photo_count + insert Stage_Photos
 */
function addStagePhoto(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    const jobId = payload && payload.job_id;
    const stageCode = payload && payload.stage_code;
    if (!jobId || !stageCode) return { ok: false, error: 'missing_args' };
    if (!payload.image) return { ok: false, error: 'missing_image' };
    if (!canDoStage_(lineUserId, stageCode)) return { ok: false, error: 'forbidden' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const sh = ss.getSheetByName('Production_Stages');
    const data = sh.getDataRange().getValues();
    let rowIdx = -1;
    for (let i = 1; i < data.length; i++) {
      if (data[i][1] === jobId && data[i][2] === stageCode) {
        rowIdx = i; break;
      }
    }
    if (rowIdx === -1) return { ok: false, error: 'stage_row_not_found' };
    if (data[rowIdx][4] !== 'in_progress') {
      return { ok: false, error: 'stage_not_active', current_status: data[rowIdx][4] };
    }

    const reworkRound = parseInt(data[rowIdx][9], 10) || 0;
    const now = new Date();
    const photoId = nextId(ss, 'Stage_Photos', 'SP', true);
    const yearMonth = Utilities.formatDate(now, 'Asia/Bangkok', 'yyyy-MM');
    const subPath = `${yearMonth}/stages/${stageCode}`;
    const url = uploadImage(payload.image, subPath, `${photoId}.jpg`);
    const thumbUrl = driveUrlToThumbnail_(url);

    ss.getSheetByName('Stage_Photos').appendRow([
      photoId, jobId, stageCode,
      lineUserId, thumbUrl,
      payload.note || '',
      formatISOBangkok(now),
      reworkRound,
    ]);

    // bump photo_count ของ stage นี้
    const newCount = (parseInt(data[rowIdx][7], 10) || 0) + 1;
    sh.getRange(rowIdx + 1, 8).setValue(newCount);

    logInfo('addStagePhoto', `${photoId} ${jobId}/${stageCode} r=${reworkRound}`);
    return { ok: true, photo_id: photoId, photo_url: thumbUrl, photo_count: newCount, rework_round: reworkRound };
  } catch (e) {
    logError('addStagePhoto', e.message, payload);
    return { ok: false, error: e.message };
  }
}

/**
 * completeStage — กดเสร็จ stage
 * Validate: photo_count >= MIN_PHOTOS_PER_STAGE
 * Auto-advance: ตั้ง current_stage ของ job เป็น stage ถัดไป
 * Stage 10 (qa_inspect) completed → job.status = 'completed' + push flex PM
 */
function completeStage(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    const jobId = payload && payload.job_id;
    const stageCode = payload && payload.stage_code;
    if (!jobId || !stageCode) return { ok: false, error: 'missing_args' };
    if (!canDoStage_(lineUserId, stageCode)) return { ok: false, error: 'forbidden' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const sh = ss.getSheetByName('Production_Stages');
    const data = sh.getDataRange().getValues();
    let rowIdx = -1;
    for (let i = 1; i < data.length; i++) {
      if (data[i][1] === jobId && data[i][2] === stageCode) {
        rowIdx = i; break;
      }
    }
    if (rowIdx === -1) return { ok: false, error: 'stage_row_not_found' };
    if (data[rowIdx][4] !== 'in_progress') {
      return { ok: false, error: 'stage_not_active', current_status: data[rowIdx][4] };
    }

    const photoCount = parseInt(data[rowIdx][7], 10) || 0;
    if (photoCount < MIN_PHOTOS_PER_STAGE) {
      return { ok: false, error: 'not_enough_photos', photo_count: photoCount, required: MIN_PHOTOS_PER_STAGE };
    }

    const now = new Date();
    sh.getRange(rowIdx + 1, 5).setValue('completed');
    sh.getRange(rowIdx + 1, 7).setValue(formatISOBangkok(now));

    // advance current_stage
    const jobRef = findJobRow_(ss, jobId);
    const jobHeaders = ss.getSheetByName('Job_Orders').getDataRange().getValues()[0];
    const csCol = jobHeaders.indexOf('current_stage') + 1;
    const statusCol = jobHeaders.indexOf('status') + 1;
    const completedAtCol = jobHeaders.indexOf('completed_at') + 1;
    const nextS = nextStage_(stageCode);

    if (nextS) {
      ss.getSheetByName('Job_Orders').getRange(jobRef.idx, csCol).setValue(nextS.code);
    } else {
      // stage 10 completed → job ready for PM finalize
      ss.getSheetByName('Job_Orders').getRange(jobRef.idx, statusCol).setValue('completed');
      ss.getSheetByName('Job_Orders').getRange(jobRef.idx, completedAtCol).setValue(formatISOBangkok(now));

      try {
        const job = rowToJobObject_(jobHeaders, jobRef.row);
        const card = buildJobReadyForFinalizeCard({
          job_id: jobId,
          qty_planned: job.qty_planned,
          qty_actual: job.qty_planned,
          unit: job.unit,
          actor_name: 'QA',
        });
        pushToAllOwners([{ type: 'flex', altText: `${jobId} พร้อม finalize`, contents: card }]);
      } catch (e) {
        logWarn('completeStage_push_failed', e.message);
      }
    }

    logInfo('completeStage', `${jobId} stage=${stageCode} next=${nextS ? nextS.code : 'END'}`);
    return {
      ok: true,
      next_stage: nextS ? nextS.code : null,
      job_completed: !nextS,
    };
  } catch (e) {
    logError('completeStage', e.message, payload);
    return { ok: false, error: e.message };
  }
}

/**
 * getJobStageProgress — ดู progress ของ job ทุก stage (สำหรับ job-detail.html)
 * Return: { ok, job, stages: [...], photos_by_stage: {stage_code: [photos]}, min_photos }
 */
function getJobStageProgress(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    const jobId = payload && payload.job_id;
    if (!isPairedStaff(lineUserId) && !isOwner(lineUserId)) {
      return { ok: false, error: 'not_paired_staff' };
    }
    if (!jobId) return { ok: false, error: 'missing_job_id' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const stagesData = ss.getSheetByName('Production_Stages').getDataRange().getValues();
    const photosData = ss.getSheetByName('Stage_Photos').getDataRange().getValues();

    const rows = stagesData.slice(1).filter(r => r[1] === jobId);
    const stages = STAGES.map(s => {
      const r = rows.find(rr => rr[2] === s.code);
      return {
        stage_code: s.code,
        label: s.label,
        order: s.order,
        role: s.role,
        status: r ? r[4] : 'pending',
        photo_count: r ? (parseInt(r[7], 10) || 0) : 0,
        started_at: r ? r[5] : '',
        completed_at: r ? r[6] : '',
        rework_round: r ? (parseInt(r[9], 10) || 0) : 0,
      };
    });

    const photosByStage = {};
    photosData.slice(1).forEach(p => {
      if (p[1] !== jobId) return;
      if (!photosByStage[p[2]]) photosByStage[p[2]] = [];
      photosByStage[p[2]].push({
        photo_id: p[0],
        photo_url: p[4],
        taken_by: p[3],
        taken_at: p[6],
        rework_round: parseInt(p[7], 10) || 0,
      });
    });

    const jobRef = findJobRow_(ss, jobId);
    const jobHeaders = ss.getSheetByName('Job_Orders').getDataRange().getValues()[0];
    let job = jobRef ? rowToJobObject_(jobHeaders, jobRef.row) : null;

    // attach vendor name if OEM
    if (job && job.vendor_type === 'oem' && job.oem_vendor_id) {
      const vendorData = ss.getSheetByName('OEM_Vendors').getDataRange().getValues();
      const v = vendorData.slice(1).find(r => r[0] === job.oem_vendor_id);
      if (v) job.vendor_name = v[1];
    }

    return {
      ok: true,
      job: job,
      stages: stages,
      photos_by_stage: photosByStage,
      min_photos_per_stage: MIN_PHOTOS_PER_STAGE,
      can_qa: isQA(lineUserId),
      is_pm: isPM(lineUserId),
    };
  } catch (e) {
    logError('getJobStageProgress', e.message, payload);
    return { ok: false, error: e.message };
  }
}

// ========== Rework flow ==========

/**
 * requestRework — Staff ขอ rework
 * payload: { lineUserId, job_id, back_to_stage, reason }
 * → insert Pending_Changes type='rework' + lock job (status='on_hold') + push flex Owner/PM
 */
function requestRework(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isPairedStaff(lineUserId)) return { ok: false, error: 'not_paired_staff' };

    const jobId = payload && payload.job_id;
    const backToStage = payload && payload.back_to_stage;
    const reason = ((payload && payload.reason) || '').trim();
    if (!jobId || !backToStage) return { ok: false, error: 'missing_args' };
    if (!reason) return { ok: false, error: 'missing_reason' };

    const backStage = stageByCode_(backToStage);
    if (!backStage) return { ok: false, error: 'invalid_back_to_stage' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const jobRef = findJobRow_(ss, jobId);
    if (!jobRef) return { ok: false, error: 'job_not_found' };
    const jobHeaders = ss.getSheetByName('Job_Orders').getDataRange().getValues()[0];
    const job = rowToJobObject_(jobHeaders, jobRef.row);

    if (['cancelled','finalized','completed','on_hold'].indexOf(job.status) >= 0) {
      return { ok: false, error: 'job_not_active', current: job.status };
    }

    const currentStage = stageByCode_(job.current_stage);
    if (!currentStage) return { ok: false, error: 'invalid_current_stage' };
    if (backStage.order >= currentStage.order) {
      return { ok: false, error: 'back_stage_not_earlier' };
    }

    const now = new Date();
    const pendId = nextId(ss, 'Pending_Changes', 'PND', true);
    ss.getSheetByName('Pending_Changes').appendRow([
      pendId, 'rework',
      JSON.stringify({
        job_id: jobId,
        from_stage: job.current_stage,
        back_to_stage: backToStage,
        reason: reason,
      }),
      lineUserId, formatISOBangkok(now),
      'pending', '', '', '',
    ]);

    // lock job → on_hold
    const statusCol = jobHeaders.indexOf('status') + 1;
    ss.getSheetByName('Job_Orders').getRange(jobRef.idx, statusCol).setValue('on_hold');

    // push flex Owner/PM
    try {
      const info = getPairedInfo_(lineUserId);
      const card = buildReworkRequestCard({
        pending_id: pendId,
        job_id: jobId,
        from_stage: currentStage.label,
        back_to_stage: backStage.label,
        reason: reason,
        requester_name: info.name || lineUserId,
      });
      pushToAllOwners([{ type: 'flex', altText: `ขอ Rework ${jobId}`, contents: card }]);
    } catch (e) {
      logWarn('requestRework_push_failed', e.message);
    }

    logInfo('requestRework', `${pendId} ${jobId} ${job.current_stage}→${backToStage}`);
    return { ok: true, pending_id: pendId };
  } catch (e) {
    logError('requestRework', e.message, payload);
    return { ok: false, error: e.message };
  }
}

/**
 * approveRework — PM/Owner approve rework
 * → reset stages from back_to_stage to current_stage (rework_round++, photo_count=0, status=pending)
 * → job.current_stage = back_to_stage, job.status = 'in_progress'
 * → รูปเก่าใน Stage_Photos คงอยู่ (rework_round เดิม)
 */
function approveRework(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isPM(lineUserId)) return { ok: false, error: 'not_pm' };

    const pendingId = payload && payload.pending_id;
    if (!pendingId) return { ok: false, error: 'missing_pending_id' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const pendSh = ss.getSheetByName('Pending_Changes');
    const pendData = pendSh.getDataRange().getValues();

    let rowIdx = -1, pendingRow = null;
    for (let i = 1; i < pendData.length; i++) {
      if (pendData[i][0] === pendingId) {
        rowIdx = i + 1; pendingRow = pendData[i]; break;
      }
    }
    if (!pendingRow) return { ok: false, error: 'pending_not_found' };
    if (pendingRow[5] !== 'pending') return { ok: false, error: 'already_decided' };
    if (pendingRow[1] !== 'rework') return { ok: false, error: 'wrong_type' };

    const data = JSON.parse(pendingRow[2]);
    const jobId = data.job_id;
    const backToStage = data.back_to_stage;
    const fromStage = data.from_stage;

    const backOrder = stageByCode_(backToStage).order;
    const fromOrder = stageByCode_(fromStage).order;

    // reset stages from backToStage to fromStage (inclusive)
    const sh = ss.getSheetByName('Production_Stages');
    const stagesData = sh.getDataRange().getValues();
    const now = new Date();
    let resetCount = 0;
    for (let i = 1; i < stagesData.length; i++) {
      if (stagesData[i][1] !== jobId) continue;
      const stOrder = parseInt(stagesData[i][3], 10);
      if (stOrder < backOrder || stOrder > fromOrder) continue;
      // reset
      sh.getRange(i + 1, 5).setValue('pending');         // status
      sh.getRange(i + 1, 6).setValue('');                // started_at
      sh.getRange(i + 1, 7).setValue('');                // completed_at
      sh.getRange(i + 1, 8).setValue(0);                 // photo_count
      const currRound = parseInt(stagesData[i][9], 10) || 0;
      sh.getRange(i + 1, 10).setValue(currRound + 1);    // rework_round++
      resetCount++;
    }

    // update job
    const jobRef = findJobRow_(ss, jobId);
    const jobHeaders = ss.getSheetByName('Job_Orders').getDataRange().getValues()[0];
    const csCol = jobHeaders.indexOf('current_stage') + 1;
    const statusCol = jobHeaders.indexOf('status') + 1;
    ss.getSheetByName('Job_Orders').getRange(jobRef.idx, csCol).setValue(backToStage);
    ss.getSheetByName('Job_Orders').getRange(jobRef.idx, statusCol).setValue('in_progress');

    // pending → approved
    pendSh.getRange(rowIdx, 6).setValue('approved');
    pendSh.getRange(rowIdx, 7).setValue(lineUserId);
    pendSh.getRange(rowIdx, 8).setValue(formatISOBangkok(now));

    logInfo('approveRework', `${pendingId} ${jobId} reset ${resetCount} stages`);
    return { ok: true, job_id: jobId, reset_count: resetCount };
  } catch (e) {
    logError('approveRework', e.message, payload);
    return { ok: false, error: e.message };
  }
}

/**
 * rejectRework — PM/Owner reject rework
 * → Pending_Changes status=rejected
 * → job.status กลับ in_progress (continue ตามเดิม)
 */
function rejectRework(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isPM(lineUserId)) return { ok: false, error: 'not_pm' };

    const pendingId = payload && payload.pending_id;
    const note = (payload.note || payload.decision_note || '').trim();
    if (!pendingId) return { ok: false, error: 'missing_pending_id' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const pendSh = ss.getSheetByName('Pending_Changes');
    const pendData = pendSh.getDataRange().getValues();

    let rowIdx = -1, pendingRow = null;
    for (let i = 1; i < pendData.length; i++) {
      if (pendData[i][0] === pendingId) {
        rowIdx = i + 1; pendingRow = pendData[i]; break;
      }
    }
    if (!pendingRow) return { ok: false, error: 'pending_not_found' };
    if (pendingRow[5] !== 'pending') return { ok: false, error: 'already_decided' };
    if (pendingRow[1] !== 'rework') return { ok: false, error: 'wrong_type' };

    const data = JSON.parse(pendingRow[2]);
    const jobId = data.job_id;
    const now = new Date();

    // job กลับ in_progress
    const jobRef = findJobRow_(ss, jobId);
    const jobHeaders = ss.getSheetByName('Job_Orders').getDataRange().getValues()[0];
    const statusCol = jobHeaders.indexOf('status') + 1;
    ss.getSheetByName('Job_Orders').getRange(jobRef.idx, statusCol).setValue('in_progress');

    pendSh.getRange(rowIdx, 6).setValue('rejected');
    pendSh.getRange(rowIdx, 7).setValue(lineUserId);
    pendSh.getRange(rowIdx, 8).setValue(formatISOBangkok(now));
    if (note) pendSh.getRange(rowIdx, 9).setValue(note);

    logInfo('rejectRework', `${pendingId} ${jobId}`);
    return { ok: true, job_id: jobId };
  } catch (e) {
    logError('rejectRework', e.message, payload);
    return { ok: false, error: e.message };
  }
}

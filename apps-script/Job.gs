/**
 * Job.gs — Job Order Management (core)
 *
 * Actions:
 *   createInHouseJob   (PM)   — สร้าง + auto-approve + reserve lots
 *   createOEMJob       (PM)   — สร้าง pending → Owner approve
 *   listJobs           (PM/Owner) — list ทั้งหมด
 *   listMyJobs         (Staff) — ที่ assign ตัวเอง
 *   listMyOEMJobs      (Vendor) — ของ vendor ตัวเอง
 *   getJobDetail       — ดู job + materials + QC photos
 *   startJob           (Staff) — กดเริ่ม → issue materials
 *   addQCPhoto         (Staff) — upload รูป QC
 *   closeJob           (Staff) — ปิดงาน + qty
 *   finalizeJob        (PM)   — ปิดสมบูรณ์ + เข้าคลัง
 *   cancelJob          (Staff/PM) — cancel + release reservations
 */

// ========== Helpers ==========

function nextId(ss, sheetName, prefix, dailyReset) {
  return nextIdBatch(ss, sheetName, prefix, dailyReset, 1)[0];
}

/**
 * Batch version — generate N IDs ติดๆ กัน ใช้ใน loop appendRow ที่ยังไม่ flush
 * @returns array of N IDs
 */
function nextIdBatch(ss, sheetName, prefix, dailyReset, count) {
  const sheet = ss.getSheetByName(sheetName);
  const data = sheet.getDataRange().getValues();
  let pattern;

  if (dailyReset) {
    const today = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyyMMdd');
    pattern = `${prefix}-${today}-`;
  } else {
    pattern = `${prefix}-`;
  }

  let maxN = 0;
  for (let i = 1; i < data.length; i++) {
    const id = String(data[i][0]);
    if (id.indexOf(pattern) === 0) {
      const n = parseInt(id.slice(pattern.length), 10);
      if (n > maxN) maxN = n;
    }
  }

  const result = [];
  for (let k = 1; k <= count; k++) {
    result.push(`${pattern}${String(maxN + k).padStart(4, '0')}`);
  }
  return result;
}

function findJobRow_(ss, jobId) {
  const sh = ss.getSheetByName('Job_Orders');
  const data = sh.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (data[i][0] === jobId) {
      return { sheet: sh, row: data[i], idx: i + 1 };
    }
  }
  return null;
}

function updateJobStatus_(ss, jobId, status, extras) {
  const ref = findJobRow_(ss, jobId);
  if (!ref) throw new Error(`job_not_found: ${jobId}`);

  const headers = ss.getSheetByName('Job_Orders').getDataRange().getValues()[0];
  const statusCol = headers.indexOf('status') + 1;
  ref.sheet.getRange(ref.idx, statusCol).setValue(status);

  if (extras) {
    Object.keys(extras).forEach(key => {
      const col = headers.indexOf(key) + 1;
      if (col > 0) {
        ref.sheet.getRange(ref.idx, col).setValue(extras[key]);
      }
    });
  }
}

// ========== createInHouseJob ==========

function createInHouseJob(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isPM(lineUserId)) return { ok: false, error: 'not_pm' };

    // validate
    if (!payload.finished_material_id) return { ok: false, error: 'missing_finished_material_id' };
    if (!payload.recipe_id) return { ok: false, error: 'missing_recipe_id' };
    const qty = parseFloat(payload.qty_planned);
    if (!qty || qty <= 0) return { ok: false, error: 'invalid_qty' };
    if (!payload.materials || !Array.isArray(payload.materials) || payload.materials.length === 0) {
      return { ok: false, error: 'missing_materials' };
    }
    if (!payload.assigned_to_emp_code) return { ok: false, error: 'missing_assigned_to' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const now = new Date();
    const jobId = nextId(ss, 'Job_Orders', 'JOB', true);

    // Step 1: reserve lots (rollback ถ้า fail)
    const reservedList = [];
    for (let i = 0; i < payload.materials.length; i++) {
      const m = payload.materials[i];
      const r = callStockReserveLot(m.lot_id, m.qty_planned, jobId);
      if (!r.ok) {
        // rollback
        reservedList.forEach(rl => {
          try { callStockReleaseLot(rl.reservation_id); } catch (e) {}
        });
        return { ok: false, error: 'reserve_failed', detail: r.error, material_id: m.material_id };
      }
      reservedList.push({ ...m, reservation_id: r.reservation_id });
    }

    // Step 2: insert Job_Orders
    ss.getSheetByName('Job_Orders').appendRow([
      jobId,
      'in_house',
      '',  // oem_vendor_id
      payload.finished_material_id,
      payload.recipe_id,
      qty, '', '',  // qty_actual, yield_pct
      payload.unit || '',
      payload.source || 'manual',
      'assigned',  // status (in-house auto-approve)
      lineUserId, formatISOBangkok(now),
      lineUserId, formatISOBangkok(now),  // auto-approve = self
      payload.assigned_to_emp_code,
      '', '', '',  // started_at, completed_at, finalized_at
      '',  // cost_total
      payload.note || '',
    ]);

    // Step 3: insert Job_Materials (batch IDs ป้องกัน race จาก nextId)
    const jmtIds = nextIdBatch(ss, 'Job_Materials', 'JMT', true, reservedList.length);
    reservedList.forEach((m, idx) => {
      ss.getSheetByName('Job_Materials').appendRow([
        jmtIds[idx], jobId, m.material_id,
        m.qty_planned, '',
        m.lot_id, m.reservation_id,
        'reserved', formatISOBangkok(now),
      ]);
    });

    // push notification → assigned staff
    try {
      const empMap = ss.getSheetByName('User_Map').getDataRange().getValues();
      const assignedUid = empMap.slice(1).find(r => r[1] === payload.assigned_to_emp_code && r[3] === true);
      if (assignedUid) {
        pushMessage(assignedUid[0], [{
          type: 'flex',
          altText: `งานผลิตใหม่ ${jobId}`,
          contents: buildJobAssignedCard({
            job_id: jobId,
            material_name: payload.material_name || payload.finished_material_id,
            qty: qty,
            unit: payload.unit || '',
          }),
        }]);
      }
    } catch (e) {
      logWarn('createInHouseJob_push_failed', e.message);
    }

    logInfo('createInHouseJob', `${jobId} → ${payload.assigned_to_emp_code}`);
    return { ok: true, job_id: jobId, reserved: reservedList.length };
  } catch (e) {
    logError('createInHouseJob', e.message, payload);
    return { ok: false, error: e.message };
  }
}

// ========== createOEMJob ==========

function createOEMJob(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isPM(lineUserId)) return { ok: false, error: 'not_pm' };

    if (!payload.oem_vendor_id) return { ok: false, error: 'missing_oem_vendor_id' };
    if (!payload.finished_material_id) return { ok: false, error: 'missing_finished_material_id' };
    if (!payload.recipe_id) return { ok: false, error: 'missing_recipe_id' };
    const qty = parseFloat(payload.qty_planned);
    if (!qty || qty <= 0) return { ok: false, error: 'invalid_qty' };
    if (!payload.materials || !payload.materials.length) return { ok: false, error: 'missing_materials' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const now = new Date();
    const jobId = nextId(ss, 'Job_Orders', 'JOB', true);

    // reserve lots ทันที (lock ป้องกัน race)
    const reservedList = [];
    for (let i = 0; i < payload.materials.length; i++) {
      const m = payload.materials[i];
      const r = callStockReserveLot(m.lot_id, m.qty_planned, jobId);
      if (!r.ok) {
        reservedList.forEach(rl => { try { callStockReleaseLot(rl.reservation_id); } catch (e) {} });
        return { ok: false, error: 'reserve_failed', detail: r.error, material_id: m.material_id };
      }
      reservedList.push({ ...m, reservation_id: r.reservation_id });
    }

    // insert Job_Orders (status=pending_approval)
    ss.getSheetByName('Job_Orders').appendRow([
      jobId, 'oem', payload.oem_vendor_id,
      payload.finished_material_id, payload.recipe_id,
      qty, '', '',
      payload.unit || '',
      payload.source || 'manual',
      'pending_approval',
      lineUserId, formatISOBangkok(now),
      '', '',  // approved_by, approved_at (รอ Owner)
      payload.assigned_to_emp_code || '',
      '', '', '',
      '', payload.note || '',
      // OEM tracking fields
      payload.due_date || '',
      payload.po_number || '',
      payload.customer_contact_person || '',
      payload.customer_phone || '',
    ]);

    // insert Job_Materials (batch IDs)
    const jmtIdsOem = nextIdBatch(ss, 'Job_Materials', 'JMT', true, reservedList.length);
    reservedList.forEach((m, idx) => {
      ss.getSheetByName('Job_Materials').appendRow([
        jmtIdsOem[idx], jobId, m.material_id,
        m.qty_planned, '',
        m.lot_id, m.reservation_id,
        'reserved', formatISOBangkok(now),
      ]);
    });

    // insert Pending_Changes
    const pendId = nextId(ss, 'Pending_Changes', 'PND', true);
    ss.getSheetByName('Pending_Changes').appendRow([
      pendId, 'oem_job',
      JSON.stringify({ job_id: jobId, vendor_id: payload.oem_vendor_id, qty }),
      lineUserId, formatISOBangkok(now),
      'pending', '', '', '',
    ]);

    // push → Owner
    try {
      const card = buildPendingOEMJobCard({
        job_id: jobId,
        pending_id: pendId,
        vendor_id: payload.oem_vendor_id,
        material_name: payload.material_name || payload.finished_material_id,
        qty: qty,
        unit: payload.unit || '',
      });
      pushToAllOwners([{ type: 'flex', altText: `OEM Job รออนุมัติ ${jobId}`, contents: card }]);
    } catch (e) {
      logWarn('createOEMJob_push_failed', e.message);
    }

    logInfo('createOEMJob', `${jobId} vendor=${payload.oem_vendor_id}`);
    return { ok: true, job_id: jobId, pending_id: pendId };
  } catch (e) {
    logError('createOEMJob', e.message, payload);
    return { ok: false, error: e.message };
  }
}

// ========== listJobs (PM/Owner) ==========

function listJobs(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isPM(lineUserId)) return { ok: false, error: 'not_pm' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const data = ss.getSheetByName('Job_Orders').getDataRange().getValues();
    const headers = data[0];

    const filterStatus = payload && payload.status;
    const filterType = payload && payload.vendor_type;
    const limit = (payload && payload.limit) || 100;

    let rows = data.slice(1);
    if (filterStatus) rows = rows.filter(r => r[10] === filterStatus);
    if (filterType) rows = rows.filter(r => r[1] === filterType);

    // sort by created_at DESC
    rows.sort((a, b) => new Date(b[12]) - new Date(a[12]));
    rows = rows.slice(0, limit);

    const result = rows.map(r => rowToJobObject_(headers, r));
    return { ok: true, jobs: result };
  } catch (e) {
    logError('listJobs', e.message, payload);
    return { ok: false, error: e.message };
  }
}

function listMyJobs(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isPairedStaff(lineUserId)) return { ok: false, error: 'not_paired_staff' };

    const info = getPairedInfo_(lineUserId);
    const empCode = info.emp_code;

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const data = ss.getSheetByName('Job_Orders').getDataRange().getValues();
    const headers = data[0];

    const rows = data.slice(1).filter(r => {
      if (r[15] !== empCode) return false;  // assigned_to_emp_code
      return ['approved', 'assigned', 'in_progress', 'on_hold', 'completed'].indexOf(r[10]) >= 0;
    });

    rows.sort((a, b) => new Date(b[12]) - new Date(a[12]));

    return { ok: true, jobs: rows.map(r => rowToJobObject_(headers, r)) };
  } catch (e) {
    logError('listMyJobs', e.message, payload);
    return { ok: false, error: e.message };
  }
}

/**
 * listOEMJobs — list ทุก OEM job (staff/PM/Owner ดูได้)
 * join กับ OEM_Vendors เพื่อแสดงชื่อ vendor
 * filter: status (optional)
 */
function listOEMJobs(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isPairedStaff(lineUserId)) return { ok: false, error: 'not_paired_staff' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const data = ss.getSheetByName('Job_Orders').getDataRange().getValues();
    const headers = data[0];

    // join vendor name
    const vendorData = ss.getSheetByName('OEM_Vendors').getDataRange().getValues();
    const vendorById = {};
    vendorData.slice(1).forEach(r => {
      vendorById[r[0]] = { name: r[1], contact_person: r[2], phone: r[3] };
    });

    let rows = data.slice(1).filter(r => r[1] === 'oem');
    if (payload && payload.status) {
      rows = rows.filter(r => r[10] === payload.status);
    }
    rows.sort((a, b) => new Date(b[12]) - new Date(a[12]));

    const jobs = rows.map(r => {
      const obj = rowToJobObject_(headers, r);
      const v = vendorById[obj.oem_vendor_id];
      if (v) {
        obj.vendor_name = v.name;
        // ถ้า job ไม่ override ใช้ค่า vendor master
        if (!obj.customer_contact_person) obj.customer_contact_person = v.contact_person;
        if (!obj.customer_phone) obj.customer_phone = v.phone;
      }
      return obj;
    });

    return { ok: true, jobs };
  } catch (e) {
    logError('listOEMJobs', e.message, payload);
    return { ok: false, error: e.message };
  }
}

/**
 * updateOEMJobMeta — PM/Owner แก้ field ของ OEM job:
 *   due_date, po_number, customer_contact_person, customer_phone, note
 * payload: { lineUserId, job_id, due_date?, po_number?, customer_contact_person?, customer_phone?, note? }
 */
function updateOEMJobMeta(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isPM(lineUserId)) return { ok: false, error: 'not_pm' };

    const jobId = payload && payload.job_id;
    if (!jobId) return { ok: false, error: 'missing_job_id' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const ref = findJobRow_(ss, jobId);
    if (!ref) return { ok: false, error: 'job_not_found' };

    const sh = ss.getSheetByName('Job_Orders');
    const headers = sh.getDataRange().getValues()[0];
    const job = rowToJobObject_(headers, ref.row);

    if (job.vendor_type !== 'oem') return { ok: false, error: 'not_oem_job' };
    if (['finalized', 'cancelled'].indexOf(job.status) >= 0) {
      return { ok: false, error: 'job_closed', current: job.status };
    }

    const updatable = ['due_date', 'po_number', 'customer_contact_person', 'customer_phone', 'note'];
    const changed = {};
    updatable.forEach(field => {
      if (payload[field] !== undefined) {
        const col = headers.indexOf(field) + 1;
        if (col > 0) {
          sh.getRange(ref.idx, col).setValue(payload[field]);
          changed[field] = payload[field];
        }
      }
    });

    if (Object.keys(changed).length === 0) {
      return { ok: false, error: 'no_fields_to_update' };
    }

    logInfo('updateOEMJobMeta', `${jobId} fields=${Object.keys(changed).join(',')}`);
    return { ok: true, job_id: jobId, changed };
  } catch (e) {
    logError('updateOEMJobMeta', e.message, payload);
    return { ok: false, error: e.message };
  }
}

function rowToJobObject_(headers, row) {
  const obj = {};
  headers.forEach((h, i) => { obj[h] = row[i]; });
  return obj;
}

// ========== getJobDetail ==========

function getJobDetail(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    const jobId = payload && payload.job_id;
    if (!jobId) return { ok: false, error: 'missing_job_id' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const ref = findJobRow_(ss, jobId);
    if (!ref) return { ok: false, error: 'job_not_found' };

    const headers = ss.getSheetByName('Job_Orders').getDataRange().getValues()[0];
    const job = rowToJobObject_(headers, ref.row);

    // permission check
    if (isOwner(lineUserId)) {
      // Owner ดูได้หมด
    } else {
      if (!isPairedStaff(lineUserId)) return { ok: false, error: 'not_paired_staff' };
      // staff ดูได้แค่ที่ assign ตัวเอง (เว้น PM ดูได้หมด)
      if (!isPM(lineUserId)) {
        const info = getPairedInfo_(lineUserId);
        if (job.assigned_to_emp_code !== info.emp_code) {
          return { ok: false, error: 'forbidden' };
        }
      }
    }

    // load materials
    const matData = ss.getSheetByName('Job_Materials').getDataRange().getValues();
    const matHeaders = matData[0];
    const materials = matData.slice(1)
      .filter(r => r[1] === jobId)
      .map(r => rowToJobObject_(matHeaders, r));

    // load QC photos
    const qcData = ss.getSheetByName('Job_QC_Photos').getDataRange().getValues();
    const qcHeaders = qcData[0];
    const qcPhotos = qcData.slice(1)
      .filter(r => r[1] === jobId)
      .map(r => rowToJobObject_(qcHeaders, r));

    // load notes
    const noteData = ss.getSheetByName('Job_Notes').getDataRange().getValues();
    const noteHeaders = noteData[0];
    const notes = noteData.slice(1)
      .filter(r => r[1] === jobId)
      .map(r => rowToJobObject_(noteHeaders, r));

    return { ok: true, job, materials, qc_photos: qcPhotos, notes };
  } catch (e) {
    logError('getJobDetail', e.message, payload);
    return { ok: false, error: e.message };
  }
}

// ========== startJob ==========

function startJob(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    const jobId = payload && payload.job_id;
    if (!isPairedStaff(lineUserId)) return { ok: false, error: 'not_paired_staff' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const ref = findJobRow_(ss, jobId);
    if (!ref) return { ok: false, error: 'job_not_found' };

    const headers = ss.getSheetByName('Job_Orders').getDataRange().getValues()[0];
    const job = rowToJobObject_(headers, ref.row);

    // permission
    const info = getPairedInfo_(lineUserId);
    if (!isPM(lineUserId) && job.assigned_to_emp_code !== info.emp_code) {
      return { ok: false, error: 'not_assigned_to_you' };
    }

    if (job.status !== 'approved' && job.status !== 'assigned') {
      return { ok: false, error: 'invalid_status', current: job.status };
    }

    // issue all materials (programmatic) — ส่ง reservation_id ที่เก็บไว้ตอน createInHouseJob/createOEMJob
    // Job_Materials cols: 0=jmt_id 1=job_id 2=mat_id 3=qty_planned 4=qty_actual 5=lot_id 6=reservation_id 7=status
    const matData = ss.getSheetByName('Job_Materials').getDataRange().getValues();
    const matsForJob = matData.slice(1).filter(r => r[1] === jobId && r[7] === 'reserved');

    const failed = [];
    matsForJob.forEach(m => {
      const resId = m[6];  // reservation_id
      if (!resId) {
        failed.push({ job_material_id: m[0], error: 'missing_reservation_id' });
        return;
      }
      const r = callStockIssueMaterialFromJob(resId, lineUserId);
      if (!r.ok) {
        failed.push({ job_material_id: m[0], reservation_id: resId, error: r.error });
      } else {
        // update Job_Materials status
        for (let i = 1; i < matData.length; i++) {
          if (matData[i][0] === m[0]) {
            ss.getSheetByName('Job_Materials').getRange(i + 1, 8).setValue('issued');
            break;
          }
        }
      }
    });

    if (failed.length > 0) {
      return { ok: false, error: 'issue_failed', failed };
    }

    updateJobStatus_(ss, jobId, 'in_progress', { started_at: formatISOBangkok(new Date()) });

    logInfo('startJob', `${jobId} by ${info.emp_code}`);
    return { ok: true, job_id: jobId };
  } catch (e) {
    logError('startJob', e.message, payload);
    return { ok: false, error: e.message };
  }
}

// ========== addQCPhoto ==========

function addQCPhoto(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    const jobId = payload && payload.job_id;
    if (!isPairedStaff(lineUserId)) return { ok: false, error: 'not_paired_staff' };
    if (!jobId) return { ok: false, error: 'missing_job_id' };
    if (!payload.image) return { ok: false, error: 'missing_image' };

    const stage = payload.stage || 'middle';
    if (['start', 'middle', 'end', 'failed'].indexOf(stage) === -1) {
      return { ok: false, error: 'invalid_stage' };
    }

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const ref = findJobRow_(ss, jobId);
    if (!ref) return { ok: false, error: 'job_not_found' };

    const headers = ss.getSheetByName('Job_Orders').getDataRange().getValues()[0];
    const job = rowToJobObject_(headers, ref.row);

    // เฉพาะ in_progress (ห้ามถ่ายลง cancelled/finalized job)
    if (job.status !== 'in_progress') {
      return { ok: false, error: 'invalid_status', current: job.status };
    }

    // permission: PM ถ่ายแทนได้ + Staff ถ่ายได้เฉพาะที่ assign ตัวเอง
    const info = getPairedInfo_(lineUserId);
    if (!isPM(lineUserId) && job.assigned_to_emp_code !== info.emp_code) {
      return { ok: false, error: 'not_assigned_to_you' };
    }

    const now = new Date();
    const qcId = nextId(ss, 'Job_QC_Photos', 'QC', true);

    const yearMonth = Utilities.formatDate(now, 'Asia/Bangkok', 'yyyy-MM');
    const subPath = `${yearMonth}/qc`;
    const url = uploadImage(payload.image, subPath, `${qcId}.jpg`);
    const thumbUrl = driveUrlToThumbnail_(url);

    ss.getSheetByName('Job_QC_Photos').appendRow([
      qcId, jobId, lineUserId,
      thumbUrl, stage, payload.note || '',
      formatISOBangkok(now),
    ]);

    logInfo('addQCPhoto', `${qcId} job=${jobId} stage=${stage}`);
    return { ok: true, qc_id: qcId, photo_url: thumbUrl };
  } catch (e) {
    logError('addQCPhoto', e.message, payload);
    return { ok: false, error: e.message };
  }
}

// ========== closeJob ==========

function closeJob(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    const jobId = payload && payload.job_id;
    if (!isPairedStaff(lineUserId)) return { ok: false, error: 'not_paired_staff' };

    const qtyActual = parseFloat(payload.qty_actual);
    if (!qtyActual || qtyActual <= 0) return { ok: false, error: 'invalid_qty_actual' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const ref = findJobRow_(ss, jobId);
    if (!ref) return { ok: false, error: 'job_not_found' };

    const headers = ss.getSheetByName('Job_Orders').getDataRange().getValues()[0];
    const job = rowToJobObject_(headers, ref.row);

    if (job.status !== 'in_progress') return { ok: false, error: 'invalid_status', current: job.status };

    // permission
    const info = getPairedInfo_(lineUserId);
    if (!isPM(lineUserId) && job.assigned_to_emp_code !== info.emp_code) {
      return { ok: false, error: 'not_assigned_to_you' };
    }

    // ต้องมีรูป QC ≥ 1 ใบ
    const qcData = ss.getSheetByName('Job_QC_Photos').getDataRange().getValues();
    const qcCount = qcData.slice(1).filter(r => r[1] === jobId).length;
    if (qcCount === 0) return { ok: false, error: 'need_qc_photo' };

    const now = new Date();
    updateJobStatus_(ss, jobId, 'completed', {
      qty_actual: qtyActual,
      completed_at: formatISOBangkok(now),
    });

    // push → PM
    try {
      const card = buildJobReadyForFinalizeCard({
        job_id: jobId,
        qty_planned: job.qty_planned,
        qty_actual: qtyActual,
        unit: job.unit,
        actor_name: info.name,
      });
      pushToAllOwners([{ type: 'flex', altText: `${jobId} พร้อมปิดสมบูรณ์`, contents: card }]);
    } catch (e) {
      logWarn('closeJob_push_failed', e.message);
    }

    logInfo('closeJob', `${jobId} qty=${qtyActual}`);
    return { ok: true, job_id: jobId };
  } catch (e) {
    logError('closeJob', e.message, payload);
    return { ok: false, error: e.message };
  }
}

// ========== finalizeJob (PM) ==========

function finalizeJob(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    const jobId = payload && payload.job_id;
    if (!isPM(lineUserId)) return { ok: false, error: 'not_pm' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const ref = findJobRow_(ss, jobId);
    if (!ref) return { ok: false, error: 'job_not_found' };

    const headers = ss.getSheetByName('Job_Orders').getDataRange().getValues()[0];
    const job = rowToJobObject_(headers, ref.row);

    if (job.status !== 'completed') return { ok: false, error: 'invalid_status', current: job.status };

    const yieldPct = (job.qty_actual / job.qty_planned) * 100;
    const now = new Date();

    // call Stock receive finished
    // lot_no = job_id (1 job = 1 finished lot)
    const isOEM = job.vendor_type === 'oem';
    const recv = callStockReceiveFinishedFromJob(
      jobId,
      job.finished_material_id,
      job.qty_actual,
      jobId,                    // lot_no
      isOEM ? jobId : '',       // oem_job_id (tag เฉพาะ OEM)
      lineUserId,               // actor
      ''                        // expire_date (ยังไม่กำหนด - ใส่ทีหลังได้)
    );
    if (!recv.ok) {
      return { ok: false, error: 'receive_failed', detail: recv.error };
    }

    // ถ้า OEM → เบิกออกทันที (ส่งให้ลูกค้า)
    let oemIssueFailed = false;
    if (isOEM) {
      const out = callStockIssueFinishedToOEM(jobId, lineUserId);
      if (!out.ok) {
        oemIssueFailed = true;
        logWarn('finalizeJob_issue_oem_failed', out.error);
        // ไม่ rollback — เก็บ flag ใน Pending_Changes ให้ Owner เห็น/แก้
        try {
          const pendId = nextId(ss, 'Pending_Changes', 'PND', true);
          ss.getSheetByName('Pending_Changes').appendRow([
            pendId, 'oem_issue_failed',
            JSON.stringify({ job_id: jobId, error: out.error, lot_no: jobId }),
            lineUserId, formatISOBangkok(now),
            'pending', '', '', '',
          ]);
        } catch (e) {
          logError('finalizeJob_flag_failed', e.message);
        }
      }
    }

    updateJobStatus_(ss, jobId, 'finalized', {
      yield_pct: Math.round(yieldPct * 100) / 100,
      finalized_at: formatISOBangkok(now),
    });

    // alert ถ้า yield ต่ำ
    const yieldThreshold = parseFloat(getConfig('alert_low_yield_pct', '95'));
    if (yieldPct < yieldThreshold) {
      try {
        const card = buildAlertLowYieldCard({
          job_id: jobId,
          qty_planned: job.qty_planned,
          qty_actual: job.qty_actual,
          yield_pct: yieldPct,
          unit: job.unit,
        });
        pushToAllOwners([{ type: 'flex', altText: `⚠️ Yield ต่ำ ${jobId}`, contents: card }]);
      } catch (e) {
        logWarn('finalizeJob_low_yield_push_failed', e.message);
      }
    }

    logInfo('finalizeJob', `${jobId} yield=${yieldPct.toFixed(1)}% oem_issue_failed=${oemIssueFailed}`);
    return {
      ok: true,
      job_id: jobId,
      yield_pct: yieldPct,
      oem_issue_failed: oemIssueFailed,  // UI ต้องแจ้ง PM ถ้า true
    };
  } catch (e) {
    logError('finalizeJob', e.message, payload);
    return { ok: false, error: e.message };
  }
}

// ========== cancelJob ==========

function cancelJob(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    const jobId = payload && payload.job_id;
    if (!isPairedStaff(lineUserId)) return { ok: false, error: 'not_paired_staff' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const ref = findJobRow_(ss, jobId);
    if (!ref) return { ok: false, error: 'job_not_found' };

    const headers = ss.getSheetByName('Job_Orders').getDataRange().getValues()[0];
    const job = rowToJobObject_(headers, ref.row);

    if (['finalized', 'cancelled'].indexOf(job.status) >= 0) {
      return { ok: false, error: 'cannot_cancel', current: job.status };
    }

    // permission:
    //   - Staff: cancel ได้เฉพาะ job ที่ assign ตัวเอง
    //   - PM/Owner: cancel ได้ทั้งหมด
    //   - OEM job ที่ pending_approval/approved: PM/Owner เท่านั้น
    const info = getPairedInfo_(lineUserId);
    const isPmOrOwner = isPM(lineUserId);
    if (!isPmOrOwner) {
      if (job.assigned_to_emp_code !== info.emp_code) {
        return { ok: false, error: 'not_assigned_to_you' };
      }
      if (job.vendor_type === 'oem' &&
          ['pending_approval', 'approved'].indexOf(job.status) >= 0) {
        return { ok: false, error: 'oem_pre_assign_pm_only' };
      }
    }

    // release all reservations
    const matData = ss.getSheetByName('Job_Materials').getDataRange().getValues();
    for (let i = 1; i < matData.length; i++) {
      if (matData[i][1] === jobId && matData[i][7] === 'reserved') {
        const resId = matData[i][6];
        try { callStockReleaseLot(resId); } catch (e) {}
        ss.getSheetByName('Job_Materials').getRange(i + 1, 8).setValue('returned');
      }
    }

    // TODO: ถ้า issue ไปแล้ว ต้อง create return Movements (Phase 2 — flag เป็น note ไว้ก่อน)

    updateJobStatus_(ss, jobId, 'cancelled', {
      note: (job.note || '') + ' [CANCELLED by ' + lineUserId + ' at ' + formatISOBangkok(new Date()) + ']',
    });

    logInfo('cancelJob', `${jobId}`);
    return { ok: true, job_id: jobId };
  } catch (e) {
    logError('cancelJob', e.message, payload);
    return { ok: false, error: e.message };
  }
}

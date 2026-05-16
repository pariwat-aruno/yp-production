/**
 * Approval.gs — Multi-level approval flows
 *
 * - approveOEMJob / rejectOEMJob (Owner only)
 * - requestReissue / approveReissue (PM → Owner)
 * - reportIssue (Staff → PM)
 */

// ========== OEM Job Approval ==========

function approveOEMJob(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isOwner(lineUserId)) return { ok: false, error: 'not_owner' };

    const pendingId = payload && payload.pending_id;
    if (!pendingId) return { ok: false, error: 'missing_pending_id' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const pendSh = ss.getSheetByName('Pending_Changes');
    const pendData = pendSh.getDataRange().getValues();

    let rowIdx = -1;
    let pendingRow = null;
    for (let i = 1; i < pendData.length; i++) {
      if (pendData[i][0] === pendingId) {
        rowIdx = i + 1;
        pendingRow = pendData[i];
        break;
      }
    }
    if (!pendingRow) return { ok: false, error: 'pending_not_found' };
    if (pendingRow[5] !== 'pending') return { ok: false, error: 'already_decided' };
    if (pendingRow[1] !== 'oem_job') return { ok: false, error: 'wrong_type' };

    const payloadObj = JSON.parse(pendingRow[2]);
    const jobId = payloadObj.job_id;
    const now = new Date();

    updateJobStatus_(ss, jobId, 'assigned', {
      approved_by: lineUserId,
      approved_at: formatISOBangkok(now),
    });

    pendSh.getRange(rowIdx, 6).setValue('approved');
    pendSh.getRange(rowIdx, 7).setValue(lineUserId);
    pendSh.getRange(rowIdx, 8).setValue(formatISOBangkok(now));

    // push notifications: staff + vendor
    try {
      const ref = findJobRow_(ss, jobId);
      const headers = ss.getSheetByName('Job_Orders').getDataRange().getValues()[0];
      const job = rowToJobObject_(headers, ref.row);

      // staff
      if (job.assigned_to_emp_code) {
        const userMap = ss.getSheetByName('User_Map').getDataRange().getValues();
        const staff = userMap.slice(1).find(r => r[1] === job.assigned_to_emp_code && r[3] === true);
        if (staff) {
          pushMessage(staff[0], [{
            type: 'flex',
            altText: `OEM Job อนุมัติแล้ว ${jobId}`,
            contents: buildJobAssignedCard({
              job_id: jobId,
              material_name: job.finished_material_id,
              qty: job.qty_planned,
              unit: job.unit,
            }),
          }]);
        }
      }

      // vendor (เพิ่ม welcome push เพื่อ track ผ่าน LIFF)
      const vendorMap = ss.getSheetByName('Vendor_User_Map').getDataRange().getValues();
      const vendor = vendorMap.slice(1).find(r => r[1] === job.oem_vendor_id && r[3] === true);
      if (vendor) {
        pushText(vendor[0], `Job ${jobId} ของคุณได้รับการอนุมัติแล้ว เริ่มดำเนินการแล้ว`);
      }
    } catch (e) {
      logWarn('approveOEMJob_push_failed', e.message);
    }

    logInfo('approveOEMJob', `${jobId} by ${lineUserId}`);
    return { ok: true, job_id: jobId };
  } catch (e) {
    logError('approveOEMJob', e.message, payload);
    return { ok: false, error: e.message };
  }
}

function rejectOEMJob(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isOwner(lineUserId)) return { ok: false, error: 'not_owner' };

    const pendingId = payload && payload.pending_id;
    const note = payload.decision_note || '';
    if (!pendingId) return { ok: false, error: 'missing_pending_id' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const pendSh = ss.getSheetByName('Pending_Changes');
    const pendData = pendSh.getDataRange().getValues();

    let rowIdx = -1;
    let pendingRow = null;
    for (let i = 1; i < pendData.length; i++) {
      if (pendData[i][0] === pendingId) {
        rowIdx = i + 1;
        pendingRow = pendData[i];
        break;
      }
    }
    if (!pendingRow) return { ok: false, error: 'pending_not_found' };
    if (pendingRow[5] !== 'pending') return { ok: false, error: 'already_decided' };

    const payloadObj = JSON.parse(pendingRow[2]);
    const jobId = payloadObj.job_id;
    const now = new Date();

    // release reservations
    const matData = ss.getSheetByName('Job_Materials').getDataRange().getValues();
    for (let i = 1; i < matData.length; i++) {
      if (matData[i][1] === jobId && matData[i][7] === 'reserved') {
        try { callStockReleaseLot(matData[i][6]); } catch (e) {}
        ss.getSheetByName('Job_Materials').getRange(i + 1, 8).setValue('returned');
      }
    }

    updateJobStatus_(ss, jobId, 'rejected', {
      approved_by: lineUserId,
      approved_at: formatISOBangkok(now),
      note: note,
    });

    pendSh.getRange(rowIdx, 6).setValue('rejected');
    pendSh.getRange(rowIdx, 7).setValue(lineUserId);
    pendSh.getRange(rowIdx, 8).setValue(formatISOBangkok(now));
    pendSh.getRange(rowIdx, 9).setValue(note);

    logInfo('rejectOEMJob', `${jobId} by ${lineUserId}`);
    return { ok: true, job_id: jobId };
  } catch (e) {
    logError('rejectOEMJob', e.message, payload);
    return { ok: false, error: e.message };
  }
}

// ========== Hold / Reissue ==========

function requestReissue(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isPM(lineUserId)) return { ok: false, error: 'not_pm' };

    const jobId = payload && payload.job_id;
    const materials = payload.materials;
    const note = payload.note || '';
    if (!jobId) return { ok: false, error: 'missing_job_id' };
    if (!materials || !Array.isArray(materials) || materials.length === 0) {
      return { ok: false, error: 'missing_materials' };
    }

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const ref = findJobRow_(ss, jobId);
    if (!ref) return { ok: false, error: 'job_not_found' };

    const headers = ss.getSheetByName('Job_Orders').getDataRange().getValues()[0];
    const job = rowToJobObject_(headers, ref.row);

    if (job.status !== 'in_progress') return { ok: false, error: 'invalid_status', current: job.status };

    updateJobStatus_(ss, jobId, 'on_hold');

    const pendId = nextId(ss, 'Pending_Changes', 'PND', true);
    ss.getSheetByName('Pending_Changes').appendRow([
      pendId, 'reissue_material',
      JSON.stringify({ job_id: jobId, materials, note }),
      lineUserId, formatISOBangkok(new Date()),
      'pending', '', '', '',
    ]);

    // push Owner
    try {
      pushToAllOwners([{
        type: 'flex',
        altText: `ขอเบิกซ้ำ Job ${jobId}`,
        contents: {
          type: 'bubble',
          size: 'kilo',
          header: fcHeader_('ขอเบิกสารซ้ำ'),
          body: {
            type: 'box', layout: 'vertical', spacing: 'md', paddingAll: '16px',
            contents: [
              fcRow_('Job ID', jobId),
              fcRow_('จำนวนรายการ', materials.length),
              fcRow_('เหตุผล', note),
              fcRow_('Pending', pendId),
            ],
          },
          footer: {
            type: 'box', layout: 'vertical', paddingAll: '12px',
            contents: [{
              type: 'button', style: 'primary', color: FC_PRIMARY,
              action: {
                type: 'uri', label: 'ตรวจสอบเพื่ออนุมัติ',
                uri: `https://liff.line.me/${fcGetScriptProp_('LIFF_ID_OWNER_ADMIN')}?tab=approvals`,
              },
            }],
          },
        },
      }]);
    } catch (e) {
      logWarn('requestReissue_push_failed', e.message);
    }

    logInfo('requestReissue', `${jobId} pending=${pendId}`);
    return { ok: true, job_id: jobId, pending_id: pendId };
  } catch (e) {
    logError('requestReissue', e.message, payload);
    return { ok: false, error: e.message };
  }
}

function approveReissue(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isOwner(lineUserId)) return { ok: false, error: 'not_owner' };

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
    if (pendingRow[1] !== 'reissue_material') return { ok: false, error: 'wrong_type' };

    const payloadObj = JSON.parse(pendingRow[2]);
    const jobId = payloadObj.job_id;
    const materials = payloadObj.materials;
    const now = new Date();

    // Step 1: reserve ทุกตัว — fail ก่อน issue → rollback ง่าย
    const reservedList = [];
    for (let i = 0; i < materials.length; i++) {
      const m = materials[i];
      const resR = callStockReserveLot(m.lot_id, m.qty, jobId);
      if (!resR.ok) {
        reservedList.forEach(il => { try { callStockReleaseLot(il.reservation_id); } catch (e) {} });
        return { ok: false, error: 'reserve_failed', detail: resR.error };
      }
      reservedList.push({ ...m, reservation_id: resR.reservation_id });
    }

    // Step 2: insert Job_Materials (batch IDs)
    const jmtIds = nextIdBatch(ss, 'Job_Materials', 'JMT', true, reservedList.length);
    reservedList.forEach((m, idx) => {
      ss.getSheetByName('Job_Materials').appendRow([
        jmtIds[idx], jobId, m.material_id,
        m.qty, '',
        m.lot_id, m.reservation_id,
        'reserved', formatISOBangkok(now),
      ]);
    });

    // Step 3: issue ทีละตัว — เก็บ failed list, ไม่ continue silently
    const failedIssues = [];
    const matRange = ss.getSheetByName('Job_Materials').getDataRange().getValues();
    reservedList.forEach((m, idx) => {
      const jmtId = jmtIds[idx];
      const issR = callStockIssueMaterialFromJob(m.reservation_id, lineUserId);
      if (!issR.ok) {
        failedIssues.push({ jmt_id: jmtId, reservation_id: m.reservation_id, error: issR.error });
        logWarn('approveReissue_issue_failed', `${jmtId} res=${m.reservation_id}: ${issR.error}`);
        return;
      }
      // update Job_Materials status (ใช้ matRange ที่ cache ไว้ก่อน loop = บางอันยังไม่ flush แต่หา jmtId ใหม่ได้ถ้าจำเป็น)
      for (let j = 1; j < matRange.length; j++) {
        if (matRange[j][0] === jmtId) {
          ss.getSheetByName('Job_Materials').getRange(j + 1, 8).setValue('issued');
          break;
        }
      }
    });

    if (failedIssues.length > 0) {
      // partial failure — keep job on_hold, ให้ Owner re-approve หรือ manual
      pendSh.getRange(rowIdx, 6).setValue('partial');
      pendSh.getRange(rowIdx, 7).setValue(lineUserId);
      pendSh.getRange(rowIdx, 8).setValue(formatISOBangkok(now));
      pendSh.getRange(rowIdx, 9).setValue('issue_failed: ' + JSON.stringify(failedIssues));
      return { ok: false, error: 'issue_partial_failed', failed: failedIssues };
    }

    // resume job
    updateJobStatus_(ss, jobId, 'in_progress');

    pendSh.getRange(rowIdx, 6).setValue('approved');
    pendSh.getRange(rowIdx, 7).setValue(lineUserId);
    pendSh.getRange(rowIdx, 8).setValue(formatISOBangkok(now));

    logInfo('approveReissue', `${jobId} added=${issuedList.length}`);
    return { ok: true, job_id: jobId, issued_count: issuedList.length };
  } catch (e) {
    logError('approveReissue', e.message, payload);
    return { ok: false, error: e.message };
  }
}

// ========== rejectReissue (Owner) ==========

/**
 * Reject pending reissue request — set status=rejected + resume job in_progress (ไม่ issue เพิ่ม)
 */
function rejectReissue(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isOwner(lineUserId)) return { ok: false, error: 'not_owner' };

    const pendingId = payload && payload.pending_id;
    const note = (payload.note || '').trim();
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
    if (pendingRow[1] !== 'reissue_material') return { ok: false, error: 'wrong_type' };

    const payloadObj = JSON.parse(pendingRow[2]);
    const jobId = payloadObj.job_id;
    const now = new Date();

    // job กลับสู่ in_progress (ไม่ issue เพิ่ม)
    updateJobStatus_(ss, jobId, 'in_progress');

    pendSh.getRange(rowIdx, 6).setValue('rejected');
    pendSh.getRange(rowIdx, 7).setValue(lineUserId);
    pendSh.getRange(rowIdx, 8).setValue(formatISOBangkok(now));
    pendSh.getRange(rowIdx, 9).setValue(note);

    logInfo('rejectReissue', `${pendingId} job=${jobId}`);
    return { ok: true, pending_id: pendingId, job_id: jobId };
  } catch (e) {
    logError('rejectReissue', e.message, payload);
    return { ok: false, error: e.message };
  }
}

// ========== Report Issue (Staff → PM) ==========

function reportIssue(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isPairedStaff(lineUserId)) return { ok: false, error: 'not_paired_staff' };

    const jobId = payload && payload.job_id;
    const note = (payload.note || '').trim();
    if (!jobId) return { ok: false, error: 'missing_job_id' };
    if (!note) return { ok: false, error: 'missing_note' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const ref = findJobRow_(ss, jobId);
    if (!ref) return { ok: false, error: 'job_not_found' };

    const noteId = nextId(ss, 'Job_Notes', 'NOTE', true);
    ss.getSheetByName('Job_Notes').appendRow([
      noteId, jobId, 'report_issue',
      lineUserId, note,
      'open', '', '',
      formatISOBangkok(new Date()),
    ]);

    // push → Owner (PM = Owner ในระบบ 1 คน)
    try {
      pushToAllOwners([{
        type: 'flex',
        altText: `รายงานปัญหา Job ${jobId}`,
        contents: {
          type: 'bubble',
          size: 'kilo',
          header: fcHeader_('⚠️ รายงานปัญหา'),
          body: {
            type: 'box', layout: 'vertical', spacing: 'md', paddingAll: '16px',
            contents: [
              fcRow_('Job ID', jobId),
              fcRow_('Note ID', noteId),
              { type: 'text', text: note, size: 'sm', color: FC_TEXT, wrap: true, margin: 'md' },
            ],
          },
          footer: fcFooter_(),
        },
      }]);
    } catch (e) {
      logWarn('reportIssue_push_failed', e.message);
    }

    logInfo('reportIssue', `${noteId} for ${jobId}`);
    return { ok: true, note_id: noteId };
  } catch (e) {
    logError('reportIssue', e.message, payload);
    return { ok: false, error: e.message };
  }
}

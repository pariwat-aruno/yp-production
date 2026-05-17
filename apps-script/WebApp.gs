/**
 * WebApp.gs — entry point ของ Apps Script Web App
 *
 * YP Production = API-only (LIFF host ที่ GitHub Pages)
 *
 * doGet  — health check
 * doPost — 2 ชนิด:
 *   1. LINE webhook (events array)
 *   2. LIFF action (action + payload)
 */

function doGet(e) {
  return jsonOut_({
    ok: true,
    service: 'yp-production',
    version: '0.1',
    note: 'API only. LIFF host ที่ GitHub Pages',
  });
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    logError('doPost', 'invalid JSON: ' + err.message);
    return jsonOut_({ ok: false, error: 'invalid_json' });
  }

  try {
    if (Array.isArray(body.events)) {
      body.events.forEach(handleLineEvent_);
      return jsonOut_({ ok: true });
    }

    if (body.action) {
      const result = routeAction_(body.action, body.payload || {});
      return jsonOut_(result);
    }

    return jsonOut_({ ok: false, error: 'unknown_request' });
  } catch (err) {
    logError('doPost', err.message, body);
    return jsonOut_({ ok: false, error: err.message });
  }
}

// ========== Router ==========

function routeAction_(action, payload) {
  const result = dispatchAction_(action, payload);
  try {
    logAuditAction_(action, payload, result);
  } catch (e) {
    logWarn('audit_failed', e.message);
  }
  return result;
}

function dispatchAction_(action, payload) {
  switch (action) {
    // === Pairing (staff) ===
    case 'getMe':                  return getMe(payload);
    case 'redeemPairing':          return redeemPairingCode(payload);

    // === Job (Staff) ===
    case 'listMyJobs':             return listMyJobs(payload);   // deprecated, use listAvailableStages
    case 'getJobDetail':           return getJobDetail(payload);
    case 'reportIssue':            return reportIssue(payload);

    // === Stages (station-based workflow) ===
    case 'listAvailableStages':    return listAvailableStages(payload);
    case 'startStage':             return startStage(payload);
    case 'addStagePhoto':          return addStagePhoto(payload);
    case 'completeStage':          return completeStage(payload);
    case 'getJobStageProgress':    return getJobStageProgress(payload);

    // === Rework (Staff request, PM/Owner decide) ===
    case 'requestRework':          return requestRework(payload);
    case 'approveRework':          return approveRework(payload);
    case 'rejectRework':           return rejectRework(payload);

    // === Job (PM) ===
    case 'createInHouseJob':       return createInHouseJob(payload);
    case 'createOEMJob':           return createOEMJob(payload);
    case 'finalizeJob':            return finalizeJob(payload);
    case 'cancelJob':              return cancelJob(payload);
    case 'listJobs':               return listJobs(payload);
    case 'requestReissue':         return requestReissue(payload);
    case 'updateOEMJobMeta':       return updateOEMJobMeta(payload);

    // === Job (Owner) ===
    case 'approveOEMJob':          return approveOEMJob(payload);
    case 'rejectOEMJob':           return rejectOEMJob(payload);
    case 'approveReissue':         return approveReissue(payload);
    case 'rejectReissue':          return rejectReissue(payload);
    case 'getOwnerDashboard':      return getOwnerDashboard(payload);
    case 'listPending':            return listPending(payload);

    // === Employee admin (Owner) ===
    case 'addEmployee':            return addEmployee(payload);
    case 'listEmployees':          return listEmployees(payload);
    case 'issuePairingCode':       return issuePairingCode(payload);

    // === Vendor master (Owner) — ไม่มี pair flow แล้ว ===
    case 'listVendors':            return listVendors(payload);
    case 'addVendor':              return addVendor(payload);
    case 'softDeleteVendor':       return softDeleteVendor(payload);

    // === OEM tracking (all paired users ดูได้, PM แก้ได้) ===
    case 'listOEMJobs':            return listOEMJobs(payload);

    // === Cross-app reads ===
    case 'getRecipeFromRD':        return getRecipeFromRD(payload && payload.recipe_id);
    case 'getStockMaterials':      return getStockMaterials(payload && payload.type);
    case 'getFinishedMaterials':   return getFinishedMaterials(payload);
    case 'getLotsForMaterials':    return getLotsForMaterials(payload && payload.material_ids || []);

    default:
      return { ok: false, error: 'unknown_action', action };
  }
}

// ========== Audit logger ==========

function logAuditAction_(action, payload, result) {
  if (!action) return;

  try {
    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const auditSheet = ss.getSheetByName('Audit_Log');
    if (!auditSheet) return;

    const lineUserId = (payload && payload.lineUserId) || '';
    let empCode = '';
    try {
      if (lineUserId) {
        const staffInfo = getPairedInfo_(lineUserId);
        if (staffInfo.paired) empCode = staffInfo.emp_code;
      }
    } catch (e) {}

    auditSheet.appendRow([
      formatISOBangkok(new Date()),
      lineUserId,
      empCode,
      action,
      summarizePayload_(payload),
      result && result.ok ? 'ok' : 'error',
    ]);
  } catch (e) {}
}

function summarizePayload_(payload) {
  if (!payload) return '';
  try {
    const clone = {};
    Object.keys(payload).forEach(k => {
      if (k === 'image' || k === 'receipt_image') {
        clone[k] = '[image]';
      } else if (k === 'images' && Array.isArray(payload[k])) {
        clone[k] = `[${payload[k].length} images]`;
      } else if (typeof payload[k] === 'string' && payload[k].length > 100) {
        clone[k] = payload[k].slice(0, 100) + '...';
      } else {
        clone[k] = payload[k];
      }
    });
    return JSON.stringify(clone);
  } catch (e) {
    return '<unserializable>';
  }
}

// ========== LINE webhook ==========

function handleLineEvent_(ev) {
  if (!ev || !ev.type) return;

  if (ev.type === 'message' && ev.message && ev.message.type === 'text') {
    return handleMessageEvent_(ev);
  }

  if (ev.type === 'follow') {
    return replyText(ev.replyToken,
      'ยินดีต้อนรับสู่ระบบสั่งผลิต YP Production\n\n' +
      'พิมพ์ "id" เพื่อดู LINE User ID\n' +
      'หรือกดเมนูด้านล่างเพื่อเริ่มใช้งาน');
  }
}

function handleMessageEvent_(ev) {
  const userId = ev.source && ev.source.userId;
  const text = (ev.message.text || '').trim();
  const lower = text.toLowerCase();
  logInfo('message', text, { userId });

  if (lower === 'id') {
    return replyText(ev.replyToken,
      'LINE User ID:\n\n' + userId + '\n\n' +
      'คัดลอกส่งให้พี่ปุ้ย/PM เพื่อขอสิทธิ์เข้าระบบ');
  }

  if (lower === 'รอ' || lower === 'pending') {
    if (!isOwner(userId)) {
      return replyText(ev.replyToken, 'คำสั่งนี้สำหรับเจ้าของเท่านั้น');
    }
    const r = listPending({ lineUserId: userId });
    if (!r.ok || !r.pending || r.pending.length === 0) {
      return replyText(ev.replyToken, 'ไม่มีคำขออนุมัติที่รออยู่');
    }
    return replyText(ev.replyToken,
      `มี ${r.pending.length} คำขอรออนุมัติ — เปิด LIFF admin เพื่อตรวจสอบ`);
  }

  if (lower === 'แจ้งเตือน' || lower === 'alert') {
    if (!isOwner(userId)) {
      return replyText(ev.replyToken, 'คำสั่งนี้สำหรับเจ้าของเท่านั้น');
    }
    const r = runDailyAlerts();
    if (r && r.ok && !r.sent) {
      return replyText(ev.replyToken, 'ไม่มีรายการแจ้งเตือนวันนี้');
    }
    return replyText(ev.replyToken, 'ส่งแจ้งเตือนเรียบร้อย');
  }

  return replyText(ev.replyToken,
    'คำสั่งที่ใช้ได้:\n' +
    '• "id" — ดู LINE User ID\n' +
    '• "รอ" — คำขออนุมัติ (เจ้าของ)\n' +
    '• "แจ้งเตือน" — เช็ค alert (เจ้าของ)\n\n' +
    'หรือใช้เมนูด้านล่าง');
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

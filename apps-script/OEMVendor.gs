/**
 * OEMVendor.gs — Owner-only OEM vendor admin
 * รวม Employee admin ด้วย (เพื่อสะดวก)
 */

// ========== Employee admin ==========

function addEmployee(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isOwner(lineUserId)) return { ok: false, error: 'not_owner' };

    const name = (payload.name || '').trim();
    const role = payload.role || 'staff';
    if (!name) return { ok: false, error: 'missing_name' };
    if (['owner', 'pm', 'staff'].indexOf(role) === -1) return { ok: false, error: 'invalid_role' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const empCode = nextId(ss, 'Employees', 'EMP', false);

    ss.getSheetByName('Employees').appendRow([
      empCode, name, role,
      true, formatISOBangkok(new Date()), lineUserId,
    ]);

    logInfo('addEmployee', `${empCode} ${name} ${role}`);
    return { ok: true, emp_code: empCode };
  } catch (e) {
    logError('addEmployee', e.message, payload);
    return { ok: false, error: e.message };
  }
}

function listEmployees(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isOwner(lineUserId)) return { ok: false, error: 'not_owner' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const empData = ss.getSheetByName('Employees').getDataRange().getValues();
    const userMap = ss.getSheetByName('User_Map').getDataRange().getValues();

    const pairedSet = {};
    userMap.slice(1).forEach(r => {
      if (r[3] === true) pairedSet[r[1]] = true;
    });

    const employees = empData.slice(1).map(r => ({
      emp_code: r[0],
      name: r[1],
      role: r[2],
      is_active: r[3],
      is_paired: !!pairedSet[r[0]],
      created_at: r[4],
    }));

    return { ok: true, employees };
  } catch (e) {
    logError('listEmployees', e.message, payload);
    return { ok: false, error: e.message };
  }
}

// ========== OEM Vendor admin ==========

function addVendor(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isOwner(lineUserId)) return { ok: false, error: 'not_owner' };

    const name = (payload.name || '').trim();
    if (!name) return { ok: false, error: 'missing_name' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const vendorId = nextId(ss, 'OEM_Vendors', 'VND', false);

    ss.getSheetByName('OEM_Vendors').appendRow([
      vendorId, name,
      payload.contact_person || '',
      payload.phone || '',
      payload.note || '',
      true, formatISOBangkok(new Date()), lineUserId,
    ]);

    logInfo('addVendor', `${vendorId} ${name}`);
    return { ok: true, vendor_id: vendorId };
  } catch (e) {
    logError('addVendor', e.message, payload);
    return { ok: false, error: e.message };
  }
}

function listVendors(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isOwner(lineUserId) && !isPM(lineUserId)) return { ok: false, error: 'not_authorized' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const data = ss.getSheetByName('OEM_Vendors').getDataRange().getValues();
    const userMap = ss.getSheetByName('Vendor_User_Map').getDataRange().getValues();

    const pairedSet = {};
    userMap.slice(1).forEach(r => {
      if (r[3] === true) pairedSet[r[1]] = true;
    });

    const includeInactive = payload && payload.include_inactive;
    const vendors = data.slice(1)
      .filter(r => includeInactive || r[5] === true)
      .map(r => ({
        vendor_id: r[0],
        name: r[1],
        contact_person: r[2],
        phone: r[3],
        note: r[4],
        is_active: r[5],
        is_paired: !!pairedSet[r[0]],
        created_at: r[6],
      }));

    return { ok: true, vendors };
  } catch (e) {
    logError('listVendors', e.message, payload);
    return { ok: false, error: e.message };
  }
}

function softDeleteVendor(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isOwner(lineUserId)) return { ok: false, error: 'not_owner' };

    const vendorId = payload && payload.vendor_id;
    if (!vendorId) return { ok: false, error: 'missing_vendor_id' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));

    // เช็คว่า vendor ยังมี active jobs ไหม
    const jobsData = ss.getSheetByName('Job_Orders').getDataRange().getValues();
    const hasActive = jobsData.slice(1).some(r =>
      r[2] === vendorId &&
      ['pending_approval', 'approved', 'assigned', 'in_progress', 'on_hold', 'completed'].indexOf(r[10]) >= 0
    );
    if (hasActive) return { ok: false, error: 'has_active_jobs' };

    const sh = ss.getSheetByName('OEM_Vendors');
    const data = sh.getDataRange().getValues();
    for (let i = 1; i < data.length; i++) {
      if (data[i][0] === vendorId) {
        sh.getRange(i + 1, 6).setValue(false);
        return { ok: true };
      }
    }
    return { ok: false, error: 'vendor_not_found' };
  } catch (e) {
    logError('softDeleteVendor', e.message, payload);
    return { ok: false, error: e.message };
  }
}

// ========== Pending list ==========

function listPending(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isOwner(lineUserId)) return { ok: false, error: 'not_owner' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const data = ss.getSheetByName('Pending_Changes').getDataRange().getValues();
    const userMap = ss.getSheetByName('User_Map').getDataRange().getValues();
    const empData = ss.getSheetByName('Employees').getDataRange().getValues();

    const userToEmp = {};
    userMap.slice(1).forEach(r => { if (r[3]) userToEmp[r[0]] = r[1]; });
    const empById = {};
    empData.slice(1).forEach(r => { empById[r[0]] = r[1]; });

    const pending = data.slice(1)
      .filter(r => r[5] === 'pending')
      .map(r => {
        const proposerEmp = userToEmp[r[3]] || '';
        return {
          pending_id: r[0],
          type: r[1],
          payload: JSON.parse(r[2] || '{}'),
          proposer_line_user_id: r[3],
          proposer_name: empById[proposerEmp] || r[3],
          proposed_at: r[4],
        };
      });

    pending.sort((a, b) => new Date(b.proposed_at) - new Date(a.proposed_at));

    return { ok: true, pending };
  } catch (e) {
    logError('listPending', e.message, payload);
    return { ok: false, error: e.message };
  }
}

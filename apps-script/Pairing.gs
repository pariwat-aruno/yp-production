/**
 * Pairing.gs — Staff/PM/Owner pairing
 *
 * Role hierarchy: owner > pm > staff
 *
 * Flow:
 *   1) Owner เพิ่ม Employee (name, role) → ได้ emp_code
 *   2) Owner กด issuePairingCode(emp_code) → 6-digit code (TTL 24h)
 *   3) Owner ส่ง code → Employee
 *   4) Employee เปิด pair-staff.html → ใส่ code → redeemPairingCode
 *   5) insert User_Map → ใช้งานได้
 */

// ========== Helpers ==========

function getPairedInfo_(lineUserId) {
  if (!lineUserId) return { paired: false };

  const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));

  const userMap = ss.getSheetByName('User_Map').getDataRange().getValues();
  const userRow = userMap.slice(1).find(r => r[0] === lineUserId && r[3] === true);
  if (!userRow) return { paired: false };

  const empCode = userRow[1];
  const emp = ss.getSheetByName('Employees').getDataRange().getValues();
  const empRow = emp.slice(1).find(r => r[0] === empCode);
  if (!empRow) return { paired: false };

  return {
    paired: true,
    emp_code: empCode,
    name: empRow[1],
    role: empRow[2],
    is_active: empRow[3] === true,
  };
}

// ========== Actions ==========

function getMe(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!lineUserId) return { ok: false, error: 'missing_line_user_id' };

    const info = getPairedInfo_(lineUserId);
    if (!info.paired) return { ok: true, paired: false };

    return {
      ok: true,
      paired: true,
      emp_code: info.emp_code,
      name: info.name,
      role: info.role,
      is_owner: isOwner(lineUserId),
      is_pm: info.role === 'pm' || info.role === 'owner' || isOwner(lineUserId),
    };
  } catch (e) {
    logError('getMe', e.message, payload);
    return { ok: false, error: e.message };
  }
}

function issuePairingCode(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isOwner(lineUserId)) return { ok: false, error: 'not_owner' };

    const empCode = payload.emp_code;
    if (!empCode) return { ok: false, error: 'missing_emp_code' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));

    const emp = ss.getSheetByName('Employees').getDataRange().getValues();
    const empRow = emp.slice(1).find(r => r[0] === empCode);
    if (!empRow) return { ok: false, error: 'employee_not_found' };
    if (empRow[3] !== true) return { ok: false, error: 'employee_inactive' };

    // revoke active codes ของ emp_code นี้
    const pcSheet = ss.getSheetByName('Pairing_Codes');
    const pcData = pcSheet.getDataRange().getValues();
    for (let i = 1; i < pcData.length; i++) {
      if (pcData[i][1] === empCode && pcData[i][4] === 'active') {
        pcSheet.getRange(i + 1, 5).setValue('revoked');
      }
    }

    // generate code
    let code;
    let attempts = 0;
    do {
      code = String(Math.floor(100000 + Math.random() * 900000));
      attempts++;
      if (attempts > 100) throw new Error('cannot_generate_unique_code');
    } while (pcData.slice(1).some(r => r[0] === code && r[4] === 'active'));

    const ttlHours = parseInt(getConfig('pairing_code_ttl_hours', '24'), 10);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlHours * 3600 * 1000);

    pcSheet.appendRow([
      code, empCode,
      formatISOBangkok(now), formatISOBangkok(expiresAt),
      'active', '', '', 0,
    ]);

    logInfo('issuePairingCode', `code=${code} emp=${empCode}`);
    return {
      ok: true,
      code: code,
      emp_code: empCode,
      emp_name: empRow[1],
      expires_at: formatISOBangkok(expiresAt),
      expires_in_hours: ttlHours,
    };
  } catch (e) {
    logError('issuePairingCode', e.message, payload);
    return { ok: false, error: e.message };
  }
}

function redeemPairingCode(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    const code = payload && payload.code;
    if (!lineUserId) return { ok: false, error: 'missing_line_user_id' };
    if (!code || !/^\d{6}$/.test(code)) return { ok: false, error: 'invalid_code_format' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));

    // ตรวจสอบว่าไม่ได้ pair อยู่ในเส้นทาง vendor
    const vendorMap = ss.getSheetByName('Vendor_User_Map').getDataRange().getValues();
    const vendorDup = vendorMap.slice(1).find(r => r[0] === lineUserId && r[3] === true);
    if (vendorDup) {
      return { ok: false, error: 'already_paired_as_vendor' };
    }

    const existing = getPairedInfo_(lineUserId);
    if (existing.paired) return { ok: false, error: 'already_paired', emp_code: existing.emp_code };

    const pcSheet = ss.getSheetByName('Pairing_Codes');
    const pcData = pcSheet.getDataRange().getValues();

    let rowIdx = -1;
    for (let i = 1; i < pcData.length; i++) {
      if (String(pcData[i][0]) === code && pcData[i][4] === 'active') {
        rowIdx = i;
        break;
      }
    }
    if (rowIdx === -1) return { ok: false, error: 'invalid_code' };

    const row = pcData[rowIdx];
    const empCode = row[1];
    const expiresAt = new Date(row[3]);
    const now = new Date();
    const maxFailed = parseInt(getConfig('pairing_max_failed_attempts', '5'), 10);

    if (now > expiresAt) {
      pcSheet.getRange(rowIdx + 1, 5).setValue('expired');
      return { ok: false, error: 'code_expired' };
    }

    if (row[7] >= maxFailed) {
      pcSheet.getRange(rowIdx + 1, 5).setValue('revoked');
      return { ok: false, error: 'too_many_attempts' };
    }

    // OK to redeem
    ss.getSheetByName('User_Map').appendRow([lineUserId, empCode, formatISOBangkok(now), true]);

    pcSheet.getRange(rowIdx + 1, 5).setValue('used');
    pcSheet.getRange(rowIdx + 1, 6).setValue(formatISOBangkok(now));
    pcSheet.getRange(rowIdx + 1, 7).setValue(lineUserId);

    const info = getPairedInfo_(lineUserId);
    const roleThai = info.role === 'owner' ? 'เจ้าของ' : (info.role === 'pm' ? 'PM' : 'พนักงานผลิต');

    try {
      pushText(lineUserId, `จับคู่บัญชีสำเร็จ คุณ${info.name} (${roleThai}) — เริ่มใช้งานได้เลย`);
    } catch (e) {
      logWarn('redeemPairingCode_push_welcome_failed', e.message);
    }

    logInfo('redeemPairingCode', `lineUserId=${lineUserId} emp=${empCode}`);
    return { ok: true, emp_code: empCode, name: info.name, role: info.role };
  } catch (e) {
    logError('redeemPairingCode', e.message, payload);
    return { ok: false, error: e.message };
  }
}

function expirePairingCodes() {
  try {
    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const pcSheet = ss.getSheetByName('Pairing_Codes');
    const data = pcSheet.getDataRange().getValues();
    const now = new Date();

    let expired = 0;
    for (let i = 1; i < data.length; i++) {
      if (data[i][4] === 'active') {
        const expAt = new Date(data[i][3]);
        if (now > expAt) {
          pcSheet.getRange(i + 1, 5).setValue('expired');
          expired++;
        }
      }
    }

    logInfo('expirePairingCodes', `expired ${expired}`);
    return { ok: true, expired };
  } catch (e) {
    logError('expirePairingCodes', e.message);
    return { ok: false, error: e.message };
  }
}

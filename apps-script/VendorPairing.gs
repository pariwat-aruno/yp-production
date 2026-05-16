/**
 * VendorPairing.gs — OEM Vendor pairing (parallel track)
 *
 * ใช้ Sheets ต่างจาก staff:
 *   OEM_Vendors ↔ Vendor_User_Map ↔ Vendor_Pairing_Codes
 *
 * Vendor ใช้ LIFF เฉพาะ (pair-vendor.html + vendor-jobs.html)
 * ห้าม mix กับ Staff/PM
 */

// ========== Helpers ==========

function getVendorPairedInfo_(lineUserId) {
  if (!lineUserId) return { paired: false };

  const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));

  const userMap = ss.getSheetByName('Vendor_User_Map').getDataRange().getValues();
  const userRow = userMap.slice(1).find(r => r[0] === lineUserId && r[3] === true);
  if (!userRow) return { paired: false };

  const vendorId = userRow[1];
  const vendors = ss.getSheetByName('OEM_Vendors').getDataRange().getValues();
  const vRow = vendors.slice(1).find(r => r[0] === vendorId);
  if (!vRow) return { paired: false };

  return {
    paired: true,
    vendor_id: vendorId,
    name: vRow[1],
    contact_person: vRow[2],
    is_active: vRow[5] === true,
  };
}

function isVendor(lineUserId) {
  const info = getVendorPairedInfo_(lineUserId);
  return info.paired && info.is_active;
}

function getVendorId(lineUserId) {
  const info = getVendorPairedInfo_(lineUserId);
  return info.paired ? info.vendor_id : null;
}

// ========== Actions ==========

function getVendorMe(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!lineUserId) return { ok: false, error: 'missing_line_user_id' };

    const info = getVendorPairedInfo_(lineUserId);
    if (!info.paired) return { ok: true, paired: false };

    return {
      ok: true,
      paired: true,
      vendor_id: info.vendor_id,
      name: info.name,
      contact_person: info.contact_person,
    };
  } catch (e) {
    logError('getVendorMe', e.message, payload);
    return { ok: false, error: e.message };
  }
}

function issueVendorPairingCode(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isOwner(lineUserId)) return { ok: false, error: 'not_owner' };

    const vendorId = payload.vendor_id;
    if (!vendorId) return { ok: false, error: 'missing_vendor_id' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));

    const vendors = ss.getSheetByName('OEM_Vendors').getDataRange().getValues();
    const vRow = vendors.slice(1).find(r => r[0] === vendorId);
    if (!vRow) return { ok: false, error: 'vendor_not_found' };
    if (vRow[5] !== true) return { ok: false, error: 'vendor_inactive' };

    // revoke active codes
    const pcSheet = ss.getSheetByName('Vendor_Pairing_Codes');
    const pcData = pcSheet.getDataRange().getValues();
    for (let i = 1; i < pcData.length; i++) {
      if (pcData[i][1] === vendorId && pcData[i][4] === 'active') {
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
      code, vendorId,
      formatISOBangkok(now), formatISOBangkok(expiresAt),
      'active', '', '', 0,
    ]);

    logInfo('issueVendorPairingCode', `code=${code} vendor=${vendorId}`);
    return {
      ok: true,
      code: code,
      vendor_id: vendorId,
      vendor_name: vRow[1],
      expires_at: formatISOBangkok(expiresAt),
      expires_in_hours: ttlHours,
    };
  } catch (e) {
    logError('issueVendorPairingCode', e.message, payload);
    return { ok: false, error: e.message };
  }
}

function redeemVendorPairingCode(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    const code = payload && payload.code;
    if (!lineUserId) return { ok: false, error: 'missing_line_user_id' };
    if (!code || !/^\d{6}$/.test(code)) return { ok: false, error: 'invalid_code_format' };

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));

    // เช็คว่าไม่ได้ pair อยู่ในเส้นทาง staff
    const staffMap = ss.getSheetByName('User_Map').getDataRange().getValues();
    const staffDup = staffMap.slice(1).find(r => r[0] === lineUserId && r[3] === true);
    if (staffDup) {
      return { ok: false, error: 'already_paired_as_staff' };
    }

    const existing = getVendorPairedInfo_(lineUserId);
    if (existing.paired) return { ok: false, error: 'already_paired', vendor_id: existing.vendor_id };

    const pcSheet = ss.getSheetByName('Vendor_Pairing_Codes');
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
    const vendorId = row[1];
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

    // OK
    ss.getSheetByName('Vendor_User_Map').appendRow([lineUserId, vendorId, formatISOBangkok(now), true]);
    pcSheet.getRange(rowIdx + 1, 5).setValue('used');
    pcSheet.getRange(rowIdx + 1, 6).setValue(formatISOBangkok(now));
    pcSheet.getRange(rowIdx + 1, 7).setValue(lineUserId);

    const info = getVendorPairedInfo_(lineUserId);

    try {
      pushText(lineUserId, `จับคู่บัญชีสำเร็จ ลูกค้า OEM ${info.name} — เริ่มดู job ที่จ้างผลิตได้`);
    } catch (e) {
      logWarn('redeemVendorPairingCode_push_failed', e.message);
    }

    logInfo('redeemVendorPairingCode', `lineUserId=${lineUserId} vendor=${vendorId}`);
    return { ok: true, vendor_id: vendorId, name: info.name };
  } catch (e) {
    logError('redeemVendorPairingCode', e.message, payload);
    return { ok: false, error: e.message };
  }
}

function expireVendorPairingCodes() {
  try {
    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const pcSheet = ss.getSheetByName('Vendor_Pairing_Codes');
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

    logInfo('expireVendorPairingCodes', `expired ${expired}`);
    return { ok: true, expired };
  } catch (e) {
    logError('expireVendorPairingCodes', e.message);
    return { ok: false, error: e.message };
  }
}

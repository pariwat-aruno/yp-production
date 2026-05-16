/**
 * CrossApp.gs — Integration กับ RD App + Stock App
 *
 * 2 patterns:
 *   1) READ — cross-Sheet read (เร็ว · ตรง)
 *   2) WRITE to Stock — HTTP POST ไป Stock App Web App (มี API key)
 *
 * RD App: read only
 * Stock App: read (Sheet) + write (HTTP)
 */

// ========== RD App reader (Sheet) ==========

/**
 * ดึง recipe จาก RD App
 * @returns { ok, recipe: { recipe_id, name, materials: [{material_id, qty_per_unit, unit}], yield_expected } }
 */
function getRecipeFromRD(recipeId) {
  try {
    const rdSheetId = PropertiesService.getScriptProperties().getProperty('RD_SHEET_ID');
    if (!rdSheetId) return { ok: false, error: 'RD_SHEET_ID not set' };

    const ss = SpreadsheetApp.openById(rdSheetId);

    // หา Sheet ของ recipe — สมมุติ schema:
    // - Sheet "Recipes": recipe_id, name, yield_expected, is_active
    // - Sheet "Recipe_Materials": recipe_id, material_id, qty_per_unit, unit
    const recipesSh = ss.getSheetByName('Recipes');
    const matsSh = ss.getSheetByName('Recipe_Materials');
    if (!recipesSh || !matsSh) {
      return { ok: false, error: 'RD App sheets not found (Recipes / Recipe_Materials)' };
    }

    const recipes = recipesSh.getDataRange().getValues();
    const recipeRow = recipes.slice(1).find(r => r[0] === recipeId);
    if (!recipeRow) return { ok: false, error: 'recipe_not_found' };

    const mats = matsSh.getDataRange().getValues();
    const materials = mats.slice(1)
      .filter(r => r[0] === recipeId)
      .map(r => ({
        material_id: r[1],
        qty_per_unit: parseFloat(r[2]) || 0,
        unit: r[3] || '',
      }));

    return {
      ok: true,
      recipe: {
        recipe_id: recipeRow[0],
        name: recipeRow[1],
        yield_expected: parseFloat(recipeRow[2]) || 100,
        materials: materials,
      },
    };
  } catch (e) {
    logError('getRecipeFromRD', e.message, { recipeId });
    return { ok: false, error: e.message };
  }
}

// ========== Stock App reader (Sheet) ==========

/**
 * ดึง lots ของหลายๆ material (batch)
 * @returns { material_id: [{lot_id, lot_no, qty_remaining, qty_reserved, supplier, expire_date}] }
 */
function getLotsForMaterials(materialIds) {
  try {
    const stockSheetId = PropertiesService.getScriptProperties().getProperty('STOCK_SHEET_ID');
    if (!stockSheetId) return { ok: false, error: 'STOCK_SHEET_ID not set' };

    const ss = SpreadsheetApp.openById(stockSheetId);
    const lotsSh = ss.getSheetByName('Inventory_Lots');
    const resSh = ss.getSheetByName('Lot_Reservations');

    if (!lotsSh) return { ok: false, error: 'Stock Inventory_Lots not found' };

    const lots = lotsSh.getDataRange().getValues();
    const reservations = resSh ? resSh.getDataRange().getValues() : [];

    // คำนวณ qty_reserved per lot
    const reservedByLot = {};
    reservations.slice(1).forEach(r => {
      if (r[5] === 'active') {  // status = active
        const lotId = r[1];
        reservedByLot[lotId] = (reservedByLot[lotId] || 0) + (parseFloat(r[2]) || 0);
      }
    });

    const result = {};
    materialIds.forEach(mid => { result[mid] = []; });

    for (let i = 1; i < lots.length; i++) {
      const l = lots[i];
      if (materialIds.indexOf(l[1]) === -1) continue;  // ไม่ใช่ material ที่ต้องการ
      if (l[9] !== true) continue;  // inactive lot
      const qtyRemaining = parseFloat(l[4]) || 0;
      if (qtyRemaining <= 0) continue;

      const qtyReserved = reservedByLot[l[0]] || 0;
      const qtyAvailable = qtyRemaining - qtyReserved;
      if (qtyAvailable <= 0) continue;

      result[l[1]].push({
        lot_id: l[0],
        lot_no: l[2],
        qty_remaining: qtyRemaining,
        qty_reserved: qtyReserved,
        qty_available: qtyAvailable,
        supplier: l[5],
        received_at: l[6],
        expire_date: l[7],
      });
    }

    // sort by expire_date ASC (FIFO) ต่อ material
    Object.keys(result).forEach(mid => {
      result[mid].sort((a, b) => new Date(a.expire_date) - new Date(b.expire_date));
    });

    return { ok: true, lots: result };
  } catch (e) {
    logError('getLotsForMaterials', e.message, { materialIds });
    return { ok: false, error: e.message };
  }
}

/**
 * ดึงรายการสารจาก Stock App (filter type=raw_material default)
 */
function getStockMaterials(typeFilter) {
  try {
    const stockSheetId = PropertiesService.getScriptProperties().getProperty('STOCK_SHEET_ID');
    if (!stockSheetId) return { ok: false, error: 'STOCK_SHEET_ID not set' };

    typeFilter = typeFilter || 'raw_material';

    const ss = SpreadsheetApp.openById(stockSheetId);
    const sh = ss.getSheetByName('Materials');
    if (!sh) return { ok: false, error: 'Stock Materials not found' };

    const data = sh.getDataRange().getValues();
    const headers = data[0];
    const typeColIdx = headers.indexOf('type');

    const materials = data.slice(1)
      .filter(r => r[4] === true)  // is_active
      .filter(r => {
        if (typeColIdx === -1) return typeFilter === 'raw_material';  // default ถ้าไม่มี column type
        return r[typeColIdx] === typeFilter;
      })
      .map(r => ({
        material_id: r[0],
        name: r[1],
        unit: r[2],
        min_stock: parseFloat(r[3]) || 0,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'th'));

    return { ok: true, materials };
  } catch (e) {
    logError('getStockMaterials', e.message);
    return { ok: false, error: e.message };
  }
}

/**
 * ดึงรายการสารผลิตเสร็จ (finished_bulk) สำหรับ create-job
 */
function getFinishedMaterials(payload) {
  return getStockMaterials('finished_bulk');
}

// ========== Stock App writer (HTTP client) ==========

/**
 * Call Stock App endpoint via HTTP POST
 *
 * Stock App ตรวจ payload._apiKey (ดู ProductionApi.gs verifyApiKey_)
 * - retry 3 ครั้ง exponential (1s, 2s, 4s)
 * - follow 302 (UrlFetchApp ตอบ Web App)
 * @returns response object
 */
function callStock_(action, extraPayload) {
  const stockUrl = PropertiesService.getScriptProperties().getProperty('STOCK_API_URL');
  const apiKey = PropertiesService.getScriptProperties().getProperty('STOCK_API_KEY');

  if (!stockUrl) throw new Error('STOCK_API_URL not set');
  if (!apiKey) throw new Error('STOCK_API_KEY not set');

  // Stock App router (WebApp.gs) อ่าน body.payload แล้วส่งให้ handler
  // handler (ProductionApi.gs) ตรวจ payload._apiKey
  const body = {
    action: action,
    payload: Object.assign({}, extraPayload, { _apiKey: apiKey }),
  };

  const options = {
    method: 'post',
    contentType: 'application/json',
    headers: { 'X-API-KEY': apiKey },  // header สำรอง (จริงๆ Stock ใช้ payload._apiKey)
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
    followRedirects: true,
  };

  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = UrlFetchApp.fetch(stockUrl, options);
      const code = res.getResponseCode();
      if (code === 200) {
        const text = res.getContentText();
        try {
          const parsed = JSON.parse(text);
          if (parsed.ok) {
            logInfo('callStock_', `action=${action} ok`);
          } else {
            logWarn('callStock_', `action=${action} error=${parsed.error}`, extraPayload);
          }
          return parsed;
        } catch (e) {
          return { ok: false, error: 'parse_failed', raw: text.slice(0, 200) };
        }
      }
      lastErr = `HTTP ${code}`;
    } catch (e) {
      lastErr = e.message;
    }
    if (attempt < 3) {
      Utilities.sleep(1000 * Math.pow(2, attempt - 1));
    }
  }

  logError('callStock_', `action=${action} failed after 3 retries: ${lastErr}`, extraPayload);
  return { ok: false, error: lastErr };
}

function callStockReserveLot(lotId, qty, jobId, jobMaterialId) {
  return callStock_('reserveLot', {
    lot_id: lotId,
    qty: qty,
    job_id: jobId,
    job_material_id: jobMaterialId || '',
  });
}

function callStockReleaseLot(reservationId) {
  return callStock_('releaseLot', { reservation_id: reservationId });
}

/**
 * Stock issueMaterialFromJob รับ reservation_id (ไม่ใช่ job_material_id)
 * Caller ต้อง lookup reservation_id จาก Job_Materials ก่อน
 */
function callStockIssueMaterialFromJob(reservationId, actorLineUserId) {
  return callStock_('issueMaterialFromJob', {
    reservation_id: reservationId,
    actor_line_user_id: actorLineUserId || '',
  });
}

/**
 * @param lotNo — ของ finished_bulk lot ใหม่ (Production App gen)
 * @param oemJobId — null/empty ถ้า in-house, ใส่ job_id ถ้า OEM
 */
function callStockReceiveFinishedFromJob(jobId, materialId, qty, lotNo, oemJobId, actorLineUserId, expireDate) {
  return callStock_('receiveFinishedFromJob', {
    job_id: jobId,
    material_id: materialId,
    qty: qty,
    lot_no: lotNo,
    oem_job_id: oemJobId || '',
    actor_line_user_id: actorLineUserId || '',
    expire_date: expireDate || '',
  });
}

function callStockIssueFinishedToOEM(jobId, actorLineUserId) {
  return callStock_('issueFinishedToOEM', {
    job_id: jobId,
    actor_line_user_id: actorLineUserId || '',
  });
}

/**
 * สร้าง Material type=finished_bulk ใน Stock App (ใช้ตอน PM สร้างสูตรใหม่)
 */
function callStockCreateFinishedMaterial(name, unit, note) {
  return callStock_('createFinishedMaterial', {
    name: name,
    unit: unit,
    note: note || '',
  });
}

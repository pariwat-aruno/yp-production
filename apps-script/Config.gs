/**
 * Config.gs — อ่านค่าตั้งระบบ
 *
 * Usage:
 *   const cfg = getConfig();              // full object
 *   const val = getConfig('alert_hour');  // single key
 *   const v   = getConfig('xxx', '8');    // single key + default
 */

const CONFIG_CACHE_KEY = 'yp_production_config_v1';
const CONFIG_CACHE_TTL = 300; // 5 นาที

function getConfig(key, defaultValue) {
  const cfg = buildConfigObject_();

  if (arguments.length === 0) {
    return cfg;
  }

  const val = cfg[key];
  if (val == null || val === '') {
    return (arguments.length >= 2) ? defaultValue : undefined;
  }
  return val;
}

function buildConfigObject_() {
  const props = PropertiesService.getScriptProperties();
  const cfg = {};

  const propKeys = [
    'SHEET_ID',
    'DRIVE_FOLDER_ID',
    'STOCK_SHEET_ID',
    'RD_SHEET_ID',
    'STOCK_API_URL',
    'STOCK_API_KEY',
    'LINE_CHANNEL_ACCESS_TOKEN',
    'LINE_CHANNEL_SECRET',
    'LIFF_ID_MYID',
    'LIFF_ID_PAIR_STAFF',
    'LIFF_ID_MY_JOBS',
    'LIFF_ID_JOB_DETAIL',
    'LIFF_ID_CREATE_JOB',
    'LIFF_ID_FINALIZE',
    'LIFF_ID_OWNER_ADMIN',
    'LIFF_ID_OEM_TRACKING',
    'BRAND_NAME',
  ];
  propKeys.forEach(k => {
    const v = props.getProperty(k);
    if (v) cfg[k] = v;
  });

  if (!cfg.SHEET_ID) {
    throw new Error('missing required Script Property: SHEET_ID');
  }

  // Sheet Config
  Object.assign(cfg, readSheetConfig_(cfg.SHEET_ID));

  // owner_line_user_ids
  let ownerIds = [];
  if (cfg.owner_line_user_ids) {
    ownerIds = String(cfg.owner_line_user_ids)
      .split(',')
      .map(s => s.trim())
      .filter(s => s.length > 0);
  }
  cfg.OWNER_LINE_USER_IDS = ownerIds;

  return cfg;
}

function isOwner(lineUserId) {
  if (!lineUserId) return false;
  try {
    const cfg = getConfig();
    return cfg.OWNER_LINE_USER_IDS && cfg.OWNER_LINE_USER_IDS.indexOf(lineUserId) >= 0;
  } catch (e) {
    return false;
  }
}

/**
 * เช็คว่า lineUserId เป็น PM หรือ Owner
 */
function isPM(lineUserId) {
  if (!lineUserId) return false;
  if (isOwner(lineUserId)) return true;
  const info = getPairedInfo_(lineUserId);
  return info.paired && info.is_active && (info.role === 'pm' || info.role === 'owner');
}

/**
 * เช็คว่า lineUserId เป็น Staff/QA/PM/Owner (paired แล้ว)
 */
function isPairedStaff(lineUserId) {
  if (!lineUserId) return false;
  const info = getPairedInfo_(lineUserId);
  return info.paired && info.is_active &&
         ['staff', 'qa', 'pm', 'owner'].indexOf(info.role) >= 0;
}

/**
 * เช็คว่า lineUserId เป็น QA หรือ Owner
 */
function isQA(lineUserId) {
  if (!lineUserId) return false;
  if (isOwner(lineUserId)) return true;
  const info = getPairedInfo_(lineUserId);
  return info.paired && info.is_active && (info.role === 'qa' || info.role === 'owner');
}

function pushToAllOwners(messages) {
  try {
    const cfg = getConfig();
    if (!cfg.OWNER_LINE_USER_IDS || cfg.OWNER_LINE_USER_IDS.length === 0) {
      logWarn('pushToAllOwners', 'no owners configured');
      return;
    }
    cfg.OWNER_LINE_USER_IDS.forEach(uid => {
      try {
        pushMessage(uid, messages);
      } catch (e) {
        logError('pushToAllOwners', `failed for ${uid}: ${e.message}`);
      }
    });
  } catch (e) {
    logError('pushToAllOwners', e.message);
  }
}

function readSheetConfig_(sheetId) {
  const cache = CacheService.getScriptCache();
  const cached = cache.get(CONFIG_CACHE_KEY);
  if (cached) {
    try { return JSON.parse(cached); } catch (e) {}
  }

  const sh = SpreadsheetApp.openById(sheetId).getSheetByName('Config');
  if (!sh) return {};

  const last = sh.getLastRow();
  const result = {};
  if (last >= 2) {
    const data = sh.getRange(2, 1, last - 1, 2).getValues();
    data.forEach(row => {
      const k = row[0];
      let v = row[1];
      if (!k) return;
      if (v instanceof Date) {
        v = Utilities.formatDate(v, 'Asia/Bangkok', 'HH:mm');
      }
      result[k] = v;
    });
  }

  cache.put(CONFIG_CACHE_KEY, JSON.stringify(result), CONFIG_CACHE_TTL);
  return result;
}

function clearConfigCache() {
  CacheService.getScriptCache().remove(CONFIG_CACHE_KEY);
  return 'config cache cleared';
}

/**
 * Setup.gs — สร้าง Sheet schema + seed Config + Drive + Script Properties
 *
 * รันลำดับนี้ครั้งแรก:
 *   1) ใส่ SHEET_ID + DRIVE_FOLDER_ID + STOCK_SHEET_ID + RD_SHEET_ID + STOCK_API_URL + STOCK_API_KEY
 *      ใน Script Properties (manual ผ่าน UI)
 *   2) setupDatabase()      → สร้าง 15 sheets + headers
 *   3) seedConfig()         → ค่า default ใน Sheet Config
 *   4) setupDrive()         → set permission anyone-with-link
 *   5) setupProperties()    → print รายการ Properties ที่ต้องมี
 *   6) setupAllTriggers()   → ตั้ง daily triggers
 *
 * Secret (ACCESS_TOKEN, SECRET, STOCK_API_KEY) ใส่ผ่าน UI manual
 * ทุก function idempotent
 */

// ========== SCHEMA (ตรงกับ CONTEXT.md § 4) ==========

const SHEET_HEADERS = {
  // === Staff pairing pattern ===
  'Employees': [
    'emp_code', 'name', 'role',
    'is_active', 'created_at', 'created_by',
  ],
  'User_Map': [
    'line_user_id', 'emp_code', 'paired_at', 'is_active',
  ],
  'Pairing_Codes': [
    'code', 'emp_code', 'created_at', 'expires_at',
    'status', 'redeemed_at', 'redeemed_by_line_user_id', 'failed_attempts',
  ],

  // === OEM vendor pairing (parallel track) ===
  'OEM_Vendors': [
    'vendor_id', 'name', 'contact_person', 'phone',
    'note', 'is_active', 'created_at', 'created_by',
  ],
  'Vendor_User_Map': [
    'line_user_id', 'vendor_id', 'paired_at', 'is_active',
  ],
  'Vendor_Pairing_Codes': [
    'code', 'vendor_id', 'created_at', 'expires_at',
    'status', 'redeemed_at', 'redeemed_by_line_user_id', 'failed_attempts',
  ],

  // === Job Orders (core entities) ===
  'Job_Orders': [
    'job_id', 'vendor_type', 'oem_vendor_id',
    'finished_material_id', 'recipe_id',
    'qty_planned', 'qty_actual', 'yield_pct', 'unit',
    'source', 'status',
    'created_by', 'created_at',
    'approved_by', 'approved_at',
    'assigned_to_emp_code',
    'started_at', 'completed_at', 'finalized_at',
    'cost_total', 'note',
  ],
  'Job_Materials': [
    'job_material_id', 'job_id', 'material_id',
    'qty_planned', 'qty_actual',
    'lot_id', 'reservation_id',
    'status', 'created_at',
  ],
  'Job_QC_Photos': [
    'qc_id', 'job_id', 'taken_by_line_user_id',
    'photo_url', 'stage', 'note', 'taken_at',
  ],
  'Job_Notes': [
    'note_id', 'job_id', 'type',
    'reported_by_line_user_id', 'note',
    'status', 'decided_by_line_user_id', 'decided_at',
    'created_at',
  ],

  // === OEM customer interaction ===
  'OEM_Status_Updates': [
    'update_id', 'job_id', 'vendor_id',
    'status', 'note', 'receipt_url',
    'updated_by_line_user_id', 'created_at',
  ],

  // === Approval / audit / logs / config ===
  'Pending_Changes': [
    'pending_id', 'type', 'payload_json',
    'proposed_by_line_user_id', 'proposed_at',
    'status', 'decided_by_line_user_id', 'decided_at', 'decision_note',
  ],
  'Audit_Log': [
    'timestamp', 'line_user_id', 'emp_code_or_vendor_id',
    'action', 'payload_summary', 'result',
  ],
  'Logs': ['timestamp', 'level', 'function', 'message', 'payload'],
  'Config': ['key', 'value', 'note'],
};

const CONFIG_DEFAULTS = [
  { key: 'owner_line_user_ids', value: '', note: 'LINE userId เจ้าของ (comma-separated)' },
  { key: 'alert_hour', value: '8', note: 'เวลา alert (24-hour)' },
  { key: 'summary_hour', value: '18', note: 'เวลาส่ง summary' },
  { key: 'alert_stale_job_days', value: '7', note: 'job ค้างกี่วัน → alert' },
  { key: 'alert_low_yield_pct', value: '95', note: 'yield ต่ำกว่า % → alert' },
  { key: 'alert_slow_oem_days', value: '7', note: 'OEM ไม่อัปเดตกี่วัน → alert' },
  { key: 'pairing_code_ttl_hours', value: '24', note: 'TTL ของรหัสจับคู่' },
  { key: 'pairing_max_failed_attempts', value: '5', note: 'รหัสผิดกี่ครั้ง → block' },
  { key: 'brand_name', value: 'YP Production', note: 'ชื่อโรงงาน' },
];

const DRIVE_SUBFOLDERS = ['qc', 'oem-receipt'];

const NON_SECRET_PROPS = [
  'SHEET_ID',
  'DRIVE_FOLDER_ID',
  'STOCK_SHEET_ID',          // อ่าน Stock App cross-Sheet
  'RD_SHEET_ID',             // อ่าน RD App cross-Sheet
  'STOCK_API_URL',           // เขียน Stock App ผ่าน HTTP
  'LIFF_ID_MYID',
  'LIFF_ID_PAIR_STAFF',
  'LIFF_ID_PAIR_VENDOR',
  'LIFF_ID_MY_JOBS',
  'LIFF_ID_JOB_DETAIL',
  'LIFF_ID_CREATE_JOB',
  'LIFF_ID_FINALIZE',
  'LIFF_ID_OWNER_ADMIN',
  'LIFF_ID_VENDOR_JOBS',
  'BRAND_NAME',
];

const SECRET_PROPS = [
  'LINE_CHANNEL_ACCESS_TOKEN',
  'LINE_CHANNEL_SECRET',
  'STOCK_API_KEY',           // X-API-KEY ส่งไป Stock App
];

// ========== SETUP FUNCTIONS ==========

function setupDatabase() {
  const sheetId = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!sheetId) {
    throw new Error('ยังไม่ตั้ง SHEET_ID — ไป Project Settings → Script Properties');
  }

  const ss = SpreadsheetApp.openById(sheetId);
  const existing = ss.getSheets().map(s => s.getName());

  let created = 0;
  let skipped = 0;

  Object.keys(SHEET_HEADERS).forEach(tabName => {
    let sheet;
    if (existing.indexOf(tabName) === -1) {
      sheet = ss.insertSheet(tabName);
      created++;
    } else {
      sheet = ss.getSheetByName(tabName);
      skipped++;
    }
    const headers = SHEET_HEADERS[tabName];
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  });

  // ลบ Sheet1 default
  const defaultSheet = ss.getSheetByName('Sheet1');
  if (defaultSheet && Object.keys(SHEET_HEADERS).indexOf('Sheet1') === -1) {
    ss.deleteSheet(defaultSheet);
  }

  const msg = `setupDatabase สำเร็จ — ${created} sheets ใหม่ · ${skipped} skip (มีอยู่แล้ว)`;
  Logger.log(msg);
  return msg;
}

function seedConfig() {
  const sheetId = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  const ss = SpreadsheetApp.openById(sheetId);
  const configSheet = ss.getSheetByName('Config');
  if (!configSheet) throw new Error('รัน setupDatabase ก่อน');

  const data = configSheet.getDataRange().getValues();
  const existingKeys = data.slice(1).map(r => r[0]);

  let added = 0;
  CONFIG_DEFAULTS.forEach(item => {
    if (existingKeys.indexOf(item.key) === -1) {
      configSheet.appendRow([item.key, item.value, item.note]);
      added++;
    }
  });

  return `seedConfig สำเร็จ — เพิ่ม ${added} keys ใหม่`;
}

function setupDrive() {
  const folderId = PropertiesService.getScriptProperties().getProperty('DRIVE_FOLDER_ID');
  if (!folderId) throw new Error('ยังไม่ตั้ง DRIVE_FOLDER_ID');

  const folder = DriveApp.getFolderById(folderId);
  folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

  return `setupDrive สำเร็จ — "${folder.getName()}" set anyone-with-link`;
}

function setupProperties() {
  const props = PropertiesService.getScriptProperties();
  const existing = props.getProperties();

  let report = '=== Script Properties ===\n\n';
  report += '--- NON-SECRET ---\n';
  NON_SECRET_PROPS.forEach(key => {
    const has = existing.hasOwnProperty(key) && existing[key];
    report += `  ${has ? '✓' : '✗'} ${key}${has ? ' = ' + existing[key] : ' (ยังไม่ตั้ง)'}\n`;
  });

  report += '\n--- SECRET (UI manual) ---\n';
  SECRET_PROPS.forEach(key => {
    const has = existing.hasOwnProperty(key) && existing[key];
    report += `  ${has ? '✓' : '✗'} ${key}${has ? ' (ตั้งแล้ว)' : ' (ยังไม่ตั้ง)'}\n`;
  });

  report += '\nวิธีใส่: Apps Script editor → Project Settings → Script Properties → Add';
  Logger.log(report);
  return report;
}

function setupAll() {
  const results = [];
  results.push(setupDatabase());
  results.push(seedConfig());
  results.push(setupDrive());
  results.push(setupProperties());
  const summary = results.join('\n\n');
  Logger.log(summary);
  return summary;
}

/**
 * Bootstrap owner คนแรก (รันครั้งเดียวตอน setup)
 *
 * อ่านจาก Script Properties:
 *   BOOTSTRAP_OWNER_USERID = LINE userId ของเจ้าของ (พิมพ์ "id" ใน LINE chat เพื่อดู)
 *   BOOTSTRAP_OWNER_NAME   = ชื่อ (default: "เจ้าของ")
 *
 * จะทำ:
 *   1. insert Employees (EMP-0001, name, owner, active)
 *   2. insert User_Map (lineUserId ↔ EMP-0001)
 *   3. update Config.owner_line_user_ids = lineUserId
 *
 * หลังรัน: ลบ BOOTSTRAP_OWNER_USERID + BOOTSTRAP_OWNER_NAME ออก
 */
function bootstrapOwnerFromProps() {
  const props = PropertiesService.getScriptProperties();
  const userId = props.getProperty('BOOTSTRAP_OWNER_USERID');
  const name = props.getProperty('BOOTSTRAP_OWNER_NAME') || 'เจ้าของ';

  if (!userId) {
    throw new Error('ยังไม่ตั้ง BOOTSTRAP_OWNER_USERID — ใส่ใน Script Properties ก่อน');
  }
  if (!/^U[a-f0-9]{32}$/i.test(userId)) {
    throw new Error('BOOTSTRAP_OWNER_USERID format ไม่ถูก — ต้องเป็น U + 32 hex chars');
  }

  const ss = SpreadsheetApp.openById(props.getProperty('SHEET_ID'));
  const empSheet = ss.getSheetByName('Employees');
  const umSheet = ss.getSheetByName('User_Map');
  const configSheet = ss.getSheetByName('Config');

  if (!empSheet || !umSheet || !configSheet) {
    throw new Error('Sheet ยังไม่ครบ — รัน setupDatabase ก่อน');
  }

  // idempotent — ถ้ามี owner อยู่แล้ว skip
  const empData = empSheet.getDataRange().getValues();
  const existingOwner = empData.slice(1).find(r => r[2] === 'owner' && r[3] === true);
  if (existingOwner) {
    return `เจ้าของมีอยู่แล้ว: ${existingOwner[0]} ${existingOwner[1]} — bootstrap skipped`;
  }

  const umData = umSheet.getDataRange().getValues();
  const alreadyPaired = umData.slice(1).find(r => r[0] === userId && r[3] === true);
  if (alreadyPaired) {
    throw new Error(`userId นี้ paired กับ ${alreadyPaired[1]} อยู่แล้ว`);
  }

  const now = formatISOBangkok(new Date());

  // 1. Employees
  empSheet.appendRow(['EMP-0001', name, 'owner', true, now, 'bootstrap']);

  // 2. User_Map
  umSheet.appendRow([userId, 'EMP-0001', now, true]);

  // 3. Config.owner_line_user_ids
  const configData = configSheet.getDataRange().getValues();
  let configRowIdx = -1;
  for (let i = 1; i < configData.length; i++) {
    if (configData[i][0] === 'owner_line_user_ids') {
      configRowIdx = i;
      break;
    }
  }
  if (configRowIdx === -1) {
    configSheet.appendRow(['owner_line_user_ids', userId, 'LINE userId ของเจ้าของ (comma-separated)']);
  } else {
    configSheet.getRange(configRowIdx + 1, 2).setValue(userId);
  }

  try { clearConfigCache(); } catch (e) {}

  const msg = [
    `bootstrapOwnerFromProps สำเร็จ`,
    `  Employees: EMP-0001 · ${name} · owner · active`,
    `  User_Map: ${userId} ↔ EMP-0001`,
    `  Config.owner_line_user_ids: ${userId}`,
    ``,
    `ขั้นถัดไป: ลบ BOOTSTRAP_OWNER_USERID + BOOTSTRAP_OWNER_NAME จาก Script Properties`,
  ].join('\n');
  Logger.log(msg);
  return msg;
}

/**
 * สร้าง 9 LIFF apps อัตโนมัติผ่าน LINE LIFF API
 *
 * อ่าน LINE_CHANNEL_ACCESS_TOKEN จาก Script Properties
 * POST https://api.line.me/liff/v1/apps × 9
 * เซ็ต LIFF_ID_* ใน Script Properties
 * Logger.log: JS snippet ให้ copy ไปใส่ config.js
 *
 * idempotent: ถ้า LIFF_ID_* มีแล้ว → skip
 *
 * Endpoint URL ใช้ GitHub Pages: https://pariwat-aruno.github.io/yp-production/<page>.html
 */
function createLiffApps() {
  const props = PropertiesService.getScriptProperties();
  const token = props.getProperty('LINE_CHANNEL_ACCESS_TOKEN');
  if (!token) throw new Error('LINE_CHANNEL_ACCESS_TOKEN ยังไม่ตั้ง');

  const baseUrl = 'https://pariwat-aruno.github.io/yp-production';
  const apps = [
    { key: 'LIFF_ID_MYID',         page: 'myid.html',        size: 'compact', name: 'YP - My ID' },
    { key: 'LIFF_ID_PAIR_STAFF',   page: 'pair-staff.html',  size: 'tall',    name: 'YP - Pair Staff' },
    { key: 'LIFF_ID_PAIR_VENDOR',  page: 'pair-vendor.html', size: 'tall',    name: 'YP - Pair Vendor' },
    { key: 'LIFF_ID_MY_JOBS',      page: 'my-jobs.html',     size: 'tall',    name: 'YP - My Jobs' },
    { key: 'LIFF_ID_JOB_DETAIL',   page: 'job-detail.html',  size: 'full',    name: 'YP - Job Detail' },
    { key: 'LIFF_ID_CREATE_JOB',   page: 'create-job.html',  size: 'full',    name: 'YP - Create Job' },
    { key: 'LIFF_ID_FINALIZE',     page: 'finalize.html',    size: 'full',    name: 'YP - Finalize' },
    { key: 'LIFF_ID_OWNER_ADMIN',  page: 'owner-admin.html', size: 'full',    name: 'YP - Owner Admin' },
    { key: 'LIFF_ID_VENDOR_JOBS',  page: 'vendor-jobs.html', size: 'tall',    name: 'YP - Vendor Jobs' },
  ];

  const out = [];
  const liffIds = {};

  apps.forEach(app => {
    const existing = props.getProperty(app.key);
    if (existing) {
      out.push(`✓ ${app.key} = ${existing} (existing)`);
      liffIds[app.key] = existing;
      return;
    }

    const body = {
      view: { type: app.size, url: `${baseUrl}/${app.page}` },
      description: app.name,
      features: { ble: false, qrCode: false },
      scope: ['profile', 'openid'],
      botPrompt: 'none',
    };

    const res = UrlFetchApp.fetch('https://api.line.me/liff/v1/apps', {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + token },
      payload: JSON.stringify(body),
      muteHttpExceptions: true,
    });

    const code = res.getResponseCode();
    const text = res.getContentText();
    if (code !== 200 && code !== 201) {
      out.push(`✗ ${app.key}: HTTP ${code} ${text}`);
      return;
    }

    const parsed = JSON.parse(text);
    const liffId = parsed.liffId;
    props.setProperty(app.key, liffId);
    liffIds[app.key] = liffId;
    out.push(`+ ${app.key} = ${liffId} (created: ${app.page})`);
  });

  // print JS snippet ให้ copy ไปใส่ config.js
  out.push('');
  out.push('=== Copy ลงใน liff/js/config.js ===');
  Object.keys(liffIds).forEach(k => {
    const pad = k + ':' + ' '.repeat(Math.max(0, 22 - k.length));
    out.push(`  ${pad} '${liffIds[k]}',`);
  });

  const msg = out.join('\n');
  Logger.log(msg);
  return msg;
}

/**
 * เซ็ต 9 LIFF_ID_* ใน Script Properties (จากค่าที่สร้างใน LINE Console)
 * รันครั้งเดียว
 */
function setupLiffIds() {
  PropertiesService.getScriptProperties().setProperties({
    'LIFF_ID_MYID':         '2010105875-pRziYwQe',
    'LIFF_ID_PAIR_STAFF':   '2010105875-6ZMcLd9m',
    'LIFF_ID_PAIR_VENDOR':  '2010105875-JNUtv3AT',
    'LIFF_ID_MY_JOBS':      '2010105875-2YxJb93z',
    'LIFF_ID_JOB_DETAIL':   '2010105875-G7UkNB0w',
    'LIFF_ID_CREATE_JOB':   '2010105875-36nQmixM',
    'LIFF_ID_FINALIZE':     '2010105875-Do89axus',
    'LIFF_ID_OWNER_ADMIN':  '2010105875-XrO6M2Dv',
    'LIFF_ID_VENDOR_JOBS':  '2010105875-nSZaKcAO',
  });
  return 'setupLiffIds สำเร็จ — 9 LIFF_IDs set';
}

/**
 * Helper สำหรับตั้ง integration properties ครบรอบเดียว (Stock + LINE)
 *
 * วิธีใช้: ใส่ค่าใน Script Properties manual แล้วลบ template นี้ทิ้ง
 * (ห้าม hardcode secret credentials ใน .gs ที่ commit ลง git)
 *
 * Properties ที่ต้องตั้ง:
 *   - STOCK_SHEET_ID (Stock App's Google Sheet ID)
 *   - STOCK_API_URL  (Stock App's Web App URL — /macros/s/.../exec)
 *   - STOCK_API_KEY  (sync กับ Stock App's Script Properties)
 *   - LINE_CHANNEL_ACCESS_TOKEN
 *   - LINE_CHANNEL_SECRET
 */
function setupCredentialsTemplate() {
  throw new Error(
    'ใส่ Script Properties manual ผ่าน UI:\n' +
    '  Project Settings > Script Properties > Add\n' +
    'Keys: STOCK_SHEET_ID, STOCK_API_URL, STOCK_API_KEY,\n' +
    '      LINE_CHANNEL_ACCESS_TOKEN, LINE_CHANNEL_SECRET'
  );
}

/**
 * Integration tests — รันใน Apps Script editor หลัง bootstrap owner + setupStockAndLine
 * ทดสอบ:
 *   1) Owner pairing OK (อ่านจาก Config/User_Map)
 *   2) Stock cross-Sheet read (getStockMaterials)
 *   3) Stock cross-app HTTP (reserve+release ผ่าน X-API-KEY)
 *   4) Audit log + Logs sheet เขียนได้
 */
function runIntegrationTests() {
  const props = PropertiesService.getScriptProperties();
  const out = [];

  // ---- Setup check ----
  ['SHEET_ID', 'STOCK_SHEET_ID', 'STOCK_API_URL', 'STOCK_API_KEY', 'LINE_CHANNEL_ACCESS_TOKEN'].forEach(k => {
    const v = props.getProperty(k);
    out.push(`${v ? '✓' : '✗'} ${k} ${v ? '' : '(MISSING)'}`);
  });
  out.push('');

  // ---- Test 1: Owner getMe ----
  try {
    const ss = SpreadsheetApp.openById(props.getProperty('SHEET_ID'));
    const userMap = ss.getSheetByName('User_Map').getDataRange().getValues();
    const ownerRow = userMap.slice(1).find(r => r[1] === 'EMP-0001' && r[3] === true);
    if (!ownerRow) {
      out.push('✗ Test 1 (getMe): no owner in User_Map — รัน bootstrapOwnerFromProps ก่อน');
    } else {
      const ownerUid = ownerRow[0];
      const r = getMe({ lineUserId: ownerUid });
      if (r.ok && r.paired && r.is_owner) {
        out.push(`✓ Test 1 (getMe): owner ${r.name} (${r.emp_code}) role=${r.role}`);
      } else {
        out.push(`✗ Test 1 (getMe): ${JSON.stringify(r)}`);
      }
    }
  } catch (e) {
    out.push(`✗ Test 1 (getMe): ${e.message}`);
  }

  // ---- Test 2: Stock cross-Sheet read ----
  try {
    const r = getStockMaterials('raw_material');
    if (r.ok) {
      out.push(`✓ Test 2 (getStockMaterials): ${r.materials.length} raw materials`);
      if (r.materials.length > 0) {
        out.push(`  sample: ${r.materials[0].name} (${r.materials[0].material_id})`);
      }
    } else {
      out.push(`✗ Test 2 (getStockMaterials): ${r.error}`);
    }
  } catch (e) {
    out.push(`✗ Test 2 (getStockMaterials): ${e.message}`);
  }

  // ---- Test 3: Stock cross-app HTTP (reserve+release) ----
  // ต้องมี lot ที่มี qty_remaining > 0 ใน Stock App
  try {
    const stockSs = SpreadsheetApp.openById(props.getProperty('STOCK_SHEET_ID'));
    const lots = stockSs.getSheetByName('Inventory_Lots').getDataRange().getValues();
    const activeLot = lots.slice(1).find(r => r[9] === true && parseFloat(r[4]) > 0);
    if (!activeLot) {
      out.push('⚠ Test 3 (HTTP cross-app): ไม่มี lot active ใน Stock — skip');
    } else {
      const lotId = activeLot[0];
      const reserveR = callStockReserveLot(lotId, 0.001, 'TEST-INTEGRATION');
      if (!reserveR.ok) {
        out.push(`✗ Test 3a (reserveLot): ${reserveR.error}`);
      } else {
        out.push(`✓ Test 3a (reserveLot): ${reserveR.reservation_id} lot=${lotId}`);
        const releaseR = callStockReleaseLot(reserveR.reservation_id);
        if (releaseR.ok) {
          out.push(`✓ Test 3b (releaseLot): ${reserveR.reservation_id} released`);
        } else {
          out.push(`✗ Test 3b (releaseLot): ${releaseR.error}`);
        }
      }
    }
  } catch (e) {
    out.push(`✗ Test 3 (HTTP cross-app): ${e.message}`);
  }

  // ---- Test 4: Logs sheet ----
  try {
    logInfo('runIntegrationTests', 'test log entry');
    out.push('✓ Test 4 (Logs): write ok');
  } catch (e) {
    out.push(`✗ Test 4 (Logs): ${e.message}`);
  }

  const msg = out.join('\n');
  Logger.log(msg);
  return msg;
}

/**
 * Setup triggers สำหรับ pairing expire (Staff + Vendor)
 * idempotent — ลบของเก่าแล้วสร้างใหม่
 */
function setupPairingTriggers() {
  const handlers = ['expirePairingCodes', 'expireVendorPairingCodes'];
  ScriptApp.getProjectTriggers().forEach(t => {
    if (handlers.indexOf(t.getHandlerFunction()) >= 0) {
      ScriptApp.deleteTrigger(t);
    }
  });

  ScriptApp.newTrigger('expirePairingCodes').timeBased().everyDays(1).atHour(0).create();
  ScriptApp.newTrigger('expireVendorPairingCodes').timeBased().everyDays(1).atHour(0).create();

  return 'setupPairingTriggers สำเร็จ — 2 triggers (daily 00:00)';
}

/**
 * One-shot bootstrap: สร้าง Sheet + Drive folder + set Script Properties + setupAll
 *
 * รันครั้งเดียวจาก Apps Script editor (จะ pop-up ขอ permission Drive + Spreadsheet)
 * idempotent: ถ้า SHEET_ID/DRIVE_FOLDER_ID มีแล้ว → skip สร้างใหม่
 */
function bootstrapEverything() {
  const props = PropertiesService.getScriptProperties();
  const out = [];

  // 1. Spreadsheet
  let sheetId = props.getProperty('SHEET_ID');
  if (sheetId) {
    try {
      const existing = SpreadsheetApp.openById(sheetId);
      out.push(`SHEET_ID มีอยู่แล้ว: ${existing.getName()} (${sheetId})`);
    } catch (e) {
      out.push(`SHEET_ID เดิม invalid → สร้างใหม่`);
      sheetId = null;
    }
  }
  if (!sheetId) {
    const ss = SpreadsheetApp.create('YP Production DB');
    sheetId = ss.getId();
    props.setProperty('SHEET_ID', sheetId);
    out.push(`สร้าง Spreadsheet: "${ss.getName()}" id=${sheetId}`);
    out.push(`  URL: ${ss.getUrl()}`);
  }

  // 2. Drive folder
  let folderId = props.getProperty('DRIVE_FOLDER_ID');
  if (folderId) {
    try {
      const existing = DriveApp.getFolderById(folderId);
      out.push(`DRIVE_FOLDER_ID มีอยู่แล้ว: ${existing.getName()} (${folderId})`);
    } catch (e) {
      out.push(`DRIVE_FOLDER_ID เดิม invalid → สร้างใหม่`);
      folderId = null;
    }
  }
  if (!folderId) {
    const folder = DriveApp.createFolder('YP-Production');
    folderId = folder.getId();
    props.setProperty('DRIVE_FOLDER_ID', folderId);
    out.push(`สร้าง Drive folder: "${folder.getName()}" id=${folderId}`);
    out.push(`  URL: ${folder.getUrl()}`);
  }

  // 3. BRAND_NAME (default)
  if (!props.getProperty('BRAND_NAME')) {
    props.setProperty('BRAND_NAME', 'YP Production');
    out.push(`set BRAND_NAME = YP Production`);
  }

  // 4. setupDatabase + seedConfig + setupDrive
  out.push('');
  out.push('--- รัน setupAll ต่อ ---');
  out.push('');
  out.push(setupDatabase());
  out.push(seedConfig());
  out.push(setupDrive());
  out.push('');
  out.push('--- Script Properties สรุป ---');
  out.push(setupProperties());

  const msg = out.join('\n');
  Logger.log(msg);
  return msg;
}

/**
 * ตั้ง triggers ทั้งหมด (Pairing expire + Vendor expire + 4 Alerts)
 */
function setupAllTriggers() {
  // ลบ triggers เก่า
  const handlers = [
    'expirePairingCodes',
    'expireVendorPairingCodes',
    'runDailyAlerts',
    'runDailySummary',
    'runWeeklySummary',
  ];
  ScriptApp.getProjectTriggers().forEach(t => {
    if (handlers.indexOf(t.getHandlerFunction()) >= 0) {
      ScriptApp.deleteTrigger(t);
    }
  });

  // 1. Staff pairing expire — daily 00:00
  ScriptApp.newTrigger('expirePairingCodes').timeBased().everyDays(1).atHour(0).create();

  // 2. Vendor pairing expire — daily 00:00
  ScriptApp.newTrigger('expireVendorPairingCodes').timeBased().everyDays(1).atHour(0).create();

  // 3. Daily alerts (stale jobs + slow OEM) — 08:00
  const alertHour = parseInt(getConfig('alert_hour', '8'), 10);
  ScriptApp.newTrigger('runDailyAlerts').timeBased().everyDays(1).atHour(alertHour).create();

  // 4. Daily summary — 18:00
  const summaryHour = parseInt(getConfig('summary_hour', '18'), 10);
  ScriptApp.newTrigger('runDailySummary').timeBased().everyDays(1).atHour(summaryHour).create();

  // 5. Weekly summary — Sunday 18:00
  ScriptApp.newTrigger('runWeeklySummary')
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.SUNDAY)
    .atHour(summaryHour)
    .create();

  return `setupAllTriggers สำเร็จ — สร้าง 5 triggers (expire×2, alerts ${alertHour}:00, daily summary ${summaryHour}:00, weekly summary Sunday ${summaryHour}:00)`;
}

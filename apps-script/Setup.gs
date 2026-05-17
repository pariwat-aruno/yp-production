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

  // === OEM Vendors (master data — ไม่มี pair flow แล้ว) ===
  'OEM_Vendors': [
    'vendor_id', 'name', 'contact_person', 'phone',
    'note', 'is_active', 'created_at', 'created_by',
  ],

  // === Job Orders (core entities) ===
  'Job_Orders': [
    'job_id', 'vendor_type', 'oem_vendor_id',
    'finished_material_id', 'recipe_id',
    'qty_planned', 'qty_actual', 'yield_pct', 'unit',
    'source', 'status',
    'created_by', 'created_at',
    'approved_by', 'approved_at',
    'current_stage',           // ปัจจุบัน: weighing/mixing/.../ready_to_ship (station-based)
    'started_at', 'completed_at', 'finalized_at',
    'cost_total', 'note',
    // OEM tracking fields (PM แก้ได้)
    'due_date',
    'po_number',
    'customer_contact_person',
    'customer_phone',
  ],
  'Job_Materials': [
    'job_material_id', 'job_id', 'material_id',
    'qty_planned', 'qty_actual',
    'lot_id', 'reservation_id',
    'status', 'created_at',
  ],
  // 10 stages per job (auto-create ตอน createJob) — ดู docs/stage-workflow.md
  'Production_Stages': [
    'stage_id', 'job_id', 'stage_code', 'stage_order',
    'status',  // pending | in_progress | completed
    'started_at', 'completed_at',
    'photo_count', 'note',
    'rework_round',  // 0 = original, ++ ทุกครั้งที่ approveRework
  ],
  // รูปถ่ายต่อ stage (ทุก stage ต้อง ≥ 4 รูป)
  'Stage_Photos': [
    'photo_id', 'job_id', 'stage_code',
    'taken_by_line_user_id', 'photo_url',
    'note', 'taken_at',
    'rework_round',  // ตาม Production_Stages.rework_round ของ stage นั้นตอนถ่าย
  ],
  'Job_Notes': [
    'note_id', 'job_id', 'type',
    'reported_by_line_user_id', 'note',
    'status', 'decided_by_line_user_id', 'decided_at',
    'created_at',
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
  'LIFF_ID_MY_JOBS',
  'LIFF_ID_JOB_DETAIL',
  'LIFF_ID_CREATE_JOB',
  'LIFF_ID_FINALIZE',
  'LIFF_ID_OWNER_ADMIN',
  'LIFF_ID_OEM_TRACKING',  // reuse จาก VENDOR_JOBS LIFF (เปลี่ยน endpoint URL ใน LINE Console)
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
    'LIFF_ID_MY_JOBS':      '2010105875-2YxJb93z',
    'LIFF_ID_JOB_DETAIL':   '2010105875-G7UkNB0w',
    'LIFF_ID_CREATE_JOB':   '2010105875-36nQmixM',
    'LIFF_ID_FINALIZE':     '2010105875-Do89axus',
    'LIFF_ID_OWNER_ADMIN':  '2010105875-XrO6M2Dv',
    // LIFF_ID_OEM_TRACKING reuse จาก LIFF "YP - Vendor Job" (เปลี่ยน endpoint URL ใน LINE Console)
    'LIFF_ID_OEM_TRACKING': '2010105875-nSZaKcAO',
  });
  return 'setupLiffIds สำเร็จ — 8 LIFF_IDs set';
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
 * Seed sample data ทุกเมนู (10 แถวต่อ Sheet) — สำหรับ test UI
 * idempotent: skip ถ้า rowCount > 5 อยู่แล้ว (กัน duplicate ตอนรันซ้ำ)
 *
 * Sheets ที่จะ seed:
 *   - Employees: 9 (mix owner/pm/staff) — owner EMP-0001 มีจาก bootstrap แล้ว
 *   - OEM_Vendors: 10
 *   - Job_Orders: 10 (mix in-house/oem + statuses)
 *   - Job_Materials: ~30
 *   - Job_QC_Photos: ~12
 *   - Job_Notes: 5
 *   - Pending_Changes: 5 (OEM approval + reissue)
 *   - OEM_Status_Updates: 8
 *
 * Note: เป็น mock data — ไม่ reserve Stock จริง (เน้น UI test)
 */
function seedSampleData() {
  const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
  const out = [];

  const now = new Date();
  const isoNow = formatISOBangkok(now);
  const fmt = (offsetDays) => formatISOBangkok(new Date(now.getTime() + offsetDays * 86400 * 1000));

  // ---- 1. Employees (9 เพิ่มจาก EMP-0001) ----
  const empSheet = ss.getSheetByName('Employees');
  if (empSheet.getLastRow() <= 2) {
    const employees = [
      ['EMP-0002', 'สมชาย ปั้นจู',   'pm',    true, isoNow, 'seed'],
      ['EMP-0003', 'อรุณ สีตัน',    'pm',    true, isoNow, 'seed'],
      ['EMP-0004', 'มาลี ทองดี',    'staff', true, isoNow, 'seed'],
      ['EMP-0005', 'วิภา ใจดี',     'staff', true, isoNow, 'seed'],
      ['EMP-0006', 'นัท สุขสันต์',   'staff', true, isoNow, 'seed'],
      ['EMP-0007', 'ก้อง เจริญ',    'staff', true, isoNow, 'seed'],
      ['EMP-0008', 'แอ๋ม เกษม',    'staff', true, isoNow, 'seed'],
      ['EMP-0009', 'ปอ ผ่องใส',    'staff', true, isoNow, 'seed'],
      ['EMP-0010', 'ใหม่ สดใส',    'staff', false, isoNow, 'seed'],  // inactive
    ];
    empSheet.getRange(empSheet.getLastRow() + 1, 1, employees.length, 6).setValues(employees);
    out.push(`Employees: +${employees.length}`);
  } else {
    out.push(`Employees: skip (มีอยู่ ${empSheet.getLastRow() - 1} rows)`);
  }

  // ---- 2. OEM_Vendors (10) ----
  const venSheet = ss.getSheetByName('OEM_Vendors');
  if (venSheet.getLastRow() <= 1) {
    const vendors = [
      ['VEN-0001', 'บริษัท สวยใส จำกัด',     'คุณนิด',    '081-234-5678', 'ลูกค้าเก่า OEM 3 ปี',   true, isoNow, 'seed'],
      ['VEN-0002', 'แบรนด์ Glow Up',         'คุณแอน',    '082-345-6789', 'เครื่องสำอาง premium',  true, isoNow, 'seed'],
      ['VEN-0003', 'Eternal Beauty Co.',      'Mr. James',  '083-456-7890', 'lipstick + foundation', true, isoNow, 'seed'],
      ['VEN-0004', 'หจก. ผิวสวย',            'คุณพร',     '084-567-8901', 'serum + cream',         true, isoNow, 'seed'],
      ['VEN-0005', 'Sunset Cosmetics',        'คุณเก๋',    '085-678-9012', 'sunscreen + bb cream',  true, isoNow, 'seed'],
      ['VEN-0006', 'บริษัท โมโม่ บิวตี้',     'คุณเมย์',   '086-789-0123', 'mask + toner',          true, isoNow, 'seed'],
      ['VEN-0007', 'Pure Skin Brand',         'Ms. Lily',  '087-890-1234', 'organic line',          true, isoNow, 'seed'],
      ['VEN-0008', 'หจก. หอมหวล',            'คุณตาล',    '088-901-2345', 'perfume + body mist',   true, isoNow, 'seed'],
      ['VEN-0009', 'Modern Lab Skincare',     'คุณบอย',    '089-012-3456', 'startup brand',         true, isoNow, 'seed'],
      ['VEN-0010', 'Old Customer (inactive)', 'คุณเก่า',   '080-111-2222', 'ยกเลิกแล้ว',            false, isoNow, 'seed'],
    ];
    venSheet.getRange(venSheet.getLastRow() + 1, 1, vendors.length, 8).setValues(vendors);
    out.push(`OEM_Vendors: +${vendors.length}`);
  } else {
    out.push(`OEM_Vendors: skip`);
  }

  // ---- 3. Job_Orders (10) ----
  const jobSheet = ss.getSheetByName('Job_Orders');
  if (jobSheet.getLastRow() <= 1) {
    // ดึง owner user_id เพื่อใส่ created_by
    const userMap = ss.getSheetByName('User_Map').getDataRange().getValues();
    const ownerRow = userMap.slice(1).find(r => r[1] === 'EMP-0001' && r[3] === true);
    const ownerUid = ownerRow ? ownerRow[0] : 'U_owner';

    // ใช้ฟังก์ชันคำนวณ due_date offset วันจาก now
    const fmtDateOnly = (offsetDays) => Utilities.formatDate(
      new Date(now.getTime() + offsetDays * 86400 * 1000), 'Asia/Bangkok', 'yyyy-MM-dd'
    );

    const jobs = [
      // 21 base + 4 OEM tracking (due_date, po_number, customer_contact, customer_phone) = 25 cols
      // in-house: due_date/po/contact ว่าง
      ['JOB-20260516-0001', 'in_house', '',          'MAT-FIN-001', 'REC-001', 100, 98,  98.0,  'kg', 'manual', 'finalized',       ownerUid, fmt(-10), ownerUid, fmt(-10), 'EMP-0004', fmt(-9),  fmt(-7),  fmt(-7), 0, 'งานเสร็จ - in-house',    '', '', '', ''],
      ['JOB-20260516-0002', 'oem',      'VEN-0001', 'MAT-FIN-002', 'REC-002', 50,  45,  90.0,  'kg', 'manual', 'finalized',       ownerUid, fmt(-12), ownerUid, fmt(-12), 'EMP-0005', fmt(-11), fmt(-9),  fmt(-9), 0, 'OEM ลูกค้าสวยใส',        fmtDateOnly(-7),  'PO-2026-0001', 'คุณนิด',  '081-234-5678'],
      ['JOB-20260516-0003', 'in_house', '',          'MAT-FIN-001', 'REC-001', 200, 198, 99.0,  'kg', 'manual', 'finalized',       ownerUid, fmt(-15), ownerUid, fmt(-15), 'EMP-0006', fmt(-13), fmt(-11), fmt(-11), 0, '',                       '', '', '', ''],
      ['JOB-20260516-0004', 'oem',      'VEN-0002', 'MAT-FIN-003', 'REC-003', 80,  '',  '',    'L',  'manual', 'in_progress',    ownerUid, fmt(-3),  ownerUid, fmt(-3),  'EMP-0007', fmt(-2),  '',       '',       0, 'OEM Glow Up',           fmtDateOnly(2),   'PO-GLOW-002',  'คุณแอน',  '082-345-6789'],
      ['JOB-20260516-0005', 'in_house', '',          'MAT-FIN-002', 'REC-002', 60,  '',  '',    'kg', 'manual', 'in_progress',    ownerUid, fmt(-2),  ownerUid, fmt(-2),  'EMP-0004', fmt(-1),  '',       '',       0, '',                       '', '', '', ''],
      ['JOB-20260516-0006', 'in_house', '',          'MAT-FIN-004', 'REC-004', 30,  '',  '',    'kg', 'manual', 'completed',      ownerUid, fmt(-4),  ownerUid, fmt(-4),  'EMP-0005', fmt(-3),  fmt(-1), '',       0, 'รอ PM finalize',         '', '', '', ''],
      ['JOB-20260516-0007', 'oem',      'VEN-0003', 'MAT-FIN-005', 'REC-005', 120, '',  '',    'L',  'manual', 'approved',       ownerUid, fmt(-1),  ownerUid, fmt(-1),  'EMP-0006', '',       '',       '',       0, 'OEM Eternal',           fmtDateOnly(7),   'PO-ETERNAL-7', 'Mr. James','083-456-7890'],
      ['JOB-20260516-0008', 'in_house', '',          'MAT-FIN-001', 'REC-001', 150, '',  '',    'kg', 'manual', 'assigned',       ownerUid, fmt(-1),  ownerUid, fmt(-1),  'EMP-0007', '',       '',       '',       0, 'รอ staff เริ่ม',         '', '', '', ''],
      ['JOB-20260516-0009', 'oem',      'VEN-0004', 'MAT-FIN-002', 'REC-002', 45,  '',  '',    'kg', 'manual', 'pending_approval', ownerUid, fmt(0),  '',       '',        'EMP-0008', '',       '',       '',       0, 'รอ Owner approve',      fmtDateOnly(14),  'PO-PURE-9',    'คุณพร',   '084-567-8901'],
      ['JOB-20260516-0010', 'in_house', '',          'MAT-FIN-003', 'REC-003', 20,  '',  '',    'L',  'manual', 'cancelled',      ownerUid, fmt(-5),  ownerUid, fmt(-5),  'EMP-0009', fmt(-4),  '',       '',       0, '[CANCELLED]',           '', '', '', ''],
    ];
    jobSheet.getRange(jobSheet.getLastRow() + 1, 1, jobs.length, 25).setValues(jobs);
    out.push(`Job_Orders: +${jobs.length}`);
  } else {
    out.push(`Job_Orders: skip`);
  }

  // ---- 4. Job_Materials (30 - 3 per job) ----
  const matSheet = ss.getSheetByName('Job_Materials');
  if (matSheet.getLastRow() <= 1) {
    const jobMats = [];
    const jobIds = ['JOB-20260516-0001','JOB-20260516-0002','JOB-20260516-0003','JOB-20260516-0004','JOB-20260516-0005',
                    'JOB-20260516-0006','JOB-20260516-0007','JOB-20260516-0008','JOB-20260516-0009','JOB-20260516-0010'];
    const matIds = ['MAT-0001','MAT-0002','MAT-0003','MAT-0004','MAT-0005','MAT-0006'];
    const statuses = ['issued','issued','issued','reserved','reserved','reserved','reserved','reserved','reserved','released'];
    let n = 1;
    jobIds.forEach((jobId, jobIdx) => {
      const status = statuses[jobIdx];
      for (let i = 0; i < 3; i++) {
        const matId = matIds[(jobIdx + i) % matIds.length];
        jobMats.push([
          `JMT-20260516-${String(n).padStart(4, '0')}`,
          jobId, matId,
          20 + i * 5, status === 'issued' ? 20 + i * 5 : '',
          `LOT-SAMPLE-${(i + 1).toString().padStart(2, '0')}`,
          `RES-20260516-${String(n).padStart(4, '0')}`,
          status, fmt(-10 + jobIdx),
        ]);
        n++;
      }
    });
    matSheet.getRange(matSheet.getLastRow() + 1, 1, jobMats.length, 9).setValues(jobMats);
    out.push(`Job_Materials: +${jobMats.length}`);
  } else {
    out.push(`Job_Materials: skip`);
  }

  // ---- 5. Job_QC_Photos (12 — บาง job มีรูป) ----
  const qcSheet = ss.getSheetByName('Job_QC_Photos');
  if (qcSheet.getLastRow() <= 1) {
    const userMap2 = ss.getSheetByName('User_Map').getDataRange().getValues();
    const ownerRow2 = userMap2.slice(1).find(r => r[1] === 'EMP-0001' && r[3] === true);
    const ownerUid = ownerRow2 ? ownerRow2[0] : 'U_owner';
    const placeholderImg = 'https://via.placeholder.com/600x400/c8102e/ffffff?text=QC+Sample';
    const qcs = [
      ['QC-20260516-0001', 'JOB-20260516-0001', ownerUid, placeholderImg, 'start',  'เริ่มงาน',   fmt(-9)],
      ['QC-20260516-0002', 'JOB-20260516-0001', ownerUid, placeholderImg, 'middle', 'ครึ่งทาง',   fmt(-8)],
      ['QC-20260516-0003', 'JOB-20260516-0001', ownerUid, placeholderImg, 'end',    'จบงาน',     fmt(-7)],
      ['QC-20260516-0004', 'JOB-20260516-0002', ownerUid, placeholderImg, 'start',  '',          fmt(-11)],
      ['QC-20260516-0005', 'JOB-20260516-0002', ownerUid, placeholderImg, 'end',    '',          fmt(-9)],
      ['QC-20260516-0006', 'JOB-20260516-0003', ownerUid, placeholderImg, 'start',  '',          fmt(-13)],
      ['QC-20260516-0007', 'JOB-20260516-0003', ownerUid, placeholderImg, 'middle', '',          fmt(-12)],
      ['QC-20260516-0008', 'JOB-20260516-0003', ownerUid, placeholderImg, 'end',    '',          fmt(-11)],
      ['QC-20260516-0009', 'JOB-20260516-0004', ownerUid, placeholderImg, 'start',  '',          fmt(-2)],
      ['QC-20260516-0010', 'JOB-20260516-0005', ownerUid, placeholderImg, 'middle', '',          fmt(-1)],
      ['QC-20260516-0011', 'JOB-20260516-0006', ownerUid, placeholderImg, 'start',  '',          fmt(-3)],
      ['QC-20260516-0012', 'JOB-20260516-0006', ownerUid, placeholderImg, 'end',    'รอ PM',     fmt(-1)],
    ];
    qcSheet.getRange(qcSheet.getLastRow() + 1, 1, qcs.length, 7).setValues(qcs);
    out.push(`Job_QC_Photos: +${qcs.length}`);
  } else {
    out.push(`Job_QC_Photos: skip`);
  }

  // ---- 6. Job_Notes (5) ----
  const noteSheet = ss.getSheetByName('Job_Notes');
  if (noteSheet.getLastRow() <= 1) {
    const userMap3 = ss.getSheetByName('User_Map').getDataRange().getValues();
    const ownerRow3 = userMap3.slice(1).find(r => r[1] === 'EMP-0001' && r[3] === true);
    const ownerUid = ownerRow3 ? ownerRow3[0] : 'U_owner';
    const notes = [
      ['NOTE-20260516-0001', 'JOB-20260516-0004', 'report_issue', ownerUid, 'เครื่องเร่งไฟ trip ระหว่างผลิต', 'open',     '',       '',       fmt(-2)],
      ['NOTE-20260516-0002', 'JOB-20260516-0005', 'report_issue', ownerUid, 'สี off-spec เล็กน้อย',          'resolved', ownerUid, fmt(-1),  fmt(-1)],
      ['NOTE-20260516-0003', 'JOB-20260516-0001', 'general',      ownerUid, 'งานเสร็จดีไม่มีปัญหา',            'open',     '',       '',       fmt(-7)],
      ['NOTE-20260516-0004', 'JOB-20260516-0010', 'cancel',       ownerUid, 'วัตถุดิบหมดต้อง cancel',         'open',     '',       '',       fmt(-4)],
      ['NOTE-20260516-0005', 'JOB-20260516-0007', 'general',      ownerUid, 'OEM Eternal รอผลิต พร้อมเริ่ม',  'open',     '',       '',       fmt(-1)],
    ];
    noteSheet.getRange(noteSheet.getLastRow() + 1, 1, notes.length, 9).setValues(notes);
    out.push(`Job_Notes: +${notes.length}`);
  } else {
    out.push(`Job_Notes: skip`);
  }

  // ---- 7. Pending_Changes (5) ----
  const pendSheet = ss.getSheetByName('Pending_Changes');
  if (pendSheet.getLastRow() <= 1) {
    const userMap4 = ss.getSheetByName('User_Map').getDataRange().getValues();
    const ownerRow4 = userMap4.slice(1).find(r => r[1] === 'EMP-0001' && r[3] === true);
    const ownerUid = ownerRow4 ? ownerRow4[0] : 'U_owner';
    const pendings = [
      ['PND-20260516-0001', 'oem_job',           JSON.stringify({job_id: 'JOB-20260516-0009', vendor_id: 'VEN-0004', qty: 45}),                              ownerUid, fmt(0),  'pending',  '',       '',      ''],
      ['PND-20260516-0002', 'reissue_material',  JSON.stringify({job_id: 'JOB-20260516-0004', materials: [{material_id:'MAT-0002', lot_id:'LOT-SAMPLE-02', qty:5}]}), ownerUid, fmt(-1), 'pending',  '',       '',      ''],
      ['PND-20260516-0003', 'oem_job',           JSON.stringify({job_id: 'JOB-20260516-0007', vendor_id: 'VEN-0003', qty: 120}),                             ownerUid, fmt(-1), 'approved', ownerUid, fmt(-1), 'OK'],
      ['PND-20260516-0004', 'reissue_material',  JSON.stringify({job_id: 'JOB-20260516-0005', materials: [{material_id:'MAT-0003', lot_id:'LOT-SAMPLE-03', qty:2}]}), ownerUid, fmt(-2), 'rejected', ownerUid, fmt(-1), 'ใช้ของเดิมพอ'],
      ['PND-20260516-0005', 'oem_issue_failed',  JSON.stringify({job_id: 'JOB-20260516-0002', error: 'mock - Stock API timeout', lot_no:'JOB-20260516-0002'}), ownerUid, fmt(-9), 'pending',  '',       '',      ''],
    ];
    pendSheet.getRange(pendSheet.getLastRow() + 1, 1, pendings.length, 9).setValues(pendings);
    out.push(`Pending_Changes: +${pendings.length}`);
  } else {
    out.push(`Pending_Changes: skip`);
  }

  const msg = 'seedSampleData สำเร็จ:\n  ' + out.join('\n  ');
  Logger.log(msg);
  return msg;
}

/**
 * Drop ข้อมูล job เดิม (ก่อน re-seed)
 * ลบทุก row ของ:
 *   - Job_Orders, Job_Materials, Job_Notes (ที่ type=report_issue/cancel ที่เกี่ยวกับ job)
 *   - Production_Stages, Stage_Photos
 *   - Pending_Changes (type=oem_job, reissue_material, rework, oem_issue_failed)
 * เก็บ:
 *   - Employees, User_Map, Pairing_Codes
 *   - OEM_Vendors
 *   - Config, Audit_Log, Logs
 * รัน setupDatabase ก่อน (เพื่อให้ schema/Sheet ครบ)
 */
function dropOldJobs() {
  const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
  const out = [];
  const clearSheet = (name) => {
    const sh = ss.getSheetByName(name);
    if (!sh) { out.push(`skip ${name} (not found)`); return; }
    const last = sh.getLastRow();
    if (last >= 2) {
      sh.getRange(2, 1, last - 1, sh.getLastColumn()).clearContent();
      out.push(`cleared ${name} (${last - 1} rows)`);
    } else {
      out.push(`empty ${name}`);
    }
  };
  ['Job_Orders', 'Job_Materials', 'Job_Notes', 'Production_Stages', 'Stage_Photos', 'Pending_Changes'].forEach(clearSheet);
  // ลบ tab Job_QC_Photos ทิ้งไม่ได้ผ่าน script ปลอดภัยกว่า — ปล่อยไว้
  return 'dropOldJobs สำเร็จ:\n  ' + out.join('\n  ');
}

/**
 * เพิ่ม QA staff (EMP-0011 ชื่อ "QA สมศรี" role=qa) — สำหรับ test
 * idempotent — skip ถ้ามี QA แล้ว
 */
function addQAStaff() {
  const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
  const sh = ss.getSheetByName('Employees');
  const data = sh.getDataRange().getValues();
  const existingQA = data.slice(1).find(r => r[2] === 'qa' && r[3] === true);
  if (existingQA) return `QA มีอยู่แล้ว: ${existingQA[0]} ${existingQA[1]}`;
  sh.appendRow(['EMP-0011', 'QA สมศรี', 'qa', true, formatISOBangkok(new Date()), 'seed']);
  return 'addQAStaff สำเร็จ — EMP-0011 QA สมศรี (role=qa) — เพิ่มแล้ว';
}

/**
 * Re-seed v2: 10 jobs ใหม่ + stages พร้อมตาม status (ครอบคลุม flow ทุกแบบ)
 *   - 2 finalized (10 stages done + finalized)
 *   - 2 completed (10 stages done, รอ PM finalize)
 *   - 2 in_progress (อยู่ stage กลางๆ)
 *   - 1 on_hold (รอ rework approve)
 *   - 1 approved (เพิ่งสร้าง รอ stage แรก)
 *   - 1 pending_approval (OEM รอ Owner)
 *   - 1 cancelled
 *
 * ต้อง dropOldJobs ก่อน + รัน setupDatabase แล้ว
 */
function reSeedSampleDataV2() {
  const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
  const out = [];
  const now = new Date();
  const isoNow = formatISOBangkok(now);
  const fmt = (offsetDays) => formatISOBangkok(new Date(now.getTime() + offsetDays * 86400 * 1000));
  const fmtDateOnly = (offsetDays) => Utilities.formatDate(
    new Date(now.getTime() + offsetDays * 86400 * 1000), 'Asia/Bangkok', 'yyyy-MM-dd'
  );

  const userMap = ss.getSheetByName('User_Map').getDataRange().getValues();
  const ownerRow = userMap.slice(1).find(r => r[1] === 'EMP-0001' && r[3] === true);
  const ownerUid = ownerRow ? ownerRow[0] : 'U_owner';

  // ---- Job_Orders (10 jobs — schema 25 cols) ----
  const jobs = [
    // job_id, vendor_type, oem_vendor_id, finished_material_id, recipe_id, qty_planned, qty_actual, yield_pct, unit,
    //   source, status, created_by, created_at, approved_by, approved_at, current_stage,
    //   started_at, completed_at, finalized_at, cost_total, note,
    //   due_date, po_number, customer_contact, customer_phone
    ['JOB-20260517-0001', 'in_house', '',          'MAT-FIN-001', 'REC-001', 100, 98,  98.0,  'kg', 'manual', 'finalized', ownerUid, fmt(-10), ownerUid, fmt(-10), 'qa_inspect', fmt(-9),  fmt(-7), fmt(-7), 0, 'งานเสร็จ in-house',      '', '', '', ''],
    ['JOB-20260517-0002', 'oem',      'VEN-0001', 'MAT-FIN-002', 'REC-002', 50,  45,  90.0,  'kg', 'manual', 'finalized', ownerUid, fmt(-12), ownerUid, fmt(-12), 'qa_inspect', fmt(-11), fmt(-9), fmt(-9), 0, 'OEM ลูกค้าสวยใส',        fmtDateOnly(-7),  'PO-2026-0001', 'คุณนิด',   '081-234-5678'],
    ['JOB-20260517-0003', 'in_house', '',          'MAT-FIN-001', 'REC-001', 200, 198, '',    'kg', 'manual', 'completed', ownerUid, fmt(-3),  ownerUid, fmt(-3),  'qa_inspect', fmt(-2),  fmt(-1), '',      0, 'รอ PM finalize',          '', '', '', ''],
    ['JOB-20260517-0004', 'oem',      'VEN-0002', 'MAT-FIN-003', 'REC-003', 80,  '',  '',    'L',  'manual', 'completed', ownerUid, fmt(-4),  ownerUid, fmt(-4),  'qa_inspect', fmt(-3),  fmt(-1), '',      0, 'OEM Glow Up รอ finalize', fmtDateOnly(2),   'PO-GLOW-002',  'คุณแอน',   '082-345-6789'],
    ['JOB-20260517-0005', 'in_house', '',          'MAT-FIN-002', 'REC-002', 60,  '',  '',    'kg', 'manual', 'in_progress', ownerUid, fmt(-2),  ownerUid, fmt(-2),  'mixing',      fmt(-1),  '',      '',      0, 'อยู่ stage ผสม',          '', '', '', ''],
    ['JOB-20260517-0006', 'oem',      'VEN-0003', 'MAT-FIN-005', 'REC-005', 120, '',  '',    'L',  'manual', 'in_progress', ownerUid, fmt(-1),  ownerUid, fmt(-1),  'boxing',      fmt(0),   '',      '',      0, 'OEM Eternal',             fmtDateOnly(7),   'PO-ETERNAL-7', 'Mr. James','083-456-7890'],
    ['JOB-20260517-0007', 'in_house', '',          'MAT-FIN-004', 'REC-004', 30,  '',  '',    'kg', 'manual', 'on_hold',    ownerUid, fmt(-1),  ownerUid, fmt(-1),  'filling_secondary', fmt(0), '', '', 0, 'รอ rework approve',     '', '', '', ''],
    ['JOB-20260517-0008', 'in_house', '',          'MAT-FIN-001', 'REC-001', 150, '',  '',    'kg', 'manual', 'assigned',  ownerUid, fmt(0),   ownerUid, fmt(0),   'weighing',    '',       '',      '',      0, 'รอ staff เริ่ม weighing', '', '', '', ''],
    ['JOB-20260517-0009', 'oem',      'VEN-0004', 'MAT-FIN-002', 'REC-002', 45,  '',  '',    'kg', 'manual', 'pending_approval', ownerUid, fmt(0),  '', '',         'weighing',    '',       '',      '',      0, 'OEM รอ Owner approve',    fmtDateOnly(14),  'PO-PURE-9',    'คุณพร',    '084-567-8901'],
    ['JOB-20260517-0010', 'in_house', '',          'MAT-FIN-003', 'REC-003', 20,  '',  '',    'L',  'manual', 'cancelled', ownerUid, fmt(-5),  ownerUid, fmt(-5),  'weighing',    '',       '',      '',      0, '[CANCELLED] วัตถุดิบไม่พอ', '', '', '', ''],
  ];
  ss.getSheetByName('Job_Orders').getRange(ss.getSheetByName('Job_Orders').getLastRow() + 1, 1, jobs.length, 25).setValues(jobs);
  out.push(`Job_Orders: +${jobs.length}`);

  // ---- Job_Materials (≈ 30 — 3 per job) ----
  const matIds = ['MAT-0001','MAT-0002','MAT-0003','MAT-0004','MAT-0005','MAT-0006'];
  const jmtRows = [];
  let nIdx = 1;
  jobs.forEach((j, jIdx) => {
    if (j[10] === 'cancelled') return;
    const status = j[10] === 'finalized' || j[10] === 'completed' || j[10] === 'in_progress' || j[10] === 'on_hold' ? 'issued' : 'reserved';
    for (let i = 0; i < 3; i++) {
      const matId = matIds[(jIdx + i) % matIds.length];
      const qty = 20 + i * 5;
      jmtRows.push([
        `JMT-20260517-${String(nIdx).padStart(4, '0')}`,
        j[0], matId,
        qty, status === 'issued' ? qty : '',
        `LOT-SAMPLE-${(i + 1).toString().padStart(2, '0')}`,
        `RES-20260517-${String(nIdx).padStart(4, '0')}`,
        status, fmt(-10 + jIdx),
      ]);
      nIdx++;
    }
  });
  ss.getSheetByName('Job_Materials').getRange(ss.getSheetByName('Job_Materials').getLastRow() + 1, 1, jmtRows.length, 9).setValues(jmtRows);
  out.push(`Job_Materials: +${jmtRows.length}`);

  // ---- Production_Stages (10 per non-cancelled job) ----
  const stageCodes = ['weighing','mixing','bulk_waiting','filling_primary','filling_secondary','boxing','shrink_wrap','lot_stamping','cartoning','qa_inspect'];
  const stageRows = [];
  let sIdx = 1;
  jobs.forEach((j) => {
    if (j[10] === 'cancelled' || j[10] === 'pending_approval') {
      // pending_approval ยังไม่สร้าง stages (สร้างตอน approve เป็น assigned) — แต่ของเราใส่ stages ไว้แล้วทั้ง 10 = pending
      if (j[10] === 'cancelled') return;
    }
    const jobId = j[0];
    const status = j[10];
    const currentStage = j[15];  // current_stage
    const currentOrder = stageCodes.indexOf(currentStage) + 1;

    stageCodes.forEach((code, idx) => {
      const order = idx + 1;
      let stageStatus, startedAt, completedAt, photoCount;
      if (status === 'finalized' || status === 'completed') {
        // ทุก stage = completed
        stageStatus = 'completed';
        startedAt = fmt(-10 + idx);
        completedAt = fmt(-10 + idx + 1);
        photoCount = 4;
      } else if (status === 'in_progress' || status === 'on_hold') {
        if (order < currentOrder) {
          stageStatus = 'completed';
          startedAt = fmt(-3 + idx);
          completedAt = fmt(-2 + idx);
          photoCount = 4;
        } else if (order === currentOrder) {
          stageStatus = 'in_progress';
          startedAt = fmt(0);
          completedAt = '';
          photoCount = status === 'on_hold' ? 4 : 2;  // on_hold = ครบแล้วแต่ค้างรอ rework, in_progress = ครึ่งทาง
        } else {
          stageStatus = 'pending';
          startedAt = '';
          completedAt = '';
          photoCount = 0;
        }
      } else {
        // assigned / pending_approval — ทุก stage = pending
        stageStatus = 'pending';
        startedAt = '';
        completedAt = '';
        photoCount = 0;
      }
      stageRows.push([
        `STG-20260517-${String(sIdx).padStart(4, '0')}`,
        jobId, code, order,
        stageStatus, startedAt, completedAt,
        photoCount, '',
        0,  // rework_round
      ]);
      sIdx++;
    });
  });
  ss.getSheetByName('Production_Stages').getRange(ss.getSheetByName('Production_Stages').getLastRow() + 1, 1, stageRows.length, 10).setValues(stageRows);
  out.push(`Production_Stages: +${stageRows.length} (${jobs.filter(j => j[10] !== 'cancelled').length} jobs × 10 stages)`);

  // ---- Stage_Photos (placeholder ~ 4 ต่อ stage ที่ completed/in_progress) ----
  const placeholderImg = 'https://via.placeholder.com/600x400/c8102e/ffffff?text=Stage+Sample';
  const photoRows = [];
  let pIdx = 1;
  stageRows.forEach((sr) => {
    const count = parseInt(sr[7], 10);
    for (let k = 0; k < count; k++) {
      photoRows.push([
        `SP-20260517-${String(pIdx).padStart(4, '0')}`,
        sr[1], sr[2],
        ownerUid, placeholderImg,
        `auto-seed photo ${k+1}`,
        sr[6] || sr[5] || isoNow,
        0,  // rework_round
      ]);
      pIdx++;
    }
  });
  if (photoRows.length > 0) {
    ss.getSheetByName('Stage_Photos').getRange(ss.getSheetByName('Stage_Photos').getLastRow() + 1, 1, photoRows.length, 8).setValues(photoRows);
  }
  out.push(`Stage_Photos: +${photoRows.length}`);

  // ---- Pending_Changes (3 — 1 rework, 1 oem approval, 1 oem_issue_failed) ----
  const pendings = [
    ['PND-20260517-0001', 'oem_job',          JSON.stringify({job_id:'JOB-20260517-0009', vendor_id:'VEN-0004', qty:45}),                                       ownerUid, fmt(0),  'pending',  '',       '',      ''],
    ['PND-20260517-0002', 'rework',           JSON.stringify({job_id:'JOB-20260517-0007', from_stage:'filling_secondary', back_to_stage:'bulk_waiting', reason:'สูตรไม่ตรง spec ต้องผสมใหม่'}), ownerUid, fmt(0), 'pending', '', '', ''],
    ['PND-20260517-0003', 'oem_issue_failed', JSON.stringify({job_id:'JOB-20260517-0002', error:'mock - Stock API timeout', lot_no:'JOB-20260517-0002'}),       ownerUid, fmt(-9), 'pending',  '',       '',      ''],
  ];
  ss.getSheetByName('Pending_Changes').getRange(ss.getSheetByName('Pending_Changes').getLastRow() + 1, 1, pendings.length, 9).setValues(pendings);
  out.push(`Pending_Changes: +${pendings.length}`);

  // ---- Job_Notes (2) ----
  const notes = [
    ['NOTE-20260517-0001', 'JOB-20260517-0005', 'report_issue', ownerUid, 'เครื่องเร่งไฟ trip ระหว่างผลิต', 'open',     '', '', fmt(0)],
    ['NOTE-20260517-0002', 'JOB-20260517-0001', 'general',      ownerUid, 'งานเสร็จดีไม่มีปัญหา',           'open',     '', '', fmt(-7)],
  ];
  ss.getSheetByName('Job_Notes').getRange(ss.getSheetByName('Job_Notes').getLastRow() + 1, 1, notes.length, 9).setValues(notes);
  out.push(`Job_Notes: +${notes.length}`);

  const msg = 'reSeedSampleDataV2 สำเร็จ:\n  ' + out.join('\n  ');
  Logger.log(msg);
  return msg;
}

/**
 * Reassign บาง jobs ให้ EMP-0001 (พี่ปุ้ย owner) — เพื่อทดสอบ My Jobs LIFF
 * 3 jobs: assigned + in_progress + completed (status หลากหลาย)
 */
function assignSomeJobsToOwner() {
  const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
  const sh = ss.getSheetByName('Job_Orders');
  const data = sh.getDataRange().getValues();
  const headers = data[0];
  const idCol = headers.indexOf('job_id') + 1;
  const assignCol = headers.indexOf('assigned_to_emp_code') + 1;

  const targets = ['JOB-20260516-0008', 'JOB-20260516-0005', 'JOB-20260516-0006'];
  let updated = 0;
  for (let i = 1; i < data.length; i++) {
    if (targets.indexOf(data[i][0]) >= 0) {
      sh.getRange(i + 1, assignCol).setValue('EMP-0001');
      updated++;
    }
  }
  return `assignSomeJobsToOwner สำเร็จ — reassign ${updated} jobs ให้ EMP-0001 (My Jobs ของพี่ปุ้ยจะมี ${updated} jobs)`;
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
    'expireVendorPairingCodes',  // legacy — ยังลบเผื่อเคยตั้งไว้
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

  // 2. Daily alerts (stale jobs + due_date approaching) — 08:00
  const alertHour = parseInt(getConfig('alert_hour', '8'), 10);
  ScriptApp.newTrigger('runDailyAlerts').timeBased().everyDays(1).atHour(alertHour).create();

  // 3. Daily summary — 18:00
  const summaryHour = parseInt(getConfig('summary_hour', '18'), 10);
  ScriptApp.newTrigger('runDailySummary').timeBased().everyDays(1).atHour(summaryHour).create();

  // 4. Weekly summary — Sunday 18:00
  ScriptApp.newTrigger('runWeeklySummary')
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.SUNDAY)
    .atHour(summaryHour)
    .create();

  return `setupAllTriggers สำเร็จ — สร้าง 4 triggers (expire, alerts ${alertHour}:00, daily summary ${summaryHour}:00, weekly summary Sunday ${summaryHour}:00)`;
}

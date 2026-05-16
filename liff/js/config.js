/**
 * config.js — YP Production LIFF configuration
 *
 * ⚠️ แก้หลัง deploy:
 *   1. API_URL = Apps Script Web App URL
 *   2. LIFF_ID_* = LIFF App IDs จาก LINE Developers
 */

export const CONFIG = {
  // === Apps Script Web App URL ===
  API_URL: 'https://script.google.com/macros/s/AKfycby8l-yIAJuPFTpib38cSH-oNoWYBJBQWlF3XMJywAouk3at-SeP1BR9ba4vm1CJhVUk/exec',

  // === LIFF App IDs (9 ตัว) ===
  LIFF_ID_MYID:         'REPLACE_LIFF_ID_MYID',
  LIFF_ID_PAIR_STAFF:   'REPLACE_LIFF_ID_PAIR_STAFF',
  LIFF_ID_PAIR_VENDOR:  'REPLACE_LIFF_ID_PAIR_VENDOR',
  LIFF_ID_MY_JOBS:      'REPLACE_LIFF_ID_MY_JOBS',
  LIFF_ID_JOB_DETAIL:   'REPLACE_LIFF_ID_JOB_DETAIL',
  LIFF_ID_CREATE_JOB:   'REPLACE_LIFF_ID_CREATE_JOB',
  LIFF_ID_FINALIZE:     'REPLACE_LIFF_ID_FINALIZE',
  LIFF_ID_OWNER_ADMIN:  'REPLACE_LIFF_ID_OWNER_ADMIN',
  LIFF_ID_VENDOR_JOBS:  'REPLACE_LIFF_ID_VENDOR_JOBS',

  // === Brand ===
  BRAND_NAME: 'YP Production',

  // === Dev mode ===
  DEV_MOCK_LIFF: false,
  DEV_MOCK_USER_ID: 'Uxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
};

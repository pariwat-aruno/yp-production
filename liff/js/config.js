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

  // === LIFF App IDs (8 ตัว) — ตัด vendor portal ออก ===
  LIFF_ID_MYID:         '2010105875-pRziYwQe',
  LIFF_ID_PAIR_STAFF:   '2010105875-6ZMcLd9m',
  LIFF_ID_MY_JOBS:      '2010105875-2YxJb93z',
  LIFF_ID_JOB_DETAIL:   '2010105875-G7UkNB0w',
  LIFF_ID_CREATE_JOB:   '2010105875-36nQmixM',
  LIFF_ID_FINALIZE:     '2010105875-Do89axus',
  LIFF_ID_OWNER_ADMIN:  '2010105875-XrO6M2Dv',
  LIFF_ID_OEM_TRACKING: '2010105875-nSZaKcAO',  // reuse จาก LIFF "YP - Vendor Job"

  // === Brand ===
  BRAND_NAME: 'YP Production',

  // === Dev mode ===
  DEV_MOCK_LIFF: false,
  DEV_MOCK_USER_ID: 'Uxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
};

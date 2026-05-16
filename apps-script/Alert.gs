/**
 * Alert.gs — Daily alerts + summary triggers
 */

// ========== Trigger handlers ==========

function runDailyAlerts() {
  try {
    const stale = findStaleJobs_();
    const upcomingDue = findUpcomingDueJobs_();

    if (stale.length === 0 && upcomingDue.length === 0) {
      logInfo('runDailyAlerts', 'no alerts');
      return { ok: true, sent: false };
    }

    const messages = [];
    if (stale.length > 0) {
      messages.push({
        type: 'flex',
        altText: `Job ค้าง ${stale.length} รายการ`,
        contents: buildAlertStaleJobCard(stale),
      });
    }
    if (upcomingDue.length > 0) {
      messages.push({
        type: 'flex',
        altText: `OEM ใกล้กำหนดส่ง ${upcomingDue.length} รายการ`,
        contents: buildAlertUpcomingDueCard(upcomingDue),
      });
    }

    pushToAllOwners(messages);
    logInfo('runDailyAlerts', `sent stale=${stale.length} due=${upcomingDue.length}`);
    return { ok: true, sent: true, stale_count: stale.length, upcoming_due_count: upcomingDue.length };
  } catch (e) {
    logError('runDailyAlerts', e.message);
    return { ok: false, error: e.message };
  }
}

function runDailySummary() {
  try {
    const stats = computeDailyStats_();
    const card = buildDailySummaryCard(stats);
    pushToAllOwners([{
      type: 'flex',
      altText: 'สรุปรายวัน YP Production',
      contents: card,
    }]);
    return { ok: true, stats };
  } catch (e) {
    logError('runDailySummary', e.message);
    return { ok: false, error: e.message };
  }
}

function runWeeklySummary() {
  try {
    const stats = computeWeeklyStats_();
    const card = buildWeeklySummaryCard(stats);
    pushToAllOwners([{
      type: 'flex',
      altText: 'สรุปรายสัปดาห์ YP Production',
      contents: card,
    }]);
    return { ok: true, stats };
  } catch (e) {
    logError('runWeeklySummary', e.message);
    return { ok: false, error: e.message };
  }
}

// ========== Internal: find stale jobs ==========

function findStaleJobs_() {
  const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
  const data = ss.getSheetByName('Job_Orders').getDataRange().getValues();

  const days = parseInt(getConfig('alert_stale_job_days', '7'), 10);
  const threshold = new Date(Date.now() - days * 86400 * 1000);

  const results = [];
  for (let i = 1; i < data.length; i++) {
    const r = data[i];
    const status = r[10];
    if (['approved', 'assigned', 'pending_approval'].indexOf(status) === -1) continue;

    const createdAt = new Date(r[12]);
    if (createdAt > threshold) continue;

    const daysAgo = Math.floor((Date.now() - createdAt.getTime()) / 86400000);
    results.push({
      job_id: r[0],
      material_name: r[3],  // finished_material_id
      days_ago: daysAgo,
    });
  }

  results.sort((a, b) => b.days_ago - a.days_ago);
  return results;
}

// ========== Internal: find OEM jobs ใกล้กำหนดส่ง ==========

/**
 * หา OEM jobs ที่ due_date <= today + N days และยังไม่ finalized
 * N = getConfig('alert_due_warning_days', 3)
 *
 * Job_Orders columns: 0=job_id 1=vendor_type 2=oem_vendor_id 10=status 21=due_date (header index)
 */
function findUpcomingDueJobs_() {
  const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
  const jobsData = ss.getSheetByName('Job_Orders').getDataRange().getValues();
  const vendorData = ss.getSheetByName('OEM_Vendors').getDataRange().getValues();

  const headers = jobsData[0];
  const dueCol = headers.indexOf('due_date');
  if (dueCol < 0) return [];

  const warningDays = parseInt(getConfig('alert_due_warning_days', '3'), 10);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const threshold = new Date(today.getTime() + warningDays * 86400 * 1000);

  const vendorById = {};
  vendorData.slice(1).forEach(r => { vendorById[r[0]] = r[1]; });

  const results = [];
  for (let i = 1; i < jobsData.length; i++) {
    const r = jobsData[i];
    if (r[1] !== 'oem') continue;
    if (['finalized', 'cancelled'].indexOf(r[10]) >= 0) continue;
    const due = r[dueCol];
    if (!due) continue;
    const dueDate = due instanceof Date ? due : new Date(due);
    if (dueDate > threshold) continue;

    const daysLeft = Math.floor((dueDate.getTime() - today.getTime()) / 86400000);
    results.push({
      job_id: r[0],
      vendor_id: r[2],
      vendor_name: vendorById[r[2]] || r[2],
      due_date: due instanceof Date ? Utilities.formatDate(due, 'Asia/Bangkok', 'yyyy-MM-dd') : due,
      days_left: daysLeft,  // negative = overdue
      status: r[10],
    });
  }

  results.sort((a, b) => a.days_left - b.days_left);
  return results;
}

// ========== Internal: compute stats ==========

function computeDailyStats_() {
  const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
  const data = ss.getSheetByName('Job_Orders').getDataRange().getValues();

  const today = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd');

  let created = 0;
  let inProgress = 0;
  let finalized = 0;
  let pendingApproval = 0;
  let yieldSum = 0;
  let yieldCount = 0;

  for (let i = 1; i < data.length; i++) {
    const r = data[i];
    const status = r[10];
    const createdAt = String(r[12]).slice(0, 10);
    const finalizedAt = String(r[18] || '').slice(0, 10);

    if (createdAt === today) created++;
    if (status === 'in_progress') inProgress++;
    if (status === 'pending_approval') pendingApproval++;

    if (finalizedAt === today) {
      finalized++;
      const y = parseFloat(r[7]);
      if (y > 0) { yieldSum += y; yieldCount++; }
    }
  }

  return {
    created,
    in_progress: inProgress,
    finalized,
    pending_approval: pendingApproval,
    avg_yield: yieldCount > 0 ? yieldSum / yieldCount : 0,
  };
}

function computeWeeklyStats_() {
  const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
  const data = ss.getSheetByName('Job_Orders').getDataRange().getValues();

  const weekAgo = new Date(Date.now() - 7 * 86400 * 1000);

  let total = 0, inHouse = 0, oem = 0;
  let yieldSum = 0, yieldCount = 0;
  let totalQty = 0;

  for (let i = 1; i < data.length; i++) {
    const r = data[i];
    const finalizedAt = r[18] ? new Date(r[18]) : null;
    if (!finalizedAt || finalizedAt < weekAgo) continue;

    total++;
    if (r[1] === 'in_house') inHouse++;
    else if (r[1] === 'oem') oem++;

    const y = parseFloat(r[7]);
    if (y > 0) { yieldSum += y; yieldCount++; }

    const q = parseFloat(r[6]);  // qty_actual
    if (q > 0) totalQty += q;
  }

  return {
    total,
    in_house: inHouse,
    oem,
    avg_yield: yieldCount > 0 ? yieldSum / yieldCount : 0,
    total_qty: totalQty,
  };
}

// ========== Owner Dashboard ==========

function getOwnerDashboard(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isOwner(lineUserId)) return { ok: false, error: 'not_owner' };

    // cache 5 minutes
    const cache = CacheService.getScriptCache();
    const cached = cache.get('owner_dashboard_v1');
    if (cached) {
      try { return JSON.parse(cached); } catch (e) {}
    }

    const daily = computeDailyStats_();
    const weekly = computeWeeklyStats_();

    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
    const data = ss.getSheetByName('Job_Orders').getDataRange().getValues();

    const byStatus = {};
    for (let i = 1; i < data.length; i++) {
      const s = data[i][10];
      byStatus[s] = (byStatus[s] || 0) + 1;
    }

    const result = {
      ok: true,
      daily,
      weekly,
      by_status: byStatus,
    };

    cache.put('owner_dashboard_v1', JSON.stringify(result), 300);
    return result;
  } catch (e) {
    logError('getOwnerDashboard', e.message);
    return { ok: false, error: e.message };
  }
}

// ========== Preview / Test helpers ==========

function previewDailyAlerts_() {
  return runDailyAlerts();
}

function previewDailySummary_() {
  return runDailySummary();
}

function previewWeeklySummary_() {
  return runWeeklySummary();
}

/**
 * OEMStatus.gs — Vendor อัปเดต status ของ job
 *
 * Vendor only — ห้าม vendor A อัปเดต job ของ vendor B
 */

// ลำดับ status — vendor ห้ามถอยกลับ (ป้องกัน vendor ส่ง received แล้วเปลี่ยน material_received)
const OEM_STATUS_ORDER = ['material_received', 'in_progress', 'shipped_back', 'received'];

function updateOEMStatus(payload) {
  try {
    const lineUserId = payload && payload.lineUserId;
    if (!isVendor(lineUserId)) return { ok: false, error: 'not_vendor' };

    const jobId = payload && payload.job_id;
    const status = payload.status;
    if (!jobId) return { ok: false, error: 'missing_job_id' };
    const newIdx = OEM_STATUS_ORDER.indexOf(status);
    if (newIdx === -1) return { ok: false, error: 'invalid_status' };

    const vendorId = getVendorId(lineUserId);
    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));

    // ตรวจ job เป็นของ vendor นี้จริงไหม
    const ref = findJobRow_(ss, jobId);
    if (!ref) return { ok: false, error: 'job_not_found' };

    const headers = ss.getSheetByName('Job_Orders').getDataRange().getValues()[0];
    const job = rowToJobObject_(headers, ref.row);

    if (job.vendor_type !== 'oem' || job.oem_vendor_id !== vendorId) {
      return { ok: false, error: 'forbidden' };
    }

    // state machine: ห้ามถอยกลับ — เปรียบเทียบกับ last update
    const updSheet = ss.getSheetByName('OEM_Status_Updates');
    const updData = updSheet.getDataRange().getValues();
    let lastStatus = null;
    let lastIdx = -1;
    for (let i = 1; i < updData.length; i++) {
      if (updData[i][1] === jobId) {
        const idx = OEM_STATUS_ORDER.indexOf(updData[i][3]);
        if (idx > lastIdx) {
          lastIdx = idx;
          lastStatus = updData[i][3];
        }
      }
    }
    if (lastStatus && newIdx <= lastIdx) {
      return {
        ok: false,
        error: 'cannot_revert_status',
        current_status: lastStatus,
        requested: status,
      };
    }

    const now = new Date();
    const updateId = nextId(ss, 'OEM_Status_Updates', 'OEMU', true);

    // upload receipt ถ้ามี
    let receiptUrl = '';
    if (payload.receipt_image) {
      const yearMonth = Utilities.formatDate(now, 'Asia/Bangkok', 'yyyy-MM');
      const subPath = `${yearMonth}/oem-receipt`;
      const url = uploadImage(payload.receipt_image, subPath, `${updateId}.jpg`);
      receiptUrl = driveUrlToThumbnail_(url);
    }

    ss.getSheetByName('OEM_Status_Updates').appendRow([
      updateId, jobId, vendorId,
      status, payload.note || '', receiptUrl,
      lineUserId, formatISOBangkok(now),
    ]);

    // push → Owner
    try {
      const statusLabel = {
        'material_received': 'รับสารจากโรงงานเรียบร้อย',
        'in_progress': 'กำลังผลิต',
        'shipped_back': 'ส่งสินค้ากลับเรียบร้อย',
        'received': 'โรงงานรับของแล้ว',
      }[status] || status;

      pushToAllOwners([{
        type: 'flex',
        altText: `OEM update ${jobId}`,
        contents: {
          type: 'bubble',
          size: 'kilo',
          header: fcHeader_('OEM อัปเดต Status'),
          body: {
            type: 'box', layout: 'vertical', spacing: 'md', paddingAll: '16px',
            contents: [
              fcRow_('Job ID', jobId),
              fcRow_('Vendor', vendorId),
              fcRow_('Status', statusLabel, FC_PRIMARY),
              payload.note ? { type: 'text', text: payload.note, size: 'sm', wrap: true, margin: 'md' } : { type: 'filler' },
            ],
          },
          footer: fcFooter_(),
        },
      }]);
    } catch (e) {
      logWarn('updateOEMStatus_push_failed', e.message);
    }

    logInfo('updateOEMStatus', `${updateId} ${status}`);
    return { ok: true, update_id: updateId, receipt_url: receiptUrl };
  } catch (e) {
    logError('updateOEMStatus', e.message, payload);
    return { ok: false, error: e.message };
  }
}

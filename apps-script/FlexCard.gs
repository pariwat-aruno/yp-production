/**
 * FlexCard.gs — Flex Message templates
 *
 * Cards:
 *   - buildJobAssignedCard          : งานใหม่ → Staff
 *   - buildPendingOEMJobCard        : OEM job รออนุมัติ → Owner
 *   - buildJobReadyForFinalizeCard  : งานพร้อมปิดสมบูรณ์ → PM/Owner
 *   - buildAlertLowYieldCard        : yield ต่ำ → Owner
 *   - buildAlertStaleJobCard        : job ค้าง → Owner
 *   - buildAlertUpcomingDueCard     : OEM ใกล้กำหนดส่ง → Owner
 *   - buildDailySummaryCard         : สรุปรายวัน → Owner
 *   - buildWeeklySummaryCard        : สรุปรายสัปดาห์ → Owner
 *
 * Theme: cherry red #c8102e / #9a0c24 · no emoji ยกเว้น ⚠️
 */

const FC_PRIMARY = '#c8102e';
const FC_DARK = '#9a0c24';
const FC_TEXT = '#1a1a1a';
const FC_MUTED = '#757575';
const FC_WARN = '#d97706';
const FC_DANGER = '#b91c1c';
const FC_SUCCESS = '#10b981';

function fcHeader_(title) {
  const brand = getConfig('brand_name', 'YP Production');
  return {
    type: 'box',
    layout: 'vertical',
    backgroundColor: FC_PRIMARY,
    paddingAll: '16px',
    contents: [
      { type: 'text', text: brand, weight: 'bold', color: '#ffffff', size: 'xs' },
      { type: 'text', text: title, weight: 'bold', color: '#ffffff', size: 'lg', margin: 'sm' },
    ],
  };
}

function fcFooter_() {
  return {
    type: 'box',
    layout: 'vertical',
    backgroundColor: '#f5f5f5',
    paddingAll: '8px',
    contents: [{
      type: 'text',
      text: 'YP Production',
      size: 'xxs', color: FC_MUTED, align: 'center',
    }],
  };
}

function fcRow_(label, value, valueColor) {
  return {
    type: 'box',
    layout: 'horizontal',
    spacing: 'sm',
    contents: [
      { type: 'text', text: label, size: 'sm', color: FC_MUTED, flex: 3 },
      { type: 'text', text: String(value || '-'), size: 'sm', color: valueColor || FC_TEXT, flex: 5, wrap: true, weight: 'bold' },
    ],
  };
}

function fcGetScriptProp_(key) {
  return PropertiesService.getScriptProperties().getProperty(key) || '';
}

// ========== Cards ==========

function buildJobAssignedCard(args) {
  return {
    type: 'bubble',
    size: 'kilo',
    header: fcHeader_('งานผลิตใหม่'),
    body: {
      type: 'box',
      layout: 'vertical',
      spacing: 'md',
      paddingAll: '16px',
      contents: [
        { type: 'text', text: args.material_name, weight: 'bold', size: 'xl', color: FC_TEXT, wrap: true },
        {
          type: 'box', layout: 'baseline',
          contents: [
            { type: 'text', text: String(args.qty), size: 'xxl', color: FC_PRIMARY, weight: 'bold', flex: 0 },
            { type: 'text', text: ` ${args.unit}`, size: 'md', color: FC_MUTED, flex: 0 },
          ],
        },
        { type: 'separator', margin: 'md' },
        fcRow_('Job ID', args.job_id),
      ],
    },
    footer: {
      type: 'box', layout: 'vertical', paddingAll: '12px',
      contents: [{
        type: 'button', style: 'primary', color: FC_PRIMARY,
        action: {
          type: 'uri', label: 'เปิดดูงาน',
          uri: `https://liff.line.me/${fcGetScriptProp_('LIFF_ID_MY_JOBS')}`,
        },
      }],
    },
  };
}

function buildReworkRequestCard(args) {
  return {
    type: 'bubble',
    size: 'mega',
    header: fcHeader_('⚠️ ขอ Rework'),
    body: {
      type: 'box', layout: 'vertical', spacing: 'md', paddingAll: '16px',
      contents: [
        fcRow_('Job ID', args.job_id),
        fcRow_('ปัจจุบัน', args.from_stage),
        fcRow_('ขอกลับไป', args.back_to_stage, FC_PRIMARY),
        fcRow_('ผู้ขอ', args.requester_name),
        { type: 'separator', margin: 'md' },
        { type: 'text', text: 'เหตุผล:', size: 'xs', color: FC_MUTED, margin: 'md' },
        { type: 'text', text: args.reason, size: 'sm', wrap: true, color: FC_TEXT },
        { type: 'separator', margin: 'md' },
        fcRow_('Pending', args.pending_id),
      ],
    },
    footer: {
      type: 'box', layout: 'vertical', paddingAll: '12px',
      contents: [{
        type: 'button', style: 'primary', color: FC_PRIMARY,
        action: {
          type: 'uri', label: 'เปิด admin → Approvals',
          uri: `https://liff.line.me/${fcGetScriptProp_('LIFF_ID_OWNER_ADMIN')}?tab=approvals`,
        },
      }],
    },
  };
}

function buildPendingOEMJobCard(args) {
  return {
    type: 'bubble',
    size: 'kilo',
    header: fcHeader_('OEM Job รออนุมัติ'),
    body: {
      type: 'box', layout: 'vertical', spacing: 'md', paddingAll: '16px',
      contents: [
        { type: 'text', text: args.material_name, weight: 'bold', size: 'xl', color: FC_TEXT, wrap: true },
        {
          type: 'box', layout: 'baseline',
          contents: [
            { type: 'text', text: String(args.qty), size: 'xxl', color: FC_PRIMARY, weight: 'bold', flex: 0 },
            { type: 'text', text: ` ${args.unit}`, size: 'md', color: FC_MUTED, flex: 0 },
          ],
        },
        { type: 'separator', margin: 'md' },
        fcRow_('Job ID', args.job_id),
        fcRow_('Vendor', args.vendor_id),
        fcRow_('Pending', args.pending_id),
      ],
    },
    footer: {
      type: 'box', layout: 'vertical', paddingAll: '12px',
      contents: [{
        type: 'button', style: 'primary', color: FC_PRIMARY,
        action: {
          type: 'uri', label: 'เปิด admin เพื่ออนุมัติ',
          uri: `https://liff.line.me/${fcGetScriptProp_('LIFF_ID_OWNER_ADMIN')}?tab=approvals`,
        },
      }],
    },
  };
}

function buildJobReadyForFinalizeCard(args) {
  const yieldPct = (args.qty_actual / args.qty_planned) * 100;
  const yieldColor = yieldPct < 95 ? FC_WARN : FC_SUCCESS;
  return {
    type: 'bubble',
    size: 'kilo',
    header: fcHeader_('งานพร้อมปิดสมบูรณ์'),
    body: {
      type: 'box', layout: 'vertical', spacing: 'md', paddingAll: '16px',
      contents: [
        fcRow_('Job ID', args.job_id),
        fcRow_('ปริมาณตามแผน', `${args.qty_planned} ${args.unit}`),
        fcRow_('ผลิตจริง', `${args.qty_actual} ${args.unit}`, FC_TEXT),
        fcRow_('Yield', `${yieldPct.toFixed(1)} %`, yieldColor),
        fcRow_('ผู้ปิดงาน', args.actor_name),
      ],
    },
    footer: {
      type: 'box', layout: 'vertical', paddingAll: '12px',
      contents: [{
        type: 'button', style: 'primary', color: FC_PRIMARY,
        action: {
          type: 'uri', label: 'เปิดดูเพื่อ Finalize',
          uri: `https://liff.line.me/${fcGetScriptProp_('LIFF_ID_FINALIZE')}`,
        },
      }],
    },
  };
}

function buildAlertLowYieldCard(args) {
  return {
    type: 'bubble',
    size: 'kilo',
    header: fcHeader_('⚠️ Yield ต่ำ'),
    body: {
      type: 'box', layout: 'vertical', spacing: 'md', paddingAll: '16px',
      contents: [
        { type: 'text', text: `Job ${args.job_id}`, weight: 'bold', size: 'md', color: FC_TEXT },
        { type: 'separator', margin: 'sm' },
        fcRow_('ตามแผน', `${args.qty_planned} ${args.unit}`),
        fcRow_('ผลิตจริง', `${args.qty_actual} ${args.unit}`),
        fcRow_('Yield', `${args.yield_pct.toFixed(1)} %`, FC_DANGER),
        {
          type: 'text', margin: 'md',
          text: 'ตรวจสอบกระบวนการผลิต อาจมีของเสีย หรือการสูญเสียระหว่างผลิต',
          size: 'xs', color: FC_MUTED, wrap: true,
        },
      ],
    },
    footer: fcFooter_(),
  };
}

function buildAlertStaleJobCard(items) {
  const rows = items.slice(0, 10).map(it => ({
    type: 'box', layout: 'vertical', spacing: 'xs', margin: 'md',
    contents: [
      { type: 'text', text: it.job_id, size: 'sm', weight: 'bold', color: FC_TEXT },
      {
        type: 'box', layout: 'baseline',
        contents: [
          { type: 'text', text: `ค้าง ${it.days_ago} วัน`, size: 'xs', color: FC_DANGER, weight: 'bold', flex: 4 },
          { type: 'text', text: it.material_name, size: 'xs', color: FC_MUTED, flex: 5, align: 'end' },
        ],
      },
      { type: 'separator', margin: 'sm', color: '#eeeeee' },
    ],
  }));

  return {
    type: 'bubble',
    size: 'mega',
    header: fcHeader_(`⚠️ งานค้าง (${items.length} รายการ)`),
    body: {
      type: 'box', layout: 'vertical', paddingAll: '16px',
      contents: [
        {
          type: 'text',
          text: `พบงาน ${items.length} รายการ ที่ยังไม่ได้เริ่มผลิต`,
          size: 'xs', color: FC_MUTED, wrap: true,
        },
        ...rows,
      ],
    },
    footer: fcFooter_(),
  };
}

function buildAlertUpcomingDueCard(items) {
  const rows = items.slice(0, 10).map(it => {
    const overdue = it.days_left < 0;
    const dueLabel = overdue
      ? `เกิน ${Math.abs(it.days_left)} วัน`
      : (it.days_left === 0 ? 'ครบกำหนดวันนี้' : `อีก ${it.days_left} วัน`);
    return {
      type: 'box', layout: 'vertical', spacing: 'xs', margin: 'md',
      contents: [
        { type: 'text', text: it.job_id, size: 'sm', weight: 'bold', color: FC_TEXT },
        {
          type: 'box', layout: 'baseline',
          contents: [
            { type: 'text', text: it.vendor_name, size: 'xs', color: FC_MUTED, flex: 5 },
            { type: 'text', text: dueLabel, size: 'xs', color: overdue ? FC_WARN : FC_PRIMARY, weight: 'bold', flex: 4, align: 'end' },
          ],
        },
        { type: 'text', text: `กำหนดส่ง ${it.due_date}`, size: 'xxs', color: FC_MUTED, margin: 'xs' },
        { type: 'separator', margin: 'sm', color: '#eeeeee' },
      ],
    };
  });

  return {
    type: 'bubble',
    size: 'mega',
    header: fcHeader_(`⚠️ OEM ใกล้กำหนดส่ง (${items.length})`),
    body: {
      type: 'box', layout: 'vertical', paddingAll: '16px',
      contents: [
        {
          type: 'text',
          text: 'OEM job ที่ครบกำหนดส่งภายใน 3 วัน',
          size: 'xs', color: FC_MUTED, wrap: true,
        },
        ...rows,
      ],
    },
    footer: fcFooter_(),
  };
}

function buildDailySummaryCard(stats) {
  return {
    type: 'bubble',
    size: 'kilo',
    header: fcHeader_('สรุปรายวัน'),
    body: {
      type: 'box', layout: 'vertical', spacing: 'md', paddingAll: '16px',
      contents: [
        fcRow_('Job สร้างใหม่', stats.created),
        fcRow_('กำลังผลิต', stats.in_progress),
        fcRow_('ปิดสมบูรณ์วันนี้', stats.finalized),
        fcRow_('ค้างรออนุมัติ', stats.pending_approval, stats.pending_approval > 0 ? FC_WARN : FC_TEXT),
        fcRow_('Yield avg วันนี้', `${stats.avg_yield.toFixed(1)} %`),
      ],
    },
    footer: fcFooter_(),
  };
}

function buildWeeklySummaryCard(stats) {
  return {
    type: 'bubble',
    size: 'kilo',
    header: fcHeader_('สรุปรายสัปดาห์'),
    body: {
      type: 'box', layout: 'vertical', spacing: 'md', paddingAll: '16px',
      contents: [
        fcRow_('Job ทั้งหมด', stats.total),
        fcRow_('In-house', stats.in_house),
        fcRow_('OEM', stats.oem),
        fcRow_('Yield avg', `${stats.avg_yield.toFixed(1)} %`),
        fcRow_('ผลผลิตรวม', `${stats.total_qty.toFixed(1)} kg`),
      ],
    },
    footer: fcFooter_(),
  };
}

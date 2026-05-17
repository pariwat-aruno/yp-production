/**
 * camera.js — บังคับใช้กล้องสด (getUserMedia) ห้ามเลือกรูปเดิม
 *
 * usage:
 *   const cam = await startCamera(videoEl, 'environment');
 *   const base64 = captureFromVideoWithStamp(videoEl, 'รูปที่ 1');
 *   stopCamera(cam);
 */

import { CONFIG } from './config.js';

export async function startCamera(videoEl, facing = 'user') {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('เบราว์เซอร์ไม่รองรับกล้อง');
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      facingMode: facing,
      width:  { ideal: 1280 },
      height: { ideal: 1280 },
    },
    audio: false,
  });
  videoEl.srcObject = stream;
  videoEl.setAttribute('playsinline', '');
  videoEl.muted = true;
  await videoEl.play();
  return stream;
}

export function captureFromVideo(videoEl, maxWidth = 1280, quality = 0.85) {
  const w = videoEl.videoWidth;
  const h = videoEl.videoHeight;
  if (!w || !h) throw new Error('กล้องยังไม่พร้อม');
  const ratio = Math.min(maxWidth / w, 1);
  const canvas = document.createElement('canvas');
  canvas.width  = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  canvas.getContext('2d').drawImage(videoEl, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}

/**
 * จับรูปจากกล้อง + ฝัง stamp 3 บรรทัดลงในรูป (tamper-resistant)
 *
 * opts: {
 *   stageLabel: string  // เช่น "ชั่งตวง"
 *   batchNo:    string  // เช่น "JOB-20260517-0008"
 *   actorName:  string  // เช่น "มาลี"
 * }
 *
 * Stamp:
 *   {stageLabel} · {batchNo}
 *   {actorName} · {YYYY-MM-DD HH:mm:ss}
 *   YP PRODUCTION
 */
export function captureFromVideoWithStamp(videoEl, opts, maxWidth = 1280, quality = 0.85) {
  const w = videoEl.videoWidth;
  const h = videoEl.videoHeight;
  if (!w || !h) throw new Error('กล้องยังไม่พร้อม');
  const ratio = Math.min(maxWidth / w, 1);
  const canvas = document.createElement('canvas');
  canvas.width  = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);

  // backward-compat: ถ้า opts เป็น string → ใช้เป็น stageLabel (legacy)
  if (typeof opts === 'string') opts = { stageLabel: opts };
  opts = opts || {};

  const now = new Date();
  const tzOpts = { timeZone: 'Asia/Bangkok', hour12: false };
  const dateStr = now.toLocaleDateString('en-CA', { ...tzOpts, year: 'numeric', month: '2-digit', day: '2-digit' });
  const timeStr = now.toLocaleTimeString('en-GB',  { ...tzOpts, hour: '2-digit', minute: '2-digit', second: '2-digit' });

  // 3 lines
  const line1 = [opts.stageLabel, opts.batchNo].filter(Boolean).join(' · ');
  const line2 = [opts.actorName, `${dateStr} ${timeStr}`].filter(Boolean).join(' · ');
  const brand = CONFIG.BRAND_NAME || 'YP Production';

  const fontSize = Math.max(16, Math.round(canvas.width / 32));
  const padX = Math.round(canvas.width * 0.025);
  const padY = Math.round(fontSize * 0.55);
  const lineH = fontSize + padY;
  const bandH = lineH * 3 + padY;  // 3 บรรทัด

  // semi-transparent dark band ที่ bottom
  ctx.fillStyle = 'rgba(17, 24, 39, 0.78)';
  ctx.fillRect(0, canvas.height - bandH, canvas.width, bandH);

  ctx.textBaseline = 'top';

  // line 1: stage · batch (เด่นสุด)
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold ' + fontSize + 'px -apple-system, "Helvetica Neue", "Sukhumvit Set", sans-serif';
  ctx.fillText(line1, padX, canvas.height - bandH + padY * 0.6);

  // line 2: actor · datetime
  ctx.fillStyle = '#f5f5f5';
  ctx.font = Math.round(fontSize * 0.82) + 'px -apple-system, "Helvetica Neue", "Sukhumvit Set", sans-serif';
  ctx.fillText(line2, padX, canvas.height - bandH + lineH + padY * 0.4);

  // line 3: brand (เล็ก)
  ctx.fillStyle = '#fbeaed';
  ctx.font = Math.round(fontSize * 0.65) + 'px -apple-system, "Helvetica Neue", "Sukhumvit Set", sans-serif';
  ctx.fillText(brand, padX, canvas.height - bandH + lineH * 2 + padY * 0.3);

  return canvas.toDataURL('image/jpeg', quality);
}

export function stopCamera(stream) {
  if (!stream) return;
  stream.getTracks().forEach(function (t) { t.stop(); });
}
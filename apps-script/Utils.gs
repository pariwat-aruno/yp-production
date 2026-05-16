/**
 * Utils.gs — helper พื้นฐาน (datetime + format)
 */

/** ปัจจุบันใน Asia/Bangkok ISO 8601 — '2026-05-09T15:30:45+07:00' */
function nowBangkok() {
  return Utilities.formatDate(new Date(), 'Asia/Bangkok', "yyyy-MM-dd'T'HH:mm:ssXXX");
}

/**
 * format Date เป็น ISO 8601 +07:00 (ใช้ใน timestamp ทุกที่)
 */
function formatISOBangkok(date) {
  if (!date) date = new Date();
  if (!(date instanceof Date)) date = new Date(date);
  return Utilities.formatDate(date, 'Asia/Bangkok', "yyyy-MM-dd'T'HH:mm:ssXXX");
}

/** วันที่ปัจจุบันใน Asia/Bangkok format yyyy-MM-dd */
function todayBangkok() {
  return Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd');
}

/** เดือนปัจจุบัน format yyyy-MM */
function thisMonthBangkok() {
  return Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM');
}

function padLeft_(n, width) {
  let s = String(n);
  while (s.length < width) s = '0' + s;
  return s;
}

/** format วันที่+เวลาเป็นไทยอ่านง่าย: "10 พ.ค. 2026 เวลา 17:05 น." */
function formatThaiDateTime(d) {
  d = d || new Date();
  const months = ['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];
  const day = Utilities.formatDate(d, 'Asia/Bangkok', 'd');
  const monthIdx = Number(Utilities.formatDate(d, 'Asia/Bangkok', 'M')) - 1;
  const year = Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy');
  const time = Utilities.formatDate(d, 'Asia/Bangkok', 'HH:mm');
  return day + ' ' + months[monthIdx] + ' ' + year + ' เวลา ' + time + ' น.';
}
/**
 * DriveStore.gs — upload base64 → Drive → return URL
 *
 * Pattern: DRIVE_FOLDER_ID (root) → <year-month> → <qc|oem-receipt>
 */

function uploadImage(base64, subPath, filename) {
  if (!base64) throw new Error('uploadImage: base64 ว่าง');
  if (!filename) throw new Error('uploadImage: filename ว่าง');
  if (!subPath) throw new Error('uploadImage: subPath ว่าง');

  const rootId = PropertiesService.getScriptProperties().getProperty('DRIVE_FOLDER_ID');
  if (!rootId) throw new Error('DRIVE_FOLDER_ID not set');

  // navigate / create subfolders
  const parts = subPath.split('/').filter(s => s.length > 0);
  let folder = DriveApp.getFolderById(rootId);
  parts.forEach(name => {
    folder = getOrCreateSubfolder_(folder, name);
  });

  // decode base64
  let raw = base64;
  let mimeType = 'image/jpeg';
  const m = base64.match(/^data:([^;]+);base64,(.+)$/);
  if (m) {
    mimeType = m[1];
    raw = m[2];
  }

  let bytes;
  try {
    bytes = Utilities.base64Decode(raw);
  } catch (err) {
    logError('uploadImage', 'base64 decode failed', { filename: filename });
    throw new Error('invalid_base64');
  }

  const blob = Utilities.newBlob(bytes, mimeType, filename);
  const file = folder.createFile(blob);

  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (err) {
    logWarn('uploadImage', 'setSharing failed: ' + err.message);
  }

  return file.getUrl();
}

function getOrCreateSubfolder_(parent, name) {
  const it = parent.getFoldersByName(name);
  if (it.hasNext()) return it.next();
  return parent.createFolder(name);
}

/**
 * แปลง Drive URL → thumbnail
 */
function driveUrlToThumbnail_(url) {
  const match = url && url.match(/[?&/]id=([^&]+)|\/file\/d\/([^\/]+)/);
  if (!match) return url;
  const id = match[1] || match[2];
  return `https://drive.google.com/thumbnail?id=${id}&sz=w800`;
}

'use strict';

function sanitizeSegment(str, fallback = 'story') {
  const cleaned = String(str || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/\.+$/g, '')
    .trim();
  return cleaned || fallback;
}

function formatTimestamp(unixSeconds) {
  const d = unixSeconds ? new Date(unixSeconds * 1000) : new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-` +
    `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  );
}

function guessExtension(item) {
  try {
    const u = new URL(item.url);
    const pathname = u.pathname.toLowerCase();
    if (item.mediaType === 'video') {
      if (pathname.endsWith('.webm')) return 'webm';
      return 'mp4';
    }
    if (pathname.endsWith('.webp')) return 'webp';
    if (pathname.endsWith('.png')) return 'png';
    if (pathname.endsWith('.jpeg')) return 'jpeg';
    return 'jpg';
  } catch {
    return item.mediaType === 'video' ? 'mp4' : 'jpg';
  }
}

function buildFilename(item, index, total = 1) {
  const username = sanitizeSegment(item.username || 'instagram_user', 'instagram_user');
  const stamp = formatTimestamp(item.takenAt);
  const slideTag =
    item.slideIndex != null
      ? `_${String(item.slideIndex + 1).padStart(2, '0')}`
      : total > 1
      ? `_${String(index + 1).padStart(2, '0')}`
      : '';
  const idPart = sanitizeSegment(item.shortcode || item.pk || String(index + 1), String(index + 1));
  const pk = sanitizeSegment(item.pk || '', '');
  const suffix = pk && pk !== idPart ? `${idPart}_${pk}` : idPart;
  const ext = guessExtension(item);
  return `IG-Snap/${username}_${stamp}${slideTag}_${suffix}.${ext}`;
}

function downloadSingle(item, index, total = 1) {
  return new Promise((resolve, reject) => {
    if (!item?.url || !/^https?:\/\//i.test(item.url)) {
      reject(new Error('URL media không hợp lệ.'));
      return;
    }

    const filename = buildFilename(item, index, total);
    chrome.downloads.download(
      {
        url: item.url,
        filename,
        conflictAction: 'uniquify',
        saveAs: false,
      },
      (downloadId) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (typeof downloadId !== 'number') {
          reject(new Error('Không thể khởi tạo tải xuống.'));
          return;
        }
        resolve({ downloadId, filename });
      }
    );
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== 'IG_SNAP_DOWNLOAD') return false;

  const items = Array.isArray(message.items) ? message.items : [];
  if (items.length === 0) {
    sendResponse({ ok: false, error: 'Không có ảnh hoặc video nào để tải.' });
    return false;
  }

  (async () => {
    let started = 0;
    const errors = [];

    for (let i = 0; i < items.length; i++) {
      try {
        await downloadSingle(items[i], i, items.length);
        started++;
        // Small delay between batch items so Chrome download manager stays responsive
        if (items.length > 1 && i < items.length - 1) {
          await new Promise((r) => setTimeout(r, 180));
        }
      } catch (err) {
        errors.push(err?.message || 'Download error');
      }
    }

    if (started === 0) {
      sendResponse({ ok: false, error: errors[0] || 'Tải xuống thất bại.' });
    } else {
      sendResponse({ ok: true, started, total: items.length, errors });
    }
  })();

  return true;
});

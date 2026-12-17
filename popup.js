'use strict';

const loadingState = document.getElementById('loadingState');
const emptyState = document.getElementById('emptyState');
const storyView = document.getElementById('storyView');
const currentCard = document.getElementById('currentCard');
const currentThumb = document.getElementById('currentThumb');
const currentTypeBadge = document.getElementById('currentTypeBadge');
const currentUsername = document.getElementById('currentUsername');
const currentRes = document.getElementById('currentRes');
const currentTime = document.getElementById('currentTime');
const downloadCurrentBtn = document.getElementById('downloadCurrentBtn');
const reelSection = document.getElementById('reelSection');
const reelTitle = document.getElementById('reelTitle');
const reelGrid = document.getElementById('reelGrid');
const downloadAllBtn = document.getElementById('downloadAllBtn');
const refreshBtn = document.getElementById('refreshBtn');
const openIgBtn = document.getElementById('openIgBtn');
const statusFooter = document.getElementById('statusFooter');

let activeTabId = null;
let currentState = null;

function setFooter(text, isError = false) {
  if (!text) {
    statusFooter.classList.add('hidden');
    return;
  }
  statusFooter.textContent = text;
  statusFooter.classList.toggle('is-error', isError);
  statusFooter.classList.remove('hidden');
}

function formatTime(unixSec) {
  if (!unixSec) return 'Đang xem';
  const d = new Date(unixSec * 1000);
  return d.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
  });
}

function formatRes(item) {
  if (item?.width && item?.height) {
    return `${item.width}×${item.height}`;
  }
  return 'HD';
}

function showView(mode) {
  loadingState.classList.toggle('hidden', mode !== 'loading');
  emptyState.classList.toggle('hidden', mode !== 'empty');
  storyView.classList.toggle('hidden', mode !== 'story');
}

async function downloadItems(items, triggerBtn) {
  if (!items || items.length === 0) {
    setFooter('Không có ảnh hoặc video hợp lệ để tải.', true);
    return;
  }

  if (triggerBtn) triggerBtn.disabled = true;
  setFooter('Đang gửi yêu cầu tải xuống ở độ phân giải cao nhất...');

  try {
    const res = await chrome.runtime.sendMessage({
      type: 'IG_SNAP_DOWNLOAD',
      items,
    });
    if (res?.ok) {
      if (items.length === 1) {
        const item = items[0];
        setFooter(`Đã bắt đầu tải ${item.mediaType === 'video' ? 'video' : 'ảnh'} (${formatRes(item)}) vào Downloads/IG-Snap.`);
      } else {
        setFooter(`Đã bắt đầu tải ${res.started}/${items.length} tệp vào thư mục Downloads/IG-Snap.`);
      }
    } else {
      setFooter(res?.error || 'Không thể tải xuống.', true);
    }
  } catch (err) {
    setFooter(`Lỗi: ${err?.message || 'Không rõ'}`, true);
  } finally {
    if (triggerBtn) triggerBtn.disabled = false;
  }
}

function renderState(state) {
  currentState = state;
  const isSupported = state && (state.mode === 'story' || state.mode === 'post' || state.isStoryPage || state.isPostPage);
  if (!isSupported) {
    showView('empty');
    return;
  }

  const isPost = state.mode === 'post' || state.isPostPage;
  const currentItem = state.currentItem;
  const reelItems = Array.isArray(state.items)
    ? state.items
    : Array.isArray(state.reelItems)
    ? state.reelItems
    : [];

  if (!currentItem && reelItems.length === 0) {
    showView('empty');
    setFooter('Chưa bắt được dữ liệu media. Hãy bấm nút Làm mới hoặc tải lại trang.', true);
    return;
  }

  showView('story');

  if (currentItem) {
    currentCard.classList.remove('hidden');
    currentThumb.src = currentItem.thumbUrl || currentItem.imageUrl || '';
    currentThumb.onerror = () => {
      currentThumb.removeAttribute('src');
    };
    currentTypeBadge.textContent = currentItem.mediaType === 'video' ? 'VIDEO' : 'ẢNH';
    const uname =
      currentItem.username ||
      state.context?.username ||
      (state.context?.isHighlight ? 'highlight' : 'instagram');
    currentUsername.textContent = `@${uname}`;
    currentRes.textContent = formatRes(currentItem);
    currentTime.textContent = currentItem.takenAt
      ? `Đăng lúc ${formatTime(currentItem.takenAt)}`
      : isPost
      ? 'Bài viết / Reel'
      : 'Đang xem';
    downloadCurrentBtn.textContent =
      currentItem.mediaType === 'video'
        ? `Tải Video gốc (${formatRes(currentItem)})`
        : `Tải Ảnh gốc (${formatRes(currentItem)})`;
  } else {
    currentCard.classList.add('hidden');
  }

  if (reelItems.length > 0) {
    reelSection.classList.remove('hidden');
    reelTitle.textContent = isPost
      ? `Trong bài viết (${reelItems.length})`
      : `Tất cả Story (${reelItems.length})`;
    reelGrid.innerHTML = '';

    for (const item of reelItems) {
      const card = document.createElement('div');
      card.className = 'reel-item';
      if (currentItem && item.pk === currentItem.pk) {
        card.classList.add('is-active');
      }

      const img = document.createElement('img');
      img.alt = item.mediaType === 'video' ? 'Video' : 'Ảnh';
      img.src = item.thumbUrl || item.imageUrl || '';
      img.loading = 'lazy';
      img.onerror = () => {
        img.removeAttribute('src');
      };

      const overlay = document.createElement('div');
      overlay.className = 'reel-item-overlay';

      const meta = document.createElement('div');
      meta.className = 'reel-item-meta';
      meta.innerHTML = `<span>${item.mediaType === 'video' ? 'VID' : 'IMG'}</span><span>${item.width ? `${item.width}p` : 'HD'}</span>`;

      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.className = 'reel-item-dl';
      dlBtn.textContent = 'Tải về';
      dlBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        downloadItems([item], dlBtn);
      });

      overlay.appendChild(meta);
      overlay.appendChild(dlBtn);
      card.appendChild(img);
      card.appendChild(overlay);
      reelGrid.appendChild(card);
    }
  } else {
    reelSection.classList.add('hidden');
  }
}

async function loadActiveTabState(forceRefresh = false) {
  setFooter('');
  showView('loading');
  if (forceRefresh) refreshBtn.classList.add('spinning');

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url || !/^https:\/\/(www\.)?instagram\.com\//i.test(tab.url)) {
      showView('empty');
      return;
    }

    activeTabId = tab.id;
    const response = await chrome.tabs.sendMessage(activeTabId, {
      type: forceRefresh ? 'IG_SNAP_REFRESH_STORY' : 'IG_SNAP_GET_STATE',
    });
    renderState(response);
  } catch {
    showView('empty');
  } finally {
    refreshBtn.classList.remove('spinning');
  }
}

downloadCurrentBtn.addEventListener('click', () => {
  if (currentState?.currentItem) {
    downloadItems([currentState.currentItem], downloadCurrentBtn);
  }
});

downloadAllBtn.addEventListener('click', () => {
  const list = currentState?.reelItems?.length
    ? currentState.reelItems
    : currentState?.currentItem
    ? [currentState.currentItem]
    : [];
  downloadItems(list, downloadAllBtn);
});

refreshBtn.addEventListener('click', () => loadActiveTabState(true));

openIgBtn.addEventListener('click', () => {
  chrome.tabs.create({ url: 'https://www.instagram.com/' });
});

loadActiveTabState(false);

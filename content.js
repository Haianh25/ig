(() => {
  'use strict';

  if (window.__igSnapContentLoaded) return;
  window.__igSnapContentLoaded = true;

  const itemsByPk = new Map();
  const reelsByUsername = new Map(); // username.toLowerCase() -> string[] (pks)
  const reelsById = new Map();       // reelId -> string[] (pks)
  const postsByShortcode = new Map(); // shortcode -> string[] (pks)
  const pendingFetches = new Map();
  const lastAutoFetchAt = new Map();

  let widgetEl = null;
  let primaryBtn = null;
  let allBtn = null;
  let toastEl = null;
  let toastTimer = null;
  let lastUrl = '';

  function safeFilenameFromUrl(url) {
    try {
      const u = new URL(url);
      const parts = u.pathname.split('/').filter(Boolean);
      return parts[parts.length - 1] || '';
    } catch {
      return '';
    }
  }

  function extractShortcodeFromHref(href) {
    if (!href || typeof href !== 'string') return '';
    const m = href.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/);
    return m ? m[1] : '';
  }

  function parseRoute(pathname = window.location.pathname) {
    // 1. Story Highlight
    const hl = pathname.match(/^\/stories\/highlights\/([^/]+)(?:\/(\d+))?/);
    if (hl) {
      return {
        mode: 'story',
        isStoryPage: true,
        isPostPage: false,
        isHighlight: true,
        highlightId: hl[1],
        username: '',
        storyPk: hl[2] || null,
        shortcode: '',
        reelKey: `highlight:${hl[1]}`,
      };
    }

    // 2. User Story
    const userMatch = pathname.match(/^\/stories\/([^/]+)(?:\/(\d+))?/);
    if (userMatch) {
      return {
        mode: 'story',
        isStoryPage: true,
        isPostPage: false,
        isHighlight: false,
        highlightId: '',
        username: userMatch[1],
        storyPk: userMatch[2] || null,
        shortcode: '',
        reelKey: userMatch[1].toLowerCase(),
      };
    }

    // 3. Post / Reel / TV URL (/p/CODE/, /user/p/CODE/, /reel/CODE/, /reels/CODE/, /tv/CODE/)
    const postMatch = pathname.match(/^\/(?:[^/]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/);
    if (postMatch) {
      return {
        mode: 'post',
        isStoryPage: false,
        isPostPage: true,
        isHighlight: false,
        highlightId: '',
        username: '',
        storyPk: null,
        postType: postMatch[1],
        shortcode: postMatch[2],
      };
    }

    return {
      mode: 'other',
      isStoryPage: false,
      isPostPage: false,
      isHighlight: false,
      highlightId: '',
      username: '',
      storyPk: null,
      shortcode: '',
    };
  }

  function ingestData(msg) {
    if (Array.isArray(msg.items)) {
      for (const item of msg.items) {
        if (item?.pk) {
          itemsByPk.set(item.pk, item);
        }
      }
    }
    if (msg.reelsByUsername && typeof msg.reelsByUsername === 'object') {
      for (const [uname, pks] of Object.entries(msg.reelsByUsername)) {
        if (Array.isArray(pks) && pks.length > 0) {
          const prev = reelsByUsername.get(uname) || [];
          reelsByUsername.set(uname, Array.from(new Set([...prev, ...pks])));
        }
      }
    }
    if (msg.reelsById && typeof msg.reelsById === 'object') {
      for (const [rid, pks] of Object.entries(msg.reelsById)) {
        if (Array.isArray(pks) && pks.length > 0) {
          const prev = reelsById.get(rid) || [];
          reelsById.set(rid, Array.from(new Set([...prev, ...pks])));
        }
      }
    }
    if (msg.postsByShortcode && typeof msg.postsByShortcode === 'object') {
      for (const [sc, pks] of Object.entries(msg.postsByShortcode)) {
        if (Array.isArray(pks) && pks.length > 0) {
          const prev = postsByShortcode.get(sc) || [];
          postsByShortcode.set(sc, Array.from(new Set([...prev, ...pks])));
        }
      }
    }
    updateWidget();
    refreshAllPostBars();
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.source !== 'IG_SNAP_INTERCEPTOR') return;

    if (msg.type === 'STORIES_DATA') {
      ingestData(msg);
    } else if (msg.type === 'FETCH_RESULT' && msg.requestId) {
      const resolver = pendingFetches.get(msg.requestId);
      if (resolver) {
        pendingFetches.delete(msg.requestId);
        resolver(msg);
      }
    }
  });

  function sendInterceptorFetch(type, payload) {
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingFetches.delete(requestId);
        resolve({ ok: false, error: 'Timeout' });
      }, 9000);

      pendingFetches.set(requestId, (res) => {
        clearTimeout(timer);
        resolve(res);
      });

      window.postMessage(
        {
          source: 'IG_SNAP_CONTENT',
          type,
          requestId,
          ...payload,
        },
        '*'
      );
    });
  }

  function requestFetchStory(ctx) {
    if (!ctx.highlightId && !ctx.username) return Promise.resolve({ ok: false });
    return sendInterceptorFetch('FETCH_STORY', {
      username: ctx.username,
      highlightId: ctx.highlightId,
    });
  }

  function requestFetchPost(shortcode) {
    if (!shortcode) return Promise.resolve({ ok: false });
    return sendInterceptorFetch('FETCH_POST', { shortcode });
  }

  function maybeAutoFetch(ctx) {
    const now = Date.now();
    if (ctx.mode === 'story') {
      const key = ctx.isHighlight ? `hl:${ctx.highlightId}` : `u:${ctx.username.toLowerCase()}`;
      if (now - (lastAutoFetchAt.get(key) || 0) < 5000) return;
      lastAutoFetchAt.set(key, now);
      window.postMessage({ source: 'IG_SNAP_CONTENT', type: 'SCAN_SCRIPTS' }, '*');
      requestFetchStory(ctx);
    } else if (ctx.mode === 'post' && ctx.shortcode) {
      const key = `post:${ctx.shortcode}`;
      if (now - (lastAutoFetchAt.get(key) || 0) < 5000) return;
      lastAutoFetchAt.set(key, now);
      window.postMessage({ source: 'IG_SNAP_CONTENT', type: 'SCAN_SCRIPTS' }, '*');
      requestFetchPost(ctx.shortcode);
    }
  }

  function getReelItems(ctx) {
    let pks = [];
    if (ctx.isHighlight) {
      pks = reelsById.get(`highlight:${ctx.highlightId}`) || [];
    } else if (ctx.username) {
      pks = reelsByUsername.get(ctx.username.toLowerCase()) || [];
    }
    const items = pks.map((pk) => itemsByPk.get(pk)).filter(Boolean);
    items.sort((a, b) => (a.takenAt || 0) - (b.takenAt || 0));
    return items;
  }

  function getPostItems(shortcode) {
    if (!shortcode) return [];
    const pks = postsByShortcode.get(shortcode) || [];
    const items = pks.map((pk) => itemsByPk.get(pk)).filter(Boolean);
    items.sort((a, b) => {
      if (a.slideIndex != null && b.slideIndex != null) return a.slideIndex - b.slideIndex;
      return 0;
    });
    return items;
  }

  function isElementVisibleInCenter(el, containerRect = null) {
    const rect = el.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 120) return false;
    if (rect.bottom < 0 || rect.top > window.innerHeight) return false;
    if (rect.right < 0 || rect.left > window.innerWidth) return false;

    const cx = rect.left + rect.width / 2;
    if (containerRect) {
      const ccx = containerRect.left + containerRect.width / 2;
      return Math.abs(cx - ccx) < Math.max(80, containerRect.width * 0.28);
    }
    const vw = window.innerWidth;
    return Math.abs(cx - vw / 2) < Math.max(260, vw * 0.3);
  }

  function pickBestSrcsetUrl(img) {
    const srcset = img.getAttribute('srcset');
    if (!srcset) return img.currentSrc || img.src || '';
    const entries = srcset
      .split(',')
      .map((part) => {
        const pieces = part.trim().split(/\s+/);
        const url = pieces[0];
        const w = pieces[1] ? parseInt(pieces[1], 10) : 0;
        return { url, w: Number.isFinite(w) ? w : 0 };
      })
      .filter((e) => e.url && e.url.startsWith('http'));
    if (entries.length === 0) return img.currentSrc || img.src || '';
    entries.sort((a, b) => b.w - a.w);
    return entries[0].url;
  }

  function findDomMediaKeys(rootEl = document, containerRect = null) {
    const keys = [];
    const videos = Array.from(rootEl.querySelectorAll('video')).filter((el) =>
      isElementVisibleInCenter(el, containerRect)
    );
    for (const vid of videos) {
      if (vid.poster) {
        const fn = safeFilenameFromUrl(vid.poster);
        if (fn) keys.push(fn);
      }
      if (vid.src && vid.src.startsWith('http')) {
        const fn = safeFilenameFromUrl(vid.src);
        if (fn) keys.push(fn);
      }
    }

    const imgs = Array.from(rootEl.querySelectorAll('img')).filter((el) =>
      isElementVisibleInCenter(el, containerRect)
    );
    imgs.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return rb.width * rb.height - ra.width * ra.height;
    });
    for (const img of imgs) {
      const candidates = [img.currentSrc, img.src, pickBestSrcsetUrl(img)].filter(Boolean);
      for (const u of candidates) {
        const fn = safeFilenameFromUrl(u);
        if (fn) keys.push(fn);
      }
    }
    return { keys, imgs, videos };
  }

  function resolveCurrentStory(ctx) {
    if (ctx.mode !== 'story') return null;

    if (ctx.storyPk && itemsByPk.has(ctx.storyPk)) {
      return itemsByPk.get(ctx.storyPk);
    }

    const { keys, imgs, videos } = findDomMediaKeys(document);
    const reelItems = getReelItems(ctx);
    const searchPool = reelItems.length > 0 ? reelItems : Array.from(itemsByPk.values());

    for (const key of keys) {
      const found = searchPool.find((item) => Array.isArray(item.urlKeys) && item.urlKeys.includes(key));
      if (found) return found;
    }

    if (reelItems.length === 1) return reelItems[0];

    if (videos.length > 0 && videos[0].src?.startsWith('http')) {
      const vid = videos[0];
      return {
        pk: ctx.storyPk || String(Date.now()),
        kind: 'story',
        mediaType: 'video',
        url: vid.src,
        thumbUrl: vid.poster || '',
        width: vid.videoWidth || 0,
        height: vid.videoHeight || 0,
        username: ctx.username || 'highlight',
        takenAt: Math.floor(Date.now() / 1000),
        isDomFallback: true,
      };
    }

    if (imgs.length > 0 && videos.length === 0) {
      const img = imgs[0];
      const bestUrl = pickBestSrcsetUrl(img);
      if (bestUrl && bestUrl.startsWith('http')) {
        return {
          pk: ctx.storyPk || String(Date.now()),
          kind: 'story',
          mediaType: 'image',
          url: bestUrl,
          thumbUrl: bestUrl,
          width: img.naturalWidth || 0,
          height: img.naturalHeight || 0,
          username: ctx.username || 'highlight',
          takenAt: Math.floor(Date.now() / 1000),
          isDomFallback: true,
        };
      }
    }

    return null;
  }

  function resolveActivePostSlide(shortcode, articleEl = null) {
    const items = getPostItems(shortcode);
    if (items.length === 1) return items[0];

    const root = articleEl || document;
    const containerRect = articleEl ? articleEl.getBoundingClientRect() : null;
    const { keys, imgs, videos } = findDomMediaKeys(root, containerRect);

    if (items.length > 1) {
      for (const key of keys) {
        const found = items.find((item) => Array.isArray(item.urlKeys) && item.urlKeys.includes(key));
        if (found) return found;
      }
      return items[0];
    }

    // Fallback when API data hasn't arrived yet
    if (videos.length > 0 && videos[0].src?.startsWith('http')) {
      const vid = videos[0];
      return {
        pk: shortcode || String(Date.now()),
        kind: 'post',
        shortcode,
        mediaType: 'video',
        url: vid.src,
        thumbUrl: vid.poster || '',
        width: vid.videoWidth || 0,
        height: vid.videoHeight || 0,
        username: 'instagram',
        takenAt: Math.floor(Date.now() / 1000),
        isDomFallback: true,
      };
    }

    if (imgs.length > 0 && videos.length === 0) {
      const img = imgs[0];
      const bestUrl = pickBestSrcsetUrl(img);
      if (bestUrl && bestUrl.startsWith('http')) {
        return {
          pk: shortcode || String(Date.now()),
          kind: 'post',
          shortcode,
          mediaType: 'image',
          url: bestUrl,
          thumbUrl: bestUrl,
          width: img.naturalWidth || 0,
          height: img.naturalHeight || 0,
          username: 'instagram',
          takenAt: Math.floor(Date.now() / 1000),
          isDomFallback: true,
        };
      }
    }

    return null;
  }

  function findCenteredFeedArticle() {
    const articles = Array.from(document.querySelectorAll('article'));
    const vhCenter = window.innerHeight / 2;
    let best = null;
    let bestScore = Infinity;

    for (const art of articles) {
      const rect = art.getBoundingClientRect();
      if (rect.height < 180 || rect.bottom < 0 || rect.top > window.innerHeight) continue;
      const sc = extractArticleShortcode(art);
      if (!sc) continue;
      const dist = Math.abs(rect.top + rect.height / 2 - vhCenter);
      if (dist < bestScore) {
        bestScore = dist;
        best = { article: art, shortcode: sc };
      }
    }
    return best;
  }

  function showToast(message, isError = false) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.id = 'ig-snap-toast';
      document.documentElement.appendChild(toastEl);
    }
    toastEl.textContent = message;
    toastEl.classList.toggle('ig-snap-toast-error', isError);
    toastEl.classList.add('ig-snap-toast-show');

    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl?.classList.remove('ig-snap-toast-show');
    }, 3200);
  }

  function downloadSvg(cls = 'ig-snap-icon') {
    return `
      <svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 3v12m0 0l-4.5-4.5M12 15l4.5-4.5"/>
        <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>
      </svg>
    `;
  }

  async function triggerDownload(items, buttonsToDisable = []) {
    if (!items || items.length === 0) {
      showToast('Chưa lấy được dữ liệu media gốc.', true);
      return;
    }

    for (const btn of buttonsToDisable) btn?.setAttribute('disabled', 'true');
    if (buttonsToDisable.length === 0) {
      primaryBtn?.setAttribute('disabled', 'true');
      allBtn?.setAttribute('disabled', 'true');
    }

    try {
      const res = await chrome.runtime.sendMessage({
        type: 'IG_SNAP_DOWNLOAD',
        items,
      });
      if (res?.ok) {
        if (items.length === 1) {
          const item = items[0];
          const typeLabel = item.mediaType === 'video' ? 'video' : 'ảnh';
          const resLabel = item.width && item.height ? ` (${item.width}×${item.height})` : '';
          showToast(`Đang lưu ${typeLabel}${resLabel}...`);
        } else {
          showToast(`Đang lưu ${res.started || items.length} ảnh/video vào Downloads/IG-Snap...`);
        }
      } else {
        showToast(res?.error || 'Không thể tải xuống.', true);
      }
    } catch (err) {
      showToast(`Lỗi tải xuống: ${err?.message || 'Unknown error'}`, true);
    } finally {
      for (const btn of buttonsToDisable) btn?.removeAttribute('disabled');
      if (buttonsToDisable.length === 0) {
        primaryBtn?.removeAttribute('disabled');
        allBtn?.removeAttribute('disabled');
      }
    }
  }

  async function handleWidgetDownloadCurrent() {
    const ctx = parseRoute();
    if (ctx.mode === 'story') {
      let item = resolveCurrentStory(ctx);
      if (!item || item.isDomFallback) {
        showToast('Đang lấy link gốc nét nhất...');
        await requestFetchStory(ctx);
        item = resolveCurrentStory(ctx) || item;
      }
      if (!item) {
        showToast('Không tìm thấy media của Story này.', true);
        return;
      }
      await triggerDownload([item]);
      return;
    }

    if (ctx.mode === 'post') {
      let item = resolveActivePostSlide(ctx.shortcode);
      if (!item || item.isDomFallback) {
        showToast('Đang lấy link gốc nét nhất...');
        await requestFetchPost(ctx.shortcode);
        item = resolveActivePostSlide(ctx.shortcode) || item;
      }
      if (!item) {
        showToast('Không tìm thấy ảnh/video trong bài viết.', true);
        return;
      }
      await triggerDownload([item]);
    }
  }

  async function handleWidgetDownloadAll() {
    const ctx = parseRoute();
    if (ctx.mode === 'story') {
      let items = getReelItems(ctx);
      if (items.length === 0) {
        showToast('Đang tải danh sách Story...');
        await requestFetchStory(ctx);
        items = getReelItems(ctx);
      }
      if (items.length === 0) {
        const single = resolveCurrentStory(ctx);
        if (single) items = [single];
      }
      await triggerDownload(items);
      return;
    }

    if (ctx.mode === 'post') {
      let items = getPostItems(ctx.shortcode);
      if (items.length === 0) {
        showToast('Đang tải danh sách ảnh/video trong bài viết...');
        await requestFetchPost(ctx.shortcode);
        items = getPostItems(ctx.shortcode);
      }
      if (items.length === 0) {
        const single = resolveActivePostSlide(ctx.shortcode);
        if (single) items = [single];
      }
      await triggerDownload(items);
    }
  }

  function ensureWidget() {
    if (widgetEl && document.documentElement.contains(widgetEl)) return;

    widgetEl = document.createElement('div');
    widgetEl.id = 'ig-snap-widget';
    widgetEl.className = 'ig-snap-hidden';

    primaryBtn = document.createElement('button');
    primaryBtn.type = 'button';
    primaryBtn.className = 'ig-snap-btn ig-snap-btn-primary';
    primaryBtn.innerHTML = `${downloadSvg()}<span>Lưu Story</span>`;
    primaryBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      handleWidgetDownloadCurrent();
    });

    allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = 'ig-snap-btn ig-snap-btn-secondary';
    allBtn.textContent = 'Tải tất cả';
    allBtn.style.display = 'none';
    allBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      handleWidgetDownloadAll();
    });

    widgetEl.appendChild(allBtn);
    widgetEl.appendChild(primaryBtn);
    document.documentElement.appendChild(widgetEl);
  }

  function updateWidget() {
    const ctx = parseRoute();
    if (ctx.mode !== 'story' && ctx.mode !== 'post') {
      if (widgetEl) widgetEl.classList.add('ig-snap-hidden');
      return;
    }

    ensureWidget();
    widgetEl.classList.remove('ig-snap-hidden');

    if (ctx.mode === 'story') {
      const current = resolveCurrentStory(ctx);
      const reelItems = getReelItems(ctx);
      if (!current || reelItems.length === 0) {
        maybeAutoFetch(ctx);
      }
      if (current) {
        const kind = current.mediaType === 'video' ? 'Lưu Video' : 'Lưu Ảnh';
        const badge =
          current.width && current.height
            ? `<span class="ig-snap-badge">${current.width}×${current.height}</span>`
            : `<span class="ig-snap-badge">HD</span>`;
        primaryBtn.innerHTML = `${downloadSvg()}<span>${kind}</span>${badge}`;
      } else {
        primaryBtn.innerHTML = `${downloadSvg()}<span>Lưu Story</span>`;
      }
      if (reelItems.length > 1) {
        allBtn.style.display = 'inline-flex';
        allBtn.textContent = `Tải tất cả (${reelItems.length})`;
      } else {
        allBtn.style.display = 'none';
      }
      return;
    }

    // Post / Reel page
    const current = resolveActivePostSlide(ctx.shortcode);
    const postItems = getPostItems(ctx.shortcode);
    if (postItems.length === 0) {
      maybeAutoFetch(ctx);
    }

    if (current) {
      const kind = current.mediaType === 'video' ? 'Lưu Video' : 'Lưu Ảnh';
      const badge =
        current.width && current.height
          ? `<span class="ig-snap-badge">${current.width}×${current.height}</span>`
          : `<span class="ig-snap-badge">HD</span>`;
      primaryBtn.innerHTML = `${downloadSvg()}<span>${kind}</span>${badge}`;
    } else {
      primaryBtn.innerHTML = `${downloadSvg()}<span>Lưu bài viết</span>`;
    }

    if (postItems.length > 1) {
      allBtn.style.display = 'inline-flex';
      allBtn.textContent = `Tải cả bài (${postItems.length})`;
    } else {
      allBtn.style.display = 'none';
    }
  }

  // Inline Post Bar injection inside Feed / Modal <article>
  function extractArticleShortcode(articleEl) {
    const links = articleEl.querySelectorAll('a[href*="/p/"], a[href*="/reel/"], a[href*="/reels/"], a[href*="/tv/"]');
    for (const a of links) {
      const sc = extractShortcodeFromHref(a.getAttribute('href'));
      if (sc) return sc;
    }
    return '';
  }

  function findActionSection(articleEl) {
    const sections = Array.from(articleEl.querySelectorAll('section'));
    for (const sec of sections) {
      // Action bar section contains multiple SVG buttons (Like, Comment, Share, Save)
      const svgs = sec.querySelectorAll('svg');
      if (svgs.length >= 2 && sec.offsetHeight > 0 && sec.offsetHeight < 90) {
        return sec;
      }
    }
    return null;
  }

  function updatePostBarLabels(bar, shortcode, articleEl) {
    const items = getPostItems(shortcode);
    const singleBtn = bar.querySelector('.ig-snap-inline-single');
    const allPostBtn = bar.querySelector('.ig-snap-inline-btn-all');
    if (!singleBtn || !allPostBtn) return;

    if (items.length > 1) {
      const active = resolveActivePostSlide(shortcode, articleEl);
      const typeText = active?.mediaType === 'video' ? 'Lưu video này' : 'Lưu ảnh này';
      singleBtn.innerHTML = `${downloadSvg('')}<span>${typeText}</span>`;
      allPostBtn.style.display = 'inline-flex';
      allPostBtn.innerHTML = `${downloadSvg('')}<span>Tải cả bài (${items.length})</span>`;
    } else if (items.length === 1) {
      const item = items[0];
      const res = item.width && item.height ? ` (${item.width}×${item.height})` : '';
      const typeText = item.mediaType === 'video' ? `Lưu video${res}` : `Lưu ảnh${res}`;
      singleBtn.innerHTML = `${downloadSvg('')}<span>${typeText}</span>`;
      allPostBtn.style.display = 'none';
    } else {
      singleBtn.innerHTML = `${downloadSvg('')}<span>Lưu bài viết</span>`;
      allPostBtn.style.display = 'none';
    }
  }

  function injectPostBar(articleEl) {
    const shortcode = extractArticleShortcode(articleEl);
    if (!shortcode) return;

    let bar = articleEl.querySelector(':scope .ig-snap-post-bar');
    if (bar) {
      if (bar.dataset.shortcode !== shortcode) {
        bar.dataset.shortcode = shortcode;
      }
      updatePostBarLabels(bar, shortcode, articleEl);
      return;
    }

    const actionSec = findActionSection(articleEl);
    bar = document.createElement('div');
    bar.className = 'ig-snap-post-bar';
    bar.dataset.shortcode = shortcode;

    const singleBtn = document.createElement('button');
    singleBtn.type = 'button';
    singleBtn.className = 'ig-snap-inline-btn ig-snap-inline-single';

    const allPostBtn = document.createElement('button');
    allPostBtn.type = 'button';
    allPostBtn.className = 'ig-snap-inline-btn ig-snap-inline-btn-all';
    allPostBtn.style.display = 'none';

    singleBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      let items = getPostItems(shortcode);
      if (items.length === 0) {
        showToast('Đang lấy ảnh/video gốc từ bài viết...');
        await requestFetchPost(shortcode);
        items = getPostItems(shortcode);
      }
      const target = resolveActivePostSlide(shortcode, articleEl);
      if (!target) {
        showToast('Không thể lấy dữ liệu bài viết này.', true);
        return;
      }
      updatePostBarLabels(bar, shortcode, articleEl);
      await triggerDownload([target], [singleBtn, allPostBtn]);
    });

    allPostBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      let items = getPostItems(shortcode);
      if (items.length === 0) {
        showToast('Đang tải toàn bộ ảnh/video trong bài...');
        await requestFetchPost(shortcode);
        items = getPostItems(shortcode);
      }
      if (items.length === 0) {
        const single = resolveActivePostSlide(shortcode, articleEl);
        if (single) items = [single];
      }
      updatePostBarLabels(bar, shortcode, articleEl);
      await triggerDownload(items, [singleBtn, allPostBtn]);
    });

    bar.appendChild(singleBtn);
    bar.appendChild(allPostBtn);

    if (actionSec && actionSec.parentElement) {
      const cs = getComputedStyle(actionSec);
      if (cs.paddingLeft && cs.paddingLeft !== '0px') {
        bar.style.paddingLeft = cs.paddingLeft;
        bar.style.paddingRight = cs.paddingRight || cs.paddingLeft;
      }
      actionSec.insertAdjacentElement('afterend', bar);
    } else {
      bar.style.paddingLeft = '12px';
      bar.style.paddingRight = '12px';
      articleEl.appendChild(bar);
    }

    updatePostBarLabels(bar, shortcode, articleEl);
  }

  function refreshAllPostBars() {
    const articles = document.querySelectorAll('article');
    for (const art of articles) {
      injectPostBar(art);
    }
  }

  // Unified Popup Message Listener
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return false;

    if (message.type === 'IG_SNAP_GET_STATE' || message.type === 'IG_SNAP_REFRESH_STORY') {
      const force = message.type === 'IG_SNAP_REFRESH_STORY';
      const ctx = parseRoute();

      if (ctx.mode === 'story') {
        const currentItem = resolveCurrentStory(ctx);
        const reelItems = getReelItems(ctx);
        if (force || !currentItem || reelItems.length === 0) {
          requestFetchStory(ctx).then(() => {
            sendResponse({
              mode: 'story',
              isStoryPage: true,
              context: ctx,
              currentItem: resolveCurrentStory(ctx),
              items: getReelItems(ctx),
              reelItems: getReelItems(ctx),
            });
          });
          return true;
        }
        sendResponse({
          mode: 'story',
          isStoryPage: true,
          context: ctx,
          currentItem,
          items: reelItems,
          reelItems,
        });
        return false;
      }

      // Check post URL or centered feed article
      let shortcode = ctx.mode === 'post' ? ctx.shortcode : '';
      let articleEl = null;
      if (!shortcode) {
        const centered = findCenteredFeedArticle();
        if (centered) {
          shortcode = centered.shortcode;
          articleEl = centered.article;
        }
      }

      if (shortcode) {
        const postItems = getPostItems(shortcode);
        const currentItem = resolveActivePostSlide(shortcode, articleEl);
        if (force || postItems.length === 0) {
          requestFetchPost(shortcode).then(() => {
            const items = getPostItems(shortcode);
            sendResponse({
              mode: 'post',
              isStoryPage: false,
              isPostPage: true,
              context: { ...ctx, mode: 'post', shortcode },
              currentItem: resolveActivePostSlide(shortcode, articleEl),
              items,
              reelItems: items,
            });
          });
          return true;
        }
        sendResponse({
          mode: 'post',
          isStoryPage: false,
          isPostPage: true,
          context: { ...ctx, mode: 'post', shortcode },
          currentItem,
          items: postItems,
          reelItems: postItems,
        });
        return false;
      }

      sendResponse({ mode: 'other', isStoryPage: false, isPostPage: false });
      return false;
    }

    return false;
  });

  function checkRoute() {
    const href = window.location.href;
    if (href !== lastUrl) {
      lastUrl = href;
      updateWidget();
      refreshAllPostBars();
    } else {
      const ctx = parseRoute();
      if (ctx.mode === 'story' || ctx.mode === 'post') {
        updateWidget();
      }
      refreshAllPostBars();
    }
  }

  window.addEventListener('popstate', checkRoute);
  setInterval(checkRoute, 600);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', checkRoute);
  } else {
    checkRoute();
  }
})();

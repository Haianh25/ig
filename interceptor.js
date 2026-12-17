(() => {
  'use strict';

  if (window.__igSnapInterceptorLoaded) return;
  window.__igSnapInterceptorLoaded = true;

  const IG_APP_ID = '936619743392459';
  const SHORTCODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

  const store = {
    itemsByPk: new Map(),
    reelsByUsername: new Map(), // username.toLowerCase() -> { user, itemPks: [] }
    reelsById: new Map(),       // reelId -> { user, itemPks: [] }
    postsByShortcode: new Map(), // shortcode -> { shortcode, user, itemPks: [] }
    usersByUsername: new Map(), // username.toLowerCase() -> { pk, username, full_name, profile_pic_url }
  };

  function getCookie(name) {
    const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return match ? decodeURIComponent(match[1]) : '';
  }

  function safeUrlFilename(url) {
    try {
      const u = new URL(url);
      const parts = u.pathname.split('/').filter(Boolean);
      return parts[parts.length - 1] || '';
    } catch {
      return '';
    }
  }

  function shortcodeToMediaId(shortcode) {
    if (!shortcode || typeof shortcode !== 'string') return null;
    try {
      let id = 0n;
      for (const ch of shortcode) {
        const idx = SHORTCODE_ALPHABET.indexOf(ch);
        if (idx < 0) return null;
        id = id * 64n + BigInt(idx);
      }
      return id.toString();
    } catch {
      return null;
    }
  }

  function pickBestImage(item) {
    const candidates = [];
    if (Array.isArray(item?.image_versions2?.candidates)) {
      candidates.push(...item.image_versions2.candidates);
    }
    if (Array.isArray(item?.image_versions?.items)) {
      candidates.push(...item.image_versions.items);
    }
    // GraphQL display_resources format
    if (Array.isArray(item?.display_resources)) {
      for (const r of item.display_resources) {
        if (r?.src) {
          candidates.push({
            url: r.src,
            width: r.config_width || 0,
            height: r.config_height || 0,
          });
        }
      }
    }
    if (typeof item?.display_url === 'string' && item.display_url.startsWith('http')) {
      candidates.push({
        url: item.display_url,
        width: item.dimensions?.width || 0,
        height: item.dimensions?.height || 0,
      });
    }

    const valid = candidates.filter((c) => c && typeof c.url === 'string' && c.url.startsWith('http'));
    if (valid.length === 0) return null;

    valid.sort((a, b) => {
      const areaA = (Number(a.width) || 0) * (Number(a.height) || 0);
      const areaB = (Number(b.width) || 0) * (Number(b.height) || 0);
      if (areaB !== areaA) return areaB - areaA;
      return (Number(b.width) || 0) - (Number(a.width) || 0);
    });

    const best = valid[0];
    const thumb = valid[valid.length - 1] || best;
    return {
      url: best.url,
      width: Number(best.width) || Number(item.original_width) || Number(item.dimensions?.width) || 0,
      height: Number(best.height) || Number(item.original_height) || Number(item.dimensions?.height) || 0,
      thumbUrl: thumb.url,
      allUrls: valid.map((c) => c.url),
    };
  }

  function parseDashVideoUrl(manifestXml) {
    if (!manifestXml || typeof manifestXml !== 'string') return null;
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(manifestXml, 'application/xml');
      const reps = Array.from(doc.querySelectorAll('AdaptationSet[contentType="video"] Representation, Representation'));
      let best = null;
      for (const rep of reps) {
        const mime = rep.getAttribute('mimeType') || rep.closest('AdaptationSet')?.getAttribute('mimeType') || '';
        const codecs = rep.getAttribute('codecs') || '';
        if (mime.includes('audio') || codecs.startsWith('mp4a')) continue;
        const baseUrlEl = rep.querySelector('BaseURL');
        const url = baseUrlEl?.textContent?.trim();
        if (!url || !url.startsWith('http')) continue;
        const width = Number(rep.getAttribute('width')) || 0;
        const height = Number(rep.getAttribute('height')) || 0;
        const bandwidth = Number(rep.getAttribute('bandwidth')) || 0;
        const score = width * height * 1e6 + bandwidth;
        if (!best || score > best.score) {
          best = { url, width, height, score, isDashOnly: true };
        }
      }
      return best;
    } catch {
      return null;
    }
  }

  function pickBestVideo(item) {
    const versions = Array.isArray(item?.video_versions)
      ? item.video_versions.filter((v) => v && typeof v.url === 'string' && v.url.startsWith('http'))
      : [];

    if (versions.length > 0) {
      versions.sort((a, b) => {
        const areaA = (Number(a.width) || 0) * (Number(a.height) || 0);
        const areaB = (Number(b.width) || 0) * (Number(b.height) || 0);
        if (areaB !== areaA) return areaB - areaA;
        return (Number(a.type) || 999) - (Number(b.type) || 999);
      });
      const best = versions[0];
      return {
        url: best.url,
        width: Number(best.width) || Number(item.original_width) || Number(item.dimensions?.width) || 0,
        height: Number(best.height) || Number(item.original_height) || Number(item.dimensions?.height) || 0,
        isDashOnly: false,
      };
    }

    // GraphQL video_url format
    if (typeof item?.video_url === 'string' && item.video_url.startsWith('http')) {
      return {
        url: item.video_url,
        width: Number(item.dimensions?.width) || Number(item.original_width) || 0,
        height: Number(item.dimensions?.height) || Number(item.original_height) || 0,
        isDashOnly: false,
      };
    }

    if (item?.video_dash_manifest) {
      return parseDashVideoUrl(item.video_dash_manifest);
    }

    return null;
  }

  function normalizeUser(userObj) {
    if (!userObj || typeof userObj !== 'object') return null;
    const username = userObj.username || '';
    const pk = userObj.pk || userObj.id || '';
    if (!username && !pk) return null;
    const normalized = {
      pk: pk ? String(pk) : '',
      username: String(username),
      fullName: String(userObj.full_name || ''),
      profilePic: String(userObj.profile_pic_url || ''),
    };
    if (normalized.username) {
      const existing = store.usersByUsername.get(normalized.username.toLowerCase()) || {};
      store.usersByUsername.set(normalized.username.toLowerCase(), {
        pk: normalized.pk || existing.pk || '',
        username: normalized.username || existing.username || '',
        fullName: normalized.fullName || existing.fullName || '',
        profilePic: normalized.profilePic || existing.profilePic || '',
      });
    }
    return normalized;
  }

  function normalizeSingleMedia(rawItem, contextUser, meta = {}) {
    if (!rawItem || typeof rawItem !== 'object') return null;

    const bestImg = pickBestImage(rawItem);
    const bestVid = pickBestVideo(rawItem);
    if (!bestImg && !bestVid) return null;

    const rawId = rawItem.pk || rawItem.id;
    if (!rawId) return null;
    const pk = String(rawId).split('_')[0];

    const user = normalizeUser(rawItem.user || rawItem.owner) || contextUser || null;
    const isVideo = Boolean(bestVid) || rawItem.media_type === 2 || rawItem.is_video === true;

    const urlKeys = new Set();
    if (bestImg?.allUrls) {
      for (const u of bestImg.allUrls) {
        const fn = safeUrlFilename(u);
        if (fn) urlKeys.add(fn);
      }
    }
    if (bestVid?.url) {
      const fn = safeUrlFilename(bestVid.url);
      if (fn) urlKeys.add(fn);
    }

    const mediaUrl = isVideo && bestVid ? bestVid.url : bestImg?.url;
    if (!mediaUrl) return null;

    const width =
      (isVideo && bestVid?.width) ||
      bestImg?.width ||
      Number(rawItem.original_width) ||
      Number(rawItem.dimensions?.width) ||
      0;
    const height =
      (isVideo && bestVid?.height) ||
      bestImg?.height ||
      Number(rawItem.original_height) ||
      Number(rawItem.dimensions?.height) ||
      0;

    return {
      pk,
      id: String(rawItem.id || pk),
      kind: meta.kind || 'story',
      reelId: meta.reelId ? String(meta.reelId) : '',
      shortcode: meta.shortcode || rawItem.code || rawItem.shortcode || '',
      slideIndex: typeof meta.slideIndex === 'number' ? meta.slideIndex : null,
      mediaType: isVideo ? 'video' : 'image',
      url: mediaUrl,
      imageUrl: bestImg?.url || '',
      thumbUrl: bestImg?.thumbUrl || bestImg?.url || '',
      width,
      height,
      takenAt: Number(rawItem.taken_at || rawItem.taken_at_timestamp || meta.takenAt) || 0,
      expiringAt: Number(rawItem.expiring_at) || 0,
      username: user?.username || '',
      userId: user?.pk || '',
      fullName: user?.fullName || '',
      profilePic: user?.profilePic || '',
      urlKeys: Array.from(urlKeys),
      isDashOnly: Boolean(isVideo && bestVid?.isDashOnly),
    };
  }

  function addReelPks(reelUser, reelId, pks) {
    if (pks.length === 0) return;
    if (reelUser?.username) {
      const key = reelUser.username.toLowerCase();
      const prev = store.reelsByUsername.get(key);
      const merged = prev ? Array.from(new Set([...prev.itemPks, ...pks])) : pks;
      store.reelsByUsername.set(key, { user: reelUser, itemPks: merged });
    }
    if (reelId) {
      const prev = store.reelsById.get(reelId);
      const merged = prev ? Array.from(new Set([...prev.itemPks, ...pks])) : pks;
      store.reelsById.set(reelId, { user: reelUser, itemPks: merged });
    }
  }

  function addPostPks(shortcode, user, pks) {
    if (!shortcode || pks.length === 0) return;
    const prev = store.postsByShortcode.get(shortcode);
    const merged = prev ? Array.from(new Set([...prev.itemPks, ...pks])) : pks;
    store.postsByShortcode.set(shortcode, {
      shortcode,
      user: user || prev?.user || null,
      itemPks: merged,
    });
  }

  function extractCarouselChildren(node) {
    if (Array.isArray(node.carousel_media) && node.carousel_media.length > 0) {
      return node.carousel_media;
    }
    if (Array.isArray(node.edge_sidecar_to_children?.edges) && node.edge_sidecar_to_children.edges.length > 0) {
      return node.edge_sidecar_to_children.edges.map((e) => e?.node).filter(Boolean);
    }
    return null;
  }

  function isStoryNode(node, currentReelId) {
    return Boolean(
      node.is_reel_media === true ||
      node.expiring_at != null ||
      currentReelId != null ||
      node.product_type === 'story' ||
      node.__typename === 'XDTStoryMedia' ||
      node.story_cta != null ||
      node.story_stickers != null ||
      Array.isArray(node.reel_mentions)
    );
  }

  function isPostNode(node) {
    const shortcode = node.code || node.shortcode;
    if (!shortcode) return false;
    if (node.product_type === 'story' || node.is_reel_media === true || node.expiring_at != null) {
      return false;
    }
    return Boolean(
      node.carousel_media ||
      node.edge_sidecar_to_children ||
      node.image_versions2 ||
      node.video_versions ||
      node.display_resources ||
      node.display_url ||
      node.video_url
    );
  }

  function collectFromPayload(root) {
    const collectedItems = [];
    const visited = new WeakSet();

    function walk(node, inheritedUser, inheritedReelId) {
      if (!node || typeof node !== 'object') return;
      if (visited.has(node)) return;
      visited.add(node);

      if (Array.isArray(node)) {
        for (const el of node) walk(el, inheritedUser, inheritedReelId);
        return;
      }

      let currentUser = inheritedUser;
      if (node.user && typeof node.user === 'object' && (node.user.username || node.user.pk || node.user.id)) {
        currentUser = normalizeUser(node.user) || currentUser;
      } else if (node.owner && typeof node.owner === 'object' && (node.owner.username || node.owner.pk || node.owner.id)) {
        currentUser = normalizeUser(node.owner) || currentUser;
      } else if (node.username && (node.pk || node.id) && !node.image_versions2 && !node.video_versions) {
        normalizeUser(node);
      }

      let currentReelId = inheritedReelId;
      if ((node.reel_type || node.expiring_at != null) && node.id) {
        currentReelId = String(node.id);
      }

      // 1. Story reel container: { id, user, items: [...] } (distinguish from /media/info/ which also uses items: [...])
      const isMediaInfoRoot =
        Array.isArray(node.items) &&
        node.items.length > 0 &&
        node.items.some((it) => (it?.code || it?.shortcode) && !it?.is_reel_media && it?.expiring_at == null && it?.product_type !== 'story');

      if (Array.isArray(node.items) && node.items.length > 0 && !isMediaInfoRoot) {
        const reelUser = normalizeUser(node.user || node.owner) || currentUser;
        const rId = node.id ? String(node.id) : currentReelId;
        const pks = [];
        for (const rawItem of node.items) {
          if (isPostNode(rawItem) && !isStoryNode(rawItem, rId)) {
            continue;
          }
          const item = normalizeSingleMedia(rawItem, reelUser, { kind: 'story', reelId: rId });
          if (item) {
            store.itemsByPk.set(item.pk, item);
            collectedItems.push(item);
            pks.push(item.pk);
          }
        }
        addReelPks(reelUser, rId, pks);
      }

      // 2. Post / Reel / Carousel node
      if (isPostNode(node)) {
        const shortcode = String(node.code || node.shortcode);
        const postUser = normalizeUser(node.user || node.owner) || currentUser;
        const takenAt = Number(node.taken_at || node.taken_at_timestamp) || 0;
        const children = extractCarouselChildren(node);

        if (children && children.length > 0) {
          const pks = [];
          children.forEach((child, idx) => {
            const item = normalizeSingleMedia(child, postUser, {
              kind: 'post',
              shortcode,
              slideIndex: idx,
              takenAt,
            });
            if (item) {
              store.itemsByPk.set(item.pk, item);
              collectedItems.push(item);
              pks.push(item.pk);
            }
          });
          addPostPks(shortcode, postUser, pks);
          // Mark children visited so inner walk doesn't re-classify them as stories
          visited.add(children);
        } else {
          const item = normalizeSingleMedia(node, postUser, {
            kind: 'post',
            shortcode,
            takenAt,
          });
          if (item) {
            store.itemsByPk.set(item.pk, item);
            collectedItems.push(item);
            addPostPks(shortcode, postUser, [item.pk]);
          }
        }
      } else if ((node.image_versions2 || node.video_versions) && (node.pk || node.id)) {
        // 3. Single story node in GraphQL edges
        const treatAsStory =
          isStoryNode(node, currentReelId) ||
          (window.location.pathname.startsWith('/stories/') && !node.code && !node.shortcode);

        if (treatAsStory) {
          const item = normalizeSingleMedia(node, currentUser, { kind: 'story', reelId: currentReelId });
          if (item) {
            store.itemsByPk.set(item.pk, item);
            collectedItems.push(item);
            addReelPks(
              currentUser || (item.username ? { pk: item.userId, username: item.username, fullName: item.fullName, profilePic: item.profilePic } : null),
              currentReelId,
              [item.pk]
            );
          }
        }
      }

      for (const key of Object.keys(node)) {
        const val = node[key];
        if (val && typeof val === 'object') {
          walk(val, currentUser, currentReelId);
        }
      }
    }

    walk(root, null, null);
    return collectedItems;
  }

  function broadcastItems(items, reason = 'network') {
    if (!items || items.length === 0) return;
    const uniqueMap = new Map();
    for (const item of items) {
      uniqueMap.set(item.pk, item);
    }
    const unique = Array.from(uniqueMap.values());

    const reelsByUsername = {};
    for (const [uname, data] of store.reelsByUsername.entries()) {
      reelsByUsername[uname] = data.itemPks;
    }
    const reelsById = {};
    for (const [rid, data] of store.reelsById.entries()) {
      reelsById[rid] = data.itemPks;
    }
    const postsByShortcode = {};
    for (const [sc, data] of store.postsByShortcode.entries()) {
      postsByShortcode[sc] = data.itemPks;
    }

    window.postMessage(
      {
        source: 'IG_SNAP_INTERCEPTOR',
        type: 'STORIES_DATA',
        reason,
        items: unique,
        reelsByUsername,
        reelsById,
        postsByShortcode,
      },
      '*'
    );
  }

  function processJsonText(text, url) {
    if (!text || typeof text !== 'string') return;
    let cleaned = text.trim();
    if (cleaned.startsWith('for (;;);')) {
      cleaned = cleaned.slice(9).trim();
    }
    if (!cleaned.startsWith('{') && !cleaned.startsWith('[')) return;
    if (
      !cleaned.includes('image_versions2') &&
      !cleaned.includes('video_versions') &&
      !cleaned.includes('carousel_media') &&
      !cleaned.includes('display_resources') &&
      !cleaned.includes('display_url') &&
      !cleaned.includes('reels_media')
    ) {
      return;
    }
    try {
      const json = JSON.parse(cleaned);
      const items = collectFromPayload(json);
      if (items.length > 0) {
        broadcastItems(items, url || 'network');
      }
    } catch {
      // Ignore malformed / partial JSON
    }
  }

  // 1. Hook window.fetch
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = async function (...args) {
      const response = await origFetch.apply(this, args);
      try {
        const reqUrl = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
        const ct = response.headers?.get('content-type') || '';
        if (
          ct.includes('json') ||
          ct.includes('javascript') ||
          ct.includes('text/plain') ||
          reqUrl.includes('/graphql') ||
          reqUrl.includes('/api/v1/')
        ) {
          const clone = response.clone();
          clone.text().then((txt) => processJsonText(txt, reqUrl)).catch(() => {});
        }
      } catch {
        // Never disrupt Instagram fetch
      }
      return response;
    };
  }

  // 2. Hook XMLHttpRequest
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__igSnapUrl = typeof url === 'string' ? url : '';
    return origOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', function () {
      try {
        if (this.responseType && this.responseType !== '' && this.responseType !== 'text') {
          if (this.responseType === 'json' && this.response) {
            const items = collectFromPayload(this.response);
            broadcastItems(items, this.__igSnapUrl || 'xhr');
          }
          return;
        }
        processJsonText(this.responseText, this.__igSnapUrl || 'xhr');
      } catch {
        // Never disrupt Instagram XHR
      }
    });
    return origSend.apply(this, args);
  };

  // 3. Scan embedded SSR <script type="application/json"> tags
  function scanEmbeddedScripts() {
    try {
      const scripts = document.querySelectorAll('script[type="application/json"]');
      const all = [];
      for (const sc of scripts) {
        if (sc.dataset.igSnapScanned === '1') continue;
        const txt = sc.textContent;
        if (!txt) continue;
        sc.dataset.igSnapScanned = '1';
        if (
          txt.includes('image_versions2') ||
          txt.includes('video_versions') ||
          txt.includes('carousel_media') ||
          txt.includes('display_resources') ||
          txt.includes('display_url')
        ) {
          try {
            const data = JSON.parse(txt);
            const items = collectFromPayload(data);
            if (items.length > 0) all.push(...items);
          } catch {
            // ignore
          }
        }
      }
      if (all.length > 0) {
        broadcastItems(all, 'ssr-script');
      }
    } catch {
      // ignore
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scanEmbeddedScripts);
  } else {
    scanEmbeddedScripts();
  }
  window.addEventListener('load', scanEmbeddedScripts);

  // 4. Direct API fallback helpers
  async function igApiGet(url) {
    const csrf = getCookie('csrftoken');
    const res = await origFetch.call(window, url, {
      method: 'GET',
      credentials: 'include',
      headers: {
        'x-ig-app-id': IG_APP_ID,
        'x-csrftoken': csrf,
        'x-requested-with': 'XMLHttpRequest',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const txt = await res.text();
    const cleaned = txt.trim().startsWith('for (;;);') ? txt.trim().slice(9) : txt;
    return JSON.parse(cleaned);
  }

  async function resolveUserId(username) {
    const key = username.toLowerCase();
    const cached = store.usersByUsername.get(key);
    if (cached?.pk) return cached.pk;

    try {
      const profileJson = await igApiGet(
        `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`
      );
      const user = profileJson?.data?.user;
      if (user?.id) {
        normalizeUser({
          pk: user.id,
          username: user.username || username,
          full_name: user.full_name,
          profile_pic_url: user.profile_pic_url,
        });
        return String(user.id);
      }
    } catch {
      // Fallback to search endpoint
    }

    const searchJson = await igApiGet(
      `https://www.instagram.com/api/v1/users/search/?q=${encodeURIComponent(username)}&count=5`
    );
    const found = (searchJson?.users || []).find((u) => u.username?.toLowerCase() === key);
    if (found?.pk) {
      normalizeUser(found);
      return String(found.pk);
    }
    return null;
  }

  async function fetchStoryFeed({ username, highlightId, requestId }) {
    try {
      scanEmbeddedScripts();
      let items = [];

      if (highlightId) {
        const reelId = `highlight:${highlightId}`;
        const json = await igApiGet(
          `https://www.instagram.com/api/v1/feed/reels_media/?reel_ids=${encodeURIComponent(reelId)}`
        );
        items = collectFromPayload(json);
      } else if (username) {
        const userId = await resolveUserId(username);
        if (userId) {
          try {
            const json = await igApiGet(
              `https://www.instagram.com/api/v1/feed/reels_media/?reel_ids=${encodeURIComponent(userId)}`
            );
            items = collectFromPayload(json);
          } catch {
            const json = await igApiGet(
              `https://www.instagram.com/api/v1/feed/user/${encodeURIComponent(userId)}/story/`
            );
            items = collectFromPayload(json);
          }
        }
      }

      if (items.length > 0) {
        broadcastItems(items, 'api-fallback-story');
      }

      window.postMessage(
        {
          source: 'IG_SNAP_INTERCEPTOR',
          type: 'FETCH_RESULT',
          requestId,
          ok: true,
          count: items.length,
        },
        '*'
      );
    } catch (err) {
      window.postMessage(
        {
          source: 'IG_SNAP_INTERCEPTOR',
          type: 'FETCH_RESULT',
          requestId,
          ok: false,
          error: err?.message || 'Fetch failed',
        },
        '*'
      );
    }
  }

  async function fetchPostByShortcode({ shortcode, requestId }) {
    try {
      scanEmbeddedScripts();
      let items = [];

      if (shortcode) {
        const mediaId = shortcodeToMediaId(shortcode);
        if (mediaId) {
          try {
            const json = await igApiGet(
              `https://www.instagram.com/api/v1/media/${encodeURIComponent(mediaId)}/info/`
            );
            items = collectFromPayload(json);
          } catch {
            // Fallback to ?__a=1&__d=dis
            const json = await igApiGet(
              `https://www.instagram.com/p/${encodeURIComponent(shortcode)}/?__a=1&__d=dis`
            );
            items = collectFromPayload(json);
          }
        } else {
          const json = await igApiGet(
            `https://www.instagram.com/p/${encodeURIComponent(shortcode)}/?__a=1&__d=dis`
          );
          items = collectFromPayload(json);
        }
      }

      if (items.length > 0) {
        broadcastItems(items, 'api-fallback-post');
      }

      window.postMessage(
        {
          source: 'IG_SNAP_INTERCEPTOR',
          type: 'FETCH_RESULT',
          requestId,
          ok: true,
          count: items.length,
        },
        '*'
      );
    } catch (err) {
      window.postMessage(
        {
          source: 'IG_SNAP_INTERCEPTOR',
          type: 'FETCH_RESULT',
          requestId,
          ok: false,
          error: err?.message || 'Fetch failed',
        },
        '*'
      );
    }
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.source !== 'IG_SNAP_CONTENT') return;
    if (msg.type === 'FETCH_STORY') {
      fetchStoryFeed(msg);
    } else if (msg.type === 'FETCH_POST') {
      fetchPostByShortcode(msg);
    } else if (msg.type === 'SCAN_SCRIPTS') {
      scanEmbeddedScripts();
    }
  });
})();

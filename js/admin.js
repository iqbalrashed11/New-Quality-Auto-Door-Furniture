let adminPassword = localStorage.getItem('lgq_admin_pwd') || 'admin123';
  let isAdminLoggedIn = false;
  let isEditMode = false;
  let currentEditingImg = null;
  let pendingAdminAction = null;

  let bannerState = { slides: [], fit: 'contain', intervalMs: 3500, focalX: 50, focalY: 50, customHeightPx: 0, zoom: 1, panX: 0, panY: 0 };
  let bannerCurrentIndex = 0;
  let bannerAutoTimer = null;
  let bannerTouchStartX = 0;
  let bannerIsHovering = false;
  let bannerPhotoEditEnabled = false;
  let bannerPhotoDrag = null;
  let currentSvgTargetSlot = 'cat_all';
  let currentSvgDraftContent = '';
  let clinicYouTubeState = { url: '', title: 'ফার্নিচার ও অটো ডোরের কাজ (YouTube)' };
  const GITHUB_SAVE_CONFIG_KEY = 'lgq_github_save_config_v1';
  const GITHUB_SAVE_TOKEN_KEY = 'lgq_github_save_token_session';
  let githubSaveInProgress = false;

  // IndexedDB media storage (prevents localStorage 5MB limit failures on mobile/iPhone photos)
  function openMediaDB() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('No IndexedDB')); return; }
      const req = indexedDB.open('lgq_media_db', 1);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function saveAssetDB(key, val) {
    try {
      const db = await openMediaDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('assets', 'readwrite');
        tx.objectStore('assets').put(val, key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    } catch (e) { return false; }
  }
  async function getAssetDB(key) {
    try {
      const db = await openMediaDB();
      return await new Promise((resolve) => {
        const tx = db.transaction('assets', 'readonly');
        const req = tx.objectStore('assets').get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    } catch (e) { return null; }
  }
  async function removeAssetDB(key) {
    try {
      const db = await openMediaDB();
      const tx = db.transaction('assets', 'readwrite');
      tx.objectStore('assets').delete(key);
    } catch (e) {}
  }

  // Compress large images cleanly for desktop & mobile Safari/Chrome
  function compressImageFile(file, maxWidth = 1920, quality = 0.85) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = function(ev) {
        // Phase 2: GIF uploads are kept as-is (canvas conversion is not GIF-safe)
        if (file && file.type === 'image/gif') { resolve(ev.target.result); return; }
        const img = new Image();
        img.onload = function() {
          let w = img.width, h = img.height;
          if (w > maxWidth) {
            h = Math.round((h * maxWidth) / w);
            w = maxWidth;
          }
          const canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          try {
            // Phase 2/3: Auto-compress while preserving format (PNG alpha / WebP) where possible
            const outType = (file && (file.type === 'image/png' || file.type === 'image/webp')) ? file.type : 'image/jpeg';
            const out = canvas.toDataURL(outType, quality);
            resolve(out);
          } catch (err) {
            resolve(ev.target.result);
          }
        };
        img.onerror = () => resolve(ev.target.result);
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // Universal YouTube parser (watch, youtu.be, shorts, embed, live, ID)
  function parseYouTubeUrl(rawUrl) {
    if (!rawUrl) return null;
    const str = rawUrl.trim();
    if (/^[a-zA-Z0-9_-]{11}$/.test(str)) {
      return { id: str, isShorts: false };
    }
    try {
      const u = new URL(str.startsWith('http') ? str : 'https://' + str);
      const host = u.hostname.replace(/^www\./, '').toLowerCase();
      let id = '';
      let isShorts = false;
      if (host === 'youtu.be') {
        id = u.pathname.split('/').filter(Boolean)[0] || '';
      } else if (host.includes('youtube.com') || host.includes('youtube-nocookie.com')) {
        if (u.searchParams.get('v')) {
          id = u.searchParams.get('v');
        } else {
          const parts = u.pathname.split('/').filter(Boolean);
          if (parts[0] === 'shorts') { isShorts = true; id = parts[1] || ''; }
          else if (parts[0] === 'embed' || parts[0] === 'live' || parts[0] === 'v') { id = parts[1] || ''; }
        }
      }
      id = id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 11);
      if (id.length >= 6) return { id, isShorts };
    } catch (e) {}
    return null;
  }

  function buildYouTubeEmbedHTML(url) {
    const parsed = parseYouTubeUrl(url);
    if (!parsed) return '';
    const cls = parsed.isShorts ? 'yt-responsive-wrap yt-shorts' : 'yt-responsive-wrap';
    return `<div class="${cls}"><iframe src="https://www.youtube.com/embed/${parsed.id}?rel=0&playsinline=1" title="YouTube video player" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen loading="lazy"></iframe></div>`;
  }

  function normalizeBannerFocal(value, fallback) {
    if (value === null || value === undefined || value === '') return fallback;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.max(0, Math.min(100, Math.round(parsed))) : fallback;
  }

  function normalizeBannerZoom(value, fallback) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.max(0.6, Math.min(3, Math.round(parsed * 100) / 100)) : fallback;
  }

  function normalizeBannerPan(value, fallback) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.max(-50, Math.min(50, Math.round(parsed * 10) / 10)) : fallback;
  }

  function normalizeBannerImageSource(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const normalized = (window.normalizeAssetPath ? window.normalizeAssetPath(raw) : raw).trim();
    if (/^https?:\/\//i.test(normalized) || normalized.startsWith('//')) {
      const url = new URL(normalized.startsWith('//') ? `https:${normalized}` : normalized);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new Error('ছবির URL অবশ্যই HTTP বা HTTPS হতে হবে।');
      }
      return url.href;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(normalized)) {
      throw new Error('লোকাল ডিস্কের পূর্ণ path বা অনিরাপদ URL নয়; assets/ দিয়ে শুরু হওয়া project-relative path দিন।');
    }

    const relativePath = normalized.replace(/^\/+/, '');
    const pathOnly = relativePath.split(/[?#]/, 1)[0];
    if (!pathOnly || pathOnly.split('/').some(part => part === '..')) {
      throw new Error('ব্যানার path-এ বৈধ project-relative image path দিন, যেমন assets/banner.jpg।');
    }
    if (/[\u0000-\u001f"'<>`]/.test(relativePath)) {
      throw new Error('ছবির path-এ অবৈধ অক্ষর রয়েছে।');
    }
    const url = new URL(relativePath, 'https://banner-path.invalid/');
    if (url.origin !== 'https://banner-path.invalid') {
      throw new Error('শুধু assets/ path বা HTTP(S) image URL ব্যবহার করুন।');
    }
    return `${url.pathname.slice(1)}${url.search}${url.hash}`;
  }

  function getPortableBannerSlides(slides) {
    return (Array.isArray(slides) ? slides : []).reduce((portable, slide, index) => {
      if (!slide || typeof slide.src !== 'string' || /^(data|blob):/i.test(slide.src)) return portable;
      try {
        portable.push({
          id: String(slide.id || `banner_${index + 1}`),
          src: normalizeBannerImageSource(slide.src)
        });
      } catch (error) {
        console.warn('Skipping a banner source that cannot be stored in the website source:', error.message);
      }
      return portable;
    }, []);
  }

  function escapeBannerAttribute(value) {
    return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function updateBannerPhotoZoomLabel() {
    const zoomLabel = document.getElementById('banner-photo-zoom-value');
    if (zoomLabel) zoomLabel.textContent = `${Math.round(bannerState.zoom * 100)}%`;
  }

  function updateBannerPhotoEditControls() {
    const editButton = document.getElementById('banner-photo-edit-toggle');
    const section = document.getElementById('header-banner-section');
    updateBannerPhotoZoomLabel();
    if (editButton) {
      editButton.setAttribute('aria-pressed', bannerPhotoEditEnabled ? 'true' : 'false');
      editButton.innerHTML = bannerPhotoEditEnabled
        ? '<i class="fas fa-check"></i> এডিট বন্ধ'
        : '<i class="fas fa-crop-alt"></i> ফটো এডিট';
    }
    if (section) section.setAttribute('data-photo-editing', bannerPhotoEditEnabled ? 'true' : 'false');
  }

  function readBannerDefaultsFromMarkup() {
    const sec = document.getElementById('header-banner-section');
    if (!sec) return;
    const defaultFit = sec.getAttribute('data-default-banner-fit');
    bannerState.fit = defaultFit === 'cover' ? 'contain' : defaultFit || bannerState.fit;
    bannerState.focalX = normalizeBannerFocal(sec.getAttribute('data-default-banner-focal-x'), 50);
    bannerState.focalY = normalizeBannerFocal(sec.getAttribute('data-default-banner-focal-y'), 50);
    const savedHeight = Number(sec.getAttribute('data-default-banner-height'));
    bannerState.customHeightPx = Number.isFinite(savedHeight) && savedHeight >= 130
      ? Math.min(760, Math.round(savedHeight))
      : 0;
    bannerState.zoom = normalizeBannerZoom(sec.getAttribute('data-default-banner-zoom'), 1);
    bannerState.panX = normalizeBannerPan(sec.getAttribute('data-default-banner-pan-x'), 0);
    bannerState.panY = normalizeBannerPan(sec.getAttribute('data-default-banner-pan-y'), 0);
    const sourceSlides = sec.getAttribute('data-default-banner-slides');
    if (sourceSlides) {
      try {
        const parsedSlides = JSON.parse(sourceSlides);
        if (Array.isArray(parsedSlides)) {
          bannerState.slides = getPortableBannerSlides(parsedSlides);
        } else {
          throw new Error('data-default-banner-slides must contain an array.');
        }
      } catch (error) {
        console.error('Unable to read default banner image sources:', error);
      }
    }
  }

  function syncBannerDefaultAttributes() {
    const sec = document.getElementById('header-banner-section');
    if (!sec) return;
    bannerState.focalX = normalizeBannerFocal(bannerState.focalX, 50);
    bannerState.focalY = normalizeBannerFocal(bannerState.focalY, 50);
    bannerState.zoom = normalizeBannerZoom(bannerState.zoom, 1);
    bannerState.panX = normalizeBannerPan(bannerState.panX, 0);
    bannerState.panY = normalizeBannerPan(bannerState.panY, 0);
    sec.setAttribute('data-default-banner-fit', bannerState.fit || 'contain');
    sec.setAttribute('data-default-banner-focal-x', String(bannerState.focalX));
    sec.setAttribute('data-default-banner-focal-y', String(bannerState.focalY));
    sec.setAttribute('data-default-banner-height', String(bannerState.customHeightPx || 0));
    sec.setAttribute('data-default-banner-zoom', String(bannerState.zoom));
    sec.setAttribute('data-default-banner-pan-x', String(bannerState.panX));
    sec.setAttribute('data-default-banner-pan-y', String(bannerState.panY));
    sec.setAttribute('data-focal-x', String(bannerState.focalX));
    sec.setAttribute('data-focal-y', String(bannerState.focalY));
    sec.style.setProperty('--banner-focal-x', `${bannerState.focalX}%`);
    sec.style.setProperty('--banner-focal-y', `${bannerState.focalY}%`);
    sec.style.setProperty('--banner-zoom', String(bannerState.zoom));
    sec.style.setProperty('--banner-pan-x', `${bannerState.panX}%`);
    sec.style.setProperty('--banner-pan-y', `${bannerState.panY}%`);
  }

  function getBannerMaxHeight() {
    return Math.max(130, Math.min(760, Math.floor(window.innerHeight * 0.8)));
  }

  // Banner Double-Click (Desktop) + Double-Tap (iOS / Android Touch) + Swipe + Mouse Resize
  function bindBannerInteractions() {
    const bannerFrame = document.getElementById('yt-banner-frame');
    if (!bannerFrame || bannerFrame.dataset.bound === '1') return;
    bannerFrame.dataset.bound = '1';

    bannerFrame.addEventListener('dblclick', function(e) {
      if (bannerPhotoEditEnabled) return;
      if (e.target.closest('.banner-admin-controls') || e.target.closest('.yt-slide-btn') || e.target.closest('.yt-slide-dots') || e.target.closest('.yt-banner-resizer') || e.target.closest('a') || e.target.isContentEditable) return;
      e.preventDefault();
      e.stopPropagation();
      triggerBannerUploadFlow();
    });

    bannerFrame.addEventListener('mouseenter', () => { bannerIsHovering = true; });
    bannerFrame.addEventListener('mouseleave', () => { bannerIsHovering = false; });

    let lastTapTime = 0;
    bannerFrame.addEventListener('touchstart', (e) => {
      if (e.touches && e.touches[0]) bannerTouchStartX = e.touches[0].clientX;
    }, { passive: true });

    bannerFrame.addEventListener('touchend', function(e) {
      if (bannerPhotoEditEnabled) return;
      if (e.target.closest('.banner-admin-controls') || e.target.closest('.yt-slide-btn') || e.target.closest('.yt-slide-dots') || e.target.closest('.yt-banner-resizer') || e.target.closest('a') || e.target.isContentEditable) return;
      if (e.changedTouches && e.changedTouches[0] && bannerState.slides.length > 1) {
        const dx = e.changedTouches[0].clientX - bannerTouchStartX;
        if (Math.abs(dx) > 45) {
          slideBannerBy(dx < 0 ? 1 : -1);
          return;
        }
      }
      const now = Date.now();
      if (now - lastTapTime > 0 && now - lastTapTime < 340) {
        e.preventDefault();
        lastTapTime = 0;
        triggerBannerUploadFlow();
      } else {
        lastTapTime = now;
      }
    }, { passive: false });

    bannerFrame.addEventListener('pointerdown', function(e) {
      if (!bannerPhotoEditEnabled || !e.target.closest('.yt-banner-slide')) return;
      if (e.target.closest('.yt-slide-btn, .yt-slide-dots, .yt-banner-resizer')) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const bounds = bannerFrame.getBoundingClientRect();
      bannerPhotoDrag = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        panX: bannerState.panX,
        panY: bannerState.panY,
        width: Math.max(1, bounds.width),
        height: Math.max(1, bounds.height)
      };
      bannerFrame.classList.add('photo-panning');
      if (bannerFrame.setPointerCapture) bannerFrame.setPointerCapture(e.pointerId);
      e.preventDefault();
      e.stopPropagation();
    });

    bannerFrame.addEventListener('pointermove', function(e) {
      if (!bannerPhotoDrag || e.pointerId !== bannerPhotoDrag.pointerId) return;
      bannerState.panX = normalizeBannerPan(bannerPhotoDrag.panX + ((e.clientX - bannerPhotoDrag.startX) / bannerPhotoDrag.width) * 100, 0);
      bannerState.panY = normalizeBannerPan(bannerPhotoDrag.panY + ((e.clientY - bannerPhotoDrag.startY) / bannerPhotoDrag.height) * 100, 0);
      syncBannerDefaultAttributes();
      e.preventDefault();
    });

    const finishPhotoPan = function(e) {
      if (!bannerPhotoDrag || (e && e.pointerId !== bannerPhotoDrag.pointerId)) return;
      bannerPhotoDrag = null;
      bannerFrame.classList.remove('photo-panning');
    };
    bannerFrame.addEventListener('pointerup', finishPhotoPan);
    bannerFrame.addEventListener('pointercancel', finishPhotoPan);

    bannerFrame.addEventListener('wheel', function(e) {
      if (!bannerPhotoEditEnabled) return;
      e.preventDefault();
      adjustBannerZoom(e.deltaY < 0 ? 0.1 : -0.1);
    }, { passive: false });

    initBannerResizer();
  }

  // Mouse / Touch Vertical Drag Resizer for Banner Height
  function initBannerResizer() {
    const frame = document.getElementById('yt-banner-frame');
    const resizer = document.getElementById('yt-banner-resizer');
    const badge = document.getElementById('yt-resize-badge');
    const sec = document.getElementById('header-banner-section');
    if (!frame || !resizer || resizer.dataset.bound === '1') return;
    resizer.dataset.bound = '1';

    let dragging = false;
    let startY = 0;
    let startH = 0;

    const onMove = (clientY) => {
      if (!dragging) return;
      const newH = Math.max(130, Math.min(getBannerMaxHeight(), Math.round(startH + (clientY - startY))));
      sec.setAttribute('data-custom-height', 'true');
      frame.style.height = newH + 'px';
      bannerState.customHeightPx = newH;
      syncBannerDefaultAttributes();
      if (badge) badge.textContent = 'উচ্চতা: ' + newH + 'px';
    };

    const onEnd = async () => {
      if (!dragging) return;
      dragging = false;
      frame.classList.remove('resizing');
      document.removeEventListener('mousemove', mouseMoveFn);
      document.removeEventListener('mouseup', mouseUpFn);
      document.removeEventListener('touchmove', touchMoveFn);
      document.removeEventListener('touchend', touchEndFn);
      await persistBannerState();
      await saveAdminChanges();
    };

    const mouseMoveFn = (e) => onMove(e.clientY);
    const mouseUpFn = () => onEnd();
    const touchMoveFn = (e) => { if (e.touches && e.touches[0]) onMove(e.touches[0].clientY); };
    const touchEndFn = () => onEnd();

    resizer.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dragging = true;
      startY = e.clientY;
      startH = frame.getBoundingClientRect().height;
      frame.classList.add('resizing');
      document.addEventListener('mousemove', mouseMoveFn);
      document.addEventListener('mouseup', mouseUpFn);
    });

    resizer.addEventListener('touchstart', (e) => {
      if (!e.touches || !e.touches[0]) return;
      e.stopPropagation();
      dragging = true;
      startY = e.touches[0].clientY;
      startH = frame.getBoundingClientRect().height;
      frame.classList.add('resizing');
      document.addEventListener('touchmove', touchMoveFn, { passive: true });
      document.addEventListener('touchend', touchEndFn);
    }, { passive: true });
  }

  function applyBannerHeightState() {
    const sec = document.getElementById('header-banner-section');
    const frame = document.getElementById('yt-banner-frame');
    if (!sec || !frame) return;
    if (bannerState.customHeightPx && bannerState.customHeightPx >= 130) {
      sec.setAttribute('data-custom-height', 'true');
      frame.style.height = Math.min(bannerState.customHeightPx, getBannerMaxHeight()) + 'px';
    } else {
      sec.removeAttribute('data-custom-height');
      frame.style.height = '';
    }
    syncBannerDefaultAttributes();
  }

  async function resetBannerHeight() {
    bannerState.customHeightPx = 0;
    applyBannerHeightState();
    await persistBannerState();
    await saveAdminChanges();
    showToast('📐 ব্যানার ডিফল্ট YouTube সাইজে রিসেট হয়েছে!');
  }

  function toggleBannerPhotoEdit() {
    if (!isAdminLoggedIn) return;
    if (!bannerState.slides.length) {
      showToast('ফটো এডিট করতে আগে একটি ব্যানার ছবি যোগ করুন।');
      return;
    }
    bannerPhotoEditEnabled = !bannerPhotoEditEnabled;
    bannerPhotoDrag = null;
    const frame = document.getElementById('yt-banner-frame');
    if (frame) frame.classList.remove('photo-panning');
    updateBannerPhotoEditControls();
  }

  function adjustBannerZoom(delta) {
    if (!bannerPhotoEditEnabled) return;
    bannerState.zoom = normalizeBannerZoom(bannerState.zoom + Number(delta || 0), 1);
    syncBannerDefaultAttributes();
    updateBannerPhotoZoomLabel();
  }

  function resetBannerPhotoEdit() {
    bannerState.zoom = 1;
    bannerState.panX = 0;
    bannerState.panY = 0;
    syncBannerDefaultAttributes();
    updateBannerPhotoZoomLabel();
  }

  async function saveBannerPhotoSettings() {
    await persistBannerState();
    await saveAdminChanges();
  }

  function triggerBannerUploadFlow() {
    if (!isAdminLoggedIn) {
      openAdminLoginModal('ব্যানার ফটো আপলোড করতে অ্যাডমিন পাসওয়ার্ড দিন।', 'banner-upload');
    } else {
      openBannerUploadModal();
    }
  }

  function promptYouTubeAdminFlow() {
    if (!isAdminLoggedIn) {
      openAdminLoginModal('YouTube ভিডিও সেট করতে অ্যাডমিন পাসওয়ার্ড দিন।', 'youtube-setup');
    } else {
      openYouTubeSetupModal();
    }
  }

  // 1. Global Double click + mobile Double-Tap listener on document to trigger admin
  document.addEventListener('dblclick', function(e) {
    if (e.target.closest('#admin-top-bar') || e.target.closest('.ad-modal-overlay') || e.target.closest('#header-banner-section')) return;
    if (e.target.closest('#ytShowcaseCard')) {
      promptYouTubeAdminFlow();
      return;
    }
    if (e.target.closest('#location-map')) {
      if (!isAdminLoggedIn) openAdminLoginModal('গুগল ম্যাপ ও ঠিকানা সেট করতে অ্যাডমিন পাসওয়ার্ড দিন।', 'map-setup');
      else openMapSetupModal();
      return;
    }
    if (!isAdminLoggedIn) {
      openAdminLoginModal();
    } else {
      toggleEditMode();
    }
  });

  let globalLastTapTime = 0;
  document.addEventListener('touchend', function(e) {
    if (e.target.closest('#admin-top-bar') || e.target.closest('.ad-modal-overlay') || e.target.closest('#header-banner-section') || e.target.closest('a, button, input, select, textarea')) return;
    const now = Date.now();
    if (now - globalLastTapTime > 0 && now - globalLastTapTime < 340) {
      globalLastTapTime = 0;
      if (e.target.closest('#ytShowcaseCard')) {
        promptYouTubeAdminFlow();
      } else if (!isAdminLoggedIn) {
        openAdminLoginModal();
      } else {
        toggleEditMode();
      }
    } else {
      globalLastTapTime = now;
    }
  }, { passive: true });

  // Keyboard shortcut Ctrl + Shift + A
  document.addEventListener('keydown', function(e) {
    if (e.ctrlKey && e.shiftKey && e.code === 'KeyA') {
      e.preventDefault();
      if (!isAdminLoggedIn) openAdminLoginModal();
      else toggleEditMode();
    }
  });

  function showToast(msg) {
    const toast = document.getElementById('admin-toast');
    document.getElementById('toast-msg').innerHTML = msg;
    toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 3500);
  }

  function openAdminLoginModal(subtitle, nextAction) {
    pendingAdminAction = nextAction || null;
    const subEl = document.getElementById('admin-login-subtitle');
    if (subEl) {
      subEl.textContent = subtitle || 'ওয়েবসাইটের যেকোনো কিছু সরাসরি পরিবর্তন বা এডিট করতে পাসওয়ার্ড দিন।';
    }
    if (isAdminLoggedIn) {
      if (pendingAdminAction === 'banner-upload') {
        pendingAdminAction = null;
        openBannerUploadModal();
        return;
      }
      if (pendingAdminAction === 'youtube-setup') {
        pendingAdminAction = null;
        openYouTubeSetupModal();
        return;
      }
      if (pendingAdminAction === 'map-setup') {
        pendingAdminAction = null;
        openMapSetupModal();
        return;
      }
      showToast('আপনি ইতিমধ্যে এডমিন হিসেবে লগইন আছেন!');
      return;
    }
    document.getElementById('admin-pwd-input').value = '';
    document.getElementById('modal-admin-login').style.display = 'flex';
    setTimeout(() => document.getElementById('admin-pwd-input').focus(), 60);
  }

  function closeModal(id) {
    document.getElementById(id).style.display = 'none';
    if (id === 'modal-my-appointments') {
      document.getElementById('my-appointments-count').textContent = '0';
      document.getElementById('my-appointments-container').replaceChildren();
    }
    if (id === 'modal-appointments-list') {
      document.getElementById('appointment-admin-key').value = '';
      document.getElementById('appointment-load-status').textContent = '';
      document.getElementById('admin-appointments-container').replaceChildren();
      document.getElementById('appointment-today-count').textContent = '0';
      document.getElementById('appointment-total-count').textContent = '0';
      document.getElementById('appointment-export-btn').disabled = true;
      adminAppointmentRecords = [];
      updateAdminApptCount();
    }
  }

  function ensureAllServiceCardsVisible() {
    // Reset accidental filtering or scroll-reveal opacity:0 so all 11 service cards stay visible
    document.querySelectorAll('.cpill').forEach(p => p.classList.remove('active'));
    const allPill = document.querySelector('.cpill[data-cat="all"]');
    if (allPill) allPill.classList.add('active');
    document.querySelectorAll('.sfb').forEach(b => b.classList.remove('active'));
    const allSub = document.querySelector('.sfb[data-sub="all"]');
    if (allSub) allSub.classList.add('active');
    const emptyBox = document.getElementById('srv-filter-empty');
    if (emptyBox) emptyBox.style.display = 'none';
    document.querySelectorAll('.sc').forEach(c => {
      c.style.display = '';
      c.style.opacity = '1';
      c.style.transform = 'translateY(0)';
    });
    document.querySelectorAll('.wc,.rc,.ci,.doc-card,.cf').forEach(el => {
      el.style.opacity = '1';
      el.style.transform = 'translateY(0)';
    });
  }

  function verifyAdminPassword() {
    const pwd = document.getElementById('admin-pwd-input').value;
    if (pwd === adminPassword) {
      isAdminLoggedIn = true;
      document.body.classList.add('admin-logged-in');
      closeModal('modal-admin-login');
      document.getElementById('admin-top-bar').style.display = 'flex';
      updateAdminApptCount();
      const lockBtn = document.getElementById('admin-lock-btn');
      if (lockBtn) lockBtn.style.display = 'none';
      const action = pendingAdminAction;
      pendingAdminAction = null;
      ensureAllServiceCardsVisible();
      toggleEditMode(true);
      if (action === 'banner-upload') {
        openBannerUploadModal();
        showToast('👑 লগইন সফল! "ফটো যোগ করুন" থেকে ব্যানার আপলোড ও সেভ করুন।');
      } else if (action === 'youtube-setup') {
        openYouTubeSetupModal();
        showToast('👑 লগইন সফল! এখন আপনার YouTube ভিডিও লিংক দিন।');
      } else if (action === 'map-setup') {
        openMapSetupModal();
        showToast('👑 লগইন সফল! এখন আপনার ঠিকানা ও Google Map সেট করুন।');
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
        showToast('👑 এডমিন লগইন সফল! সব ১১টি সেবা অক্ষত আছে এবং ব্যানার/সেকশন নিয়ন্ত্রণ চালু হয়েছে।');
      }
    } else {
      alert('ভুল পাসওয়ার্ড! সঠিক এডমিন পাসওয়ার্ড দিন।');
    }
  }

  // Multi-Banner Carousel, Upload Modal & SVG Logo Uploader Functions
  async function persistBannerState() {
    await saveAssetDB('bannerState', bannerState);
    try { localStorage.setItem('lgq_saved_banner', JSON.stringify(bannerState)); } catch (e) {}
  }

  function openBannerUploadModal() {
    const fileIn = document.getElementById('banner-file-input');
    const urlIn = document.getElementById('banner-url-input');
    const fitSel = document.getElementById('banner-fit-select');
    const speedSel = document.getElementById('banner-speed-select');
    if (fileIn) fileIn.value = '';
    if (urlIn) urlIn.value = '';
    if (fitSel) fitSel.value = bannerState.fit || 'contain';
    if (speedSel) speedSel.value = String(bannerState.intervalMs || 3500);
    const focalXInput = document.getElementById('banner-focal-x');
    const focalYInput = document.getElementById('banner-focal-y');
    if (focalXInput) focalXInput.value = String(bannerState.focalX);
    if (focalYInput) focalYInput.value = String(bannerState.focalY);
    updateBannerFocalLabels();
    renderBannerModalGrid();
    document.getElementById('modal-banner-upload').style.display = 'flex';
  }

  function updateBannerFocalLabels() {
    const focalXLabel = document.getElementById('banner-focal-x-value');
    const focalYLabel = document.getElementById('banner-focal-y-value');
    if (focalXLabel) focalXLabel.textContent = `${bannerState.focalX}%`;
    if (focalYLabel) focalYLabel.textContent = `${bannerState.focalY}%`;
  }

  function previewBannerFocalPosition() {
    const focalXInput = document.getElementById('banner-focal-x');
    const focalYInput = document.getElementById('banner-focal-y');
    if (focalXInput) bannerState.focalX = normalizeBannerFocal(focalXInput.value, 50);
    if (focalYInput) bannerState.focalY = normalizeBannerFocal(focalYInput.value, 50);
    syncBannerDefaultAttributes();
    updateBannerFocalLabels();
  }

  async function saveBannerFocalPosition() {
    previewBannerFocalPosition();
    await persistBannerState();
    await saveAdminChanges();
  }

  function renderBannerModalGrid() {
    const grid = document.getElementById('banner-slides-grid');
    const countEl = document.getElementById('banner-slide-count');
    if (countEl) countEl.textContent = bannerState.slides.length;
    if (!grid) return;
    if (!bannerState.slides.length) {
      grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;color:#888;font-size:13px;padding:16px">এখনো কোনো ব্যানার যোগ করা হয়নি</div>';
      return;
    }
    grid.innerHTML = bannerState.slides.map((s, idx) => `
      <div class="bs-item">
        <img src="${escapeBannerAttribute(s.src)}" alt="Slide ${idx + 1}"/>
        <span class="bs-num">#${idx + 1}</span>
        <div class="bs-actions">
          ${idx > 0 ? `<button type="button" class="bs-btn" title="বামে নিন" onclick="moveBannerSlide(${idx}, -1)">◀</button>` : ''}
          ${idx < bannerState.slides.length - 1 ? `<button type="button" class="bs-btn" title="ডানে নিন" onclick="moveBannerSlide(${idx}, 1)">▶</button>` : ''}
          <button type="button" class="bs-btn del" title="মুছুন" onclick="removeBannerSlide(${idx})">×</button>
        </div>
      </div>
    `).join('');
  }

  async function handleBannerFileSelect(event) {
    const files = Array.from(event.target.files || []);
    if (!files.length) return;
    showToast(`⏳ ${files.length}টি ব্যানার ফটো আপলোড ও অপ্টিমাইজ হচ্ছে...`);
    for (const file of files) {
      const dataUrl = await compressImageFile(file, 1920, 0.85);
      bannerState.slides.push({ id: 'sl_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), src: dataUrl });
    }
    event.target.value = '';
    bannerCurrentIndex = 0;
    renderBannerCarousel();
    renderBannerModalGrid();
    await persistBannerState();
    saveAdminChanges();
    showToast(`✅ মোট ${bannerState.slides.length}টি ব্যানার সেভ হয়েছে এবং ডান থেকে বামে স্লাইড চালু!`);
  }

  async function addBannerUrlSlide() {
    const urlIn = document.getElementById('banner-url-input');
    let url;
    try {
      url = normalizeBannerImageSource(urlIn ? urlIn.value : '');
    } catch (error) {
      showToast(`❌ ${error.message}`);
      return;
    }
    if (!url) {
      showToast('❌ assets/ image path অথবা image URL দিন।');
      return;
    }
    bannerState.slides.push({ id: 'sl_' + Date.now(), src: url });
    bannerCurrentIndex = bannerState.slides.length - 1;
    urlIn.value = '';
    renderBannerCarousel();
    renderBannerModalGrid();
    await persistBannerState();
    await saveAdminChanges();
  }

  async function moveBannerSlide(idx, dir) {
    const target = idx + dir;
    if (target < 0 || target >= bannerState.slides.length) return;
    const tmp = bannerState.slides[idx];
    bannerState.slides[idx] = bannerState.slides[target];
    bannerState.slides[target] = tmp;
    renderBannerCarousel();
    renderBannerModalGrid();
    await persistBannerState();
  }

  async function removeBannerSlide(idx) {
    bannerState.slides.splice(idx, 1);
    bannerCurrentIndex = 0;
    renderBannerCarousel();
    renderBannerModalGrid();
    await persistBannerState();
    saveAdminChanges();
  }

  async function updateBannerSettingsFromModal() {
    const fitSel = document.getElementById('banner-fit-select');
    const speedSel = document.getElementById('banner-speed-select');
    if (fitSel) bannerState.fit = fitSel.value || 'contain';
    if (speedSel) bannerState.intervalMs = parseInt(speedSel.value, 10) || 3500;
    renderBannerCarousel();
    await persistBannerState();
    saveAdminChanges();
  }

  function renderBannerCarousel() {
    const sec = document.getElementById('header-banner-section');
    const track = document.getElementById('yt-banner-track');
    const dotsEl = document.getElementById('yt-slide-dots');
    if (!sec || !track) return;

    applyBannerHeightState();
    updateBannerPhotoEditControls();
    const slides = bannerState.slides || [];
    sec.setAttribute('data-default-banner-slides', JSON.stringify(getPortableBannerSlides(slides)));
    sec.setAttribute('data-has-photo', slides.length > 0 ? 'true' : 'false');
    sec.setAttribute('data-multi', slides.length > 1 ? 'true' : 'false');
    sec.setAttribute('data-fit', bannerState.fit || 'contain');

    if (!slides.length) {
      track.innerHTML = '';
      if (dotsEl) dotsEl.innerHTML = '';
      stopBannerAutoSlide();
      return;
    }

    const slideMarkup = (s) => {
      const source = escapeBannerAttribute(s.src);
      const blurSource = escapeBannerAttribute(String(s.src).replace(/['"\\\r\n]/g, character => encodeURIComponent(character)));
      return `
        <div class="yt-banner-slide">
          <div class="banner-bg-blur" style="background-image:url('${blurSource}')"></div>
          <img src="${source}" alt="Website banner"/>
        </div>
      `;
    };

    // Clone first slide at end for seamless infinite right-to-left sliding
    let html = slides.map(slideMarkup).join('');
    if (slides.length > 1) html += slideMarkup(slides[0]);
    track.innerHTML = html;

    if (dotsEl) {
      dotsEl.innerHTML = slides.map((_, i) =>
        `<button type="button" class="yt-slide-dot ${i === (bannerCurrentIndex % slides.length) ? 'active' : ''}" onclick="goToBannerSlide(${i})"></button>`
      ).join('');
    }

    if (bannerCurrentIndex >= slides.length) bannerCurrentIndex = 0;
    track.style.transition = 'none';
    track.style.transform = `translateX(-${bannerCurrentIndex * 100}%)`;
    startBannerAutoSlide();
  }

  function updateCarouselTransform(animate) {
    const track = document.getElementById('yt-banner-track');
    const dotsEl = document.getElementById('yt-slide-dots');
    const slides = bannerState.slides || [];
    if (!track || !slides.length) return;
    track.style.transition = animate ? 'transform 0.68s cubic-bezier(0.25, 0.8, 0.25, 1)' : 'none';
    track.style.transform = `translateX(-${bannerCurrentIndex * 100}%)`;

    if (dotsEl) {
      const activeIdx = bannerCurrentIndex % slides.length;
      dotsEl.querySelectorAll('.yt-slide-dot').forEach((d, i) => d.classList.toggle('active', i === activeIdx));
    }
  }

  function slideBannerBy(delta) {
    const slides = bannerState.slides || [];
    if (slides.length <= 1) return;
    const track = document.getElementById('yt-banner-track');
    if (delta > 0) {
      bannerCurrentIndex++;
      updateCarouselTransform(true);
      if (bannerCurrentIndex >= slides.length) {
        setTimeout(() => {
          bannerCurrentIndex = 0;
          if (track) {
            track.style.transition = 'none';
            track.style.transform = 'translateX(0%)';
          }
          updateCarouselTransform(false);
        }, 700);
      }
    } else {
      if (bannerCurrentIndex <= 0) {
        bannerCurrentIndex = slides.length;
        updateCarouselTransform(false);
        requestAnimationFrame(() => requestAnimationFrame(() => {
          bannerCurrentIndex = slides.length - 1;
          updateCarouselTransform(true);
        }));
      } else {
        bannerCurrentIndex--;
        updateCarouselTransform(true);
      }
    }
    startBannerAutoSlide();
  }

  function goToBannerSlide(idx) {
    bannerCurrentIndex = idx;
    updateCarouselTransform(true);
    startBannerAutoSlide();
  }

  function startBannerAutoSlide() {
    stopBannerAutoSlide();
    if (!bannerState.slides || bannerState.slides.length <= 1) return;
    bannerAutoTimer = setInterval(() => {
      const modalOpen = document.getElementById('modal-banner-upload')?.style.display === 'flex';
      if (!bannerIsHovering && !modalOpen) slideBannerBy(1);
    }, bannerState.intervalMs || 3500);
  }

  function stopBannerAutoSlide() {
    if (bannerAutoTimer) { clearInterval(bannerAutoTimer); bannerAutoTimer = null; }
  }

  function syncResponsiveBannerImage() { renderBannerCarousel(); }

  async function toggleBannerFitMode() {
    bannerState.fit = (bannerState.fit === 'contain') ? 'cover' : 'contain';
    renderBannerCarousel();
    await persistBannerState();
    await saveAdminChanges();
    showToast(bannerState.fit === 'cover' ? '🖥️ ফুল-ব্যানার কভার মোড চালু' : '🖼️ সম্পূর্ণ ছবি ফিট মোড চালু');
  }

  async function clearBannerPhoto() {
    if (!confirm('সব ব্যানার ফটো মুছে ডিফল্ট ডিজাইনে ফিরে যেতে চান?')) return;
    bannerState.slides = [];
    bannerCurrentIndex = 0;
    renderBannerCarousel();
    renderBannerModalGrid();
    await persistBannerState();
    saveAdminChanges();
    showToast('সব ব্যানার মুছে ফেলা হয়েছে।');
  }

  // SVG / PNG Logo Uploader Functions
  function openSvgLogoModal(slotId) {
    const sel = document.getElementById('svg-target-select');
    const target = slotId || (sel ? sel.value : 'cat_all');
    if (sel) sel.value = target;
    loadSvgSlotIntoModal(target);
    document.getElementById('modal-svg-logo-upload').style.display = 'flex';
  }

  function loadSvgSlotIntoModal(slotId) {
    currentSvgTargetSlot = slotId;
    const container = document.querySelector(`[data-logo-slot="${slotId}"]`);
    const slotEl = document.querySelector(`.svg-ico-slot[data-slot-id="${slotId}"]`);
    const fileIn = document.getElementById('svg-file-input');
    const codeIn = document.getElementById('svg-code-or-url');
    const lblIn = document.getElementById('svg-label-input');
    const prev = document.getElementById('svg-modal-preview');
    if (fileIn) fileIn.value = '';
    if (container && lblIn) {
      const spans = container.querySelectorAll(':scope > span:not(.svg-ico-slot):not(.svg-upload-chip)');
      lblIn.value = spans[0] ? spans[0].textContent.trim() : '';
    }
    if (slotEl) {
      currentSvgDraftContent = slotEl.innerHTML.trim();
      if (codeIn) codeIn.value = currentSvgDraftContent.startsWith('<svg') ? currentSvgDraftContent : '';
      if (prev) prev.innerHTML = currentSvgDraftContent;
    }
  }

  async function handleSvgFileSelect(event) {
    const file = event.target.files[0];
    if (!file) return;
    const prev = document.getElementById('svg-modal-preview');
    const codeIn = document.getElementById('svg-code-or-url');
    if (file.name.toLowerCase().endsWith('.svg') || file.type === 'image/svg+xml') {
      const text = await file.text();
      const svgMatch = text.match(/<svg[\s\S]*<\/svg>/i);
      if (svgMatch) {
        currentSvgDraftContent = svgMatch[0];
        if (codeIn) codeIn.value = currentSvgDraftContent;
        if (prev) prev.innerHTML = currentSvgDraftContent;
        return;
      }
    }
    const dataUrl = await compressImageFile(file, 256, 0.92);
    currentSvgDraftContent = `<img src="${dataUrl}" alt="icon"/>`;
    if (codeIn) codeIn.value = '';
    if (prev) prev.innerHTML = currentSvgDraftContent;
  }

  function previewSvgSlotInput(val) {
    const v = (val || '').trim();
    const prev = document.getElementById('svg-modal-preview');
    if (!v) return;
    if (v.startsWith('<svg')) {
      currentSvgDraftContent = v;
    } else {
      currentSvgDraftContent = `<img src="${v}" alt="icon"/>`;
    }
    if (prev) prev.innerHTML = currentSvgDraftContent;
  }

  function applySvgLogoChange() {
    const slotId = document.getElementById('svg-target-select').value || currentSvgTargetSlot;
    const newLabel = (document.getElementById('svg-label-input').value || '').trim();
    const container = document.querySelector(`[data-logo-slot="${slotId}"]`);
    const slotEl = document.querySelector(`.svg-ico-slot[data-slot-id="${slotId}"]`);
    if (slotEl && currentSvgDraftContent) {
      slotEl.innerHTML = currentSvgDraftContent;
    }
    if (container && newLabel) {
      const spans = container.querySelectorAll(':scope > span:not(.svg-ico-slot):not(.svg-upload-chip)');
      if (spans[0]) spans[0].textContent = newLabel;
    }
    saveAdminChanges();
    closeModal('modal-svg-logo-upload');
    showToast('✅ SVG/PNG লোগো এবং নাম সফলভাবে আপডেট ও সেভ হয়েছে!');
  }

  // Appointment Tracking & Support Chat Widget Logic
  let adminAppointmentRecords = [];
  const ADMIN_APPOINTMENT_CONFIG_STORAGE_KEY = 'lgq_appointment_endpoint_config_v1';
  let appointmentConfigSaveTimer = null;

  function readAppointmentConfig() {
    try {
      const saved = JSON.parse(localStorage.getItem(ADMIN_APPOINTMENT_CONFIG_STORAGE_KEY) || 'null');
      return saved && typeof saved === 'object' ? saved : null;
    } catch (error) {
      console.error('Unable to read saved appointment configuration:', error);
      return null;
    }
  }

  function restoreAppointmentConfig() {
    const saved = readAppointmentConfig();
    const endpoint = saved && typeof saved.endpoint === 'string' ? saved.endpoint : (window.APPOINTMENT_ENDPOINT_URL || '');
    document.getElementById('appointment-endpoint-url').value = endpoint;
    document.getElementById('appointment-admin-key').value =
      saved && typeof saved.adminKey === 'string' ? saved.adminKey : '';
    const warning = appointmentEndpointUrlWarning(endpoint);
    if (warning) document.getElementById('appointment-config-status').textContent = warning;
  }

  function appointmentEndpointUrlWarning(endpoint) {
    if (!String(endpoint || '').trim()) return '';
    let parsed;
    try {
      parsed = new URL(endpoint);
    } catch (error) {
      return 'URL malformed। Google Apps Script-এর live /exec URL দিন।';
    }
    if (/\/dev\/?$/.test(parsed.pathname)) {
      return '/dev development URL ব্যবহার করা যাবে না; Deploy → New version থেকে পাওয়া live /exec URL দিন।';
    }
    return isLiveAppsScriptExecUrl(endpoint)
      ? ''
      : 'URL malformed বা live Apps Script URL নয়। https://script.google.com/macros/s/.../exec দিন।';
  }

  function saveAppointmentConfig(showConfirmation) {
    if (!isAppointmentAdmin()) return false;
    if (appointmentConfigSaveTimer) {
      clearTimeout(appointmentConfigSaveTimer);
      appointmentConfigSaveTimer = null;
    }
    const endpointInput = document.getElementById('appointment-endpoint-url');
    const keyInput = document.getElementById('appointment-admin-key');
    const status = document.getElementById('appointment-config-status');
    const endpoint = endpointInput.value.trim();

    const urlWarning = appointmentEndpointUrlWarning(endpoint);
    if (urlWarning) {
      status.textContent = urlWarning;
      return false;
    }

    const config = { endpoint, adminKey: keyInput.value.trim() };
    try {
      localStorage.setItem(ADMIN_APPOINTMENT_CONFIG_STORAGE_KEY, JSON.stringify(config));
    } catch (error) {
      console.error('Unable to save appointment configuration:', error);
      status.textContent = 'সেটিংস এই browser-এ সেভ করা যায়নি। Browser storage অনুমতি পরীক্ষা করুন।';
      return false;
    }

    window.APPOINTMENT_ENDPOINT_URL = endpoint;
    status.textContent = showConfirmation
      ? 'URL ও admin key এই browser-এ সেভ ও প্রয়োগ হয়েছে।'
      : 'URL ও admin key auto-save হয়েছে।';
    if (endpoint && typeof window.flushAppointmentOutbox === 'function') {
      window.flushAppointmentOutbox(true);
    }
    return true;
  }

  function scheduleAppointmentConfigSave() {
    if (appointmentConfigSaveTimer) clearTimeout(appointmentConfigSaveTimer);
    document.getElementById('appointment-config-status').textContent = 'পরিবর্তন auto-save হচ্ছে…';
    appointmentConfigSaveTimer = setTimeout(() => {
      appointmentConfigSaveTimer = null;
      saveAppointmentConfig(false);
    }, 350);
  }

  function isAppointmentAdmin() {
    return typeof isAdminLoggedIn !== 'undefined' && isAdminLoggedIn;
  }

  function appointmentDateKey(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function formatAppointmentDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value || '—') : date.toLocaleString('bn-BD');
  }

  function mergeAppointmentRecords(remoteRecords) {
    const recordsBySubmissionId = new Map();
    const legacyRecords = [];
    [...(window.localAppointmentFallback || []), ...(Array.isArray(remoteRecords) ? remoteRecords : [])]
      .filter(record => record && typeof record === 'object')
      .forEach(record => {
        const normalized = {
        id: String(record.id || ''),
        submissionId: String(record.submissionId || ''),
        name: String(record.name || ''),
        phone: String(record.phone || ''),
        address: String(record.address || ''),
        service: String(record.service || ''),
        date: String(record.date || ''),
        time: String(record.time || ''),
        preferredDateTime: String(record.preferredDateTime || [record.date, record.time].filter(Boolean).join(' | ')),
        createdAt: String(record.createdAt || '')
        };
        if (normalized.submissionId) recordsBySubmissionId.set(normalized.submissionId, normalized);
        else legacyRecords.push(normalized);
      });
    const records = [...legacyRecords, ...recordsBySubmissionId.values()];
    return records.sort((a, b) => {
      const aTime = Date.parse(a.createdAt) || 0;
      const bTime = Date.parse(b.createdAt) || 0;
      return bTime - aTime;
    });
  }

  function updateAdminApptCount() {
    const el = document.getElementById('admin-appt-count');
    if (!el) return;
    el.textContent = isAppointmentAdmin()
      ? String(adminAppointmentRecords.length || (window.localAppointmentFallback || []).length)
      : '0';
  }

  function renderAdminAppointments() {
    if (!isAppointmentAdmin()) return;
    const container = document.getElementById('admin-appointments-container');
    if (!container) return;
    container.replaceChildren();

    if (!adminAppointmentRecords.length) {
      const empty = document.createElement('div');
      empty.textContent = 'কোনো অ্যাপয়েন্টমেন্ট রেকর্ড নেই।';
      empty.style.cssText = 'text-align:center;color:#888;padding:24px';
      container.appendChild(empty);
    } else {
      adminAppointmentRecords.forEach((record, index) => {
        const card = document.createElement('div');
        card.style.cssText = 'background:#fff8f9;border:1.5px solid #fce4ec;border-radius:12px;padding:12px 14px;font-size:13px;line-height:1.7;overflow-wrap:anywhere';
        const heading = document.createElement('strong');
        heading.textContent = `#${index + 1} ${record.name}`;
        heading.style.color = '#4a282f';
        card.appendChild(heading);
        [
          `ফোন: ${record.phone}`,
          `ঠিকানা: ${record.address}`,
          `সেবা: ${record.service}`,
          `পছন্দের তারিখ ও সময়: ${record.preferredDateTime || [record.date, record.time].filter(Boolean).join(' | ')}`,
          `জমার সময়: ${formatAppointmentDate(record.createdAt)}`
        ].forEach(text => {
          card.appendChild(document.createElement('br'));
          card.appendChild(document.createTextNode(text));
        });
        container.appendChild(card);
      });
    }

    const todayKey = appointmentDateKey(new Date());
    const todayCount = adminAppointmentRecords.filter(record => appointmentDateKey(record.createdAt) === todayKey).length;
    document.getElementById('appointment-today-count').textContent = String(todayCount);
    document.getElementById('appointment-total-count').textContent = String(adminAppointmentRecords.length);
    document.getElementById('appointment-export-btn').disabled = adminAppointmentRecords.length === 0;
    updateAdminApptCount();
  }

  function fetchAppointmentJsonpData(params) {
    return window.requestAppointmentJsonpData(params);
  }

  async function fetchAppointmentsJsonp(adminKey) {
    const response = await fetchAppointmentJsonpData({ action: 'list', adminKey });
    return Array.isArray(response.records) ? response.records : [];
  }

  async function testAppointmentConnection() {
    if (!isAppointmentAdmin()) return;
    const status = document.getElementById('appointment-test-status');
    const testButton = document.getElementById('appointment-test-btn');
    if (!saveAppointmentConfig(false)) {
      status.textContent = 'আগে বৈধ URL ও সেটিংস সেভ করুন।';
      return;
    }

    const endpoint = String(window.APPOINTMENT_ENDPOINT_URL || '').trim();
    const adminKey = document.getElementById('appointment-admin-key').value.trim();
    if (!endpoint || !adminKey) {
      status.textContent = 'সংযোগ পরীক্ষা করতে Web App URL এবং admin key—দুটিই দিন।';
      return;
    }

    const testId = 'appointment_test_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    const today = new Date().toISOString().slice(0, 10);
    const sample = {
      id: testId,
      name: 'ADMIN CONNECTION TEST',
      phone: '00000000000',
      address: 'Test only - no appointment row should be saved',
      service: 'Connection test',
      date: today,
      time: 'Test request',
      preferredDateTime: `${today} | Test request`,
      createdAt: new Date().toISOString()
    };

    testButton.disabled = true;
    status.textContent = 'Google Apps Script-এ test request পাঠানো হচ্ছে…';
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);
      try {
        await fetch(endpoint, {
          method: 'POST',
          mode: 'no-cors',
          headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
          body: JSON.stringify({ action: 'test', adminKey, appointment: sample }),
          signal: controller.signal
        });
      } finally {
        clearTimeout(timeoutId);
      }

      const verification = await fetchAppointmentJsonpData({
        action: 'verify',
        adminKey,
        testId
      });
      if (!verification.verified) {
        throw new Error('Apps Script did not confirm the test request. Check the deployed version and admin key.');
      }
      status.textContent = '✅ সংযোগ সফল। Test POST Apps Script-এ পৌঁছেছে; কোনো appointment row সেভ করা হয়নি।';
    } catch (error) {
      console.error('Appointment endpoint test failed:', error);
      status.textContent = `❌ সংযোগ পরীক্ষা ব্যর্থ: ${error.message} URL, deployment ও admin key যাচাই করুন।`;
    } finally {
      testButton.disabled = false;
    }
  }

  function openAppointmentsListModal() {
    if (!isAppointmentAdmin()) {
      showToast('অ্যাপয়েন্টমেন্ট তালিকা দেখতে অ্যাডমিন হিসেবে লগইন করুন।');
      return;
    }
    const modal = document.getElementById('modal-appointments-list');
    const keyInput = document.getElementById('appointment-admin-key');
    const status = document.getElementById('appointment-load-status');
    modal.style.display = 'flex';
    restoreAppointmentConfig();
    document.getElementById('appointment-test-status').textContent = '';
    adminAppointmentRecords = mergeAppointmentRecords([]);
    if (String(window.APPOINTMENT_ENDPOINT_URL || '').trim()) {
      status.textContent = 'কেন্দ্রীয় তালিকা লোড করতে “তালিকা লোড করুন” চাপুন।';
    } else {
      status.textContent = 'Endpoint URL সেট করা নেই; এখানে শুধু এই tab-এর অস্থায়ী fallback records দেখা যাবে।';
    }
    const urlWarning = appointmentEndpointUrlWarning(document.getElementById('appointment-endpoint-url').value);
    if (urlWarning) document.getElementById('appointment-config-status').textContent = urlWarning;
    else if (keyInput.value) document.getElementById('appointment-config-status').textContent = 'এই browser-এর সেভ করা URL ও admin key লোড হয়েছে।';
    renderAdminAppointments();
  }

  async function loadAppointmentRecords() {
    if (!isAppointmentAdmin()) return;
    const status = document.getElementById('appointment-load-status');
    if (!saveAppointmentConfig(false)) {
      status.textContent = 'সঠিক HTTPS Web App URL দিয়ে সেটিংস সেভ করুন।';
      return;
    }
    const endpoint = String(window.APPOINTMENT_ENDPOINT_URL || '').trim();
    if (!endpoint) {
      adminAppointmentRecords = mergeAppointmentRecords([]);
      status.textContent = 'কেন্দ্রীয় endpoint অনুপস্থিত; কেবল বর্তমান tab session-এর records দেখানো হচ্ছে।';
      renderAdminAppointments();
      return;
    }

    const adminKey = document.getElementById('appointment-admin-key').value.trim();
    if (!adminKey) {
      status.textContent = 'কেন্দ্রীয় তালিকার Apps Script admin key দিন।';
      return;
    }

    status.textContent = 'কেন্দ্রীয় অ্যাপয়েন্টমেন্ট লোড হচ্ছে…';
    try {
      const remoteRecords = await fetchAppointmentsJsonp(adminKey);
      if (!isAppointmentAdmin()) return;
      adminAppointmentRecords = mergeAppointmentRecords(remoteRecords);
      status.textContent = `${remoteRecords.length}টি কেন্দ্রীয় রেকর্ড লোড হয়েছে।`;
    } catch (error) {
      console.error('Unable to load central appointments:', error);
      adminAppointmentRecords = mergeAppointmentRecords([]);
      status.textContent = `কেন্দ্রীয় তালিকা পাওয়া যায়নি (${error.message}); বর্তমান tab-এর অস্থায়ী records দেখানো হচ্ছে।`;
    }
    renderAdminAppointments();
  }

  function csvAppointmentCell(value) {
    let text = String(value == null ? '' : value);
    if (/^[\u0000-\u0020]*[=+\-@]/.test(text)) text = "'" + text;
    return `"${text.replace(/"/g, '""')}"`;
  }

  function exportAppointmentsCsv() {
    if (!isAppointmentAdmin()) return;
    if (!adminAppointmentRecords.length) {
      showToast('ডাউনলোড করার মতো কোনো রেকর্ড নেই।');
      return;
    }
    const rows = [
      ['নাম', 'ফোন নম্বর', 'ঠিকানা', 'সেবার ধরন', 'পছন্দের তারিখ', 'পছন্দের সময়', 'পছন্দের তারিখ ও সময়', 'জমার সময়'],
      ...adminAppointmentRecords.map(record => [
        record.name, record.phone, record.address, record.service,
        record.date, record.time,
        record.preferredDateTime || [record.date, record.time].filter(Boolean).join(' | '),
        formatAppointmentDate(record.createdAt)
      ])
    ];
    const csv = '\uFEFF' + rows.map(row => row.map(csvAppointmentCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `appointments_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  let chatVoiceRecorder = null;
  let chatVoiceStartPending = false;
  const SUPPORT_CHAT_SIZE_STORAGE_KEY = 'lgq_support_chat_default_size_v1';
  // Publish-time defaults; visitors on other browsers use these until the site is redeployed.
  const SUPPORT_CHAT_DEFAULT_SIZE = Object.freeze({ width: 350, height: 460 });
  const SUPPORT_CHAT_SIZE_LIMITS = Object.freeze({
    minWidth: 280,
    maxWidth: 520,
    minHeight: 300,
    maxHeight: 680
  });
  let supportChatSize = { ...SUPPORT_CHAT_DEFAULT_SIZE };
  const SUPPORT_CHAT_DISMISSED_SESSION_KEY = 'lgq_support_chat_dismissed_v1';
  const SUPPORT_CHAT_AUTO_OPEN_DELAY_MS = 4000;
  let supportChatDismissed = false;
  let supportChatAutoOpenTimer = null;
  try {
    supportChatDismissed = sessionStorage.getItem(SUPPORT_CHAT_DISMISSED_SESSION_KEY) === '1';
  } catch (error) {
    console.warn('Unable to restore chat dismissal state:', error);
  }

  function setSupportChatDismissed(dismissed) {
    supportChatDismissed = dismissed;
    cancelSupportChatAutoOpen();
    try {
      if (dismissed) sessionStorage.setItem(SUPPORT_CHAT_DISMISSED_SESSION_KEY, '1');
      else sessionStorage.removeItem(SUPPORT_CHAT_DISMISSED_SESSION_KEY);
    } catch (error) {
      console.warn('Unable to save chat dismissal state:', error);
    }
  }

  function cancelSupportChatAutoOpen() {
    if (supportChatAutoOpenTimer !== null) {
      clearTimeout(supportChatAutoOpenTimer);
      supportChatAutoOpenTimer = null;
    }
  }

  function scheduleSupportChatAutoOpen() {
    cancelSupportChatAutoOpen();
    if (isAdminLoggedIn || supportChatDismissed) return;
    supportChatAutoOpenTimer = setTimeout(() => {
      supportChatAutoOpenTimer = null;
      if (!isAdminLoggedIn && !supportChatDismissed) toggleSupportChat(true);
    }, SUPPORT_CHAT_AUTO_OPEN_DELAY_MS);
  }

  window.addEventListener('pagehide', cancelSupportChatAutoOpen);
  window.addEventListener('beforeunload', cancelSupportChatAutoOpen);
  window.addEventListener('pageshow', event => {
    if (event.persisted) scheduleSupportChatAutoOpen();
  });

  function normalizeSupportChatSize(size) {
    const width = Number(size && size.width);
    const height = Number(size && size.height);
    return {
      width: Math.round(Number.isFinite(width)
        ? Math.min(SUPPORT_CHAT_SIZE_LIMITS.maxWidth, Math.max(SUPPORT_CHAT_SIZE_LIMITS.minWidth, width))
        : SUPPORT_CHAT_DEFAULT_SIZE.width),
      height: Math.round(Number.isFinite(height)
        ? Math.min(SUPPORT_CHAT_SIZE_LIMITS.maxHeight, Math.max(SUPPORT_CHAT_SIZE_LIMITS.minHeight, height))
        : SUPPORT_CHAT_DEFAULT_SIZE.height)
    };
  }

  function updateSupportChatSizeLabel() {
    const label = document.getElementById('chat-size-label');
    if (label) label.textContent = `${supportChatSize.width} × ${supportChatSize.height}px`;
  }

  function applySupportChatSize(size) {
    const box = document.getElementById('lgq-chat-box');
    if (!box) return;
    supportChatSize = normalizeSupportChatSize(size);
    box.style.setProperty('--lgq-chat-width', `${supportChatSize.width}px`);
    box.style.setProperty('--lgq-chat-height', `${supportChatSize.height}px`);
    updateSupportChatSizeLabel();
  }

  function initializeSupportChatSize() {
    let size = SUPPORT_CHAT_DEFAULT_SIZE;
    try {
      const saved = JSON.parse(localStorage.getItem(SUPPORT_CHAT_SIZE_STORAGE_KEY) || 'null');
      if (saved && typeof saved === 'object') size = saved;
    } catch (error) {
      console.warn('Unable to restore saved chat size; using the code defaults:', error);
    }
    applySupportChatSize(size);
  }

  function saveSupportChatSize() {
    if (!isAdminLoggedIn) return false;
    const status = document.getElementById('chat-size-status');
    try {
      localStorage.setItem(SUPPORT_CHAT_SIZE_STORAGE_KEY, JSON.stringify(supportChatSize));
      if (status) status.textContent = 'সাইজ এই browser-এ সেভ ও প্রয়োগ হয়েছে।';
      return true;
    } catch (error) {
      console.error('Unable to save chat size:', error);
      if (status) status.textContent = 'সাইজ সেভ হয়নি—browser storage অনুমতি পরীক্ষা করুন।';
      return false;
    }
  }

  function bindSupportChatResize() {
    const box = document.getElementById('lgq-chat-box');
    const handle = document.getElementById('chat-resize-handle');
    if (!box || !handle || handle.dataset.resizeBound === '1') return;
    handle.dataset.resizeBound = '1';

    let resizing = false;
    let pointerId = null;
    let startX = 0;
    let startY = 0;
    let startWidth = 0;
    let startHeight = 0;

    const onPointerMove = event => {
      if (!resizing || event.pointerId !== pointerId) return;
      event.preventDefault();
      applySupportChatSize({
        width: startWidth + startX - event.clientX,
        height: startHeight + startY - event.clientY
      });
      const status = document.getElementById('chat-size-status');
      if (status) status.textContent = 'পরিবর্তন হয়েছে—স্থায়ী করতে Save / Apply চাপুন।';
    };

    const stopResizing = event => {
      if (!resizing || event.pointerId !== pointerId) return;
      resizing = false;
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerup', stopResizing);
      document.removeEventListener('pointercancel', stopResizing);
      if (typeof handle.releasePointerCapture === 'function' && handle.hasPointerCapture(pointerId)) {
        handle.releasePointerCapture(pointerId);
      }
      pointerId = null;
    };

    handle.addEventListener('pointerdown', event => {
      if (!isAdminLoggedIn || event.button !== 0) return;
      event.preventDefault();
      resizing = true;
      pointerId = event.pointerId;
      const rect = box.getBoundingClientRect();
      startWidth = rect.width;
      startHeight = rect.height;
      startX = event.clientX;
      startY = event.clientY;
      if (typeof handle.setPointerCapture === 'function') handle.setPointerCapture(pointerId);
      document.addEventListener('pointermove', onPointerMove);
      document.addEventListener('pointerup', stopResizing);
      document.addEventListener('pointercancel', stopResizing);
    });
  }

  initializeSupportChatSize();
  bindSupportChatResize();

  function setChatVoiceButtonState(isRecording, isPending) {
    const button = document.getElementById('chat-voice-btn');
    if (!button) return;
    button.disabled = Boolean(isPending);
    button.classList.toggle('recording', Boolean(isRecording));
    button.setAttribute('aria-pressed', isRecording ? 'true' : 'false');
    button.title = isRecording ? 'রেকর্ডিং বন্ধ করে যোগ করুন' : 'ভয়েস রেকর্ড করুন';
    button.setAttribute('aria-label', button.title);
    button.innerHTML = `<i class="fas ${isRecording ? 'fa-stop' : 'fa-microphone'}"></i>`;
  }

  function appendChatAudioMessage(blob, label) {
    const messages = document.getElementById('chat-messages');
    if (!messages) return;
    const message = document.createElement('div');
    message.className = 'cmsg user';
    const caption = document.createElement('div');
    caption.textContent = label;
    const player = document.createElement('audio');
    player.controls = true;
    player.preload = 'metadata';
    player.src = URL.createObjectURL(blob);
    message.append(caption, player);
    messages.appendChild(message);
    messages.scrollTop = messages.scrollHeight;
  }

  async function toggleChatVoiceRecording() {
    if (chatVoiceStartPending) return;
    if (chatVoiceRecorder && chatVoiceRecorder.state === 'recording') {
      chatVoiceRecorder.stop();
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
      showToast('এই ব্রাউজারে মাইক্রোফোন রেকর্ডিং সমর্থিত নয়।');
      return;
    }

    chatVoiceStartPending = true;
    setChatVoiceButtonState(false, true);
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!document.getElementById('lgq-chat-box').classList.contains('open')) {
        stream.getTracks().forEach(track => track.stop());
        chatVoiceStartPending = false;
        setChatVoiceButtonState(false, false);
        return;
      }

      const recorder = new MediaRecorder(stream);
      const chunks = [];
      recorder.addEventListener('dataavailable', event => {
        if (event.data && event.data.size) chunks.push(event.data);
      });
      recorder.addEventListener('error', event => {
        console.error('Chat voice recording failed:', event.error);
        showToast('ভয়েস রেকর্ডিংয়ে সমস্যা হয়েছে। আবার চেষ্টা করুন।');
        if (recorder.state === 'recording') recorder.stop();
      });
      recorder.addEventListener('stop', () => {
        stream.getTracks().forEach(track => track.stop());
        if (chatVoiceRecorder === recorder) chatVoiceRecorder = null;
        chatVoiceStartPending = false;
        setChatVoiceButtonState(false, false);
        if (chunks.length) {
          appendChatAudioMessage(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }), '🎤 ভয়েস মেসেজ');
        } else {
          showToast('রেকর্ডিংয়ে কোনো অডিও পাওয়া যায়নি।');
        }
      });

      chatVoiceRecorder = recorder;
      recorder.start();
      chatVoiceStartPending = false;
      setChatVoiceButtonState(true, false);
    } catch (error) {
      if (stream) stream.getTracks().forEach(track => track.stop());
      chatVoiceRecorder = null;
      chatVoiceStartPending = false;
      setChatVoiceButtonState(false, false);
      console.error('Unable to start chat voice recording:', error);
      showToast(`মাইক্রোফোন চালু করা যায়নি: ${error.message || 'অনুমতি দিন এবং HTTPS-এ চেষ্টা করুন।'}`);
    }
  }

  function toggleSupportChat(force) {
    const box = document.getElementById('lgq-chat-box');
    if (!box) return;
    const shouldOpen = force === true || (force !== false && !box.classList.contains('open'));
    if (!shouldOpen && chatVoiceRecorder && chatVoiceRecorder.state === 'recording') {
      chatVoiceRecorder.stop();
    }
    if (shouldOpen) {
      setSupportChatDismissed(false);
      box.classList.add('open');
    } else {
      setSupportChatDismissed(true);
      box.classList.remove('open');
    }
  }

  function sendSupportChatMessage() {
    const inp = document.getElementById('chat-text-input');
    const msgs = document.getElementById('chat-messages');
    const txt = (inp ? inp.value : '').trim();
    if (!txt || !msgs) return;
    const u = document.createElement('div');
    u.className = 'cmsg user';
    u.textContent = txt;
    msgs.appendChild(u);
    inp.value = '';
    msgs.scrollTop = msgs.scrollHeight;
    setTimeout(() => {
      const b = document.createElement('div');
      b.className = 'cmsg bot';
      b.innerHTML = `ধন্যবাদ! সরাসরি দ্রুত উত্তরের জন্য <a href="https://wa.me/8801629654102?text=${encodeURIComponent(txt)}" target="_blank" style="color:#25d366;font-weight:700">WhatsApp-এ পাঠান</a>।`;
      msgs.appendChild(b);
      msgs.scrollTop = msgs.scrollHeight;
    }, 600);
  }

  function handleChatFileUpload(e) {
    const file = e.target.files[0];
    const msgs = document.getElementById('chat-messages');
    if (!file || !msgs) return;
    const url = URL.createObjectURL(file);
    const u = document.createElement('div');
    u.className = 'cmsg user';
    if (file.type.startsWith('image/')) {
      u.innerHTML = `<div>📷 ${file.name}</div><img src="${url}" alt="uploaded"/>`;
    } else if (file.type.startsWith('video/')) {
      u.innerHTML = `<div>🎥 ${file.name}</div><video src="${url}" controls playsinline></video>`;
    } else if (file.type.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|aac|webm)$/i.test(file.name)) {
      const caption = document.createElement('div');
      caption.textContent = `🔊 ${file.name}`;
      const player = document.createElement('audio');
      player.controls = true;
      player.preload = 'metadata';
      player.src = url;
      u.append(caption, player);
    } else {
      u.innerHTML = `📎 <a href="${url}" download="${file.name}" style="color:#fff;text-decoration:underline">${file.name}</a>`;
    }
    msgs.appendChild(u);
    msgs.scrollTop = msgs.scrollHeight;
    e.target.value = '';
  }

  function openChatAvatarModal() {
    document.getElementById('modal-chat-avatar').style.display = 'flex';
  }

  async function handleSupportAvatarUpload(e) {
    const file = e.target.files[0];
    if (!file) return;
    const dataUrl = await compressImageFile(file, 256, 0.9);
    const img1 = document.getElementById('support-avatar-img');
    const img2 = document.getElementById('chat-launcher-avatar');
    if (img1) img1.src = dataUrl;
    if (img2) img2.src = dataUrl;
    try { localStorage.setItem('lgq_saved_support_avatar', dataUrl); } catch (err) {}
    showToast('✅ সাপোর্ট কাস্টমার কেয়ার ফটো আপডেট হয়েছে!');
  }

  function applySupportAvatarPath() {
    const pathInput = document.getElementById('support-avatar-path');
    const path = window.normalizeAssetPath(pathInput ? pathInput.value : '');
    if (!/\.(?:jpe?g|png)(?:[?#].*)?$/i.test(path)) {
      showToast('শুধু .jpg, .jpeg বা .png ছবির পাথ দিন।');
      return;
    }
    const img1 = document.getElementById('support-avatar-img');
    const img2 = document.getElementById('chat-launcher-avatar');
    if (img1) img1.setAttribute('src', path);
    if (img2) img2.setAttribute('src', path);
    try { localStorage.setItem('lgq_saved_support_avatar', path); } catch (err) {}
    saveAdminChanges();
    showToast('✅ সাপোর্ট কাস্টমার কেয়ার ছবির পাথ সেট ও সেভ হয়েছে!');
  }

  // Google Map Setup & Directions
  let clinicMapState = { address: 'Dhaka, Bangladesh', link: 'https://maps.app.goo.gl/8JaUmM17DrkYNEUC7' };

  function openMapSetupModal() {
    document.getElementById('map-setup-address').value = clinicMapState.address || '';
    document.getElementById('map-setup-link').value = clinicMapState.link || '';
    document.getElementById('modal-map-setup').style.display = 'flex';
  }

  function renderClinicMap(data) {
    const addr = (data.address || 'Dhaka, Bangladesh').trim();
    const link = (data.link || '').trim();
    const enc = encodeURIComponent(addr);
    const iframe = document.getElementById('clinic-map-iframe');
    const disp = document.getElementById('map-address-display');
    const shortLbl = document.getElementById('map-short-label');
    const dirBtn = document.getElementById('map-directions-btn');
    if (iframe) iframe.src = `https://maps.google.com/maps?q=${enc}&t=&z=15&ie=UTF8&iwloc=&output=embed`;
    if (disp) disp.textContent = addr + ' — নিচের বাটনে ক্লিক করে সরাসরি Google Maps-এ ডিরেকশন দেখুন';
    if (shortLbl) shortLbl.textContent = addr;
    if (dirBtn) dirBtn.href = link || `https://www.google.com/maps/dir/?api=1&destination=${enc}`;
  }

  function applyClinicMap() {
    const address = (document.getElementById('map-setup-address').value || '').trim();
    const link = (document.getElementById('map-setup-link').value || '').trim();
    if (!address && !link) {
      alert('অনুগ্রহ করে শোরুমের ঠিকানা বা Google Maps লিংক লিখুন।');
      return;
    }
    clinicMapState = { address: address || 'Clinic Location', link };
    renderClinicMap(clinicMapState);
    try { localStorage.setItem('lgq_saved_map', JSON.stringify(clinicMapState)); } catch (e) {}
    saveAdminChanges();
    closeModal('modal-map-setup');
    showToast('📍 Google Map ও ডিরেকশন সফলভাবে সেভ হয়েছে!');
  }

  function navigateFromLiveLocation() {
    const dest = encodeURIComponent(clinicMapState.address || 'Dhaka, Bangladesh');
    const fallbackUrl = clinicMapState.link || `https://www.google.com/maps/dir/?api=1&destination=${dest}`;
    if (!navigator.geolocation) {
      window.open(fallbackUrl, '_blank', 'noopener');
      return;
    }
    showToast('📍 আপনার লাইভ লোকেশন নেওয়া হচ্ছে...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        const url = `https://www.google.com/maps/dir/?api=1&origin=${latitude},${longitude}&destination=${dest}`;
        window.open(url, '_blank', 'noopener');
      },
      () => {
        window.open(fallbackUrl, '_blank', 'noopener');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }

  // YouTube Setup Modal & Responsive Player Rendering
  function openYouTubeSetupModal() {
    document.getElementById('yt-setup-title').value = clinicYouTubeState.title || 'ফার্নিচার ও অটো ডোরের কাজ (YouTube)';
    document.getElementById('yt-setup-url').value = clinicYouTubeState.url || '';
    document.getElementById('modal-youtube-setup').style.display = 'flex';
  }

  function renderClinicYouTube(ytData) {
    const wrap = document.getElementById('clinicYtWrap');
    const titleEl = document.getElementById('clinic-yt-title');
    const statusEl = document.getElementById('clinic-yt-status');
    if (!wrap) return;

    if (titleEl && ytData.title) titleEl.textContent = ytData.title;
    const parsed = parseYouTubeUrl(ytData.url);
    if (parsed) {
      wrap.className = parsed.isShorts ? 'yt-responsive-wrap yt-shorts' : 'yt-responsive-wrap';
      wrap.innerHTML = `<iframe src="https://www.youtube.com/embed/${parsed.id}?rel=0&playsinline=1" title="${(ytData.title || 'Clinic Video').replace(/"/g, '')}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen loading="lazy"></iframe>`;
      if (statusEl) statusEl.textContent = parsed.isShorts ? 'YouTube Shorts (মোবাইল ফিট)' : 'YouTube HD (16:9 রেসপনসিভ)';
    }
  }

  function applyClinicYouTubeVideo() {
    const title = (document.getElementById('yt-setup-title').value || '').trim() || 'ফার্নিচার ও অটো ডোরের কাজ (YouTube)';
    const url = (document.getElementById('yt-setup-url').value || '').trim();
    const parsed = parseYouTubeUrl(url);
    if (!parsed) {
      alert('সঠিক YouTube ভিডিও বা Shorts লিংক দিন! যেমন: https://www.youtube.com/watch?v=... বা https://youtu.be/...');
      return;
    }
    clinicYouTubeState = { url, title };
    renderClinicYouTube(clinicYouTubeState);
    try { localStorage.setItem('lgq_saved_clinic_yt', JSON.stringify(clinicYouTubeState)); } catch (e) {}
    saveAdminChanges();
    closeModal('modal-youtube-setup');
    showToast('📺 YouTube ভিডিও মোবাইল ও ডেস্কটপের জন্য সফলভাবে সেট হয়েছে!');
  }

  window.addEventListener('resize', () => {
    if (bannerState.slides && bannerState.slides.length) renderBannerCarousel();
    else applyBannerHeightState();
  });
  bindBannerInteractions();

  function logoutAdmin() {
    closeModal('modal-appointments-list');
    isAdminLoggedIn = false;
    bannerPhotoEditEnabled = false;
    bannerPhotoDrag = null;
    const bannerFrame = document.getElementById('yt-banner-frame');
    if (bannerFrame) bannerFrame.classList.remove('photo-panning');
    updateBannerPhotoEditControls();
    document.body.classList.remove('admin-logged-in');
    toggleEditMode(false);
    document.getElementById('admin-top-bar').style.display = 'none';
    updateAdminApptCount();
    const lockBtn = document.getElementById('admin-lock-btn');
    if (lockBtn) lockBtn.style.display = 'none';
    showToast('লগআউট সম্পন্ন হয়েছে।');
  }

  // 2. Toggle Live Edit Mode
  function toggleEditMode(forceState) {
    if (!isAdminLoggedIn) return;
    isEditMode = (forceState !== undefined) ? forceState : !isEditMode;
    const body = document.body;
    const btn = document.getElementById('btn-toggle-edit');
    const txt = document.getElementById('txt-edit-mode');

    if (isEditMode) {
      body.classList.add('admin-editing');
      btn.classList.add('active');
      txt.textContent = 'এডিট মোড সক্রিয় (ক্লিক করে এডিট করুন)';
      ensureAllServiceCardsVisible();
      enableInPlaceEditing(true);
      attachSectionToolbars();
      showToast('✏️ এডিট মোড চালু হয়েছে! যে কোনো লেখার উপর ক্লিক করে সরাসরি টাইপ করুন বা ছবিতে ক্লিক করুন।');
    } else {
      body.classList.remove('admin-editing');
      btn.classList.remove('active');
      txt.textContent = 'এডিট মোড চালু করুন';
      enableInPlaceEditing(false);
      removeSectionToolbars();
      ensureAllServiceCardsVisible();
      showToast('ভিউ মোডে ফিরে এসেছেন।');
    }
  }

  function enableInPlaceEditing(enable) {
    const root = document.getElementById('website-root') || document.body;

    // Comprehensive selector covering EVERY piece of text in every corner
    const editableSelectors = [
      'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'span', 'strong', 'b', 'em', 'small', 'a', 'label', 'li', 'button',
      '.banner-pill-tag', '.banner-title-main', '.banner-services-line', '.banner-sub-main',
      '.doc-name', '.doc-title', '.doc-bio', '.doc-badge', '.doc-tag', '.doc-add span',
      '.ci strong', '.ci span', '.cf-txt h4', '.cf-txt p',
      '.mi strong', '.mi span', '.mi .ico',
      '.cpill', '.cpill span', '.sfb',
      '.sc-name', '.sc-desc', '.amt', '.val', '.old-price', '.offer-badge', '.sc-tag', '.lbl',
      '.btn-appt', '.hb1', '.hb2', '.topbar', '.topbar span', '.topbar a', '.fbot p', '.sec-tag', '.sec-h2', '.sec-p'
    ].join(', ');

    root.querySelectorAll(editableSelectors).forEach(el => {
      if (el.closest('#admin-top-bar') || el.closest('.ad-modal-overlay') || el.closest('#admin-lock-btn') || el.closest('.section-toolbar') || el.closest('.card-toolbar') || el.closest('.card-upload-overlay') || el.closest('.doc-upload-overlay') || el.closest('.banner-admin-controls') || el.closest('.hero-eye-toggle') || el.closest('.yt-edit-trigger') || el.closest('.svg-upload-chip') || el.closest('.svg-ico-slot') || el.closest('.yt-banner-resizer') || el.closest('.yt-slide-btn') || el.closest('.yt-slide-dot')) return;
      el.setAttribute('contenteditable', enable ? 'true' : 'false');
      el.setAttribute('spellcheck', 'false');
    });

    if (enable) {
      setupCardUploadButtons();
      document.querySelectorAll('img').forEach(img => {
        if (img.closest('#admin-top-bar') || img.closest('.ad-modal-overlay') || img.closest('.yt-banner-slide') || img.closest('.svg-ico-slot')) return;
        img.onclick = function(e) {
          e.preventDefault();
          e.stopPropagation();
          openImageEditor(img);
        };
      });
    } else {
      document.querySelectorAll('img').forEach(img => {
        img.onclick = null;
      });
    }
  }

  function addPhotoPathButton(label, container, description) {
    if (label.querySelector('.photo-path-button')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'photo-path-button';
    button.textContent = 'পাথ';
    button.style.cssText = 'background:transparent;color:#fff;border:0;text-decoration:underline;font:inherit;cursor:pointer';
    button.addEventListener('click', function(event) {
      event.preventDefault();
      event.stopPropagation();
      promptPhotoPath(container, description);
    });
    label.appendChild(button);
  }

  function setupCardUploadButtons() {
    // 1. Service Cards photo upload button
    document.querySelectorAll('.sc .sc-img').forEach(imgBox => {
      let label = imgBox.querySelector('.card-upload-overlay');
      if (!label) {
        imgBox.style.position = 'relative';
        label = document.createElement('label');
        label.className = 'card-upload-overlay';
        label.innerHTML = '<i class="fas fa-camera"></i> ছবি আপলোড <input type="file" accept="image/*" style="display:none" onchange="uploadCardPhoto(event, this)"/>';
        imgBox.appendChild(label);
      }
      addPhotoPathButton(label, imgBox, 'সার্ভিস ছবি');
    });

    // 2. Doctor Cards photo upload button
    document.querySelectorAll('.doc-card .doc-img').forEach(docBox => {
      let label = docBox.querySelector('.doc-upload-overlay');
      if (!label) {
        docBox.style.position = 'relative';
        label = document.createElement('label');
        label.className = 'doc-upload-overlay';
        label.innerHTML = '<i class="fas fa-camera"></i> কারিগরের ছবি <input type="file" accept="image/*" style="display:none" onchange="uploadDocPhoto(event, this)"/>';
        docBox.appendChild(label);
      }
      addPhotoPathButton(label, docBox, 'কারিগরের ছবি');
    });
  }

  function uploadCardPhoto(event, input) {
    const file = event.target.files[0];
    if (!file) return;
    const container = input.closest('.sc-img');
    const reader = new FileReader();
    reader.onload = function(e) {
      let img = container.querySelector('img');
      if (img) {
        img.src = e.target.result;
      } else {
        img = document.createElement('img');
        img.src = e.target.result;
        img.alt = 'সার্ভিস ছবি';
        img.style.width = '100%';
        img.style.height = '100%';
        img.style.objectFit = 'cover';
        img.style.display = 'block';
        container.prepend(img);
      }
      saveAdminChanges();
      showToast('✅ নতুন সার্ভিস ছবি সফলভাবে পরিবর্তন ও সেভ হয়েছে!');
    };
    reader.readAsDataURL(file);
  }

  function promptPhotoPath(container, label) {
    if (!container) return;
    const path = prompt(`${label}র পাথ দিন (যেমন: assets/photo.jpg):`);
    if (!path) return;
    const normalizedPath = window.normalizeAssetPath(path);
    if (!/\.(?:jpe?g|png)(?:[?#].*)?$/i.test(normalizedPath)) {
      showToast('শুধু .jpg, .jpeg বা .png ছবির পাথ দিন।');
      return;
    }
    let img = container.querySelector('img');
    if (!img) {
      img = document.createElement('img');
      img.alt = label;
      img.style.width = '100%';
      img.style.height = '100%';
      img.style.objectFit = 'cover';
      img.style.display = 'block';
      container.prepend(img);
    }
    img.setAttribute('src', normalizedPath);
    saveAdminChanges();
    showToast(`✅ ${label}র পাথ সেট ও সেভ হয়েছে!`);
  }

  function uploadDocPhoto(event, input) {
    const file = event.target.files[0];
    if (!file) return;
    const container = input.closest('.doc-img');
    const reader = new FileReader();
    reader.onload = function(e) {
      let img = container.querySelector('img');
      if (img) {
        img.src = e.target.result;
      } else {
        container.childNodes.forEach(n => {
          if (n.nodeType === Node.TEXT_NODE) n.textContent = '';
        });
        img = document.createElement('img');
        img.src = e.target.result;
        img.alt = 'কারিগরের ছবি';
        img.style.width = '100%';
        img.style.height = '100%';
        img.style.objectFit = 'cover';
        img.style.borderRadius = '18px 18px 0 0';
        img.style.display = 'block';
        container.prepend(img);
      }
      saveAdminChanges();
      showToast('✅ কারিগরের ছবি সফলভাবে পরিবর্তন ও সেভ হয়েছে!');
    };
    reader.readAsDataURL(file);
  }

  function openDoctorContactModal() {
    const docNames = document.querySelectorAll('.doc-name');
    const docTitles = document.querySelectorAll('.doc-title');
    const docBios = document.querySelectorAll('.doc-bio');

    if (docNames[0]) document.getElementById('doc1-name-input').value = docNames[0].textContent.trim();
    if (docTitles[0]) document.getElementById('doc1-title-input').value = docTitles[0].textContent.trim();
    if (docBios[0]) document.getElementById('doc1-bio-input').value = docBios[0].textContent.trim();

    if (docNames[1]) document.getElementById('doc2-name-input').value = docNames[1].textContent.trim();
    if (docTitles[1]) document.getElementById('doc2-title-input').value = docTitles[1].textContent.trim();
    if (docBios[1]) document.getElementById('doc2-bio-input').value = docBios[1].textContent.trim();

    const ciItems = document.querySelectorAll('.ci');
    if (ciItems.length >= 4) {
      const phoneEl = ciItems[0].querySelector('strong');
      if (phoneEl) document.getElementById('clinic-phone-input').value = phoneEl.textContent.trim();

      const fbEl = ciItems[2].querySelector('span');
      if (fbEl) document.getElementById('clinic-fb-input').value = fbEl.textContent.trim();

      const addrEl = ciItems[3].querySelector('strong');
      if (addrEl) document.getElementById('clinic-address-input').value = addrEl.textContent.trim();
    }

    document.getElementById('modal-doctor-contact').style.display = 'flex';
  }

  function saveDoctorContactInfo() {
    const docNames = document.querySelectorAll('.doc-name');
    const docTitles = document.querySelectorAll('.doc-title');
    const docBios = document.querySelectorAll('.doc-bio');

    const d1Name = document.getElementById('doc1-name-input').value;
    const d1Title = document.getElementById('doc1-title-input').value;
    const d1Bio = document.getElementById('doc1-bio-input').value;

    const d2Name = document.getElementById('doc2-name-input').value;
    const d2Title = document.getElementById('doc2-title-input').value;
    const d2Bio = document.getElementById('doc2-bio-input').value;

    const clinicAddr = document.getElementById('clinic-address-input').value;
    const clinicPhone = document.getElementById('clinic-phone-input').value;
    const clinicFb = document.getElementById('clinic-fb-input').value;

    if (docNames[0] && d1Name) docNames[0].textContent = d1Name;
    if (docTitles[0] && d1Title) docTitles[0].textContent = d1Title;
    if (docBios[0] && d1Bio) docBios[0].textContent = d1Bio;

    if (docNames[1] && d2Name) docNames[1].textContent = d2Name;
    if (docTitles[1] && d2Title) docTitles[1].textContent = d2Title;
    if (docBios[1] && d2Bio) docBios[1].textContent = d2Bio;

    const ciItems = document.querySelectorAll('.ci');
    if (ciItems.length >= 4) {
      if (clinicPhone) {
        const p1 = ciItems[0].querySelector('strong');
        if (p1) p1.textContent = clinicPhone;
        const p2 = ciItems[1].querySelector('span');
        if (p2) p2.textContent = clinicPhone + ' — যেকোনো সময়';
      }
      if (clinicFb) {
        const fb = ciItems[2].querySelector('span');
        if (fb) fb.textContent = clinicFb;
      }
      if (clinicAddr) {
        const addr = ciItems[3].querySelector('strong');
        if (addr) addr.textContent = clinicAddr;
      }
    }

    const showroomFeatureAddr = document.querySelector('.cf-txt p');
    if (showroomFeatureAddr && clinicAddr) {
      showroomFeatureAddr.textContent = `শোরুমের ঠিকানা: ${clinicAddr} — Google Maps-এ দেখুন।`;
    }

    closeModal('modal-doctor-contact');
    saveAdminChanges();
    showToast('✅ কারিগরি দল ও যোগাযোগের তথ্য সফলভাবে আপডেট ও সেভ করা হয়েছে!');
  }

  // Section Visibility (Eye Icon Hide / Show System)
  const managedSectionDefs = [
    { key: 'header-banner-section', selector: '#header-banner-section', label: 'YouTube সাইজের ব্যানার স্লাইডার' },
    { key: 'cats', selector: '#cats', label: 'পণ্য ক্যাটাগরি বার' },
    { key: 'subf', selector: '#subf', label: 'পণ্যের সাব-ফিল্টার বার' },
    { key: 'hero', selector: '#hero', label: 'প্রধান শিরোনাম ও পণ্যের কার্ড' },
    { key: 'services', selector: '#services', label: 'আমাদের পণ্যসমূহ (১১টি পণ্য কার্ড)' },
    { key: 'clinic', selector: '#clinic', label: 'আমাদের সম্পর্কে ও YouTube ভিডিও সেকশন' },
    { key: 'doctors', selector: '#doctors', label: 'ফার্নিচার ও অটো ডোর কারিগরি দল' },
    { key: 'banner', selector: '#banner', label: 'ফার্নিচার ও অটো ডোর কল-টু-অ্যাকশন ব্যানার' },
    { key: 'why', selector: '#why', label: 'কেন আমাদের বেছে নেবেন (আমাদের বিশেষত্ব)' },
    { key: 'reviews', selector: '#reviews', label: 'পণ্যের বৈশিষ্ট্য' },
    { key: 'location-map', selector: '#location-map', label: 'গুগল ম্যাপ ও লোকেশন (#location-map)' },
    { key: 'appointment', selector: '#appointment', label: 'অ্যাপয়েন্টমেন্ট ও যোগাযোগ ফর্ম' },
    { key: 'footer', selector: 'footer', label: 'ফুটার (নিচের অংশ)' }
  ];
  let hiddenSectionsList = [];

  function resolveSectionElement(secKey) {
    const def = managedSectionDefs.find(d => d.key === secKey);
    if (def) return document.querySelector(def.selector);
    return document.getElementById(secKey) || document.querySelector(`[data-sec-key="${secKey}"]`);
  }

  function applyHiddenSections() {
    const rootEl = document.getElementById('website-root');
    if (rootEl) rootEl.setAttribute('data-lgq-hidden-sections', JSON.stringify(hiddenSectionsList));

    managedSectionDefs.forEach(def => {
      const el = document.querySelector(def.selector);
      if (!el) return;
      el.setAttribute('data-sec-key', def.key);
      el.setAttribute('data-sec-hidden', hiddenSectionsList.includes(def.key) ? 'true' : 'false');
      el.classList.toggle('lgq-section-hidden', hiddenSectionsList.includes(def.key));
    });
    document.querySelectorAll('.custom-added-section').forEach((el, i) => {
      const key = el.getAttribute('data-sec-key') || ('custom_sec_' + i);
      el.setAttribute('data-sec-key', key);
      el.setAttribute('data-sec-hidden', hiddenSectionsList.includes(key) ? 'true' : 'false');
      el.classList.toggle('lgq-section-hidden', hiddenSectionsList.includes(key));
    });
  }

  function toggleSectionVisibility(secKey) {
    const idx = hiddenSectionsList.indexOf(secKey);
    if (idx === -1) {
      hiddenSectionsList.push(secKey);
      showToast('🙈 সেকশনটি হাইড করা হয়েছে! আবার দেখাতে অ্যাডমিন প্যানেলের "সেকশন হাইড / শো" চোখের আইকনে ক্লিক করুন।');
    } else {
      hiddenSectionsList.splice(idx, 1);
      showToast('👁️ সেকশনটি আবার ওপেন করা হয়েছে!');
    }
    applyHiddenSections();
    try { localStorage.setItem('lgq_saved_hidden_sections', JSON.stringify(hiddenSectionsList)); } catch (e) {}
    saveAdminChanges();
    if (document.getElementById('modal-section-visibility').style.display === 'flex') {
      renderSectionVisibilityList();
    }
  }

  function showAllSections() {
    hiddenSectionsList = [];
    applyHiddenSections();
    try { localStorage.setItem('lgq_saved_hidden_sections', JSON.stringify(hiddenSectionsList)); } catch (e) {}
    saveAdminChanges();
    renderSectionVisibilityList();
    showToast('👁️ সব সেকশন আবার দেখানো হচ্ছে!');
  }

  function hideAllSections() {
    hiddenSectionsList = managedSectionDefs.map(d => d.key).filter(k => k !== 'header-banner-section');
    applyHiddenSections();
    try { localStorage.setItem('lgq_saved_hidden_sections', JSON.stringify(hiddenSectionsList)); } catch (e) {}
    saveAdminChanges();
    renderSectionVisibilityList();
    showToast('🙈 ব্যানার বাদে সব সেকশন হাইড করা হয়েছে!');
  }

  function openSectionVisibilityModal() {
    renderSectionVisibilityList();
    document.getElementById('modal-section-visibility').style.display = 'flex';
  }

  function renderSectionVisibilityList() {
    const listEl = document.getElementById('sec-vis-list');
    if (!listEl) return;
    const rows = [];
    managedSectionDefs.forEach(def => {
      const el = document.querySelector(def.selector);
      if (!el) return;
      const isHidden = hiddenSectionsList.includes(def.key);
      rows.push({ key: def.key, label: def.label, isHidden });
    });
    document.querySelectorAll('.custom-added-section').forEach((el, i) => {
      const key = el.getAttribute('data-sec-key') || ('custom_sec_' + i);
      const h2 = el.querySelector('h2');
      rows.push({ key, label: h2 ? h2.textContent.trim() : `কাস্টম সেকশন #${i + 1}`, isHidden: hiddenSectionsList.includes(key) });
    });
    listEl.innerHTML = rows.map(r => `
      <div class="sec-vis-row ${r.isHidden ? 'is-hidden' : ''}">
        <span class="sec-vis-name">${r.label}</span>
        <button type="button" class="sec-eye-btn ${r.isHidden ? 'hidden' : 'visible'}" onclick="toggleSectionVisibility('${r.key}')">
          <i class="fas ${r.isHidden ? 'fa-eye-slash' : 'fa-eye'}"></i>
          <span>${r.isHidden ? 'হাইড করা আছে (ওপেন করুন)' : 'দেখানো হচ্ছে (হাইড করুন)'}</span>
        </button>
      </div>
    `).join('');
  }

  // Section toolbars (eye hide/show, move up, move down, change bg, delete)
  function attachSectionToolbars() {
    removeSectionToolbars();
    const sections = document.querySelectorAll('section, #hero, #cats, #subf, #services, #clinic, #banner, #pricing, #process, #reviews, #doctors, #appointment, footer, .custom-added-section');
    sections.forEach((sec, idx) => {
      if (sec.id === 'admin-top-bar' || sec.closest('.ad-modal-overlay')) return;
      sec.style.position = 'relative';
      const secKey = sec.id || sec.getAttribute('data-sec-key') || (sec.tagName === 'FOOTER' ? 'footer' : ('custom_sec_' + idx));
      sec.setAttribute('data-sec-key', secKey);

      const tb = document.createElement('div');
      tb.className = 'section-toolbar';
      tb.innerHTML = `
        <span style="color:#aaa;font-size:11px;margin-right:4px">সেকশন #${idx+1}</span>
        <button class="tb-btn tb-eye" title="চোখের আইকন: সেকশন হাইড/শো করুন" onclick="toggleSectionVisibility('${secKey}')"><i class="fas fa-eye-slash"></i></button>
        <button class="tb-btn" title="সেকশনের ব্যাকগ্রাউন্ড কালার পরিবর্তন" onclick="promptSectionBg(this.parentElement.parentElement)"><i class="fas fa-fill-drip"></i></button>
        <button class="tb-btn" title="উপরে নিন" onclick="moveElement(this.parentElement.parentElement, -1)"><i class="fas fa-arrow-up"></i></button>
        <button class="tb-btn" title="নিচে নিন" onclick="moveElement(this.parentElement.parentElement, 1)"><i class="fas fa-arrow-down"></i></button>
        <button class="tb-btn tb-del" title="সেকশন ডিলিট করুন" onclick="deleteElement(this.parentElement.parentElement)"><i class="fas fa-trash"></i></button>
      `;
      sec.prepend(tb);
    });

    // Attach card toolbars
    document.querySelectorAll('.sc').forEach(card => {
      const ctb = document.createElement('div');
      ctb.className = 'card-toolbar';
      ctb.innerHTML = `
        <button class="tb-btn" title="দাম বাড়ান (+১০০)" onclick="adjustCardPrice(this.parentElement.parentElement, 100);event.stopPropagation()"><i class="fas fa-plus"></i></button>
        <button class="tb-btn" title="দাম কমান (-১০০)" onclick="adjustCardPrice(this.parentElement.parentElement, -100);event.stopPropagation()"><i class="fas fa-minus"></i></button>
        <button class="tb-btn" title="ডুপ্লিকেট করুন" onclick="duplicateCard(this.parentElement.parentElement);event.stopPropagation()"><i class="fas fa-clone"></i></button>
        <button class="tb-btn tb-del" title="ডিলিট কার্ড" onclick="deleteElement(this.parentElement.parentElement);event.stopPropagation()"><i class="fas fa-trash"></i></button>
      `;
      card.prepend(ctb);
    });
  }

  function removeSectionToolbars() {
    document.querySelectorAll('.section-toolbar, .card-toolbar').forEach(el => el.remove());
  }

  function deleteElement(el) {
    if (confirm('আপনি কি নিশ্চিত যে এই উপাদানটি ডিলিট করতে চান?')) {
      el.remove();
      showToast('উপাদানটি সফলভাবে ডিলিট করা হয়েছে!');
    }
  }

  function moveElement(el, dir) {
    if (dir === -1 && el.previousElementSibling) {
      el.parentNode.insertBefore(el, el.previousElementSibling);
    } else if (dir === 1 && el.nextElementSibling) {
      el.parentNode.insertBefore(el.nextElementSibling, el);
    }
  }

  function promptSectionBg(sec) {
    const cur = getComputedStyle(sec).backgroundColor;
    const newColor = prompt('সেকশনের নতুন ব্যাকগ্রাউন্ড কালার লিখুন (Hex code বা রঙের নাম, যেমন #fff5f7 বা #f8bbd9):', cur);
    if (newColor) {
      sec.style.background = newColor;
      showToast('সেকশনের ব্যাকগ্রাউন্ড কালার আপডেট হয়েছে!');
    }
  }

  function adjustCardPrice(card, delta) {
    const amtEl = card.querySelector('.amt');
    if (!amtEl) return;
    const txt = amtEl.textContent.replace(/[^0-9]/g, '');
    let price = parseInt(txt) || 0;
    price = Math.max(0, price + delta);
    amtEl.textContent = '৳' + price.toLocaleString('bn-BD');
    showToast(`দাম পরিবর্তিত হয়েছে: ৳${price}`);
  }

  function duplicateCard(card) {
    const clone = card.cloneNode(true);
    card.parentNode.insertBefore(clone, card.nextSibling);
    attachSectionToolbars();
    enableInPlaceEditing(true);
    showToast('কার্ডটি সফলভাবে ডুপ্লিকেট করা হয়েছে!');
  }

  // 3. Image Editor Functions
  function openImageEditor(img) {
    currentEditingImg = img;
    document.getElementById('img-url-input').value = img.src || '';
    const prev = document.getElementById('img-preview');
    prev.src = img.src || '';
    prev.style.display = 'block';
    document.getElementById('modal-img-edit').style.display = 'flex';
  }

  function previewLocalImage(event) {
    const file = event.target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = function(e) {
        document.getElementById('img-preview').src = e.target.result;
        document.getElementById('img-preview').style.display = 'block';
        document.getElementById('img-url-input').value = e.target.result;
      };
      reader.readAsDataURL(file);
    }
  }

  function applyImageChange() {
    const url = window.normalizeAssetPath(document.getElementById('img-url-input').value);
    if (currentEditingImg && url) {
      currentEditingImg.setAttribute('src', url);
      closeModal('modal-img-edit');
      saveAdminChanges();
      showToast('ছবি সফলভাবে পরিবর্তন ও সেভ করা হয়েছে!');
    }
  }

  // 4. Theme Colors
  function openThemeColorModal() {
    document.getElementById('modal-theme-color').style.display = 'flex';
  }

  function applyThemeColors() {
    const primary = document.getElementById('color-primary').value;
    const secondary = document.getElementById('color-secondary').value;
    const bg = document.getElementById('color-bg').value;

    document.documentElement.style.setProperty('--red', primary);
    document.documentElement.style.setProperty('--red2', primary);
    document.documentElement.style.setProperty('--red3', secondary);
    document.body.style.backgroundColor = bg;

    localStorage.setItem('lgq_saved_theme_colors', JSON.stringify({ primary, secondary, bg }));
    closeModal('modal-theme-color');
    showToast('🎨 ওয়েবসাইটের রঙসমূহ সফলভাবে পরিবর্তন করা হয়েছে!');
  }

  // 5. Add New Section
  function openAddSectionModal() {
    document.getElementById('modal-add-section').style.display = 'flex';
  }

  function addNewSection() {
    const type = document.getElementById('new-sec-type').value;
    const title = document.getElementById('new-sec-title').value || 'নতুন আকর্ষণীয় সেকশন';
    const desc = document.getElementById('new-sec-desc').value || 'এখানে আপনার বিস্তারিত বিবরণ ও তথ্য উপস্থাপন করুন।';
    const extra = document.getElementById('new-sec-extra').value || '';

    const newSec = document.createElement('section');
    newSec.className = 'custom-added-section';
    newSec.style.padding = '60px 24px';
    newSec.style.borderTop = '1px solid #fce4ec';
    newSec.style.position = 'relative';

    if (type === 'banner') {
      newSec.style.background = 'linear-gradient(135deg, var(--rose2), var(--rose))';
      newSec.innerHTML = `
        <div style="max-width:1100px;margin:auto;text-align:center">
          <span class="sec-tag" style="background:#fff">অফার ব্যানার</span>
          <h2 style="font-size:36px;font-weight:800;color:var(--dark);margin:12px 0">${title}</h2>
          <p style="font-size:16px;color:var(--text);max-width:700px;margin:0 auto 24px">${desc}</p>
          <a href="#appointment" class="btn-appt" style="display:inline-flex;padding:12px 30px;font-size:16px">এখনই সুযোগটি নিন <i class="fas fa-arrow-right"></i></a>
        </div>
      `;
    } else if (type === 'video') {
      newSec.style.background = '#1a0a0a';
      newSec.style.color = '#fff';
      let videoEmbed = buildYouTubeEmbedHTML(extra);
      if (!videoEmbed) {
        videoEmbed = `
          <div style="aspect-ratio:16/9;background:#2a1118;display:flex;align-items:center;justify-content:center;border-radius:18px;border:2px dashed #e91e63">
            <div style="text-align:center;padding:16px"><i class="fas fa-play-circle" style="font-size:50px;color:var(--red);margin-bottom:10px"></i><p>সঠিক YouTube লিংক যুক্ত করুন</p></div>
          </div>
        `;
      }
      newSec.innerHTML = `
        <div style="max-width:960px;margin:auto;text-align:center">
          <span class="sec-tag">${title}</span>
          <h2 style="font-size:clamp(22px,4vw,32px);font-weight:800;margin:12px 0;color:#fff">${title}</h2>
          <p style="font-size:15px;color:#ccc;margin-bottom:24px">${desc}</p>
          <div class="yt-showcase-card" style="background:#261218;border-color:rgba(255,255,255,.15)">${videoEmbed}</div>
        </div>
      `;
    } else {
      newSec.style.background = '#fff';
      newSec.innerHTML = `
        <div class="custom-feature-grid">
          <div>
            <span class="sec-tag">বিশেষ ফিচার</span>
            <h2 style="font-size:clamp(24px,4vw,34px);font-weight:800;color:var(--dark);margin:14px 0">${title}</h2>
            <p style="font-size:16px;color:var(--gray);line-height:1.8;margin-bottom:24px">${desc}</p>
            <a href="#appointment" class="btn-appt" style="display:inline-flex">বুকিং করুন</a>
          </div>
          <div>
            <img src="${extra || 'https://images.unsplash.com/photo-1570172619644-dfd03ed5d881?auto=format&fit=crop&w=800&q=80'}" style="width:100%;border-radius:20px;box-shadow:0 15px 40px rgba(0,0,0,0.1)"/>
          </div>
        </div>
      `;
    }

    const apptSec = document.getElementById('appointment') || document.querySelector('footer');
    apptSec.parentNode.insertBefore(newSec, apptSec);

    closeModal('modal-add-section');
    attachSectionToolbars();
    enableInPlaceEditing(isEditMode);
    showToast('✅ নতুন সেকশন সফলভাবে যুক্ত করা হয়েছে!');
  }

  // 6. Add New Service Card
  function openAddServiceModal() {
    document.getElementById('modal-add-service').style.display = 'flex';
  }

  function addNewService() {
    const name = document.getElementById('new-svc-name').value || 'নতুন সেবা';
    const cat = document.getElementById('new-svc-cat').value;
    const desc = document.getElementById('new-svc-desc').value || 'আমাদের মানসম্মত ফার্নিচার ও অটো ডোর সেবা।';
    const price = document.getElementById('new-svc-price').value || '৳১,৫০০';
    const oldPrice = document.getElementById('new-svc-oldprice').value;
    const badge = document.getElementById('new-svc-badge').value;
    const imgUrl = document.getElementById('new-svc-img').value;

    const grid = document.querySelector('.srv-grid');
    if (!grid) return;

    const newCard = document.createElement('div');
    newCard.className = 'sc';
    newCard.setAttribute('data-cat', cat);

    const imgBlock = imgUrl 
      ? `<div class="sc-img"><img src="${imgUrl}" alt="${name}"/></div>`
      : `<div class="sc-img c1"><span style="font-size:60px">✨</span></div>`;

    newCard.innerHTML = `
      ${badge ? `<div class="sb sb-hot">${badge}</div>` : ''}
      <button class="fav">🤍</button>
      ${imgBlock}
      <div class="sc-body">
        <div class="sc-name">${name}</div>
        <div class="sc-desc">${desc}</div>
        <div class="sc-tags"><span class="sc-tag">প্রিমিয়াম</span></div>
        <div class="sc-foot">
          <div class="sc-pr">
            <span class="lbl">শুরু</span>
            <span class="amt">${price}</span>
            ${oldPrice ? `<span class="old-price">${oldPrice}</span>` : ''}
          </div>
          <button class="addbtn" onclick="book('${name}')"><i class="fas fa-calendar-check"></i> বুকিং</button>
        </div>
      </div>
    `;

    grid.prepend(newCard);
    closeModal('modal-add-service');
    attachSectionToolbars();
    enableInPlaceEditing(isEditMode);
    showToast('🏷️ নতুন সার্ভিস কার্ড সফলভাবে যুক্ত করা হয়েছে!');
  }

  // 7. Add Header Nav Item / Landing Page
  function openAddNavModal() {
    document.getElementById('modal-add-nav').style.display = 'flex';
  }

  function toggleNavCustomPageFields() {
    const act = document.getElementById('new-nav-action').value;
    document.getElementById('nav-landing-fields').style.display = (act === 'landing') ? 'block' : 'none';
    document.getElementById('nav-link-fields').style.display = (act === 'link') ? 'block' : 'none';
  }

  const customPagesData = {};

  function addNewNavItem() {
    const title = document.getElementById('new-nav-title').value;
    if (!title) { alert('মেনুর নাম লিখুন'); return; }

    const act = document.getElementById('new-nav-action').value;
    const navLinks = document.querySelector('.nav-links');
    if (!navLinks) return;

    const li = document.createElement('li');

    if (act === 'landing') {
      const pageTitle = document.getElementById('new-nav-page-title').value || title;
      const pageDesc = document.getElementById('new-nav-page-desc').value || 'বিস্তারিত তথ্য...';
      const pageMedia = document.getElementById('new-nav-page-media').value || '';
      const pageId = 'page_' + Date.now();

      customPagesData[pageId] = { title: pageTitle, desc: pageDesc, media: pageMedia };

      const a = document.createElement('a');
      a.href = '#';
      a.textContent = title;
      a.style.background = 'rgba(196,105,121,0.12)';
      a.style.color = 'var(--red)';
      a.style.fontWeight = '700';
      a.onclick = function(e) {
        e.preventDefault();
        openCustomLandingPage(pageId);
      };
      li.appendChild(a);
    } else {
      const url = document.getElementById('new-nav-link-url').value || '#';
      const a = document.createElement('a');
      a.href = url;
      a.textContent = title;
      li.appendChild(a);
    }

    navLinks.appendChild(li);
    closeModal('modal-add-nav');
    showToast('🔗 হেডারে নতুন মেনু অপশন সফলভাবে যুক্ত হয়েছে!');
  }

  function openCustomLandingPage(pageId) {
    const data = customPagesData[pageId];
    if (!data) return;
    document.getElementById('custom-landing-title').textContent = data.title;
    document.getElementById('custom-landing-content').innerHTML = data.desc.replace(/\n/g, '<br/>');

    const mbox = document.getElementById('custom-landing-media-box');
    mbox.innerHTML = '';
    if (data.media) {
      const ytHtml = buildYouTubeEmbedHTML(data.media);
      if (ytHtml) {
        mbox.innerHTML = ytHtml;
      } else {
        mbox.innerHTML = `<img src="${data.media}" style="width:100%;max-height:350px;object-fit:cover;border-radius:12px"/>`;
      }
    }
    document.getElementById('custom-landing-modal').style.display = 'flex';
  }

  function setGitHubSaveStatus(message, isError) {
    const status = document.getElementById('github-save-status');
    if (!status) return;
    status.textContent = message;
    status.style.color = isError ? '#ffcdd2' : '#ddd';
  }

  function initGitHubSaveSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(GITHUB_SAVE_CONFIG_KEY) || 'null');
      if (saved && typeof saved === 'object') {
        document.getElementById('github-save-owner').value = saved.owner || '';
        document.getElementById('github-save-repo').value = saved.repo || '';
        document.getElementById('github-save-branch').value = saved.branch || 'main';
        document.getElementById('github-save-path').value = saved.path || 'index.html';
      }
      document.getElementById('github-save-token').value = sessionStorage.getItem(GITHUB_SAVE_TOKEN_KEY) || '';
    } catch (error) {
      setGitHubSaveStatus(`GitHub সেটিংস পড়া যায়নি: ${error.message}`, true);
    }
  }

  function applyGitHubSaveConfig() {
    const owner = document.getElementById('github-save-owner').value.trim();
    const repo = document.getElementById('github-save-repo').value.trim();
    const branch = document.getElementById('github-save-branch').value.trim() || 'main';
    const path = document.getElementById('github-save-path').value.trim().replace(/^\/+/, '');
    const token = document.getElementById('github-save-token').value.trim();

    if (!owner && !repo && !token) {
      try {
        localStorage.removeItem(GITHUB_SAVE_CONFIG_KEY);
        sessionStorage.removeItem(GITHUB_SAVE_TOKEN_KEY);
        setGitHubSaveStatus('GitHub সেটআপ মুছে দেওয়া হয়েছে; পরের Save শুধু এই browser-এ থাকবে।', false);
        return true;
      } catch (error) {
        setGitHubSaveStatus(`সেটআপ মুছতে ব্যর্থ: ${error.message}`, true);
        return false;
      }
    }
    if (!/^[A-Za-z0-9-]+$/.test(owner) || !/^[A-Za-z0-9._-]+$/.test(repo)) {
      setGitHubSaveStatus('GitHub owner এবং repository সঠিকভাবে পূরণ করুন।', true);
      return false;
    }
    if (!path || path.split('/').some(part => !part || part === '.' || part === '..')) {
      setGitHubSaveStatus('HTML file path দিন (যেমন index.html); path-এ . বা .. segment ব্যবহার করা যাবে না।', true);
      return false;
    }

    try {
      localStorage.setItem(GITHUB_SAVE_CONFIG_KEY, JSON.stringify({ owner, repo, branch, path }));
      if (token) sessionStorage.setItem(GITHUB_SAVE_TOKEN_KEY, token);
      else sessionStorage.removeItem(GITHUB_SAVE_TOKEN_KEY);
      setGitHubSaveStatus(
        token
          ? 'GitHub সেটিংস এই browser-এ Apply হয়েছে। Save করলে repository-তে commit হবে।'
          : 'Repository সেটিংস সেভ হয়েছে, কিন্তু token নেই—Save শুধু এই browser-এ থাকবে।',
        false
      );
      return true;
    } catch (error) {
      setGitHubSaveStatus(`সেটিংস সেভ ব্যর্থ: ${error.message}`, true);
      return false;
    }
  }

  function decodeGitHubFileContent(content) {
    const binary = atob(content.replace(/\s/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }

  function encodeGitHubFileContent(content) {
    const bytes = new TextEncoder().encode(content);
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + 0x8000));
    }
    return btoa(binary);
  }

  async function readGitHubResponse(response) {
    const responseText = await response.text();
    let payload = null;
    if (responseText) {
      try { payload = JSON.parse(responseText); } catch (error) {}
    }
    if (!response.ok) {
      const detail = payload && payload.message ? payload.message : (responseText || response.statusText);
      throw new Error(`HTTP ${response.status}: ${detail}`);
    }
    if (!payload) throw new Error(`HTTP ${response.status}: GitHub থেকে বৈধ JSON response পাওয়া যায়নি।`);
    return payload;
  }

  function getGitHubTextTargetPath(rootEl, target) {
    const segments = [];
    let node = target;
    let anchorId = '';
    while (node && node !== rootEl) {
      let sameTagIndex = 0;
      for (let sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        if (sibling.tagName === node.tagName) sameTagIndex++;
      }
      segments.unshift({
        tag: node.tagName,
        id: node.id || '',
        className: Array.from(node.classList).sort().join(' '),
        index: sameTagIndex
      });
      if (node.id) {
        anchorId = node.id;
        break;
      }
      node = node.parentElement;
    }
    if (node !== rootEl && !anchorId) return null;
    if (anchorId) segments.shift();
    return { anchorId, segments };
  }

  function findGitHubTextTarget(rootEl, path) {
    let node = rootEl;
    if (path.anchorId) {
      const anchors = Array.from(rootEl.querySelectorAll('[id]')).filter(el => el.id === path.anchorId);
      if (anchors.length !== 1) return null;
      node = anchors[0];
    }
    for (const segment of path.segments) {
      const matchingTags = Array.from(node.children).filter(el => el.tagName === segment.tag);
      const next = matchingTags[segment.index];
      if (!next || (segment.id && next.id !== segment.id)) return null;
      if (segment.className && next.className !== segment.className) {
        const currentClasses = segment.className.split(' ');
        if (!currentClasses.some(className => next.classList.contains(className))) return null;
      }
      node = next;
    }
    return node;
  }

  async function commitWebsiteRootToGitHub(rootEl, textTargets, bannerDefaults) {
    if (githubSaveInProgress) throw new Error('GitHub commit ইতিমধ্যে চলছে; শেষ হলে আবার Save করুন।');
    let config;
    let token;
    try {
      config = JSON.parse(localStorage.getItem(GITHUB_SAVE_CONFIG_KEY) || 'null');
      token = sessionStorage.getItem(GITHUB_SAVE_TOKEN_KEY) || '';
    } catch (error) {
      throw new Error(`GitHub সেটিংস পড়া যায়নি: ${error.message}`);
    }
    if (!config || !config.owner || !config.repo || !config.branch || !config.path || !token) {
      return { configured: false };
    }

    const encodedPath = config.path.split('/').map(encodeURIComponent).join('/');
    const apiUrl = `https://api.github.com/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${encodedPath}`;
    const headers = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28'
    };

    githubSaveInProgress = true;
    try {
      const getResponse = await fetch(`${apiUrl}?ref=${encodeURIComponent(config.branch)}`, {
        method: 'GET',
        headers,
        cache: 'no-store'
      });
      const file = await readGitHubResponse(getResponse);
      if (!file.sha || !file.content) {
        throw new Error('GitHub file content বা SHA দেয়নি; path, permission ও API file-size limit যাচাই করুন।');
      }

      const originalHTML = decodeGitHubFileContent(file.content);
      const parsedHTML = new DOMParser().parseFromString(originalHTML, 'text/html');
      const sourceRoot = parsedHTML.getElementById('website-root');
      if (!sourceRoot) {
        throw new Error('নির্বাচিত HTML ফাইলে প্রত্যাশিত #website-root পাওয়া যায়নি; path সঠিক কি না যাচাই করুন।');
      }

      let changedTargets = 0;
      let changedBannerDefaults = false;
      textTargets.forEach(target => {
        const sourceTarget = target.path ? findGitHubTextTarget(sourceRoot, target.path) : null;
        if (!sourceTarget || sourceTarget.tagName !== target.tagName) {
          throw new Error(`বর্তমান GitHub HTML-এ ${target.tagName.toLowerCase()} text element মেলেনি; ভুল জায়গায় পরিবর্তন এড়াতে commit করা হয়নি।`);
        }
        if (sourceTarget.innerHTML !== target.html) {
          sourceTarget.innerHTML = target.html;
          changedTargets++;
        }
      });

      const sourceBanner = sourceRoot.querySelector('#header-banner-section');
      if (!sourceBanner) {
        throw new Error('নির্বাচিত HTML ফাইলে #header-banner-section পাওয়া যায়নি; সঠিক index.html path দিন।');
      }
      const defaults = {
        fit: bannerDefaults.fit || 'contain',
        focalX: normalizeBannerFocal(bannerDefaults.focalX, 50),
        focalY: normalizeBannerFocal(bannerDefaults.focalY, 50),
        height: Number(bannerDefaults.customHeightPx) >= 130
          ? Math.max(130, Math.min(760, Math.round(Number(bannerDefaults.customHeightPx))))
          : 0,
        zoom: normalizeBannerZoom(bannerDefaults.zoom, 1),
        panX: normalizeBannerPan(bannerDefaults.panX, 0),
        panY: normalizeBannerPan(bannerDefaults.panY, 0),
        slides: getPortableBannerSlides(bannerDefaults.slides)
      };
      const defaultAttributes = {
        'data-default-banner-fit': String(defaults.fit),
        'data-default-banner-focal-x': String(defaults.focalX),
        'data-default-banner-focal-y': String(defaults.focalY),
        'data-default-banner-height': String(defaults.height),
        'data-default-banner-zoom': String(defaults.zoom),
        'data-default-banner-pan-x': String(defaults.panX),
        'data-default-banner-pan-y': String(defaults.panY),
        'data-default-banner-slides': JSON.stringify(defaults.slides)
      };
      Object.keys(defaultAttributes).forEach(name => {
        if (sourceBanner.getAttribute(name) !== defaultAttributes[name]) {
          sourceBanner.setAttribute(name, defaultAttributes[name]);
          changedBannerDefaults = true;
        }
      });
      if (!changedTargets && !changedBannerDefaults) return { configured: true, unchanged: true };

      const rootPattern = /(<div\b(?=[^>]*\bid=["']website-root["'])[^>]*>)[\s\S]*?(<\/div>\s*<!--\s*end\s+#website-root\s*-->)/i;
      if (!rootPattern.test(originalHTML)) {
        throw new Error('নির্বাচিত HTML ফাইলে প্রত্যাশিত #website-root পাওয়া যায়নি; path সঠিক কি না যাচাই করুন।');
      }
      const updatedHTML = originalHTML.replace(rootPattern, (match, openingTag, closingTag) =>
        `${openingTag}${sourceRoot.innerHTML}${closingTag}`
      );

      const putResponse = await fetch(apiUrl, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          message: 'Save website text and banner settings from admin editor',
          content: encodeGitHubFileContent(updatedHTML),
          sha: file.sha,
          branch: config.branch
        })
      });
      const result = await readGitHubResponse(putResponse);
      return { configured: true, commit: result.commit && result.commit.sha ? result.commit.sha : '' };
    } finally {
      githubSaveInProgress = false;
    }
  }

  // 8. Save Changes & Export HTML
  async function saveAdminChanges() {
    const rootEl = document.getElementById('website-root');
    const textTargetElements = rootEl
      ? Array.from(rootEl.querySelectorAll('[contenteditable]')).filter(el => !el.parentElement.closest('[contenteditable]'))
      : [];
    removeSectionToolbars();
    document.body.classList.remove('admin-editing');
    // Never persist contenteditable="true" into visitor HTML
    document.querySelectorAll('#website-root [contenteditable]').forEach(el => el.removeAttribute('contenteditable'));
    const textTargets = textTargetElements.map(target => {
      const cleanTarget = target.cloneNode(true);
      cleanTarget.removeAttribute('contenteditable');
      cleanTarget.removeAttribute('spellcheck');
      cleanTarget.querySelectorAll('[contenteditable], [spellcheck]').forEach(el => {
        el.removeAttribute('contenteditable');
        el.removeAttribute('spellcheck');
      });
      return {
        path: getGitHubTextTargetPath(rootEl, target),
        tagName: target.tagName,
        html: cleanTarget.innerHTML
      };
    });

    let localRootSaved = false;
    let localSaveError = null;
    if (rootEl) {
      rootEl.setAttribute('data-lgq-hidden-sections', JSON.stringify(hiddenSectionsList));
      try { localStorage.setItem('lgq_saved_hidden_sections', JSON.stringify(hiddenSectionsList)); } catch (e) {}
      try {
        localStorage.setItem('lgq_saved_website_root_v4', rootEl.innerHTML);
        localRootSaved = true;
      } catch (err) {
        // Save root cleanly without heavy inline base64 slides (IndexedDB holds bannerState.slides)
        const track = document.getElementById('yt-banner-track');
        const origTrack = track ? track.innerHTML : '';
        if (track) track.innerHTML = '';
        try {
          localStorage.setItem('lgq_saved_website_root_v4', rootEl.innerHTML);
          localRootSaved = true;
        } catch (e2) {
          localSaveError = e2;
        }
        if (track && origTrack) track.innerHTML = origTrack;
      }
    } else {
      localSaveError = new Error('#website-root পাওয়া যায়নি।');
    }
    try {
      localStorage.setItem('lgq_saved_custom_pages', JSON.stringify(customPagesData));
      localStorage.setItem('lgq_saved_clinic_yt', JSON.stringify(clinicYouTubeState));
    } catch (e) {}

    if (isEditMode) {
      document.body.classList.add('admin-editing');
      enableInPlaceEditing(true);
      attachSectionToolbars();
    }

    if (!rootEl) {
      setGitHubSaveStatus(`Local save ব্যর্থ: ${localSaveError.message}`, true);
      showToast('❌ সেভ করা যায়নি—#website-root পাওয়া যায়নি।');
      return;
    }
    if (githubSaveInProgress) {
      setGitHubSaveStatus(
        localRootSaved
          ? 'GitHub commit ইতিমধ্যে চলছে; বর্তমান browser-local save সম্পন্ন হয়েছে।'
          : `GitHub commit ইতিমধ্যে চলছে; local save ব্যর্থ: ${localSaveError.message}`,
        !localRootSaved
      );
      return;
    }

    let config;
    let token = '';
    try {
      config = JSON.parse(localStorage.getItem(GITHUB_SAVE_CONFIG_KEY) || 'null');
      token = sessionStorage.getItem(GITHUB_SAVE_TOKEN_KEY) || '';
    } catch (error) {
      setGitHubSaveStatus(`Local ${localRootSaved ? 'save হয়েছে' : `save ব্যর্থ: ${localSaveError.message}`}; GitHub সেটিংস পড়া যায়নি: ${error.message}`, true);
      return;
    }

    if (!config || !config.owner || !config.repo || !config.branch || !config.path || !token) {
      const localStatus = localRootSaved
        ? 'Saved in this browser only (local).'
        : `Local save ব্যর্থ: ${localSaveError.message}.`;
      setGitHubSaveStatus(`${localStatus} Source-এ স্থায়ী করতে ফাইল ডাউনলোড করে project-এর index.html replace করুন, অথবা GitHub owner/repo/branch/path/token সেট করে Apply করুন.`, !localRootSaved);
      showToast(localRootSaved ? '💾 এই browser-এ সেভ হয়েছে; GitHub সেটআপ না থাকায় অন্য device-এ যাবে না।' : '❌ Local save ব্যর্থ হয়েছে।');
      return;
    }

    setGitHubSaveStatus(
      localRootSaved ? 'Local fallback সেভ হয়েছে; GitHub-এ commit হচ্ছে…' : 'Local save ব্যর্থ; GitHub-এ commit করার চেষ্টা হচ্ছে…',
      !localRootSaved
    );
    try {
      const result = await commitWebsiteRootToGitHub(rootEl, textTargets, bannerState);
      if (!result.configured) {
        setGitHubSaveStatus('Saved in this browser only (local). GitHub configuration অসম্পূর্ণ।', !localRootSaved);
        return;
      }
      if (result.unchanged) {
        const localInfo = localRootSaved ? 'এই browser-এ local save হয়েছে' : `Local save ব্যর্থ: ${localSaveError.message}`;
        setGitHubSaveStatus(`${localInfo}; GitHub source-এ text বা banner default পরিবর্তন নেই, তাই নতুন commit করা হয়নি.`, !localRootSaved);
        return;
      }
      const commitInfo = result.commit ? ` Commit: ${result.commit.slice(0, 7)}.` : '';
      const localInfo = localRootSaved ? '' : ` তবে local fallback ব্যর্থ: ${localSaveError.message}.`;
      setGitHubSaveStatus(`Committed to GitHub; অন্যান্য browser/device-এ GitHub Pages build শেষ হলে দেখা যাবে.${commitInfo}${localInfo}`, !localRootSaved);
      showToast('✅ GitHub-এ commit হয়েছে; Pages build শেষ হলে সব device-এ দেখা যাবে।');
    } catch (error) {
      const localInfo = localRootSaved ? 'Saved in this browser only (local).' : `Local save-ও ব্যর্থ: ${localSaveError.message}.`;
      setGitHubSaveStatus(`${localInfo} GitHub save ব্যর্থ: ${error.message}`, true);
      showToast('⚠️ GitHub save ব্যর্থ; status-এ বিস্তারিত দেখুন।');
    }
  }

  async function resetToOriginal() {
    if (confirm('আপনি কি পূর্বের মূল ডিজাইনে ফিরে যেতে চান? আপনার লোকাল পরিবর্তনগুলো মুছে যাবে।')) {
      localStorage.removeItem('lgq_saved_website_root');
      localStorage.removeItem('lgq_saved_website_root_v2');
      localStorage.removeItem('lgq_saved_website_root_v3');
      localStorage.removeItem('lgq_saved_theme_colors');
      localStorage.removeItem('lgq_saved_custom_pages');
      localStorage.removeItem('lgq_saved_banner');
      localStorage.removeItem('lgq_saved_clinic_yt');
      await removeAssetDB('bannerState');
      location.reload();
    }
  }

  function exportUpdatedHTML() {
    removeSectionToolbars();
    document.body.classList.remove('admin-editing');
    document.body.classList.remove('admin-logged-in');
    document.querySelectorAll('#website-root [contenteditable]').forEach(el => el.removeAttribute('contenteditable'));
    renderBannerCarousel();
    applyHiddenSections();
    try { localStorage.setItem('lgq_saved_hidden_sections', JSON.stringify(hiddenSectionsList)); } catch (e) {}

    const cleanHtml = '<!DOCTYPE html>\n' + document.documentElement.outerHTML;
    const blob = new Blob([cleanHtml], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'index.html';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    if (isAdminLoggedIn) document.body.classList.add('admin-logged-in');
    if (isEditMode) {
      document.body.classList.add('admin-editing');
      attachSectionToolbars();
    }

    showToast('📥 আপডেটকৃত সম্পূর্ণ index.html ফাইলটি ডাউনলোড হয়েছে!');
  }

  // 9. Auto-restore saved content on load
  window.addEventListener('DOMContentLoaded', async () => {
    scheduleSupportChatAutoOpen();
    initGitHubSaveSettings();
    localStorage.removeItem('lgq_saved_website_root');
    localStorage.removeItem('lgq_saved_website_root_v2');
    localStorage.removeItem('lgq_saved_website_root_v3');
    const savedRoot = localStorage.getItem('lgq_saved_website_root_v4');
    if (savedRoot && savedRoot.includes('location-map') && /নিউ কোয়ালিটি অটো ডোর &(?:amp;)? ফার্নিচার/.test(savedRoot)) {
      const rootEl = document.getElementById('website-root');
      if (rootEl) {
        // Keep the freshly edited furniture catalog when restoring a saved page snapshot.
        const freshServicesEl = rootEl.querySelector('#services');
        const freshServicesHTML = freshServicesEl ? freshServicesEl.outerHTML : '';

        rootEl.innerHTML = savedRoot;

        // Repair older saved snapshots that do not contain the current furniture catalog.
        const restoredServices = rootEl.querySelector('#services');
        const savedServicesAreCurrent = restoredServices &&
          restoredServices.textContent.includes('চিটাগং সেগুন কাঠের সেমি বক্স খাট') &&
          restoredServices.querySelectorAll('.sc').length === 11;
        if (freshServicesHTML && restoredServices && !savedServicesAreCurrent) {
          restoredServices.outerHTML = freshServicesHTML;
        }

        // Keep the product heading and description current in saved snapshots.
        const servicesHead = rootEl.querySelector('#services .sh-l');
        if (servicesHead) {
          const h2 = servicesHead.querySelector('h2');
          const p = servicesHead.querySelector('p');
          if (h2) h2.textContent = 'নিউ কোয়ালিটি অটো ডোর & ফার্নিচার — আমাদের পণ্য';
          if (p) p.textContent = 'চিটাগং সেগুন কাঠের আসবাব, আধুনিক অটো ডোর ও মাপমতো ফার্নিচার—মানসম্মত নির্মাণ ও যত্নশীল ফিনিশিংসহ।';
        }

        // Keep the Bengali brand name in restored navigation and footer content.
        const navLogo = rootEl.querySelector('nav .logo');
        if (navLogo) {
          const logoIcon = navLogo.querySelector('.logo-mark, .logo-img');
          navLogo.innerHTML = '';
          if (logoIcon) navLogo.appendChild(logoIcon);
          navLogo.appendChild(document.createTextNode(' নিউ কোয়ালিটি অটো ডোর & ফার্নিচার'));
        }
        const bannerTitle = rootEl.querySelector('#yt-banner-empty h3');
        if (bannerTitle) bannerTitle.textContent = 'নিউ কোয়ালিটি অটো ডোর & ফার্নিচার — ডাইনামিক ব্যানার';
        const footerLogo = rootEl.querySelector('.fb-logo');
        if (footerLogo) footerLogo.textContent = '🪵 নিউ কোয়ালিটি অটো ডোর & ফার্নিচার';
        const footerCopy = rootEl.querySelector('.fbot p');
        if (footerCopy) footerCopy.textContent = '© ২০২৪ নিউ কোয়ালিটি অটো ডোর & ফার্নিচার | সকল স্বত্ব সংরক্ষিত।';

        rootEl.querySelectorAll('[contenteditable]').forEach(el => el.removeAttribute('contenteditable'));

        // Persist the repaired snapshot so the old medical content does not return on refresh.
        try { localStorage.setItem('lgq_saved_website_root_v4', rootEl.innerHTML); } catch (e) {}

        initWebsiteInteractions();
        bindBannerInteractions();
      }
    }

    // Load source defaults before applying this browser's saved banner state.
    readBannerDefaultsFromMarkup();

    // Restore banner slides & custom height (IndexedDB first, fallback to localStorage)
    let restored = await getAssetDB('bannerState');
    if (!restored) {
      const lsBanner = localStorage.getItem('lgq_saved_banner');
      if (lsBanner) {
        try { restored = JSON.parse(lsBanner); } catch (e) {}
      }
    }
    if (restored) {
      if (Array.isArray(restored.slides)) {
        const hasPhotoEditSettings = Object.prototype.hasOwnProperty.call(restored, 'zoom');
        const hadCoverDefault = restored.fit === 'cover';
        bannerState = Object.assign({}, bannerState, restored);
        if (!hasPhotoEditSettings && hadCoverDefault) bannerState.fit = 'contain';
      } else if (restored.desktop || restored.mobile) {
        bannerState = Object.assign({}, bannerState, {
          slides: [{ id: 'sl_migrated', src: restored.desktop || restored.mobile }],
          fit: restored.fit === 'cover' ? 'contain' : restored.fit || 'contain',
          intervalMs: 3500,
          customHeightPx: 0
        });
      }
    }
    bannerState.focalX = normalizeBannerFocal(bannerState.focalX, 50);
    bannerState.focalY = normalizeBannerFocal(bannerState.focalY, 50);
    bannerState.zoom = normalizeBannerZoom(bannerState.zoom, 1);
    bannerState.panX = normalizeBannerPan(bannerState.panX, 0);
    bannerState.panY = normalizeBannerPan(bannerState.panY, 0);
    const restoredHeight = Number(bannerState.customHeightPx);
    bannerState.customHeightPx = Number.isFinite(restoredHeight) && restoredHeight >= 130
      ? Math.min(760, Math.round(restoredHeight))
      : 0;
    renderBannerCarousel();

    // Restore hidden sections state
    const savedHidden = localStorage.getItem('lgq_saved_hidden_sections');
    if (savedHidden) {
      try {
        const parsed = JSON.parse(savedHidden);
        if (Array.isArray(parsed)) {
          hiddenSectionsList = parsed;
          applyHiddenSections();
        }
      } catch (e) {}
    } else {
      const rootEl = document.getElementById('website-root');
      const embeddedHidden = rootEl ? rootEl.getAttribute('data-lgq-hidden-sections') : null;
      if (embeddedHidden) {
        try {
          const parsed = JSON.parse(embeddedHidden);
          if (Array.isArray(parsed)) {
            hiddenSectionsList = parsed;
            applyHiddenSections();
          }
        } catch (e) {}
      }
    }

    // Restore Support Avatar, Appointment Tracking & 4-second Auto Chat Popup
    updateAdminApptCount();
    try {
      const savedAvatar = localStorage.getItem('lgq_saved_support_avatar');
      if (savedAvatar) {
        const img1 = document.getElementById('support-avatar-img');
        const img2 = document.getElementById('chat-launcher-avatar');
        if (img1) img1.src = savedAvatar;
        if (img2) img2.src = savedAvatar;
      }
    } catch (e) {}
    // Restore Google Map
    const savedMap = localStorage.getItem('lgq_saved_map');
    if (savedMap) {
      try {
        clinicMapState = JSON.parse(savedMap);
        renderClinicMap(clinicMapState);
      } catch (e) {}
    }

    // Restore Clinic YouTube video
    const savedYt = localStorage.getItem('lgq_saved_clinic_yt');
    if (savedYt) {
      try {
        clinicYouTubeState = JSON.parse(savedYt);
        if (clinicYouTubeState.url) renderClinicYouTube(clinicYouTubeState);
      } catch (e) {}
    }

    const savedPages = localStorage.getItem('lgq_saved_custom_pages');
    if (savedPages) {
      try { Object.assign(customPagesData, JSON.parse(savedPages)); } catch(e){}
    }
    const savedColors = localStorage.getItem('lgq_saved_theme_colors');
    if (savedColors) {
      try {
        const c = JSON.parse(savedColors);
        if (c.primary) {
          document.documentElement.style.setProperty('--red', c.primary);
          document.documentElement.style.setProperty('--red2', c.primary);
        }
        if (c.secondary) document.documentElement.style.setProperty('--red3', c.secondary);
        if (c.bg) document.body.style.backgroundColor = c.bg;
      } catch(e){}
    }
  });

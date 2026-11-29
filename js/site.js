const APPOINTMENT_DEFAULT_ENDPOINT_URL = 'https://script.google.com/macros/s/AKfycbz6_oqZmlwyKowK04j0Mizewb8kw7D7XoEzULGRjgz84UUhaNL8x22FzDygOHmx0aVq-Q/exec';
const APPOINTMENT_CONFIG_STORAGE_KEY = 'lgq_appointment_endpoint_config_v1';
const APPOINTMENT_OUTBOX_STORAGE_KEY = 'lgq_appointment_outbox_v1:item:';
const APPOINTMENT_OUTBOX_LEGACY_KEY = 'lgq_appointment_outbox_v1';
const APPOINTMENT_VISITOR_SESSION_KEY = 'lgq_my_appointments_session_v1';
const APPOINTMENT_PENDING_SESSION_KEY = 'lgq_pending_appointments_session_v1';
let appointmentOutboxStorageHealthy = true;

function isLiveAppsScriptExecUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    return url.protocol === 'https:' &&
      url.hostname.toLowerCase() === 'script.google.com' &&
      /^\/macros\/s\/[^/]+\/exec\/?$/.test(url.pathname);
  } catch (error) {
    return false;
  }
}

window.APPOINTMENT_ENDPOINT_URL = APPOINTMENT_DEFAULT_ENDPOINT_URL;
try {
  const savedAppointmentConfig = JSON.parse(localStorage.getItem(APPOINTMENT_CONFIG_STORAGE_KEY) || 'null');
  if (savedAppointmentConfig && typeof savedAppointmentConfig.endpoint === 'string' && savedAppointmentConfig.endpoint.trim()) {
    if (isLiveAppsScriptExecUrl(savedAppointmentConfig.endpoint)) {
      window.APPOINTMENT_ENDPOINT_URL = savedAppointmentConfig.endpoint.trim();
    } else {
      console.warn('Saved appointment URL is invalid; replace it with a live Google Apps Script /exec URL.');
    }
  } else {
    localStorage.setItem(APPOINTMENT_CONFIG_STORAGE_KEY, JSON.stringify({
      endpoint: APPOINTMENT_DEFAULT_ENDPOINT_URL,
      adminKey: savedAppointmentConfig && typeof savedAppointmentConfig.adminKey === 'string' ? savedAppointmentConfig.adminKey : ''
    }));
  }
} catch (error) {
  console.error('Unable to load or initialize saved appointment configuration:', error);
}

function readAppointmentOutbox() {
  try {
    const queue = [];
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (!key || !key.startsWith(APPOINTMENT_OUTBOX_STORAGE_KEY)) continue;
      const record = JSON.parse(localStorage.getItem(key) || 'null');
      const keyId = decodeURIComponent(key.slice(APPOINTMENT_OUTBOX_STORAGE_KEY.length));
      if (!record || typeof record !== 'object' || String(record.submissionId || '') !== keyId) {
        throw new Error('Appointment outbox contains an invalid record; it was left untouched.');
      }
      queue.push(record);
    }
    return queue.sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));
  } catch (error) {
    appointmentOutboxStorageHealthy = false;
    console.error('Unable to read appointment outbox:', error);
    return [];
  }
}

function persistAppointmentOutboxRecord(record) {
  if (!appointmentOutboxStorageHealthy) return false;
  if (!record || !record.submissionId) return false;
  try {
    const key = APPOINTMENT_OUTBOX_STORAGE_KEY + encodeURIComponent(record.submissionId);
    localStorage.setItem(key, JSON.stringify(record));
    if (Array.isArray(window.localAppointmentFallback)) {
      const index = window.localAppointmentFallback.findIndex(item => item.submissionId === record.submissionId);
      if (index >= 0) window.localAppointmentFallback[index] = record;
      else window.localAppointmentFallback.push(record);
    }
    return true;
  } catch (error) {
    appointmentOutboxStorageHealthy = false;
    console.error('Unable to persist appointment outbox record:', error);
    return false;
  }
}

function readAppointmentOutboxRecord(submissionId) {
  try {
    const key = APPOINTMENT_OUTBOX_STORAGE_KEY + encodeURIComponent(submissionId);
    const stored = localStorage.getItem(key);
    if (!stored) return null;
    const record = JSON.parse(stored);
    if (!record || record.submissionId !== submissionId) {
      throw new Error('Appointment outbox record does not match its submission ID.');
    }
    return record;
  } catch (error) {
    appointmentOutboxStorageHealthy = false;
    console.error('Unable to read appointment outbox record:', error);
    return null;
  }
}

function removeAppointmentOutboxRecord(submissionId) {
  try {
    localStorage.removeItem(APPOINTMENT_OUTBOX_STORAGE_KEY + encodeURIComponent(submissionId));
    if (Array.isArray(window.localAppointmentFallback)) {
      window.localAppointmentFallback = window.localAppointmentFallback.filter(record => record.submissionId !== submissionId);
    }
    return true;
  } catch (error) {
    appointmentOutboxStorageHealthy = false;
    console.error('Unable to remove confirmed appointment outbox record:', error);
    return false;
  }
}

function refreshAppointmentOutboxSnapshot() {
  window.localAppointmentFallback = readAppointmentOutbox();
  return window.localAppointmentFallback;
}

function readAppointmentSessionRecords(key) {
  try {
    const stored = sessionStorage.getItem(key);
    const records = stored ? JSON.parse(stored) : [];
    return Array.isArray(records) ? records : [];
  } catch (error) {
    console.error('Unable to read appointment session records:', error);
    return [];
  }
}

function storeAppointmentSessionRecords(key, records) {
  try {
    sessionStorage.setItem(key, JSON.stringify(records));
    return true;
  } catch (error) {
    console.error('Unable to save appointment session records:', error);
    return false;
  }
}

function requestAppointmentJsonpData(params) {
  return new Promise((resolve, reject) => {
    if (!isLiveAppsScriptExecUrl(window.APPOINTMENT_ENDPOINT_URL)) {
      reject(new Error('Configure a live Google Apps Script /exec URL.'));
      return;
    }

    const callbackName = '__lgqAppointmentResponse_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    const script = document.createElement('script');
    let settled = false;
    let timeoutId;
    const cleanup = () => {
      clearTimeout(timeoutId);
      delete window[callbackName];
      script.remove();
    };
    const finish = (error, data) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else if (data && data.error) reject(new Error(String(data.error)));
      else resolve(data || {});
    };
    timeoutId = setTimeout(() => finish(new Error('Apps Script acknowledgement timed out.')), 12000);
    window[callbackName] = data => finish(null, data);
    script.onerror = () => finish(new Error('Could not load the Apps Script JSONP response.'));
    script.referrerPolicy = 'no-referrer';

    try {
      const url = new URL(window.APPOINTMENT_ENDPOINT_URL);
      Object.keys(params).forEach(key => url.searchParams.set(key, String(params[key])));
      url.searchParams.set('callback', callbackName);
      url.searchParams.set('nonce', String(Date.now()));
      script.src = url.toString();
      document.head.appendChild(script);
    } catch (error) {
      finish(error);
    }
  });
}

window.requestAppointmentJsonpData = requestAppointmentJsonpData;

function loadAppointmentOutbox() {
  const queue = readAppointmentOutbox();
  if (!appointmentOutboxStorageHealthy) return queue;
  const existingIds = new Set(queue.map(record => String(record.submissionId)));
  const migrationCandidates = [];
  let legacyStored = null;
  try {
    legacyStored = localStorage.getItem(APPOINTMENT_OUTBOX_LEGACY_KEY);
    if (legacyStored) {
      const legacyQueue = JSON.parse(legacyStored);
      if (!Array.isArray(legacyQueue)) throw new Error('Legacy appointment outbox is not an array.');
      migrationCandidates.push(...legacyQueue);
    }
  } catch (error) {
    appointmentOutboxStorageHealthy = false;
    console.error('Unable to inspect the legacy appointment outbox:', error);
    return queue;
  }
  const legacyRecords = readAppointmentSessionRecords(APPOINTMENT_PENDING_SESSION_KEY);
  if (!appointmentOutboxStorageHealthy) return queue;
  migrationCandidates.push(...legacyRecords);
  let migrationComplete = true;
  migrationCandidates.forEach((record, index) => {
    const submissionId = String(record.submissionId || record.id || `legacy_${Date.now()}_${index}`);
    if (existingIds.has(submissionId)) return;
    const migratedRecord = {
      ...record,
      id: record.id || submissionId,
      submissionId,
      attemptCount: 0,
      retryCount: 0,
      nextAttemptAt: 0
    };
    if (persistAppointmentOutboxRecord(migratedRecord)) {
      existingIds.add(submissionId);
    } else {
      migrationComplete = false;
    }
  });
  if (migrationComplete) {
    try {
      if (legacyStored) localStorage.removeItem(APPOINTMENT_OUTBOX_LEGACY_KEY);
      if (legacyRecords.length) sessionStorage.removeItem(APPOINTMENT_PENDING_SESSION_KEY);
    } catch (error) {
      console.error('Unable to clear migrated appointment session queue:', error);
    }
  }
  return readAppointmentOutbox();
}

window.visitorAppointmentRecords = readAppointmentSessionRecords(APPOINTMENT_VISITOR_SESSION_KEY);
window.localAppointmentFallback = loadAppointmentOutbox();
window.addEventListener('storage', event => {
  if (event.key === APPOINTMENT_OUTBOX_LEGACY_KEY ||
      (event.key && event.key.startsWith(APPOINTMENT_OUTBOX_STORAGE_KEY))) {
    refreshAppointmentOutboxSnapshot();
    if (typeof updateAdminApptCount === 'function') updateAdminApptCount();
  }
});

// Mobile nav toggle
  function toggleMobileNav() {
    const nav = document.getElementById('mainNavLinks') || document.querySelector('.nav-links');
    if (nav) nav.classList.toggle('open');
  }
  function closeMobileNav() {
    const nav = document.getElementById('mainNavLinks') || document.querySelector('.nav-links');
    if (nav) nav.classList.remove('open');
  }

  // Scroll top
  window.addEventListener('scroll',()=>{const st=document.getElementById('st');if(st)st.classList.toggle('show',window.scrollY>400)});

  // Category filter (scrolls smoothly to #services when clicked by visitor)
  function filterCat(el,cat,shouldScroll){
    document.querySelectorAll('.cpill').forEach(p=>p.classList.remove('active'));
    if(el) el.classList.add('active');
    let shown = 0;
    document.querySelectorAll('.sc').forEach(c=>{
      const ok = (cat==='all'||c.dataset.cat===cat);
      c.style.display = ok ? '' : 'none';
      if(ok) shown++;
    });
    showServiceFilterEmptyState(shown === 0 ? cat : null);
    if(shouldScroll){
      const srv = document.getElementById('services');
      if(srv) srv.scrollIntoView({behavior:'smooth', block:'start'});
    }
  }
  function filterSub(el,key){
    document.querySelectorAll('.sfb').forEach(x=>x.classList.remove('active'));
    if(el) el.classList.add('active');
    let shown = 0;
    document.querySelectorAll('.sc').forEach(c=>{
      const txt = (c.textContent || '').toLowerCase();
      const cat = c.dataset.cat || '';
      let ok = false;
      if(key==='all') ok = true;
      else ok = (cat === key);
      c.style.display = ok ? '' : 'none';
      if(ok) shown++;
    });
    showServiceFilterEmptyState(shown === 0 ? key : null);
    const srv = document.getElementById('services');
    if(srv) srv.scrollIntoView({behavior:'smooth', block:'start'});
  }
  function showServiceFilterEmptyState(filterKey){
    const grid = document.getElementById('sg');
    if(!grid) return;
    let box = document.getElementById('srv-filter-empty');
    if(!filterKey){
      if(box) box.style.display='none';
      return;
    }
    const labelMap = {guard:'খাট ও ফার্নিচার', supervisor:'অটো ডোর', lady:'বেডরুম ফার্নিচার', support:'অফিস ফার্নিচার', armed:'কাস্টম উডওয়ার্ক'};
    const title = labelMap[filterKey] || 'ফার্নিচার ও অটো ডোর';
    if(!box){
      box = document.createElement('div');
      box.id = 'srv-filter-empty';
      box.style.cssText = 'grid-column:1/-1;background:#fff5f7;border:1.5px dashed #f48fb1;border-radius:18px;padding:28px 20px;text-align:center;';
      grid.appendChild(box);
    }
    box.style.display='block';
    box.innerHTML = `<h3 style="color:#4a282f;margin-bottom:8px">${title}</h3><p style="color:#8e6b72;font-size:14px;margin-bottom:16px">এই ক্যাটাগরির পণ্য সম্পর্কে জানতে অর্ডার বা পরামর্শের অনুরোধ পাঠান।</p><div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap"><button type="button" class="addbtn" onclick="book('${title}')"><i class="fas fa-calendar-check"></i> ${title} সম্পর্কে জানুন</button><button type="button" class="viewall" style="background:#fff;cursor:pointer" onclick="filterCat(document.querySelector('.cpill[data-cat=all]'),'all',false)">সব পণ্য দেখুন</button></div>`;
  }
  // Book prefill
  function book(svc){
    const fs = document.getElementById('fs');
    if(fs) fs.value=svc;
    const appt = document.getElementById('appointment');
    if(appt) appt.scrollIntoView({behavior:'smooth'});
  }

  // Clinic video click handler
  function handleClinicVideoClick(){
    if (typeof isAdminLoggedIn !== 'undefined' && isAdminLoggedIn) {
      openYouTubeSetupModal();
      return;
    }
    const box=document.getElementById('videoBox');
    if (!box) return;
    box.innerHTML='<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;max-width:100%;width:100%;padding:20px;box-sizing:border-box;text-align:center;color:rgba(255,255,255,.9);font-size:14px;gap:10px;position:relative;z-index:2;overflow:hidden"><div style="font-size:42px">📺</div><strong>এখনও কোনো YouTube ভিডিও যুক্ত করা হয়নি</strong><small style="color:rgba(255,255,255,.72)">অ্যাডমিন মোডে লগইন করে "YouTube ভিডিও" বাটনে ক্লিক করে আপনার ভিডিও লিংক দিন</small><button type="button" onclick="event.stopPropagation();promptYouTubeAdminFlow()" style="margin-top:6px;background:#e91e63;color:#fff;border:none;padding:8px 18px;border-radius:50px;font-weight:700;cursor:pointer;font-family:inherit">অ্যাডমিন হিসেবে YouTube ভিডিও যোগ করুন</button></div>';
  }
  function playVideo(){ handleClinicVideoClick(); }

  let appointmentOutboxFlushPromise = null;
  let appointmentOutboxFlushRequested = false;
  let appointmentOutboxRetryTimer = null;

  function updateAppointmentSubmissionStatus(submissionId, text) {
    const confirmation = document.getElementById('okb');
    const status = document.getElementById('appointment-submit-status');
    if (confirmation && status && confirmation.dataset.submissionId === submissionId) {
      status.textContent = text;
    }
  }

  async function sendQueuedAppointment(record) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 12000);
    try {
      await fetch(window.APPOINTMENT_ENDPOINT_URL, {
        method: 'POST',
        mode: 'no-cors',
        redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify({
          action: 'submit',
          retry: Number(record.attemptCount) > 1,
          appointment: record
        }),
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeoutId);
    }

    const acknowledgement = await requestAppointmentJsonpData({
      action: 'ack',
      submissionId: record.submissionId
    });
    if (!acknowledgement.received) throw new Error('The server has not confirmed this submission yet.');
  }

  function scheduleAppointmentOutboxFlush(nextAttemptAt) {
    if (appointmentOutboxRetryTimer) clearTimeout(appointmentOutboxRetryTimer);
    appointmentOutboxRetryTimer = null;
    if (!Number.isFinite(nextAttemptAt) || !navigator.onLine ||
        !isLiveAppsScriptExecUrl(window.APPOINTMENT_ENDPOINT_URL)) return;
    appointmentOutboxRetryTimer = setTimeout(() => {
      appointmentOutboxRetryTimer = null;
      flushAppointmentOutbox(false);
    }, Math.max(250, nextAttemptAt - Date.now()));
  }

  function scheduleNextAppointmentOutboxRetry() {
    if (!appointmentOutboxStorageHealthy) return;
    const queue = readAppointmentOutbox();
    if (!queue.length || !navigator.onLine ||
        !isLiveAppsScriptExecUrl(window.APPOINTMENT_ENDPOINT_URL)) return;
    const earliestAttempt = queue.reduce((earliest, record) => Math.min(earliest, Number(record.nextAttemptAt) || 0), Infinity);
    scheduleAppointmentOutboxFlush(earliestAttempt);
  }

  function flushAppointmentOutbox(force) {
    if (appointmentOutboxFlushPromise) {
      if (force) appointmentOutboxFlushRequested = true;
      return appointmentOutboxFlushPromise;
    }
    if (!appointmentOutboxStorageHealthy || !navigator.onLine ||
        !isLiveAppsScriptExecUrl(window.APPOINTMENT_ENDPOINT_URL)) return Promise.resolve(false);

    const run = async () => {
      const snapshot = readAppointmentOutbox();
      let attempted = 0;
      for (const snapshotRecord of snapshot) {
        if (attempted >= 10) break;
        if (!navigator.onLine || !appointmentOutboxStorageHealthy) break;
        const record = readAppointmentOutboxRecord(snapshotRecord.submissionId);
        if (!record) continue;
        if (!force && Number(record.nextAttemptAt) > Date.now()) continue;

        attempted++;
        record.attemptCount = (Number(record.attemptCount) || 0) + 1;
        if (!persistAppointmentOutboxRecord(record)) {
          updateAppointmentSubmissionStatus(record.submissionId, '⚠️ Outbox সেভে সমস্যা হয়েছে; এই submission পাঠানো হয়নি।');
          break;
        }

        try {
          await sendQueuedAppointment(record);
          if (!removeAppointmentOutboxRecord(record.submissionId)) {
            updateAppointmentSubmissionStatus(record.submissionId, '✅ সার্ভার পেয়েছে; local queue পরিষ্কার করতে storage অনুমতি প্রয়োজন।');
            continue;
          }
          updateAppointmentSubmissionStatus(record.submissionId, '✅ সার্ভারে নিশ্চিতভাবে সংরক্ষিত হয়েছে।');
          if (typeof updateAdminApptCount === 'function') updateAdminApptCount();
        } catch (error) {
          console.warn('Appointment remains safely queued for retry:', error);
          const failedRecord = readAppointmentOutboxRecord(record.submissionId);
          if (failedRecord) {
            const retryCount = Number(failedRecord.retryCount) || 0;
            let delay;
            if (retryCount < 3) {
              failedRecord.retryCount = retryCount + 1;
              delay = 1000 * Math.pow(2, retryCount);
            } else {
              failedRecord.retryCount = 0;
              delay = 5 * 60 * 1000;
            }
            failedRecord.nextAttemptAt = Date.now() + delay;
            failedRecord.lastError = String(error.message || error).slice(0, 300);
            persistAppointmentOutboxRecord(failedRecord);
          }
          updateAppointmentSubmissionStatus(record.submissionId, '⚠️ সংযোগ নিশ্চিত হয়নি; submission local outbox-এ আছে এবং আবার চেষ্টা হবে।');
        }
      }
    };

    appointmentOutboxFlushPromise = run().finally(() => {
      appointmentOutboxFlushPromise = null;
      if (appointmentOutboxFlushRequested) {
        appointmentOutboxFlushRequested = false;
        setTimeout(() => flushAppointmentOutbox(true), 0);
      } else {
        refreshAppointmentOutboxSnapshot();
        if (typeof updateAdminApptCount === 'function') updateAdminApptCount();
        scheduleNextAppointmentOutboxRetry();
      }
    });
    return appointmentOutboxFlushPromise;
  }

  window.flushAppointmentOutbox = flushAppointmentOutbox;
  window.addEventListener('online', () => flushAppointmentOutbox(true));
  window.addEventListener('load', () => flushAppointmentOutbox(true), { once: true });

  // Appointment form submit
  function submitF(e) {
    e.preventDefault();
    const form = e.target;
    const btn = form.querySelector('.sub-btn');
    const confirmation = document.getElementById('okb');
    if (!form || form.dataset.submitting === 'true' || (btn && btn.disabled)) return;
    if (!form.reportValidity()) return;

    form.dataset.submitting = 'true';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> সংরক্ষণ হচ্ছে...';
    }

    try {
      const name = document.getElementById('fn').value.trim();
      const phone = form.querySelector('input[type="tel"]').value.trim();
      const address = document.getElementById('faddress').value.trim();
      const service = document.getElementById('fs').value;
      const date = document.getElementById('fdate').value;
      const time = document.getElementById('ftime').value;
      const randomId = window.crypto && typeof window.crypto.randomUUID === 'function'
        ? window.crypto.randomUUID()
        : Date.now() + '_' + Math.random().toString(36).slice(2, 14) + '_' + Math.random().toString(36).slice(2, 14);
      const submissionId = 'appt_' + randomId;
      const booking = {
        id: submissionId,
        submissionId,
        name,
        phone,
        address,
        service,
        date,
        time,
        preferredDateTime: [date, time].filter(Boolean).join(' | '),
        createdAt: new Date().toISOString(),
        attemptCount: 0,
        retryCount: 0,
        nextAttemptAt: 0
      };

      if (!appointmentOutboxStorageHealthy) {
        throw new Error('Local appointment outbox is unreadable; existing data was left untouched.');
      }
      if (!persistAppointmentOutboxRecord(booking)) {
        throw new Error('Appointment could not be saved to local outbox; form values were kept.');
      }

      window.visitorAppointmentRecords.push(booking);
      const visitorListSaved = storeAppointmentSessionRecords(APPOINTMENT_VISITOR_SESSION_KEY, window.visitorAppointmentRecords);
      confirmation.replaceChildren();
      const heading = document.createElement('strong');
      heading.textContent = '✅ আপনার পণ্যের অনুরোধ গ্রহণ করা হয়েছে';
      confirmation.append(heading, document.createElement('br'));
      confirmation.append(document.createTextNode(`নাম: ${name} | ফোন: ${phone}`), document.createElement('br'));
      confirmation.append(document.createTextNode(`ঠিকানা: ${address}`), document.createElement('br'));
      confirmation.append(document.createTextNode(`পণ্য: ${service} | তারিখ: ${date} | সময়: ${time}`), document.createElement('br'));
      const status = document.createElement('small');
      status.id = 'appointment-submit-status';
      status.textContent = visitorListSaved
        ? 'আপনার submission local outbox-এ নিরাপদে রাখা হয়েছে; সার্ভারে পাঠানো হচ্ছে।'
        : 'Outbox-এ নিরাপদে রাখা হয়েছে; visitor list শুধু এই tab-এ থাকবে।';
      confirmation.appendChild(status);
      confirmation.dataset.submissionId = submissionId;
      confirmation.style.display = 'block';
      form.reset();
      if (typeof fbq !== 'undefined') {
        try {
          fbq('track', 'Lead', { content_name: service || 'Appointment' });
        } catch (error) {
          console.error('Appointment lead tracking failed:', error);
        }
      }
      if (typeof updateAdminApptCount === 'function') updateAdminApptCount();
      setTimeout(() => flushAppointmentOutbox(false), 0);
    } catch (error) {
      console.error('Appointment submission was not queued:', error);
      confirmation.replaceChildren();
      const status = document.createElement('strong');
      status.textContent = `❌ ${error.message}`;
      confirmation.appendChild(status);
      confirmation.style.display = 'block';
    } finally {
      form.dataset.submitting = 'false';
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<i class="fas fa-shield-alt"></i> অর্ডার / পরামর্শের অনুরোধ পাঠান';
      }
    }
  }

  function openMyAppointments() {
    const modal = document.getElementById('modal-my-appointments');
    const container = document.getElementById('my-appointments-container');
    const records = Array.isArray(window.visitorAppointmentRecords) ? window.visitorAppointmentRecords : [];
    document.getElementById('my-appointments-count').textContent = String(records.length);
    container.replaceChildren();

    if (!records.length) {
      const empty = document.createElement('div');
      empty.textContent = 'এই tab session-এ এখনো কোনো অ্যাপয়েন্টমেন্ট জমা নেই।';
      empty.style.cssText = 'text-align:center;color:#888;padding:24px';
      container.appendChild(empty);
    } else {
      records.forEach((record, index) => {
        const card = document.createElement('div');
        card.style.cssText = 'background:#fff8f9;border:1.5px solid #fce4ec;border-radius:12px;padding:12px 14px;font-size:13px;line-height:1.7;overflow-wrap:anywhere';
        const heading = document.createElement('strong');
        heading.textContent = `#${index + 1} ${record.name || ''}`;
        card.appendChild(heading);
        [
          `ফোন: ${record.phone || ''}`,
          `ঠিকানা: ${record.address || ''}`,
          `সেবা: ${record.service || ''}`,
          `পছন্দের তারিখ ও সময়: ${record.date || ''} | ${record.time || ''}`,
          `জমার সময়: ${record.createdAt ? new Date(record.createdAt).toLocaleString('bn-BD') : '—'}`
        ].forEach(text => {
          card.appendChild(document.createElement('br'));
          card.appendChild(document.createTextNode(text));
        });
        container.appendChild(card);
      });
    }

    modal.style.display = 'flex';
  }

  function ensureMyAppointmentsNavLink() {
    const nav = document.getElementById('mainNavLinks');
    if (!nav || document.getElementById('nav-my-appointments')) return;
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = '#modal-my-appointments';
    link.id = 'nav-my-appointments';
    link.textContent = 'আমার বুকিং';
    item.appendChild(link);
    const homeItem = nav.querySelector('a[href="#hero"]');
    const homeListItem = homeItem ? homeItem.closest('li') : null;
    nav.insertBefore(item, homeListItem ? homeListItem.nextSibling : nav.firstChild);
  }

  // Reusable interaction initializer (safe across DOMContentLoaded & savedRoot restore)
  function initWebsiteInteractions(){
    ensureMyAppointmentsNavLink();
    document.querySelectorAll('a[href^="#"]').forEach(a=>{
      a.onclick = function(e){
        const href = a.getAttribute('href');
        if(!href || href === '#') return;
        const t = document.querySelector(href);
        if(t){
          e.preventDefault();
          closeMobileNav();
          t.scrollIntoView({behavior:'smooth'});
        }
      };
    });
    const myAppointmentsLink = document.getElementById('nav-my-appointments');
    if (myAppointmentsLink) {
      myAppointmentsLink.onclick = function(e) {
        e.preventDefault();
        closeMobileNav();
        openMyAppointments();
      };
    }
    document.querySelectorAll('.fav').forEach(b=>{
      b.onclick = function(e){e.stopPropagation();b.textContent=b.textContent==='🤍'?'❤️':'🤍';};
    });
    document.querySelectorAll('.sfb').forEach(b=>{
      if(!b.getAttribute('onclick')){
        b.onclick = function(){filterSub(b, b.dataset.sub || 'all');};
      }
    });
    document.querySelectorAll('.cpill').forEach(p=>{
      if(!p.getAttribute('onclick')){
        p.onclick = () => filterCat(p, p.dataset.cat || 'all', true);
      }
    });
    // Phase 3: Lazy load + async decode for service card images (11 slides)
    document.querySelectorAll('#services .sc-img img').forEach(img => {
      img.loading = 'lazy';
      img.decoding = 'async';
      if (!img.getAttribute('width')) img.setAttribute('width', '600');
      if (!img.getAttribute('height')) img.setAttribute('height', '338');
    });
    const obs=new IntersectionObserver(entries=>{
      entries.forEach(en=>{
        if(en.isIntersecting){
          en.target.style.opacity='1';
          en.target.style.transform='translateY(0)';
        }
      });
    },{threshold:.06});
    document.querySelectorAll('.sc,.wc,.rc,.ci,.doc-card,.cf').forEach(el=>{
      el.style.opacity='1';
      el.style.transform='translateY(0)';
      el.style.transition='all .45s ease';
      obs.observe(el);
    });
  }
  initWebsiteInteractions();

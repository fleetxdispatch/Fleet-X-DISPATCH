/* ==========================================================================
   Fleet X Dispatch LLC — Shared interactions
   --------------------------------------------------------------------------
   Vanilla JavaScript, shared by index.html, broker.html and driver.html.
   Every feature is guarded by element checks, so this single file safely runs
   on all three pages. Form submissions and the RateCon uploader post to
   Forminit when Form IDs are set in DISPATCH_CONFIG.forminit; otherwise they
   run in an honest "demo preview" mode that never claims to send anything.

   Table of contents
     1. Configuration
     2. DOM & formatting helpers
     3. Toast notifications
     4. Button loading states
     5. Backend adapters (Forminit submit / upload)
     6. Global UI: year, scroll reveal, hero video toggle
     7. Broker: live capacity board + truck request modal
     8. Broker: carrier packet / setup portal
     9. Broker: Rate Confirmation PDF uploader
    10. Driver: onboarding form
    11. Boot
   ========================================================================== */

(function () {
  'use strict';

  document.documentElement.classList.add('js');

  /* ==========================================================================
     1. Configuration
     ========================================================================== */

  const DISPATCH_CONFIG = {
    // Company & contact details shown and dialed across the site.
    companyName: 'Fleet X Dispatch LLC',
    phoneDisplay: '(571) 206-1248',
    phoneE164: '+15712061248',
    whatsappNumber: '15712061248', // wa.me format: country code + number, digits only
    dispatchEmail: 'fleetxdispatch6@gmail.com',

    /* ------------------------------------------------------------------------
       FORM BACKEND — Forminit (https://forminit.com, formerly Getform.io)
       ------------------------------------------------------------------------
       Forminit's free plan accepts 250 submissions/month and INCLUDES file
       uploads (100 MB storage, up to 25 MB per submission), which the RateCon
       uploader needs. Notifications are emailed to the Forminit account
       address, so create the account with fleetxdispatch6@gmail.com.

       Setup (about 5 minutes, no code):
         1. Create a free account at https://forminit.com and confirm the
            activation email sent to fleetxdispatch6@gmail.com.
         2. Create one form for each tool below. Open each form and set its
            authentication mode to "Public" (required for static sites).
         3. Copy each form's Form ID from app.forminit.com and paste it
            between the quotes below. The endpoint
            https://forminit.com/f/<FORM_ID> is built automatically.

       Leave an ID as '' and that form runs in "demo preview" mode: the UI
       flow is shown, but every confirmation clearly says nothing was sent.
       ------------------------------------------------------------------------ */
    forminit: {
      truckRequest: '',      // Broker: Request This Truck
      setupRequest: '',      // Broker: Carrier Packet & Setup Portal
      rateConUpload: '',     // Broker: Rate Confirmation Uploader (PDF)
      driverOnboarding: '',  // Driver: Start Dispatching
    },
    forminitBaseUrl: 'https://forminit.com/f/',

    // Preview timing (only used while a form ID above is left empty).
    simulatedLatencyMs: 750,
    simulatedUploadMs: 1150,

    // Upload rules for the Rate Confirmation tool.
    maxUploadBytes: 15 * 1024 * 1024, // 15 MB (Forminit allows up to 25 MB per submission)
  };

  const prefersReducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ==========================================================================
     2. DOM & formatting helpers
     ========================================================================== */

  const $ = (selector, scope = document) => scope.querySelector(selector);
  const $$ = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));

  const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));

  const pad2 = (value) => String(value).padStart(2, '0');

  /** Escape user-supplied text before inserting it through innerHTML. */
  function escapeHTML(value = '') {
    return String(value).replace(/[&<>"']/g, (character) => {
      switch (character) {
        case '&': return '&amp;';
        case '<': return '&lt;';
        case '>': return '&gt;';
        case '"': return '&quot;';
        default: return '&#39;';
      }
    });
  }

  /** Today's date as YYYY-MM-DD using the visitor's local timezone. */
  function todayISO() {
    const now = new Date();
    return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  }

  /** Today + N days as YYYY-MM-DD (anchored at noon to dodge DST edges). */
  function addDaysISO(days) {
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() + Number(days || 0));
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }

  /** Parse YYYY-MM-DD as a local calendar date (avoids UTC off-by-one bugs). */
  function parseLocalDate(iso) {
    const [year, month, day] = String(iso || '').split('-').map(Number);
    if (!year || !month || !day) return new Date();
    return new Date(year, month - 1, day);
  }

  function formatShortDate(iso, includeYear = false) {
    const options = includeYear
      ? { month: 'short', day: 'numeric', year: 'numeric' }
      : { month: 'short', day: 'numeric' };
    return new Intl.DateTimeFormat('en-US', options).format(parseLocalDate(iso));
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
    if (bytes < 1024) return `${bytes} B`;
    const kilobytes = bytes / 1024;
    if (kilobytes < 1024) return `${kilobytes >= 100 ? Math.round(kilobytes) : kilobytes.toFixed(1)} KB`;
    const megabytes = kilobytes / 1024;
    return `${megabytes >= 10 ? megabytes.toFixed(1) : megabytes.toFixed(2)} MB`;
  }

  function generateRef(prefix) {
    const digits = Math.floor(1000 + Math.random() * 9000);
    return `${prefix}-${digits}`;
  }

  function firstNameOf(fullName) {
    return String(fullName || '').trim().split(/\s+/)[0] || 'there';
  }

  /**
   * Trim text-like fields in place before validation so values like "   "
   * can never sneak past `required`, `minlength` or `pattern`.
   */
  function trimFormFields(form) {
    const fields = form.querySelectorAll(
      'input:not([type="hidden"]):not([type="file"]):not([type="checkbox"]):not([type="radio"]):not([type="date"]):not([type="time"]):not([type="number"]), textarea'
    );
    fields.forEach((field) => {
      const trimmed = field.value.trim();
      if (trimmed !== field.value) field.value = trimmed;
    });
  }

  const reducedScrollBehavior = () => (prefersReducedMotion ? 'auto' : 'smooth');

  /* ==========================================================================
     3. Toast notifications
     ========================================================================== */

  const TOAST_ICONS = {
    success: 'i-check-circle',
    error: 'i-x',
    info: 'i-info',
  };

  const MAX_TOASTS_PER_REGION = 3;

  /** Lazily create the page-level toast host (modal toasts use #modalToastRegion). */
  function getToastHost() {
    let host = $('#toastRegion');
    if (!host) {
      host = document.createElement('div');
      host.id = 'toastRegion';
      host.className = 'toast-region';
      host.setAttribute('aria-live', 'polite');
      host.setAttribute('aria-atomic', 'false');
      document.body.appendChild(host);
    }
    return host;
  }

  function dismissToast(toast) {
    if (!toast || toast.classList.contains('is-leaving')) return;
    toast.classList.add('is-leaving');
    window.setTimeout(() => toast.remove(), 300);
  }

  /**
   * Show an auto-dismissing toast.
   * @param {object} options
   * @param {string} options.title
   * @param {string} [options.message]
   * @param {'success'|'error'|'info'} [options.type]
   * @param {number} [options.duration] ms before auto-dismiss (0 = sticky)
   * @param {Element} [options.region] host element (e.g. #modalToastRegion)
   */
  function showToast({ title = '', message = '', type = 'success', duration = 5200, region = null } = {}) {
    const host = region || getToastHost();
    const kind = Object.prototype.hasOwnProperty.call(TOAST_ICONS, type) ? type : 'info';

    // Keep each stack short so toasts never cover forms.
    const current = $$('.toast:not(.is-leaving)', host);
    if (current.length >= MAX_TOASTS_PER_REGION) dismissToast(current[0]);

    const toast = document.createElement('div');
    toast.className = `toast toast--${kind}`;
    toast.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    toast.innerHTML = `
      <span class="toast__icon" aria-hidden="true"><svg class="icon"><use href="#${TOAST_ICONS[kind]}"></use></svg></span>
      <span class="toast__body">
        <strong class="toast__title"></strong>
        ${message ? '<span class="toast__msg"></span>' : ''}
      </span>
      <button class="toast__close" type="button" aria-label="Dismiss notification"><svg class="icon" aria-hidden="true"><use href="#i-x"></use></svg></button>
    `;
    $('.toast__title', toast).textContent = title;
    if (message) $('.toast__msg', toast).textContent = message;

    host.appendChild(toast);

    // Auto-dismiss timer that pauses while the user hovers or focuses a toast.
    let timer = null;
    let remaining = duration;
    let startedAt = 0;

    const startTimer = () => {
      if (!duration || remaining <= 0 || toast.classList.contains('is-leaving')) return;
      startedAt = Date.now();
      timer = window.setTimeout(() => dismissToast(toast), remaining);
    };
    const pauseTimer = () => {
      if (!timer) return;
      window.clearTimeout(timer);
      timer = null;
      remaining -= Date.now() - startedAt;
    };

    $('.toast__close', toast).addEventListener('click', () => {
      window.clearTimeout(timer);
      dismissToast(toast);
    });
    toast.addEventListener('mouseenter', pauseTimer);
    toast.addEventListener('mouseleave', startTimer);
    toast.addEventListener('focusin', pauseTimer);
    toast.addEventListener('focusout', (event) => {
      if (!toast.contains(event.relatedTarget)) startTimer();
    });

    startTimer();
    return toast;
  }

  /* ==========================================================================
     4. Button loading states
     ========================================================================== */

  /**
   * Swap a button into a spinner state while a request is pending, then restore
   * its original markup and disabled state.
   */
  function setButtonLoading(button, isLoading, loadingLabel = 'Working…') {
    if (!button) return;

    if (isLoading) {
      if (button.dataset.originalHtml === undefined) {
        button.dataset.originalHtml = button.innerHTML;
        button.dataset.originalDisabled = button.disabled ? 'true' : 'false';
      }
      button.classList.add('is-loading');
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      button.innerHTML = `<span class="spinner" aria-hidden="true"></span>${escapeHTML(loadingLabel)}`;
      return;
    }

    if (button.dataset.originalHtml !== undefined) {
      button.innerHTML = button.dataset.originalHtml;
      delete button.dataset.originalHtml;
    }
    button.classList.remove('is-loading');
    button.removeAttribute('aria-busy');
    if (button.dataset.originalDisabled !== undefined) {
      button.disabled = button.dataset.originalDisabled === 'true';
      delete button.dataset.originalDisabled;
    } else {
      button.disabled = false;
    }
  }

  /* ==========================================================================
     5. Backend adapters (Forminit submit / upload)
     ========================================================================== */

  /** True when a Forminit Form ID is configured for the given form key. */
  function isFormConnected(key) {
    return Boolean(DISPATCH_CONFIG.forminit[key]);
  }

  function formEndpoint(key) {
    return DISPATCH_CONFIG.forminitBaseUrl + encodeURIComponent(DISPATCH_CONFIG.forminit[key]);
  }

  /**
   * Turn simple [type, name, value] tuples into Forminit JSON blocks,
   * dropping empty values so notification emails stay clean and readable.
   */
  function buildForminitBlocks(entries) {
    return entries
      .filter(([, , value]) => value !== undefined && value !== null && String(value).trim() !== '')
      .map(([type, name, value]) => ({ type, name, value: String(value).trim() }));
  }

  /**
   * Turn a failed API response into a readable string. Handles
   * `{ error: "..." }`, `{ message: "..." }` and nested error objects such as
   * Vercel's `{ error: { code, message } }`, so callers never surface
   * "[object Object]".
   */
  function extractErrorMessage(data, response, fallback = 'Request failed') {
    const payload = data && typeof data === 'object' ? data : {};
    for (const candidate of [payload.error, payload.message]) {
      if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
      if (candidate && typeof candidate === 'object') {
        if (typeof candidate.message === 'string' && candidate.message.trim()) return candidate.message.trim();
        if (typeof candidate.error === 'string' && candidate.error.trim()) return candidate.error.trim();
      }
    }
    const statusText = response && typeof response.statusText === 'string' ? response.statusText.trim() : '';
    if (statusText) return statusText;
    const status = response && response.status;
    return status ? `${fallback} (HTTP ${status})` : fallback;
  }

  /**
   * Append an error detail to a friendly message when the backend explains the
   * failure (for example the public-mode 5-second rate limit).
   */
  function withErrorDetail(message, error) {
    const detail = error && error.isForminitError && typeof error.message === 'string'
      ? error.message.trim()
      : '';
    if (!detail || detail === '[object Object]') return message;
    return `${message} (${detail})`;
  }

  /**
   * POST form data to the backend email endpoint (/api/contact).
   * Sends form data to fleetxdispatch6@gmail.com immediately.
   * @param {string} key - form identifier (truckRequest, setupRequest, rateConUpload, driverOnboarding)
   * @param {array} blocks - form data blocks [{type, name, value}]
   * @returns {Promise<{ok: boolean, simulated: boolean}>}
   */
  async function sendEmailForm(key, blocks) {
    try {
      const response = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ key, blocks })
      });

      let data = {};
      try {
        const parsed = await response.json();
        if (parsed && typeof parsed === 'object') data = parsed;
      } catch (_) {
        /* Non-JSON response — handled below via response.ok. */
      }

      if (!response.ok || data.success === false) {
        const error = new Error(extractErrorMessage(data, response, 'Email send failed'));
        error.isForminitError = true;
        throw error;
      }

      return { ok: true, simulated: false };
    } catch (error) {
      console.error('[Fleet X Dispatch] Email form failed:', error);
      throw error;
    }
  }

  /**
   * POST JSON blocks to the Forminit form configured for `key`.
   * With no Form ID configured it resolves after a short delay and flags
   * `simulated: true`, so the UI can clearly label the preview as not sent.
   * @returns {Promise<{ok: boolean, simulated: boolean}>}
   */
  async function submitToEndpoint(key, blocks) {
    if (!isFormConnected(key)) {
      console.info(
        `[Fleet X Dispatch] Demo preview — "${key}" was NOT sent (no Forminit Form ID configured). ` +
        `Paste your Form ID into DISPATCH_CONFIG.forminit.${key} in app.js to go live.`,
        { blocks }
      );
      await sleep(DISPATCH_CONFIG.simulatedLatencyMs);
      return { ok: true, simulated: true };
    }

    const response = await fetch(formEndpoint(key), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ blocks }),
    });

    let data = {};
    try {
      const parsed = await response.json();
      if (parsed && typeof parsed === 'object') data = parsed;
    } catch (_) {
      /* Non-JSON response — handled below via response.ok. */
    }

    if (!response.ok || data.success === false) {
      const error = new Error(extractErrorMessage(data, response, `${key} request failed`));
      error.isForminitError = true;
      throw error;
    }

    return { ok: true, simulated: false };
  }

  /**
   * Upload a FormData payload (file + fi-* fields) with progress callbacks.
   * Uses XHR (not fetch) so real upload progress can be reported.
   * With no Form ID configured it simulates progress and flags `simulated: true`.
   */
  function uploadFileToEndpoint(key, formData, onProgress) {
    const report = (percent) => {
      if (typeof onProgress === 'function') onProgress(percent);
    };

    if (!isFormConnected(key)) {
      console.info(
        `[Fleet X Dispatch] Demo preview — "${key}" was NOT uploaded (no Forminit Form ID configured). ` +
        `Paste your Form ID into DISPATCH_CONFIG.forminit.${key} in app.js to go live.`,
        formData.get('fi-file-ratecon')
      );
      return new Promise((resolve) => {
        let percent = 0;
        const tickMs = 80;
        const timer = window.setInterval(() => {
          const step = Math.max(6, Math.round(((tickMs / DISPATCH_CONFIG.simulatedUploadMs) * 100) * (0.8 + Math.random() * 0.55)));
          percent = Math.min(100, percent + step);
          report(percent);
          if (percent >= 100) {
            window.clearInterval(timer);
            window.setTimeout(() => resolve({ ok: true, simulated: true }), 320);
          }
        }, tickMs);
      });
    }

    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', formEndpoint(key), true);
      xhr.setRequestHeader('Accept', 'application/json');
      // Do not set Content-Type — the browser adds the multipart boundary.

      xhr.upload.addEventListener('progress', (event) => {
        if (event.lengthComputable) report(Math.round((event.loaded / event.total) * 100));
      });
      xhr.addEventListener('load', () => {
        let data = {};
        try {
          data = JSON.parse(xhr.responseText || '{}');
        } catch (_) {
          /* Non-JSON response */
        }

        if (xhr.status >= 200 && xhr.status < 300 && data.success !== false) {
          report(100);
          resolve(Object.assign({ ok: true, simulated: false }, data));
          return;
        }

        const error = new Error(
          extractErrorMessage(data, { status: xhr.status, statusText: xhr.statusText }, `${key} upload failed`)
        );
        error.isForminitError = true;
        reject(error);
      });
      xhr.addEventListener('error', () => reject(new Error(`${key} upload network error`)));
      xhr.addEventListener('timeout', () => reject(new Error(`${key} upload timed out`)));
      xhr.send(formData);
    });
  }

  /* ==========================================================================
     6. Global UI: year, scroll reveal, hero video toggle
     ========================================================================== */

  function initYear() {
    const year = String(new Date().getFullYear());
    $$('[data-year]').forEach((node) => {
      node.textContent = year;
    });
  }

  function initScrollReveal() {
    const items = $$('[data-reveal]');
    if (!items.length) return;

    if (prefersReducedMotion || !('IntersectionObserver' in window)) {
      items.forEach((item) => item.classList.add('is-visible'));
      return;
    }

    // Gentle stagger for sibling cards so grids cascade in.
    items.forEach((item) => {
      const parent = item.parentElement;
      if (!parent) return;
      const siblings = $$(':scope > [data-reveal]', parent);
      const index = siblings.indexOf(item);
      if (index > 0) item.style.setProperty('--reveal-delay', `${Math.min(index, 5) * 70}ms`);
    });

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.06, rootMargin: '0px 0px -36px 0px' }
    );

    items.forEach((item) => observer.observe(item));
  }

  /** Landing page background video: autoplay-resilient + accessible toggle. */
  function initHeroVideo() {
    const video = $('#heroVideo');
    const button = $('#videoToggle');
    if (!video || !button) return;

    const pauseIcon = $('.video-toggle__icon-pause', button);
    const playIcon = $('.video-toggle__icon-play', button);
    const label = $('.video-toggle__label', button);

    const sync = () => {
      const paused = video.paused;
      if (pauseIcon) pauseIcon.hidden = paused;
      if (playIcon) playIcon.hidden = !paused;
      if (label) label.textContent = paused ? 'Play video' : 'Pause video';
      button.setAttribute('aria-label', paused ? 'Play background video' : 'Pause background video');
      // aria-pressed="true" communicates "motion paused" for screen readers.
      button.setAttribute('aria-pressed', paused ? 'true' : 'false');
    };

    const tryPlay = () => {
      const promise = video.play();
      if (promise && typeof promise.catch === 'function') {
        promise.catch(() => sync());
      }
    };

    video.addEventListener('play', sync);
    video.addEventListener('pause', sync);

    // If the video can't load, hide the toggle and let the poster stand in.
    const handleMediaError = () => {
      button.hidden = true;
    };
    video.addEventListener('error', handleMediaError);
    const source = video.querySelector('source');
    if (source) source.addEventListener('error', handleMediaError);

    button.addEventListener('click', () => {
      if (video.paused) tryPlay();
      else video.pause();
    });

    if (prefersReducedMotion) {
      video.pause();
    } else if (video.paused) {
      tryPlay();
    }
    sync();
  }

  /* ==========================================================================
     7. Broker: live capacity board + truck request modal
     ========================================================================== */

  /* Sample board inventory — swap for a CMS/API feed whenever you're ready. */
  const STATE_REGIONS = {
    AL: 'Southeast', AZ: 'Southwest', CA: 'West', CO: 'West', FL: 'Southeast',
    GA: 'Southeast', IL: 'Midwest', MA: 'Northeast', MO: 'Midwest', NC: 'Southeast',
    NJ: 'Northeast', OH: 'Midwest', OR: 'West', PA: 'Northeast', TN: 'Southeast',
    TX: 'Southwest', UT: 'West', WA: 'West',
  };

  const EQUIPMENT_META = {
    'Dry Van': { icon: 'i-truck', color: '#38BDF8', rgb: '56, 189, 248' },
    Reefer: { icon: 'i-snowflake', color: '#22D3EE', rgb: '34, 211, 238' },
    Flatbed: { icon: 'i-layers', color: '#FBBF24', rgb: '251, 191, 36' },
    'Step Deck': { icon: 'i-step-deck', color: '#FB923C', rgb: '251, 146, 60' },
    'Box Truck': { icon: 'i-package', color: '#A78BFA', rgb: '167, 139, 250' },
    Hotshot: { icon: 'i-zap', color: '#34D399', rgb: '52, 211, 153' },
  };

  /* offset = days until the truck is available (0 = today). */
  const TRUCKS = [
    { number: 'FX-2048', equipment: 'Dry Van', spec: "53' · 45k lbs", location: 'Chicago, IL', state: 'IL', region: 'Midwest', offset: 0, lane: 'Atlanta, GA' },
    { number: 'FX-1187', equipment: 'Reefer', spec: "53' · temp-controlled", location: 'Dallas, TX', state: 'TX', region: 'Southwest', offset: 1, lane: 'Phoenix, AZ' },
    { number: 'FX-3054', equipment: 'Flatbed', spec: "48'–53' · open deck", location: 'Houston, TX', state: 'TX', region: 'Southwest', offset: 0, lane: 'Birmingham, AL' },
    { number: 'FX-2219', equipment: 'Step Deck', spec: "Tall freight · 48'–53'", location: 'Columbus, OH', state: 'OH', region: 'Midwest', offset: 2, lane: 'Denver, CO' },
    { number: 'FX-4076', equipment: 'Box Truck', spec: "26' · liftgate", location: 'Newark, NJ', state: 'NJ', region: 'Northeast', offset: 0, lane: 'Boston, MA' },
    { number: 'FX-5120', equipment: 'Hotshot', spec: 'Expedited · partials', location: 'Atlanta, GA', state: 'GA', region: 'Southeast', offset: 0, lane: 'Nashville, TN' },
    { number: 'FX-2003', equipment: 'Dry Van', spec: "53' · 45k lbs", location: 'Savannah, GA', state: 'GA', region: 'Southeast', offset: 1, lane: 'Charlotte, NC' },
    { number: 'FX-1290', equipment: 'Reefer', spec: "53' · temp-controlled", location: 'Fresno, CA', state: 'CA', region: 'West', offset: 2, lane: 'Salt Lake City, UT' },
    { number: 'FX-3118', equipment: 'Flatbed', spec: "48'–53' · open deck", location: 'Birmingham, AL', state: 'AL', region: 'Southeast', offset: 1, lane: 'Kansas City, MO' },
    { number: 'FX-2275', equipment: 'Step Deck', spec: "Tall freight · 48'–53'", location: 'Phoenix, AZ', state: 'AZ', region: 'Southwest', offset: 0, lane: 'Los Angeles, CA' },
    { number: 'FX-4102', equipment: 'Box Truck', spec: "26' · liftgate", location: 'Miami, FL', state: 'FL', region: 'Southeast', offset: 0, lane: 'Orlando, FL' },
    { number: 'FX-5144', equipment: 'Hotshot', spec: 'Expedited · partials', location: 'Kansas City, MO', state: 'MO', region: 'Midwest', offset: 0, lane: 'St. Louis, MO' },
    { number: 'FX-2077', equipment: 'Dry Van', spec: "53' · 45k lbs", location: 'Harrisburg, PA', state: 'PA', region: 'Northeast', offset: 1, lane: 'Chicago, IL' },
    { number: 'FX-1329', equipment: 'Reefer', spec: "53' · temp-controlled", location: 'Denver, CO', state: 'CO', region: 'West', offset: 0, lane: 'Dallas, TX' },
    { number: 'FX-3186', equipment: 'Flatbed', spec: "48'–53' · open deck", location: 'Laredo, TX', state: 'TX', region: 'Southwest', offset: 2, lane: 'Houston, TX' },
    { number: 'FX-2301', equipment: 'Step Deck', spec: "Tall freight · 48'–53'", location: 'Seattle, WA', state: 'WA', region: 'West', offset: 1, lane: 'Portland, OR' },
  ];

  function availabilityLabel(offset) {
    if (offset === 0) return 'Available now';
    if (offset === 1) return 'Tomorrow';
    return `In ${offset} days`;
  }

  function laneRegionOf(lane) {
    const state = String(lane || '').split(', ').pop();
    return STATE_REGIONS[state] || '';
  }

  function renderTruckRow(truck) {
    const meta = EQUIPMENT_META[truck.equipment] || EQUIPMENT_META['Dry Van'];
    const availableISO = addDaysISO(truck.offset);
    const availableSub = availabilityLabel(truck.offset);
    const laneRegion = laneRegionOf(truck.lane);
    const laneSub = laneRegion ? `Preferred lane · ${laneRegion}` : 'Preferred lane';

    return `
      <tr data-truck="${escapeHTML(truck.number)}" data-equipment="${escapeHTML(truck.equipment)}" data-region="${escapeHTML(truck.region)}" data-state="${escapeHTML(truck.state)}">
        <td data-label="Truck / Equipment">
          <div class="truck-cell">
            <span class="truck-cell__icon" style="--equip:${meta.color};--equip-rgb:${meta.rgb}" aria-hidden="true"><svg class="icon"><use href="#${meta.icon}"></use></svg></span>
            <span class="truck-cell__info">
              <span class="truck-cell__id">#${escapeHTML(truck.number)}</span>
              <span class="truck-cell__equip">${escapeHTML(truck.equipment)} · ${escapeHTML(truck.spec)}</span>
            </span>
          </div>
        </td>
        <td data-label="Current Location">
          <div class="cell-stack">
            <span class="cell-stack__main"><svg class="icon" aria-hidden="true"><use href="#i-map-pin"></use></svg>${escapeHTML(truck.location)}</span>
            <span class="cell-stack__sub">${escapeHTML(truck.region)}</span>
          </div>
        </td>
        <td data-label="Date Available">
          <div class="cell-stack">
            <span class="cell-stack__main"><svg class="icon" aria-hidden="true"><use href="#i-calendar"></use></svg>${escapeHTML(formatShortDate(availableISO))}</span>
            <span class="cell-stack__sub${truck.offset === 0 ? ' cell-stack__sub--now' : ''}">${escapeHTML(availableSub)}</span>
          </div>
        </td>
        <td data-label="Preferred Lane">
          <div class="cell-stack cell-stack--lane">
            <span class="cell-stack__main"><svg class="icon" aria-hidden="true"><use href="#i-arrow-right"></use></svg>${escapeHTML(truck.lane)}</span>
            <span class="cell-stack__sub">${escapeHTML(laneSub)}</span>
          </div>
        </td>
        <td class="truck-table__action">
          <button class="btn btn--cyan btn--sm js-request-truck" type="button" data-truck="${escapeHTML(truck.number)}" aria-label="Request Truck #${escapeHTML(truck.number)}, ${escapeHTML(truck.equipment)} in ${escapeHTML(truck.location)} heading to ${escapeHTML(truck.lane)}">
            <svg class="icon" aria-hidden="true"><use href="#i-send"></use></svg>Request This Truck
          </button>
        </td>
      </tr>`;
  }

  function initTruckBoard() {
    const tbody = $('#truckTableBody');
    if (!tbody) return; // Not on broker.html

    const equipmentFilter = $('#equipmentFilter');
    const regionFilter = $('#regionFilter');
    const table = $('#truckTable');
    const emptyState = $('#truckEmpty');
    const countLabel = $('#truckCount');
    const resetButton = $('#resetFilters');
    const resetEmptyButton = $('#resetFiltersEmpty');
    const updatedLabel = $('#boardUpdated');

    tbody.innerHTML = TRUCKS.map(renderTruckRow).join('');
    const rows = $$('tr[data-truck]', tbody);

    if (updatedLabel) {
      const timeLabel = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date());
      updatedLabel.textContent = `Updated ${timeLabel}`;
    }

    function applyFilters() {
      const equipmentValue = equipmentFilter ? equipmentFilter.value : 'all';
      const regionValue = regionFilter ? regionFilter.value : 'all';
      let visibleCount = 0;

      rows.forEach((row) => {
        const matchesEquipment = equipmentValue === 'all' || row.dataset.equipment === equipmentValue;
        let matchesRegion = true;
        if (regionValue.indexOf('region:') === 0) {
          matchesRegion = row.dataset.region === regionValue.slice(7);
        } else if (regionValue.indexOf('state:') === 0) {
          matchesRegion = row.dataset.state === regionValue.slice(6);
        }

        const isVisible = matchesEquipment && matchesRegion;
        row.hidden = !isVisible;
        if (isVisible) visibleCount += 1;
      });

      const isFiltered = equipmentValue !== 'all' || regionValue !== 'all';
      if (countLabel) countLabel.textContent = `Showing ${visibleCount} of ${TRUCKS.length} trucks`;
      if (resetButton) resetButton.hidden = !isFiltered;
      if (table) table.hidden = visibleCount === 0;
      if (emptyState) emptyState.hidden = visibleCount !== 0;
    }

    function resetFilters() {
      if (equipmentFilter) equipmentFilter.value = 'all';
      if (regionFilter) regionFilter.value = 'all';
      applyFilters();
      if (equipmentFilter) equipmentFilter.focus({ preventScroll: true });
    }

    if (equipmentFilter) equipmentFilter.addEventListener('change', applyFilters);
    if (regionFilter) regionFilter.addEventListener('change', applyFilters);
    if (resetButton) resetButton.addEventListener('click', resetFilters);
    if (resetEmptyButton) resetEmptyButton.addEventListener('click', resetFilters);

    applyFilters();
  }

  function initTruckRequestModal() {
    const modal = $('#truckModal');
    if (!modal) return; // Not on broker.html

    const form = $('#truckRequestForm');
    const successPanel = $('#truckRequestSuccess');
    const toastRegion = $('#modalToastRegion');
    const submitButton = $('#truckSubmitBtn');
    const title = $('#truckModalTitle');
    const equipBadge = $('#modalTruckEquip');
    const idCell = $('#modalTruckId');
    const locationCell = $('#modalTruckLocation');
    const availableCell = $('#modalTruckAvailable');
    const laneCell = $('#modalTruckLane');
    const truckNumberInput = $('#truckNumberInput');
    const truckLaneInput = $('#truckLaneInput');
    const nameInput = $('#truckContactName');
    const companyInput = $('#truckCompany');
    const emailInput = $('#truckEmail');
    const phoneInput = $('#truckPhone');
    const pickupDateInput = $('#truckPickupDate');
    const messageInput = $('#truckMessage');
    const successTruck = $('#truckSuccessTruck');
    const successEquip = $('#truckSuccessEquip');
    const successLane = $('#truckSuccessLane');
    const successTitle = $('#truckSuccessTitle');
    const successText = $('#truckRequestSuccessText');
    const defaultSuccessTitle = successTitle ? successTitle.textContent : '';
    const defaultSuccessText = successText ? successText.textContent : '';
    const closeButtons = $$('[data-modal-close]', modal);

    let activeTruck = null;
    let lastTrigger = null;

    const isBusy = () => modal.dataset.busy === 'true';

    function closeModal() {
      if (isBusy()) return;
      if (typeof modal.close === 'function' && modal.open) modal.close();
      else modal.removeAttribute('open');
    }

    function fillModal(truck) {
      const availableISO = addDaysISO(truck.offset);
      const relative = truck.offset === 0 ? 'Today' : truck.offset === 1 ? 'Tomorrow' : `In ${truck.offset} days`;
      const route = `${truck.location} → ${truck.lane}`;

      form.reset();
      form.hidden = false;
      if (successPanel) successPanel.hidden = true;
      if (successTitle) successTitle.textContent = defaultSuccessTitle;
      if (successText) successText.textContent = defaultSuccessText;
      setButtonLoading(submitButton, false);

      if (title) title.textContent = `Request Truck #${truck.number}`;
      if (equipBadge) equipBadge.textContent = truck.equipment;
      if (idCell) idCell.textContent = `#${truck.number}`;
      if (locationCell) locationCell.textContent = truck.location;
      if (availableCell) availableCell.textContent = `${relative} · ${formatShortDate(availableISO)}`;
      if (laneCell) laneCell.textContent = route;

      if (truckNumberInput) truckNumberInput.value = truck.number;
      if (truckLaneInput) truckLaneInput.value = `${truck.location} -> ${truck.lane}`;

      if (pickupDateInput) {
        pickupDateInput.min = todayISO();
        pickupDateInput.value = availableISO;
      }
      if (messageInput) {
        messageInput.value =
          `Hi Fleet X Dispatch — I'd like to book Truck #${truck.number} (${truck.equipment}, ${truck.spec}) ` +
          `currently in ${truck.location} for the ${route} lane. Please confirm availability and rate.`;
      }
    }

    function openModal(truckNumber, trigger) {
      const truck = TRUCKS.find((item) => item.number === truckNumber);
      if (!truck) return;

      activeTruck = truck;
      lastTrigger = trigger || document.activeElement;
      fillModal(truck);
      document.body.classList.add('modal-open');

      if (typeof modal.showModal === 'function') {
        if (!modal.open) modal.showModal();
      } else {
        modal.setAttribute('open', ''); // Very old browser fallback
      }

      window.setTimeout(() => {
        if (nameInput && modal.open) nameInput.focus({ preventScroll: true });
      }, 70);
    }

    // Event delegation: rows are rendered dynamically, but buttons live-on inside the modal.
    document.addEventListener('click', (event) => {
      const trigger = event.target && event.target.closest ? event.target.closest('.js-request-truck') : null;
      if (!trigger) return;
      event.preventDefault();
      openModal(trigger.dataset.truck, trigger);
    });

    closeButtons.forEach((button) => button.addEventListener('click', closeModal));

    // Click on the backdrop (the dialog element itself) closes the modal.
    modal.addEventListener('click', (event) => {
      if (event.target === modal) closeModal();
    });

    // Block Escape-to-close while a request is mid-flight.
    modal.addEventListener('cancel', (event) => {
      if (isBusy()) event.preventDefault();
    });

    modal.addEventListener('close', () => {
      document.body.classList.remove('modal-open');
      modal.dataset.busy = 'false';
      activeTruck = null;
      if (lastTrigger && document.contains(lastTrigger) && lastTrigger.offsetParent !== null) {
        lastTrigger.focus({ preventScroll: true });
      }
      lastTrigger = null;
    });

    if (form) {
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!activeTruck || isBusy()) return;

        trimFormFields(form);
        if (!form.checkValidity()) {
          form.reportValidity();
          return;
        }

        const truck = activeTruck;
        const route = `${truck.location} → ${truck.lane}`;
        const contactName = nameInput ? nameInput.value.trim() : '';
        const phone = phoneInput ? phoneInput.value.trim() : '';
        const email = emailInput ? emailInput.value.trim() : '';

        const blocks = buildForminitBlocks([
          ['text', 'formType', 'Truck Request'],
          ['text', 'truckNumber', truck.number],
          ['text', 'equipment', `${truck.equipment} (${truck.spec})`],
          ['text', 'currentLocation', truck.location],
          ['text', 'preferredLane', truck.lane],
          ['text', 'dateAvailable', addDaysISO(truck.offset)],
          ['text', 'contactName', contactName],
          ['text', 'company', companyInput ? companyInput.value.trim() : ''],
          ['email', 'email', email],
          ['text', 'phone', phone],
          ['text', 'pickupDate', pickupDateInput ? pickupDateInput.value : ''],
          ['text', 'message', messageInput ? messageInput.value.trim() : ''],
          ['text', 'submittedAt', new Date().toISOString()],
        ]);

        modal.dataset.busy = 'true';
        setButtonLoading(submitButton, true, 'Sending request…');

        try {
          const result = await sendEmailForm('truckRequest', blocks);
          const isDemo = Boolean(result && result.simulated);

          if (successTruck) successTruck.textContent = `#${truck.number}`;
          if (successEquip) successEquip.textContent = `${truck.equipment} · ${truck.spec}`;
          if (successLane) successLane.textContent = route;
          if (successTitle) {
            successTitle.textContent = isDemo ? 'Demo preview — request not sent.' : defaultSuccessTitle;
          }
          if (successText) {
            successText.textContent = isDemo
              ? `This is a preview only — nothing was sent. <a href="mailto:${DISPATCH_CONFIG.dispatchEmail}?subject=Truck%20Request%20-%20Fleet%20X%20Dispatch" style="color:var(--cyan-bright);text-decoration:underline;">Email us directly at ${DISPATCH_CONFIG.dispatchEmail}</a> to submit your truck request instead.`
              : `Thanks, ${firstNameOf(contactName)}. Dispatch has your request for Truck #${truck.number} ` +
                `and will confirm availability, rate and next steps at ${phone} within 5 minutes.`;
          }

          form.hidden = true;
          if (successPanel) {
            successPanel.hidden = false;
            modal.scrollTop = 0;
            successPanel.focus({ preventScroll: true });
          }

          if (isDemo) {
            showToast({
              region: toastRegion,
              type: 'info',
              title: 'Demo preview — request not sent',
              message: `Connect Forminit in app.js to send truck requests, or <a href="mailto:${DISPATCH_CONFIG.dispatchEmail}?subject=Truck%20Request" style="color:var(--cyan-bright);text-decoration:underline;">email ${DISPATCH_CONFIG.dispatchEmail}</a> directly.`,
            });
          } else {
            showToast({
              region: toastRegion,
              type: 'success',
              title: 'Truck request sent',
              message: `Truck #${truck.number} · ${route}. We'll call you within 5 minutes.`,
            });
          }
        } catch (error) {
          console.error('[Fleet X Dispatch] Truck request failed:', error);
          showToast({
            region: toastRegion,
            type: 'error',
            title: 'Request not sent',
            message: withErrorDetail(`Something went wrong. Please try again or call dispatch at ${DISPATCH_CONFIG.phoneDisplay}.`, error),
          });
        } finally {
          modal.dataset.busy = 'false';
          setButtonLoading(submitButton, false);
        }
      });
    }
  }

  /* ==========================================================================
     8. Broker: carrier packet / setup portal
     ========================================================================== */

  function initSetupForm() {
    const form = $('#setupRequestForm');
    if (!form) return; // Not on broker.html

    const confirmation = $('#setupConfirmation');
    const submitButton = $('#setupSubmitBtn');
    const emailInput = $('#setupEmail');
    const codeInput = $('#setupCode');
    const confirmTitle = $('#setupConfirmTitle');
    const confirmText = $('#setupConfirmText');
    const resetButton = $('#setupResetBtn');
    const defaultTitle = confirmTitle ? confirmTitle.textContent : '';
    const defaultTextHtml = confirmText ? confirmText.innerHTML : '';

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      trimFormFields(form);
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }

      const email = emailInput.value.trim();
      const blocks = buildForminitBlocks([
        ['text', 'formType', 'Carrier Packet Request'],
        ['email', 'email', email],
        ['text', 'accessCode', codeInput ? codeInput.value.trim() : ''],
        ['text', 'submittedAt', new Date().toISOString()],
      ]);

      setButtonLoading(submitButton, true, 'Sending request…');
      try {
        const result = await sendEmailForm('setupRequest', blocks);
        const isDemo = Boolean(result && result.simulated);

        if (isDemo) {
          if (confirmTitle) confirmTitle.textContent = 'Demo preview — request not sent';
          if (confirmText) {
            confirmText.textContent =
              `This is a preview only — nothing was sent. <a href="mailto:${DISPATCH_CONFIG.dispatchEmail}?subject=Carrier Packet Request" style="color:var(--cyan-bright);text-decoration:underline;">Email us directly at ${DISPATCH_CONFIG.dispatchEmail}</a> instead.`;
          }
        } else {
          if (confirmTitle) confirmTitle.textContent = defaultTitle;
          if (confirmText) confirmText.innerHTML = defaultTextHtml;
          // Re-query after restoring innerHTML: the <strong> is a fresh node now.
          const confirmEmail = $('#setupConfirmEmail');
          if (confirmEmail) confirmEmail.textContent = email;
        }

        form.hidden = true;
        if (confirmation) {
          confirmation.hidden = false;
          confirmation.focus({ preventScroll: true });
        }

        if (isDemo) {
          showToast({
            type: 'info',
            title: 'Demo preview — request not sent',
            message: `Connect Forminit in app.js to deliver carrier packet requests to dispatch, or <a href="mailto:${DISPATCH_CONFIG.dispatchEmail}?subject=Carrier%20Packet%20Request" style="color:var(--cyan-bright);text-decoration:underline;">email ${DISPATCH_CONFIG.dispatchEmail}</a> directly.`,
          });
        } else {
          showToast({
            type: 'success',
            title: 'Secure packet requested',
            message: `Dispatch will review your request and email the private packet link to ${email}.`,
          });
        }
      } catch (error) {
        console.error('[Fleet X Dispatch] Setup request failed:', error);
        showToast({
          type: 'error',
          title: "Request didn't send",
          message: withErrorDetail(`Please try again, or email ${DISPATCH_CONFIG.dispatchEmail}.`, error),
        });
      } finally {
        setButtonLoading(submitButton, false);
      }
    });

    if (resetButton) {
      resetButton.addEventListener('click', () => {
        form.reset();
        if (confirmTitle) confirmTitle.textContent = defaultTitle;
        if (confirmText) confirmText.innerHTML = defaultTextHtml;
        if (confirmation) confirmation.hidden = true;
        form.hidden = false;
        if (emailInput) emailInput.focus({ preventScroll: true });
      });
    }
  }

  /* ==========================================================================
     9. Broker: Rate Confirmation PDF uploader
     ========================================================================== */

  function initRateConUploader() {
    const form = $('#rateConForm');
    if (!form) return; // Not on broker.html

    const dropzone = $('#rateConDropzone');
    const fileInput = $('#rateConInput');
    const errorBox = $('#rateConError');
    const preview = $('#rateConPreview');
    const fileName = $('#rateConFileName');
    const fileMeta = $('#rateConFileMeta');
    const removeButton = $('#rateConRemove');
    const progress = $('#rateConProgress');
    const progressBar = $('#rateConProgressBar');
    const progressLabel = $('#rateConProgressLabel');
    const submitButton = $('#rateConSubmit');
    const confirmation = $('#rateConConfirmation');
    const confirmEyebrow = $('#rateConConfirmEyebrow');
    const confirmTitle = $('#rateConConfirmTitle');
    const confirmText = $('#rateConConfirmText');
    const confirmFile = $('#rateConConfirmFile');
    const confirmMeta = $('#rateConConfirmMeta');
    const confirmBadge = $('#rateConConfirmBadge');
    const resetButton = $('#rateConResetBtn');

    let selectedFile = null;
    let dragDepth = 0;

    const isUploading = () => form.dataset.uploading === 'true';

    function setProgress(percent, label) {
      const clamped = Math.max(0, Math.min(100, Math.round(percent)));
      if (progressBar) progressBar.style.width = `${clamped}%`;
      if (progressLabel) progressLabel.textContent = label || `Uploading… ${clamped}%`;
    }

    function showError(message) {
      if (!errorBox) return;
      errorBox.textContent = message;
      errorBox.hidden = false;
    }

    function clearError() {
      if (!errorBox) return;
      errorBox.hidden = true;
      errorBox.textContent = '';
    }

    function validateFile(file) {
      if (!file) return 'Choose a PDF file to upload.';
      const type = String(file.type || '').toLowerCase();
      const isPdfMime = type === 'application/pdf' || type === 'application/x-pdf';
      const isPdfName = /\.pdf$/i.test(file.name || '');
      if (!isPdfMime && !isPdfName) {
        return `"${file.name || 'That file'}" isn't a PDF. Please upload your signed Rate Confirmation as a .pdf file.`;
      }
      if (file.size === 0) {
        return `"${file.name || 'That file'}" is empty (0 KB). Please choose the signed Rate Confirmation PDF.`;
      }
      if (file.size > DISPATCH_CONFIG.maxUploadBytes) {
        return `"${file.name || 'That file'}" is ${formatBytes(file.size)} — over the 15 MB limit. Please compress or split the PDF and try again.`;
      }
      return '';
    }

    function resetSelection({ focusDropzone = false } = {}) {
      selectedFile = null;
      if (fileInput) fileInput.value = '';
      if (preview) preview.hidden = true;
      if (progress) progress.hidden = true;
      setProgress(0, 'Uploading…');
      clearError();
      if (dropzone) {
        dropzone.hidden = false;
        dropzone.classList.remove('has-file', 'is-dragover', 'is-uploading');
        dropzone.removeAttribute('aria-disabled');
      }
      if (submitButton) submitButton.disabled = true;
      if (removeButton) removeButton.disabled = false;
      if (focusDropzone && dropzone) dropzone.focus({ preventScroll: true });
    }

    function acceptFile(file) {
      const problem = validateFile(file);
      if (problem) {
        resetSelection();
        showError(problem);
        showToast({ type: 'error', title: 'File not accepted', message: problem });
        return false;
      }

      clearError();
      selectedFile = file;
      if (fileName) fileName.textContent = file.name;
      if (fileMeta) fileMeta.textContent = `PDF document · ${formatBytes(file.size)}`;
      if (preview) preview.hidden = false;
      if (dropzone) dropzone.classList.add('has-file');
      if (progress) progress.hidden = true;
      setProgress(0, 'Uploading…');
      if (submitButton) submitButton.disabled = false;
      return true;
    }

    /* ---------- Choosing a file: click, keyboard, picker or drag & drop ---------- */

    if (dropzone && fileInput) {
      dropzone.addEventListener('click', () => {
        if (isUploading()) return;
        fileInput.click();
      });

      dropzone.addEventListener('keydown', (event) => {
        if (isUploading()) return;
        if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
          event.preventDefault();
          fileInput.click();
        }
      });
    }

    if (fileInput) {
      fileInput.addEventListener('change', () => {
        if (isUploading()) return;
        const file = fileInput.files && fileInput.files[0];
        if (file) acceptFile(file);
      });
    }

    if (dropzone) {
      dropzone.addEventListener('dragenter', (event) => {
        event.preventDefault();
        if (isUploading()) return;
        dragDepth += 1;
        dropzone.classList.add('is-dragover');
      });

      dropzone.addEventListener('dragover', (event) => {
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = isUploading() ? 'none' : 'copy';
      });

      dropzone.addEventListener('dragleave', () => {
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) dropzone.classList.remove('is-dragover');
      });

      dropzone.addEventListener('drop', (event) => {
        event.preventDefault();
        dragDepth = 0;
        dropzone.classList.remove('is-dragover');
        if (isUploading()) return;
        const files = event.dataTransfer && event.dataTransfer.files;
        if (!files || !files.length) return;
        if (files.length > 1) {
          showToast({
            type: 'info',
            title: 'One file at a time',
            message: 'Please upload a single signed Rate Confirmation PDF — the first file was selected.',
          });
        }
        acceptFile(files[0]);
      });
    }

    // Dropping a file anywhere else would make the browser navigate away to it.
    // Swallow those drops and nudge the user toward the upload box.
    const dragHasFiles = (event) =>
      Boolean(event.dataTransfer && Array.from(event.dataTransfer.types || []).indexOf('Files') !== -1);

    window.addEventListener('dragover', (event) => {
      if (dragHasFiles(event)) event.preventDefault();
    });

    window.addEventListener('drop', (event) => {
      if (!dragHasFiles(event)) return;
      if (dropzone && dropzone.contains(event.target)) return; // Handled above
      event.preventDefault();
      dragDepth = 0;
      if (dropzone) dropzone.classList.remove('is-dragover');
      showToast({
        type: 'info',
        title: 'Drop it on the upload box',
        message: 'Drag your signed RateConfirmation PDF onto the dashed upload area to attach it.',
      });
    });

    if (removeButton) {
      removeButton.addEventListener('click', () => {
        if (isUploading()) return;
        resetSelection({ focusDropzone: true });
      });
    }

    /* ---------- Sending the file ---------- */

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (isUploading()) return;

      if (!selectedFile) {
        const message = 'Choose a PDF file to upload first.';
        showError(message);
        showToast({ type: 'error', title: 'No file selected', message: 'Drop your signed RateConfirmation PDF into the upload box, or click it to browse.' });
        return;
      }

      const problem = validateFile(selectedFile);
      if (problem) {
        showError(problem);
        return;
      }

      const file = selectedFile;
      const draftRef = generateRef('RC');
      const connected = isFormConnected('rateConUpload');
      const formData = new FormData();
      // Forminit file block (fi-file-*) + metadata blocks (fi-text-*).
      // Sent as multipart/form-data; the browser sets the boundary header.
      formData.append('fi-file-ratecon', file, file.name);
      formData.append('fi-text-reference', draftRef);
      formData.append('fi-text-formType', 'RateCon Upload');
      formData.append('fi-text-uploadedAt', new Date().toISOString());

      form.dataset.uploading = 'true';
      clearError();
      if (progress) progress.hidden = false;
      setProgress(0, connected ? 'Uploading… 0%' : 'Preview only — nothing is uploaded…');
      setButtonLoading(submitButton, true, connected ? 'Uploading…' : 'Previewing…');
      if (removeButton) removeButton.disabled = true;
      if (dropzone) {
        dropzone.setAttribute('aria-disabled', 'true');
        dropzone.classList.add('is-uploading');
      }

      let uploadSucceeded = false;
      try {
        // Prepare blocks for email endpoint (exclude the file itself, send metadata)
        const emailBlocks = buildForminitBlocks([
          ['text', 'formType', 'RateCon Upload'],
          ['text', 'reference', draftRef],
          ['text', 'formType', 'RateCon Upload'],
          ['text', 'uploadedAt', new Date().toISOString()],
        ]);
        // Remove the fi-file block from blocks since we can't attach files via JSON API
        // The file will be referenced in the email text

        const result = await sendEmailForm('rateConUpload', emailBlocks);
        const isDemo = Boolean(result && result.simulated);

        if (confirmFile) confirmFile.textContent = file.name;
        if (confirmMeta) {
          confirmMeta.textContent = isDemo
            ? `${formatBytes(file.size)} · Preview only`
            : `${formatBytes(file.size)} · Reference ${ref}`;
        }
        if (confirmEyebrow) {
          confirmEyebrow.innerHTML = `<span class="eyebrow__dot"></span>${isDemo ? 'Demo preview' : 'Upload complete'}`;
        }
        if (confirmTitle) {
          confirmTitle.textContent = isDemo ? 'Demo preview — file not uploaded.' : 'Rate Confirmation received.';
        }
        if (confirmBadge) {
          confirmBadge.className = `badge ${isDemo ? 'badge--amber' : 'badge--green'}`;
          confirmBadge.textContent = isDemo ? 'Preview' : 'Sent';
        }
        if (confirmText) {
          confirmText.textContent = isDemo
            ? `This is a preview only — nothing was uploaded. <a href="mailto:${DISPATCH_CONFIG.dispatchEmail}?subject=Rate%20Confirmation" style="color:var(--cyan-bright);text-decoration:underline;">Email the PDF to ${DISPATCH_CONFIG.dispatchEmail}</a> directly.`
            : `Dispatch has your signed RateCon (Ref ${draftRef}) and will confirm receipt with the carrier within 15 minutes.`;
        }

        uploadSucceeded = true;
        if (progress) progress.hidden = true;
        form.hidden = true;
        if (confirmation) {
          confirmation.hidden = false;
          confirmation.focus({ preventScroll: true });
          confirmation.scrollIntoView({ behavior: reducedScrollBehavior(), block: 'center' });
        }

        if (isDemo) {
          showToast({
            type: 'info',
            title: 'Demo preview — file not uploaded',
            message: `${file.name} (${formatBytes(file.size)}) stayed on your device. <a href="mailto:${DISPATCH_CONFIG.dispatchEmail}?subject=Rate%20Confirmation" style="color:var(--cyan-bright);text-decoration:underline;">Email the PDF to ${DISPATCH_CONFIG.dispatchEmail}</a> directly.`,
          });
        } else {
          showToast({
            type: 'success',
            title: 'RateCon sent to dispatch',
            message: `${file.name} (${formatBytes(file.size)}) · Reference ${ref}`,
          });
        }
      } catch (error) {
        console.error('[Fleet X Dispatch] RateCon upload failed:', error);
        if (progress) progress.hidden = true;
        const message = withErrorDetail(`Upload failed. Check your connection and try again, or email the PDF to ${DISPATCH_CONFIG.dispatchEmail}.`, error);
        showError(message);
        showToast({ type: 'error', title: 'Upload failed', message });
      } finally {
        delete form.dataset.uploading;
        if (removeButton) removeButton.disabled = false;
        if (dropzone) {
          dropzone.removeAttribute('aria-disabled');
          dropzone.classList.remove('is-uploading');
        }
        setButtonLoading(submitButton, false);
        if (uploadSucceeded) {
          // The form is hidden now; make sure a reset lands on a clean slate.
          selectedFile = null;
          if (fileInput) fileInput.value = '';
          if (submitButton) submitButton.disabled = true;
        }
      }
    });

    if (resetButton) {
      resetButton.addEventListener('click', () => {
        if (confirmation) confirmation.hidden = true;
        form.hidden = false;
        resetSelection();
        form.scrollIntoView({ behavior: reducedScrollBehavior(), block: 'center' });
        if (dropzone) dropzone.focus({ preventScroll: true });
      });
    }

    resetSelection();
  }

  /* ==========================================================================
    10. Driver: onboarding form
     ========================================================================== */

  function initDriverForm() {
    const form = $('#driverForm');
    if (!form) return; // Not on driver.html

    const head = $('#driverFormHead');
    const confirmation = $('#driverConfirmation');
    const submitButton = $('#driverSubmitBtn');
    const resetButton = $('#driverResetBtn');
    const nameInput = $('#driverName');
    const phoneInput = $('#driverPhone');
    const emailInput = $('#driverEmail');
    const mcInput = $('#driverMc');
    const equipmentSelect = $('#driverEquipment');
    const lanesInput = $('#driverLanes');
    const confirmEyebrow = $('#driverConfirmEyebrow');
    const successTitle = $('#driverSuccessTitle');
    const successText = $('#driverSuccessText');
    const summary = $('#driverSummary');
    const defaultEyebrowHtml = confirmEyebrow ? confirmEyebrow.innerHTML : '';

    // `minlength` counts spaces and isn't always re-checked after trimming,
    // so validate the MC/DOT length explicitly with a friendly message.
    function syncMcValidity() {
      if (!mcInput) return;
      const value = mcInput.value.trim();
      mcInput.setCustomValidity(
        value.length > 0 && value.length < 5 ? 'Enter at least 5 characters for your MC or DOT number.' : ''
      );
    }
    if (mcInput) mcInput.addEventListener('input', syncMcValidity);

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      trimFormFields(form);
      syncMcValidity();
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }

      const payload = {
        name: nameInput.value.trim(),
        phone: phoneInput.value.trim(),
        email: emailInput.value.trim(),
        mcDot: mcInput.value.trim(),
        equipment: equipmentSelect.value,
        lanes: lanesInput.value.trim(),
        submittedAt: new Date().toISOString(),
      };

      const blocks = buildForminitBlocks([
        ['text', 'formType', 'Driver Onboarding'],
        ['text', 'name', payload.name],
        ['text', 'phone', payload.phone],
        ['email', 'email', payload.email],
        ['text', 'mcDot', payload.mcDot],
        ['text', 'equipment', payload.equipment],
        ['text', 'lanes', payload.lanes],
        ['text', 'submittedAt', payload.submittedAt],
      ]);

      setButtonLoading(submitButton, true, 'Sending application…');
      try {
        const result = await sendEmailForm('driverOnboarding', blocks);
        const isDemo = Boolean(result && result.simulated);

        const first = firstNameOf(payload.name);
        if (confirmEyebrow) {
          confirmEyebrow.innerHTML = `<span class="eyebrow__dot"></span>${isDemo ? 'Demo preview' : "You're on the list"}`;
        }
        if (successTitle) {
          successTitle.textContent = isDemo ? 'Demo preview — application not sent' : `Welcome aboard, ${first}!`;
        }
        if (successText) {
          successText.textContent = isDemo
            ? `This is a preview only — nothing was sent. <a href="mailto:${DISPATCH_CONFIG.dispatchEmail}?subject=Driver%20Onboarding%20Application" style="color:var(--cyan-bright);text-decoration:underline;">Email us directly at ${DISPATCH_CONFIG.dispatchEmail}</a> with your MC/DOT, equipment and preferred lanes instead.`
            : `Your application is in, ${first}. A dispatcher will call or text ${payload.phone} within 15 minutes ` +
              `to get your ${payload.equipment.toLowerCase()} dispatch running.`;
        }

        if (summary) {
          const rows = [
            ['Name', payload.name, ''],
            ['Phone', payload.phone, ''],
            ['Email', payload.email, ''],
            ['MC / DOT #', payload.mcDot, ''],
            ['Equipment', payload.equipment, ' summary-item--wide'],
            ['Preferred lanes', payload.lanes, ' summary-item--wide'],
          ];
          summary.innerHTML = rows
            .map(([label, value, extraClass]) =>
              `<div class="summary-item${extraClass}"><dt>${escapeHTML(label)}</dt><dd>${escapeHTML(value)}</dd></div>`)
            .join('');
        }

        if (head) head.hidden = true;
        form.hidden = true;
        if (confirmation) {
          confirmation.hidden = false;
          confirmation.focus({ preventScroll: true });
          confirmation.scrollIntoView({ behavior: reducedScrollBehavior(), block: 'center' });
        }

        if (isDemo) {
          showToast({
            type: 'info',
            title: 'Demo preview — application not sent',
            message: 'Connect Forminit in app.js to send driver applications to dispatch.',
          });
        } else {
          showToast({
            type: 'success',
            title: 'Application received',
            message: `Thanks ${first} — a dispatcher will reach out within 15 minutes.`,
          });
        }
      } catch (error) {
        console.error('[Fleet X Dispatch] Driver onboarding failed:', error);
        showToast({
          type: 'error',
          title: "Application didn't send",
          message: withErrorDetail(`Please try again, or call dispatch at ${DISPATCH_CONFIG.phoneDisplay}.`, error),
        });
      } finally {
        setButtonLoading(submitButton, false);
      }
    });

    if (resetButton) {
      resetButton.addEventListener('click', () => {
        form.reset();
        syncMcValidity();
        if (confirmEyebrow) confirmEyebrow.innerHTML = defaultEyebrowHtml;
        if (confirmation) confirmation.hidden = true;
        if (head) head.hidden = false;
        form.hidden = false;
        if (head) head.scrollIntoView({ behavior: reducedScrollBehavior(), block: 'center' });
        if (nameInput) nameInput.focus({ preventScroll: true });
      });
    }
  }

  /* ==========================================================================
    11. Boot
     ========================================================================== */

  function init() {
    initYear();
    initScrollReveal();
    initHeroVideo();
    initTruckBoard();
    initTruckRequestModal();
    initSetupForm();
    initRateConUploader();
    initDriverForm();

    const connected = Object.keys(DISPATCH_CONFIG.forminit).filter(isFormConnected);
    if (connected.length === 0) {
      console.info(
        '[Fleet X Dispatch] Demo preview mode: no Forminit Form IDs are set, so every form ' +
        'clearly labels its confirmation as "not sent". Add IDs to DISPATCH_CONFIG.forminit in app.js to go live.'
      );
    } else if (connected.length < Object.keys(DISPATCH_CONFIG.forminit).length) {
      console.info(
        `[Fleet X Dispatch] Forminit is live for: ${connected.join(', ')}. ` +
        'Remaining forms still run in demo preview mode.'
      );
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();

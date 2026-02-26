/**
 * Annotator Tool v0.2 — Full build (Steps 1–12)
 * Single-file IIFE. Reads window.AnnotatorConfig on load.
 */
(function () {
  'use strict';

  // ═══════════════════════════════════════════════════════════════════════════
  // CONFIG
  // ═══════════════════════════════════════════════════════════════════════════
  var CFG = window.AnnotatorConfig;
  if (!CFG) { console.warn('[Annotator] No AnnotatorConfig found. Skipping.'); return; }

  var sitePassword    = CFG.sitePassword;
  var adminPassword   = CFG.adminPassword;
  var projectId       = CFG.projectId;
  var supabaseUrl     = CFG.supabaseUrl;
  var supabaseAnonKey = CFG.supabaseAnonKey;

  var LS_AUTH  = 'annotator_auth_'  + projectId;
  var LS_ADMIN = 'annotator_admin_' + projectId;
  var LS_NAME  = 'annotator_name';
  var LS_SEEN  = 'annotator_seen_'  + projectId;

  // ═══════════════════════════════════════════════════════════════════════════
  // STATE
  // ═══════════════════════════════════════════════════════════════════════════
  var sb              = null;
  var isAdmin         = false;
  var annotationMode  = false;
  var siteWrapper     = null;
  var clickOverlay    = null;
  var currentModal    = null;
  var activeInputCard = null;
  var highlightEl     = null;
  var pinData         = [];      // [{comment, targetEl}]
  var allComments     = [];      // all comments for the project
  var allReplies      = [];      // all replies for the project
  var seenIds         = new Set();
  var filters         = { live: true, resolved: true, archived: false };
  var sortMode        = 'date';  // 'date' | 'unread'
  var realtimeChannel = null;

  // Drag state
  var dragStartX  = 0;
  var dragStartY  = 0;
  var isDragging  = false;
  var mouseIsDown = false;
  var dragRectEl  = null;

  // ═══════════════════════════════════════════════════════════════════════════
  // UTILITIES
  // ═══════════════════════════════════════════════════════════════════════════
  function css(el, styles) { Object.assign(el.style, styles); }
  function removeById(id) { var e = document.getElementById(id); if (e) e.remove(); }

  function relativeTime(dateStr) {
    var diff = Date.now() - new Date(dateStr).getTime();
    var m = Math.floor(diff / 60000);
    if (m < 1)  return 'just now';
    if (m < 60) return m + 'm ago';
    var h = Math.floor(m / 60);
    if (h < 24) return h + 'h ago';
    return Math.floor(h / 24) + 'd ago';
  }

  function truncate(str, len) {
    if (!str) return '';
    return str.length > len ? str.slice(0, len) + '\u2026' : str;
  }

  function adminBadge() {
    var b = document.createElement('span');
    b.textContent = 'Admin';
    css(b, { background: '#7c3aed', color: '#fff', fontSize: '10px', fontWeight: '700',
             padding: '1px 6px', borderRadius: '4px', letterSpacing: '0.03em', flexShrink: '0' });
    return b;
  }

  function divider() {
    var hr = document.createElement('hr');
    css(hr, { border: 'none', borderTop: '1px solid #f3f4f6', margin: '12px 0' });
    return hr;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // CSS SELECTOR GENERATOR
  // ═══════════════════════════════════════════════════════════════════════════
  function getSelectorPath(target) {
    var parts = [];
    var node  = target;
    while (node && node.tagName && node !== document.body) {
      if (node.id) { parts.unshift('#' + node.id); break; }
      var tag = node.tagName.toLowerCase();
      var par = node.parentElement;
      if (par) {
        var idx = Array.from(par.children).indexOf(node) + 1;
        parts.unshift(tag + ':nth-child(' + idx + ')');
      } else { parts.unshift(tag); }
      node = node.parentElement;
    }
    return parts.join(' > ');
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // BASE STYLES
  // ═══════════════════════════════════════════════════════════════════════════
  function injectBaseStyles() {
    if (document.getElementById('__ann-styles')) return;
    var s = document.createElement('style');
    s.id  = '__ann-styles';
    s.textContent =
      '@keyframes __ann-shake{0%,100%{transform:translateX(0)}20%{transform:translateX(-8px)}' +
      '40%{transform:translateX(8px)}60%{transform:translateX(-5px)}80%{transform:translateX(5px)}}' +
      '.__ann-shake{animation:__ann-shake 0.4s ease}' +
      '.__ann-pin svg{display:block;pointer-events:none}' +
      '.__ann-shelf-card:hover{box-shadow:0 2px 10px rgba(0,0,0,0.09)!important}';
    document.head.appendChild(s);
  }

  function shake(el) {
    el.classList.remove('__ann-shake');
    void el.offsetWidth;
    el.classList.add('__ann-shake');
    setTimeout(function () { el.classList.remove('__ann-shake'); }, 500);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SUPABASE LOADER
  // ═══════════════════════════════════════════════════════════════════════════
  function initSupabase(cb) {
    if (window.supabase && window.supabase.createClient) {
      sb = window.supabase.createClient(supabaseUrl, supabaseAnonKey);
      return cb();
    }
    var script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js';
    script.onload  = function () { sb = window.supabase.createClient(supabaseUrl, supabaseAnonKey); cb(); };
    script.onerror = function () { console.error('[Annotator] Failed to load Supabase SDK.'); };
    document.head.appendChild(script);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // AUTH + SEEN TRACKING
  // ═══════════════════════════════════════════════════════════════════════════
  function isAuthed()  { return localStorage.getItem(LS_AUTH)  === 'true'; }
  function setAuth()   { localStorage.setItem(LS_AUTH, 'true'); }
  function loadAdmin() { isAdmin = localStorage.getItem(LS_ADMIN) === 'true'; }
  function setAdmin()  { localStorage.setItem(LS_ADMIN, 'true'); isAdmin = true; }

  function loadSeenIds() {
    try { seenIds = new Set(JSON.parse(localStorage.getItem(LS_SEEN) || '[]')); }
    catch(e) { seenIds = new Set(); }
  }
  function markSeen(id) {
    seenIds.add(id);
    try { localStorage.setItem(LS_SEEN, JSON.stringify(Array.from(seenIds))); } catch(e) {}
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PASSWORD SCREEN
  // ═══════════════════════════════════════════════════════════════════════════
  function showPasswordScreen() {
    var overlay = document.createElement('div');
    overlay.id  = '__ann-pw-overlay';
    css(overlay, {
      position: 'fixed', top: '0', left: '0', width: '100%', height: '100%',
      background: 'rgba(0,0,0,0.87)', zIndex: '2147483647',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
    });

    var card = document.createElement('div');
    css(card, {
      background: '#fff', borderRadius: '14px', padding: '40px 36px', width: '340px',
      boxShadow: '0 24px 64px rgba(0,0,0,0.55)', display: 'flex',
      flexDirection: 'column', gap: '12px', boxSizing: 'border-box',
    });

    function field(placeholder) {
      var inp = document.createElement('input');
      inp.type = 'password'; inp.placeholder = placeholder;
      css(inp, { border: '1.5px solid #ddd', borderRadius: '8px', padding: '10px 14px',
                 fontSize: '15px', outline: 'none', width: '100%', boxSizing: 'border-box',
                 transition: 'border-color 0.2s' });
      inp.addEventListener('focus', function () { inp.style.borderColor = '#3B82F6'; });
      inp.addEventListener('blur',  function () { inp.style.borderColor = '#ddd'; });
      return inp;
    }

    function submitBtn(label, bg) {
      var btn = document.createElement('button');
      btn.textContent = label;
      css(btn, { background: bg, color: '#fff', border: 'none', borderRadius: '8px',
                 padding: '11px', fontSize: '15px', cursor: 'pointer', fontWeight: '600',
                 width: '100%', transition: 'filter 0.15s' });
      btn.addEventListener('mouseenter', function () { btn.style.filter = 'brightness(1.15)'; });
      btn.addEventListener('mouseleave', function () { btn.style.filter = ''; });
      return btn;
    }

    var lbl = document.createElement('p');
    lbl.textContent = 'This site is password protected';
    css(lbl, { margin: '0 0 6px', fontSize: '15px', color: '#222', fontWeight: '500', textAlign: 'center' });

    var pwInput  = field('Enter password');
    var enterBtn = submitBtn('Enter Site', '#111');
    var errMsg   = document.createElement('p');
    errMsg.textContent = 'Incorrect password';
    css(errMsg, { margin: '0', color: '#dc2626', fontSize: '13px', textAlign: 'center', display: 'none' });

    var adminToggle = document.createElement('button');
    adminToggle.textContent = 'Admin login';
    css(adminToggle, { background: 'none', border: 'none', color: '#aaa', fontSize: '12px',
                       cursor: 'pointer', textDecoration: 'underline', alignSelf: 'center', padding: '0' });

    var adminSection = document.createElement('div');
    css(adminSection, { display: 'none', flexDirection: 'column', gap: '10px' });
    var adminHr = document.createElement('hr');
    css(adminHr, { border: 'none', borderTop: '1px solid #e5e7eb', margin: '0' });

    var adminInput = field('Admin password');
    adminInput.addEventListener('focus', function () { adminInput.style.borderColor = '#7c3aed'; });
    adminInput.addEventListener('blur',  function () { adminInput.style.borderColor = '#ddd'; });
    var adminBtn = submitBtn('Login as Admin', '#7c3aed');
    var adminErr = document.createElement('p');
    adminErr.textContent = 'Incorrect admin password';
    css(adminErr, { margin: '0', color: '#dc2626', fontSize: '13px', textAlign: 'center', display: 'none' });

    adminSection.appendChild(adminHr);
    adminSection.appendChild(adminInput);
    adminSection.appendChild(adminBtn);
    adminSection.appendChild(adminErr);

    card.appendChild(lbl);
    card.appendChild(pwInput);
    card.appendChild(enterBtn);
    card.appendChild(errMsg);
    card.appendChild(adminToggle);
    card.appendChild(adminSection);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    pwInput.focus();

    function dismiss() {
      overlay.style.transition = 'opacity 0.3s ease';
      overlay.style.opacity    = '0';
      setTimeout(function () { overlay.remove(); afterAuth(); }, 320);
    }

    function tryAuth() {
      if (pwInput.value === sitePassword) { setAuth(); errMsg.style.display = 'none'; dismiss(); }
      else { errMsg.style.display = 'block'; shake(pwInput); pwInput.value = ''; }
    }
    function tryAdmin() {
      if (adminInput.value === adminPassword) { setAdmin(); setAuth(); adminErr.style.display = 'none'; dismiss(); }
      else { adminErr.style.display = 'block'; shake(adminInput); adminInput.value = ''; }
    }

    enterBtn.addEventListener('click', tryAuth);
    pwInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') tryAuth(); });
    adminToggle.addEventListener('click', function () {
      adminSection.style.display = 'flex'; adminToggle.style.display = 'none'; adminInput.focus();
    });
    adminBtn.addEventListener('click', tryAdmin);
    adminInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') tryAdmin(); });
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // AFTER AUTH
  // ═══════════════════════════════════════════════════════════════════════════
  function afterAuth() {
    loadAdmin();
    loadSeenIds();
    initSupabase(function () { createFAB(); });
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // FLOATING ACTION BUTTON
  // ═══════════════════════════════════════════════════════════════════════════
  function createFAB() {
    if (document.getElementById('__ann-fab')) return;
    var fab = document.createElement('button');
    fab.id    = '__ann-fab';
    fab.title = 'Give feedback';
    fab.innerHTML =
      '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" ' +
      'stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
    css(fab, {
      position: 'fixed', bottom: '32px', right: '32px', width: '52px', height: '52px',
      borderRadius: '50%', background: '#3B82F6', border: 'none', cursor: 'pointer',
      zIndex: '2147483646', display: 'flex', alignItems: 'center', justifyContent: 'center',
      boxShadow: '0 4px 18px rgba(59,130,246,0.45)', transition: 'transform 0.18s ease, background 0.2s ease',
    });
    fab.addEventListener('mouseenter', function () { fab.style.transform = 'scale(1.1)'; });
    fab.addEventListener('mouseleave', function () { fab.style.transform = 'scale(1)'; });
    fab.addEventListener('click', function () {
      if (annotationMode) exitAnnotationMode(); else enterAnnotationMode();
    });
    document.body.appendChild(fab);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SCALE
  // ═══════════════════════════════════════════════════════════════════════════
  function getScale() {
    var scaleX = (window.innerWidth  - 280) / window.innerWidth;
    var scaleY = (window.innerHeight -  48) / window.innerHeight;
    return Math.min(scaleX, scaleY);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // ANNOTATION MODE ENTER / EXIT
  // ═══════════════════════════════════════════════════════════════════════════
  function enterAnnotationMode() {
    annotationMode = true;
    var fab = document.getElementById('__ann-fab');
    if (fab) { fab.style.background = '#1f2937'; fab.title = 'Exit feedback mode'; }

    var savedScrollY = window.scrollY || window.pageYOffset || 0;

    createHeader();
    createShelf();
    wrapBody();
    applyScale();
    if (siteWrapper) siteWrapper.scrollTop = savedScrollY;
    createClickOverlay();
    loadData();
    initRealtime();

    window.addEventListener('resize', onResize);
    if (siteWrapper) siteWrapper.addEventListener('scroll', repositionPins);
  }

  function exitAnnotationMode() {
    annotationMode = false;
    var fab = document.getElementById('__ann-fab');
    if (fab) { fab.style.background = '#3B82F6'; fab.title = 'Give feedback'; }

    closeModal();
    closeInputCard();
    clearPins();
    teardownRealtime();

    removeById('__ann-header');
    removeById('__ann-shelf');
    removeById('__ann-click-overlay');
    if (dragRectEl) { dragRectEl.remove(); dragRectEl = null; }

    window.removeEventListener('mousemove', handleMouseMove);
    window.removeEventListener('mouseup',   handleMouseUp);
    window.removeEventListener('resize',    onResize);

    var savedScrollTop = siteWrapper ? siteWrapper.scrollTop : 0;
    unwrapBody();
    window.scrollTo(0, savedScrollTop);

    allComments = []; allReplies = [];
  }

  function onResize() { applyScale(); repositionPins(); }

  // ═══════════════════════════════════════════════════════════════════════════
  // HEADER BAR
  // ═══════════════════════════════════════════════════════════════════════════
  function createHeader() {
    removeById('__ann-header');
    var h = document.createElement('div');
    h.id  = '__ann-header';
    css(h, {
      position: 'fixed', top: '0', left: '0', right: '0', height: '48px',
      background: '#111827', color: '#fff', zIndex: '2147483645',
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '0 20px', fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
      boxSizing: 'border-box',
    });
    var title = document.createElement('span');
    title.textContent = 'Annotation Mode';
    css(title, { fontSize: '13px', fontWeight: '600', letterSpacing: '0.04em', textTransform: 'uppercase', opacity: '0.9' });
    var closeBtn = document.createElement('button');
    closeBtn.innerHTML = '&times;';
    css(closeBtn, { background: 'none', border: 'none', color: '#fff', fontSize: '26px',
                    cursor: 'pointer', lineHeight: '1', padding: '0 4px', opacity: '0.7', transition: 'opacity 0.15s' });
    closeBtn.addEventListener('mouseenter', function () { closeBtn.style.opacity = '1'; });
    closeBtn.addEventListener('mouseleave', function () { closeBtn.style.opacity = '0.7'; });
    closeBtn.addEventListener('click', exitAnnotationMode);
    h.appendChild(title); h.appendChild(closeBtn);
    document.body.appendChild(h);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SHELF PANEL
  // ═══════════════════════════════════════════════════════════════════════════
  var STATUS_COLORS = { live: '#3B82F6', resolved: '#16a34a', archived: '#9ca3af' };

  function createShelf() {
    removeById('__ann-shelf');
    var shelf = document.createElement('div');
    shelf.id  = '__ann-shelf';
    css(shelf, {
      position: 'fixed', top: '48px', right: '0', bottom: '0', width: '280px',
      background: '#f9fafb', borderLeft: '1px solid #e5e7eb', zIndex: '2147483644',
      fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
      display: 'flex', flexDirection: 'column', boxSizing: 'border-box',
    });

    // — Header row
    var topRow = document.createElement('div');
    css(topRow, { display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  padding: '14px 14px 10px', borderBottom: '1px solid #e5e7eb', flexShrink: '0' });
    var titleEl = document.createElement('span');
    titleEl.textContent = 'Comments';
    css(titleEl, { fontSize: '14px', fontWeight: '700', color: '#111' });

    var sortBtn = document.createElement('button');
    sortBtn.id = '__ann-sort-btn';
    css(sortBtn, { background: 'none', border: '1px solid #e5e7eb', borderRadius: '6px',
                   padding: '3px 8px', fontSize: '11px', cursor: 'pointer', color: '#6b7280',
                   fontFamily: 'inherit', transition: 'background 0.15s' });
    sortBtn.addEventListener('click', function () {
      sortMode = sortMode === 'date' ? 'unread' : 'date';
      sortBtn.textContent = 'Sort: ' + (sortMode === 'date' ? 'Date' : 'Unread');
      renderShelf();
    });
    sortBtn.textContent = 'Sort: Date';
    topRow.appendChild(titleEl); topRow.appendChild(sortBtn);

    // — Filter row
    var filterRow = document.createElement('div');
    css(filterRow, { display: 'flex', gap: '6px', padding: '8px 14px',
                     borderBottom: '1px solid #e5e7eb', flexShrink: '0' });

    ['live', 'resolved', 'archived'].forEach(function (s) {
      var btn = document.createElement('button');
      btn.id = '__ann-filter-' + s;
      btn.textContent = s.charAt(0).toUpperCase() + s.slice(1);
      btn.dataset.status = s;
      applyFilterBtnStyle(btn, s);
      btn.addEventListener('click', function () {
        filters[s] = !filters[s];
        applyFilterBtnStyle(btn, s);
        renderShelf();
      });
      filterRow.appendChild(btn);
    });

    // — Cards container
    var cards = document.createElement('div');
    cards.id  = '__ann-shelf-cards';
    css(cards, { flex: '1', overflowY: 'auto', padding: '10px' });

    shelf.appendChild(topRow);
    shelf.appendChild(filterRow);
    shelf.appendChild(cards);
    document.body.appendChild(shelf);
  }

  function applyFilterBtnStyle(btn, status) {
    var on = filters[status];
    var col = STATUS_COLORS[status] || '#9ca3af';
    css(btn, {
      border: '1px solid ' + (on ? col : '#e5e7eb'),
      background: on ? col + '18' : 'transparent',
      color: on ? col : '#9ca3af',
      borderRadius: '20px', padding: '3px 9px', fontSize: '11px',
      cursor: 'pointer', fontWeight: on ? '600' : '400',
      fontFamily: 'inherit', transition: 'all 0.15s',
    });
  }

  function renderShelf() {
    var container = document.getElementById('__ann-shelf-cards');
    if (!container) return;

    // Filter
    var visible = allComments.filter(function (c) { return filters[c.status]; });

    // Sort
    if (sortMode === 'unread') {
      visible.sort(function (a, b) {
        var au = !seenIds.has(a.id), bu = !seenIds.has(b.id);
        if (au && !bu) return -1;
        if (!au && bu) return 1;
        return new Date(b.created_at) - new Date(a.created_at);
      });
    } else {
      visible.sort(function (a, b) { return new Date(b.created_at) - new Date(a.created_at); });
    }

    container.innerHTML = '';

    if (visible.length === 0) {
      var msg = document.createElement('p');
      msg.textContent = allComments.length === 0
        ? 'No comments yet. Click any element to add one.'
        : 'No comments match the current filters.';
      css(msg, { color: '#9ca3af', fontSize: '13px', margin: '8px 0', lineHeight: '1.55' });
      container.appendChild(msg);
      return;
    }

    visible.forEach(function (comment) {
      var replies = allReplies.filter(function (r) { return r.comment_id === comment.id; });
      container.appendChild(renderShelfCard(comment, replies));
    });
  }

  function renderShelfCard(comment, replies) {
    var card = document.createElement('div');
    card.className = '__ann-shelf-card';
    card.dataset.commentId = comment.id;
    var col = STATUS_COLORS[comment.status] || '#9ca3af';
    css(card, {
      borderLeft: '3px solid ' + col, padding: '10px 10px 10px 12px',
      marginBottom: '6px', background: '#fff', borderRadius: '0 8px 8px 0',
      cursor: 'pointer', transition: 'box-shadow 0.15s', boxSizing: 'border-box',
    });

    // Name row
    var nameRow = document.createElement('div');
    css(nameRow, { display: 'flex', alignItems: 'center', gap: '5px', marginBottom: '3px', flexWrap: 'wrap' });
    var nameEl = document.createElement('span');
    nameEl.textContent = comment.commenter_name;
    css(nameEl, { fontWeight: '600', fontSize: '13px', color: '#111' });
    nameRow.appendChild(nameEl);
    if (comment.is_admin) nameRow.appendChild(adminBadge());

    // Unread dot
    if (!seenIds.has(comment.id)) {
      var dot = document.createElement('span');
      css(dot, { width: '6px', height: '6px', borderRadius: '50%', background: '#3B82F6',
                 display: 'inline-block', marginLeft: 'auto', flexShrink: '0' });
      nameRow.appendChild(dot);
    }

    // Page path
    var pathEl = document.createElement('div');
    pathEl.textContent = truncate(comment.page_path, 32);
    css(pathEl, { fontSize: '11px', color: '#9ca3af', marginBottom: '4px' });

    // Text
    var textEl = document.createElement('div');
    textEl.textContent = truncate(comment.text || '(no text)', 80);
    css(textEl, { fontSize: '13px', color: '#374151', marginBottom: '6px', lineHeight: '1.45' });

    // Footer: time + reply count
    var foot = document.createElement('div');
    css(foot, { display: 'flex', alignItems: 'center', justifyContent: 'space-between' });
    var timeEl = document.createElement('span');
    timeEl.textContent = relativeTime(comment.created_at);
    css(timeEl, { fontSize: '11px', color: '#d1d5db' });
    foot.appendChild(timeEl);
    var rc = document.createElement('span');
    rc.id = '__ann-rc-' + comment.id;
    if (replies.length > 0) rc.textContent = replies.length + (replies.length === 1 ? ' reply' : ' replies');
    css(rc, { fontSize: '11px', color: '#6b7280' });
    foot.appendChild(rc);

    card.appendChild(nameRow); card.appendChild(pathEl);
    card.appendChild(textEl);  card.appendChild(foot);

    card.addEventListener('click', function () { onShelfCardClick(comment); });
    return card;
  }

  function onShelfCardClick(comment) {
    closeInputCard();
    var targetEl = null;
    if (comment.page_path === window.location.pathname) {
      if (comment.region_selectors && comment.region_selectors.length) {
        // region comment — modal centers; highlight via union rect handled in showModal
      } else if (comment.selector_path) {
        try { targetEl = document.querySelector(comment.selector_path); } catch(e) {}
      }
    }
    showModal(comment, targetEl);
    if (targetEl) scrollToElement(targetEl);
  }

  function scrollToElement(el) {
    if (!siteWrapper || !el) return;
    var scale = getScale();
    var rect  = el.getBoundingClientRect();
    // Target: put the element roughly 1/3 from the top of the annotation viewport
    var targetScreenY = 48 + (window.innerHeight - 48) * 0.33;
    var delta = (rect.top - targetScreenY) / scale;
    siteWrapper.scrollTop = Math.max(0, siteWrapper.scrollTop + delta);
    repositionPins();
  }

  function updateShelfReplyCount(commentId) {
    var count = allReplies.filter(function (r) { return r.comment_id === commentId; }).length;
    var el = document.getElementById('__ann-rc-' + commentId);
    if (el) el.textContent = count > 0 ? count + (count === 1 ? ' reply' : ' replies') : '';
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // BODY WRAPPING
  // ═══════════════════════════════════════════════════════════════════════════
  function wrapBody() {
    if (document.getElementById('__ann-site-wrapper')) return;
    var wrapper = document.createElement('div');
    wrapper.id  = '__ann-site-wrapper';
    var kids = Array.from(document.body.children).filter(function (c) {
      return !c.id.startsWith('__ann-');
    });
    kids.forEach(function (k) { wrapper.appendChild(k); });
    css(wrapper, {
      position: 'fixed', top: '48px', left: '0', width: '100vw',
      height: 'calc(100vh - 48px)', transformOrigin: 'top left',
      overflowX: 'hidden', overflowY: 'auto', zIndex: '1',
    });
    document.body.prepend(wrapper);
    siteWrapper = wrapper;
  }

  function unwrapBody() {
    var wrapper = document.getElementById('__ann-site-wrapper');
    if (!wrapper) return;
    Array.from(wrapper.children).forEach(function (c) { document.body.appendChild(c); });
    wrapper.remove();
    siteWrapper = null;
  }

  function applyScale() {
    if (!siteWrapper) return;
    siteWrapper.style.transform = 'scale(' + getScale() + ')';
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // CLICK OVERLAY + DRAG HANDLING
  // ═══════════════════════════════════════════════════════════════════════════
  function createClickOverlay() {
    removeById('__ann-click-overlay');
    var ov = document.createElement('div');
    ov.id  = '__ann-click-overlay';
    css(ov, {
      position: 'fixed', top: '48px', left: '0', right: '280px', bottom: '0',
      zIndex: '2147483640', cursor: 'crosshair',
    });
    ov.addEventListener('mousedown', handleMouseDown);
    ov.addEventListener('wheel', function(e) {
      if (siteWrapper) {
        siteWrapper.scrollTop += e.deltaY;
        repositionPins();
      }
      e.preventDefault();
    }, { passive: false });
    document.body.appendChild(ov);
    clickOverlay = ov;

    // Persistent drag rect (hidden until drag starts)
    dragRectEl = document.createElement('div');
    dragRectEl.id = '__ann-drag-rect';
    css(dragRectEl, {
      position: 'fixed', border: '2px dashed #3B82F6', background: 'rgba(59,130,246,0.07)',
      pointerEvents: 'none', zIndex: '2147483641', display: 'none', boxSizing: 'border-box',
    });
    document.body.appendChild(dragRectEl);
  }

  function handleMouseDown(e) {
    if (e.button !== 0) return;
    mouseIsDown = true; isDragging = false;
    dragStartX = e.clientX; dragStartY = e.clientY;
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup',   handleMouseUp);
  }

  function handleMouseMove(e) {
    if (!mouseIsDown) return;
    var dx = e.clientX - dragStartX, dy = e.clientY - dragStartY;
    if (!isDragging && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) isDragging = true;
    if (isDragging && dragRectEl) {
      var l = Math.min(dragStartX, e.clientX), t = Math.min(dragStartY, e.clientY);
      css(dragRectEl, {
        display: 'block', left: l + 'px', top: t + 'px',
        width: Math.abs(dx) + 'px', height: Math.abs(dy) + 'px',
      });
    }
  }

  function handleMouseUp(e) {
    window.removeEventListener('mousemove', handleMouseMove);
    window.removeEventListener('mouseup',   handleMouseUp);
    if (!mouseIsDown) return;
    mouseIsDown = false;
    if (isDragging) {
      isDragging = false;
      if (dragRectEl) dragRectEl.style.display = 'none';
      processRegion(dragStartX, dragStartY, e.clientX, e.clientY);
    } else {
      handleAnnotationClick(e);
    }
  }

  function handleAnnotationClick(e) {
    closeModal(); closeInputCard();
    clickOverlay.style.pointerEvents = 'none';
    var target = document.elementFromPoint(e.clientX, e.clientY);
    clickOverlay.style.pointerEvents = '';
    if (!target || target === siteWrapper) return;
    if (target === document.body || target === document.documentElement) return;
    if (target.id && target.id.startsWith('__ann-')) return;

    clearHighlight();
    highlightEl = target;
    target.style.outline = '2px dashed #3B82F6';
    target.style.outlineOffset = '2px';

    var selector = getSelectorPath(target);
    var rect     = target.getBoundingClientRect();
    var offsetX  = rect.width  > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))  : 0.5;
    var offsetY  = rect.height > 0 ? Math.max(0, Math.min(1, (e.clientY - rect.top)  / rect.height)) : 0.5;
    showInputCard(e.clientX, e.clientY, selector, offsetX, offsetY, target, null);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // DRAG REGION PROCESSING
  // ═══════════════════════════════════════════════════════════════════════════
  function processRegion(x1, y1, x2, y2) {
    var left = Math.min(x1, x2), top = Math.min(y1, y2);
    var right = Math.max(x1, x2), bottom = Math.max(y1, y2);
    if (right - left < 8 || bottom - top < 8) return;

    closeModal(); closeInputCard(); clearHighlight();

    // Show a persistent region highlight
    var hlEl = document.createElement('div');
    hlEl.id = '__ann-region-hl';
    css(hlEl, {
      position: 'fixed', left: left + 'px', top: top + 'px',
      width: (right - left) + 'px', height: (bottom - top) + 'px',
      border: '2px dashed #3B82F6', background: 'rgba(59,130,246,0.05)',
      pointerEvents: 'none', zIndex: '2147483641', boxSizing: 'border-box',
    });
    document.body.appendChild(hlEl);

    // Collect intersecting elements
    var regionSelectors = collectRegionSelectors(left, top, right, bottom);
    var primarySelector = regionSelectors[0] || '';
    var fallbackX = left / window.innerWidth;
    var fallbackY = top  / window.innerHeight;

    showInputCard(left + (right - left) / 2, top - 10, primarySelector,
                  fallbackX, fallbackY, null,
                  { regionSelectors: regionSelectors, fallbackX: fallbackX, fallbackY: fallbackY, hlEl: hlEl });
  }

  function collectRegionSelectors(left, top, right, bottom) {
    var results = [], seen = new Set();
    function walk(el) {
      if (!el || el.nodeType !== 1) return;
      if (el.id && el.id.startsWith('__ann-')) return;
      var r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) { Array.from(el.children).forEach(walk); return; }
      var hits = !(r.right < left || r.left > right || r.bottom < top || r.top > bottom);
      if (hits) {
        var sel = getSelectorPath(el);
        if (sel && !seen.has(sel)) { seen.add(sel); results.push(sel); }
      }
      Array.from(el.children).forEach(walk);
    }
    if (siteWrapper) Array.from(siteWrapper.children).forEach(walk);
    return results;
  }

  function getUnionRect(selectors) {
    if (!selectors || !selectors.length) return null;
    var rects = [];
    selectors.forEach(function (sel) {
      try { var el = document.querySelector(sel); if (el) rects.push(el.getBoundingClientRect()); } catch(e) {}
    });
    if (!rects.length) return null;
    return {
      left:   Math.min.apply(null, rects.map(function(r){return r.left;})),
      top:    Math.min.apply(null, rects.map(function(r){return r.top;})),
      right:  Math.max.apply(null, rects.map(function(r){return r.right;})),
      bottom: Math.max.apply(null, rects.map(function(r){return r.bottom;})),
    };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // COMMENT INPUT CARD
  // ═══════════════════════════════════════════════════════════════════════════
  function showInputCard(x, y, selector, offsetX, offsetY, targetEl, regionData) {
    var card = document.createElement('div');
    card.id  = '__ann-input-card';
    var cardW = 264, cardH = 160, margin = 14;
    var left = x + margin, top = y - 20;
    if (left + cardW > window.innerWidth - 280) left = x - cardW - margin;
    if (left < 8) left = 8;
    if (top + cardH > window.innerHeight - 8) top = window.innerHeight - cardH - 8;
    if (top < 56) top = 56;
    css(card, {
      position: 'fixed', left: left + 'px', top: top + 'px', width: cardW + 'px',
      background: '#fff', borderRadius: '10px', boxShadow: '0 4px 24px rgba(0,0,0,0.16)',
      padding: '14px', zIndex: '2147483646',
      fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
      display: 'flex', flexDirection: 'column', gap: '8px', boxSizing: 'border-box',
    });

    function inputStyle(inp) {
      css(inp, { border: '1px solid #e5e7eb', borderRadius: '6px', padding: '7px 10px',
                 fontSize: '13px', outline: 'none', width: '100%', boxSizing: 'border-box',
                 transition: 'border-color 0.15s', fontFamily: 'inherit' });
      inp.addEventListener('focus', function () { inp.style.borderColor = '#3B82F6'; });
      inp.addEventListener('blur',  function () { inp.style.borderColor = '#e5e7eb'; });
    }

    var nameInput = document.createElement('input');
    nameInput.type = 'text'; nameInput.placeholder = 'Your name';
    nameInput.value = localStorage.getItem(LS_NAME) || '';
    inputStyle(nameInput);

    var textarea = document.createElement('textarea');
    textarea.placeholder = 'Add a comment\u2026'; textarea.rows = 3;
    inputStyle(textarea);
    css(textarea, { resize: 'none' });

    var cancelBtn = document.createElement('button');
    cancelBtn.textContent = 'Cancel';
    css(cancelBtn, { background: 'none', border: 'none', color: '#9ca3af', fontSize: '12px',
                     cursor: 'pointer', padding: '2px 0',
                     transition: 'color 0.15s', fontFamily: 'inherit' });
    cancelBtn.addEventListener('mouseenter', function () { cancelBtn.style.color = '#374151'; });
    cancelBtn.addEventListener('mouseleave', function () { cancelBtn.style.color = '#9ca3af'; });
    cancelBtn.addEventListener('click', closeInputCard);

    var postBtn = document.createElement('button');
    postBtn.textContent = 'Post';
    postBtn.disabled = true;
    css(postBtn, {
      background: '#3B82F6', color: '#fff', border: 'none', borderRadius: '6px',
      padding: '7px 16px', fontSize: '13px', fontWeight: '600', cursor: 'default',
      transition: 'background 0.15s, opacity 0.15s',
      fontFamily: 'inherit', opacity: '0.45',
    });
    postBtn.addEventListener('mouseenter', function () { if (!postBtn.disabled) postBtn.style.background = '#2563eb'; });
    postBtn.addEventListener('mouseleave', function () { postBtn.style.background = '#3B82F6'; });

    var bottomRow = document.createElement('div');
    css(bottomRow, { display: 'flex', justifyContent: 'space-between', alignItems: 'center' });
    bottomRow.appendChild(cancelBtn);
    bottomRow.appendChild(postBtn);

    card.appendChild(nameInput); card.appendChild(textarea); card.appendChild(bottomRow);
    document.body.appendChild(card);
    activeInputCard = card;
    textarea.focus();

    textarea.addEventListener('input', function () {
      var hasText = textarea.value.trim().length > 0;
      postBtn.disabled = !hasText;
      postBtn.style.opacity = hasText ? '1' : '0.45';
      postBtn.style.cursor  = hasText ? 'pointer' : 'default';
    });

    function submitComment() {
      var text = textarea.value.trim();
      if (!text) return;
      postBtn.disabled = true;
      postBtn.style.opacity = '0.45';
      var name = nameInput.value.trim() || 'Anonymous';
      localStorage.setItem(LS_NAME, name);

      var row = {
        project_id: projectId, page_path: window.location.pathname,
        commenter_name: name, is_admin: isAdmin,
        text: text, status: 'live',
        selector_path: selector, element_offset_x: offsetX, element_offset_y: offsetY,
        region_selectors: regionData ? regionData.regionSelectors : null,
      };

      sb.from('comments').insert([row]).select().single().then(function (res) {
        if (res.error) {
          console.error('[Annotator] Insert error:', res.error);
          postBtn.disabled = false; postBtn.style.opacity = '1'; postBtn.style.cursor = 'pointer';
          return;
        }
        var c = res.data;
        if (!allComments.find(function(x){return x.id===c.id;})) {
          allComments.unshift(c);
          renderShelf();
          if (c.page_path === window.location.pathname) {
            pinData.push({ comment: c, targetEl: targetEl });
            createPinEl(c, targetEl);
            clusterPins();
          }
        }
        if (regionData && regionData.hlEl) regionData.hlEl.remove();
        closeInputCard();
      });
    }

    postBtn.addEventListener('click', submitComment);
    textarea.addEventListener('keydown', function (e) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); submitComment(); }
    });
  }

  function closeInputCard() {
    if (activeInputCard) { activeInputCard.remove(); activeInputCard = null; }
    removeById('__ann-region-hl');
    clearHighlight();
  }

  function clearHighlight() {
    if (highlightEl) {
      highlightEl.style.outline = ''; highlightEl.style.outlineOffset = '';
      highlightEl = null;
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PINS
  // ═══════════════════════════════════════════════════════════════════════════
  function getPinPos(comment, targetEl) {
    if (comment.region_selectors && comment.region_selectors.length) {
      var ur = getUnionRect(comment.region_selectors);
      if (ur) return { x: ur.left, y: ur.top };
      return { x: comment.element_offset_x * window.innerWidth,
               y: comment.element_offset_y * window.innerHeight };
    }
    if (targetEl) {
      var r = targetEl.getBoundingClientRect();
      return { x: r.left + r.width * comment.element_offset_x,
               y: r.top  + r.height * comment.element_offset_y };
    }
    return null;
  }

  function createPinEl(comment, targetEl) {
    removeById('__ann-pin-' + comment.id);
    var pos = getPinPos(comment, targetEl);
    if (!pos) return;

    var color = comment.status === 'resolved' ? 'rgba(34,197,94,0.85)' : '#3B82F6';
    var pin = document.createElement('div');
    pin.id = '__ann-pin-' + comment.id;
    pin.className = '__ann-pin';
    pin.title = comment.commenter_name + ': ' + truncate(comment.text, 50);
    pin.innerHTML =
      '<svg width="26" height="32" viewBox="0 0 26 32" fill="' + color +
      '" xmlns="http://www.w3.org/2000/svg">' +
      '<path d="M13 0C5.82 0 0 5.82 0 13c0 9.1 13 19.5 13 19.5S26 22.1 26 13C26 5.82 20.18 0 13 0z"/>' +
      '<circle cx="13" cy="12.5" r="5" fill="white"/></svg>';
    css(pin, {
      position: 'fixed', left: pos.x + 'px', top: pos.y + 'px',
      transform: 'translate(-13px, -30px)', zIndex: '2147483642',
      cursor: 'pointer', pointerEvents: 'auto', width: '26px', height: '32px',
      transition: 'transform 0.15s', filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.3))',
    });
    pin.addEventListener('mouseenter', function () { pin.style.transform = 'translate(-13px,-30px) scale(1.2)'; });
    pin.addEventListener('mouseleave', function () { pin.style.transform = 'translate(-13px,-30px) scale(1)'; });
    pin.addEventListener('click', function (e) {
      e.stopPropagation();
      closeInputCard();
      showModal(comment, targetEl);
    });
    document.body.appendChild(pin);
    return pin;
  }

  function repositionPins() {
    document.querySelectorAll('.__ann-cluster').forEach(function (el) { el.remove(); });
    document.querySelectorAll('.__ann-pin:not(.__ann-cluster)').forEach(function (el) { el.style.display = ''; });
    pinData.forEach(function (entry) { createPinEl(entry.comment, entry.targetEl); });
    clusterPins();
  }

  function clearPins() {
    document.querySelectorAll('.__ann-pin').forEach(function (p) { p.remove(); });
    pinData = [];
  }

  function loadData() {
    sb.from('comments').select('*').eq('project_id', projectId)
      .order('created_at', { ascending: false })
      .then(function (res) {
        if (res.error) { console.error('[Annotator] Load error:', res.error); return; }
        allComments = res.data || [];

        sb.from('replies').select('*').eq('project_id', projectId)
          .order('created_at', { ascending: true })
          .then(function (rres) {
            allReplies = rres.data || [];
            renderShelf();

            // Pins only for current page
            allComments.forEach(function (c) {
              if (!['live','resolved'].includes(c.status)) return;
              if (c.page_path !== window.location.pathname) return;
              var el = null;
              if (c.region_selectors && c.region_selectors.length) {
                pinData.push({ comment: c, targetEl: null });
                createPinEl(c, null);
              } else if (c.selector_path) {
                try { el = document.querySelector(c.selector_path); } catch(e) {}
                if (el) { pinData.push({ comment: c, targetEl: el }); createPinEl(c, el); }
              }
            });
            clusterPins();
          });
      });
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PIN CLUSTERING
  // ═══════════════════════════════════════════════════════════════════════════
  function clusterPins() {
    document.querySelectorAll('.__ann-cluster').forEach(function (el) { el.remove(); });
    var pins = Array.from(document.querySelectorAll('.__ann-pin:not(.__ann-cluster)'));
    pins.forEach(function (p) { p.style.display = ''; });
    if (pins.length < 2) return;

    var pts = pins.map(function (p) {
      var r = p.getBoundingClientRect();
      return { el: p, cx: r.left + r.width / 2, cy: r.top + r.height / 2,
               id: p.id.replace('__ann-pin-', '') };
    });

    var assigned = pts.map(function () { return false; });
    pts.forEach(function (a, i) {
      if (assigned[i]) return;
      var cluster = [i];
      pts.forEach(function (b, j) {
        if (j === i || assigned[j]) return;
        var d = Math.sqrt(Math.pow(a.cx - b.cx, 2) + Math.pow(a.cy - b.cy, 2));
        if (d < 24) { cluster.push(j); assigned[j] = true; }
      });
      if (cluster.length < 2) return;
      assigned[i] = true;

      var sumX = 0, sumY = 0, clusterComments = [];
      cluster.forEach(function (idx) {
        pts[idx].el.style.display = 'none';
        sumX += pts[idx].cx; sumY += pts[idx].cy;
        var c = allComments.find(function(c){return c.id===pts[idx].id;});
        if (c) clusterComments.push(c);
      });
      createClusterPin(sumX / cluster.length, sumY / cluster.length, clusterComments);
    });
  }

  function createClusterPin(cx, cy, comments) {
    var pin = document.createElement('div');
    pin.className = '__ann-pin __ann-cluster';
    pin.textContent = comments.length;
    css(pin, {
      position: 'fixed', left: cx + 'px', top: cy + 'px',
      transform: 'translate(-14px,-14px)', zIndex: '2147483643', cursor: 'pointer',
      pointerEvents: 'auto', width: '28px', height: '28px', borderRadius: '50%',
      background: '#3B82F6', border: '2.5px solid #fff', display: 'flex',
      alignItems: 'center', justifyContent: 'center', color: '#fff',
      fontSize: '12px', fontWeight: '700', fontFamily: '-apple-system,sans-serif',
      boxShadow: '0 2px 8px rgba(0,0,0,0.25)', transition: 'transform 0.15s',
    });
    pin.addEventListener('mouseenter', function(){pin.style.transform='translate(-14px,-14px) scale(1.2)';});
    pin.addEventListener('mouseleave', function(){pin.style.transform='translate(-14px,-14px) scale(1)';});
    pin.addEventListener('click', function (e) {
      e.stopPropagation(); closeInputCard(); showClusterModal(comments, cx, cy);
    });
    document.body.appendChild(pin);
  }

  function showClusterModal(comments, cx, cy) {
    closeModal();
    var modal = buildModalShell();
    modal.dataset.cluster = '1';

    var title = document.createElement('p');
    title.textContent = comments.length + ' overlapping comments';
    css(title, { margin: '0 0 12px', fontSize: '13px', fontWeight: '600', color: '#6b7280' });
    modal.appendChild(title);

    comments.forEach(function (c) {
      var row = document.createElement('div');
      css(row, { padding: '9px 10px', borderRadius: '8px', cursor: 'pointer',
                 marginBottom: '4px', background: '#f8fafc', transition: 'background 0.15s' });
      var nameRow = document.createElement('div');
      css(nameRow, { display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '3px' });
      var nm = document.createElement('span');
      nm.textContent = c.commenter_name;
      css(nm, { fontWeight: '600', fontSize: '13px', color: '#111' });
      nameRow.appendChild(nm);
      if (c.is_admin) nameRow.appendChild(adminBadge());
      var tm = document.createElement('span');
      tm.textContent = relativeTime(c.created_at);
      css(tm, { fontSize: '11px', color: '#d1d5db', marginLeft: 'auto' });
      nameRow.appendChild(tm);
      var txt = document.createElement('p');
      txt.textContent = truncate(c.text, 60);
      css(txt, { margin: '0', fontSize: '13px', color: '#374151', lineHeight: '1.45' });
      row.appendChild(nameRow); row.appendChild(txt);
      row.addEventListener('mouseenter', function(){row.style.background='#eff6ff';});
      row.addEventListener('mouseleave', function(){row.style.background='#f8fafc';});
      row.addEventListener('click', function () {
        var targetEl = null;
        if (c.selector_path && c.page_path === window.location.pathname) {
          try { targetEl = document.querySelector(c.selector_path); } catch(e) {}
        }
        showModal(c, targetEl);
      });
      modal.appendChild(row);
    });

    document.body.appendChild(modal);
    currentModal = modal;
    // Position near cluster pin
    var mw = 300, mh = comments.length * 70 + 60;
    var left = Math.min(cx + 16, window.innerWidth - 300 - 8);
    var top  = Math.max(56, Math.min(cy - mh / 2, window.innerHeight - mh - 8));
    modal.style.left = left + 'px'; modal.style.top = top + 'px';
    setTimeout(function(){ document.addEventListener('click', outsideModalClick); }, 60);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // COMMENT MODAL
  // ═══════════════════════════════════════════════════════════════════════════
  function buildModalShell() {
    var modal = document.createElement('div');
    modal.id = '__ann-modal';
    css(modal, {
      position: 'fixed', background: '#fff', borderRadius: '12px',
      boxShadow: '0 8px 40px rgba(0,0,0,0.22)', padding: '16px', width: '300px',
      zIndex: '2147483645', fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
      boxSizing: 'border-box', maxHeight: 'calc(100vh - 80px)', overflowY: 'auto',
    });
    return modal;
  }

  function showModal(comment, targetEl) {
    closeModal();
    markSeen(comment.id);

    // Refresh local comment reference (may have been updated)
    var fresh = allComments.find(function(c){return c.id===comment.id;}) || comment;

    // Highlight target
    if (targetEl) {
      clearHighlight();
      highlightEl = targetEl;
      var hlColor = fresh.status === 'resolved' ? '#16a34a' : '#3B82F6';
      targetEl.style.outline = '2px dashed ' + hlColor;
      targetEl.style.outlineOffset = '2px';
    }

    var modal = buildModalShell();
    modal.dataset.commentId = fresh.id;

    // — Header
    var headerRow = document.createElement('div');
    css(headerRow, { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '10px' });
    var meta = document.createElement('div');
    css(meta, { display: 'flex', flexDirection: 'column', gap: '3px', flex: '1', marginRight: '8px', minWidth: '0' });
    var nameRow = document.createElement('div');
    css(nameRow, { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' });
    var nameEl = document.createElement('span');
    nameEl.textContent = fresh.commenter_name;
    css(nameEl, { fontWeight: '600', fontSize: '14px', color: '#111' });
    nameRow.appendChild(nameEl);
    if (fresh.is_admin) nameRow.appendChild(adminBadge());
    var pathEl = document.createElement('span');
    pathEl.textContent = truncate(fresh.page_path, 36);
    css(pathEl, { fontSize: '12px', color: '#9ca3af', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
    var timeEl = document.createElement('span');
    timeEl.textContent = relativeTime(fresh.created_at);
    css(timeEl, { fontSize: '12px', color: '#d1d5db' });
    meta.appendChild(nameRow); meta.appendChild(pathEl); meta.appendChild(timeEl);

    var closeBtn = document.createElement('button');
    closeBtn.innerHTML = '&times;';
    css(closeBtn, { background: 'none', border: 'none', color: '#9ca3af', fontSize: '22px',
                    cursor: 'pointer', lineHeight: '1', padding: '0', flexShrink: '0', transition: 'color 0.15s' });
    closeBtn.addEventListener('mouseenter', function(){closeBtn.style.color='#374151';});
    closeBtn.addEventListener('mouseleave', function(){closeBtn.style.color='#9ca3af';});
    closeBtn.addEventListener('click', closeModal);
    headerRow.appendChild(meta); headerRow.appendChild(closeBtn);

    // — Status badge
    var sc = STATUS_COLORS[fresh.status] || '#9ca3af';
    var statusBadge = document.createElement('span');
    statusBadge.textContent = fresh.status.charAt(0).toUpperCase() + fresh.status.slice(1);
    css(statusBadge, {
      display: 'inline-block', fontSize: '11px', fontWeight: '600', padding: '2px 9px',
      borderRadius: '20px', marginBottom: '12px', background: sc + '18',
      color: sc, border: '1px solid ' + sc + '44',
    });

    // — Comment text
    var textEl = document.createElement('p');
    textEl.textContent = fresh.text || '(no text yet)';
    css(textEl, { margin: '0', fontSize: '14px', color: '#374151', lineHeight: '1.55' });

    modal.appendChild(headerRow);
    modal.appendChild(statusBadge);
    modal.appendChild(textEl);

    // — Replies
    buildRepliesSection(modal, fresh);

    // — Reply input (shown unless non-admin on archived)
    var showReplyInput = !(fresh.status === 'archived' && !isAdmin);
    if (showReplyInput) buildReplyInput(modal, fresh);

    // — Action buttons
    buildModalActions(modal, fresh);

    document.body.appendChild(modal);
    currentModal = modal;

    if (targetEl) positionModal(modal, targetEl);
    else centerModal(modal);

    setTimeout(function(){ document.addEventListener('click', outsideModalClick); }, 60);
  }

  function buildRepliesSection(modal, comment) {
    var replies = allReplies.filter(function(r){return r.comment_id === comment.id;});
    // Always create the section so appendReplyToModal can find it even when empty
    if (replies.length) modal.appendChild(divider());
    var section = document.createElement('div');
    section.id = '__ann-replies-' + comment.id;
    css(section, { display: 'flex', flexDirection: 'column', gap: '10px' });
    replies.forEach(function(r){ section.appendChild(renderReplyEl(r)); });
    modal.appendChild(section);
  }

  function renderReplyEl(reply) {
    var wrap = document.createElement('div');
    var meta = document.createElement('div');
    css(meta, { display: 'flex', alignItems: 'center', gap: '5px', marginBottom: '3px', flexWrap: 'wrap' });
    var nm = document.createElement('span');
    nm.textContent = reply.commenter_name;
    css(nm, { fontWeight: '600', fontSize: '13px', color: '#111' });
    meta.appendChild(nm);
    if (reply.is_admin) meta.appendChild(adminBadge());
    var tm = document.createElement('span');
    tm.textContent = relativeTime(reply.created_at);
    css(tm, { fontSize: '11px', color: '#d1d5db' });
    meta.appendChild(tm);
    var txt = document.createElement('p');
    txt.textContent = reply.text;
    css(txt, { margin: '0', fontSize: '13px', color: '#374151', lineHeight: '1.5' });
    wrap.appendChild(meta); wrap.appendChild(txt);
    return wrap;
  }

  function buildReplyInput(modal, comment) {
    modal.appendChild(divider());
    var section = document.createElement('div');
    css(section, { display: 'flex', flexDirection: 'column', gap: '6px' });

    function inpStyle(el, rows) {
      css(el, { border: '1px solid #e5e7eb', borderRadius: '6px', padding: '6px 9px',
                fontSize: '13px', outline: 'none', width: '100%', boxSizing: 'border-box',
                transition: 'border-color 0.15s', fontFamily: 'inherit' });
      el.addEventListener('focus', function(){el.style.borderColor='#3B82F6';});
      el.addEventListener('blur',  function(){el.style.borderColor='#e5e7eb';});
    }

    var nameInp = document.createElement('input');
    nameInp.type = 'text'; nameInp.placeholder = 'Your name';
    nameInp.value = localStorage.getItem(LS_NAME) || '';
    inpStyle(nameInp);

    var ta = document.createElement('textarea');
    ta.placeholder = 'Reply\u2026'; ta.rows = 2;
    inpStyle(ta); css(ta, { resize: 'none' });

    var postReplyBtn = document.createElement('button');
    postReplyBtn.textContent = 'Post reply';
    postReplyBtn.disabled = true;
    css(postReplyBtn, {
      background: '#3B82F6', color: '#fff', border: 'none', borderRadius: '6px',
      padding: '6px 14px', fontSize: '12px', fontWeight: '600', cursor: 'default',
      alignSelf: 'flex-end', transition: 'background 0.15s, opacity 0.15s',
      fontFamily: 'inherit', opacity: '0.45',
    });
    postReplyBtn.addEventListener('mouseenter', function () { if (!postReplyBtn.disabled) postReplyBtn.style.background = '#2563eb'; });
    postReplyBtn.addEventListener('mouseleave', function () { postReplyBtn.style.background = '#3B82F6'; });

    section.appendChild(nameInp); section.appendChild(ta); section.appendChild(postReplyBtn);
    modal.appendChild(section);

    ta.addEventListener('input', function () {
      var hasText = ta.value.trim().length > 0;
      postReplyBtn.disabled = !hasText;
      postReplyBtn.style.opacity = hasText ? '1' : '0.45';
      postReplyBtn.style.cursor  = hasText ? 'pointer' : 'default';
    });

    function submitReply() {
      var text = ta.value.trim();
      if (!text) return;
      postReplyBtn.disabled = true;
      postReplyBtn.style.opacity = '0.45';
      var name = nameInp.value.trim() || 'Anonymous';
      localStorage.setItem(LS_NAME, name);
      sb.from('replies').insert([{
        comment_id: comment.id, project_id: projectId,
        commenter_name: name, is_admin: isAdmin, text: text,
      }]).select().single().then(function (res) {
        if (res.error) {
          console.error('[Annotator] Reply error:', res.error);
          postReplyBtn.disabled = false; postReplyBtn.style.opacity = '1'; postReplyBtn.style.cursor = 'pointer';
          return;
        }
        var reply = res.data;
        if (!allReplies.find(function(r){return r.id===reply.id;})) {
          allReplies.push(reply);
          appendReplyToModal(reply);
          updateShelfReplyCount(reply.comment_id);
        }
        ta.value = '';
        postReplyBtn.disabled = true;
        postReplyBtn.style.opacity = '0.45';
        postReplyBtn.style.cursor = 'default';
        ta.focus();
      });
    }

    postReplyBtn.addEventListener('click', submitReply);
    ta.addEventListener('keydown', function (e) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); submitReply(); }
    });
  }

  function appendReplyToModal(reply) {
    if (!currentModal || currentModal.dataset.commentId !== reply.comment_id) return;
    var section = document.getElementById('__ann-replies-' + reply.comment_id);
    if (!section) return; // section is always created by buildRepliesSection
    // If this is the first reply the section is empty — inject divider before it
    if (section.children.length === 0) {
      section.parentNode.insertBefore(divider(), section);
    }
    section.appendChild(renderReplyEl(reply));
    // Re-clamp position if modal grew, then scroll so Post reply button stays visible
    clampModalTop();
    currentModal.scrollTop = currentModal.scrollHeight;
  }

  function buildModalActions(modal, comment) {
    var actions = [];
    if (isAdmin && comment.status === 'live') {
      actions.push({ label: 'Resolve', col: '#16a34a', newStatus: 'resolved' });
    }
    if (isAdmin && comment.status === 'resolved') {
      actions.push({ label: 'Archive', col: '#6b7280', newStatus: 'archived' });
      actions.push({ label: 'Re-open', col: '#2563eb', newStatus: 'live' });
    }
    if (isAdmin && comment.status === 'archived') {
      actions.push({ label: 'Re-open', col: '#2563eb', newStatus: 'live' });
    }
    if (!isAdmin && comment.status === 'resolved') {
      actions.push({ label: 'Re-open', col: '#2563eb', newStatus: 'live' });
    }
    if (!actions.length) return;

    modal.appendChild(divider());
    var row = document.createElement('div');
    css(row, { display: 'flex', gap: '8px' });
    actions.forEach(function (a) {
      var btn = document.createElement('button');
      btn.textContent = a.label;
      css(btn, {
        background: a.col, color: '#fff', border: 'none', borderRadius: '6px',
        padding: '7px 0', fontSize: '13px', fontWeight: '600', cursor: 'pointer',
        flex: '1', transition: 'filter 0.15s', fontFamily: 'inherit',
      });
      btn.addEventListener('mouseenter', function(){btn.style.filter='brightness(1.1)';});
      btn.addEventListener('mouseleave', function(){btn.style.filter='';});
      btn.addEventListener('click', function () { changeStatus(comment, a.newStatus); });
      row.appendChild(btn);
    });
    modal.appendChild(row);
  }

  function changeStatus(comment, newStatus) {
    sb.from('comments').update({ status: newStatus }).eq('id', comment.id).then(function (res) {
      if (res.error) { console.error('[Annotator] Status error:', res.error); return; }
      // Update local store
      var idx = allComments.findIndex(function(c){return c.id===comment.id;});
      if (idx >= 0) allComments[idx].status = newStatus;
      comment.status = newStatus;

      // Update or remove pin
      if (comment.page_path === window.location.pathname) {
        var entry = pinData.find(function(p){return p.comment.id===comment.id;});
        if (entry) {
          entry.comment.status = newStatus;
          if (newStatus === 'archived') {
            removeById('__ann-pin-' + comment.id);
            pinData = pinData.filter(function(p){return p.comment.id!==comment.id;});
          } else {
            createPinEl(entry.comment, entry.targetEl);
          }
          clusterPins();
        }
      }

      renderShelf();

      // Re-open modal with updated data
      var targetEl = null;
      if (comment.selector_path && comment.page_path === window.location.pathname) {
        try { targetEl = document.querySelector(comment.selector_path); } catch(e) {}
      }
      showModal(allComments[idx] || comment, targetEl);
    });
  }

  function positionModal(modal, targetEl) {
    var rect = targetEl.getBoundingClientRect();
    var mw = 300;
    var mh = modal.offsetHeight || 260; // use actual rendered height
    var left, top;
    if (rect.right + 16 + mw < window.innerWidth - 280) {
      left = rect.right + 16; top = rect.top;
    } else if (rect.left - 16 - mw > 0) {
      left = rect.left - 16 - mw; top = rect.top;
    } else if (rect.bottom + 16 + mh < window.innerHeight) {
      left = Math.max(8, rect.left); top = rect.bottom + 16;
    } else {
      left = Math.max(8, rect.left); top = Math.max(56, rect.top - mh - 16);
    }
    left = Math.max(8, Math.min(left, window.innerWidth - 280 - mw - 8));
    top  = Math.max(56, Math.min(top,  window.innerHeight - mh - 8));
    modal.style.left = left + 'px'; modal.style.top = top + 'px';
  }

  function clampModalTop() {
    if (!currentModal) return;
    var mh = currentModal.offsetHeight;
    var currentTop = parseFloat(currentModal.style.top) || 56;
    var maxTop = window.innerHeight - mh - 8;
    if (currentTop > maxTop) {
      currentModal.style.top = Math.max(56, maxTop) + 'px';
    }
  }

  function centerModal(modal) {
    modal.style.left = Math.max(8, (window.innerWidth - 280 - 300) / 2) + 'px';
    modal.style.top  = Math.max(56, (window.innerHeight - 300) / 2) + 'px';
  }

  function outsideModalClick(e) {
    if (!currentModal) return;
    var onPin = e.target.closest && e.target.closest('.__ann-pin');
    if (!currentModal.contains(e.target) && !onPin) closeModal();
  }

  function closeModal() {
    if (currentModal) { currentModal.remove(); currentModal = null; }
    document.removeEventListener('click', outsideModalClick);
    clearHighlight();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // REAL-TIME SUBSCRIPTIONS
  // ═══════════════════════════════════════════════════════════════════════════
  function initRealtime() {
    if (realtimeChannel) return;
    realtimeChannel = sb.channel('ann-rt-' + projectId)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'comments',
          filter: 'project_id=eq.' + projectId }, function (payload) {
        handleCommentInserted(payload.new);
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'comments',
          filter: 'project_id=eq.' + projectId }, function (payload) {
        handleCommentUpdated(payload.new);
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'replies',
          filter: 'project_id=eq.' + projectId }, function (payload) {
        handleReplyInserted(payload.new);
      })
      .subscribe(function (status) {
        if (status === 'SUBSCRIBED') console.log('[Annotator] Real-time connected.');
      });
  }

  function teardownRealtime() {
    if (realtimeChannel) { sb.removeChannel(realtimeChannel); realtimeChannel = null; }
  }

  function handleCommentInserted(comment) {
    if (allComments.find(function(c){return c.id===comment.id;})) return;
    allComments.unshift(comment);
    renderShelf();
    if (!['live','resolved'].includes(comment.status)) return;
    if (comment.page_path !== window.location.pathname) return;
    var targetEl = null;
    if (comment.region_selectors && comment.region_selectors.length) {
      pinData.push({ comment: comment, targetEl: null });
    } else if (comment.selector_path) {
      try { targetEl = document.querySelector(comment.selector_path); } catch(e) {}
      if (targetEl) pinData.push({ comment: comment, targetEl: targetEl });
    }
    if (targetEl || (comment.region_selectors && comment.region_selectors.length)) {
      createPinEl(comment, targetEl);
      clusterPins();
    }
  }

  function handleCommentUpdated(updated) {
    var idx = allComments.findIndex(function(c){return c.id===updated.id;});
    if (idx >= 0) allComments[idx] = updated;
    renderShelf();
    if (updated.page_path !== window.location.pathname) return;
    var entry = pinData.find(function(p){return p.comment.id===updated.id;});
    if (!entry) return;
    entry.comment = updated;
    if (updated.status === 'archived') {
      removeById('__ann-pin-' + updated.id);
      pinData = pinData.filter(function(p){return p.comment.id!==updated.id;});
    } else {
      createPinEl(updated, entry.targetEl);
    }
    clusterPins();
    // If the modal for this comment is open (from another user's action), refresh it
    if (currentModal && currentModal.dataset.commentId === updated.id && !currentModal.dataset.cluster) {
      showModal(updated, entry ? entry.targetEl : null);
    }
  }

  function handleReplyInserted(reply) {
    if (allReplies.find(function(r){return r.id===reply.id;})) return;
    allReplies.push(reply);
    updateShelfReplyCount(reply.comment_id);
    appendReplyToModal(reply);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // BOOTSTRAP
  // ═══════════════════════════════════════════════════════════════════════════
  function init() {
    injectBaseStyles();
    if (isAuthed()) { afterAuth(); }
    else { showPasswordScreen(); }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();

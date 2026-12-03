// Merchant terminal · pure helpers (Clean-up-Fuzz-1, 3 Dec 2026).
// No DOM, no network: fuzz-tested in supabase/functions/tests/merchant-tablet.fuzz.test.ts.
// Loaded as a plain script before merchant-tablet-logic.js; exposes globalThis.MT.
(function (g) {
  'use strict';

  const PIN_LENGTH = 4;

  // Text placed into innerHTML. Order names come from customers (create-order item_name)
  // and menu names from CSV uploads, so every one goes through this.
  function str(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'string') return v;
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    return '';            // objects, arrays, symbols: never rendered
  }

  function escHtml(v) {
    return str(v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // Ids placed inside onclick="f('…')": only UUID-like values pass, anything else is ''.
  function safeId(v) {
    const s = str(v);
    return /^[0-9a-zA-Z-]{1,64}$/.test(s) ? s : '';
  }

  // Logo URLs placed in src="…": https only, else null (wordmark shown instead).
  function safeHttpsUrl(v) {
    try {
      const u = new URL(str(v));
      return u.protocol === 'https:' ? u.href : null;
    } catch { return null; }
  }

  // PIN pad: next buffer after a key press. Digits only, at most PIN_LENGTH.
  function pinBufferNext(buffer, key) {
    const b = typeof buffer === 'string' ? buffer.replace(/\D/g, '').slice(0, PIN_LENGTH) : '';
    if (key === 'del') return b.slice(0, -1);
    if (key === 'clear') return '';
    if (typeof key === 'string' && /^\d$/.test(key) && b.length < PIN_LENGTH) return b + key;
    return b;
  }

  function isLightningAddressShape(v) {
    if (typeof v !== 'string') return false;
    const parts = v.trim().toLowerCase().split('@');
    if (parts.length !== 2) return false;
    const [user, domain] = parts;
    return /^[a-z0-9._+-]{1,64}$/.test(user) &&
      /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain) && domain.length <= 253;
  }

  function minutesAgo(isoString, now = Date.now()) {
    const t = typeof isoString === 'string' || typeof isoString === 'number' ? new Date(isoString).getTime() : NaN;
    if (!Number.isFinite(t)) return '—';
    const diff = Math.floor((now - t) / 60000);
    if (diff < 1) return 'just now';
    if (diff === 1) return '1 min ago';
    return diff + ' mins ago';
  }

  function priceText(v) {
    const n = typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v) : NaN;
    return Number.isFinite(n) && n >= 0 ? '£' + n.toFixed(2) : '£—';
  }

  function badgeClassForStatus(status) {
    if (status === 'ready')   return ['badge-ready',   'READY'];
    if (status === 'in_prep') return ['badge-inprep',  'IN PREP'];
    return                           ['badge-pending', 'PENDING'];
  }

  function groupByCategory(items) {
    const map = new Map();
    (Array.isArray(items) ? items : []).forEach(item => {
      const cat = (item && typeof item.category === 'string' && item.category) || 'Uncategorised';
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat).push(item);
    });
    return map;
  }

  // Inner HTML of one queue tile. Every value from the database is escaped.
  function orderTileHTML(order, now = Date.now()) {
    const o = order && typeof order === 'object' ? order : {};
    const id = safeId(o.id);
    const isReady = o.status === 'ready';
    const [badgeClass, badgeText] = badgeClassForStatus(o.status);
    const identifier = o.identifier || ('#' + str(o.id).slice(0, 6).toUpperCase());
    const itemName = o.item_name || o.product_name || o.item_summary || 'Order';
    const itemMods = o.modifiers || o.notes || '';
    return `
    <div class="order-tile-head">
      <div class="order-tile-identity">
        <span class="order-identifier">${escHtml(identifier)}</span>
        <span class="order-id-sep">·</span>
        <span class="order-item-text">${escHtml(itemName)}${itemMods ? ' · ' + escHtml(itemMods) : ''}</span>
      </div>
      <div class="order-status-badge ${badgeClass}">${badgeText}</div>
    </div>
    <div class="order-tile-time">${escHtml(minutesAgo(o.created_at, now))}</div>
    <div class="order-actions">
      ${isReady
        ? `<button class="btn-mark-ready already-ready" disabled>✓ READY FOR COLLECTION</button>
           <button class="btn-dismiss" onclick="dismissOrder('${id}')">DISMISS</button>`
        : `<button class="btn-mark-ready" onclick="markOrderReady('${id}', this)">✓ MARK READY</button>`
      }
    </div>
    <span class="tile-stamp-glyph" aria-hidden="true">✦</span>`;
  }

  g.MT = { PIN_LENGTH, escHtml, safeId, safeHttpsUrl, pinBufferNext, isLightningAddressShape,
           minutesAgo, priceText, badgeClassForStatus, groupByCategory, orderTileHTML };
})(globalThis);

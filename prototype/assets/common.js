/* ==========================================================================
   LIBERTY OS Prototype — Shared Utilities, SVG Icons & Cross-Tab Sync Bridge
   - Native <dialog> light-dismiss fallback & returnValue reset (MWG)
   - Native <input type="checkbox" switch> progressive enhancement (MWG)
   - IME-safe Enter-to-submit helper (isComposing || keyCode === 229)
   - Shared localStorage bridge between Admin & Mini Program prototypes
   ========================================================================== */

(function () {
  if (typeof HTMLInputElement !== 'undefined' && !('switch' in HTMLInputElement.prototype)) {
    document.documentElement.classList.add('no-native-switch');
  }

  function enhanceSwitches(root) {
    if (typeof HTMLInputElement === 'undefined' || 'switch' in HTMLInputElement.prototype) return;
    (root || document).querySelectorAll('input[type="checkbox"][switch]').forEach((el) => {
      el.setAttribute('role', 'switch');
    });
  }

  function fmtYuan(n, decimals) {
    const val = Number(n || 0);
    const fixed = typeof decimals === 'number' ? decimals : (Number.isInteger(val) ? 0 : 2);
    const sign = val < 0 ? '−' : '';
    const abs = Math.abs(val).toLocaleString('zh-CN', {
      minimumFractionDigits: fixed,
      maximumFractionDigits: fixed,
    });
    return sign + '¥' + abs;
  }

  function fmtSignedYuan(n) {
    const val = Number(n || 0);
    if (val > 0) return '＋' + fmtYuan(val);
    if (val < 0) return fmtYuan(val);
    return '¥0';
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function nowTimestamp() {
    const d = new Date();
    const pad = (v) => String(v).padStart(2, '0');
    return (
      d.getFullYear() +
      '-' +
      pad(d.getMonth() + 1) +
      '-' +
      pad(d.getDate()) +
      ' ' +
      pad(d.getHours()) +
      ':' +
      pad(d.getMinutes()) +
      ':' +
      pad(d.getSeconds())
    );
  }

  function libertyMarkSvg(size, light) {
    const s = size || 22;
    const stroke = light ? '#fcfbf8' : '#133629';
    const accent = light ? '#7fd6b3' : '#175c45';
    return `<svg width="${s}" height="${s}" viewBox="0 0 28 28" fill="none" aria-hidden="true" style="flex-shrink:0;">
      <rect x="2" y="2" width="24" height="24" rx="7" stroke="${stroke}" stroke-width="2" />
      <path d="M9.5 8.5V18.5H18.5" stroke="${stroke}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="18" cy="10" r="2.5" fill="${accent}" />
    </svg>`;
  }

  function micIconSvg(size) {
    const s = size || 16;
    return `<svg width="${s}" height="${s}" viewBox="0 0 20 20" fill="none" aria-hidden="true" style="flex-shrink:0;">
      <rect x="7" y="2.5" width="6" height="9.5" rx="3" stroke="currentColor" stroke-width="1.7" />
      <path d="M4.5 9.5a5.5 5.5 0 0 0 11 0M10 15v2.5M7.5 17.5h5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
    </svg>`;
  }

  function progressBarHtml(ratio0to100, color) {
    const clamped = Math.max(0, Math.min(100, Number(ratio0to100 || 0))) / 100;
    const style = `--p:${clamped.toFixed(4)};${color ? 'background:' + color + ';' : ''}`;
    return `<div class="progress-track"><div class="progress-fill" style="${style}"></div></div>`;
  }

  function showToast(message, type) {
    let stack = document.getElementById('liberty-toast-stack');
    if (!stack) {
      stack = document.createElement('div');
      stack.id = 'liberty-toast-stack';
      stack.className = 'toast-stack';
      stack.setAttribute('aria-live', 'polite');
      document.body.appendChild(stack);
    }
    const item = document.createElement('div');
    item.className = 'toast-item' + (type ? ' toast-' + type : '');
    item.textContent = message;
    stack.appendChild(item);
    setTimeout(() => {
      item.style.opacity = '0';
      item.style.transform = 'translateY(4px)';
      item.style.transition = 'opacity 180ms ease, transform 180ms ease';
      setTimeout(() => item.remove(), 200);
    }, 3200);
  }

  // Modern Web Guidance: light-dismiss fallback when <dialog closedby> is unsupported
  function attachDialogEnhancements(dialog) {
    if (!dialog || dialog.dataset.enhanced === '1') return;
    dialog.dataset.enhanced = '1';

    dialog.addEventListener('close', () => {
      queueMicrotask(() => {
        dialog.returnValue = '';
      });
    });

    if (!('closedBy' in HTMLDialogElement.prototype) && dialog.getAttribute('closedby') === 'any') {
      const outside = (e) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e)) {
          dialog.close('');
        }
        pressedOutside = false;
      });
    }
  }

  function bindImeSafeEnter(el, onSubmit, options) {
    if (!el) return;
    const multiline = options && options.multiline;
    el.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (!multiline || !event.shiftKey)) {
        event.preventDefault();
        if (event.isComposing || event.keyCode === 229) {
          return;
        }
        onSubmit(event);
      }
    });
  }

  function bindTablist(container, onSelect) {
    if (!container) return;
    const tabs = Array.from(container.querySelectorAll('[role="tab"]'));
    function activate(tab) {
      tabs.forEach((t) => {
        const selected = t === tab;
        t.setAttribute('aria-selected', selected ? 'true' : 'false');
        t.tabIndex = selected ? 0 : -1;
      });
      if (typeof tab.scrollIntoView === 'function') {
        try {
          tab.scrollIntoView({ block: 'nearest', inline: 'nearest', container: 'nearest' });
        } catch (_) {
          try {
            tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          } catch (_) {}
        }
      }
      if (onSelect) onSelect(tab.dataset.tab, tab);
    }

    tabs.forEach((tab, idx) => {
      tab.tabIndex = tab.getAttribute('aria-selected') === 'true' ? 0 : -1;
      tab.addEventListener('click', () => activate(tab));
      tab.addEventListener('keydown', (e) => {
        let next = null;
        if (e.key === 'ArrowRight') next = tabs[(idx + 1) % tabs.length];
        if (e.key === 'ArrowLeft') next = tabs[(idx - 1 + tabs.length) % tabs.length];
        if (e.key === 'Home') next = tabs[0];
        if (e.key === 'End') next = tabs[tabs.length - 1];
        if (next) {
          e.preventDefault();
          next.focus();
          activate(next);
        }
      });
    });
  }

  function downloadCsv(filename, rows) {
    const csvContent =
      '\uFEFF' +
      rows
        .map((row) =>
          row
            .map((cell) => {
              const s = String(cell ?? '');
              return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
            })
            .join(',')
        )
        .join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function syncRangeFallback(root) {
    if (typeof CSS !== 'undefined' && CSS.supports && CSS.supports('accent-color', 'auto')) return;
    (root || document).querySelectorAll('input[type="range"]').forEach((slider) => {
      const update = () => {
        const min = Number(slider.min || 0);
        const max = Number(slider.max || 100);
        const pct = max > min ? ((Number(slider.value) - min) / (max - min)) * 100 : 0;
        slider.style.setProperty('--progress', pct.toFixed(1) + '%');
      };
      update();
      slider.addEventListener('input', update);
    });
  }

  // Shared bridge so Admin config/announcements/emergency-fallback sync live with Mini Program!
  const BRIDGE_KEY = 'liberty_proto_bridge_20261204';
  function readBridge() {
    try {
      const raw = localStorage.getItem(BRIDGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  }
  function writeBridge(patch) {
    try {
      const next = { ...readBridge(), ...patch, updatedAt: Date.now() };
      localStorage.setItem(BRIDGE_KEY, JSON.stringify(next));
    } catch (_) {}
  }

  window.LibertyUtils = {
    fmtYuan,
    fmtSignedYuan,
    escapeHtml,
    nowTimestamp,
    libertyMarkSvg,
    micIconSvg,
    progressBarHtml,
    enhanceSwitches,
    showToast,
    attachDialogEnhancements,
    bindImeSafeEnter,
    bindTablist,
    downloadCsv,
    syncRangeFallback,
    readBridge,
    writeBridge,
    BRIDGE_KEY,
  };
})();

/* ==========================================================================
   LIBERTY OS Prototype — Shared Utilities
   - Native <dialog> light-dismiss fallback (Safari / !closedBy)
   - IME-safe Enter-to-submit helper (isComposing || keyCode === 229)
   - Currency / Percentage formatters, Toast, CSV download
   ========================================================================== */

(function () {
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
      item.style.transition = 'opacity 0.2s ease';
      setTimeout(() => item.remove(), 220);
    }, 3000);
  }

  // Modern Web Guidance: light-dismiss fallback when <dialog closedby> is unsupported
  function attachDialogEnhancements(dialog) {
    if (!dialog || dialog.dataset.enhanced === '1') return;
    dialog.dataset.enhanced = '1';

    dialog.addEventListener('close', () => {
      // Clear returnValue after close listeners run so stale values never leak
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

  // Modern Web Guidance: IME-safe Enter submission (handles Safari keyCode 229 ordering quirk)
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

  // Accessible tabs keyboard & selection helper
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

  window.LibertyUtils = {
    fmtYuan,
    fmtSignedYuan,
    escapeHtml,
    nowTimestamp,
    showToast,
    attachDialogEnhancements,
    bindImeSafeEnter,
    bindTablist,
    downloadCsv,
    syncRangeFallback,
  };
})();

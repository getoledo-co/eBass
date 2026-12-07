// ==========================================
// SHARED UTILITIES (must load before page scripts)
// ==========================================

// Toast notification: reuses #toastContainer when the page provides one,
// otherwise creates it on demand. Visuals come from .toast / .toast-container.
// The container is a polite live region: a purely visual toast is invisible to
// screen readers, so the text has to be announced instead of only painted.
window.mostrarToast = function (message) {
  let container = document.getElementById('toastContainer');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toastContainer';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }
  container.setAttribute('role', 'status');
  container.setAttribute('aria-live', 'polite');

  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.innerText = message;
  container.appendChild(toast);
  // paint the hidden state first, then flip .show on the next frame: appending it
  // already shown would skip the 100ms css snap and the toast would just pop in
  requestAnimationFrame(() => toast.classList.add('show'));
  setTimeout(() => toast.remove(), 3000);
};

// fetch() with an AbortController timeout.
window.fetchWithTimeout = async function (url, options = {}, timeoutMs = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    clearTimeout(timer);
    return response;
  } catch (e) {
    clearTimeout(timer);
    throw new Error(e.name === 'AbortError' ? `timeout (${timeoutMs}ms)` : e.message);
  }
};

// Modal popup shared by every page (replaces prompt/confirm).
// Resolves with the typed value (prompt), true (confirm) or null/false (cancel).
window.showCustomModal = function ({ title = 'confirmation', message = '', isPrompt = false, placeholder = '' } = {}) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'custom-modal-overlay';
    // apg dialog pattern: the overlay is the modal dialog and the title names it,
    // so assistive tech announces the panel instead of walking into a bare div
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'modalTitle');

    overlay.innerHTML = `
      <div class="custom-modal-card">
        <h3 class="section-title" id="modalTitle" style="margin-bottom: 10px;">${title}</h3>
        <div class="custom-modal-msg">${window.escapeHtml(message)}</div>
        ${isPrompt ? `<input type="password" id="modalInput" class="custom-modal-input" placeholder="${placeholder}">` : ''}
        <div class="custom-modal-actions">
          <button id="modalBtnCancel" class="btn-modal-cancel">cancel</button>
          <button id="modalBtnConfirm" class="btn-primary">confirm</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    // focus returns to whatever opened the modal, so the keyboard flow continues
    // (captured before inert applies: an inert subtree drops its focused child)
    const opener = document.activeElement;

    // focus trap: the page behind the dialog goes inert while it is open, so
    // nothing but the modal can be tabbed or clicked into. Released on close.
    const background = [document.querySelector('main'), document.querySelector('.app-header')].filter(Boolean);
    background.forEach((el) => el.setAttribute('inert', ''));

    const close = (value) => {
      document.removeEventListener('keydown', onKeydown);
      background.forEach((el) => el.removeAttribute('inert'));
      overlay.remove();
      if (opener && typeof opener.focus === 'function') opener.focus();
      resolve(value);
    };
    // escape is the expected way out of a dialog; it maps to cancel, never confirm
    const onKeydown = (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      close(isPrompt ? null : false);
    };
    document.addEventListener('keydown', onKeydown);

    const input = overlay.querySelector('#modalInput');
    if (input) {
      input.focus();
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          overlay.querySelector('#modalBtnConfirm').click();
        }
      });
    } else {
      // confirm/cancel only: park focus on the panel (not on confirm) so the first
      // enter never fires a destructive action and the page behind stops taking tabs
      const card = overlay.querySelector('.custom-modal-card');
      card.tabIndex = -1;
      card.focus();
    }

    overlay.querySelector('#modalBtnConfirm').addEventListener('click', () => {
      close(input ? input.value : true);
    });

    overlay.querySelector('#modalBtnCancel').addEventListener('click', () => {
      close(isPrompt ? null : false);
    });
  });
};

// ==========================================
// COLLAPSIBLE PANELS
// ==========================================
// One contract for every collapsible block on the page:
//   body    the element that folds (hidden attribute)
//   area    the clickable card. While collapsed, a click anywhere on it opens it
//   btn     the caret button, which also closes it again
// No hover and no timer: nothing expands or collapses on its own. Once open the
// panel stays open until the caret is clicked, so a click inside the content
// (a pill, a field) never folds the thing the user is working in.

// The fold is animated by a wrapper (.zb-fold) that goes 0fr -> 1fr, which is the
// one grid trick that animates to the content height without measuring it. The
// body is moved inside that wrapper on setup, so the markup stays plain.
const ZB_FOLD_MS = 260;

// handler(el, aberto) runs on every state change, so the page can re-measure.
function marcarRecolhivel({ body, area, btn, aberto = true, handler = null }) {
  if (!body) return null;

  // wrap once: <div class="zb-fold"><div class="zb-fold-inner">body</div></div>
  let fold = body.closest('.zb-fold');
  if (!fold) {
    fold = document.createElement('div');
    fold.className = 'zb-fold';
    const inner = document.createElement('div');
    inner.className = 'zb-fold-inner';
    body.parentNode.insertBefore(fold, body);
    fold.appendChild(inner);
    inner.appendChild(body);
  }

  // the body keeps its own [hidden] state for assistive tech and for any code
  // that still reads it, but the fold class is what animates
  let fimTimer = null;
  const estado = { aberto: true };
  const clicavel = area || fold.parentElement;

  const pintar = (abertoAgora) => {
    const antes = estado.aberto;
    estado.aberto = abertoAgora;

    if (fimTimer) { clearTimeout(fimTimer); fimTimer = null; }

    fold.classList.toggle('is-open', abertoAgora);

    if (abertoAgora) {
      // visible before the height starts growing, so the content is painted
      body.hidden = false;
    } else {
      // hiding only after the fold finished, otherwise it would snap shut
      fimTimer = setTimeout(() => {
        fimTimer = null;
        if (!estado.aberto) body.hidden = true;
      }, ZB_FOLD_MS);
    }

    // the collapsed card reads as a button: the whole area is clickable then
    if (clicavel) clicavel.classList.toggle('is-collapsed', !abertoAgora);

    if (btn) {
      btn.setAttribute('aria-expanded', abertoAgora ? 'true' : 'false');
      const icone = btn.querySelector('i');
      if (icone) icone.className = abertoAgora ? 'ph ph-caret-up' : 'ph ph-caret-down';
    }

    if (antes !== abertoAgora && typeof handler === 'function') handler(body, abertoAgora);
  };

  // collapsed + click anywhere on the card = open. Open + click = nothing: the
  // body is a working area, not a toggle.
  if (clicavel) {
    clicavel.addEventListener('click', (ev) => {
      if (estado.aberto) return;
      // the caret keeps its own job (it closes); a click on it must not reopen
      if (btn && btn.contains(ev.target)) return;
      pintar(true);
    });
  }

  if (btn) {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      pintar(!estado.aberto);
    });
  }

  pintar(aberto);
  return estado;
}

// ==========================================
// SHARED DOM / TEXT HELPERS
// ==========================================

// escapes a value for safe interpolation into innerHTML templates
window.escapeHtml = function (value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
};

// strips characters that break downloads or local file systems
window.sanitizeFileName = function (value) {
  return String(value || '')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ').trim()
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 120);
};

// clipboard write with a legacy execCommand fallback (non-secure contexts)
window.copyText = function (text, message) {
  const done = () => window.mostrarToast && window.mostrarToast(message || 'copied');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).then(done).catch(() => window.mostrarToast && window.mostrarToast('copy failed'));
  }
  const area = document.createElement('textarea');
  area.value = text;
  document.body.appendChild(area);
  area.select();
  try { document.execCommand('copy'); done(); }
  catch (e) { window.mostrarToast && window.mostrarToast('copy failed'); }
  area.remove();
};

// ==========================================
// POINTER LIGHT (background only)
// ==========================================
// One soft light that follows the cursor and lights the page from behind the
// panels. The panels are translucent, so the light shows through them and moves
// as the cursor passes. Painted on a fixed layer at z-index -1: the light itself
// is a radial-gradient on that layer, so the blur cost is paid once by the
// composite, not by an animated filter.
//
// Pointer only: on touch and on reduced-motion the light stays parked at its
// resting spot, which is what the CSS fallback already paints.

(function initPointerLight() {
  const layer = document.getElementById('pointerLight');
  if (!layer) return;

  // coarse pointers have no hover; reduced-motion users should not get a moving light
  const follows = window.matchMedia('(pointer: fine)').matches
    && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!follows) return;

  // rAF coalescing: pointermove fires far more often than the screen repaints
  let pendente = false;
  let alvoX = 0;
  let alvoY = 0;

  const pintar = () => {
    pendente = false;
    layer.style.setProperty('--light-x', `${alvoX}px`);
    layer.style.setProperty('--light-y', `${alvoY}px`);
    layer.classList.add('is-live');
  };

  window.addEventListener('pointermove', (ev) => {
    if (ev.pointerType !== 'mouse') return;
    // viewport coordinates: the layer is fixed, so scroll never has to be added
    alvoX = ev.clientX;
    alvoY = ev.clientY;
    if (pendente) return;
    pendente = true;
    requestAnimationFrame(pintar);
  }, { passive: true });

  // leaving the window parks the light instead of freezing it wherever it was
  document.addEventListener('pointerleave', () => {
    layer.classList.remove('is-live');
  });
})();


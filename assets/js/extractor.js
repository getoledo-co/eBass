// config comes from config.js (loaded before this file). the literals after ??
// are the zarbig-era defaults, kept so this file still runs if config.js is
// missing; change the values in config.js, never here.
const EBASS_CFG = window.EBASS_CONFIG || {};
const YOUTUBE_API_KEY = EBASS_CFG.youtubeApiKey || 'AIzaSyBN02HbxDwq9KuCjaJa4cqtFV9gvIe_xDk'; // default youtube data api key (public search uses jina)
const JINA_SEARCH_BASE = EBASS_CFG.jinaSearchBase || 'https://r.jina.ai/https://www.youtube.com/results?search_query=';
// free reader key, generated without an account: public by design. a key stored
// in localStorage (admin field) replaces it when this one expires or is throttled
const JINA_API_KEY = EBASS_CFG.jinaApiKey || 'jina_29ee2a28f4a2424c863683cdf95f0378KkKqsO0sHQGlvNRUc8eenCQLH3dh';
const JINA_TIMEOUT_MS = EBASS_CFG.jinaTimeoutMs || 25000;
const STORAGE_KEYS = window.EBASS_STORAGE || { ytKey: 'zb_yt_key', adminCfg: 'zb_admin_cfg', excludeKeywords: 'zb_exclude_keywords', ytLinks: 'zb_yt_links', playlistUrl: 'zb_playlist_url', urlHistory: 'zb_playlist_history', jinaKey: 'zb_jina_key' };
const DEFAULT_SUFFIXES = ['topic', 'official audio'];
const COOKIE_BROWSERS = ['chrome', 'edge', 'firefox'];
// seeded the first time the page runs (no key in localStorage): drops uploads
// that are not the track itself. after that the pills are whatever the user
// made them â€” an empty list is a real choice and is never re-seeded.
const DEFAULT_EXCLUDE_KEYWORDS = [
  'video', 'live', 'ao vivo', 'from the basement', 'tiny desk',
  'interview', 'podcast', 'reaction', 'tutorial', 'making of',
  'behind the scenes', 'trailer', 'teaser', 'karaoke', 'vlog',
  'unboxing', 'shorts',
];
const DEFAULT_ADMIN_CFG = {
  maxResults: 15,
  delayMs: 1000,
  suffixes: DEFAULT_SUFFIXES,
  useApi: true,
  autoPick: true,
  scFallback: true,
  dlBatchSize: 50,
  dlTimeoutS: 300,
  useCookies: false,
  cookieBrowser: 'chrome',
  autoDownload: false,
  searchWorkers: 6
};

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function log(msg) {
  const box = document.getElementById('debugLog');
  if (!box) return;
  box.value += `[${new Date().toLocaleTimeString()}] ${msg}\n`;
  box.scrollTop = box.scrollHeight;
}

window.onerror = (msg, src, l) => log(`erro global (l:${l}): ${msg}`);

// ==========================================
// TOP PROGRESS STRIP (shared: links + download)
// ==========================================
// One fixed strip on the very top edge carries every long task: label on the
// left, counters/track on the right and a moving sweep, so the run stays visible
// even while the percentage stalls between requests.
let zbProgressoDono = null;

function zbProgressoMostrar(tipo, rotulo, info) {
  const barra = document.getElementById('zbProgress');
  if (!barra) return;

  zbProgressoDono = tipo;
  barra.dataset.kind = tipo;
  barra.classList.add('is-active');
  barra.removeAttribute('aria-hidden');

  const label = document.getElementById('zbProgressLabel');
  if (label) label.textContent = rotulo;

  const track = document.getElementById('zbProgressTrack');
  if (track) track.setAttribute('aria-label', rotulo || 'task progress');

  zbProgressoAtualizar(tipo, 0, info);

  // the strip sits on the very top edge, so the page moves down by its real
  // height (it changes with the label). the results card is capped by JS, so the
  // cap is measured again once the header has finished sliding.
  document.body.style.setProperty('--progress-h', `${barra.offsetHeight}px`);
  agendarSyncResultsCap();
  setTimeout(agendarSyncResultsCap, 200);
}

function zbProgressoAtualizar(tipo, pct, info) {
  const barra = document.getElementById('zbProgress');
  if (!barra || barra.dataset.kind !== tipo) return;

  const valor = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
  const fill = document.getElementById('zbProgressFill');
  const track = document.getElementById('zbProgressTrack');

  if (fill) fill.style.width = `${valor}%`;
  if (track) track.setAttribute('aria-valuenow', String(valor));

  if (info !== undefined) {
    const infoEl = document.getElementById('zbProgressInfo');
    if (infoEl) infoEl.textContent = info;
  }
}

function zbProgressoEsconder(tipo) {
  const barra = document.getElementById('zbProgress');
  if (!barra) return;
  if (tipo && barra.dataset.kind !== tipo) return;

  zbProgressoDono = null;
  barra.classList.remove('is-active');
  barra.setAttribute('aria-hidden', 'true');

  // the header slides back up: same double measurement, in reverse
  document.body.style.setProperty('--progress-h', '0px');
  agendarSyncResultsCap();
  setTimeout(agendarSyncResultsCap, 200);
}

// The retry badge is a span (same pattern as the other row badges): give it the
// keyboard path Enter/Space so it is not pointer-only.
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter' && ev.key !== ' ') return;
  const alvo = ev.target.closest('[data-retry]');
  if (!alvo) return;
  ev.preventDefault();
  alvo.click();
});

let musicasGlobal = [];
let nomePlaylist = "playlist";
let isAdmin = false;
// true when the list came from a youtube/youtube music playlist link: every track
// already carries its exact link, so generate links is a downgrade and warns first
let playlistYtOrigem = false;
// true when the list came from a soundcloud set or track: every entry already
// carries its own permalink, so `generate links` is an opt-in upgrade to youtube
let playlistScOrigem = false;

// ==========================================
// ADMIN MODE (same scheme as sets.js)
// ==========================================
// Accepts an array or a ",/;"-separated string and returns a clean suffix list.
// `fallback` is used only when nothing was ever saved (no key in localStorage).
const SUFIXOS_MAX = 10;

function parseSufixos(valor, fallback) {
  if (valor === undefined || valor === null) return [...fallback];

  const lista = Array.isArray(valor) ? valor : String(valor).split(/[\n,;]+/);
  const sufixos = lista.map(s => String(s).trim().replace(/\s+/g, ' ').toLowerCase()).filter(Boolean);

  return [...new Set(sufixos)].slice(0, SUFIXOS_MAX);
}

// ---- pill editor for the search suffixes: the same contract as the keyword
// pills (enter/comma adds, backspace on the empty field removes the last one),
// and it saves on every change like the rest of the config form ----
let sufixosEditor = [];

function renderPillsSufixos() {
  const box = document.getElementById('suffixPillsBox');
  const input = document.getElementById('cfgSuffixInput');
  if (!box || !input) return;

  box.querySelectorAll('.pill').forEach(pill => pill.remove());

  sufixosEditor.forEach(sufixo => {
    box.insertBefore(criarPill(sufixo, () => removerSufixo(sufixo)), input);
  });
}

function adicionarSufixos(texto) {
  const novos = parseSufixos(texto, []).filter(sufixo => !sufixosEditor.includes(sufixo));
  if (!novos.length) return false;

  sufixosEditor = [...sufixosEditor, ...novos].slice(0, SUFIXOS_MAX);
  renderPillsSufixos();
  salvarAdminCfg();
  return true;
}

function removerSufixo(sufixo) {
  const antes = sufixosEditor.length;
  sufixosEditor = sufixosEditor.filter(item => item !== sufixo);
  if (sufixosEditor.length === antes) return;

  renderPillsSufixos();
  salvarAdminCfg();

  // the clicked x disappears with the pill: keep the keyboard flow on the field
  const input = document.getElementById('cfgSuffixInput');
  if (input) input.focus();
}

// commits what is typed: enter, comma, blur or a multi value paste
function sufixoCommitInput() {
  const input = document.getElementById('cfgSuffixInput');
  if (!input || !input.value.trim()) return;

  const texto = input.value;
  input.value = '';
  adicionarSufixos(texto);
}

function sufixoKeydown(ev) {
  if (ev.key === 'Enter' || ev.key === ',') {
    ev.preventDefault();
    sufixoCommitInput();
    return;
  }

  // backspace on an empty field removes the last pill
  if (ev.key === 'Backspace' && !ev.target.value && sufixosEditor.length) {
    ev.preventDefault();
    removerSufixo(sufixosEditor[sufixosEditor.length - 1]);
  }
}

function sufixoPaste(ev) {
  const dados = ev.clipboardData || window.clipboardData;
  const texto = dados ? dados.getData('text') : '';
  if (!texto || !/[,;\n]/.test(texto)) return;

  ev.preventDefault();
  adicionarSufixos(texto);
}

// ==========================================
// TITLE EXCLUDE FILTER (public + admin)
// ==========================================
// "video, ao vivo" -> ['video','ao vivo']; normalized so case/accent never matter
function parseKeywordsExclusao(valor) {
  if (valor === undefined || valor === null) return [];

  const lista = Array.isArray(valor) ? valor : String(valor).split(',');
  const keywords = lista.map(k => normalizarNome(k)).filter(Boolean);

  return [...new Set(keywords)];
}

// kept in memory so the filter does not touch localStorage for every result
let keywordsExclusao = [];
let descartesFiltro = 0;

function lerKeywordsExclusao() {
  try {
    const salvo = localStorage.getItem(STORAGE_KEYS.excludeKeywords);
    // no key yet: first run seeds the defaults and writes them right away, so a
    // removed pill stays removed after a reload
    if (salvo === null) {
      const padrao = parseKeywordsExclusao(DEFAULT_EXCLUDE_KEYWORDS);
      localStorage.setItem(STORAGE_KEYS.excludeKeywords, padrao.join(', '));
      return padrao;
    }
    return parseKeywordsExclusao(salvo);
  } catch (e) {
    return parseKeywordsExclusao(DEFAULT_EXCLUDE_KEYWORDS);
  }
}

// one pill: the label is its own element, so a value longer than the box is cut
// with an ellipsis and the whole text still shows on hover (see .pill-label)
function criarPill(texto, aoRemover) {
  const pill = document.createElement('span');
  pill.className = 'pill';

  const label = document.createElement('span');
  label.className = 'pill-label';
  label.textContent = texto;

  // the tip only exists for a cut label. the ellipsis lives in pixels, so it takes
  // a measurement: once per hover, never per render
  // shortcut: a resize while the pointer rests on the pill is missed until the next enter
  pill.addEventListener('pointerenter', () => {
    if (label.scrollWidth > label.clientWidth) pill.dataset.full = texto;
    else delete pill.dataset.full;
  });

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'pill-x';
  remove.setAttribute('aria-label', `remove ${texto}`);
  remove.innerHTML = '<i class="ph ph-x" aria-hidden="true"></i>';
  remove.addEventListener('click', aoRemover);

  pill.appendChild(label);
  pill.appendChild(remove);
  return pill;
}

// clicking the empty area of a pill box focuses its field
function ligarPillBox(idBox, idInput) {
  const box = document.getElementById(idBox);
  const campo = document.getElementById(idInput);
  if (!box || !campo) return;

  box.addEventListener('click', (ev) => {
    if (ev.target !== box) return;
    campo.focus();
  });
}

// ---- pill editor: one pill per keyword, added on enter/comma ----
function renderPillsKeywords() {
  const box = document.getElementById('kwPillsBox');
  const input = document.getElementById('cfgExcludeKeywords');
  if (!box || !input) return;

  box.querySelectorAll('.pill').forEach(pill => pill.remove());

  keywordsExclusao.forEach(kw => {
    box.insertBefore(criarPill(kw, () => removerKeywordsExclusao(kw)), input);
  });
}

function salvarKeywordsExclusao() {
  try {
    localStorage.setItem(STORAGE_KEYS.excludeKeywords, keywordsExclusao.join(', '));
  } catch (e) {
    log('[warn] nÃ£o foi possÃ­vel salvar as keywords de exclusÃ£o.');
  }
}

function adicionarKeywordsExclusao(texto) {
  const novas = parseKeywordsExclusao(texto);
  if (!novas.length) return false;

  let mudou = false;
  novas.forEach(kw => {
    if (keywordsExclusao.includes(kw)) return;
    keywordsExclusao.push(kw);
    mudou = true;
  });

  if (mudou) {
    salvarKeywordsExclusao();
    renderPillsKeywords();
  }
  return mudou;
}

function removerKeywordsExclusao(kw) {
  const antes = keywordsExclusao.length;
  keywordsExclusao = keywordsExclusao.filter(item => item !== kw);
  if (keywordsExclusao.length === antes) return;

  salvarKeywordsExclusao();
  renderPillsKeywords();

  // the clicked x disappears with the pill: keep the keyboard flow on the field
  const input = document.getElementById('cfgExcludeKeywords');
  if (input) input.focus();
}

// commits what is typed: enter, comma, blur or a multi value paste
function kwCommitInput() {
  const input = document.getElementById('cfgExcludeKeywords');
  if (!input || !input.value.trim()) return;

  const texto = input.value;
  input.value = '';
  adicionarKeywordsExclusao(texto);
}

function kwKeydown(ev) {
  if (ev.key === 'Enter' || ev.key === ',') {
    ev.preventDefault();
    kwCommitInput();
    return;
  }

  // backspace on an empty field removes the last pill
  if (ev.key === 'Backspace' && !ev.target.value && keywordsExclusao.length) {
    ev.preventDefault();
    removerKeywordsExclusao(keywordsExclusao[keywordsExclusao.length - 1]);
  }
}

function kwPaste(ev) {
  const dados = ev.clipboardData || window.clipboardData;
  const texto = dados ? dados.getData('text') : '';
  if (!texto || !/[,;\n]/.test(texto)) return;

  ev.preventDefault();
  adicionarKeywordsExclusao(texto);
}

// ==========================================
// PLAYLIST URL (localStorage)
// ==========================================
// Same idea as the exclude keywords: the field is written on every keystroke and
// restored on load, so the last playlist link survives a reload.
function lerUrlPlaylist() {
  try {
    const salva = localStorage.getItem(STORAGE_KEYS.playlistUrl);
    return salva === null ? null : salva;
  } catch (e) {
    return null;
  }
}

function preencherUrlPlaylist() {
  const input = document.getElementById('url');
  if (!input) return;

  const salva = lerUrlPlaylist();
  // never stored (null) keeps the html default; a cleared field stays empty
  if (salva === null) return;

  input.value = salva;
}

function salvarUrlPlaylist() {
  const input = document.getElementById('url');
  if (!input) return;

  try {
    localStorage.setItem(STORAGE_KEYS.playlistUrl, input.value.trim());
  } catch (e) {
    log('[warn] nÃ£o foi possÃ­vel salvar a url da playlist.');
  }
}

// ==========================================
// URL HISTORY (localStorage)
// ==========================================
// The links that were actually loaded, newest first, capped. The dropdown under
// the field is the only consumer: clicking the field lists them, picking one
// fills the field and leaves the load to the button.
const HISTORICO_URLS_MAX = 8;

function lerHistoricoUrls() {
  try {
    const lista = JSON.parse(localStorage.getItem(STORAGE_KEYS.urlHistory) || '[]');
    return Array.isArray(lista) ? lista.filter((item) => typeof item === 'string' && item) : [];
  } catch (e) {
    return [];
  }
}

function salvarHistoricoUrl(url) {
  const limpa = (url || '').trim();
  if (!limpa) return;

  try {
    const lista = lerHistoricoUrls().filter((item) => item !== limpa);
    lista.unshift(limpa);
    localStorage.setItem(STORAGE_KEYS.urlHistory, JSON.stringify(lista.slice(0, HISTORICO_URLS_MAX)));
  } catch (e) {
    log(`[warn] histÃ³rico de urls nÃ£o salvo: ${e.message}`);
  }
}

let historicoIndice = -1;

function fecharHistoricoUrls() {
  const lista = document.getElementById('urlHistory');
  if (!lista || lista.hidden) return;

  const campo = document.getElementById('url');
  lista.hidden = true;
  historicoIndice = -1;
  if (campo) {
    campo.setAttribute('aria-expanded', 'false');
    campo.removeAttribute('aria-activedescendant');
  }
}

function destacarHistoricoUrls() {
  const lista = document.getElementById('urlHistory');
  const campo = document.getElementById('url');
  if (!lista) return;

  [...lista.children].forEach((item, indice) => {
    const ativo = indice === historicoIndice;
    item.classList.toggle('is-active', ativo);
    item.setAttribute('aria-selected', ativo ? 'true' : 'false');
    if (!ativo) return;
    if (campo) campo.setAttribute('aria-activedescendant', item.id);
    item.scrollIntoView({ block: 'nearest' });
  });
}

function escolherHistoricoUrl(url) {
  const campo = document.getElementById('url');
  if (campo) {
    campo.value = url;
    salvarUrlPlaylist();
    campo.focus();
  }
  fecharHistoricoUrls();
}

function abrirHistoricoUrls() {
  const campo = document.getElementById('url');
  const lista = document.getElementById('urlHistory');
  if (!campo || !lista) return;

  const itens = lerHistoricoUrls();
  lista.textContent = '';
  if (!itens.length) {
    fecharHistoricoUrls();
    return;
  }

  itens.forEach((url, indice) => {
    const item = document.createElement('li');
    item.className = 'url-history-item';
    item.id = `urlHistoryItem-${indice}`;
    item.dataset.url = url;
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', 'false');
    // the url is the label: textContent keeps it inert, title shows the whole link
    item.textContent = url;
    item.title = url;
    // mousedown, not click: the field blurs on mousedown and the list would close
    // before the click landed
    item.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      escolherHistoricoUrl(url);
    });
    lista.appendChild(item);
  });

  historicoIndice = -1;
  lista.hidden = false;
  campo.setAttribute('aria-expanded', 'true');
}

function iniciarHistoricoUrls() {
  const campo = document.getElementById('url');
  const lista = document.getElementById('urlHistory');
  if (!campo || !lista) return;

  // the dropdown is positioned against the row the clear button lives in
  const linha = document.querySelector('.url-row');
  if (linha && lista.parentNode !== linha) linha.appendChild(lista);

  campo.addEventListener('click', abrirHistoricoUrls);
  // typing makes the field the source again: an open list would only cover it
  campo.addEventListener('input', fecharHistoricoUrls);
  campo.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (lista.hidden) {
        abrirHistoricoUrls();
        if (lista.hidden) return;
        historicoIndice = 0;
      } else {
        const passo = ev.key === 'ArrowDown' ? 1 : -1;
        const total = lista.children.length;
        historicoIndice = (historicoIndice + passo + total) % total;
      }
      destacarHistoricoUrls();
      return;
    }

    if (ev.key === 'Enter' && !lista.hidden && historicoIndice >= 0) {
      ev.preventDefault();
      escolherHistoricoUrl(lista.children[historicoIndice].dataset.url);
      return;
    }

    if (ev.key === 'Escape') fecharHistoricoUrls();
  });

  // any click outside the field or the list closes it
  document.addEventListener('mousedown', (ev) => {
    if (ev.target === campo || lista.contains(ev.target)) return;
    fecharHistoricoUrls();
  });
}


function getAdminCfg() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.adminCfg);
    if (!raw) return { ...DEFAULT_ADMIN_CFG };

    const parsed = JSON.parse(raw);
    const maxResults = parseInt(parsed.maxResults, 10);
    const delayMs = parseInt(parsed.delayMs, 10);
    const dlBatchSize = parseInt(parsed.dlBatchSize, 10);
    const dlTimeoutS = parseInt(parsed.dlTimeoutS, 10);
    const searchWorkers = parseInt(parsed.searchWorkers, 10);

    return {
      maxResults: Number.isFinite(maxResults) ? Math.min(50, Math.max(1, maxResults)) : DEFAULT_ADMIN_CFG.maxResults,
      delayMs: Number.isFinite(delayMs) ? Math.min(15000, Math.max(0, delayMs)) : DEFAULT_ADMIN_CFG.delayMs,
      // `suffix` (old single string) is still read and migrated into the list.
      suffixes: parseSufixos(parsed.suffixes !== undefined ? parsed.suffixes : parsed.suffix, DEFAULT_ADMIN_CFG.suffixes),
      useApi: parsed.useApi !== false,
      autoPick: parsed.autoPick !== false,
      scFallback: parsed.scFallback !== false,
      dlBatchSize: Number.isFinite(dlBatchSize) ? Math.min(200, Math.max(1, dlBatchSize)) : DEFAULT_ADMIN_CFG.dlBatchSize,
      dlTimeoutS: Number.isFinite(dlTimeoutS) ? Math.min(1800, Math.max(60, dlTimeoutS)) : DEFAULT_ADMIN_CFG.dlTimeoutS,
      useCookies: parsed.useCookies === true,
      cookieBrowser: COOKIE_BROWSERS.includes(parsed.cookieBrowser) ? parsed.cookieBrowser : DEFAULT_ADMIN_CFG.cookieBrowser,
      autoDownload: parsed.autoDownload === true,
      searchWorkers: Number.isFinite(searchWorkers) ? Math.min(10, Math.max(1, searchWorkers)) : DEFAULT_ADMIN_CFG.searchWorkers
    };
  } catch (e) {
    return { ...DEFAULT_ADMIN_CFG };
  }
}

function getYtKey() {
  try {
    return (localStorage.getItem(STORAGE_KEYS.ytKey) || YOUTUBE_API_KEY || '').trim();
  } catch (e) {
    return YOUTUBE_API_KEY;
  }
}

// ==========================================
// JINA KEY + REQUEST BUDGET
// ==========================================
// r.jina.ai answers ~20 req/min anonymous and 500 req/min with a (free) key.
// The key below is the project default; the admin field overrides it locally.
const ZB_JINA = { janela: [], keyInvalida: false };
// quota warning shown in the run header after the shipped key is refused; cleared
// when a key is saved or reset, so a fixed key stops reporting a dead one
let jinaAviso = '';

function getJinaKey() {
  try {
    return (localStorage.getItem(STORAGE_KEYS.jinaKey) || JINA_API_KEY || '').trim();
  } catch (e) {
    return JINA_API_KEY;
  }
}

function jinaHeaders() {
  const headers = { 'X-Timeout': '15', 'X-Return-Format': 'markdown' };
  const key = ZB_JINA.keyInvalida ? '' : getJinaKey();
  if (key) headers.Authorization = `Bearer ${key}`;
  return headers;
}

function jinaRpm() {
  return ZB_JINA.keyInvalida || !getJinaKey() ? 20 : 500;
}

function preencherJinaKey() {
  const input = document.getElementById('jinaApiKeyInput');
  // eBass: only a key the user saved goes back into the field. the shipped key
  // stays in config.js and never round-trips into the DOM.
  if (input) input.value = (localStorage.getItem(STORAGE_KEYS.jinaKey) || '').trim();
}

function salvarJinaKey() {
  const input = document.getElementById('jinaApiKeyInput');
  const valor = input ? input.value.trim() : '';
  if (!valor) {
    mostrarToast('empty key, nothing to save!');
    return;
  }

  localStorage.setItem(STORAGE_KEYS.jinaKey, valor);
  ZB_JINA.keyInvalida = false;
  jinaAviso = '';
  mostrarToast('jina api key saved!');
}

function limparJinaKey() {
  localStorage.removeItem(STORAGE_KEYS.jinaKey);
  ZB_JINA.keyInvalida = false;
  jinaAviso = '';
  preencherJinaKey();
  mostrarToast('jina api key reset to default');
}

function jinaRequestsNaJanela() {
  const agora = Date.now();
  ZB_JINA.janela = ZB_JINA.janela.filter(t => agora - t < 60000);
  return ZB_JINA.janela.length;
}

// A quota refusal (401/402/403/429) means the key is spent, not that the song is
// missing. Dropping the key switches every later call to the anonymous tier.
// Returns true when the request should not be retried.
function jinaChecarRecusa(res) {
  if (![401, 402, 403, 429].includes(res.status)) return false;
  if (ZB_JINA.keyInvalida || !getJinaKey()) return true;

  ZB_JINA.keyInvalida = true;
  const motivo = res.status === 429 ? 'rate limit' : 'quota/chave';
  jinaAviso = `jina ${res.status}: sem chave (20/min)`;
  log(`[warn] [jina] key esgotada (${res.status} ${motivo}); seguindo sem chave (~20 req/min).`);
  // config mode is where the key now lives, so the hint names that path
  mostrarToast(`${jinaAviso} â€” save your own key in ` + 'config â€º jina key');
  // the run header and the progress strip carry it too: a toast lasts 3s
  statusDeBusca(document.getElementById('status') ? document.getElementById('status').innerText : '');
  return true;
}

// the run header shows the quota warning next to the progress, since a toast lasts 3s
function statusDeBusca(texto) {
  const alvo = document.getElementById('status');
  if (!alvo) return;
  alvo.dataset.warn = jinaAviso ? '1' : '0';
  alvo.innerText = jinaAviso ? `${texto} Â· ${jinaAviso}` : texto;
}

// Plain readout for the playlist load: keeps the quota flag honest and drops the
// error red that a failed run left behind.
function mostrarStatusPlano(texto) {
  const alvo = document.getElementById('status');
  if (!alvo) return;
  alvo.dataset.warn = '0';
  alvo.dataset.error = '0';
  alvo.innerText = texto;
}

// Sliding window: never send more than the budget allows in 60s.
// Sliding window: never send more than the budget allows in 60s.
// The budget can shrink mid run (a key refusal drops 500 rpm to 20), so requests
// already in the window beyond the new cap are trimmed instead of deadlocking it.
async function jinaAguardarVaga() {
  for (;;) {
    const rpm = jinaRpm();
    ZB_JINA.janela = ZB_JINA.janela.filter(t => Date.now() - t < 60000).slice(-rpm);
    if (ZB_JINA.janela.length < rpm) {
      ZB_JINA.janela.push(Date.now());
      return;
    }
    // budget exhausted: tell the user why nothing is moving instead of hanging silent
    zbProgressoAtualizar('links', 0, `aguardando cota r.jina.ai (${rpm}/min)â€¦`);
    await sleep(1000);
  }
}

// Runs `tarefa` over `itens` with N workers; per item order is kept.
async function rodarComPool(itens, concorrencia, tarefa) {
  if (!itens.length) return;

  let proximo = 0;
  const total = Math.min(Math.max(1, Number(concorrencia) || 1), itens.length);

  const workers = Array.from({ length: total }, async () => {
    for (;;) {
      const indice = proximo++;
      if (indice >= itens.length) return;
      await tarefa(itens[indice], indice);
    }
  });

  await Promise.all(workers);
}


function preencherYtKey() {
  const input = document.getElementById('ytApiKeyInput');
  if (input) input.value = getYtKey();
}

function preencherAdminCfg() {
  const cfg = getAdminCfg();
  const maxInput = document.getElementById('cfgMaxResults');
  const delayInput = document.getElementById('cfgDelay');
  const apiInput = document.getElementById('cfgUseApi');
  const autoInput = document.getElementById('cfgAutoPick');
  const dlBatchInput = document.getElementById('cfgDlBatch');
  const dlTimeoutInput = document.getElementById('cfgDlTimeout');
  const dlCookiesInput = document.getElementById('cfgDlCookies');
  const dlBrowserInput = document.getElementById('cfgDlBrowser');

  if (maxInput) maxInput.value = cfg.maxResults;
  if (delayInput) delayInput.value = cfg.delayMs;
  // the suffix list is a pill editor: the array is the source, not an input value
  sufixosEditor = [...cfg.suffixes];
  renderPillsSufixos();
  if (apiInput) apiInput.checked = cfg.useApi;
  if (autoInput) autoInput.checked = cfg.autoPick;
  if (dlBatchInput) dlBatchInput.value = cfg.dlBatchSize;
  if (dlTimeoutInput) dlTimeoutInput.value = cfg.dlTimeoutS;
  if (dlCookiesInput) dlCookiesInput.checked = cfg.useCookies;
  if (dlBrowserInput) dlBrowserInput.value = cfg.cookieBrowser;

  const autoDlInput = document.getElementById('cfgAutoDownload');
  if (autoDlInput) autoDlInput.checked = cfg.autoDownload;

  const searchWorkersInput = document.getElementById('cfgSearchWorkers');
  if (searchWorkersInput) searchWorkersInput.value = cfg.searchWorkers;

  const scFallbackInput = document.getElementById('cfgScFallback');
  if (scFallbackInput) scFallbackInput.checked = cfg.scFallback;

  preencherJinaKey();
}

function salvarYtKey() {
  const input = document.getElementById('ytApiKeyInput');
  const value = input ? input.value.trim() : '';
  if (!value) {
    mostrarToast('empty key, nothing to save!');
    return;
  }

  localStorage.setItem(STORAGE_KEYS.ytKey, value);
  log('[config] youtube api key saved (localStorage).');
  mostrarToast('youtube api key saved!');
}

function limparYtKey() {
  localStorage.removeItem(STORAGE_KEYS.ytKey);
  preencherYtKey();
  log('[config] youtube api key reset to the default value.');
  mostrarToast('youtube api key reset to default');
}

function salvarAdminCfg() {
  const maxInput = document.getElementById('cfgMaxResults');
  const delayInput = document.getElementById('cfgDelay');
  const apiInput = document.getElementById('cfgUseApi');
  const autoInput = document.getElementById('cfgAutoPick');
  const dlBatchInput = document.getElementById('cfgDlBatch');
  const dlTimeoutInput = document.getElementById('cfgDlTimeout');
  const dlCookiesInput = document.getElementById('cfgDlCookies');
  const dlBrowserInput = document.getElementById('cfgDlBrowser');
  const autoDlInput = document.getElementById('cfgAutoDownload');
  const searchWorkersInput = document.getElementById('cfgSearchWorkers');
  const scFallbackInput = document.getElementById('cfgScFallback');
  const atual = getAdminCfg();

  const maxResults = parseInt(maxInput ? maxInput.value : '', 10);
  const delayMs = parseInt(delayInput ? delayInput.value : '', 10);
  const dlBatchSize = parseInt(dlBatchInput ? dlBatchInput.value : '', 10);
  const dlTimeoutS = parseInt(dlTimeoutInput ? dlTimeoutInput.value : '', 10);
  const searchWorkers = parseInt(searchWorkersInput ? searchWorkersInput.value : '', 10);

  const cfg = {
    maxResults: Number.isFinite(maxResults) ? Math.min(50, Math.max(1, maxResults)) : atual.maxResults,
    delayMs: Number.isFinite(delayMs) ? Math.min(15000, Math.max(0, delayMs)) : atual.delayMs,
    suffixes: parseSufixos(sufixosEditor, []),
    useApi: apiInput ? apiInput.checked : atual.useApi,
    autoPick: autoInput ? autoInput.checked : atual.autoPick,
    scFallback: scFallbackInput ? scFallbackInput.checked : atual.scFallback,
    dlBatchSize: Number.isFinite(dlBatchSize) ? Math.min(200, Math.max(1, dlBatchSize)) : atual.dlBatchSize,
    dlTimeoutS: Number.isFinite(dlTimeoutS) ? Math.min(1800, Math.max(60, dlTimeoutS)) : atual.dlTimeoutS,
    useCookies: dlCookiesInput ? dlCookiesInput.checked : atual.useCookies,
    cookieBrowser: dlBrowserInput && COOKIE_BROWSERS.includes(dlBrowserInput.value) ? dlBrowserInput.value : atual.cookieBrowser,
    autoDownload: autoDlInput ? autoDlInput.checked : atual.autoDownload,
    searchWorkers: Number.isFinite(searchWorkers) ? Math.min(10, Math.max(1, searchWorkers)) : atual.searchWorkers
  };

  localStorage.setItem(STORAGE_KEYS.adminCfg, JSON.stringify(cfg));
  // silent on purpose: the panel saves itself, so there is nothing to announce
  preencherAdminCfg();
  log(`[config] saved: ${JSON.stringify(cfg)}`);
}

function setAdminUI(enabled) {
  isAdmin = enabled;

  const drawer = document.getElementById('adminCard');
  const overlay = document.getElementById('adminOverlay');
  const btnAdminToggle = document.getElementById('btnAdminToggle');

  if (drawer) {
    // display first, then the class on the next frame: a transform transition
    // cannot start on an element that was display:none a moment ago
    if (enabled) {
      drawer.hidden = false;
      drawer.setAttribute('aria-hidden', 'false');
      if (overlay) overlay.hidden = false;
      requestAnimationFrame(() => drawer.classList.add('is-open'));
    } else {
      drawer.classList.remove('is-open');
      drawer.setAttribute('aria-hidden', 'true');
      if (overlay) overlay.hidden = true;
      // hide only after the slide finished, otherwise it would jump
      setTimeout(() => {
        if (!isAdmin) drawer.hidden = true;
      }, 200);
    }
  }

  if (btnAdminToggle) {
    // the label never changes: this button is the config switch, not a logout.
    // only the purple fill and the tooltip carry the state (unlocked = mode on).
    const estado = enabled ? 'config (unlocked)' : 'config (locked)';
    btnAdminToggle.classList.toggle('is-unlocked', enabled);
    btnAdminToggle.setAttribute('aria-expanded', enabled ? 'true' : 'false');
    btnAdminToggle.setAttribute('aria-label', estado);
    btnAdminToggle.dataset.tip = estado;
  }

  // the settings column no longer changes height (the drawer is fixed), so the
  // results cap only needs one re-measure, not a re-render
  agendarSyncResultsCap();
}

// Closing the drawer leaves admin mode on: the plate is configuration, the mode
// is the state. The header button is the one that exits the mode.
function fecharAdminDrawer() {
  const drawer = document.getElementById('adminCard');
  const overlay = document.getElementById('adminOverlay');
  if (!drawer || drawer.hidden) return;

  drawer.classList.remove('is-open');
  drawer.setAttribute('aria-hidden', 'true');
  if (overlay) overlay.hidden = true;
  setTimeout(() => {
    if (!drawer.classList.contains('is-open')) drawer.hidden = true;
  }, 200);
}

// Reopening is what the header button does while the mode is on.
function abrirAdminDrawer() {
  const drawer = document.getElementById('adminCard');
  if (!drawer) return;
  drawer.hidden = false;
  drawer.setAttribute('aria-hidden', 'false');
  const overlay = document.getElementById('adminOverlay');
  if (overlay) overlay.hidden = false;
  requestAnimationFrame(() => drawer.classList.add('is-open'));
}

document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Escape') return;
  const drawer = document.getElementById('adminCard');
  if (drawer && !drawer.hidden) fecharAdminDrawer();
});

let __toggleLock = false;
// The header button is the mode switch. With the mode already on it behaves as
// "reopen the drawer" until the drawer is open, so closing the drawer does not
// leave the settings unreachable while the mode is on.
window.toggleAdminMode = async function () {
  if (__toggleLock) return;
  __toggleLock = true;
  try {
    if (isAdmin) {
      const drawer = document.getElementById('adminCard');
      // mode on but panel closed: the header button only reopens the panel
      if (drawer && drawer.hidden) {
        abrirAdminDrawer();
        return;
      }
      // panel already open: this came from the drawer's X
      setAdminUI(false);
      mostrarToast('config mode disabled');
      return;
    }

    // no password: whoever is at the page can open the config panel
    preencherYtKey();
    preencherAdminCfg();
    setAdminUI(true);
  } finally {
    __toggleLock = false;
  }
};

// ==========================================
// RESULTS PANEL HEIGHT
// ==========================================
// The controls column decides how long the page is. Its height is measured with
// the stretch class off (otherwise offsetHeight already reports the stretched
// row). --list-h then caps the track list at (column height - fixed chrome), so
// only the list scrolls: the filter above and the buttons below stay visible and
// the card itself never scrolls. No observer that measures its own target: that
// is what produced the "resizeobserver loop" error.
const MIN_LIST_HEIGHT = 120;

// Height taken by everything except the list body: card border/padding, header,
// search, selection row, toggle, help text and buttons, plus the list margins.
// Summed from the children because the card is stretched: (card height - list
// height) would count the leftover space as chrome.
function medirChromeResCard() {
  const card = document.getElementById('resCard');
  const list = document.getElementById('lista');
  if (!card || !list) return 0;

  const cs = getComputedStyle(card);
  const num = (valor) => parseFloat(valor) || 0;

  let total = num(cs.borderTopWidth) + num(cs.borderBottomWidth)
    + num(cs.paddingTop) + num(cs.paddingBottom);

  Array.from(card.children).forEach(el => {
    const st = getComputedStyle(el);
    if (st.display === 'none') return;

    total += num(st.marginTop) + num(st.marginBottom);
    if (el !== list) total += el.getBoundingClientRect().height;
  });

  return total;
}

function syncResultsCap() {
  const main = document.getElementById('main');
  const controls = document.querySelector('.col-controls');
  if (!main || !controls) return;

  const chrome = medirChromeResCard();

  // the column height is only its own content with the stretch class off,
  // otherwise offsetHeight already reports the stretched grid row
  const esticado = main.classList.contains('stretch-results');
  if (esticado) main.classList.remove('stretch-results');
  const alturaColuna = controls.offsetHeight;
  main.classList.add('stretch-results');

  // the card gets exactly the column height, with a floor that keeps the fixed
  // chrome plus a usable list; the list takes whatever is left and scrolls
  const alturaCartao = Math.max(alturaColuna, chrome + MIN_LIST_HEIGHT);

  main.style.setProperty('--card-h', `${alturaCartao}px`);

  // the list height changed: the ghost rows follow it
  fitPlaceholderRows();
}

function agendarSyncResultsCap() {
  requestAnimationFrame(() => {
    syncResultsCap();
    fitPlaceholderRows();
  });
}

// Fullscreen list: the results card is already the tallest plate on the page, so
// fullscreen only pins it to the viewport and the list takes every pixel the
// console leaves. No Fullscreen API on purpose: the card head stays reachable and
// keeps the switch that opens and closes it, and Escape does the same.
function alternarTelaCheia() {
  const card = document.getElementById('resCard');
  const btn = document.getElementById('btnExpand');
  if (!card || !btn) return;

  const ativo = !card.classList.contains('is-fullscreen');
  card.classList.toggle('is-fullscreen', ativo);

  // the switch is latched: aria-pressed carries the state, the glyph says which
  // way the next click goes
  btn.setAttribute('aria-pressed', ativo ? 'true' : 'false');
  btn.setAttribute('aria-label', ativo ? 'exit fullscreen' : 'fullscreen list');
  btn.dataset.tip = ativo ? 'exit fullscreen' : 'fullscreen list';
  const icone = btn.querySelector('i');
  if (icone) icone.className = ativo ? 'ph ph-arrows-in' : 'ph ph-arrows-out';

  // the list height changed: the cap and the ghost rows follow it
  agendarSyncResultsCap();
}

// Every collapsible block on the page goes through marcarRecolhivel(), so the
// click-to-open rule is written once. Bodies that are not cards also re-measure
// the results panel, because their height sets its cap.
function iniciarRecolhiveis() {
  // a fold takes ZB_FOLD_MS to change the panel height, so the cap is measured on
  // the state change and once more after the animation lands (a fold that opens
  // the console shrinks the work area above it)
  const medir = () => {
    agendarSyncResultsCap();
    setTimeout(agendarSyncResultsCap, ZB_FOLD_MS + 40);
  };

  // title filter card: the whole card is the click target while collapsed
  const filterCard = document.getElementById('filterCard');
  if (filterCard) {
    marcarRecolhivel({
      body: document.getElementById('filterBody'),
      area: filterCard,
      btn: document.getElementById('btnFilterToggle'),
      aberto: true,
      handler: medir
    });
  }

  // download agent: the whole card is the area, the caret is the button
  const agentCard = document.getElementById('agentCard');
  if (agentCard) {
    marcarRecolhivel({
      body: document.getElementById('agentBody'),
      area: agentCard,
      btn: document.getElementById('btnAgentToggle'),
      // tokenAgente() is defined later in this file, so it cannot be read here:
      // start collapsed and let zbInitDownloadAgent() restore the saved choice
      aberto: false,
      handler: medir
    });
  }

  // export block inside playlist tools: only the toggle row is inert, so the
  // card itself stays a working area for the other tools
  const exportBox = document.getElementById('exportBox');
  if (exportBox) {
    const exportRow = document.getElementById('exportRow');
    marcarRecolhivel({
      body: exportBox,
      area: exportRow,
      btn: document.getElementById('btnExportToggle'),
      aberto: false,
      handler: medir
    });
  }

  // console: body is outside any card, opened by its plate head
  const consoleHead = document.getElementById('consolePlate');
  if (consoleHead) {
    marcarRecolhivel({
      body: document.getElementById('consoleBody'),
      area: consoleHead,
      btn: consoleHead.querySelector('[aria-controls="consoleBody"]'),
      aberto: false,
      handler: medir
    });
  }
}

document.addEventListener('DOMContentLoaded', () => {
  if (typeof window.fetchWithTimeout !== 'function') {
    log('[fatal] main.js not loaded');
    return;
  }

  const urlInput = document.getElementById('url');
  if (urlInput && !document.getElementById('btnClearUrl')) {
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.id = 'btnClearUrl';
    clearBtn.className = 'btn-url-clear';
    clearBtn.title = 'clear url';
    clearBtn.setAttribute('aria-label', 'clear url');
    clearBtn.innerHTML = '<i class="ph ph-x" aria-hidden="true"></i>';
    clearBtn.onclick = limparUrlSpotify;

    // Wraps the url input so the small clear button sits beside the field.
    const row = document.createElement('div');
    row.className = 'url-row';
    urlInput.parentNode.insertBefore(row, urlInput);
    row.appendChild(urlInput);
    row.appendChild(clearBtn);
  }

  keywordsExclusao = lerKeywordsExclusao();
  linksCache = lerLinkCache();
  renderPillsKeywords();
  ligarPillBox('kwPillsBox', 'cfgExcludeKeywords');
  ligarPillBox('suffixPillsBox', 'cfgSuffixInput');
  preencherUrlPlaylist();
  iniciarHistoricoUrls();
  preencherYtKey();
  preencherJinaKey();

  const scanInput = document.getElementById('scanFolderInput');
  if (scanInput) scanInput.addEventListener('change', onPastaSelecionada);

  // draws the placeholder rows so the results panel is shaped before any load
  render();

  // every collapsible block: hover opens, 0.5s off closes
  iniciarRecolhiveis();

  // panel height changes with the viewport: re-measure the cap and the ghost rows
  // (the initial pass already happened inside render() above)
  window.addEventListener('resize', agendarSyncResultsCap);

  // escape leaves the fullscreen list, the same way it leaves a modal
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const card = document.getElementById('resCard');
    if (card && card.classList.contains('is-fullscreen')) alternarTelaCheia();
  });

  // fonts and icons change the controls column height after first paint
  window.addEventListener('load', agendarSyncResultsCap);
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(agendarSyncResultsCap).catch(() => {});
  }

  // download agent lives in extractor-download.js (same globals, own file).
  // It restores the saved open/closed choice, so it runs AFTER the collapsible
  // setup above and is wrapped: a throw here must never undo that setup.
  try {
    if (window.zbInitDownloadAgent) window.zbInitDownloadAgent();
  } catch (e) {
    log(`[err] agent init: ${e.message}`);
  }
});

function limparUrlSpotify() {
  const urlInput = document.getElementById('url');
  if (urlInput) urlInput.value = '';
  // clearing the field also clears the stored link, otherwise it returns on reload
  salvarUrlPlaylist();
  mostrarToast('spotify url cleared');
}

function limparLog() { document.getElementById('debugLog').value = ''; }
function copiarLog() { window.copyText(document.getElementById('debugLog').value, "log copied!"); }

function getId(url) {
  const m = url.match(/playlist\/([a-zA-Z0-9]+)/);
  return m ? m[1] : null;
}

// Shared timeout wrapper provided by main.js.
const fetchRapido = window.fetchWithTimeout;

async function extrair() {
  const url = document.getElementById('url').value.trim();
  const status = document.getElementById('status');
  const btn = document.getElementById('btnLoad');

  // a new run always starts from a clean readout: no red left over from last time
  status.dataset.error = '0';

  // a youtube / youtube music playlist link needs no search at all: the tracks
  // arrive already carrying their links, see carregarPlaylistYt()
  const playlistYt = detectarPlaylistYt(url);
  if (playlistYt) {
    salvarHistoricoUrl(url);
    await carregarPlaylistYt(playlistYt, btn);
    return;
  }

  // a soundcloud set (or a single track) already carries its links: no search
  const playlistSc = detectarSoundcloud(url);
  if (playlistSc) {
    salvarHistoricoUrl(url);
    await carregarPlaylistSc(playlistSc, btn);
    return;
  }

  const id = getId(url);

  if (!id) {
    falharStatus('invalid link: paste a spotify, youtube or soundcloud link.');
    return;
  }

  // only a link that passed the check enters the history
  salvarHistoricoUrl(url);

  // spotify route: from here on the list is search-based again
  playlistYtOrigem = false;
  playlistScOrigem = false;

  if (btn) { btn.disabled = true; btn.dataset.tip = 'loading...'; }

  nomePlaylist = "playlist";
  mostrarStatusPlano("extracting playlist...");
  try {
    await semApi(id);
  } catch (e) {
    status.dataset.warn = '0';
    falharStatus(`error: ${e.message}`);
    log(`erro na extraÃ§Ã£o: ${e.message}`);
  } finally {
    if (btn) { btn.disabled = false; delete btn.dataset.tip; }
  }
}

function limparTextoSpotify(str) {
  return str.replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/^E\s+/, '').toLowerCase();
}

function extrairDados(raw) {
  if (raw.includes("### ") && raw.includes("#### ")) {
    const tm = raw.match(/Title:\s*(.+)/i);
    if (tm) nomePlaylist = tm[1].trim().toLowerCase();
    const rx = /(?:^\d+\.\s*)?###\s+([^\n\r]+)[\s\r\n]+####\s+([^\n\r]+)/gm;
    const faixas = [];
    let m;
    while ((m = rx.exec(raw)) !== null) {
      faixas.push(criarObjetoMusica(faixas.length + 1, m[1], m[2]));
    }
    return faixas;
  }
  return [];
}

function criarObjetoMusica(num, tit, art) {
  return {
    num: num,
    titulo: limparTextoSpotify(tit),
    artista: limparTextoSpotify(art),
    selecionada: true,
    linkUrl: null,        // the resolved link, whatever the provider (see linkSource)
    ytTitle: null,
    ytChannel: null,
    ytArt: false,
    scUrl: null,        // permalink from a soundcloud set: the fallback when youtube fails
    linkSource: null,   // null | 'youtube' | 'soundcloud'
    artistaOk: true,
    tituloOk: true,
    dl: null,
    erroYt: false 
  };
}


function atualizarContador() {
  const sel = musicasGlobal.filter(m => m.selecionada).length;
  const comYt = musicasGlobal.filter(m => m.selecionada && m.linkUrl).length;
  document.getElementById('selCount').innerText = `${sel} selected (link: ${comYt})`;
}

// The two actions at the foot of the list follow `musicasGlobal`, so an empty
// list reads the same everywhere: no rows, nothing to act on.
// The download button belongs to download.js (agent + platform), so it is only
// ever turned off here, never back on.
function sincronizarBotoesLista() {
  const btnYt = document.getElementById('btnYt');
  if (btnYt) btnYt.disabled = !musicasGlobal.length;

  const btnDl = document.getElementById('btnDl');
  if (btnDl && !musicasGlobal.length) btnDl.disabled = true;
}

function toggleItem(num, ev) {
  if (ev && (ev.target.tagName === 'A' || ev.target.tagName === 'BUTTON' || ev.target.closest('button') || ev.target.dataset?.retry)) return;
  const item = musicasGlobal.find(m => m.num === num);
  if (item && !item.jaTenho) item.selecionada = !item.selecionada;
  render();
}

function selecionarTodas(estado) {
  const q = document.getElementById('busca').value.toLowerCase();
  musicasGlobal.forEach(m => {
    if (m.jaTenho) return;
    if (!q || m.titulo.toLowerCase().includes(q) || m.artista.toLowerCase().includes(q)) {
      m.selecionada = estado;
    }
  });
  render();
}

// "only selected" is a latched switch in the toolbar (aria-pressed), not a checkbox
let somenteMarcadas = false;

function toggleSomenteMarcadas() {
  somenteMarcadas = !somenteMarcadas;

  const btn = document.getElementById('btnOnlySelected');
  if (btn) btn.setAttribute('aria-pressed', somenteMarcadas ? 'true' : 'false');

  render();
}

function copiarLinkUnico(num, ev) {
  if (ev) ev.stopPropagation();
  const m = musicasGlobal.find(x => x.num === num);
  if (!m) return;

  let links = [];
  if (m.linkUrl) links.push(m.linkUrl);

  if (links.length === 0) {
    mostrarToast("no link to copy yet!");
    return;
  }

  window.copyText(links.join('\n'), `link #${m.num} copied!`);
}

// Ghost rows keep the results panel shaped before a playlist is loaded, so the
// page never shows a blank column next to the controls. Rows always use flex to
// share the list height; `placeholderCount` is adjusted by fitPlaceholderRows().
let placeholderCount = 7;

function renderPlaceholderRows(total = 7) {
  const linhas = Array.from({ length: total }, (_, i) => `
    <li class="track-item skeleton" aria-hidden="true">
      <span class="skeleton-box skeleton-check"></span>
      <span class="num">${i + 1}</span>
      <div class="info">
        <span class="skeleton-bar skeleton-title"></span>
        <span class="skeleton-bar skeleton-artist"></span>
      </div>
      <span class="skeleton-box skeleton-badge"></span>
    </li>
  `).join('');

  return `<li class="track-item empty">no playlist loaded yet. paste a spotify, youtube or soundcloud link and hit load playlist.</li>${linhas}`;
}

// Keeps the ghost rows close to the height of a real track row (~47px): the
// count follows the panel height instead of stretching a few rows into fat bars.
// The hint row takes ~40px of the list, so it is discounted first.
function fitPlaceholderRows() {
  if (musicasGlobal.length) return;
  if (window.matchMedia('(max-width: 1024px)').matches) return;

  const lista = document.getElementById('lista');
  if (!lista || !lista.clientHeight) return;

  const total = Math.min(40, Math.max(1, Math.round((lista.clientHeight - 40) / 47)));
  if (total === placeholderCount) return;

  placeholderCount = total;
  render();
}

function render() {
  document.getElementById('pTitle').innerText = nomePlaylist.toLowerCase();
  const q = document.getElementById('busca').value.toLowerCase();
  const apenasMarcadas = somenteMarcadas;
  const visiveis = apenasMarcadas ? musicasGlobal.filter(m => m.selecionada) : musicasGlobal;
  const filtradas = visiveis.filter(m =>
    m.titulo.toLowerCase().includes(q) || m.artista.toLowerCase().includes(q)
  );

  // the whole selection toolbar is playlist-only: nothing to act on with an empty list
  const toolbar = document.getElementById('trackToolbar');
  if (toolbar) toolbar.hidden = !musicasGlobal.length;

  const lista = document.getElementById('lista');
  if (!musicasGlobal.length) {
    lista.innerHTML = renderPlaceholderRows(placeholderCount);
    // the row count follows the panel height, measured by syncResultsCap
    agendarSyncResultsCap();
    atualizarContador();
    updateToolsVisibility();
    sincronizarBotoesLista();
    return;
  }

  lista.innerHTML = filtradas.map(m => {
    let badgeYt = `<span class="yt-badge" id="badge-yt-${m.num}">no link</span>`;
    if (m.linkUrl) {
      // the resolved link names its provider, so a soundcloud link is never read
      // as a youtube one
      const rotulo = m.linkSource === 'soundcloud' ? 'sc link' : 'yt link';
      badgeYt = `<a href="${m.linkUrl}" target="_blank" class="yt-badge ok" onclick="event.stopPropagation()">${rotulo}</a>`;
    } else if (m.erroYt) {
      // hover report: every term tried and why nothing was accepted
      const relatorio = Array.isArray(m.diag) && m.diag.length ? m.diag.join('\n') : 'search failed';
      badgeYt = `<span class="yt-badge err" id="badge-yt-${m.num}" data-retry="true" role="button" tabindex="0" title="${window.escapeHtml(relatorio)}" aria-label="retry search: ${window.escapeHtml(relatorio)}" onclick="tentarUnica(${m.num}, 'yt')">error (retry)</span>`;
    }

    let ytDetailsHtml = '';
    if (m.ytTitle && m.ytChannel) {
      // channel on its own line: a long video title must not hide it
      ytDetailsHtml = `
        <div class="yt-meta">
          <span><span class="yt-meta-key">${m.linkSource === 'soundcloud' ? 'source:' : 'video:'}</span> ${window.escapeHtml(m.ytTitle)}</span>
          <span><span class="yt-meta-key">channel:</span> ${window.escapeHtml(m.ytChannel)}</span>
        </div>
      `;
    }

    let changeVideoBtn = '';
    if (isAdmin && m.linkUrl) {
      changeVideoBtn = `<button class="copy-btn" onclick="alterarVideoManual(${m.num}, event)" title="change video"><i class="ph ph-pencil-simple" aria-hidden="true"></i></button>`;
    }

    const ownedBadge = m.jaTenho ? `<span class="owned-badge">owned</span>` : '';
    // official label upload picked by priorizarArtTracks()
    const artBadge = m.ytArt ? `<span class="art-badge">art track</span>` : '';
    // resolved link whose artist and/or title is absent from the video: review it
    const faltandoVideo = [];
    if (m.artistaOk === false) faltandoVideo.push('artist');
    if (m.tituloOk === false) faltandoVideo.push('title');
    const avisoVideo = (m.linkUrl && faltandoVideo.length)
      ? `<span class="artist-warn" role="img" aria-label="${faltandoVideo.join(' and ')} not found in the video" title="${faltandoVideo.join(' and ')} not found in the video"><i class="ph ph-warning" aria-hidden="true"></i></span>`
      : '';
    // download state lives in extractor-download.js: one hook keeps it out of here
    const dlBadge = window.zbDlBadgeHtml ? window.zbDlBadgeHtml(m) : '';

    return `
      <li id="track-${m.num}" class="track-item ${m.selecionada ? 'selected' : ''} ${m.jaTenho ? 'owned' : ''}" onclick="toggleItem(${m.num}, event)">
        <input type="checkbox" ${m.selecionada ? 'checked' : ''} ${m.jaTenho ? 'disabled' : ''} onclick="event.stopPropagation(); toggleItem(${m.num})">
        <span class="num">${m.num}</span>
        <div class="info" style="flex-grow: 1; overflow: hidden;">
          <div class="title">${window.escapeHtml(m.titulo)}</div>
          <div class="artist">${window.escapeHtml(m.artista)}</div>
          ${ytDetailsHtml}
        </div>
        <div class="badges-container" style="display: flex; align-items: center; gap: 6px;">
          ${dlBadge}
          ${ownedBadge}
          ${avisoVideo}
          ${artBadge}
          ${badgeYt}
          ${changeVideoBtn}
          ${m.linkUrl ? `<button class="copy-btn" onclick="copiarLinkUnico(${m.num}, event)" title="copy link"><i class="ph ph-copy" aria-hidden="true"></i></button>` : ''}
        </div>
      </li>
    `;
  }).join('');

  // playlist loaded but nothing matches the search: say it instead of leaving a bare box
  if (!filtradas.length) {
    const vazio = apenasMarcadas
      ? (q ? `no selected tracks match "${window.escapeHtml(q)}"` : 'no selected tracks.')
      : `no tracks match "${window.escapeHtml(q)}"`;
    lista.innerHTML = `<li class="track-item empty">${vazio}</li>`;
  }

  atualizarContador();
  updateToolsVisibility();
  sincronizarBotoesLista();
}


function copiarApenasLinks() {
  const urls = musicasGlobal
    .filter(m => m.selecionada)
    .map(m => m.linkUrl)
    .filter(url => url); 

  if (!urls.length) return mostrarToast("no links generated for selected tracks!");
  window.copyText(urls.join('\n'), "links copied!");
}

function baixarTxt() {
  const linhas = musicasGlobal.filter(m => m.selecionada).map(m => {
    let texto = `${m.num}. ${m.titulo} - ${m.artista}`;
    if (m.linkUrl) texto += `\n   ðŸ“º link: ${m.linkUrl}`;
    return texto;
  }).join('\n\n');
  
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([linhas], { type: 'text/plain;charset=utf-8' }));
  a.download = `${window.sanitizeFileName(nomePlaylist).replace(/\s+/g, '_')}_extracao.txt`;
  a.click();
  mostrarToast(".txt downloaded!");
}

// ==========================================
// PLAYLIST TOOLS (public)
// ==========================================
function updateToolsVisibility() {
  const toolsCard = document.getElementById('toolsCard');
  if (!toolsCard) return;

  const antes = toolsCard.style.display;
  const agora = musicasGlobal.length ? 'block' : 'none';
  toolsCard.style.display = agora;

  // the tools card sets the controls column height, so the panel cap follows it
  if (antes !== agora) agendarSyncResultsCap();
}

// Marca apenas as faixas que falharam. The switch lives in the track toolbar
// above the list; retry failed is selection-blind, but this one is the explicit
// "show me only the failures" action.
function selecionarFalhas() {
  const falhas = musicasGlobal.filter(m => m.erroYt && !m.jaTenho);
  if (!falhas.length) return mostrarToast('no failed tracks found!');

  musicasGlobal.forEach(m => { m.selecionada = false; });
  falhas.forEach(m => { m.selecionada = true; });

  render();
  mostrarToast(`checked ${falhas.length} failed tracks!`);
}

// Inverte a seleÃ§Ã£o das faixas visÃ­veis (respeitando o filtro de busca).
function inverterSelecao() {
  const q = document.getElementById('busca').value.toLowerCase();
  let alteradas = 0;

  musicasGlobal.forEach(m => {
    if (m.jaTenho) return;
    if (q && !m.titulo.toLowerCase().includes(q) && !m.artista.toLowerCase().includes(q)) return;
    m.selecionada = !m.selecionada;
    alteradas++;
  });

  render();
  mostrarToast(`inverted ${alteradas} tracks`);
}

// Retry is selection-blind on purpose: every track without a link (or marked as
// failed) is tried again, checked or not. Owned tracks stay out â€” they are not
// part of this run.
async function retentarFalhas() {
  if (window.__zbBatchRunning) { mostrarToast('already running'); return; }
  window.__zbBatchRunning = true;

  const falhas = musicasGlobal.filter(m => !m.jaTenho && (m.erroYt || !m.linkUrl));
  if (!falhas.length) {
    window.__zbBatchRunning = false;
    return mostrarToast('no failed tracks to retry!');
  }

  const status = document.getElementById('status');
  const usarYtMusic = document.getElementById('chkYtMusic').checked;
  const cfg = getAdminCfg();
  const delayMs = isAdmin ? cfg.delayMs : Math.max(cfg.delayMs, 1000);

  let feitas = 0;
  zbProgressoMostrar('links', 'retrying failed links', `0/${falhas.length}`);
  descartesFiltro = 0;
  mostrarStatusPlano(`retrying ${falhas.length} failed tracks...`);

  for (const m of falhas) {
    status.innerText = `retrying (${feitas}/${falhas.length}): ${m.titulo}`;

    try {
      await prepararRetry(m);
      const res = await acharVideoAutomatico(m);
      if (res && (res.id || res.url)) {
        aplicarLinkYt(m, res, usarYtMusic);
        log(`[ok] [retry] faixa #${m.num} link encontrado: ${m.linkUrl}`);
        enfileirarDownloadAuto(m);
      } else {
        // nothing accepted: the track has to keep its failed state, otherwise the
        // retry itself would hide it from the next run
        m.erroYt = true;
      }
    } catch (e) {
      m.erroYt = true;
      log(`[err] retry faixa #${m.num}: ${e.message}`);
    }

    feitas++;
    zbProgressoAtualizar('links', (feitas / falhas.length) * 100, `${feitas}/${falhas.length} Â· ${m.titulo}`);
    render();
    await sleep(delayMs);
  }

  zbProgressoEsconder('links');
  const restantes = musicasGlobal.filter(m => !m.jaTenho && m.erroYt).length;
  mostrarStatusPlano(`retry complete (${falhas.length - restantes} ok, ${restantes} failed)`);
  salvarLinkCache();
  mostrarToast(`retried ${falhas.length} tracks`);
  if (descartesFiltro > 0) mostrarToast(`${descartesFiltro} videos discarded by title filter`);
  window.__zbBatchRunning = false;
}

// Destructive on purpose, so the modal spells out what is lost: the links, the
// picks and the cache entries behind them.
async function resetarLinks() {
  if (!musicasGlobal.length) return mostrarToast('no playlist loaded!');

  const comLink = musicasGlobal.filter(m => m.linkUrl).length;
  if (!comLink) return mostrarToast('no links to reset in this playlist');

  const confirmado = await window.showCustomModal({
    title: 'reset links?',
    message: `this clears the ${comLink} generated link(s) of "${nomePlaylist}".\n\nthe youtube links, the chosen video details (title, channel, art track, artist/title warnings) and the saved cache for these tracks are deleted. the tracks stay selected.\n\nyou will need to run generate links again to get them back.`
  });

  if (!confirmado) return;

  musicasGlobal.forEach(m => {
    m.linkUrl = null;
    m.ytTitle = null;
    m.ytChannel = null;
    m.ytArt = false;
    m.artistaOk = true;
    m.tituloOk = true;
    m.erroYt = false;
    // reset also forgets the cached picks, otherwise the next run would just
    // hand back the same links without searching again
    delete linksCache[chaveLinkYt(m)];
  });

  salvarLinkCache();
  render();
  log('[info] all generated links reset (cache entries dropped).');
  mostrarToast('all links reset!');
}

// Wipes every link saved in localStorage (the whole browser cache), not only the
// links of the playlist that happens to be open.
async function limparCacheLinks() {
  const confirmado = await window.showCustomModal({
    title: 'clear saved links',
    message: 'delete every youtube link saved in this browser?'
  });

  if (!confirmado) return;

  linksCache = {};
  // salvarLinkCache() cancels the pending debounce and rewrites the key (with its
  // try/catch), so the storage ends up empty instead of holding stale entries
  salvarLinkCache();
  mostrarToast('saved links cleared!');
}

// Normaliza nomes de arquivos/tÃ­tulos para comparar sem acento, extensÃ£o ou pontuaÃ§Ã£o.
function normalizarNome(valor) {
  return (valor || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function nomePresente(nomes, alvo) {
  if (!alvo) return false;
  if (nomes.includes(alvo)) return true;
  if (alvo.length < 8) return false;
  return nomes.some(n => n.includes(alvo));
}

function escanearPasta() {
  const input = document.getElementById('scanFolderInput');
  if (input) input.click();
}

// ---- owned files run through the same pill editor as the exclude keywords:
// one pill per local file name, x removes it, enter adds what is typed.
let ownedFiles = [];

// A file name keeps its spaces and accents (it is a file, not a keyword), so the
// keyword normalizer is not reused here. Only the extension and the runs of
// whitespace go.
function normalizarArquivoLocal(valor) {
  return String(valor == null ? '' : valor)
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// The scan can bring a thousand names. A wall of pills is unreadable and makes
// the plate grow without limit, so the plate shows one summary line and the names
// live in a pop-up. The editor beside it keeps only its input: typing still adds.
function renderPillsOwned() {
  const box = document.getElementById('ownedPillsBox');
  const input = document.getElementById('exclusionInput');
  const btn = document.getElementById('btnOwnedView');
  const count = document.getElementById('ownedCount');
  if (!box || !input) return;

  // no pills here any more (the keyword editors still use them)
  box.querySelectorAll('.pill').forEach(pill => pill.remove());

  if (btn) btn.hidden = !ownedFiles.length;

  if (count) {
    count.textContent = ownedFiles.length
      ? `${ownedFiles.length} local file${ownedFiles.length > 1 ? 's' : ''} listed.`
      : 'enter adds a file name. scan folder fills it from disk.';
  }
}

// The list itself, in a card sized so a thousand names scroll inside it instead
// of growing it off the screen. Same contract as showCustomModal: overlay, the
// page behind goes inert, Escape closes, focus returns to the button that opened
// it. ids inside the pop-up are read through the overlay, never by getElementById.
function abrirListaOwned() {
  if (!ownedFiles.length) return;

  const overlay = document.createElement('div');
  overlay.className = 'custom-modal-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'ownedTitle');

  overlay.innerHTML = `
    <div class="custom-modal-card is-wide">
      <h3 class="section-title" id="ownedTitle">local files</h3>
      <p class="custom-modal-msg" data-owned-msg></p>
      <ul class="owned-list" data-owned-list></ul>
      <div class="custom-modal-actions">
        <button type="button" id="ownedClose" class="btn-modal-cancel">close</button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  const lista = overlay.querySelector('[data-owned-list]');
  const msg = overlay.querySelector('[data-owned-msg]');
  const card = overlay.querySelector('.custom-modal-card');

  const pintar = () => {
    if (msg) msg.textContent = `${ownedFiles.length} file${ownedFiles.length > 1 ? 's' : ''} listed. x removes one.`;
    if (lista) {
      lista.innerHTML = ownedFiles.map(nome => `
        <li class="owned-item">
          <span class="owned-name">${window.escapeHtml(nome)}</span>
          <button type="button" class="pill-x" data-remove="${window.escapeHtml(nome)}" aria-label="remove ${window.escapeHtml(nome)}"><i class="ph ph-x" aria-hidden="true"></i></button>
        </li>
      `).join('');
    }
  };
  pintar();

  // focus goes back to whatever opened the pop-up, so the keyboard flow continues
  const opener = document.activeElement;
  const background = [document.querySelector('main'), document.querySelector('.app-header')].filter(Boolean);
  background.forEach(el => el.setAttribute('inert', ''));

  let fechado = false;
  const fechar = () => {
    if (fechado) return;
    fechado = true;
    document.removeEventListener('keydown', onKeydown);
    background.forEach(el => el.removeAttribute('inert'));
    overlay.remove();
    if (opener && typeof opener.focus === 'function') opener.focus();
  };

  // escape is the expected way out of a dialog
  const onKeydown = (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    fechar();
  };
  document.addEventListener('keydown', onKeydown);

  overlay.querySelector('#ownedClose').addEventListener('click', fechar);
  // clicking the dimmed area closes it; clicking inside the card does not
  overlay.addEventListener('click', (ev) => { if (ev.target === overlay) fechar(); });

  lista.addEventListener('click', (ev) => {
    const alvo = ev.target.closest('[data-remove]');
    if (!alvo) return;
    removerOwned(alvo.dataset.remove);
    if (!ownedFiles.length) return fechar();
    pintar();
  });

  card.tabIndex = -1;
  card.focus();
}

function adicionarOwned(lista) {
  let mudou = false;

  [].concat(lista).forEach(bruto => {
    const nome = normalizarArquivoLocal(bruto);
    if (!nome) return;
    // same file scanned twice must not become two pills
    if (ownedFiles.some(n => n.toLowerCase() === nome.toLowerCase())) return;
    ownedFiles.push(nome);
    mudou = true;
  });

  if (mudou) renderPillsOwned();
  return mudou;
}

function removerOwned(nome) {
  const antes = ownedFiles.length;
  ownedFiles = ownedFiles.filter(n => n !== nome);
  if (ownedFiles.length === antes) return;

  renderPillsOwned();
  const input = document.getElementById('exclusionInput');
  if (input) input.focus();
}

// enter or comma commits; a pasted block splits on newlines and commas
function ownedCommitInput() {
  const input = document.getElementById('exclusionInput');
  if (!input || !input.value.trim()) return;

  const texto = input.value;
  input.value = '';
  adicionarOwned(texto.split(/[,;\n]/));
}

function ownedKeydown(ev) {
  if (ev.key === 'Enter' || ev.key === ',') {
    ev.preventDefault();
    ownedCommitInput();
    return;
  }

  if (ev.key === 'Backspace' && !ev.target.value && ownedFiles.length) {
    ev.preventDefault();
    removerOwned(ownedFiles[ownedFiles.length - 1]);
  }
}

function ownedPaste(ev) {
  const dados = ev.clipboardData || window.clipboardData;
  const texto = dados ? dados.getData('text') : '';
  if (!texto || !/[,;\n]/.test(texto)) return;

  ev.preventDefault();
  adicionarOwned(texto.split(/[,;\n]/));
}

// Only audio files count as "already owned". A VirtualDJ folder also carries
// .vdjstems, cue sheets and artwork, and those never match a track title.
const EXTENSOES_AUDIO = ['mp3', 'wav', 'flac', 'm4a', 'aac', 'aiff', 'aif', 'alac', 'ogg', 'oga', 'opus', 'wma'];
const RE_EXTENSAO_AUDIO = new RegExp(`\\.(${EXTENSOES_AUDIO.join('|')})$`, 'i');

function onPastaSelecionada(event) {
  const files = event.target.files;
  if (!files || !files.length) return;

  const nomes = [];
  for (let i = 0; i < files.length; i++) {
    const nome = files[i].name;
    if (RE_EXTENSAO_AUDIO.test(nome)) nomes.push(nome);
  }

  // the scan adds to the list instead of replacing it: a second folder must not
  // wipe the names the user typed by hand
  adicionarOwned(nomes);

  const ignorados = files.length - nomes.length;
  log(`[info] pasta escaneada: ${nomes.length} arquivo(s) de audio${ignorados ? ` (${ignorados} ignorado(s))` : ''}.`);
  mostrarToast(`scanned ${nomes.length} audio files${ignorados ? ` (${ignorados} ignored)` : ''}`);

  event.target.value = '';
}

// Marca (sem apagar nada) as faixas que jÃ¡ existem na biblioteca local.
function aplicarFiltroExclusao() {
  if (!musicasGlobal.length) return mostrarToast('no playlist loaded!');
  if (!ownedFiles.length) return mostrarToast('type a file name or scan a folder first!');

  const nomes = ownedFiles.map(normalizarNome).filter(Boolean);
  if (!nomes.length) return mostrarToast('no valid names found!');

  let marcadas = 0;

  musicasGlobal.forEach(m => {
    const titulo = normalizarNome(m.titulo);
    const completo = normalizarNome(`${m.artista} ${m.titulo}`);
    const jaTem = nomePresente(nomes, titulo) || nomePresente(nomes, completo);

    m.jaTenho = jaTem;
    if (jaTem) {
      m.selecionada = false;
      marcadas++;
    }
  });

  render();
  log(`[info] filtro "jÃ¡ tenho": ${marcadas} faixas marcadas como owned.`);
  mostrarToast(marcadas ? `marked ${marcadas} tracks as owned` : 'no owned tracks matched');
}

// Exporta a seleÃ§Ã£o como "artista - titulo | url". The single copy action of the
// export list: it replaces the old auto-copy loop.
function copiarTudo() {
  const faixas = musicasGlobal.filter(m => m.selecionada && m.linkUrl);
  if (!faixas.length) return mostrarToast('no generated links for selected tracks!');

  const texto = faixas.map(m => `${m.artista} - ${m.titulo} | ${m.linkUrl}`).join('\n');
  window.copyText(texto, `copied ${faixas.length} tracks!`);
}

// The export block now folds through marcarRecolhivel() (iniciarRecolhiveis),
// which owns both the click and the hover. Nothing to do from the markup.

function baixarCsv() {
  const faixas = musicasGlobal.filter(m => m.selecionada);
  if (!faixas.length) return mostrarToast('select at least 1 track!');

  const escapar = (valor) => `"${String(valor == null ? '' : valor).replace(/"/g, '""')}"`;
  const linhas = ['num,titulo,artista,yt_url,yt_title,yt_channel'];

  faixas.forEach(m => {
    linhas.push([m.num, m.titulo, m.artista, m.linkUrl || '', m.ytTitle || '', m.ytChannel || ''].map(escapar).join(','));
  });

  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([linhas.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  a.download = `${window.sanitizeFileName(nomePlaylist).replace(/\s+/g, '_')}_extracao.csv`;
  a.click();
  mostrarToast('.csv downloaded!');
}


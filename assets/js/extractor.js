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
// made them — an empty list is a real choice and is never re-seeded.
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
    log('[warn] não foi possível salvar as keywords de exclusão.');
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
    log('[warn] não foi possível salvar a url da playlist.');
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
    log(`[warn] histórico de urls não salvo: ${e.message}`);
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

// Every keyword check goes through here: the video title AND the channel both
// count, because "karaoke"/"podcast" often lives in the channel and not in the
// title. Both sides go through normalizarNome, so "video" drops "Vídeo"/"VIDEO"
// and "ao vivo" drops "Ao Vivo". Returns the keywords that matched (empty = clean).
function camposBloqueados(campos) {
  if (!keywordsExclusao.length) return [];

  const textos = campos.filter(Boolean).map(normalizarNome);
  if (!textos.length) return [];

  return keywordsExclusao.filter(k => k && textos.some(t => t.includes(k)));
}

// Drops blocked results and counts them for the batch toast.
function filtrarResultados(resultados) {
  if (!keywordsExclusao.length) return resultados;

  return resultados.filter(opt => {
    const bloqueio = camposBloqueados([opt.title, opt.channelTitle]);
    if (!bloqueio.length) return true;
    descartesFiltro++;
    log(`[filtro] descartado por keyword (${bloqueio.join(', ')}): "${opt.title}" / canal "${opt.channelTitle || '-'}"`);
    return false;
  });
}

// ==========================================
// ART TRACK PREFERENCE (public + admin)
// ==========================================
// Art tracks are the label-delivered uploads youtube builds from a release: the
// channel is "<artist> - topic" (localized as "- tópico") and the description
// carries the distributor credit ("provided to youtube by ..." / ℗).
// A plain "© 20xx" is NOT accepted: compilation channels ("now that's what i call
// music") carry it and used to be promoted to art track by mistake.
// Both backends run their candidates through priorizarArtTracks().
const ART_TRACK_CHANNEL = /\s-\s*(?:topic|t[óo]pico)\s*$/i;
const ART_TRACK_DESCRIPTION = /provided to youtube by|℗/i;

function ehArtTrack(opt) {
  if (!opt) return false;

  // the api returns the channel name as a field; the jina scrape carries it in
  // the markdown, so this single check covers both backends
  if (ART_TRACK_CHANNEL.test(String(opt.channelTitle || ''))) return true;

  return ART_TRACK_DESCRIPTION.test(String(opt.description || ''));
}

// Stable reorder: art tracks first, original order kept inside each group.
function priorizarArtTracks(resultados) {
  if (!Array.isArray(resultados)) return resultados;

  const artTracks = [];
  const demais = [];

  resultados.forEach(opt => {
    opt.artTrack = ehArtTrack(opt);
    (opt.artTrack ? artTracks : demais).push(opt);
  });

  return artTracks.concat(demais);
}

function listarArtistas(m) {
  return String(m.artista || '')
    .split(',')
    .map(normalizarNome)
    .filter(a => a && a !== 'unknown');
}

// Every piece of a credited artist has to show up in the video title or channel:
// "50 cent" needs both "50" and "cent". A "a, b" credit is checked artist by
// artist, because youtube often hosts the track on one of them only.
// This is the acceptance gate used by every search path.
function artistaTokens(m, opt) {
  const campos = [normalizarNome(opt.title), normalizarNome(opt.channelTitle)].filter(Boolean);
  if (!campos.length) return false;

  const artistas = listarArtistas(m);
  if (!artistas.length) return true;

  return artistas.some(artista => {
    const pedacos = artista.split(' ').filter(Boolean);
    return pedacos.every(pedaco => campos.some(campo => new RegExp(`\\b${pedaco}\\b`).test(campo)));
  });
}

// Full credited name present somewhere: this drives the yellow warning, not the
// acceptance (that one is token based).
function artistaNoVideo(m, opt) {
  const texto = normalizarNome(`${opt.title || ''} ${opt.channelTitle || ''}`);
  if (!texto) return false;

  const artistas = listarArtistas(m);
  if (!artistas.length) return true;

  return artistas.some(artista => new RegExp(`\\b${artista}\\b`).test(texto));
}

// Drops candidates that do not carry the artist at all, before anything is picked.
function filtrarPorArtista(m, resultados) {
  if (!Array.isArray(resultados) || !resultados.length) return resultados;

  return resultados.filter(opt => {
    if (artistaTokens(m, opt)) return true;
    log(`[filtro] descartado (artista): "${opt.title || ''}"`);
    return false;
  });
}

// Manual list (zarbig mode): valid picks first, the rest stays visible so a
// deliberate override is still possible.
function ordenarPorArtista(m, opcoes) {
  const ok = [];
  const resto = [];

  opcoes.forEach(opt => (artistaTokens(m, opt) ? ok : resto).push(opt));
  return ok.concat(resto);
}

// Spotify titles carry noise (feat, remaster, live, official audio): compare the
// significant words and accept the pick when at least half of them are there.
const TITULO_IGNORADOS = new Set([
  'the', 'and', 'of', 'feat', 'ft', 'with', 'vs', 'de', 'da', 'do', 'das', 'dos',
  'em', 'no', 'na', 'nos', 'nas', 'ao', 'vivo', 'live', 'remix', 'remaster',
  'remastered', 'version', 'edit', 'extended', 'radio', 'original', 'official',
  'audio', 'video', 'tema', 'part', 'pt'
]);

function tokensDoTexto(texto) {
  return normalizarNome(texto).split(' ').filter(Boolean);
}

function tituloNoVideo(m, opt) {
  const tokens = tokensDoTexto(m.titulo).filter(t => !TITULO_IGNORADOS.has(t));
  if (!tokens.length) return true;

  const alvo = new Set(tokensDoTexto(`${opt.title || ''} ${opt.channelTitle || ''}`));
  const achados = tokens.filter(t => alvo.has(t)).length;

  return achados / tokens.length >= 0.5;
}

// ==========================================
// YOUTUBE LINK CACHE (localStorage)
// ==========================================
// Only the picked video id plus the title/channel shown in the ui are kept: the
// url is rebuilt from the yt music toggle, so both link flavours stay valid.
// Key = normalized "artista|titulo", so the same track found in another playlist
// (or loaded again later) skips the whole search.
const LINK_CACHE_LIMIT = 2000;

let linksCache = {};
let linksCacheTimer = null;

function chaveLinkYt(m) {
  return `${normalizarNome(m.artista)}|${normalizarNome(m.titulo)}`;
}

function lerLinkCache() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.ytLinks);
    if (!raw) return {};

    const salvo = JSON.parse(raw);
    if (!salvo || typeof salvo !== 'object' || Array.isArray(salvo)) return {};

    // ignore anything that does not look like a youtube video id
    return Object.keys(salvo).reduce((mapa, chave) => {
      const item = salvo[chave];
      if (item && typeof item.id === 'string' && item.id.length === 11) {
        mapa[chave] = {
          id: item.id,
          title: typeof item.title === 'string' ? item.title : '',
          channel: typeof item.channel === 'string' ? item.channel : ''
        };
      }
      return mapa;
    }, {});
  } catch (e) {
    return {};
  }
}

function salvarLinkCache() {
  if (linksCacheTimer) {
    clearTimeout(linksCacheTimer);
    linksCacheTimer = null;
  }

  try {
    localStorage.setItem(STORAGE_KEYS.ytLinks, JSON.stringify(linksCache));
  } catch (e) {
    log(`[warn] cache de links não salvo: ${e.message}`);
  }
}

// drops the oldest entries once the cap is hit (object keys keep insertion order)
function podarLinkCache() {
  const chaves = Object.keys(linksCache);
  const excedente = chaves.length - LINK_CACHE_LIMIT;
  if (excedente <= 0) return;

  chaves.slice(0, excedente).forEach(chave => { delete linksCache[chave]; });
}

// batches write once per 800ms instead of once per track
function agendarSalvarLinkCache() {
  if (linksCacheTimer) return;
  linksCacheTimer = setTimeout(salvarLinkCache, 800);
}

function cachearLinkYt(m, opt) {
  if (!opt || !opt.id) return;

  linksCache[chaveLinkYt(m)] = {
    id: opt.id,
    title: opt.title || '',
    channel: opt.channelTitle || '',
    art: opt.artTrack === true || ehArtTrack(opt)
  };

  podarLinkCache();
  agendarSalvarLinkCache();
}

// Cached option for this track, or null. A cached video whose title or channel is
// now blocked by the exclude keywords is ignored, so the filter still wins.
function lerLinkYt(m) {
  const item = linksCache[chaveLinkYt(m)];
  if (!item) return null;

  const bloqueio = camposBloqueados([item.title, item.channel]);
  if (bloqueio.length) {
    log(`[filtro] link em cache descartado por keyword (${bloqueio.join(', ')}): "${item.title}" / canal "${item.channel || '-'}"`);
    return null;
  }

  return {
    id: item.id,
    title: item.title,
    channelTitle: item.channel,
    // cache entries written before the art track flag existed are still
    // classifiable by the "<artist> - topic" channel name
    artTrack: item.art === true || ehArtTrack({ channelTitle: item.channel }),
    thumbnail: `https://i.ytimg.com/vi/${item.id}/default.jpg`
  };
}

// Single place that writes a resolved link into a track. The youtube path also
// mirrors the pick to the link cache; the soundcloud path does not, because its
// permalink comes from the set itself, not from a search.
function aplicarLinkYt(m, opt, usarYtMusic) {
  // a soundcloud pick is not a search result: the permalink IS the link, there is
  // nothing to cache and "yt music" does not apply
  if (opt.provider === 'sc' && opt.url) {
    m.ytUrl = opt.url;
    m.ytTitle = opt.title || m.titulo;
    m.ytChannel = opt.channelTitle || m.artista;
    m.linkSource = 'soundcloud';
    m.ytArt = false;
    m.artistaOk = true;
    m.tituloOk = true;
    m.erroYt = false;
    return;
  }

  const prefixo = usarYtMusic ? "music.youtube.com" : "www.youtube.com";

  m.ytUrl = `https://${prefixo}/watch?v=${opt.id}`;
  m.ytTitle = opt.title;
  m.ytChannel = opt.channelTitle;
  m.ytArt = opt.artTrack === true || ehArtTrack(opt);
  m.artistaOk = artistaNoVideo(m, opt);
  m.tituloOk = tituloNoVideo(m, opt);
  m.linkSource = 'youtube';
  m.erroYt = false;

  cachearLinkYt(m, opt);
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
  mostrarToast(`${jinaAviso} — save your own key in ` + 'config › jina key');
  // the run header and the progress strip carry it too: a toast lasts 3s
  statusDeBusca(document.getElementById('status') ? document.getElementById('status').innerText : '');
  return true;
}

// the run header shows the quota warning next to the progress, since a toast lasts 3s
function statusDeBusca(texto) {
  const alvo = document.getElementById('status');
  if (!alvo) return;
  alvo.dataset.warn = jinaAviso ? '1' : '0';
  alvo.innerText = jinaAviso ? `${texto} · ${jinaAviso}` : texto;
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
    zbProgressoAtualizar('links', 0, `aguardando cota r.jina.ai (${rpm}/min)…`);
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
    log(`erro na extração: ${e.message}`);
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
    ytUrl: null,        // the resolved link, whatever the provider (see linkSource)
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

// ==========================================
// SPOTIFY PLAYLIST > 100 TRACKS (NO OAUTH)
// ==========================================
// The embed page ships an anonymous session token inside __NEXT_DATA__, and the
// web player graphql endpoint answers with it, so playlists above the embed's
// 100 track cap can be paged. cors: api-partner allows authorization/app-platform
// from any origin and r.jina.ai allows x-return-format, so no extra proxy is needed.
const SPOTIFY_CACHE_PREFIX = 'zb_spotify_cache_';
const SPOTIFY_EMBED_BASE = 'https://open.spotify.com/embed/playlist/';
const SPOTIFY_PATHFINDER = 'https://api-partner.spotify.com/pathfinder/v1/query';
const SPOTIFY_FETCH_PLAYLIST = {
  operation: 'fetchPlaylist',
  hash: '21ea11a6ac75a5f3e01fd365d29c18e0a4a8b7dc09f89bbb5d73910190c6acaf'
};
const SPOTIFY_PAGE_SIZE = 100;

// Pulls accessToken + expiration out of the embed __NEXT_DATA__ payload.
function extrairTokenEmbed(html) {
  if (!html) return null;

  const bloco = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  const json = bloco ? bloco[1] : html;

  let token = null;
  let expiraEm = 0;

  try {
    const sessao = JSON.parse(json)?.props?.pageProps?.state?.settings?.session;
    token = sessao?.accessToken || null;
    expiraEm = parseInt(sessao?.accessTokenExpirationTimestampMs, 10) || 0;
  } catch (e) {
    // regex fallback below handles a payload that the parser rejects
  }

  if (!token) {
    const m = json.match(/"accessToken":"([^"]+)"/);
    token = m ? m[1] : null;
  }
  if (!expiraEm) {
    const m = json.match(/"accessTokenExpirationTimestampMs":(\d+)/);
    expiraEm = m ? parseInt(m[1], 10) : 0;
  }

  return token ? { token: token, expiraEm: expiraEm } : null;
}

// Asks r.jina.ai for the raw embed html (not the markdown) to get the token.
// Three attempts: the anonymous reader throttles in bursts, so one refusal is
// usually noise, not a dead playlist.
const SPOTIFY_TENTATIVAS = 3;

async function buscarTokenSpoti(id) {
  const alvo = `${SPOTIFY_EMBED_BASE}${id}`;
  log('[info] [spotify] buscando token anônimo no embed (html)...');

  let ultimoErro = null;

  for (let tentativa = 1; tentativa <= SPOTIFY_TENTATIVAS; tentativa++) {
    try {
      const res = await fetchRapido(`https://r.jina.ai/${alvo}`, {
        headers: { 'X-Return-Format': 'html' },
        referrerPolicy: 'no-referrer'
      }, 25000);

      // jina answers 403/429 when the free tier throttles, and a 200 body can still
      // be a warning page: the token check decides, not the status code.
      const dados = extrairTokenEmbed(await res.text());
      if (dados) return dados;
      ultimoErro = new Error(`sem token no html (http ${res.status})`);
      log(`[warn] [spotify] token não encontrado (tentativa ${tentativa}/${SPOTIFY_TENTATIVAS}, http ${res.status}).`);
    } catch (e) {
      ultimoErro = e;
      log(`[warn] [spotify] token falhou (tentativa ${tentativa}/${SPOTIFY_TENTATIVAS}): ${e.message}`);
    }
    if (tentativa < SPOTIFY_TENTATIVAS) await sleep(1500);
  }

  throw new Error(`token anônimo indisponível após ${SPOTIFY_TENTATIVAS} tentativas (${ultimoErro ? ultimoErro.message : 'sem resposta'})`);
}

// One page of the playlist through the web player persisted query. A single
// network hiccup must not drop the whole playlist to the 100 track fallback, so
// the page is asked again before giving up.
async function buscarPaginaSpoti(id, token, offset) {
  const variables = JSON.stringify({
    uri: `spotify:playlist:${id}`,
    offset: offset,
    limit: SPOTIFY_PAGE_SIZE,
    enableWatchFeedEntrypoint: false
  });
  const extensions = JSON.stringify({
    persistedQuery: { version: 1, sha256Hash: SPOTIFY_FETCH_PLAYLIST.hash }
  });
  const url = `${SPOTIFY_PATHFINDER}?operationName=${SPOTIFY_FETCH_PLAYLIST.operation}`
    + `&variables=${encodeURIComponent(variables)}&extensions=${encodeURIComponent(extensions)}`;

  let ultimoErro = null;

  for (let tentativa = 1; tentativa <= SPOTIFY_TENTATIVAS; tentativa++) {
    try {
      const res = await fetchRapido(url, {
        headers: { 'Authorization': `Bearer ${token}`, 'app-platform': 'WebPlayer' },
        referrerPolicy: 'no-referrer'
      }, 25000);

      if (!res.ok) throw new Error(`pathfinder http ${res.status}`);

      const dados = await res.json();
      if (dados.errors && dados.errors.length) throw new Error(`pathfinder: ${dados.errors[0].message}`);

      const playlist = dados.data && dados.data.playlistV2;
      if (!playlist) throw new Error('pathfinder: playlist vazia');
      return playlist;
    } catch (e) {
      ultimoErro = e;
      log(`[warn] [spotify] página offset ${offset} falhou (tentativa ${tentativa}/${SPOTIFY_TENTATIVAS}): ${e.message}`);
      if (tentativa < SPOTIFY_TENTATIVAS) await sleep(1500);
    }
  }

  throw new Error(`pathfinder desistiu após ${SPOTIFY_TENTATIVAS} tentativas (${ultimoErro.message})`);
}

// itemV2/itemV3 -> the same { titulo, artista } shape the embed parser produces.
function normalizarFaixaSpoti(item) {
  const faixa = (item && (item.itemV2?.data || item.itemV3?.data)) || null;
  if (!faixa) return null;

  const titulo = faixa.name || (faixa.data && faixa.data.name);
  if (!titulo) return null;

  const artistas = (faixa.artists?.items || []).map(a => a && a.profile && a.profile.name).filter(Boolean);
  const doAlbum = (faixa.albumOfTrack?.artists?.items || []).map(a => a && a.profile && a.profile.name).filter(Boolean);

  return { titulo: titulo, artista: (artistas.length ? artistas : doAlbum).join(', ') || 'unknown' };
}

// Pages to the end. Anything unexpected throws so semApi can fall back to the embed parse.
async function extrairViaPathfinder(id) {
  const { token } = await buscarTokenSpoti(id);

  const faixas = [];
  let nome = null;
  let total = 0;
  let offset = 0;

  for (;;) {
    const playlist = await buscarPaginaSpoti(id, token, offset);
    if (!nome) nome = playlist.name || null;

    const pagina = playlist.content || {};
    const itens = pagina.items || [];
    total = pagina.totalCount || total;

    itens.forEach(item => {
      const faixa = normalizarFaixaSpoti(item);
      if (faixa) faixas.push(faixa);
    });

    if (itens.length < SPOTIFY_PAGE_SIZE) break;
    offset += SPOTIFY_PAGE_SIZE;
    if (total && offset >= total) break;
    if (offset >= 10000) break; // safety stop for a runaway loop
  }

  if (!faixas.length) throw new Error('pathfinder não retornou faixas');
  log(`[ok] [spotify] ${faixas.length} faixas via pathfinder (total ${total}).`);
  return { nome: nome, faixas: faixas };
}

function lerCacheSpoti(id) {
  try {
    const raw = sessionStorage.getItem(SPOTIFY_CACHE_PREFIX + id);
    if (!raw) return null;

    const salvo = JSON.parse(raw);
    if (!salvo || !Array.isArray(salvo.faixas) || !salvo.faixas.length) return null;
    return salvo;
  } catch (e) {
    return null;
  }
}

function salvarCacheSpoti(id, dados) {
  try {
    sessionStorage.setItem(SPOTIFY_CACHE_PREFIX + id, JSON.stringify(dados));
  } catch (e) {
    log('[warn] cache da sessão cheio; playlist não foi cacheada.');
  }
}

// Turns the { nome, faixas } payload into the page's music objects.
function aplicarPlaylistSpoti(dados) {
  if (dados.nome) nomePlaylist = dados.nome;
  musicasGlobal = dados.faixas.map((f, i) => criarObjetoMusica(i + 1, f.titulo, f.artista));
  render();
  mostrarStatusPlano(`${musicasGlobal.length} tracks loaded!`);
}

// The failure path: the reason stays in the readout, red, plus the console.
function falharStatus(motivo) {
  const status = document.getElementById('status');
  status.dataset.error = '1';
  status.innerText = motivo;
  window.mostrarToast(motivo);
}

// Route 2: embed markdown parse (spotify caps this one at 100 tracks).
async function extrairViaEmbed(id) {
  const target = `${SPOTIFY_EMBED_BASE}${id}`;
  const proxies = [
    { nome: "jina", url: `https://r.jina.ai/${target}` },
    { nome: "allorigins", url: `https://api.allorigins.win/get?url=${encodeURIComponent(target)}` }
  ];

  for (const p of proxies) {
    try {
      log(`buscando playlist via [${p.nome}]...`);
      const r = await fetchRapido(p.url, { referrerPolicy: "no-referrer" });
      if (!r.ok) continue;
      let txt = await r.text();
      if (p.nome === "allorigins") {
        try { txt = JSON.parse(txt).contents; } catch(ex){}
      }
      const dados = extrairDados(txt);
      if (dados && dados.length > 0) {
        musicasGlobal = dados;
        render();
        mostrarStatusPlano(`${dados.length} tracks loaded!`);
        log(`sucesso! ${dados.length} músicas extraídas.`);
        return true;
      }
    } catch(e) {
      log(`falha proxy ${p.nome}: ${e.message}`);
    }
  }

  return false;
}

async function semApi(id) {
  // same playlist loaded twice in one session reuses the sessionStorage copy
  const cache = lerCacheSpoti(id);
  if (cache) {
    aplicarPlaylistSpoti(cache);
    log(`[cache] ${cache.faixas.length} faixas restauradas da sessão.`);
    return;
  }

  // Three rounds over both routes before the user sees a failure. Route 1 (token +
  // pathfinder) has no 100 track cap; route 2 is the embed parse. A round only
  // stops early when one of them actually returns tracks.
  let ultimoErro = null;

  for (let tentativa = 1; tentativa <= SPOTIFY_TENTATIVAS; tentativa++) {
    if (tentativa > 1) {
      mostrarStatusPlano(`retrying playlist (${tentativa}/${SPOTIFY_TENTATIVAS})...`);
      await sleep(1500);
    }

    try {
      const dados = await extrairViaPathfinder(id);
      salvarCacheSpoti(id, dados);
      aplicarPlaylistSpoti(dados);
      return;
    } catch (e) {
      ultimoErro = e;
      log(`[warn] [spotify] pathfinder falhou (tentativa ${tentativa}/${SPOTIFY_TENTATIVAS}): ${e.message}`);
    }

    if (await extrairViaEmbed(id)) return;
  }

  throw new Error(`playlist load failed after ${SPOTIFY_TENTATIVAS} attempts (${ultimoErro ? ultimoErro.message : 'no response'}). check the link and try again.`);
}

// ==========================================
// YOUTUBE / YOUTUBE MUSIC PLAYLIST
// ==========================================
// A youtube playlist link needs no search: each entry already IS the video, so the
// list arrives with the links attached.
//
// Every shape the site hands out is accepted, with or without a scheme:
//   youtube.com/playlist?list=…          www.youtube.com/playlist?list=…
//   m.youtube.com/playlist?list=…        music.youtube.com/playlist?list=…
//   youtube.com/watch?v=…&list=…         music.youtube.com/watch?v=…&list=…
//   youtu.be/<video>?list=…              youtube.com/embed/videoseries?list=…
//   youtube-nocookie.com/embed/videoseries?list=…
// plus the noise a shared link carries (&si=, &pp=, &index=, &feature=share).
const YT_HOST = /^(?:www\.|m\.|music\.)?(?:youtube\.com|youtube-nocookie\.com|youtu\.be)$/;
const YT_LIST_ID = /^[A-Za-z0-9_-]{12,}$/; // PL…, OLAK5uy_…, RD…, UU…, LL…

function detectarPlaylistYt(valor) {
  const texto = String(valor || '').trim();
  if (!texto) return null;

  let alvo;
  try {
    // pasted without a scheme ("music.youtube.com/playlist?list=…")
    alvo = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(texto) ? texto : `https://${texto}`);
  } catch (e) {
    return null;
  }

  if (!YT_HOST.test(alvo.hostname)) return null;

  const listId = alvo.searchParams.get('list');
  return listId && YT_LIST_ID.test(listId) ? { listId: listId } : null;
}

// playlistItems refuses maxResults above 50, so a 224 track playlist is 5 pages and
// a bigger one simply keeps paging until nextPageToken runs out.
const YT_PAGE_SIZE = 50;

async function ytApi(caminho, params) {
  const key = getYtKey();
  if (!key) throw new Error('no youtube api key, save one in config');

  const qs = new URLSearchParams({ ...params, key: key });
  const res = await fetchRapido(`https://www.googleapis.com/youtube/v3/${caminho}?${qs}`, { referrerPolicy: 'no-referrer' }, 25000);

  if (!res.ok) {
    let motivo = `http ${res.status}`;
    try {
      const erro = await res.json();
      motivo = (erro.error && erro.error.errors && erro.error.errors[0] && erro.error.errors[0].reason)
        || (erro.error && erro.error.message) || motivo;
    } catch (e) {
      // a body without json keeps the status code as the reason
    }
    throw new Error(motivo);
  }

  return res.json();
}

// Title and credited artist split the way the row shows them: "artist - title"
// when the upload is labelled that way, otherwise the channel names the artist.
function separarTituloYt(video) {
  const bruto = String(video.title || '').trim();
  const partes = bruto.split(/\s+-\s+/);

  if (partes.length > 1 && partes[0] && partes.slice(1).join(' - ')) {
    return { artista: partes[0], titulo: partes.slice(1).join(' - ') };
  }

  const canal = String(video.channelTitle || '').replace(/\s*-\s*(?:topic|t[óo]pico)\s*$/i, '');
  return { artista: canal || 'youtube', titulo: bruto };
}

// Pages the whole playlist. `contentDetails.itemCount` is the size the playlist
// reports, so the final count is checked against it and any gap (a private or
// deleted entry comes back with no video id) is reported instead of hidden.
async function buscarPlaylistYt(listId) {
  const meta = await ytApi('playlists', { part: 'snippet,contentDetails', id: listId });
  const info = meta.items && meta.items[0];
  if (!info) throw new Error('playlist not found (private, deleted or wrong id)');

  const total = Number(info.contentDetails && info.contentDetails.itemCount) || 0;
  const videos = [];
  let pageToken = '';
  let paginas = 0;

  for (;;) {
    const dados = await ytApi('playlistItems', {
      part: 'snippet',
      playlistId: listId,
      maxResults: String(YT_PAGE_SIZE),
      ...(pageToken ? { pageToken: pageToken } : {})
    });

    (dados.items || []).forEach(item => {
      const s = item.snippet || {};
      const id = s.resourceId && s.resourceId.videoId;
      if (!id) return;
      videos.push({
        id: id,
        title: s.title || '',
        channelTitle: s.videoOwnerChannelTitle || s.channelTitle || '',
        description: s.description || ''
      });
    });

    paginas++;
    pageToken = dados.nextPageToken || '';
    if (!pageToken) break;
    mostrarStatusPlano(`loading youtube playlist... ${videos.length}/${total || '?'}`);
  }

  log(`[ok] [youtube] ${videos.length}/${total || '?'} faixas em ${paginas} página(s).`);
  if (total && videos.length !== total) {
    log(`[warn] [youtube] ${total - videos.length} faixa(s) fora da lista (privada, removida ou bloqueada na região).`);
  }

  return { nome: (info.snippet && info.snippet.title) || 'playlist', videos: videos, total: total };
}

async function carregarPlaylistYt(playlist, btn) {
  if (btn) { btn.disabled = true; btn.dataset.tip = 'loading...'; }

  try {
    mostrarStatusPlano('loading youtube playlist...');
    const dados = await buscarPlaylistYt(playlist.listId);
    const usarYtMusic = document.getElementById('chkYtMusic').checked;

    nomePlaylist = dados.nome;
    playlistYtOrigem = true;
    musicasGlobal = dados.videos.map((video, i) => {
      const partes = separarTituloYt(video);
      const m = criarObjetoMusica(i + 1, partes.titulo, partes.artista);
      // not a search result: the playlist entry IS the video, so the link is exact
      aplicarLinkYt(m, video, usarYtMusic);
      return m;
    });

    render();
    mostrarStatusPlano(`${musicasGlobal.length} tracks loaded with links!`);
    log(`[ok] [youtube] playlist "${dados.nome}": ${musicasGlobal.length} faixas com link.`);
  } catch (e) {
    falharStatus(`error: ${e.message}`);
    log(`erro na playlist do youtube: ${e.message}`);
  } finally {
    if (btn) { btn.disabled = false; delete btn.dataset.tip; }
  }
}

// ==========================================
// SOUNDCLOUD SOURCE (no key, no backend)
// ==========================================
// The set page ships its tracks inside window.__sc_hydration, and r.jina.ai hands
// that raw html back to a browser (soundcloud.com itself sends no CORS header, so
// the page cannot be read directly). Same mechanism the spotify token uses: no
// client_id, no oauth. A search on soundcloud has no such path and is not done.
const SC_HOST = /^(?:www\.|m\.)?soundcloud\.com$/i;
const SC_SET_PATH = /^\/[A-Za-z0-9_.-]+\/sets\/[A-Za-z0-9_.-]+$/;
const SC_TRACK_PATH = /^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SC_TIMEOUT_MS = 30000;

// ---- soundcloud proxy (cloudflare worker) --------------------------------
// The worker answers `GET ?url=<encodeURIComponent(target)>` with the raw body of
// the target, and only for the published origin (a page opened from disk sends
// Origin: null and gets 403). It carries the JSON endpoints: the set page itself
// ships only the first few tracks, the api has them all plus the play counts.
const SC_PROXY = EBASS_CFG.soundcloudProxy || {};
const SC_PROXY_BASE = SC_PROXY.base || '';
const SC_PROXY_TOKEN = SC_PROXY.token || '';
const SC_PROXY_TIMEOUT_MS = SC_PROXY.timeoutMs || 25000;
const SC_API = 'https://api-v2.soundcloud.com';
const SC_CLIENT_TTL_MS = 12 * 60 * 60 * 1000;
// one hard failure is enough: sixty tracks must not each wait for a dead proxy
let scProxyFalhou = null;

function proxyScDisponivel() {
  return !!(SC_PROXY_BASE && SC_PROXY_TOKEN);
}

async function buscarViaProxy(alvo) {
  const url = `${SC_PROXY_BASE}?url=${encodeURIComponent(alvo)}`;
  const res = await fetchRapido(url, {
    headers: { Authorization: `Bearer ${SC_PROXY_TOKEN}` },
    referrerPolicy: 'no-referrer'
  }, SC_PROXY_TIMEOUT_MS);

  const texto = await res.text();

  if (res.status === 401) throw new Error(`proxy/api rejected (401): ${texto.slice(0, 60) || 'no body'}`);
  if (res.status === 403) throw new Error(`proxy refused this origin (403): ${texto.slice(0, 60) || 'no body'}`);
  if (!res.ok) throw new Error(`proxy http ${res.status}: ${texto.slice(0, 60)}`);

  return texto;
}

// The worker may answer with the json body as is, the same body wrapped in html,
// or the html of a page. Three tries, cheapest first.
function parseJsonSc(texto) {
  const bruto = String(texto || '').trim();
  if (!bruto) return null;

  try { return JSON.parse(bruto); } catch (e) { /* not plain json */ }

  const abre = bruto.search(/[[{]/);
  const fecha = Math.max(bruto.lastIndexOf(']'), bruto.lastIndexOf('}'));
  if (abre !== -1 && fecha > abre) {
    try { return JSON.parse(bruto.slice(abre, fecha + 1)); } catch (e) { /* not wrapped json */ }
  }

  return null;
}

function lerClientIdSc(recarregar) {
  if (!recarregar) {
    try {
      const salvo = JSON.parse(localStorage.getItem(STORAGE_KEYS.scClientId) || 'null');
      if (salvo && salvo.id && salvo.exp > Date.now()) return salvo.id;
    } catch (e) { /* storage blocked: fall through to a fresh scrape */ }
  }
  return null;
}

function salvarClientIdSc(id) {
  try {
    localStorage.setItem(STORAGE_KEYS.scClientId, JSON.stringify({ id: id, exp: Date.now() + SC_CLIENT_TTL_MS }));
  } catch (e) { /* storage blocked: the id is fetched again next run */ }
}

// The public client id rides the hydration of any soundcloud page (apiClient.id)
async function obterClientIdSc(recarregar) {
  const salvo = lerClientIdSc(recarregar);
  if (salvo) return salvo;

  const dados = lerHidratacaoSc(await buscarViaProxy('https://soundcloud.com/'));
  const api = dados && dados.find(d => d && d.hydratable === 'apiClient');
  const id = api && api.data && api.data.id;
  if (!id) throw new Error('soundcloud client id not found in the page');

  salvarClientIdSc(id);
  return id;
}

async function buscarApiSc(caminho, tentativa = 1) {
  const cid = await obterClientIdSc(tentativa > 1);
  if (!cid) throw new Error('soundcloud client id unavailable');
  const separador = caminho.includes('?') ? '&' : '?';
  const dados = parseJsonSc(await buscarViaProxy(`${SC_API}${caminho}${separador}client_id=${cid}`));

  if (!dados) throw new Error('proxy answered soundcloud api with no json');

  // an expired client id comes back as a 200 with an error body: refresh it once
  const erro = dados.error || dados.errors;
  if (erro && tentativa === 1) {
    salvarClientIdSc('');
    localStorage.removeItem(STORAGE_KEYS.scClientId);
    return buscarApiSc(caminho, 2);
  }
  if (erro) throw new Error(`soundcloud api: ${typeof erro === 'string' ? erro : JSON.stringify(erro).slice(0, 80)}`);

  return dados;
}

// Candidate shaped like every other backend's, plus the reach used to rank them
function trackScParaCandidato(t) {
  if (!t || !t.permalink_url) return null;
  return {
    provider: 'sc',
    id: t.id,
    url: t.permalink_url,
    title: t.title || '',
    channelTitle: (t.user && t.user.username) || '',
    description: t.description || '',
    plays: Number(t.playback_count) || 0,
    tocavel: t.streamable !== false && t.policy !== 'BLOCK'
  };
}

// Among the candidates that already passed every gate, the most played one is the
// likeliest to be the track the user meant.
function ordenarPorPlays(lista) {
  return (lista || []).slice().sort((a, b) => (Number(b.plays) || 0) - (Number(a.plays) || 0));
}

async function buscarResultadosSc(m) {
  if (!proxyScDisponivel()) throw new Error('soundcloud proxy not configured');

  const termo = `${m.titulo} ${m.artista}`.trim();
  const dados = await buscarApiSc(`/search/tracks?q=${encodeURIComponent(termo)}&limit=10`);
  const brutos = (dados.collection || []).map(trackScParaCandidato).filter(Boolean);
  if (!brutos.length) return [];

  // same gates as the youtube backends, then reach decides among the survivors
  const validos = filtrarPorArtista(m, filtrarResultados(brutos)).filter(o => tituloNoVideo(m, o));
  return ordenarPorPlays(validos);
}

// Full set. The page only ships the first tracks; the api carries them all, and
// `representation=full` is the only form that includes the tracks array (a bare
// /playlists/{id} answers 401, and /playlists/{id}/tracks does not exist).
async function buscarFaixasDoSetSc(playlistId) {
  const dados = await buscarApiSc(`/playlists/${playlistId}?representation=full`);
  const lista = dados.tracks || dados.collection || [];

  // the playlist only hydrates the first tracks; the rest come as {id, kind,
  // policy} stubs. one /tracks?ids= call fills every gap in 50s.
  const faltando = lista.filter(t => t && !t.permalink_url && t.id).map(t => t.id);
  const completos = {};

  for (let i = 0; i < faltando.length; i += 50) {
    const lote = await buscarApiSc(`/tracks?ids=${faltando.slice(i, i + 50).join(',')}`);
    const itens = Array.isArray(lote) ? lote : (lote.collection || []);
    itens.forEach(t => { if (t && t.id) completos[t.id] = t; });
  }

  const faixas = lista
    .map(t => trackScParaFaixa(t && t.permalink_url ? t : completos[t && t.id]))
    .filter(Boolean);

  const total = Number(dados.track_count) || 0;
  if (total && faixas.length < total) {
    log(`[warn] [soundcloud] o set tem ${total} faixas e só ${faixas.length} puderam ser lidas.`);
  }

  return faixas;
}

// { kind: 'set' | 'track', url } or null. on.soundcloud.com short links are not
// accepted: following that redirect needs CORS, which soundcloud does not send.
function detectarSoundcloud(valor) {
  const texto = String(valor || '').trim();
  if (!texto) return null;

  let alvo;
  try { alvo = new URL(texto); } catch (e) { return null; }
  if (!/^https?:$/i.test(alvo.protocol)) return null;
  if (!SC_HOST.test(alvo.hostname)) return null;

  const caminho = alvo.pathname.replace(/\/+$/, '');
  if (SC_SET_PATH.test(caminho)) return { kind: 'set', url: `https://soundcloud.com${caminho}` };
  if (SC_TRACK_PATH.test(caminho)) return { kind: 'track', url: `https://soundcloud.com${caminho}` };
  return null;
}

// window.__sc_hydration = [...] carries the whole page state in one JSON array
function lerHidratacaoSc(html) {
  const bloco = String(html || '').match(/window\.__sc_hydration\s*=\s*(\[[\s\S]*?\]);?\s*<\/script>/);
  if (!bloco) return null;
  try { return JSON.parse(bloco[1]); } catch (e) { return null; }
}

function trackScParaFaixa(t) {
  if (!t || !t.permalink_url) return null;
  return {
    titulo: t.title || 'untitled',
    // the credited artist when soundcloud knows it, else the uploader
    artista: (t.publisher_metadata && t.publisher_metadata.artist) || (t.user && t.user.username) || 'soundcloud',
    url: t.permalink_url,
    // policy BLOCK / streamable false: the link resolves, the agent cannot fetch it
    tocavel: t.streamable !== false && t.policy !== 'BLOCK'
  };
}

async function buscarPlaylistSc(alvo) {
  const res = await fetchRapido(`https://r.jina.ai/${alvo.url}`, {
    headers: { 'X-Return-Format': 'html' },
    referrerPolicy: 'no-referrer'
  }, SC_TIMEOUT_MS);

  const dados = lerHidratacaoSc(await res.text());
  if (!dados) throw new Error('soundcloud page without track data (private, deleted or blocked)');

  // the page also carries the api client id: keep it, so the playlist request does
  // not need a second round trip
  const api = dados.find(d => d && d.hydratable === 'apiClient');
  if (api && api.data && api.data.id) salvarClientIdSc(api.data.id);

  const set = dados.find(d => d && d.hydratable === 'playlist');
  const som = dados.find(d => d && d.hydratable === 'sound');
  const setData = set && set.data;
  const lista = (setData && Array.isArray(setData.tracks) && setData.tracks.length)
    ? setData.tracks
    : (som && som.data ? [som.data] : []);

  const faixas = lista.map(trackScParaFaixa).filter(Boolean);
  if (!faixas.length) throw new Error('soundcloud page with no playable tracks');

  // the set reports its size; a short list means the html came truncated, and
  // carregarPlaylistSc tells the user that (one warning, not two)
  const total = Number(setData && setData.track_count) || 0;

  return {
    nome: (setData && setData.title) || (som && som.data && som.data.title) || 'soundcloud',
    // the playlist id is what the api needs to hand back the whole set
    id: (setData && setData.id) || null,
    faixas: faixas,
    // how many the set claims to have: the page only ships the first ones fully
    total: total || faixas.length
  };
}

async function carregarPlaylistSc(alvo, btn) {
  if (btn) { btn.disabled = true; btn.dataset.tip = 'loading...'; }

  try {
    mostrarStatusPlano(alvo.kind === 'set' ? 'loading soundcloud set...' : 'loading soundcloud track...');
    const dados = await buscarPlaylistSc(alvo);

    nomePlaylist = dados.nome;
    playlistYtOrigem = false;
    playlistScOrigem = true;

    const mudas = [];
    // the page only hydrates the first few tracks; the api has the whole set, and
    // it is the only way to read a 60 track playlist. when the proxy is down the
    // hydrated slice stands and the readout says how many were read.
    let faixas = dados.faixas;
    if (proxyScDisponivel() && dados.id) {
      try {
        const completas = await buscarFaixasDoSetSc(dados.id);
        if (completas.length > faixas.length) {
          faixas = completas;
          dados.total = Math.max(dados.total || 0, completas.length);
        }
      } catch (e) {
        scProxyFalhou = e.message;
        log(`[warn] [soundcloud] set completo indisponível (${e.message}); ficando com ${faixas.length} faixa(s) do html.`);
      }
    }

    musicasGlobal = faixas.map((faixa, i) => {
      const m = criarObjetoMusica(i + 1, faixa.titulo, faixa.artista);
      // the set already carries the link: it arrives resolved, no search needed
      m.scUrl = faixa.url;
      aplicarLinkYt(m, { provider: 'sc', url: faixa.url, title: faixa.titulo, channelTitle: faixa.artista }, false);
      if (!faixa.tocavel) mudas.push(m.num);
      return m;
    });

    render();
    // the page only ships the first tracks fully; saying "5 of 13" beats a list
    // that silently looks complete
    const lidas = musicasGlobal.length;
    const total = dados.total || lidas;
    if (total > lidas) {
      mostrarStatusPlano(`${lidas} of ${total} tracks read · soundcloud only exposes the first ones`);
      mostrarToast(`${lidas} of ${total} tracks read from soundcloud`);
      log(`[warn] [soundcloud] ${total - lidas} faixa(s) do set vieram sem link no html (limite do soundcloud).`);
    } else {
      mostrarStatusPlano(`${lidas} tracks loaded with soundcloud links!`);
    }
    log(`[ok] [soundcloud] ${alvo.kind} "${dados.nome}": ${lidas} faixa(s) com link.`);
    if (mudas.length) {
      log(`[warn] [soundcloud] ${mudas.length} faixa(s) sem stream liberado (geo/bloqueio): ${mudas.join(', ')}.`);
    }
  } catch (e) {
    playlistScOrigem = false;
    falharStatus(`error: ${e.message}`);
    log(`erro no soundcloud: ${e.message}`);
  } finally {
    if (btn) { btn.disabled = false; delete btn.dataset.tip; }
  }
}

function atualizarContador() {
  const sel = musicasGlobal.filter(m => m.selecionada).length;
  const comYt = musicasGlobal.filter(m => m.selecionada && m.ytUrl).length;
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
  if (m.ytUrl) links.push(m.ytUrl);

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
    if (m.ytUrl) {
      // the resolved link names its provider, so a soundcloud link is never read
      // as a youtube one
      const rotulo = m.linkSource === 'soundcloud' ? 'sc link' : 'yt link';
      badgeYt = `<a href="${m.ytUrl}" target="_blank" class="yt-badge ok" onclick="event.stopPropagation()">${rotulo}</a>`;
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
    if (isAdmin && m.ytUrl) {
      changeVideoBtn = `<button class="copy-btn" onclick="alterarVideoManual(${m.num}, event)" title="change video"><i class="ph ph-pencil-simple" aria-hidden="true"></i></button>`;
    }

    const ownedBadge = m.jaTenho ? `<span class="owned-badge">owned</span>` : '';
    // official label upload picked by priorizarArtTracks()
    const artBadge = m.ytArt ? `<span class="art-badge">art track</span>` : '';
    // resolved link whose artist and/or title is absent from the video: review it
    const faltandoVideo = [];
    if (m.artistaOk === false) faltandoVideo.push('artist');
    if (m.tituloOk === false) faltandoVideo.push('title');
    const avisoVideo = (m.ytUrl && faltandoVideo.length)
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
          ${m.ytUrl ? `<button class="copy-btn" onclick="copiarLinkUnico(${m.num}, event)" title="copy link"><i class="ph ph-copy" aria-hidden="true"></i></button>` : ''}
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

// ==========================================
// YOUTUBE SEARCH LAYER
// public mode -> r.jina.ai scrape (no api key)
// admin mode  -> youtube data api v3 (falls back to jina on error)
// ==========================================
function montarTermosBusca(m) {
  const cfg = getAdminCfg();
  const base = `${m.titulo} ${m.artista}`.trim();

  // topic first: it is the query that surfaces the "- Topic" art tracks. The bare
  // "title artist" query only comes back when the admin emptied the suffix list.
  const sufixos = isAdmin && cfg.suffixes.length ? cfg.suffixes : DEFAULT_SUFFIXES;
  const termos = sufixos.map(s => `${base} ${s}`.trim()).filter(Boolean);

  return [...new Set(termos.length ? termos : [base])];
}

// The official api only runs in admin mode with the "use official youtube api" toggle on.
function usandoApiOficial() {
  return isAdmin && getAdminCfg().useApi;
}

// Parses the markdown returned by r.jina.ai for youtube search results.
function parseResultadosJina(raw) {
  if (!raw) return [];

  const videoRegex = /^### \[([^\]]+)\]\((https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})[^)]*)\)/gm;
  const channelRegex = /\[([^\]]+)\]\(https:\/\/www\.youtube\.com\/(?:channel\/[A-Za-z0-9_-]+|@[A-Za-z0-9._-]+)\)/;
  const resultados = [];
  const vistos = new Set();

  let match;
  while ((match = videoRegex.exec(raw)) !== null) {
    const id = match[3];
    if (vistos.has(id)) continue;

    // the snippet window stops at the next result heading: without that cut a
    // "provided to youtube by" line bleeds into the previous candidate
    const proximo = raw.indexOf('\n### [', match.index + 4);
    const fim = proximo === -1 ? match.index + 400 : Math.min(proximo, match.index + 400);
    const trecho = raw.slice(match.index, fim);
    const canal = trecho.match(channelRegex);
    // the search markdown sometimes carries the description snippet; that is the
    // only text signal available without an extra fetch per candidate
    const descricao = /provided to youtube by/i.test(trecho) ? 'provided to youtube by' : '';

    vistos.add(id);
    resultados.push({
      id: id,
      title: limparTextoSpotify(match[1]).trim(),
      channelTitle: canal ? limparTextoSpotify(canal[1]).trim() : 'youtube',
      description: descricao,
      thumbnail: `https://i.ytimg.com/vi/${id}/default.jpg`
    });
  }

  return resultados;
}

async function buscarResultadosApi(m) {
  const cfg = getAdminCfg();
  const key = getYtKey();

  if (!key) throw new Error('youtube api key not configured');

  for (const termo of montarTermosBusca(m)) {
    const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=${cfg.maxResults}&q=${encodeURIComponent(termo)}&key=${key}`;
    log(`[info] [youtube api] buscando opções para: "${termo}"`);

    const res = await fetchRapido(url, {}, 25000);
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error?.message || `http error ${res.status}`);
    }

    const data = await res.json();
    const brutos = (data.items || []).map(item => ({
      id: item.id.videoId,
      title: (item.snippet.title || '').toLowerCase(),
      channelTitle: (item.snippet.channelTitle || '').toLowerCase(),
      description: item.snippet.description || '',
      thumbnail: item.snippet.thumbnails?.default?.url || ''
    })).filter(opt => opt.id);
    // keyword filter, then the artist gate: a candidate without the artist is out
    const resultados = priorizarArtTracks(filtrarPorArtista(m, filtrarResultados(brutos)));

    if (resultados.length > 0) return resultados;
    if (brutos.length > 0) {
      log(`[info] [youtube api] todos os ${brutos.length} vídeos de "${termo}" caíram no filtro de título/artista; tentando o próximo sufixo...`);
      registrarDiag(m, `${termo}: ${brutos.length} vídeos, 0 válidos`);
      continue;
    }
    registrarDiag(m, `${termo}: 0 vídeos`);
    log(`[warn] [youtube api] sem resultados para "${termo}"; tentando o próximo sufixo...`);
  }

  return [];
}

async function buscarResultadosJina(m) {
  const cfg = getAdminCfg();

  for (const termo of montarTermosBusca(m)) {
    const target = `${JINA_SEARCH_BASE}${encodeURIComponent(termo)}`;
    log(`[info] [jina] buscando resultados para: "${termo}"`);

    let resultados = [];
    let vistos = 0;

    for (let tentativa = 1; tentativa <= 3; tentativa++) {
      try {
        // budget first: never send more than the tier allows in 60s
        await jinaAguardarVaga();

        // r.jina.ai may answer with a warning page and still return 200, so
        // success is measured by parsed results instead of res.ok
        const res = await fetchRapido(target, {
          referrerPolicy: 'no-referrer',
          headers: jinaHeaders()
        }, JINA_TIMEOUT_MS);

        // quota refusal: drop the key, retry once on the anonymous tier instead of
        // burning the remaining attempts against the same spent key
        if (jinaChecarRecusa(res)) {
          if (tentativa === 1) continue;
        }

        const txt = await res.text();
        const brutos = parseResultadosJina(txt);
        if (brutos.length > 0) {
          vistos = brutos.length;
          // keyword filter, then the artist gate; the "- topic" channel is the art
          // track signal available here (the scrape carries no description)
          const validos = filtrarPorArtista(m, filtrarResultados(brutos));
          resultados = priorizarArtTracks(validos);
          if (resultados.length === 0) {
            log(`[info] [jina] todos os ${brutos.length} vídeos de "${termo}" caíram no filtro de título/artista.`);
          }
          break;
        }
        // empty parse is a jina failure, not an absent song: retry
        log(`[warn] [jina] nenhum vídeo encontrado (tentativa ${tentativa}/3)`);
      } catch (e) {
        log(`[warn] [jina] tentativa ${tentativa}/3 falhou: ${e.message}`);
      }
      if (tentativa < 3) await sleep(1500 * tentativa);
    }

    if (resultados.length > 0) return resultados.slice(0, cfg.maxResults);
    registrarDiag(m, `${termo}: ${vistos ? `${vistos} vídeos, 0 válidos` : '0 vídeos'}`);
    log(`[warn] [jina] nenhum vídeo para "${termo}"; tentando o próximo sufixo...`);
  }

  return [];
}

// Mini report shown on the failed badge hover: one line per term tried.
function registrarDiag(m, linha) {
  if (!m) return;
  if (!Array.isArray(m.diag)) m.diag = [];
  if (m.diag.length < 5) m.diag.push(linha);
}

// Backend: official api (admin + toggle on), with r.jina.ai as fallback.
async function buscarResultados(m) {
  m.diag = [];

  if (usandoApiOficial()) {
    try {
      const resultados = await buscarResultadosApi(m);
      if (resultados.length > 0) return resultados;
      log(`[warn] [youtube api] sem resultados; caindo para jina...`);
    } catch (err) {
      log(`[err] youtube api falhou (${err.message}); caindo para jina...`);
      mostrarToast(`youtube api error: ${err.message}`);
    }
  } else if (isAdmin) {
    log('[info] api oficial desligada nos search params; usando r.jina.ai.');
  }

  return buscarResultadosJina(m);
}

// Priority shared by every automatic pick: only candidates that pass the artist
// gate and the title check are eligible, art track first. Nothing eligible means
// no link at all (the row goes to failed/retry instead of linking a wrong video).
function escolherMelhorResultado(m, opcoes) {
  if (!opcoes || !opcoes.length) return null;

  const validos = opcoes.filter(o => artistaTokens(m, o) && tituloNoVideo(m, o));
  const artValido = validos.find(o => ehArtTrack(o));
  if (artValido) return artValido;

  return validos[0] || null;
}

// Busca automática em segundo plano: pega o melhor resultado sem abrir modals
async function acharVideoAutomatico(m) {
  // a track already resolved before (same playlist or not) skips the search
  const emCache = lerLinkYt(m);
  if (emCache) {
    log(`[cache] faixa #${m.num} resolvida pelo cache (${emCache.id}).`);
    return emCache;
  }

  const escolhido = escolherMelhorResultado(m, await buscarResultados(m));
  if (!escolhido) {
    // a soundcloud source already handed this track its permalink: going back to
    // it beats a red row, and it costs no request at all
    if (m.scUrl) {
      registrarDiag(m, 'youtube: no approved candidate, back to the soundcloud link');
      log(`[warn] faixa #${m.num} sem candidato no youtube; voltando ao link do soundcloud.`);
      return { provider: 'sc', url: m.scUrl, title: m.ytTitle || m.titulo, channelTitle: m.ytChannel || m.artista };
    }

    // last resort, opt-in: search soundcloud through the proxy and keep the most
    // played candidate that passed every gate
    if (getAdminCfg().scFallback && proxyScDisponivel() && !scProxyFalhou) {
      try {
        const candidatos = await buscarResultadosSc(m);
        if (candidatos.length) {
          registrarDiag(m, `soundcloud: ${candidatos.length} válido(s), top ${candidatos[0].plays} plays`);
          log(`[ok] [soundcloud] faixa #${m.num} resolvida por busca (${candidatos[0].plays} plays).`);
          return candidatos[0];
        }
        registrarDiag(m, 'soundcloud: nenhum candidato válido');
      } catch (e) {
        scProxyFalhou = e.message;
        registrarDiag(m, `soundcloud: ${e.message}`);
        log(`[warn] [soundcloud] busca falhou (lote segue): ${e.message}`);
      }
    }

    m.erroYt = true;
    registrarDiag(m, 'nenhum candidato passou em artista + título');
    log(`[warn] faixa #${m.num} sem candidato aprovado (artista/título).`);
  }

  return escolhido;
}

// Abre o modal de seleção manual (Zarbig Mode) para escolher entre os 15 resultados
async function mostrarModalZarbig(m, opcoes) {
  // valid picks first; rejected ones stay visible for a deliberate override
  opcoes = ordenarPorArtista(m, opcoes);

  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'custom-modal-overlay';
    // same apg dialog pattern as showCustomModal: named, modal and escapable,
    // otherwise keyboard users are left on the trigger behind the overlay
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'zarbigModalTitle');

    let optionsHtml = opcoes.map((opt, index) => `
      <div style="background: #0a0a0a; border: var(--border-width) solid var(--border-color); padding: 8px; margin-bottom: 8px; cursor: pointer; display: flex; align-items: center; gap: 10px;" data-id="${window.escapeHtml(opt.id)}" class="zarbig-opt-item">
        <img src="${window.escapeHtml(opt.thumbnail)}" alt="thumb" style="width: 60px; height: 45px; object-fit: cover; border: var(--border-width) solid var(--border-color); flex-shrink: 0;" />
        <div style="flex-grow: 1; overflow: hidden;">
          <div style="color: #fff; font-size: 0.8rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-transform: lowercase;">${index + 1}. ${window.escapeHtml(opt.title)}</div>
          <div style="color: var(--text-muted); font-size: 0.7rem; text-transform: lowercase;">channel: ${window.escapeHtml(opt.channelTitle)}</div>
        </div>
        <button class="btn-sec" style="width: auto; margin:0; padding: 4px 8px; font-size: 0.7rem; text-transform: lowercase;">select</button>
      </div>
    `).join('');

    overlay.innerHTML = `
      <div class="custom-modal-card" style="max-width: 500px; width: 90%;">
        <h3 class="section-title" id="zarbigModalTitle" style="margin-bottom: 6px; color: var(--admin-text); text-transform: lowercase;">zarbig mode</h3>
        <div class="custom-modal-msg" style="font-size: 0.85rem; color: var(--text-muted); margin-bottom: 12px; text-transform: lowercase;">select the correct video for: <br><strong style="color: #fff;">${window.escapeHtml(m.titulo)} - ${window.escapeHtml(m.artista)}</strong></div>
        <div style="max-height: 350px; overflow-y: auto; margin-bottom: 14px; padding-right: 4px;">
          ${optionsHtml || '<div style="color:var(--text-muted); text-align:center; text-transform: lowercase;">no results found</div>'}
        </div>
        <div class="custom-modal-actions" style="display: flex; gap: 10px; justify-content: flex-end;">
          <button id="modalBtnCancel" class="btn-modal-cancel" style="text-transform: lowercase;">cancel</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    // focus goes back to the trigger on close; escape cancels like the button does
    const opener = document.activeElement;
    const close = (value) => {
      document.removeEventListener('keydown', onKeydown);
      overlay.remove();
      if (opener && typeof opener.focus === 'function') opener.focus();
      resolve(value);
    };
    const onKeydown = (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      close(null);
    };
    document.addEventListener('keydown', onKeydown);

    // park focus on the panel (not on a "select" button): the list is announced and
    // the first enter cannot pick a video by accident
    const card = overlay.querySelector('.custom-modal-card');
    card.tabIndex = -1;
    card.focus();

    overlay.querySelectorAll('.zarbig-opt-item').forEach(el => {
      el.addEventListener('click', () => {
        const selectedId = el.getAttribute('data-id');
        const selectedOpt = opcoes.find(o => o.id === selectedId);
        close(selectedOpt || null);
      });
    });

    overlay.querySelector('#modalBtnCancel').addEventListener('click', () => {
      close(null);
    });
  });
}

// Botão de alteração manual (gatilho exclusivo do admin / Zarbig Mode)
async function alterarVideoManual(num, ev) {
  if (window.__zbBatchRunning) { mostrarToast('already running'); return; }
  window.__zbBatchRunning = true;

  if (ev) ev.stopPropagation();
  if (!isAdmin) {
    window.__zbBatchRunning = false;
    mostrarToast('config mode required to change videos');
    return;
  }

  const m = musicasGlobal.find(x => x.num === num);
  if (!m) {
    window.__zbBatchRunning = false;
    return;
  }

  log(`manual change video requested for track #${m.num}`);
  const opcoes = await buscarResultados(m);

  if (opcoes.length === 0) {
    window.__zbBatchRunning = false;
    mostrarToast('no results found');
    return;
  }

  const escolhido = await mostrarModalZarbig(m, opcoes);
  if (escolhido && escolhido.id) {
    aplicarLinkYt(m, escolhido, document.getElementById('chkYtMusic').checked);
    log(`[ok] [youtube] faixa #${m.num} link encontrado (manual): ${m.ytUrl}`);
    render();
    mostrarToast(`track #${m.num} updated!`);
  }

  window.__zbBatchRunning = false;
}

// Execução em lote: admin usa a api oficial, público usa r.jina.ai
async function buscarLinksYoutube() {
  if (window.__zbBatchRunning) { mostrarToast('already running'); return; }
  window.__zbBatchRunning = true;

  const selecionadas = musicasGlobal.filter(m => m.selecionada && !m.jaTenho);
  if (!selecionadas.length) {
    window.__zbBatchRunning = false;
    return mostrarToast("select at least 1 track!");
  }

  // a playlist loaded from youtube already has the exact link on every track:
  // searching again swaps them for search results and spends api quota, so it asks
  if (playlistYtOrigem) {
    const seguir = await window.showCustomModal({
      title: 'links already loaded',
      message: `this playlist came from youtube: the ${selecionadas.length} selected track(s) already carry their exact link.\n\nsearching again replaces those links with search results and spends youtube api quota.`
    });

    if (!seguir) {
      window.__zbBatchRunning = false;
      log('[info] geração de links cancelada: a playlist do youtube já veio com os links.');
      return;
    }
  }

  // a soundcloud source already gave every track its permalink: searching youtube
  // is an upgrade, not a repair, so it asks before replacing them
  if (playlistScOrigem) {
    const seguir = await window.showCustomModal({
      title: 'soundcloud links loaded',
      message: `these tracks already carry their soundcloud link.\n\nsearching replaces them with youtube results. a track whose search fails comes back to its soundcloud link.`
    });

    if (!seguir) {
      window.__zbBatchRunning = false;
      log('[info] geração de links cancelada: a playlist do soundcloud já veio com os links.');
      return;
    }
  }

  const btn = document.getElementById('btnYt');
  const status = document.getElementById('status');
  const usarYtMusic = document.getElementById('chkYtMusic').checked;
  const cfg = getAdminCfg();
  const delayMs = isAdmin ? cfg.delayMs : Math.max(cfg.delayMs, 1000);

  const viaApi = usandoApiOficial();
  log(`[info] busca em lote via ${viaApi ? 'youtube api' : 'jina'} (${selecionadas.length} faixas, delay ${delayMs}ms)`);
  if (!viaApi) log('[info] r.jina.ai: limite ~20 req/min no free tier.');

  btn.disabled = true;
  descartesFiltro = 0;
  // a proxy that failed last run gets one fresh chance per batch
  scProxyFalhou = null;

  const total = selecionadas.length;
  const concorrencia = Math.min(Math.max(1, Number(cfg.searchWorkers) || 6), 10);
  // the admin modal path is interactive, so it stays one track at a time
  const paralelo = isAdmin && !cfg.autoPick ? 1 : concorrencia;
  let concluidas = 0;

  zbProgressoMostrar('links', 'generating links', `0/${total} · ${paralelo} parallel`);

  log(`[info] busca em lote via ${viaApi ? 'youtube api' : 'jina'} (${total} faixas, ${paralelo} em paralelo, delay ${delayMs}ms)`);
  if (!viaApi) log(`[info] r.jina.ai: ${jinaRpm()} req/min disponíveis (${getJinaKey() ? 'com chave' : 'sem chave'}).`);

  await rodarComPool(selecionadas, paralelo, async (m) => {
    m.erroYt = false;

    try {
      let escolhido = null;

      if (isAdmin && !cfg.autoPick) {
        const opcoes = await buscarResultados(m);
        if (opcoes.length > 0) escolhido = await mostrarModalZarbig(m, opcoes);
      } else {
        escolhido = await acharVideoAutomatico(m);
      }

      if (escolhido && (escolhido.id || escolhido.url)) {
        aplicarLinkYt(m, escolhido, usarYtMusic);
        log(`[ok] [${escolhido.provider === 'sc' ? 'soundcloud' : 'youtube'}] faixa #${m.num} link encontrado: ${m.ytUrl}`);
        enfileirarDownloadAuto(m);
      } else if (!(isAdmin && !cfg.autoPick)) {
        m.erroYt = true;
      }
    } catch (e) {
      // the search broke, not the track: a soundcloud permalink is still valid
      if (m.scUrl) aplicarLinkYt(m, { provider: 'sc', url: m.scUrl, title: m.ytTitle || m.titulo, channelTitle: m.ytChannel || m.artista }, usarYtMusic);
      else m.erroYt = true;
      log(`erro fatal faixa #${m.num}: ${e.message}`);
    }

    concluidas++;
    zbProgressoAtualizar('links', (concluidas / total) * 100,
      `${concluidas}/${total} · ${paralelo}p · ${jinaRequestsNaJanela()}/${jinaRpm()} rpm`);
    statusDeBusca(`searching ${concluidas}/${total}...`);
    render();

    if (delayMs > 0) await sleep(delayMs);
  });

  statusDeBusca('search complete!');
  zbProgressoEsconder('links');
  btn.disabled = false;
  salvarLinkCache();
  mostrarToast("links generated!");
  if (descartesFiltro > 0) mostrarToast(`${descartesFiltro} videos discarded by title filter`);
  window.__zbBatchRunning = false;
}

// A retry replaces the link of a track that already had one: the file the agent
// downloaded for the old link is deleted first (plain downloads never delete).
async function prepararRetry(m) {
  m.retry = true;
  if (m.dl && m.dl.file && window.zbApagarBaixado) await window.zbApagarBaixado(m);
}

// Admin only, opt-in: a resolved link goes straight to the local agent.
function enfileirarDownloadAuto(m) {
  if (window.zbAutoBaixar) window.zbAutoBaixar(m);
}

// Marks every track whose saved video carries an excluded keyword in the title OR
// the channel. The blocked link is dropped, not just flagged: a flagged track that
// keeps its url still shows the green link badge, is still copied on export and is
// still cached for the next load. Dropping the pick puts the row back to
// "error (retry)", so `retry failed` searches it again with the current list.
function rechecarKeywords() {
  if (!musicasGlobal.length) return mostrarToast('no playlist loaded!');

  const alvo = musicasGlobal
    .filter(m => m.ytUrl)
    .map(m => ({ track: m, bloqueio: camposBloqueados([m.ytTitle, m.ytChannel]) }))
    .filter(item => item.bloqueio.length);

  if (!alvo.length) {
    mostrarToast('no saved link matches the keywords');
    return;
  }

  alvo.forEach(({ track, bloqueio }) => {
    track.ytUrl = null;
    track.ytTitle = null;
    track.ytChannel = null;
    track.ytArt = false;
    track.artistaOk = true;
    track.tituloOk = true;
    track.erroYt = true;
    // the reason rides the error badge tooltip
    track.diag = [`blocked by keyword: ${bloqueio.join(', ')}`];
    // the cached pick is the same blocked video: forget it, or the next load
    // would hand it back without searching
    delete linksCache[chaveLinkYt(track)];
  });

  salvarLinkCache();
  render();
  log(`[info] ${alvo.length} faixa(s) marcadas por keyword no título/canal do vídeo.`);
  mostrarToast(`${alvo.length} tracks flagged by keywords`);
}

async function tentarUnica(num, tipo) {
  const m = musicasGlobal.find(x => x.num === num);
  if (!m) return;
  
  if (tipo === 'yt') {
    log(`=== re-tentando link faixa #${m.num} ===`);
    zbProgressoMostrar('links', 'retrying track', `#${m.num} · ${m.titulo}`);

    try {
      await prepararRetry(m);
      const res = await acharVideoAutomatico(m);
      if (res && (res.id || res.url)) {
        aplicarLinkYt(m, res, document.getElementById('chkYtMusic').checked);
        log(`[ok] [${res.provider === 'sc' ? 'soundcloud' : 'youtube'}] faixa #${m.num} link encontrado no retry: ${m.ytUrl}`);
        enfileirarDownloadAuto(m);
      } else {
        m.erroYt = true;
      }
    } finally {
      zbProgressoEsconder('links');
      render();
    }
  }
}

function copiarApenasLinks() {
  const urls = musicasGlobal
    .filter(m => m.selecionada)
    .map(m => m.ytUrl)
    .filter(url => url); 

  if (!urls.length) return mostrarToast("no links generated for selected tracks!");
  window.copyText(urls.join('\n'), "links copied!");
}

function baixarTxt() {
  const linhas = musicasGlobal.filter(m => m.selecionada).map(m => {
    let texto = `${m.num}. ${m.titulo} - ${m.artista}`;
    if (m.ytUrl) texto += `\n   📺 link: ${m.ytUrl}`;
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

// Inverte a seleção das faixas visíveis (respeitando o filtro de busca).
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
// failed) is tried again, checked or not. Owned tracks stay out — they are not
// part of this run.
async function retentarFalhas() {
  if (window.__zbBatchRunning) { mostrarToast('already running'); return; }
  window.__zbBatchRunning = true;

  const falhas = musicasGlobal.filter(m => !m.jaTenho && (m.erroYt || !m.ytUrl));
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
        log(`[ok] [retry] faixa #${m.num} link encontrado: ${m.ytUrl}`);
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
    zbProgressoAtualizar('links', (feitas / falhas.length) * 100, `${feitas}/${falhas.length} · ${m.titulo}`);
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

  const comLink = musicasGlobal.filter(m => m.ytUrl).length;
  if (!comLink) return mostrarToast('no links to reset in this playlist');

  const confirmado = await window.showCustomModal({
    title: 'reset links?',
    message: `this clears the ${comLink} generated link(s) of "${nomePlaylist}".\n\nthe youtube links, the chosen video details (title, channel, art track, artist/title warnings) and the saved cache for these tracks are deleted. the tracks stay selected.\n\nyou will need to run generate links again to get them back.`
  });

  if (!confirmado) return;

  musicasGlobal.forEach(m => {
    m.ytUrl = null;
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

// Normaliza nomes de arquivos/títulos para comparar sem acento, extensão ou pontuação.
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

// Marca (sem apagar nada) as faixas que já existem na biblioteca local.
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
  log(`[info] filtro "já tenho": ${marcadas} faixas marcadas como owned.`);
  mostrarToast(marcadas ? `marked ${marcadas} tracks as owned` : 'no owned tracks matched');
}

// Exporta a seleção como "artista - titulo | url". The single copy action of the
// export list: it replaces the old auto-copy loop.
function copiarTudo() {
  const faixas = musicasGlobal.filter(m => m.selecionada && m.ytUrl);
  if (!faixas.length) return mostrarToast('no generated links for selected tracks!');

  const texto = faixas.map(m => `${m.artista} - ${m.titulo} | ${m.ytUrl}`).join('\n');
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
    linhas.push([m.num, m.titulo, m.artista, m.ytUrl || '', m.ytTitle || '', m.ytChannel || ''].map(escapar).join(','));
  });

  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([linhas.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  a.download = `${window.sanitizeFileName(nomePlaylist).replace(/\s+/g, '_')}_extracao.csv`;
  a.click();
  mostrarToast('.csv downloaded!');
}


// sources: loads a playlist from spotify, youtube or soundcloud
// classic script on purpose: no build, no modules, works from file://.
// loaded by index.html before extractor.js; shares the page globals.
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
const SC_PROXY = (window.EBASS_CONFIG && window.EBASS_CONFIG.soundcloudProxy) || {};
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
  let html = '';

  // the worker hands the page raw, same as it hands the api json; jina stays as
  // the fallback for when the worker is down or refuses this origin
  if (proxyScDisponivel()) {
    try {
      html = await buscarViaProxy(alvo.url);
    } catch (e) {
      log(`[warn] [soundcloud] proxy falhou na página (${e.message}); tentando jina.`);
    }
  }

  if (!html) {
    const res = await fetchRapido(`https://r.jina.ai/${alvo.url}`, {
      headers: { 'X-Return-Format': 'html' },
      referrerPolicy: 'no-referrer'
    }, SC_TIMEOUT_MS);
    html = await res.text();
  }

  const dados = lerHidratacaoSc(html);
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

// A set read in the last 12 h comes from localStorage: no page, no api, instant.
const SC_SET_TTL_MS = 12 * 60 * 60 * 1000;

function lerCacheSetSc(url) {
  try {
    const raw = localStorage.getItem('zb_sc_set_' + url);
    if (!raw) return null;
    const dados = JSON.parse(raw);
    if (!dados || !dados.exp || dados.exp < Date.now()) return null;
    if (!Array.isArray(dados.faixas) || !dados.faixas.length) return null;
    return dados;
  } catch (e) {
    return null;
  }
}

function salvarCacheSetSc(url, dados) {
  if (!dados || !Array.isArray(dados.faixas) || !dados.faixas.length) return;
  try {
    localStorage.setItem('zb_sc_set_' + url, JSON.stringify({
      exp: Date.now() + SC_SET_TTL_MS,
      nome: dados.nome,
      faixas: dados.faixas,
      total: dados.total || dados.faixas.length
    }));
  } catch (e) {
    log(`[warn] [soundcloud] cache do set não salvo: ${e.message}`);
  }
}

async function carregarPlaylistSc(alvo, btn) {
  if (btn) { btn.disabled = true; btn.dataset.tip = 'loading...'; }

  try {
    mostrarStatusPlano(alvo.kind === 'set' ? 'loading soundcloud set...' : 'loading soundcloud track...');

    // 12 h cache: reloading the same set must not hit the page or the api again
    const cache = lerCacheSetSc(alvo.url);
    const dados = cache || await buscarPlaylistSc(alvo);
    if (cache) log(`[cache] [soundcloud] set "${dados.nome}" reaproveitado (${dados.faixas.length} faixas).`);

    nomePlaylist = dados.nome;
    playlistYtOrigem = false;
    playlistScOrigem = true;

    const mudas = [];
    // the page only hydrates the first few tracks; the api has the whole set, and
    // it is the only way to read a 60 track playlist. when the proxy is down the
    // hydrated slice stands and the readout says how many were read.
    let faixas = dados.faixas;
    if (!cache && proxyScDisponivel() && dados.id) {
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

    if (!cache) salvarCacheSetSc(alvo.url, { ...dados, faixas: faixas });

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

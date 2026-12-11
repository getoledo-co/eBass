// links: gates, cache and the search that resolves a track to a link
// classic script on purpose: no build, no modules, works from file://.
// loaded by index.html before extractor.js; shares the page globals.
// Every keyword check goes through here: the video title AND the channel both
// count, because "karaoke"/"podcast" often lives in the channel and not in the
// title. Both sides go through normalizarNome, so "video" drops "VÃ­deo"/"VIDEO"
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
// channel is "<artist> - topic" (localized as "- tÃ³pico") and the description
// carries the distributor credit ("provided to youtube by ..." / â„—).
// A plain "Â© 20xx" is NOT accepted: compilation channels ("now that's what i call
// music") carry it and used to be promoted to art track by mistake.
// Both backends run their candidates through priorizarArtTracks().
const ART_TRACK_CHANNEL = /\s-\s*(?:topic|t[Ã³o]pico)\s*$/i;
const ART_TRACK_DESCRIPTION = /provided to youtube by|â„—/i;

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
    log(`[warn] cache de links nÃ£o salvo: ${e.message}`);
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
    m.linkUrl = opt.url;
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

  m.linkUrl = `https://${prefixo}/watch?v=${opt.id}`;
  m.ytTitle = opt.title;
  m.ytChannel = opt.channelTitle;
  m.ytArt = opt.artTrack === true || ehArtTrack(opt);
  m.artistaOk = artistaNoVideo(m, opt);
  m.tituloOk = tituloNoVideo(m, opt);
  m.linkSource = 'youtube';
  m.erroYt = false;

  cachearLinkYt(m, opt);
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
    log(`[info] [youtube api] buscando opÃ§Ãµes para: "${termo}"`);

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
      log(`[info] [youtube api] todos os ${brutos.length} vÃ­deos de "${termo}" caÃ­ram no filtro de tÃ­tulo/artista; tentando o prÃ³ximo sufixo...`);
      registrarDiag(m, `${termo}: ${brutos.length} vÃ­deos, 0 vÃ¡lidos`);
      continue;
    }
    registrarDiag(m, `${termo}: 0 vÃ­deos`);
    log(`[warn] [youtube api] sem resultados para "${termo}"; tentando o prÃ³ximo sufixo...`);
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
            log(`[info] [jina] todos os ${brutos.length} vÃ­deos de "${termo}" caÃ­ram no filtro de tÃ­tulo/artista.`);
          }
          break;
        }
        // empty parse is a jina failure, not an absent song: retry
        log(`[warn] [jina] nenhum vÃ­deo encontrado (tentativa ${tentativa}/3)`);
      } catch (e) {
        log(`[warn] [jina] tentativa ${tentativa}/3 falhou: ${e.message}`);
      }
      if (tentativa < 3) await sleep(1500 * tentativa);
    }

    if (resultados.length > 0) return resultados.slice(0, cfg.maxResults);
    registrarDiag(m, `${termo}: ${vistos ? `${vistos} vÃ­deos, 0 vÃ¡lidos` : '0 vÃ­deos'}`);
    log(`[warn] [jina] nenhum vÃ­deo para "${termo}"; tentando o prÃ³ximo sufixo...`);
  }

  return [];
}

// Mini report shown on the failed badge hover: one line per term tried.
function registrarDiag(m, linha) {
  if (!m) return;
  if (!Array.isArray(m.diag)) m.diag = [];
  if (m.diag.length < 5) m.diag.push(linha);
}

// ==========================================
// YOUTUBE SEARCH THROUGH THE WORKER (ytInitialData)
// ==========================================
// The results page ships its whole payload in ytInitialData. Reading it whole is
// better than the jina markdown: it carries the channel and the view count, so the
// best result can be picked by reach after the gates. YouTube alternates between
// two shapes (videoRenderer and lockupViewModel), so both are walked.
// The worker must allowlist www.youtube.com for this backend to run.

// "628.169.001 visualizações" / "1.4M views" / "39 mil visualizações" -> number
function vistasParaNumero(texto) {
  const s = String(texto || '').toLowerCase();
  const m = s.match(/([\d.,]+)\s*(k|m|b|mil|mi|bi)?/);
  if (!m) return 0;

  let bruto = m[1].replace(/[.,](?=\d{3}(\D|$))/g, '').replace(',', '.');
  let n = parseFloat(bruto);
  if (!Number.isFinite(n)) return 0;

  const escala = m[2];
  if (escala === 'k' || escala === 'mil') n *= 1e3;
  else if (escala === 'm' || escala === 'mi') n *= 1e6;
  else if (escala === 'b' || escala === 'bi') n *= 1e9;

  return Math.round(n);
}

function textoDeRuns(no) {
  if (!no) return '';
  if (Array.isArray(no.runs)) return no.runs.map(r => (r && r.text) || '').join('');
  if (typeof no.simpleText === 'string') return no.simpleText;
  return '';
}

function candidatoDeVideoRenderer(v) {
  if (!v || !v.videoId) return null;
  const snippet = (v.detailedMetadataSnippets && v.detailedMetadataSnippets[0]
    && v.detailedMetadataSnippets[0].snippetText) || null;

  return {
    id: v.videoId,
    title: limparTextoSpotify(textoDeRuns(v.title)).trim(),
    channelTitle: limparTextoSpotify(textoDeRuns(v.ownerText)).trim() || 'youtube',
    description: textoDeRuns(snippet),
    plays: vistasParaNumero(textoDeRuns(v.viewCountText)),
    thumbnail: `https://i.ytimg.com/vi/${v.videoId}/default.jpg`
  };
}

// the newer layout: contentId + metadata rows (channel, views)
function candidatoDeLockup(l) {
  const id = l && l.contentId;
  if (!id || id.length !== 11) return null;

  const meta = (l.metadata && l.metadata.lockupMetadataViewModel) || {};
  const titulo = (meta.title && meta.title.content) || '';
  const linhas = (meta.metadata && meta.metadata.contentMetadataViewModel
    && meta.metadata.contentMetadataViewModel.metadataRows) || [];

  const partes = [];
  linhas.forEach(linha => {
    (linha.metadataParts || []).forEach(p => {
      if (p && p.text && p.text.content) partes.push(p.text.content);
    });
  });

  const canal = partes.find(t => !/visualiza|views|há |ago|de 20|20\d\d/i.test(t)) || 'youtube';
  const vistas = partes.find(t => /visualiza|views|[kmb]$/i.test(t)) || '';

  return {
    id: id,
    title: limparTextoSpotify(titulo).trim(),
    channelTitle: limparTextoSpotify(canal).trim(),
    description: '',
    plays: vistasParaNumero(vistas),
    thumbnail: `https://i.ytimg.com/vi/${id}/default.jpg`
  };
}

// walks the payload and collects every candidate, whatever the layout
function coletarResultadosYt(no, vistos, saida) {
  if (!no || typeof no !== 'object') return saida;

  if (Array.isArray(no)) {
    no.forEach(x => coletarResultadosYt(x, vistos, saida));
    return saida;
  }

  const add = (c) => {
    if (!c || !c.id || vistos.has(c.id) || !c.title) return;
    vistos.add(c.id);
    saida.push(c);
  };

  if (no.videoRenderer) add(candidatoDeVideoRenderer(no.videoRenderer));
  if (no.lockupViewModel) add(candidatoDeLockup(no.lockupViewModel));

  for (const k of Object.keys(no)) {
    if (k === 'videoRenderer' || k === 'lockupViewModel') continue;
    coletarResultadosYt(no[k], vistos, saida);
  }

  return saida;
}

function parseResultadosYtInicial(html) {
  const bruto = String(html || '');
  const m = bruto.match(/ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/);
  if (!m) return [];

  let dados;
  try { dados = JSON.parse(m[1]); } catch (e) { return []; }

  return coletarResultadosYt(dados, new Set(), []);
}

async function buscarResultadosWorker(m) {
  if (!proxyScDisponivel()) return [];

  for (const termo of montarTermosBusca(m)) {
    const alvo = `https://www.youtube.com/results?search_query=${encodeURIComponent(termo)}`;
    log(`[info] [worker] buscando resultados para: "${termo}"`);

    let brutos = [];
    try {
      brutos = parseResultadosYtInicial(await buscarViaProxy(alvo));
    } catch (e) {
      log(`[warn] [worker] busca falhou (${e.message})`);
      return [];
    }

    if (!brutos.length) {
      registrarDiag(m, `${termo}: html sem ytInitialData`);
      continue;
    }

    // same gates as every backend, then reach decides among the survivors
    const validos = filtrarPorArtista(m, filtrarResultados(brutos)).filter(o => tituloNoVideo(m, o));
    if (validos.length) {
      const ordenados = ordenarPorPlays(validos);
      log(`[ok] [worker] ${validos.length} válido(s) para "${termo}", top ${ordenados[0].plays} views.`);
      return ordenados.slice(0, getAdminCfg().maxResults);
    }

    registrarDiag(m, `${termo}: ${brutos.length} vídeos, 0 válidos`);
  }

  return [];
}

// Backend order: worker (ytInitialData) first, then the official api (admin +
// toggle on), then r.jina.ai. All three return the same candidate shape.
async function buscarResultados(m) {
  m.diag = [];

  // the worker reads the whole results payload: channel, description and view
  // count, and it does not spend the jina quota
  if (proxyScDisponivel() && !scProxyFalhou) {
    const doWorker = await buscarResultadosWorker(m);
    if (doWorker.length) return doWorker;
    log('[info] [worker] sem resultado válido; caindo para o backend seguinte.');
  }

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

// Busca automÃ¡tica em segundo plano: pega o melhor resultado sem abrir modals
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
          registrarDiag(m, `soundcloud: ${candidatos.length} vÃ¡lido(s), top ${candidatos[0].plays} plays`);
          log(`[ok] [soundcloud] faixa #${m.num} resolvida por busca (${candidatos[0].plays} plays).`);
          return candidatos[0];
        }
        registrarDiag(m, 'soundcloud: nenhum candidato vÃ¡lido');
      } catch (e) {
        scProxyFalhou = e.message;
        registrarDiag(m, `soundcloud: ${e.message}`);
        log(`[warn] [soundcloud] busca falhou (lote segue): ${e.message}`);
      }
    }

    m.erroYt = true;
    registrarDiag(m, 'nenhum candidato passou em artista + tÃ­tulo');
    log(`[warn] faixa #${m.num} sem candidato aprovado (artista/tÃ­tulo).`);
  }

  return escolhido;
}

// Abre o modal de seleÃ§Ã£o manual (Zarbig Mode) para escolher entre os 15 resultados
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

// BotÃ£o de alteraÃ§Ã£o manual (gatilho exclusivo do admin / Zarbig Mode)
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
    log(`[ok] [youtube] faixa #${m.num} link encontrado (manual): ${m.linkUrl}`);
    render();
    mostrarToast(`track #${m.num} updated!`);
  }

  window.__zbBatchRunning = false;
}

// ExecuÃ§Ã£o em lote: admin usa a api oficial, pÃºblico usa r.jina.ai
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
      log('[info] geraÃ§Ã£o de links cancelada: a playlist do youtube jÃ¡ veio com os links.');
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
      log('[info] geraÃ§Ã£o de links cancelada: a playlist do soundcloud jÃ¡ veio com os links.');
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

  zbProgressoMostrar('links', 'generating links', `0/${total} Â· ${paralelo} parallel`);

  log(`[info] busca em lote via ${viaApi ? 'youtube api' : 'jina'} (${total} faixas, ${paralelo} em paralelo, delay ${delayMs}ms)`);
  if (!viaApi) log(`[info] r.jina.ai: ${jinaRpm()} req/min disponÃ­veis (${getJinaKey() ? 'com chave' : 'sem chave'}).`);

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
        log(`[ok] [${escolhido.provider === 'sc' ? 'soundcloud' : 'youtube'}] faixa #${m.num} link encontrado: ${m.linkUrl}`);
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
      `${concluidas}/${total} Â· ${paralelo}p Â· ${jinaRequestsNaJanela()}/${jinaRpm()} rpm`);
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
    .filter(m => m.linkUrl)
    .map(m => ({ track: m, bloqueio: camposBloqueados([m.ytTitle, m.ytChannel]) }))
    .filter(item => item.bloqueio.length);

  if (!alvo.length) {
    mostrarToast('no saved link matches the keywords');
    return;
  }

  alvo.forEach(({ track, bloqueio }) => {
    track.linkUrl = null;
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
  log(`[info] ${alvo.length} faixa(s) marcadas por keyword no tÃ­tulo/canal do vÃ­deo.`);
  mostrarToast(`${alvo.length} tracks flagged by keywords`);
}

async function tentarUnica(num, tipo) {
  const m = musicasGlobal.find(x => x.num === num);
  if (!m) return;
  
  if (tipo === 'yt') {
    log(`=== re-tentando link faixa #${m.num} ===`);
    zbProgressoMostrar('links', 'retrying track', `#${m.num} Â· ${m.titulo}`);

    try {
      await prepararRetry(m);
      const res = await acharVideoAutomatico(m);
      if (res && (res.id || res.url)) {
        aplicarLinkYt(m, res, document.getElementById('chkYtMusic').checked);
        log(`[ok] [${res.provider === 'sc' ? 'soundcloud' : 'youtube'}] faixa #${m.num} link encontrado no retry: ${m.linkUrl}`);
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

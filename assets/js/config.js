// eBass config: every value that may change per deployment lives here.
// Load this file BEFORE extractor.js and download.js.
//
// these keys are client-side by design (the app has no backend), so they are
// public. keeping them in one file means one place to rotate, and no secret
// buried 3000 lines deep in extractor.js.

window.EBASS_CONFIG = {
  // youtube data api v3, used by admin mode and by the metadata lookup
  youtubeApiKey: 'AIzaSyBN02HbxDwq9KuCjaJa4cqtFV9gvIe_xDk',

  // jina reader proxy: public search runs through it (no api key needed for the
  // anonymous tier, ~20 req/min). a saved user key overrides this.
  jinaApiKey: 'jina_29ee2a28f4a2424c863683cdf95f0378KkKqsO0sHQGlvNRUc8eenCQLH3dh',
  jinaSearchBase: 'https://r.jina.ai/https://www.youtube.com/results?search_query=',
  jinaTimeoutMs: 25000,

  // local download agent. it listens on the visitor own machine only.
  agentBase: 'http://127.0.0.1:8787',
  agentTimeoutMs: 8000,

  // where the download agent zip is published
  agentZipUrl: 'https://github.com/getoledo-co/zarbig/releases/latest/download/zarbig-yt-agent.zip',

  // soundcloud proxy: my own cloudflare worker. GET only, target in ?url=<encoded>,
  // bearer token in the Authorization header, and the browser origin must be the
  // published site (a file:// page sends Origin: null and gets 403).
  // THE TOKEN IS PUBLIC BY DESIGN: this app has no backend, so everything in this
  // file ships to every visitor. it is not a secret and it protects nothing from
  // someone who reads the page â€” it only stops casual crawling of the worker.
  soundcloudProxy: {
    base: 'https://ebass.george-toledo42.workers.dev/',
    token: '371de3328ba78a7dd4c19e71061f863b2d5148bcf62875d64bc33842d4922425',
    timeoutMs: 25000
  }
};

// every localStorage key the app reads or writes, prefixed so a shared origin
// never collides with another tool
window.EBASS_STORAGE = {
  ytKey: 'zb_yt_key',
  adminCfg: 'zb_admin_cfg',
  excludeKeywords: 'zb_exclude_keywords',
  ytLinks: 'zb_yt_links',
  playlistUrl: 'zb_playlist_url',
  urlHistory: 'zb_playlist_history',
  jinaKey: 'zb_jina_key',
  agentToken: 'zb_agent_token',
  agentOpen: 'zb_agent_open',
  scClientId: 'zb_sc_client_id'
};

# eBass

Paste a Spotify playlist link, get a YouTube link for every track.

A DJ preparing a set has to move track by track from Spotify to YouTube, checking
that each result is the right upload and not a cover, a random remix or a fan upload
with four hundred views. A sixty-track playlist eats an afternoon. This does it in
minutes.

## what it does

- **matches on artist + title**, with a query suffix (`official audio`, `topic`) so
  the right upload wins over a bigger but wrong one
- **soundcloud source**: a set or a single track link loads with its own
  permalinks already attached. `generate links` is an opt-in upgrade to youtube,
  and a track whose search fails keeps its soundcloud link instead of going red
- **soundcloud fallback**: when the youtube search finds nothing, `generate links`
  searches soundcloud through a small cloudflare worker of my own and keeps the
  most played result that passes the same artist, title and keyword gates
- **already-owned filter**: paste the filenames from your local crate and it unchecks
  what you already have
- **keyword exclusion**: skip anything whose title **or channel** contains a word you
  list, and re-check the saved links when the list changes
- **optional download** through a local agent that saves the audio to disk
- **export** as csv, txt, artist-title-link list, or bare links

## how it runs

Static HTML, CSS and JavaScript. No build step, no framework, no backend.

- public mode searches through [r.jina.ai](https://jina.ai/reader), which needs no key
- soundcloud pages and its api go through a cloudflare worker proxy configured in
  `assets/js/config.js`; the bearer token there is **public by design** (the app has
  no backend), so it protects nothing on its own — the worker's origin allowlist
  does the real work
- admin mode can use the YouTube Data API instead, with a higher request budget
- downloads need the optional local agent listening on `127.0.0.1:8787`

Open `index.html` in a browser, or serve the folder over any static server.

## config

Keys and endpoints live in `assets/js/config.js`. Nothing else in the code holds a
value you would need to change per deployment.

## structure

```
index.html
assets/
  css/   base, components, app, main (the entry that imports the others)
  js/    config, core (shared helpers), download (local agent),
         sources (playlist loaders: spotify, youtube, soundcloud),
         links (gates, cache, search), extractor (page wiring)
tools/   check-ui.mjs: fails if the markup loses an id, a handler or a styled selector
design_system.md   tokens, components, layout, motion and the JS/CSS contract
```

## check

The JS and the markup are joined only by ids, inline handlers and a few fixed
class names. Nothing throws when one goes missing, so run the guard after any UI edit:

```
node tools/check-ui.mjs
```

## licence

Personal project. Respect the YouTube terms of service when downloading.

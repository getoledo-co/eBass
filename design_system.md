# eBass design system

Normative spec for the eBass interface. Every value below was read from
`assets/css/*.css` and `assets/js/*.js`; nothing here is a proposal. When this
document and the code disagree, **the code is right and this document is a bug** —
fix both in the same commit.

Scope: colour, type, geometry, components, layout, motion, accessibility and the
JS↔CSS contract. Product behaviour (what the app does) lives in `README.md`.

---

## 0. Files and load order

`index.html` links one stylesheet, `assets/css/main.css`, which imports three
partials in this order:

| file | owns |
|---|---|
| `base.css` | tokens (`:root`), reset, raw form controls, scroll rail, cursors, focus ring, `prefers-reduced-motion` opt-out |
| `components.css` | reusable surfaces: card, fold, buttons, badges, modal, toast, tooltip, pill editor, checkbox row |
| `app.css` | page layout (3 zones), track list, results action bar, admin drawer, console, breakpoints |

Relationship to `PROMPT.md`: that brief was the entry point of this folder and has
been deleted by the author. This document now covers the visual layer it used to
describe, and §11 records where the shipped code deviates from it.

Rules:

1. No build step, no preprocessor, no Sass, no Tailwind, no CSS-in-JS, no bundler.
   Plain CSS, one file per layer, imported by `main.css`.
2. New page-specific rule → `app.css`. New reusable surface → `components.css`.
3. New value → token in `base.css` `:root`. A literal colour, radius, duration or
   spacing value inside a rule is a defect unless it is a one-off geometry
   (`width`, `height`, `gap` of a single component).
4. Never re-declare a surface that already exists in `components.css`.

---

## 1. Principles

1. **Instrument console, not dashboard.** Dark display, technical type, hard
   edges, numbers that read from a distance. The page is a piece of audio gear,
   not a web form.
2. **Colour carries meaning, never decoration.** Mint (`--primary`) appears only
   where something is actionable (primary button), active (`aria-pressed`,
   focus), live (`is-online`, progress fill) or resolved (`--ok`). No ambient
   accent tints on panels.
3. **State is legible without reading.** A track row signals selection with a
   2px left edge, not with a fill. A badge is a bordered micro-chip, not a
   coloured word. Shape and position carry the state; colour only reinforces it.
4. **Structure from edges, not shadows.** There is **zero `box-shadow` in the
   codebase**. Depth is a 1px border (`--border-width`) or a 2px one
   (`--border-width-bold`). Blur and gradients are allowed and in use (§4.3);
   they carry light, not depth.
5. **Two type roles only.** Data (titles, artists, links, counters) is mono,
   lowercase, tabular. Labels are uppercase mono with wide tracking. There is no
   sans, no webfont, no display face.
6. **Motion is feedback.** 90–240 ms, no bounce, no auto-animation except the
   running-task sweep. Anything that moves must tell the user something changed.
7. **One accent, one ladder.** One accent colour, one text ladder
   (`text` → `dim` → `mute` → `label`), one spacing scale, one status set. A new
   colour must map to one of those slots, not become a new slot.

---

## 2. Tokens

All of it lives in `assets/css/base.css` `:root` (lines 6–116). Values are the
shipped ones — do not round, re-tint or "improve" them without a decision.

### 2.1 Surface

| token | value | role |
|---|---|---|
| `--bg-base` | `#070b0c` | page backdrop (cold deep teal, not black) |
| `--bg-tint-1` | `#0a1416` | bottom-left gradient tint of the `body` |
| `--bg-tint-2` | `#0c1018` | top-right gradient tint of the `body` |
| `--card-bg` | `rgba(14, 20, 21, 0.55)` | default panel (`.card`) and modal card |
| `--card-bg-2` | `rgba(20, 28, 28, 0.66)` | nested/lifted surface: `.res-footer`, `.admin-group`, row hover |
| `--plate` | `rgba(4, 7, 8, 0.66)` | wells: inputs, `.pill-box`, `.yt-music-toggle`, progress strip, console log |
| `--bg-color` | `#06080a` | **declared, unused** (0 references). Do not build on it. |

Panels are translucent on purpose: the pointer light (`§4.3`) has to read
through them. Opacity of these three values is part of the contract — raising it
kills the light, lowering it breaks text contrast.

### 2.2 Accent

| token | value | role |
|---|---|---|
| `--primary` | `#4dffb0` | the only accent: primary action, active state, live data, focus ring |
| `--primary-ink` | `#04140d` | text/icon colour **on** `--primary` |
| `--primary-dim` | `rgba(77, 255, 176, 0.14)` | accent fill for latched states |

Hardcoded accent shades exist and are the only accepted literals outside the
token block: `#7dffc7` (`.btn-primary:hover`), `#2ee09a` (`.btn-primary:active`),
`rgba(77, 255, 176, 0.04)` (`.track-item.selected` background).

### 2.3 Text ladder (measured against `--card-bg`, not against `--bg-base`)

| token | value | role |
|---|---|---|
| `--text` | `#e6f2ec` | primary reading: track titles, values, h1 |
| `--text-dim` | `#9aa8a2` | secondary: artists, buttons, modal copy, section titles |
| `--text-mute` | `#78867f` | tertiary: counters, numbers, help text, placeholders, empty states |
| `--label` | `#7f8f88` | uppercase field labels and group subtitles |

Contrast for any new text colour must be checked against the **composited**
panel colour (translucent `--card-bg` over the `body` gradient), never against
`--bg-base` alone.

### 2.4 Lines

| token | value | role |
|---|---|---|
| `--line` | `#1d2521` | default hairline: row separators, card border, wells |
| `--line-2` | `#2b352f` | structural line on interactive plates (buttons, card border of the result panel) |
| `--border-strong` | `#4c5952` | input borders, the strongest line; also used for `.yt-meta-key` |
| `--border-color` | `var(--line)` | alias kept for inline JS styles (§9.3) |
| `--border-width` | `1px` | every border |
| `--border-width-bold` | `2px` | header rule, modal card, admin drawer edge only |


### 2.5 Status

| token | value | role |
|---|---|---|
| `--ok` | `#4dffb0` | resolved link, download done (same value as `--primary`) |
| `--err` / `--danger` | `#ff5a5a` | failure, destructive outline, blocked |
| `--err-soft` | `rgba(255, 90, 90, 0.12)` | fill behind failed badges |
| `--warn` / `--warning` | `#ffc24d` | needs review, download warning, quota notice, download progress |
| `--warn-soft` / `--warning-soft` | `rgba(255, 194, 77, 0.12)` | fill behind warning badges |
| `--youtube` | `#ff5a5a` | **declared, unused** |
| `--youtube-soft` | `rgba(255, 90, 90, 0.1)` | **declared, unused** |
| `--admin` | `#b98cff` | config mode only: drawer edge, unlocked switch, config badge |
| `--admin-text` | `#cbb0ff` | config label text |
| `--admin-soft` | `rgba(185, 140, 255, 0.12)` | config fill |

Green doubles as "primary" and "ok". That is intentional and it works because
green only ever appears where there is meaning. Purple is reserved for config
mode; it must never appear outside the config switch, badge and drawer.

`--danger`, `--warning`, `--warning-soft` are aliases of `--err`, `--warn`,
`--warn-soft` (0 direct references today). Use the `--err` / `--warn` names.

### 2.6 Spacing

`--space-1` 4px · `--space-2` 8px · `--space-3` 12px · `--space-4` 16px ·
`--space-5` 24px · `--space-6` 32px.

Usage pattern, visible across `components.css` and `app.css`: `1–2` inside a
chip or icon group, `2–3` between controls in a plate, `3–4` plate padding,
`4` page padding, `5–6` page bottom padding. No off-scale spacing.

### 2.7 Type scale

| token | value | used for |
|---|---|---|
| `--text-xs` | `0.7rem` | buttons, help text, counts, log |
| `--text-sm` | `0.8rem` | track title, inputs, modal copy, primary button label |
| `--text-md` | `0.9rem` | playlist name in `.header-res strong` |
| `--text-lg` | `1.1rem` | **declared, unused** |
| `--text-xl` | `1.6rem` | `h1` only |

Micro labels sit **below** the token scale and are literal values in the current
code: `0.6rem` (group subtitles, agent status, `.yt-meta-key`),
`0.62rem` (field labels, plate titles, tooltip, `.selCount`, progress label,
badges), `0.66rem` (`.yt-meta`, `#debugLog`), `0.68rem` (`.plate-head h2`,
`.custom-modal-card .section-title`). Icon sizes are literal too: `0.9rem`
(`.tool-switch`), `0.95rem` (`.btn-sec i`, `.icon-square`), `1rem`
(`.btn-primary i`).

### 2.8 Primitives

| token | value |
|---|---|
| `--font-mono` | `'Cascadia Mono', 'Consolas', 'SF Mono', ui-monospace, monospace` |
| `--check-size` | `16px` (every checkbox; keeps the control inside a 24px target) |
| `--field-pad` | `9px 10px` |
| `--max-width` | `1320px` (`body`) |
| `--radius` | `0px` — **declared, unused**: no rule reads it, radius is 0 everywhere |
| `--t-fast` | `90ms linear` |
| `--t-base` | `140ms ease-out` |
| `--t-fold` | `240ms ease-out` (paired with `ZB_FOLD_MS = 260` in `core.js`) |

### 2.9 Scroll rail

Chrome's native scrollbar (wide trough + arrow buttons) is replaced with one
hairline in the page accent, painted on every scroller: `--scroll-size` 5px ·
`--scroll-inset` 2px · `--scroll-thumb` `--primary` · hover `--primary` ·
active `#7dffc7`.

The native `scrollbar-width` / `scrollbar-color` properties are **deliberately
not set** — setting them makes Chrome paint its own buttons over the rail. Do not
add them.

Exception: the two side columns of the shell (`.col-source`, `.col-controls`)
suppress the rail entirely with `::-webkit-scrollbar { width: 0; height: 0 }`,
because a 5px accent line drawn against the panel edge read as a second border
belonging to the wrong card. The scroll itself stays (wheel, trackpad, keyboard);
only the paint is gone. They also carry `overflow-x: hidden` — nothing in a side
column is meant to be reached by scrolling sideways.

### 2.10 Cursors

Four cursor tokens, drawn as inline SVG data URIs, one family: light shell
`#e6f2ec`, dark contour `#070b0c`, mint detail, native cursor as fallback.

| token | fallback | applied to |
|---|---|---|
| `--cursor-arrow` | `default` | `html`, `body`, non-interactive rows |
| `--cursor-hand` | `pointer` | `a`, `button`, `summary`, `[role=button]`, `label`, `select` |
| `--cursor-text` | `text` | `input`, `textarea`, `[contenteditable]`, `.pill-box` |
| `--cursor-blocked` | `default` | every `:disabled` control |

New interactive elements inherit through those tag rules; only a custom widget
needs an explicit `cursor:` declaration.

---

## 3. Typography

### 3.1 Base rule

`* { font-family: var(--font-mono); text-transform: lowercase; }` — everything on
the page is mono and **lowercase by default**. Uppercase is always an explicit
`text-transform: uppercase` on a label-like element.

### 3.2 The two roles

| role | case | tracking | size | examples |
|---|---|---|---|---|
| **data** | lowercase | `0.04em` or none | `--text-xs`…`--text-md` | track title, artist, video/channel readout, `#status`, log |
| **label** | uppercase | `0.08em`–`0.18em` | `0.6rem`–`0.68rem` | plate titles, field labels, badges, tooltips, primary button, `.selCount`, progress label |

Tracking ladder in use: `0.04` (button labels), `0.06` (header subtitle),
`0.08` (badges, cancel button, tooltip), `0.1` (primary button, `.selCount`,
`.yt-meta-key`), `0.12` (agent status), `0.14` (field
labels, group subtitles), `0.16` (plate titles, modal title, progress label),
`0.18` (`h1`).

### 3.3 Numbers

Counters, progress info, `.num`, badges, `#selCount` and `#status` set
`font-variant-numeric: tabular-nums`. Any new number the user watches change must
do the same, otherwise the layout shifts while counting.

### 3.4 Line height

`body` 1.45 · `.help-text` 1.5 · `.custom-modal-msg` 1.55 · `textarea` 1.6 ·
`#debugLog` 1.55 · `h1` 1.

---

## 4. Geometry, elevation and layering

### 4.1 Radius

`0`. Square every corner. `border-radius: 0` is set explicitly on the raw
controls in `base.css`; the rest of the page inherits square corners from having
no radius declared. A rounded corner would be a new design decision, not an
adjustment (see §13).

### 4.2 Edges

- 1px `--line` separates rows, wells and panels internally.
- 1px `--line-2` borders interactive plates (`.btn-sec`, `.icon-square`,
  `.tool-switch`, `#resCard`).
- 1px `--border-strong` borders inputs, `.pill-box` and `.btn-url-clear`.
- 2px `--border-width-bold` is structural only: `.app-header` bottom rule,
  `.custom-modal-card`, `.admin-drawer` left edge.
- A state may replace the border colour (accent, `--err`, `--warn`), never the
  width, except on focus where the `outline` is 2px.

### 4.3 Blur and gradients

**Both are allowed, without restriction** (author decision). The ban that the old
brief carried on blur and soft gradients is lifted; what the code ships is the
baseline, not a ceiling.

Current uses of `backdrop-filter`:

| selector | filter | why |
|---|---|---|
| `.card` | `blur(14px) saturate(115%)` | panel frosting so the pointer light reads as a halo moving under it |
| `.admin-drawer-overlay` | `blur(2px)` | dim the page behind the drawer |
| `.admin-drawer` | `blur(18px) saturate(120%)` | keep the drawer reading as glass over the page |
| `.custom-modal-card` | `blur(18px) saturate(120%)` | same, plus a 2px accent border to own focus |

Current gradients: the two fixed radial gradients on `body` (`--bg-tint-2`
top-right, `--bg-tint-1` bottom-left) and the two on `.pointer-light`, plus the
`.zb-progress-sweep` linear gradient and the two 5px caret gradients on `select`.

What still holds: no `box-shadow` replaces an edge (§4.2), and radius stays 0
(§4.1) — those two were not lifted, only blur and gradient were.

### 4.4 Backdrop

`body` paints two fixed radial gradients (`--bg-tint-2` top-right,
`--bg-tint-1` bottom-left) over `--bg-base`, `background-attachment: fixed`.
The pointer light (`.pointer-light`, `z-index: -1`) is a fixed layer with two
radial gradients whose centre follows `--light-x` / `--light-y`, updated by
`core.js` on `pointermove` through `requestAnimationFrame`. It is pointer-only:
coarse pointers and `prefers-reduced-motion` keep it parked at 62vw / 28vh.
`body` must not create a stacking context (no `z-index` on `body`) or the light
gets trapped above the panels.

### 4.5 z-index ladder

| layer | z-index |
|---|---|
| pointer light | `-1` |
| tooltip `[data-tip]::after` / `::before` | `60` / `61` |
| `.skip-link` (focused) | `3000` |
| `#resCard.is-fullscreen` | `3800` |
| `.admin-drawer-overlay` | `3900` |
| `.admin-drawer` | `3901` |
| `.custom-modal-overlay` | `4000` |
| `.zb-progress` | `4500` |
| `.toast-container` | `5000` |

New layer → take the slot from this table. Nothing goes above the toast.


---

## 5. Components

Every component below exists in `components.css` (reusable) or `app.css`
(page-specific). Use the existing class; never restyle a one-off variant into
place.

### 5.1 Card / plate

```html
<section class="card">
  <div class="plate-head"><h2>source</h2><span class="readout">on search</span></div>
  …
</section>
```

- `.card`: `--card-bg`, 1px `--line`, `--space-4` padding, flex column, frosted.
- `.plate-head`: baseline row, 8px gap, 12px bottom margin, 20px min height;
  `h2` at `0.68rem` / uppercase / `0.16em` / `--text-dim`.
- `.readout` inside a plate head: `--text-xs`, `--text-mute`, tabular, pushed
  right with `margin-left: auto`.
- `.list-header` + `.section-title` is the alternative head (agent, tools, admin
  plates); the title type is identical, declared once in `components.css:65`.

### 5.2 Collapsible block (`.zb-fold`)

`core.js` wraps the body in `.zb-fold > .zb-fold-inner` and toggles `.is-open`
(`grid-template-rows: 0fr → 1fr`, `--t-fold`). The body keeps `[hidden]` for
assistive tech and is hidden only after `ZB_FOLD_MS` (260 ms).

Rules: the caret (`.plate-toggle`, 24px) is the only control that closes a card;
while collapsed the whole card is the open target (`.is-collapsed` adds a
`--border-strong` hover edge). An open card is a working area, never a toggle.

### 5.3 Inputs

- `.input-group` = label + control, 12px bottom margin. `label` / `.field-label`:
  uppercase, `0.62rem`, `0.14em`, `--label`.
- Raw controls: 1px `--border-strong`, `--plate` fill, `--field-pad`,
  `--text-sm`, radius 0; `:focus` turns the border `--primary`.
- `select` uses `appearance: none` and a caret drawn with two 5px gradients.
- `textarea`: `120px` tall, `--text-xs`, 1.6 line height, vertical resize.
- `.help-text`: one sentence max, `--text-xs`, `--text-mute`, 4px top margin.
- `.url-row` keeps `#url` and the JS-injected `.btn-url-clear` (38px) on one line.
- `#urlHistory`: the saved links of the last loads (`.url-history-item`, one per
  link, newest first, max 8). Absolute under `.url-row`, full row width, opaque
  `--bg-tint-2` so it reads over the mint button it covers, 1px `--line-2`,
  z 65. Opens on click of the field or `ArrowDown`, closes on pick, on typing,
  on `Escape` and on any click outside. Picking fills the field; the load stays
  a separate click. The input carries `autocomplete="off"`, otherwise the
  browser's own form-history list fights this one.

### 5.4 Buttons

| class | shape | use |
|---|---|---|
| `.btn-primary` | full width, accent fill, `--primary-ink` text, uppercase `0.1em`, 11px padding | the single main action of a plate (`load playlist`, `generate links`) |
| `.btn-sec` | inline-flex, transparent, 1px `--line-2`, `--text-xs` | every secondary action |
| `.btn-danger-outline` | 1px `--err` border and text, fills `--err` on hover | destructive (`reset links`) |
| `.link-btn` | text only, bottom hairline, full width, left aligned | low-emphasis disclosure (`clear saved links`, `show log`, `export options`) |
| `.icon-square` | 30×30, 1px `--line-2`, icon only | folder picker, drawer close, row copy |
| `.tool-switch` | 28×26, latched state via `aria-pressed` | selection toolbar |
| `.plate-toggle` | 24×24 caret, `aria-expanded` | collapse an inline card (title filter) |

Rules: one `.btn-primary` per plate; it is `width: 100%` by default, so an inline
primary needs an explicit override. Disabled = 40% opacity (`.btn-sec`,
`.icon-square`) or transparent with a `--text-mute` border (`.btn-primary`), and
always `--cursor-blocked`. Icon-only buttons need `aria-label` **and** `data-tip`.
A latched `.icon-square` (`aria-pressed="true"`) turns accent, the same way
`.tool-switch` does; the fullscreen switch is the one in use today (§6.3).

### 5.5 Switch row

`.yt-music-toggle` is the inline checkbox row behind every switch (youtube music,
use api, auto-pick, cookies, auto-download): `--plate` fill, 1px `--line`, 32px
min height, 16px checkbox, label `--text-xs` `--text-dim`.

### 5.6 Pill editor

`.pill-box` (min 36px, `--plate`, `--border-strong`; `:focus-within` turns the
border accent) holds `.pill` chips (`--line` fill, 1px `--line-2`) each with a
`.pill-x` (18×18, hover `--err`) plus a borderless `.pill-input` for the next
entry. Every pill grows (`flex: 1 1 auto`) so each line of the box ends at the
same right edge whatever the label lengths are, and its two parts split that
width: label against the left edge, `x` against the right one
(`space-between`). The last line is completed by the input, which always takes
the remaining space. The chip itself is not a field: it carries
`--cursor-arrow`, so the box I-beam stops at the pill edge, and only `.pill-x`
keeps the button hand. A label longer than the box is cut with an ellipsis
(`.pill-label`, `overflow: hidden` + `text-overflow: ellipsis`) instead of
pushing the pill out; when (and only when) the label is cut, `criarPill()` puts
the whole value in `data-full` on the first hover (`scrollWidth` vs `clientWidth`
of the label, measured per hover, never per render) and it shows in a
`.pill::after` tip capped at `260px`, breaking the text
(`overflow-wrap: anywhere`) so a 70 character file name still reads. A label that
fits gets no `data-full`, so no tip. Clicking
the empty area of the box focuses the input (`extractor.js`).
Two editors exist: the excluded words (`#cfgExcludeKeywords`) and the search
suffixes in the config query group (`#cfgSuffixInput`). Both share
`ligarPillBox()`, write to localStorage on every change and keep the same key
contract: `enter`/`,` adds, `Backspace` on the empty field drops the last pill.

The **already owned** list in playlist tools is not a pill editor: a scanned
VirtualDJ folder can bring a thousand names, so that plate shows the count
(`#ownedCount`) and `#btnOwnedView`, and the names open in the wide modal
(§5.9). The input stays, so typing a name still adds to the same list.

### 5.7 Badges (state chips)

One base shape for all six: inline-flex, min 22px, `2px 6px` padding, `0.62rem`
uppercase, `0.08em`, tabular, 1px `--line-2`, transparent.

| class | state | colour |
|---|---|---|
| `.yt-badge` | no link yet | `--text-mute` |
| `.yt-badge.ok` | link resolved (it is an `<a>`) | `--ok` border + text, fills on hover |

The resolved badge is labelled with its provider — `yt link` or `sc link`
(`m.linkSource`) — so a soundcloud permalink is never mistaken for a youtube one.
The readout under the row swaps `video:` for `source:` on the same condition.
| `.yt-badge.err` | search failed, clickable retry | `--err` border, `--err-soft` fill |
| `.dl-badge.ok` / `.warn` / `.err` / `.is-downloading` | download state | `--ok` / `--warn` / `--err` / `--primary` |
| `.owned-badge` | already owned | dashed border = "outside this run" |
| `.art-badge` | official label upload | `--primary` |
| `.artist-warn` | resolved, but artist/title not found in the video | `--warn` + `--warn-soft`, carries a warning icon |

`.yt-badge.err` is also the state `recheck filter` puts a row in: the saved pick
carried an excluded keyword in its title or channel, so the link was dropped
(and its cache entry with it) and the tooltip names the keyword that matched.

Never add a badge that is only a colour: every chip carries text or an icon too
(WCAG 1.4.1), which is why `--err` / `--warn` always come with a label or shape.


### 5.8 Tooltip (`data-tip`)

Attribute driven, no markup, no JS: `[data-tip]::after` renders the label
uppercase `0.62rem` on `--primary` with `--primary-ink` text, and `::before`
draws a 5px rotated square as the caret. It appears on `:hover` **and**
`:focus-visible`, so keyboard users get it too. In `#trackToolbar` the first and
last switch anchor their label inward instead of centering, so it never leaves
the panel edge. `#btnAdminToggle`, `#btnAdminClose` and `#btnExpand` sit against a
panel edge (header, drawer head, results head), where a tooltip above the button
would leave the viewport or be clipped by `#resCard`: those three open
**downward**, right-aligned to the button. The plate carets (`#btnFilterToggle`,
`#btnAgentToggle`) carry **no** `data-tip` at all — `aria-expanded` plus the caret
direction already say the state, and the label only covered the plate content.
`#btnDlFolder` sits at the right end of `.res-footer`, inside `#resCard`, which
clips its children: its label is right-aligned to the button for the same
reason. `#btnOwnedView` in playlist tools opens upward but right-aligned:
centered, half of its label landed outside the 280px column and turned it into a
sideways scroller.

### 5.9 Modal (`showCustomModal`)

Created by `core.js`: `.custom-modal-overlay` (fixed, `rgba(2, 4, 3, 0.78)`,
centered, `--space-4` padding) + `.custom-modal-card` (max 380px, `--card-bg`,
frosted, **2px `--primary` border**).

Anatomy: title (`.section-title`, uppercase, `--primary`) → `.custom-modal-msg`
(`--text-sm`, `--text-dim`, `white-space: pre-line`, so a `\n` in the JS message
is the paragraph break) → optional `#modalInput` → `.custom-modal-actions` as a
1fr/1fr grid: cancel (`.btn-modal-cancel`, outline) + confirm (`.btn-primary`).

Behaviour contract: focus is parked on the card, the page behind goes `inert`,
Escape maps to cancel (never confirm), focus returns to the opener on close, and
the actions stack to one column at ≤560px.

**Wide variant** (`.custom-modal-card.is-wide`) carries a list instead of a
question: `max-width: 560px`, `max-height: min(70vh, 640px)`, flex column, single
column of actions. `abrirListaOwned()` (extractor.js) builds it — title, count
line, `.owned-list` (`flex: 1; min-height: 0; overflow-y: auto`) and a full width
`close`. Each `.owned-item` is a name (ellipsis) plus a `pill-x` that calls
`removerOwned()`; removing the last name closes the pop-up. Ids inside the panel
are read with `querySelector` on the overlay, never with `getElementById`, so
`check-ui.mjs` needs no whitelist entry for them. `.btn-modal-cancel` styles the
close button, so a call site does not have to reuse one of the two modal ids.

### 5.10 Toast

`.toast-container` is fixed bottom-center, `pointer-events: none`, column, and
doubles as a polite live region (`role="status"`, `aria-live="polite"`, set by
`mostrarToast`). `.toast` is an accent plate with ink text, `--text-xs`, entering
through `.show` (opacity + 6px rise, `--t-base`) and removed after 3 s.

Rule: a toast never carries information the user cannot recover elsewhere — it
lives 3 s. Anything that matters also lands in `#status` or the console.

### 5.11 Progress strip (`.zb-progress`)

Fixed to the top edge, `translateY(-100%)` until `.is-active`; `data-kind` names
the owner.

Anatomy: `.zb-progress-row` (uppercase accent label left, tabular `--text-dim`
info right) + `.zb-progress-track` (4px, `--line` trough, `role="progressbar"`
with `aria-valuenow`) + `.zb-progress-fill` (accent, width transition) +
`.zb-progress-sweep` (40% gradient, 1.6 s loop — the only animation that runs
unprompted, because it says "still working" when the percentage stalls).

`data-kind="download"` switches label and fill to `--warn`, so a download run is
distinguishable from a link run at a glance. `zbProgressoMostrar` /
`zbProgressoAtualizar` / `zbProgressoEsconder` (extractor.js) are the only writers.

The strip sits on the top edge, so the page moves down by its real height:
`zbProgressoMostrar()` writes `--progress-h` on `body` and
`.zb-progress.is-active ~ .app-header { padding-top: var(--progress-h, 0px) }`
slides the header clear of it (`--t-base`). Show and hide both re-measure the
results card cap — right away and once more after the slide, because the header
takes height away from `main`.

### 5.12 Track row (`.track-item`)

```
[checkbox] [num] [title / artist / video: … channel: …] [badges…]
```

- Left edge carries selection: `::before` 2px transparent, accent when
  `.selected`. Selected rows also tint `rgba(77,255,176,0.04)` — nothing stronger.
- `.num` is 26px, right aligned, `--text-mute`, tabular.
- `.title` `--text-sm` `--text`; `.artist` `--text-xs` `--text-dim`; both ellipsis
  on one line.
- `.yt-meta` is the technical readout under the track (`0.66rem`, `--text-mute`,
  hidden ≤560px); `.yt-meta-key` is uppercase `0.6rem` `--border-strong`.
- `.track-item.owned` recedes (`.title` → `--text-mute`) and is not selectable.
- `.track-item.empty` is the centred single-line message for "no playlist" /
  "no match", `--cursor-arrow`, no hover.
- `.track-item.skeleton` are static ghost blocks (`.skeleton-box` /
  `.skeleton-bar` on `--line`; sizes `--check-size`, 55%, 30%, 54×22).
  **No shimmer**: the page must not pulse.

### 5.13 Results action bar (`.res-footer`)

`--card-bg-2` plate under the list, `--space-3/4` padding, top hairline.
Order is fixed: youtube-music switch → `#btnYt` (full width primary) → `.dl-row`
(`#btnDl` grows, `#btnDlFolder` 30×30 icon) → `#dlFolderInfo` help line (ellipsis).
Both buttons of `.dl-row` share one height: the folder picker drops the fixed
30px of `.icon-square`, stretches to the row and stays square with
`aspect-ratio: 1`.

While the agent is online `renderAgentStatus()` latches `.is-ready` on `#btnDl`:
the label lifts from `--text-dim` to `--text`, and hover goes `--primary` on text
and border with no fill — the same hover as `#btnDlFolder` beside it, so the
action reads as available instead of dead.

### 5.14 Config drawer

Wide right panel instead of a column card: `.admin-drawer` (fixed,
`min(880px, 100vw)`, `--plate`, frosted, 2px `--admin` left edge,
`translateX(100%)` → `.is-open`), `.admin-drawer-overlay` behind it,
`.admin-drawer-body` as a 2-column grid of `.admin-group` plates (`--card-bg-2`,
1px `--line`), and no footer. The head's X (`#btnAdminClose`) is the way out of
the mode: it turns the mode off and closes the panel. Escape and the overlay
close the panel only, leaving the mode on (the purple gear shows it). ≤720px the
body collapses to one column.

There is **no save button**: every control in the drawer writes on `change`
through `salvarAdminCfg()` (suffix pill edits included), which clamps the number
into range and re-fills the fields from what was actually stored.

`#cfgScFallback` (query group) switches the soundcloud fallback of `generate
links`: on by default, it only runs when the youtube search of a track comes back
empty, and a proxy failure is remembered once per batch instead of retried on
every track.

The header switch `#btnAdminToggle` is the `.icon-square` plate carrying a
`ph-gear`: the glyph never changes, and nothing but the purple fill, the
`aria-label` and the `data-tip` mark the unlocked state.

Purple is the config signal: `#btnAdminToggle.is-unlocked` and the
drawer edge. `.admin-subtitle` (uppercase `0.6rem`, `--label`) labels groups, with
its separator rule turned off inside `.admin-group`.

### 5.15 Console

`#consolePlate` is a `.card` with 0 padding whose `.plate-head` is also the
toggle row. `#debugLog` is a `--plate` textarea, 120px, `0.66rem`,
`--text-dim`, read only. It is the only failure report and must never be
removed — collapsed yes, deleted no.


---

## 6. Layout

### 6.1 Three zones

```
main.layout { grid-template-columns: 300px minmax(0, 1fr) 280px;
              grid-template-areas: "source results settings"; }
```

- **source** (`300px`) — url field, load button, clear-saved-links link.
- **results** (`1fr`) — the work: readout row, tools row, list, action bar.
- **settings** (`280px`) — title filter, download agent, playlist tools.

The results zone is deliberately second and widest: the eye lands on *generate
links* without leaving the top of the page. Settings never sit in front of the
work.

The shell is one viewport tall: `html, body { height: 100% }`, `body` is a flex
column with `overflow: hidden`, the header and the console keep their own height
and `main.layout` (`flex: 1 1 auto; min-height: 0`) takes the rest. The grid row
is `align-items: stretch`, so both side columns are as tall as the row and scroll
inside themselves (`overflow-y: auto`); the results card matches the row. Above
1180px the document itself never scrolls. Below it the shell is released back to
normal flow and the page scrolls again (§6.4).

### 6.2 Empty vs loaded

Empty: one field, one action, ghost rows keeping the panel shaped.
Loaded: dense list, readouts, badges; `.tools-card` flips from `display: none` to
visible (inline style written by `updateToolsVisibility`).

### 6.3 Height contract of the results card

`#resCard` is a flex column with `overflow: hidden` and a capped height
(`--card-h`, measured by the JS in `stretch-results` mode from the height of the
stretched settings column). Only `#lista` scrolls:
`#resCard > *:not(#lista) { flex: 0 0 auto; }` and
`#lista { flex: 1; min-height: 200px; max-height: 56vh; overflow-y: auto }`.
Any new child of the card must not be allowed to shrink, or the footer is clipped.

Because a fold changes the panel height over `--t-fold`, `iniciarRecolhiveis()`
measures twice: on the state change and again after `ZB_FOLD_MS`. Opening the
console shrinks `main` and the card follows it.

**Fullscreen list.** `#btnExpand` (in `.header-res`, `.icon-square` with
`aria-pressed`) toggles `.is-fullscreen` on `#resCard` through
`alternarTelaCheia()` (extractor.js). The card becomes `position: fixed; inset: 0`
at z 3800, `height: auto`, opaque `--bg-base`, and the list drops its cap, so it
owns the viewport minus the console. There is no Fullscreen API: the card head
travels with it and keeps the switch, the icon flips
`ph-arrows-out` → `ph-arrows-in`, `aria-label` and `data-tip` say
`fullscreen list` / `exit fullscreen`, and Escape leaves the mode. Its tooltip
opens downward like the header and drawer switches (§5.8), because `#resCard`
clips its children.

### 6.4 Breakpoints

| width | behaviour |
|---|---|
| >1180px | one-viewport shell (§6.1): the document does not scroll; `source` and `settings` scroll inside themselves and only `#lista` scrolls in the results card |
| ≤1180px | 2 columns: `source` + `settings` stack left, `results` keeps the right side; the shell is released (`html, body` height auto, `body` block, columns `overflow: visible`), card height becomes auto, list capped at 56vh |
| ≤860px | single column, order source → results → settings; header wraps and the subtitle takes its own line |
| ≤560px | page padding drops to `--space-3`; `h1` 1.3rem; readout and tools rows wrap; `.yt-meta` hidden; badge gap 2px; modal actions stack |
| ≤720px | admin drawer body becomes one column |
| ≤1024px | JS only: `fitPlaceholderRows()` stops resizing ghost rows |

Mobile is secondary but must not break: everything above is a reflow, never a
horizontal scroll.

---

## 7. Motion

| token | value | used by |
|---|---|---|
| `--t-fast` | `90ms linear` | colour, border and background changes (34 uses) |
| `--t-base` | `140ms ease-out` | toast enter, tooltip landing, drawer slide, progress fill, pointer-light opacity |
| `--t-fold` | `240ms ease-out` | `.zb-fold` grid rows (paired with the 260 ms hide timer) |

Rules:

1. Nothing above ~240 ms except the progress sweep (1.6 s) and the spinner.
2. No bounce, no spring, no transform on layout elements (except `.tool-switch i`
   dipping 1px on press, and `scale(0.88)` on `:active`).
3. No auto-animation on load, no hover-triggered expansion, no carousel.
4. Every transition dies under `prefers-reduced-motion: reduce`, plus the fold
   transition and the pointer light (kept parked at 0.8 opacity).

## 8. Accessibility contract

Non-negotiable; these are implemented today and must survive any restyle.

- **Focus ring**: `:where(a, button, input, textarea, select, summary,
  [tabindex]):focus-visible { outline: 2px solid var(--primary); outline-offset:
  1px }`. Never removed, never replaced by a colour change alone.
- **Skip link** to `#main`, visible only when focused.
- **`.sr-only`** for text that must be announced but not drawn.
- **Targets**: smallest interactive control is 24×24 (`.plate-toggle`); icon
  buttons are 30×30; checkboxes are 16px inside a ≥24px target.
- **Live regions**: `#status` and `#toastContainer` are `role="status"` +
  `aria-live="polite"`; the progress track is a `progressbar` with
  `aria-valuenow`.
- **State attributes are the API**: `aria-pressed` (`.tool-switch`),
  `aria-expanded` (`aria-controls` toggles), `aria-hidden` (decorative icons,
  hidden progress), `inert` (page behind the modal), `disabled` (unavailable
  action).
- **Never colour alone**: every status also carries text or an icon (§5.7).
- **Focus is trapped and restored** in modals; Escape is cancel.
- **Contrast**: text is measured against the composited panel colour; new colours
  must hit at least AA for body text before they enter a token.

## 9. JS ↔ CSS contract

The markup and the JS are joined only by ids, inline handlers and a few fixed
class names. Nothing throws when one side goes missing — the page just stops
working, silently. `tools/check-ui.mjs` exists for exactly that:

```
node tools/check-ui.mjs
```

It fails if an id the JS reads is absent from `index.html`, if an inline handler
has no function, or if one of the fixed selectors lost its CSS.

### 9.1 Ids

- Static ids live in `index.html` and are read with `getElementById`.
- Runtime ids created by JS: `btnClearUrl`, `track-<num>`, `badge-yt-<num>`,
  `dl-badge-<num>`, `modalTitle`, `modalInput`, `modalBtnConfirm`,
  `modalBtnCancel`, `zbModal*`.
- Renaming an id requires changing the HTML **and** the JS in the same commit.

### 9.2 Classes the JS reads or writes

Written by `core.js`: `zb-fold`, `zb-fold-inner`, `is-open`, `is-collapsed`,
`toast` + `show`, `zb-progress` + `is-active`, `pointer-light` + `is-live`.
Written by `extractor.js`: `is-fullscreen` on `#resCard` (§6.3) and `is-wide` on
the owned-files pop-up (§5.9).
Written by `download.js`: `is-ready` on `#btnDl` (§5.13).

Read by JS (from `check-ui.mjs`): `main`, `.app-header`, `.col-controls`,
`.stretch-results`, `.badges-container`, `.custom-modal-card`, `.pill`,
`.zarbig-opt-item`, `.is-active`, `.is-online`, `.is-unsupported`, `.show`,
`.pointer-light`, `[aria-controls=…]`, and the `#modal*` / `#zbModal*` ids.

### 9.3 Inline styles written by JS

`extractor.js` writes a handful of inline styles into its modal template using
tokens (`var(--border-width)`, `var(--border-color)`) — that is why
`--border-color` exists as an alias. Keep those tokens defined, or fix the JS in
the same commit.


---

## 10. Copy and iconography

### 10.1 Copy

- **UI strings: English, lowercase.** The global `text-transform: lowercase`
  makes it visual; write the source lowercase too, so the DOM and the screen
  agree.
- **Debug log: Portuguese is allowed.** `log()` lines in `extractor.js` mix PT
  ("faixa #12 sem candidato…") and EN; the console is a technical channel, not UI.
- **Labels are nouns or verb phrases, 1–3 words**: `source`, `title filter`,
  `load playlist`, `generate links`, `retry failed`.
- **Help text carries one sentence and one idea.** If it needs two sentences, the
  second one belongs in the console or in a modal.
- **Modal copy** explains the consequence before offering the action
  ("searching again replaces those links with search results…").
- No marketing voice, no exclamation marks, no emoji in UI strings.

### 10.2 Icons

- Phosphor, loaded from CDN in `index.html` (`unpkg.com/@phosphor-icons/web`).
  No local icon files, no SVG sprite, no icon font of our own.
- Markup: `<i class="ph ph-play" aria-hidden="true"></i>`. Decorative icons are
  **always** `aria-hidden="true"`; the accessible name lives on the button
  (`aria-label`) and the visible hint in `data-tip`.
- Size comes from the component (`0.9rem`–`1rem`), never inline.
- One icon per action, chosen from the existing vocabulary (32 icons in use):
  `ph-arrow-counter-clockwise`, `ph-arrows-clockwise`, `ph-arrows-in`,
  `ph-arrows-left-right`, `ph-arrows-out`, `ph-broom`, `ph-caret-down`,
  `ph-caret-up`, `ph-check-square`,
  `ph-clipboard-text`, `ph-copy`, `ph-download-simple`, `ph-eraser`, `ph-export`,
  `ph-file-csv`, `ph-floppy-disk`, `ph-folder`, `ph-folder-open`, `ph-funnel`,
  `ph-gear`, `ph-link`, `ph-list-bullets`, `ph-list-checks`,
  `ph-pencil-simple`, `ph-play`, `ph-plug`, `ph-square`,
  `ph-terminal`, `ph-trash`, `ph-warning`, `ph-x`, `ph-youtube-logo`.
  A new concept needs a new icon; a new button does not.

---

## 11. Known debt and deviations

Recorded so the next person does not "fix" a decision or repeat a mistake.

1. **Resolved: blur and gradients.** The old brief (`PROMPT.md`, deleted) banned
   them; the author lifted that ban, and the code always shipped them (§4.3). Do
   not "clean them up" to honour the deleted brief. Still standing from that
   brief: radius 0 (§4.1) and no soft shadow in place of an edge (§4.2).
2. **Dead tokens**: `--bg-color`, `--radius`, `--text-lg`, `--youtube`,
   `--youtube-soft` are declared and never referenced. Aliases `--danger`,
   `--warning`, `--warning-soft` duplicate `--err`, `--warn`, `--warn-soft`.
3. **`var(--text-muted)` in `extractor.js`** (3 uses in the video-picker modal
   template) does not exist — the real name is `--text-mute`, and there is also
   `--text-dim`. Those inline declarations are dropped by the browser and the
   element inherits its colour. The same template hardcodes `#0a0a0a` and `#fff`.
4. **Micro type sizes are literals**, not tokens (`0.6`, `0.62`, `0.66`,
   `0.68rem`). The scale below `--text-xs` is real but undocumented in code.
5. **Resolved: `toggleFilterBody` was dead code, now removed.** `index.html:104`
   carried `onclick="toggleFilterBody()"` and no such function existed, so every
   click on the title-filter caret threw `ReferenceError: toggleFilterBody is not
   defined`. The caret itself always worked: the fold is wired by
   `marcarRecolhivel()` in `core.js` via `iniciarRecolhiveis()`, and it is the
   only thing that ever acted. The attribute is gone; `check-ui.mjs` is green.
6. **Duplicated rules in `app.css`**: `#consoleBody` padding and `[hidden]` are
   declared twice (lines 566–573), and the comment above them refers to a
   `toggleBox()` that no longer exists — the console is folded by
   `marcarRecolhivel()` in `core.js` like every other card. Stale comment, real
   duplication.
7. **Breakpoints are spread over four places**: CSS 1180 / 860 / 560 / 720 and
   `1024` inside `fitPlaceholderRows()`. A new responsive rule must consider all
   of them.
8. **No automated visual regression.** Validation is `node tools/check-ui.mjs`
   plus driving the page with `C:\Users\User\cl-tools\pw\play.mjs`.

---

## 12. Checklist for any new UI

1. Can an existing component carry it? If yes, stop.
2. Value needed? Add a token in `base.css` `:root`, use it, never inline.
3. Colour needed? Map it to accent, text ladder, line or status. No new hue.
4. New id, new inline handler or renamed class? Change HTML and JS in the same
   commit, then run `node tools/check-ui.mjs` (must print `ok: …`).
5. Keyboard: tab order, `:focus-visible` ring, Enter/Space on anything with
   `role="button"`, Escape on anything modal.
6. Numbers that change get `tabular-nums`; icon-only controls get `aria-label` +
   `data-tip`.
7. Motion ≤240 ms, no bounce, and dead under `prefers-reduced-motion`.
8. Check the three breakpoints (1180 / 860 / 560) and one mobile width.
9. Run the flow in a browser and confirm the console has no error.

---

## 13. Open decisions (not assumed here)

These are the remaining forks in the current code. This document describes the
shipped state and leaves each one to an explicit decision; until then, do not
"improve" them silently.

Already decided: **blur and gradients are allowed** (§4.3) and
**`toggleFilterBody` was removed** as dead code (§11.5).

| # | question | options | leaning |
|---|---|---|---|
| 1 | Sub-`--text-xs` sizes | add `--text-2xs` / `--text-3xs` tokens · keep literals · round everything up to `--text-xs` | add tokens: 4 literal sizes for one role is a scale that never got written down |
| 2 | Dead tokens and aliases | delete · keep as compatibility aliases · keep all and document | delete the unused, keep `--border-color` (JS uses it) |
| 3 | `var(--text-muted)` + `#0a0a0a` / `#fff` in the picker modal | fix to tokens · leave as is | fix: three broken declarations in the one modal that predates the system |
| 4 | `.btn-primary` full-width default | keep · make it inline by default and force width on the two real primaries | keep: two call sites, no bug today |

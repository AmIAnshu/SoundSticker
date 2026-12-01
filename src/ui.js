// Shadow DOM UI for SoundSticker (v1.3.0).
// Strictly Trusted-Types-safe (createElement only, zero innerHTML).
// Features: Real YouTube Search (All / Videos / Short <4m / Shorts + Load More + Autocomplete),
// Direct Paste-URL MP4 loading, Meme Soundboard (MyInstants), Local Upload tabs, and 1-Click Auto-Create.
(() => {
  const WAAS = (window.WAAS = window.WAAS || {});
  const log = (lvl, ev, data) => WAAS.log(lvl, ev, data);
  const FRAME = 1 / 30;
  const MIN_LEN = 0.3;
  const DEFAULT_LEN = 8;

  const CSS = `
  :host { all: initial; }
  * { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; -webkit-font-smoothing: antialiased; }
  .overlay {
    position: fixed; inset: 0; z-index: 2147483001;
    background: rgba(11, 20, 26, 0.58); -webkit-backdrop-filter: blur(3px); backdrop-filter: blur(3px);
    display: flex; align-items: center; justify-content: center; padding: 14px;
    animation: fadeIn 140ms ease-out;
  }
  @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
  @keyframes popIn { from { opacity: 0; transform: translateY(8px) scale(0.985); } to { opacity: 1; transform: translateY(0) scale(1); } }
  @keyframes shimmer { 0% { background-position: -200% 0; } 100% { background-position: 200% 0; } }

  .panel {
    --bg:#ffffff; --surface:#ffffff; --fg:#111b21; --muted:#54656f; --card:#f5f6f6; --card-hover:#eceff1;
    --line:#dde2e5; --accent:#00a884; --accent-hover:#008f72; --accent-soft:rgba(0,168,132,0.12); --accent-fg:#ffffff;
    --ok:#25d366; --ok-bg:rgba(37,211,102,0.15); --warn:#c98a00; --warn-bg:rgba(240,180,0,0.18);
    --no:#8696a0; --err:#d13b3b; --img-outline:rgba(0,0,0,0.09); --shadow:0 20px 60px rgba(0,0,0,0.28), 0 2px 10px rgba(0,0,0,0.12);
    width: min(790px, 96vw); max-height: 92vh; overflow: auto;
    background: var(--bg); color: var(--fg); border: 1px solid var(--line);
    border-radius: 18px; padding: 0 0 16px; box-shadow: var(--shadow);
    font-size: 13.5px; line-height: 1.45;
    animation: popIn 180ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  .panel.dark {
    --bg:#111b21; --surface:#182229; --fg:#e9edef; --muted:#8696a0; --card:#1f2c33; --card-hover:#26353d;
    --line:#2a3942; --accent:#00a884; --accent-hover:#06cf9c; --accent-soft:rgba(0,168,132,0.18);
    --ok-bg:rgba(37,211,102,0.20); --warn-bg:rgba(240,180,0,0.20);
    --img-outline:rgba(255,255,255,0.10); --shadow:0 24px 64px rgba(0,0,0,0.6), 0 2px 12px rgba(0,0,0,0.35);
  }

  .hdr {
    position: sticky; top: 0; z-index: 20;
    background: var(--bg); border-bottom: 1px solid var(--line);
    padding: 14px 20px 0;
  }
  .hdr-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  h2 { margin: 0; font-size: 18px; font-weight: 700; letter-spacing: -0.015em; text-wrap: balance; display: flex; align-items: center; gap: 8px; }
  .ver-pill { font-size: 11px; font-weight: 600; padding: 2px 7px; border-radius: 99px; background: var(--card); color: var(--muted); border: 1px solid var(--line); font-variant-numeric: tabular-nums; }
  .sub { color: var(--muted); font-size: 12px; margin-top: 2px; text-wrap: pretty; }
  .hdr-r { display: flex; align-items: center; gap: 8px; flex: none; }
  .badge { display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px; border-radius: 99px; font-size: 11.5px; font-weight: 600; border: 1px solid var(--line); background: var(--card); color: var(--muted); }
  .badge.ok { background: var(--ok-bg); border-color: rgba(37,211,102,0.45); color: var(--fg); }
  .close {
    width: 34px; height: 34px; border-radius: 50%; border: none; background: transparent;
    color: var(--muted); font-size: 22px; display: inline-flex; align-items: center; justify-content: center;
    transition-property: background-color, color, transform; transition-duration: 140ms; transition-timing-function: ease-out;
  }
  .close:hover { background: var(--card); color: var(--fg); }
  .close:active { transform: scale(0.94); }

  .tabs { display: flex; gap: 4px; margin: 10px 0 0; overflow-x: auto; }
  .tabs button {
    border: none; background: none; color: var(--muted); padding: 9px 13px;
    font-size: 13px; font-weight: 600; border-bottom: 2.5px solid transparent;
    white-space: nowrap; border-radius: 8px 8px 0 0;
    transition-property: color, background-color, border-color; transition-duration: 140ms; transition-timing-function: ease-out;
  }
  .tabs button:hover:not(:disabled) { color: var(--fg); background: var(--card); }
  .tabs button.on { color: var(--accent); border-bottom-color: var(--accent); }

  .body-wrap { padding: 12px 20px 0; }
  .tabdesc { color: var(--muted); font-size: 12.5px; margin: 2px 2px 10px; text-wrap: pretty; }

  section {
    background: var(--card); border: 1px solid var(--line);
    border-radius: 12px; padding: 14px 16px; margin: 10px 0;
    transition-property: opacity; transition-duration: 160ms; transition-timing-function: ease-out;
  }
  section.off { opacity: 0.46; pointer-events: none; }
  h3 { margin: 0 0 10px; font-size: 13.5px; font-weight: 700; display: flex; align-items: center; gap: 8px; text-wrap: balance; }
  h3 .n {
    display: inline-flex; width: 22px; height: 22px; border-radius: 50%;
    background: var(--accent); color: var(--accent-fg);
    align-items: center; justify-content: center; font-size: 11.5px; font-weight: 700;
    font-variant-numeric: tabular-nums; flex: none;
  }

  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 6px 0; }
  .grow { flex: 1; }
  .muted { color: var(--muted); font-size: 12px; }
  .num { font-variant-numeric: tabular-nums; }
  .note { color: var(--warn); font-size: 12.5px; }

  button {
    font: inherit; cursor: pointer;
    transition-property: background-color, border-color, color, transform, box-shadow;
    transition-duration: 140ms; transition-timing-function: ease-out;
  }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  button:active:not(:disabled) { transform: scale(0.97); }
  button:focus-visible, input:focus-visible, select:focus-visible {
    outline: 2px solid var(--accent); outline-offset: 2px;
  }

  .act {
    padding: 8px 16px; border-radius: 99px; border: none;
    background: var(--accent); color: var(--accent-fg); font-weight: 600; font-size: 13px;
    box-shadow: 0 1px 3px rgba(0,0,0,0.14);
  }
  .act:hover:not(:disabled) { background: var(--accent-hover); }
  .sec {
    padding: 6px 12px; border-radius: 99px; border: 1px solid var(--line);
    background: var(--surface); color: var(--fg); font-size: 12.5px; font-weight: 500;
  }
  .sec:hover:not(:disabled) { background: var(--card-hover); border-color: var(--muted); }
  .icon { width: 30px; height: 30px; padding: 0; border-radius: 8px; display: inline-flex; align-items: center; justify-content: center; }

  /* Search box + Autocomplete dropdown */
  .search-wrap { position: relative; flex: 1; min-width: 240px; }
  .search-in {
    width: 100%; padding: 9px 14px; border-radius: 99px;
    border: 1.5px solid var(--line); background: var(--surface); color: var(--fg);
    font: inherit; font-size: 13.5px;
    transition-property: border-color, box-shadow; transition-duration: 140ms;
  }
  .search-in:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); outline: none; }
  .ac-menu {
    position: absolute; left: 0; right: 0; top: calc(100% + 5px); z-index: 40;
    background: var(--surface); border: 1px solid var(--line); border-radius: 12px;
    box-shadow: 0 12px 32px rgba(0,0,0,0.22); overflow: hidden; padding: 4px;
  }
  .ac-item {
    width: 100%; text-align: left; border: none; background: transparent; color: var(--fg);
    padding: 8px 12px; border-radius: 8px; font-size: 13px; display: flex; align-items: center; gap: 8px;
  }
  .ac-item:hover, .ac-item.active { background: var(--accent-soft); color: var(--fg); }
  .ac-ico { color: var(--muted); font-size: 12px; }

  /* Filter & quick-topic chips */
  .chips { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; margin: 8px 0 4px; }
  .chip {
    padding: 4px 11px; border-radius: 99px; border: 1px solid var(--line);
    background: var(--surface); color: var(--muted); font-size: 12px; font-weight: 600;
  }
  .chip:hover:not(:disabled) { color: var(--fg); border-color: var(--muted); }
  .chip.on { background: var(--accent); border-color: var(--accent); color: var(--accent-fg); }
  .chip.subtle { font-weight: 500; font-size: 11.5px; background: transparent; }

  /* Segmented switcher */
  .seg { display: inline-flex; background: var(--surface); border: 1px solid var(--line); border-radius: 99px; padding: 2px; gap: 2px; }
  .seg button { border: none; padding: 5px 12px; border-radius: 99px; background: transparent; color: var(--muted); font-size: 12.5px; font-weight: 600; }
  .seg button:hover:not(.on):not(:disabled) { color: var(--fg); }
  .seg button.on { background: var(--accent); color: var(--accent-fg); }

  /* Collapsed results banner */
  .collapsed-bar {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    background: var(--surface); border: 1px solid var(--line); border-radius: 10px;
    padding: 8px 12px; margin-top: 8px; font-size: 12.5px;
  }
  .collapsed-title { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  /* Rich YouTube video cards */
  .results-scroll { max-height: 330px; overflow: auto; margin-top: 10px; padding: 2px 2px 4px; }
  .results { display: grid; grid-template-columns: repeat(auto-fill, minmax(215px, 1fr)); gap: 10px; }
  .card {
    background: var(--surface); border: 1px solid var(--line); border-radius: 10px;
    overflow: hidden; display: flex; flex-direction: column; cursor: pointer;
    transition-property: transform, border-color, box-shadow; transition-duration: 150ms; transition-timing-function: ease-out;
  }
  .card:hover { border-color: var(--accent); transform: translateY(-2px); box-shadow: 0 6px 18px rgba(0,0,0,0.12); }
  .card.sel { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-soft); }
  .card-thumb-wrap { position: relative; width: 100%; aspect-ratio: 16/9; background: #0c1216; overflow: hidden; }
  .card-thumb {
    width: 100%; height: 100%; object-fit: cover; display: block;
    outline: 1px solid var(--img-outline); outline-offset: -1px;
    transition-property: transform; transition-duration: 200ms; transition-timing-function: ease-out;
  }
  .card:hover .card-thumb { transform: scale(1.035); }
  .dur-pill {
    position: absolute; right: 6px; bottom: 6px;
    background: rgba(10,14,18,0.86); color: #fff; font-size: 11px; padding: 2px 6px;
    border-radius: 5px; font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: 0.01em;
  }
  .dur-pill.short { background: #e02424; }
  .hover-tag {
    position: absolute; left: 6px; top: 6px; opacity: 0;
    background: rgba(0,168,132,0.92); color: #fff; font-size: 11px; font-weight: 700;
    padding: 2px 8px; border-radius: 99px;
    transition-property: opacity; transition-duration: 140ms;
  }
  .card:hover .hover-tag { opacity: 1; }
  .card-body { padding: 8px 10px 9px; display: flex; flex-direction: column; gap: 3px; flex: 1; }
  .card-title {
    font-size: 12.5px; font-weight: 600; line-height: 1.3; text-wrap: balance;
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  }
  .card-meta { font-size: 11.5px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }

  .skel {
    height: 168px; border-radius: 10px; border: 1px solid var(--line);
    background: linear-gradient(90deg, var(--surface) 25%, var(--card-hover) 50%, var(--surface) 75%);
    background-size: 200% 100%; animation: shimmer 1.2s infinite linear;
  }
  .load-more-wrap { display: flex; justify-content: center; margin-top: 12px; }

  /* Sound list */
  .sound-list { display: flex; flex-direction: column; gap: 6px; max-height: 250px; overflow: auto; margin-top: 8px; }
  .sound-row { display: flex; align-items: center; gap: 8px; background: var(--surface); border: 1px solid var(--line); border-radius: 9px; padding: 7px 10px; }
  .sound-name { flex: 1; font-size: 13px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .action-box { background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; margin-top: 8px; }

  /* Inputs */
  input[type=text], input[type=url] { padding: 6px 10px; border-radius: 8px; border: 1px solid var(--line); background: var(--surface); color: var(--fg); font: inherit; }
  input[type=text].meta-in { width: 220px; padding: 6px 9px; }
  .meta { display: grid; grid-template-columns: auto 1fr; gap: 6px 12px; align-items: center; margin: 6px 0 10px; }
  input[type=number] { width: 76px; padding: 5px 7px; border-radius: 7px; border: 1px solid var(--line); background: var(--surface); color: var(--fg); font: inherit; font-variant-numeric: tabular-nums; }
  select { padding: 6px 10px; border-radius: 8px; border: 1px solid var(--line); background: var(--surface); color: var(--fg); font: inherit; max-width: 100%; }
  label.chk { display: flex; gap: 8px; align-items: flex-start; margin: 6px 0; }

  /* Video & Trimmer */
  video {
    display: block; width: 100%; max-height: 290px; background: #000; border-radius: 10px;
    outline: 1px solid var(--img-outline); outline-offset: -1px;
  }
  .thumb {
    width: 148px; height: 148px; object-fit: contain; border-radius: 10px;
    outline: 1px solid var(--img-outline); outline-offset: -1px;
    background: repeating-conic-gradient(#c6ccd0 0 25%, #eceff1 0 50%) 50% / 16px 16px;
  }
  .track { position: relative; height: 36px; margin: 14px 8px 6px; background: var(--line); border-radius: 8px; cursor: pointer; touch-action: none; -webkit-user-select: none; user-select: none; }
  .track.audio { height: 50px; }
  .track canvas { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; border-radius: 8px; }
  .track .sel { position: absolute; top: 0; bottom: 0; background: rgba(0,168,132,0.34); border-top: 2.5px solid var(--accent); border-bottom: 2.5px solid var(--accent); pointer-events: none; }
  .track .handle { position: absolute; top: -5px; bottom: -5px; width: 16px; margin-left: -8px; background: var(--accent); border-radius: 5px; cursor: ew-resize; box-shadow: 0 2px 6px rgba(0,0,0,0.28); }
  .track .handle::after { content: ""; position: absolute; left: 5px; top: 11px; bottom: 11px; width: 4px; border-left: 1.5px solid rgba(255,255,255,0.9); border-right: 1.5px solid rgba(255,255,255,0.9); }
  .track .ph { position: absolute; top: -7px; bottom: -7px; width: 2.5px; margin-left: -1.25px; background: var(--fg); border-radius: 2px; pointer-events: none; }
  .times { display: flex; justify-content: space-between; font-size: 11.5px; color: var(--muted); margin: 0 8px; font-variant-numeric: tabular-nums; }
  .dur-badge { display: inline-flex; align-items: center; padding: 3px 9px; border-radius: 99px; background: var(--accent-soft); color: var(--fg); font-weight: 700; font-size: 12px; font-variant-numeric: tabular-nums; }
  .trim { display: grid; grid-template-columns: auto auto 1fr; gap: 6px 10px; align-items: center; margin-top: 6px; }
  .summary { background: var(--surface); border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; margin: 6px 0; font-size: 12.5px; }

  /* Interactive Manual Crop Editor */
  .crop-panel {
    margin-top: 10px; padding: 12px; border-radius: 10px;
    background: var(--surface); border: 1px solid var(--line);
  }
  .crop-layout { display: flex; gap: 14px; align-items: flex-start; flex-wrap: wrap; }
  .crop-stage-outer {
    flex: 1; min-width: 240px; display: flex; align-items: center; justify-content: center;
    background: #0b1116; border-radius: 10px; padding: 8px; overflow: hidden;
    outline: 1px solid var(--img-outline); outline-offset: -1px;
  }
  .crop-stage {
    position: relative; overflow: hidden; -webkit-user-select: none; user-select: none; touch-action: none;
    line-height: 0; border-radius: 4px;
  }
  .crop-stage canvas { display: block; width: 100%; height: 100%; }
  .crop-box {
    position: absolute; border: 2px solid #00d9a5;
    box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.58);
    cursor: move; touch-action: none;
  }
  .crop-grid-v, .crop-grid-h { position: absolute; pointer-events: none; }
  .crop-grid-v { top: 0; bottom: 0; left: 33.333%; width: 33.333%; border-left: 1px dashed rgba(255,255,255,0.42); border-right: 1px dashed rgba(255,255,255,0.42); }
  .crop-grid-h { left: 0; right: 0; top: 33.333%; height: 33.333%; border-top: 1px dashed rgba(255,255,255,0.42); border-bottom: 1px dashed rgba(255,255,255,0.42); }
  .crop-h {
    position: absolute; width: 14px; height: 14px; background: #ffffff;
    border: 2px solid #00a884; border-radius: 3px;
    box-shadow: 0 1px 4px rgba(0,0,0,0.45);
  }
  .crop-h::after { content: ""; position: absolute; inset: -6px; }
  .crop-h.nw { top: -7px; left: -7px; cursor: nwse-resize; }
  .crop-h.ne { top: -7px; right: -7px; cursor: nesw-resize; }
  .crop-h.sw { bottom: -7px; left: -7px; cursor: nesw-resize; }
  .crop-h.se { bottom: -7px; right: -7px; cursor: nwse-resize; }
  .crop-h.n { top: -6px; left: 50%; margin-left: -7px; width: 14px; height: 10px; cursor: ns-resize; }
  .crop-h.s { bottom: -6px; left: 50%; margin-left: -7px; width: 14px; height: 10px; cursor: ns-resize; }
  .crop-h.w { left: -6px; top: 50%; margin-top: -7px; width: 10px; height: 14px; cursor: ew-resize; }
  .crop-h.e { right: -6px; top: 50%; margin-top: -7px; width: 10px; height: 14px; cursor: ew-resize; }
  .crop-side { width: 132px; flex: none; display: flex; flex-direction: column; align-items: center; gap: 8px; }
  .crop-preview {
    width: 108px; height: 108px; border-radius: 10px; display: block;
    outline: 1px solid var(--img-outline); outline-offset: -1px;
    background: repeating-conic-gradient(#c6ccd0 0 25%, #eceff1 0 50%) 50% / 14px 14px;
  }
  .crop-dim { font-size: 11.5px; color: var(--muted); font-variant-numeric: tabular-nums; text-align: center; }

  /* Quality matrix */
  table.grid { border-collapse: separate; border-spacing: 3px; margin: 6px 0; font-size: 11.5px; font-variant-numeric: tabular-nums; }
  table.grid th { color: var(--muted); font-weight: 600; padding: 2px 4px; text-align: center; }
  table.grid th.side { text-align: right; }
  table.grid td button { width: 52px; padding: 5px 0; border-radius: 6px; border: 1px solid transparent; font-size: 11.5px; background: transparent; color: var(--no); }
  table.grid td button.ok { background: var(--ok-bg); color: var(--fg); }
  table.grid td button.baja { background: var(--warn-bg); color: var(--fg); }
  table.grid td button.no, table.grid td button.fuera { cursor: default; opacity: 0.6; }
  table.grid td button.sel { border-color: var(--fg); font-weight: 700; }
  .legend { display: flex; gap: 12px; flex-wrap: wrap; font-size: 11.5px; color: var(--muted); }
  .legend i { display: inline-block; width: 12px; height: 12px; border-radius: 3px; vertical-align: -2px; margin-right: 4px; }

  /* Progress & result */
  .stale { color: var(--warn); font-size: 12.5px; font-weight: 600; }
  .bar { height: 7px; background: var(--line); border-radius: 99px; overflow: hidden; margin-top: 8px; }
  .bar > div { height: 100%; width: 0; background: var(--accent); border-radius: 99px; transition-property: width; transition-duration: 180ms; transition-timing-function: ease-out; }
  .status { font-size: 12.5px; margin: 6px 0 0; min-height: 18px; color: var(--muted); font-variant-numeric: tabular-nums; }
  .status.err { color: var(--err); font-weight: 600; }
  .status.ok { color: var(--accent); font-weight: 600; }
  .result { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; margin-top: 12px; padding: 12px; background: var(--surface); border: 1px solid var(--line); border-radius: 10px; }
  details { margin-top: 8px; }
  summary { cursor: pointer; color: var(--muted); font-size: 12.5px; font-weight: 500; }
  .footer-tools { padding: 4px 20px 0; }
  .compat-warn {
    margin: 10px 20px 0; padding: 10px 14px; border-radius: 10px;
    background: var(--warn-bg); border: 1px solid var(--warn);
    color: var(--fg); font-size: 12.5px; line-height: 1.4;
  }

  /* Mobile browser floating quick-launch button (only shown on touch devices like Android Mises/Kiwi) */
  .mobile-fab {
    position: fixed; right: 16px; bottom: 86px; z-index: 2147483000;
    height: 48px; padding: 0 16px; border-radius: 99px; border: none;
    background: #00a884; color: #ffffff; font-weight: 700; font-size: 14px;
    display: inline-flex; align-items: center; gap: 7px;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.34); cursor: pointer;
    touch-action: manipulation;
  }
  .mobile-fab:active { transform: scale(0.95); }

  /* Mobile touch ergonomics (Android Mises / Kiwi / Edge even in Desktop Site mode) */
  @media (pointer: coarse), (max-width: 680px) {
    .overlay { padding: 6px; align-items: flex-end; }
    .panel { width: 98vw; max-height: 94dvh; border-radius: 16px; font-size: 14px; }
    .hdr { padding: 12px 14px 0; }
    .body-wrap { padding: 10px 14px 0; }
    .footer-tools { padding: 4px 14px 0; }
    section { padding: 12px; }
    button.act, button.sec, .tabs button { min-height: 40px; }
    .search-wrap { min-width: 160px; }
    .results { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    .track { height: 46px; margin: 16px 12px 8px; }
    .track.audio { height: 54px; }
    .track .handle { width: 26px; margin-left: -13px; border-radius: 7px; }
    .track .handle::before { content: ""; position: absolute; inset: -8px -10px; }
    .track .handle::after { left: 10px; top: 15px; bottom: 15px; }
    .crop-h { width: 24px; height: 24px; border-radius: 6px; border-width: 2.5px; }
    .crop-h::after { inset: -10px; }
    .crop-h.nw { top: -12px; left: -12px; }
    .crop-h.ne { top: -12px; right: -12px; }
    .crop-h.sw { bottom: -12px; left: -12px; }
    .crop-h.se { bottom: -12px; right: -12px; }
    .crop-h.n, .crop-h.s, .crop-h.w, .crop-h.e { display: none; }
    .crop-side { width: 100%; flex-direction: row; justify-content: flex-start; gap: 12px; }
    .trim { grid-template-columns: auto 1fr; }
    input[type=text].meta-in { width: 100%; }
  }
  `;

  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (k === "class") el.className = v;
        else if (k === "style") el.style.cssText = v;
        else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
        else if (k in el) el[k] = v;
        else el.setAttribute(k, v);
      }
    }
    for (const c of children.flat()) if (c != null) el.append(c.nodeType ? c : document.createTextNode(String(c)));
    return el;
  }

  function attachStyles(root) {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(CSS);
      root.adoptedStyleSheets = [sheet];
    } catch (e) {
      log("warn", "ui:styles-fallback", e);
      root.append(h("style", { textContent: CSS }));
    }
  }

  function rpc(payload, timeoutMs = 45000) {
    return new Promise((resolve, reject) => {
      const reqId = "r_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
      const timer = setTimeout(() => {
        window.removeEventListener("message", onMsg);
        reject(new Error("Request timed out (" + (payload.waas || "rpc") + ")"));
      }, timeoutMs);
      function onMsg(ev) {
        const d = ev.data;
        if (ev.source !== window || !d || d.__waas !== "rpcResponse" || d.reqId !== reqId) return;
        clearTimeout(timer);
        window.removeEventListener("message", onMsg);
        const res = d.res || {};
        if (!res.ok) reject(new Error(res.error || "Extension request failed"));
        else resolve(res);
      }
      window.addEventListener("message", onMsg);
      window.postMessage({ __waas: "rpc", reqId, payload }, location.origin);
    });
  }

  function looksLikeYouTubeUrl(text) {
    return /(?:youtube\.com\/(?:watch\?|shorts\/|embed\/|live\/)|youtu\.be\/)/i.test(String(text || "").trim());
  }

  function looksLikeInstagramUrl(text) {
    return /(?:instagram\.com|instagr\.am)\/(?:[^/\s]+\/)?(?:reel|reels|p|tv|share)\//i.test(String(text || "").trim());
  }

  function streamYouTubeVideo(payload, { onStatus, onProgress, signal } = {}) {
    return new Promise((resolve, reject) => {
      const reqId = "st_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
      const chunks = [];
      let finished = false;

      const cleanup = () => {
        finished = true;
        window.removeEventListener("message", onMsg);
        if (signal) signal.removeEventListener("abort", onAbort);
      };

      const onAbort = () => {
        if (finished) return;
        cleanup();
        window.postMessage({ __waas: "streamCancel", reqId }, location.origin);
        reject(new DOMException("Download cancelled", "AbortError"));
      };
      if (signal) {
        if (signal.aborted) return onAbort();
        signal.addEventListener("abort", onAbort, { once: true });
      }

      function onMsg(ev) {
        const d = ev.data;
        if (ev.source !== window || !d || d.__waas !== "streamEvent" || d.reqId !== reqId) return;
        const e = d.event || {};
        if (e.type === "ping") {
          return; // MV3 service worker keepalive heartbeat
        } else if (e.type === "status") {
          if (onStatus) onStatus(e.message || "Preparing download…");
        } else if (e.type === "chunk" && e.buffer) {
          chunks.push(e.buffer);
          if (onProgress) onProgress(e.loaded || 0, e.total || 0, e.title || "");
        } else if (e.type === "done") {
          cleanup();
          const file = new File(chunks, e.filename || "youtube-video.mp4", { type: e.mimeType || "video/mp4" });
          resolve({ file, title: e.title || file.name, startSec: e.startSec || 0, durationSec: e.durationSec || null });
        } else if (e.type === "error") {
          cleanup();
          reject(e.cancelled ? new DOMException("Download cancelled", "AbortError") : new Error(e.error || "Download failed"));
        }
      }

      window.addEventListener("message", onMsg);
      window.postMessage({ __waas: "streamStart", reqId, payload: { action: payload.action || "downloadYouTube", ...payload } }, location.origin);
    });
  }

  function download(blob, name) {
    const a = h("a", { href: URL.createObjectURL(blob), download: name });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }

  async function saveLog() {
    const stored = await WAAS.getStoredLog();
    const entries = stored && stored.length ? stored : WAAS.entries;
    const content = JSON.stringify({ exported: new Date().toISOString(), version: WAAS.VERSION, ua: navigator.userAgent, entries }, null, 1);
    const blob = new Blob([content], { type: "application/json" });
    const name = "soundsticker-log-" + new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19) + ".json";
    download(blob, name);
  }
  WAAS.saveLog = saveLog;

  const fmtT = (t) => (t >= 60 ? Math.floor(t / 60) + ":" + (t % 60).toFixed(2).padStart(5, "0") : t.toFixed(2) + " s");
  const fmtB = (b) => (b >= 1e6 ? (b / 1e6).toFixed(2) + " MB" : Math.round(b / 1000) + " KB");
  const isDark = () => {
    try {
      return document.body.classList.contains("dark") || document.documentElement.classList.contains("dark") ||
        matchMedia("(prefers-color-scheme: dark)").matches;
    } catch (e) { return false; }
  };
  const store = {
    get(k, def) { try { const v = localStorage.getItem(k); return v == null ? def : JSON.parse(v); } catch (e) { return def; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } },
  };
  const baseName = (f) => (f && f.name.replace(/\.[^.]+$/, "")) || "sticker";

  function mount() {
    if (document.getElementById("waas-root")) return;
    const host = h("div", { id: "waas-root" });
    document.body.append(host);
    const root = host.attachShadow({ mode: "open" });
    attachStyles(root);

    const G = {
      busy: false,
      forms: [],
      helperOk: false,
      helperUrl: "http://localhost:3847",
      refreshTabs: () => {},
      selectTabById: () => {},
      sendSoundToTab: () => {},
      hasOpenPopup: () => false,
      closePopups: () => {},
    };
    const setBusy = (b) => { G.busy = b; G.forms.forEach((f) => f.refresh()); G.refreshTabs(); };
    const run = async (name, fn) => {
      const ac = new AbortController();
      G.abort = ac;
      setBusy(true);
      try { return await WAAS.run(name, () => fn(ac.signal)); } finally { G.abort = null; setBusy(false); }
    };

    // ============================================================ Timeline Trimmer (with quick-length presets)
    function makeTrimmer(kind, hint) {
      const isVideo = kind === "video";
      const media = isVideo ? h("video", { playsInline: true, preload: "auto" }) : h("audio", { preload: "auto" });
      const wave = isVideo ? null : h("canvas");
      const selBar = h("div", { class: "sel" });
      const hS = h("div", { class: "handle", title: "Clip start (drag)" });
      const hE = h("div", { class: "handle", title: "Clip end (drag)" });
      const ph = h("div", { class: "ph" });
      const track = h("div", { class: "track" + (isVideo ? "" : " audio"), title: "Click or drag to seek" }, wave, selBar, ph, hS, hE);
      const tLeft = h("span"), tRight = h("span");
      const playSegBtn = h("button", { class: "sec", textContent: "▶ Play clip" });
      const playCurBtn = h("button", { class: "sec", textContent: "▶ From cursor" });
      const playEndBtn = h("button", { class: "sec", textContent: "▶ Last 2s" });
      const curLbl = h("span", { class: "muted num grow", style: "text-align:right" });
      const startNum = h("input", { type: "number", min: 0, step: 0.01 });
      const endNum = h("input", { type: "number", min: 0, step: 0.01 });
      const startCur = h("button", { class: "sec", textContent: "⤓ Set start", title: "Set clip start to playhead" });
      const endCur = h("button", { class: "sec", textContent: "⤓ Set end", title: "Set clip end to playhead" });
      const lenLbl = h("span", { class: "dur-badge" }, "0.00 s");
      const t = { start: 0, end: 0, playhead: 0, stopAt: null, dur: 0, offset: 0, url: null, peaks: null, peakMax: 1, muted: false };
      const listeners = new Set();
      const emit = () => listeners.forEach((fn) => fn());
      const mkStep = (txt, title, fn) => h("button", { class: "sec icon", textContent: txt, title, onclick: fn });

      const snapBtns = [3, 5, 8, 10].map((sec) =>
        h("button", {
          class: "chip subtle",
          textContent: `${sec}s`,
          title: `Snap clip length to ${sec} seconds from start`,
          onclick: () => { if (t.dur) setEnd(Math.min(t.dur, t.start + sec)); },
        })
      );

      const el = h("div", null,
        isVideo ? media : null, track, h("div", { class: "times" }, tLeft, tRight),
        h("div", { class: "row" }, playSegBtn, playCurBtn, playEndBtn, lenLbl, curLbl),
        h("div", { class: "trim" },
          h("span", { class: "muted", style: "font-weight:600" }, "Start"),
          h("span", { class: "row", style: "margin:0" }, mkStep("−", "1 frame back", () => setStart(t.start - FRAME)), startNum, mkStep("+", "1 frame forward", () => setStart(t.start + FRAME))),
          h("span", { class: "row", style: "margin:0" }, startCur, h("span", { class: "muted", style: "margin-left:4px" }, "Snap:"), ...snapBtns),
          h("span", { class: "muted", style: "font-weight:600" }, "End"),
          h("span", { class: "row", style: "margin:0" }, mkStep("−", "1 frame back", () => setEnd(t.end - FRAME)), endNum, mkStep("+", "1 frame forward", () => setEnd(t.end + FRAME))),
          h("span", { class: "row", style: "margin:0" }, endCur)),
        hint ? h("div", { class: "muted", style: "margin-top:6px" }, hint) : null);

      const layout = () => {
        const d = t.dur || 1;
        const pct = (x) => Math.max(0, Math.min(100, (x / d) * 100)) + "%";
        selBar.style.left = pct(t.start);
        selBar.style.width = Math.max(0, ((t.end - t.start) / d) * 100) + "%";
        hS.style.left = pct(t.start);
        hE.style.left = pct(t.end);
        ph.style.left = pct(t.playhead);
        tLeft.textContent = "0.00 s";
        tRight.textContent = fmtT(t.dur);
        curLbl.textContent = "cursor " + fmtT(t.playhead);
        if (root.activeElement !== startNum) startNum.value = t.start.toFixed(2);
        if (root.activeElement !== endNum) endNum.value = t.end.toFixed(2);
        lenLbl.textContent = "Clip: " + fmtT(t.end - t.start);
      };

      const drawWave = () => {
        if (!wave) return;
        const w = track.clientWidth, hh = track.clientHeight;
        if (!w) return;
        const dpr = window.devicePixelRatio || 1;
        wave.width = Math.round(w * dpr); wave.height = Math.round(hh * dpr);
        const ctx = wave.getContext("2d");
        ctx.clearRect(0, 0, wave.width, wave.height);
        if (!t.peaks) return;
        ctx.fillStyle = getComputedStyle(track).getPropertyValue("--muted").trim() || "#667781";
        const n = t.peaks.length, cols = wave.width, mid = wave.height / 2, norm = 1 / (t.peakMax || 1);
        for (let x = 0; x < cols; x++) {
          const a = Math.floor((x / cols) * n), b = Math.max(a + 1, Math.floor(((x + 1) / cols) * n));
          let p = 0;
          for (let i = a; i < b && i < n; i++) if (t.peaks[i] > p) p = t.peaks[i];
          const hgt = Math.max(1, p * norm * (wave.height - 4));
          ctx.fillRect(x, mid - hgt / 2, 1, hgt);
        }
      };
      if (wave && typeof ResizeObserver !== "undefined") new ResizeObserver(drawWave).observe(track);

      let seeking = false, pendingSeek = null;
      const seekTo = (x) => { pendingSeek = x; if (!seeking) doSeek(); };
      const doSeek = () => {
        if (pendingSeek == null) return;
        const x = pendingSeek; pendingSeek = null; seeking = true;
        t.playhead = x;
        media.currentTime = t.offset + x;
        layout();
      };
      media.addEventListener("seeked", () => { seeking = false; if (pendingSeek != null) doSeek(); });

      const changed = () => { layout(); emit(); };
      const setStart = (x, seek = true) => {
        if (!t.dur) return;
        t.start = Math.max(0, Math.min(x, t.end - MIN_LEN));
        changed();
        if (seek) { stop(); seekTo(t.start); }
      };
      const setEnd = (x, seek = true) => {
        if (!t.dur) return;
        t.end = Math.min(t.dur, Math.max(x, t.start + MIN_LEN));
        changed();
        if (seek) { stop(); seekTo(Math.max(t.start, t.end - FRAME)); }
      };

      const tAt = (ev) => {
        const r = track.getBoundingClientRect();
        return Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * t.dur;
      };
      let drag = null;
      track.addEventListener("pointerdown", (ev) => {
        if (!t.dur || G.busy) return;
        drag = ev.target === hS ? "s" : ev.target === hE ? "e" : "p";
        try { track.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
        stop();
        applyDrag(ev);
      });
      track.addEventListener("pointermove", (ev) => { if (drag) applyDrag(ev); });
      const endDrag = () => { drag = null; };
      track.addEventListener("pointerup", endDrag);
      track.addEventListener("pointercancel", endDrag);
      const applyDrag = (ev) => {
        const x = tAt(ev);
        if (drag === "s") setStart(x);
        else if (drag === "e") setEnd(x);
        else seekTo(x);
      };
      startNum.addEventListener("change", () => setStart(+startNum.value || 0));
      endNum.addEventListener("change", () => setEnd(+endNum.value || 0));
      startCur.addEventListener("click", () => setStart(t.playhead));
      endCur.addEventListener("click", () => setEnd(t.playhead));

      let raf = 0;
      const tick = () => {
        t.playhead = Math.max(0, media.currentTime - t.offset);
        layout();
        if (t.stopAt != null && media.currentTime >= t.offset + t.stopAt) { stop(); return; }
        if (!media.paused) raf = requestAnimationFrame(tick);
      };
      function stop() {
        cancelAnimationFrame(raf);
        if (!media.paused) media.pause();
        t.stopAt = null;
      }
      const play = (from, to, muted = t.muted) => {
        stop();
        t.stopAt = to;
        media.muted = muted;
        seeking = false; pendingSeek = null;
        media.currentTime = t.offset + from;
        return media.play().then(() => { raf = requestAnimationFrame(tick); }).catch((e) => log("warn", "ui:play", e));
      };
      const toggleRange = (from, to) => { if (!media.paused) stop(); else play(from, to); };
      playSegBtn.addEventListener("click", () => toggleRange(t.start, t.end));
      playCurBtn.addEventListener("click", () => toggleRange(t.playhead >= t.start && t.playhead < t.end - 0.1 ? t.playhead : t.start, t.end));
      playEndBtn.addEventListener("click", () => toggleRange(Math.max(t.start, t.end - 2), t.end));

      const load = (file, { duration, offset = 0, peaks = null, peakMax = 1, initialStart = 0 }) => {
        stop();
        if (t.url) URL.revokeObjectURL(t.url);
        t.url = URL.createObjectURL(file);
        const start = Math.max(0, Math.min(initialStart || 0, Math.max(0, duration - MIN_LEN)));
        const end = Math.min(duration, start + DEFAULT_LEN);
        Object.assign(t, { dur: duration, offset, start, end, playhead: start, peaks, peakMax });
        media.addEventListener("loadeddata", () => seekTo(start), { once: true });
        media.src = t.url;
        changed();
        requestAnimationFrame(drawWave);
      };
      const clear = () => {
        stop();
        if (t.url) URL.revokeObjectURL(t.url);
        t.url = null;
        media.removeAttribute("src");
        Object.assign(t, { dur: 0, start: 0, end: 0, playhead: 0, peaks: null });
        changed();
        drawWave();
      };

      layout();
      return {
        el, media, load, clear, stop, play, layout, drawWave,
        onChange: (fn) => listeners.add(fn),
        setMuted: (m) => { t.muted = m; media.muted = m; },
        get loaded() { return t.dur > 0; },
        get start() { return t.start; },
        get end() { return t.end; },
        get len() { return t.end - t.start; },
        get key() { return t.start.toFixed(3) + "-" + t.end.toFixed(3); },
      };
    }

    const section = (n, title, ...body) => h("section", { class: "off" }, h("h3", null, h("span", { class: "n" }, String(n)), title), ...body);

    function makePicker(label, accept, hint) {
      const input = h("input", { type: "file", accept, style: "display:none" });
      const btn = h("button", { class: "act", textContent: label });
      const info = h("span", { class: "muted" }, hint);
      btn.addEventListener("click", () => input.click());
      return {
        el: h("div", { class: "row" }, btn, info, input), btn, info,
        onPick: (fn) => input.addEventListener("change", () => {
          const f = input.files && input.files[0];
          input.value = "";
          if (f) fn(f);
        }),
      };
    }

    // Inline MyInstants meme sound search drawer
    function makeMemeSoundSearch({ onSelectFile, mode = "pick" }) {
      const qIn = h("input", { type: "search", class: "search-in", placeholder: "Search meme sounds (e.g. cat, vine boom, bruh)… or leave blank for trending" });
      const goBtn = h("button", { class: "act", textContent: "Search Sounds" });
      const status = h("div", { class: "status" }, "Click Search Sounds to browse trending memes or type a keyword.");
      const list = h("div", { class: "sound-list" });
      const previewAudio = h("audio");
      let previewUrl = null;

      async function fetchSoundFile(item) {
        const res = await rpc({ waas: "fetchMedia", provider: "myinstants", url: item.audioUrl, title: item.title });
        return new File([res.buffer], res.filename || "meme-sound.mp3", { type: res.mimeType || "audio/mpeg" });
      }

      async function doSearch() {
        status.textContent = "Searching MyInstants…";
        status.className = "status";
        list.textContent = "";
        try {
          const res = await rpc({ waas: "search", provider: "myinstants", query: qIn.value.trim(), limit: 24 });
          const items = res.items || [];
          status.textContent = items.length ? `Found ${items.length} meme sounds.` : "No sounds found. Try another keyword.";
          for (const item of items) {
            const playBtn = h("button", { class: "sec", textContent: "▶", title: "Preview sound" });
            playBtn.addEventListener("click", async () => {
              playBtn.disabled = true;
              try {
                const file = await fetchSoundFile(item);
                if (previewUrl) URL.revokeObjectURL(previewUrl);
                previewUrl = URL.createObjectURL(file);
                previewAudio.src = previewUrl;
                await previewAudio.play();
              } catch (e) {
                status.textContent = "Preview error: " + e.message;
                status.className = "status err";
              } finally {
                playBtn.disabled = false;
              }
            });

            const btns = [playBtn];
            if (mode === "browse") {
              const imgBtn = h("button", { class: "sec", textContent: "+ Image" });
              const gifBtn = h("button", { class: "sec", textContent: "+ GIF / Video" });
              imgBtn.addEventListener("click", async () => {
                imgBtn.disabled = true;
                try { onSelectFile(await fetchSoundFile(item), "imagen"); } catch (e) { status.textContent = "Error: " + e.message; } finally { imgBtn.disabled = false; }
              });
              gifBtn.addEventListener("click", async () => {
                gifBtn.disabled = true;
                try { onSelectFile(await fetchSoundFile(item), "mezcla"); } catch (e) { status.textContent = "Error: " + e.message; } finally { gifBtn.disabled = false; }
              });
              btns.push(imgBtn, gifBtn);
            } else {
              const useBtn = h("button", { class: "act", style: "padding:5px 12px;font-size:12px", textContent: "Use Sound" });
              useBtn.addEventListener("click", async () => {
                useBtn.disabled = true;
                try { await onSelectFile(await fetchSoundFile(item)); } catch (e) { status.textContent = "Error: " + e.message; } finally { useBtn.disabled = false; }
              });
              btns.push(useBtn);
            }
            list.append(h("div", { class: "sound-row" }, h("span", { class: "sound-name", title: item.title }, item.title), ...btns));
          }
        } catch (e) {
          status.textContent = "Search error: " + e.message;
          status.className = "status err";
        }
      }

      goBtn.addEventListener("click", doSearch);
      qIn.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); doSearch(); } });

      return {
        el: h("div", null, h("div", { class: "row" }, h("div", { class: "search-wrap" }, qIn), goBtn), status, list),
        stop: () => {
          if (!previewAudio.paused) previewAudio.pause();
          if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; previewAudio.removeAttribute("src"); }
        },
        doSearch,
      };
    }

    // Audio Source section (Tab 3 & Tab 4): Local file OR inline MyInstants search
    function makeAudioSource(onChange) {
      const picker = makePicker("Choose local audio…", "audio/*,video/*,.mp3,.m4a,.aac,.ogg,.opus,.wav,.flac,.mp4,.mov,.webm",
        "MP3, M4A, OGG, WAV… or search meme sounds.");
      const searchToggle = h("button", { class: "sec", textContent: "🔍 Search Meme Sounds" });
      const trimmer = makeTrimmer("audio", "Drag handles to trim audio or use quick snap presets.");
      const wrap = h("div", { style: "display:none" }, trimmer.el);
      const s = { file: null };

      async function loadFile(f) {
        picker.info.textContent = "Reading " + f.name + "…";
        await run("audio", async () => {
          try {
            const a = await WAAS.probeAudio(f);
            s.file = f;
            trimmer.load(f, { duration: a.duration, peaks: a.peaks, peakMax: a.peakMax });
            wrap.style.display = "";
            picker.info.textContent = `${f.name} · ${fmtT(a.duration)}${a.peakMax < 0.001 ? " · appears silent" : ""}`;
          } catch (e) {
            picker.info.textContent = "Could not read: " + e.message;
            s.file = null; trimmer.clear(); wrap.style.display = "none";
          }
        });
        onChange();
      }

      const memeBox = makeMemeSoundSearch({
        mode: "pick",
        onSelectFile: async (f) => { searchWrap.style.display = "none"; await loadFile(f); },
      });
      const searchWrap = h("div", { class: "action-box", style: "display:none" }, memeBox.el);
      searchToggle.addEventListener("click", () => {
        searchWrap.style.display = searchWrap.style.display === "none" ? "" : "none";
      });

      picker.onPick(loadFile);
      trimmer.onChange(onChange);
      return {
        els: [h("div", { class: "row" }, picker.btn, searchToggle, picker.info), searchWrap, wrap],
        trimmer, picker, loadFile,
        stopExtra: () => memeBox.stop(),
        get ready() { return !!s.file && trimmer.loaded; },
        get params() { return s.file ? { file: s.file, start: trimmer.start, dur: trimmer.len } : null; },
        get key() { return s.file ? s.file.name + s.file.size + "|" + trimmer.key : ""; },
      };
    }

    // Interactive visual manual cropper (pan + 8-point resize + 1:1 lock/freeform + live sticker preview)
    function makeManualCropper({ getPreviewSource, onChange }) {
      const frameCanvas = h("canvas");
      const previewCanvas = h("canvas", { class: "crop-preview", width: 108, height: 108 });
      const cropBox = h("div", { class: "crop-box" },
        h("div", { class: "crop-grid-v" }),
        h("div", { class: "crop-grid-h" }),
        h("div", { class: "crop-h nw", "data-h": "nw" }),
        h("div", { class: "crop-h ne", "data-h": "ne" }),
        h("div", { class: "crop-h sw", "data-h": "sw" }),
        h("div", { class: "crop-h se", "data-h": "se" }),
        h("div", { class: "crop-h n", "data-h": "n" }),
        h("div", { class: "crop-h s", "data-h": "s" }),
        h("div", { class: "crop-h w", "data-h": "w" }),
        h("div", { class: "crop-h e", "data-h": "e" })
      );
      const stage = h("div", { class: "crop-stage" }, frameCanvas, cropBox);
      const stageOuter = h("div", { class: "crop-stage-outer" }, stage);
      const dimLbl = h("div", { class: "crop-dim" }, "Drag box to pan · corners to resize");
      const lockChk = h("input", { type: "checkbox", checked: true });
      const centerBtn = h("button", { class: "sec", textContent: "Center" });
      const resetBtn = h("button", { class: "sec", textContent: "Reset" });
      const grabBtn = h("button", { class: "sec", textContent: "↻ Current frame", title: "Refresh preview from current video playhead" });

      const el = h("div", { class: "crop-panel", style: "display:none" },
        h("div", { class: "crop-layout" },
          stageOuter,
          h("div", { class: "crop-side" },
            h("div", { class: "muted", style: "font-weight:600" }, "Sticker preview"),
            previewCanvas,
            dimLbl)),
        h("div", { class: "row", style: "margin-top:10px" },
          h("label", { class: "chk", style: "margin:0;align-items:center" }, lockChk, h("span", { style: "font-size:12.5px" }, "Lock 1:1 square (fill frame)")),
          h("span", { class: "grow" }),
          grabBtn, centerBtn, resetBtn),
        h("div", { class: "muted", style: "margin-top:4px" }, "Tip: Uncheck «Lock 1:1 square» to trim off black bars, captions, or watermarks at any shape."));

      const st = { vw: 0, vh: 0, x: 0, y: 0, w: 0, h: 0, lock: true, mediaKey: "", hasFrame: false };
      const minSize = () => Math.max(16, Math.min(48, Math.floor(Math.min(st.vw, st.vh) * 0.15)));

      const normalized = () => (st.vw > 0 && st.vh > 0 ? {
        x: +(st.x / st.vw).toFixed(4),
        y: +(st.y / st.vh).toFixed(4),
        w: +(st.w / st.vw).toFixed(4),
        h: +(st.h / st.vh).toFixed(4),
      } : null);

      function renderPreview() {
        const pctx = previewCanvas.getContext("2d");
        pctx.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
        if (!st.hasFrame || !st.vw || !st.vh) return;
        const c = normalized();
        if (WAAS._internals && WAAS._internals.drawFrame) {
          WAAS._internals.drawFrame(pctx, frameCanvas, "manual", previewCanvas.width, c);
        }
      }

      function layoutBox() {
        if (!st.vw || !st.vh) return;
        cropBox.style.left = (st.x / st.vw) * 100 + "%";
        cropBox.style.top = (st.y / st.vh) * 100 + "%";
        cropBox.style.width = (st.w / st.vw) * 100 + "%";
        cropBox.style.height = (st.h / st.vh) * 100 + "%";
        dimLbl.textContent = `${Math.round(st.w)} × ${Math.round(st.h)} px${st.lock ? " (1:1)" : ""}`;
        renderPreview();
      }

      function initBox(fullSquare = true) {
        if (!st.vw || !st.vh) return;
        if (st.lock || fullSquare) {
          const side = Math.min(st.vw, st.vh);
          st.w = side; st.h = side;
          st.x = (st.vw - side) / 2;
          st.y = (st.vh - side) / 2;
        } else {
          st.x = 0; st.y = 0; st.w = st.vw; st.h = st.vh;
        }
        layoutBox();
      }

      function syncFrame(mediaKey = "", forceReset = false) {
        const src = getPreviewSource ? getPreviewSource() : null;
        if (!src) return;
        const vw = src.videoWidth || src.naturalWidth || src.width || 0;
        const vh = src.videoHeight || src.naturalHeight || src.height || 0;
        if (!vw || !vh) return;

        const isNewMedia = forceReset || mediaKey !== st.mediaKey || vw !== st.vw || vh !== st.vh;
        st.vw = vw;
        st.vh = vh;
        st.mediaKey = mediaKey;

        // Size display stage cleanly (max 440px wide, max 240px tall, exact source aspect ratio)
        const maxW = 440, maxH = 240;
        const scale = Math.min(maxW / vw, maxH / vh, 1);
        const dispW = Math.max(120, Math.round(vw * scale));
        const dispH = Math.max(90, Math.round(vh * scale));
        stage.style.width = dispW + "px";
        stage.style.height = dispH + "px";

        frameCanvas.width = vw;
        frameCanvas.height = vh;
        const ctx = frameCanvas.getContext("2d");
        ctx.clearRect(0, 0, vw, vh);
        try {
          ctx.drawImage(src, 0, 0, vw, vh);
          st.hasFrame = true;
        } catch {
          st.hasFrame = false;
        }

        grabBtn.style.display = src.tagName === "VIDEO" ? "" : "none";
        if (isNewMedia || st.w <= 0 || st.h <= 0) {
          initBox(true);
        } else {
          layoutBox();
        }
      }

      let drag = null;
      cropBox.addEventListener("pointerdown", (ev) => {
        if (!st.vw || !st.vh || G.busy) return;
        ev.preventDefault();
        const handle = ev.target?.getAttribute?.("data-h") || "move";
        const rect = stage.getBoundingClientRect();
        drag = {
          handle,
          startX: ev.clientX,
          startY: ev.clientY,
          rectW: rect.width || 1,
          rectH: rect.height || 1,
          ox: st.x, oy: st.y, ow: st.w, oh: st.h,
        };
        try { cropBox.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
      });

      cropBox.addEventListener("pointermove", (ev) => {
        if (!drag) return;
        const dx = ((ev.clientX - drag.startX) / drag.rectW) * st.vw;
        const dy = ((ev.clientY - drag.startY) / drag.rectH) * st.vh;
        const min = minSize();
        const hnd = drag.handle;

        if (hnd === "move") {
          st.x = Math.max(0, Math.min(st.vw - drag.ow, drag.ox + dx));
          st.y = Math.max(0, Math.min(st.vh - drag.oh, drag.oy + dy));
          layoutBox();
          return;
        }

        if (st.lock) {
          // Square-locked resize anchored at opposite corner/edge
          let anchorX = drag.ox;
          let anchorY = drag.oy;
          let dirX = 1, dirY = 1;
          let rawSize = drag.ow;

          if (hnd === "se") { anchorX = drag.ox; anchorY = drag.oy; dirX = 1; dirY = 1; rawSize = Math.max(drag.ow + dx, drag.oh + dy); }
          else if (hnd === "sw") { anchorX = drag.ox + drag.ow; anchorY = drag.oy; dirX = -1; dirY = 1; rawSize = Math.max(drag.ow - dx, drag.oh + dy); }
          else if (hnd === "ne") { anchorX = drag.ox; anchorY = drag.oy + drag.oh; dirX = 1; dirY = -1; rawSize = Math.max(drag.ow + dx, drag.oh - dy); }
          else if (hnd === "nw") { anchorX = drag.ox + drag.ow; anchorY = drag.oy + drag.oh; dirX = -1; dirY = -1; rawSize = Math.max(drag.ow - dx, drag.oh - dy); }
          else if (hnd === "e") { anchorX = drag.ox; anchorY = drag.oy + drag.oh / 2; dirX = 1; dirY = 0; rawSize = drag.ow + dx; }
          else if (hnd === "w") { anchorX = drag.ox + drag.ow; anchorY = drag.oy + drag.oh / 2; dirX = -1; dirY = 0; rawSize = drag.ow - dx; }
          else if (hnd === "s") { anchorX = drag.ox + drag.ow / 2; anchorY = drag.oy; dirX = 0; dirY = 1; rawSize = drag.oh + dy; }
          else if (hnd === "n") { anchorX = drag.ox + drag.ow / 2; anchorY = drag.oy + drag.oh; dirX = 0; dirY = -1; rawSize = drag.oh - dy; }

          const maxX = dirX === 1 ? st.vw - anchorX : dirX === -1 ? anchorX : Math.min(anchorX, st.vw - anchorX) * 2;
          const maxY = dirY === 1 ? st.vh - anchorY : dirY === -1 ? anchorY : Math.min(anchorY, st.vh - anchorY) * 2;
          const maxSide = Math.max(min, Math.min(maxX, maxY));
          const side = Math.max(min, Math.min(maxSide, rawSize));

          st.w = side;
          st.h = side;
          st.x = dirX === 1 ? anchorX : dirX === -1 ? anchorX - side : anchorX - side / 2;
          st.y = dirY === 1 ? anchorY : dirY === -1 ? anchorY - side : anchorY - side / 2;
          layoutBox();
          return;
        }

        // Freeform 8-point resize
        let left = drag.ox;
        let top = drag.oy;
        let right = drag.ox + drag.ow;
        let bottom = drag.oy + drag.oh;

        if (hnd.includes("w")) left = Math.max(0, Math.min(right - min, drag.ox + dx));
        if (hnd.includes("e")) right = Math.min(st.vw, Math.max(left + min, drag.ox + drag.ow + dx));
        if (hnd.includes("n")) top = Math.max(0, Math.min(bottom - min, drag.oy + dy));
        if (hnd.includes("s")) bottom = Math.min(st.vh, Math.max(top + min, drag.oy + drag.oh + dy));

        st.x = left;
        st.y = top;
        st.w = right - left;
        st.h = bottom - top;
        layoutBox();
      });

      const endDrag = () => {
        if (!drag) return;
        drag = null;
        if (onChange) onChange();
      };
      cropBox.addEventListener("pointerup", endDrag);
      cropBox.addEventListener("pointercancel", endDrag);

      lockChk.addEventListener("change", () => {
        st.lock = lockChk.checked;
        if (st.lock && st.vw && st.vh) {
          const side = Math.min(st.w, st.h);
          st.x = Math.max(0, Math.min(st.vw - side, st.x + (st.w - side) / 2));
          st.y = Math.max(0, Math.min(st.vh - side, st.y + (st.h - side) / 2));
          st.w = side;
          st.h = side;
          layoutBox();
        } else {
          layoutBox();
        }
        if (onChange) onChange();
      });

      centerBtn.addEventListener("click", () => {
        if (!st.vw || !st.vh) return;
        st.x = (st.vw - st.w) / 2;
        st.y = (st.vh - st.h) / 2;
        layoutBox();
        if (onChange) onChange();
      });

      resetBtn.addEventListener("click", () => {
        initBox(st.lock);
        if (onChange) onChange();
      });

      grabBtn.addEventListener("click", () => { syncFrame(st.mediaKey, false); });

      return {
        el,
        syncFrame,
        needsSync: (mediaKey) => !st.hasFrame || st.mediaKey !== mediaKey || st.w <= 0 || st.h <= 0,
        reset: () => { st.mediaKey = ""; st.w = 0; st.h = 0; st.hasFrame = false; },
        get crop() { return normalized(); },
        get key() {
          const c = normalized();
          return c ? `${c.x},${c.y},${c.w},${c.h}` : "";
        },
      };
    }

    // Format section: 1-Click Auto-Create by default; Fit / Center Crop / Manual Crop; manual px × fps under Advanced
    function makeFormat({ getParams, getPreviewSource = null, grid = true, sync = true, still = false, extras = [] }) {
      const f = { mode: "ajustar", an: null, anKey: null, sel: null };
      const segAjustar = h("button", { textContent: "Fit", title: "Keep full frame with transparent edges", class: "on" });
      const segRecortar = h("button", { textContent: "Center Crop", title: "Automatically fill square from center" });
      const segManual = h("button", { textContent: "✂ Manual Crop", title: "Drag & resize exact crop box" });

      const cropper = makeManualCropper({
        getPreviewSource,
        onChange: () => api.onUpdate(),
      });

      const calcBtn = h("button", { class: "sec", textContent: "Calculate manual px × fps grid" });
      const calcInfo = h("span", { class: "muted" });
      const staleLbl = h("div", { class: "stale", style: "display:none" }, "Clip changed: recalculate grid or click Auto-Create.");
      const calcBarIn = h("div");
      const calcBar = h("div", { class: "bar", style: "display:none" }, calcBarIn);
      const gridHost = h("div");
      const selLbl = h("div", { class: "row", style: "font-weight:600" });
      const legend = h("div", { class: "legend" },
        h("span", null, h("i", { style: "background:var(--ok-bg);border:1px solid var(--ok)" }), "fits"),
        h("span", null, h("i", { style: "background:var(--warn-bg);border:1px solid var(--warn)" }), "lower quality"),
        h("span", null, h("i", { style: "border:1px solid var(--line)" }), "✕ over 1 MB"),
        h("span", null, "★ auto-picked"));
      const syncNum = h("input", { type: "number", min: 0, max: 1000, step: 10, value: store.get("waas-compensacion-ms", 0) });
      syncNum.addEventListener("change", () => { store.set("waas-compensacion-ms", +syncNum.value || 0); api.onUpdate(); });
      const stillChk = h("input", { type: "checkbox", onchange: () => api.onUpdate() });

      const advRows = [];
      if (grid) {
        advRows.push(
          h("div", { class: "muted", style: "margin:4px 0" }, "Auto-Create picks the optimal resolution & FPS under 1 MB automatically. Open this only for manual tuning."),
          h("div", { class: "row" }, calcBtn, calcInfo), calcBar, staleLbl, gridHost, selLbl, legend
        );
      }
      if (sync) {
        advRows.push(h("div", { class: "row" }, h("span", null, "Sync offset (ms)"), syncNum,
          h("span", { class: "muted" }, "Usually 0. Delays image slightly if audio lags on some phones.")));
      }
      if (still) {
        advRows.push(h("label", { class: "chk" }, stillChk, h("span", null, "Send as still image (experimental)")));
      }
      const advanced = advRows.length ? h("details", null, h("summary", null, "Advanced quality & sync (optional — Auto-configured)"), ...advRows) : null;

      const fileId = (x) => (x ? x.name + "|" + x.size + "|" + x.lastModified : "");
      const currentCrop = () => (f.mode === "manual" ? cropper.crop : null);
      const key = () => {
        const p = getParams();
        if (!p) return null;
        const v = p.visual;
        const followsAudio = v.kind === "image" || p.fit !== "independiente";
        return JSON.stringify([v.kind, fileId(v.file), v.start, v.dur, followsAudio ? p.fit : "", followsAudio ? +p.audio.dur.toFixed(3) : "", f.mode, f.mode === "manual" ? cropper.key : ""]);
      };
      const fullKey = () => {
        const p = getParams();
        if (!p) return null;
        return JSON.stringify([key(), fileId(p.audio.file), +p.audio.start.toFixed(3), +p.audio.dur.toFixed(3), p.fit, fresh() ? f.sel : "auto", api.options()]);
      };
      const fresh = () => !!f.an && f.anKey === key();
      const reset = () => {
        if (f.an) WAAS.release(f.an);
        f.an = null; f.sel = null;
        gridHost.textContent = ""; selLbl.textContent = ""; calcInfo.textContent = "";
        cropper.reset();
      };

      const renderGrid = () => {
        gridHost.textContent = "";
        const an = f.an;
        if (!an) return;
        const L = WAAS.limits;
        const thead = h("tr", null, h("th", { class: "side" }, "px \\ fps"), L.FPS_LIST.map((x) => h("th", null, String(x))));
        const rows = L.SIDES.map((side) => h("tr", null, h("th", { class: "side" }, String(side)), L.FPS_LIST.map((fps) => {
          const c = an.cells.find((x) => x.side === side && x.fps === fps);
          const isAuto = an.auto && an.auto.side === side && an.auto.fps === fps;
          const isSel = f.sel && f.sel.side === side && f.sel.fps === fps;
          const can = !!c && (c.estado === "ok" || c.estado === "baja");
          const label = !c || c.estado === "fuera" ? "·" : c.estado === "no" ? "✕" : (isAuto ? "★" : "") + Math.round(c.est / 1000);
          return h("td", null, h("button", {
            class: (c ? c.estado : "fuera") + (isSel ? " sel" : ""), textContent: label, disabled: !can,
            onclick: () => { f.sel = { side, fps }; renderGrid(); api.onUpdate(); },
          }));
        })));
        gridHost.append(h("table", { class: "grid" }, thead, rows));
        const c = f.sel && an.cells.find((x) => x.side === f.sel.side && x.fps === f.sel.fps);
        selLbl.textContent = c ? `Manual pick: ${c.side} px · ${c.fps} fps · ≈ ${fmtB(c.est)}` : "No combination fits under 1 MB: shorten the clip.";
      };

      segAjustar.addEventListener("click", () => { f.mode = "ajustar"; api.onUpdate(); });
      segRecortar.addEventListener("click", () => { f.mode = "recortar"; api.onUpdate(); });
      segManual.addEventListener("click", () => {
        f.mode = "manual";
        const p = getParams();
        cropper.syncFrame(p ? fileId(p.visual.file) : "", false);
        api.onUpdate();
      });

      calcBtn.addEventListener("click", async () => {
        const p = getParams();
        if (!p) return;
        if (f.an) WAAS.release(f.an);
        f.an = null; f.sel = null; gridHost.textContent = ""; selLbl.textContent = "";
        const k = key();
        api.onUpdate();
        try {
          const an = await run("analyze", (signal) => WAAS.analyze({
            ...p, mode: f.mode, crop: currentCrop(), signal,
            onProgress: (txt, frac) => { calcInfo.textContent = txt; api.setProgress(frac); },
          }));
          f.an = an; f.anKey = k;
          f.sel = an.auto ? { side: an.auto.side, fps: an.auto.fps } : null;
          calcInfo.textContent = `Ready in ${(an.ms / 1000).toFixed(1)} s.`;
          renderGrid();
        } catch (e) {
          calcInfo.textContent = e.name === "AbortError" ? "Cancelled" : "Error: " + e.message;
        }
        api.setProgress(0);
        api.onUpdate();
      });

      const body = [
        ...extras,
        h("div", { class: "row" }, h("span", { style: "font-weight:600" }, "Framing"), h("span", { class: "seg" }, segAjustar, segRecortar, segManual)),
        cropper.el,
      ];
      if (advanced) body.push(advanced);

      const api = {
        body,
        onUpdate: () => {},
        syncCropFrame() {
          if (f.mode !== "manual") return;
          const p = getParams();
          cropper.syncFrame(p ? fileId(p.visual.file) : "", false);
        },
        setProgress: (frac) => { calcBar.style.display = frac > 0 ? "" : "none"; calcBarIn.style.width = Math.round(frac * 100) + "%"; },
        refresh() {
          const p = getParams();
          const has = !!p;
          const stale = !!f.an && !fresh();
          staleLbl.style.display = stale ? "" : "none";
          gridHost.style.opacity = stale ? ".35" : "";
          calcBtn.disabled = G.busy || !has;
          segAjustar.disabled = segRecortar.disabled = segManual.disabled = G.busy;
          segAjustar.classList.toggle("on", f.mode === "ajustar");
          segRecortar.classList.toggle("on", f.mode === "recortar");
          segManual.classList.toggle("on", f.mode === "manual");
          cropper.el.style.display = f.mode === "manual" && has ? "" : "none";
          if (f.mode === "manual" && has) {
            const mk = fileId(p.visual.file);
            if (cropper.needsSync(mk)) cropper.syncFrame(mk, false);
          }
        },
        get ready() { return !!getParams(); },
        reset,
        fullKey,
        options: () => ({ syncMs: sync ? +syncNum.value || 0 : 0, still: still && stillChk.checked }),
        async prepare(signal, onProgress) {
          const p = getParams();
          if (grid && fresh() && f.sel) {
            return { an: f.an, side: f.sel.side, fps: f.sel.fps, audio: p.audio, temp: false };
          }
          const an = await WAAS.analyze({ ...p, mode: f.mode, crop: currentCrop(), signal, onProgress });
          if (!an.auto) {
            WAAS.release(an);
            throw new Error("Clip exceeds 1 MB even at minimum quality. Shorten the clip slightly.");
          }
          return { an, side: an.auto.side, fps: an.auto.fps, audio: p.audio, temp: true };
        },
      };
      return api;
    }

    // Create & Send section
    function makeCreate({ fmt, getBase }) {
      const META_KEY = "waas-metadatos";
      const packInput = h("input", { type: "text", class: "meta-in", maxLength: 128, placeholder: "e.g. My Memes" });
      const authorInput = h("input", { type: "text", class: "meta-in", maxLength: 128, placeholder: "e.g. your handle" });
      const loadMeta = () => { const m = store.get(META_KEY, {}) || {}; packInput.value = m.paquete || ""; authorInput.value = m.autor || ""; };
      const saveMeta = () => store.set(META_KEY, { paquete: packInput.value, autor: authorInput.value });
      loadMeta();
      packInput.addEventListener("change", saveMeta);
      authorInput.addEventListener("change", saveMeta);

      const createBtn = h("button", { class: "act", textContent: "⚡ Auto-Create Sticker" });
      const cancelBtn = h("button", { class: "sec", textContent: "Cancel", style: "display:none" });
      const barIn = h("div");
      const bar = h("div", { class: "bar", style: "display:none" }, barIn);
      const status = h("div", { class: "status" });
      const resImg = h("img", { class: "thumb", alt: "sticker preview" });
      const resAudio = h("audio", { controls: true });
      const resInfo = h("div", { class: "muted num", style: "max-width:410px" });
      const togetherBtn = h("button", { class: "sec", textContent: "▶ Preview together" });
      const destSel = h("select", null,
        h("option", { value: "abierto-solo", textContent: "Send to open chat" }),
        h("option", { value: "abierto", textContent: "Send to open chat & open Forward" }),
        h("option", { value: "propio", textContent: "Save to self chat (You) & open Forward" }));
      const sendBtn = h("button", { class: "act", textContent: "Send to WhatsApp" });
      const dlBtn = h("button", { class: "sec", textContent: "Download .webp & .ogg" });
      const staleNote = h("div", { class: "stale", style: "display:none;margin-top:8px" },
        "Clip changed after creating this sticker. Click «Recreate Sticker» to update.");
      const resultBox = h("div", { class: "result" }, resImg, h("div", { class: "grow" }, resAudio, h("div", { class: "row" }, togetherBtn), resInfo));
      const result = h("div", { style: "display:none" }, staleNote, resultBox,
        h("div", { class: "row", style: "margin-top:10px" }, destSel, sendBtn, dlBtn));
      const c = { result: null, key: null, urls: [] };

      const setStatus = (txt, frac, state = "") => {
        status.textContent = txt || "";
        status.className = "status" + (state ? " " + state : "");
        if (frac == null || frac <= 0) {
          bar.style.display = "none";
          barIn.style.width = "0%";
        } else {
          bar.style.display = "";
          barIn.style.width = Math.min(100, Math.round(frac * 100)) + "%";
        }
      };
      const revoke = () => { c.urls.forEach((u) => URL.revokeObjectURL(u)); c.urls = []; };
      const clear = () => { c.result = null; c.key = null; result.style.display = "none"; revoke(); setStatus("", 0); };

      createBtn.addEventListener("click", async () => {
        if (!fmt.ready) return;
        result.style.display = "none";
        try {
          const k = fmt.fullKey();
          const res = await run("create", async (signal) => {
            const p = await fmt.prepare(signal, (t, f) => setStatus("Auto-configuring: " + t, f * 0.4));
            try {
              return await WAAS.create(p.an, {
                side: p.side, fps: p.fps, audio: p.audio, ...fmt.options(),
                packName: packInput.value, publisher: authorInput.value,
                onProgress: (t, f) => setStatus(t, 0.4 + f * 0.6), signal,
              });
            } finally {
              if (p.temp) WAAS.release(p.an);
            }
          });
          c.result = res;
          c.key = k;
          revoke();
          const u1 = URL.createObjectURL(res.webp), u2 = URL.createObjectURL(res.ogg);
          c.urls.push(u1, u2);
          resImg.src = u1; resAudio.src = u2;
          const i = res.info;
          const durTxt = Math.abs(i.duracion - i.duracionAudio) > 0.05 ? `image ${fmtT(i.duracion)} · audio ${fmtT(i.duracionAudio)}` : fmtT(i.duracion);
          resInfo.textContent = `${durTxt} · ${i.lado} px${i.fps ? " · " + i.fps + " fps" : ""} · sticker ${fmtB(i.webpBytes)} · audio ${fmtB(i.oggBytes)} (${i.audioKbps} kbps)`;
          result.style.display = "";
          setStatus("✓ Sticker ready! Preview it and hit Send to WhatsApp.", 0, "ok");
          result.scrollIntoView({ behavior: "smooth", block: "nearest" });
        } catch (e) {
          setStatus(e.name === "AbortError" ? "Cancelled" : "Error: " + e.message, 0, e.name === "AbortError" ? "" : "err");
        }
        api.onUpdate();
      });
      cancelBtn.addEventListener("click", () => { if (G.abort) G.abort.abort(); });

      togetherBtn.addEventListener("click", () => {
        if (!c.result) return;
        const u = resImg.src;
        resImg.src = "";
        resImg.src = u;
        resAudio.currentTime = 0;
        resAudio.play().catch(() => {});
      });

      sendBtn.addEventListener("click", async () => {
        if (!c.result) return;
        const dest = destSel.value;
        try {
          await run("send", async () => {
            const i = c.result.info;
            if (packInput.value.trim() !== (i.paquete || "") || authorInput.value.trim() !== (i.autor || "")) {
              c.result.webp = await WAAS.retagWebp(c.result.webp, { packName: packInput.value, publisher: authorInput.value, soundSha: i.soundSha256 });
              i.paquete = packInput.value.trim(); i.autor = authorInput.value.trim();
            }
            saveMeta();
            await WAAS.wa.publish(c.result, {
              destino: dest === "propio" ? "propio" : "abierto",
              abrirReenviar: dest !== "abierto-solo",
              onProgress: (t) => setStatus(t, 0.7),
            });
          });
          setStatus(dest === "abierto-solo" ? "✓ Sent!" : "✓ Sent! Pick chats in the Forward dialog.", 0, "ok");
          api.onSent();
        } catch (e) {
          setStatus("Send error: " + e.message, 0, "err");
        }
      });

      dlBtn.addEventListener("click", () => {
        if (!c.result) return;
        const base = getBase();
        download(c.result.webp, base + ".webp");
        download(c.result.ogg, base + ".ogg");
      });

      const api = {
        body: [
          h("div", null,
            h("div", { class: "muted" }, "Sticker pack metadata (optional, saved automatically):"),
            h("div", { class: "meta" }, h("span", { class: "muted", style: "font-weight:600" }, "Pack"), packInput, h("span", { class: "muted", style: "font-weight:600" }, "Author"), authorInput)),
          h("div", { class: "row" }, createBtn, cancelBtn), bar, status, result,
        ],
        onSent: () => {},
        onUpdate: () => {},
        setStatus, clear, loadMeta,
        get hasResult() { return !!c.result; },
        refresh() {
          const stale = !!c.result && c.key !== fmt.fullKey();
          const done = !!c.result && !stale;
          createBtn.textContent = done ? "✓ Sticker created" : c.result ? "⚡ Recreate Sticker" : "⚡ Auto-Create Sticker";
          createBtn.disabled = G.busy || !fmt.ready || done;
          staleNote.style.display = stale ? "" : "none";
          resultBox.style.opacity = stale ? ".45" : "";
          sendBtn.disabled = G.busy || !c.result;
          cancelBtn.style.display = G.busy && api.isActive() ? "" : "none";
        },
        isActive: () => true,
      };
      return api;
    }

    function makeForm({ id, title, desc, sources, fmt, getBase, onShow, stop }) {
      const create = makeCreate({ fmt, getBase });
      let n = 0;
      const secs = sources.map((s) => section(++n, s.title, ...s.body));
      const secFmt = section(++n, "Format", ...fmt.body);
      const secCreate = section(++n, "Create & send", ...create.body);
      const el = h("div", { style: "display:none" }, h("div", { class: "tabdesc" }, desc), ...secs, secFmt, secCreate);
      const form = {
        id, title, el, create, stop,
        refresh() {
          sources.forEach((s, i) => secs[i].classList.toggle("off", G.busy || (s.enabled ? !s.enabled() : false)));
          secFmt.classList.toggle("off", !sources.every((s) => s.ready()));
          secCreate.classList.toggle("off", !fmt.ready && !create.hasResult);
          fmt.refresh();
          create.refresh();
        },
        show(on) { el.style.display = on ? "" : "none"; if (on) { create.loadMeta(); if (onShow) onShow(); } else stop(); },
      };
      fmt.onUpdate = () => form.refresh();
      create.onUpdate = () => form.refresh();
      create.isActive = () => el.style.display !== "none";
      create.onSent = () => close(true);
      return form;
    }

    // ============================================================ Tab 1: Search & Browse (Real YouTube Search + Load More + Autocomplete)
    function browseForm() {
      const modeYtBtn = h("button", { class: "on", textContent: "YT / Insta Reels" });
      const modeSndBtn = h("button", { textContent: "Meme Soundboard" });

      // Search input + live YouTube autocomplete dropdown
      const qIn = h("input", { type: "search", class: "search-in", autocomplete: "off", placeholder: "Search YouTube or paste YouTube / Instagram Reel link…" });
      const acMenu = h("div", { class: "ac-menu", style: "display:none" });
      const searchWrap = h("div", { class: "search-wrap" }, qIn, acMenu);
      const searchBtn = h("button", { class: "act", textContent: "Search" });
      const cancelDlBtn = h("button", { class: "sec", textContent: "Cancel", style: "display:none" });

      // Real YouTube search filter pills
      const FILTERS = [
        { id: "all", label: "All (Videos + Shorts)" },
        { id: "videos", label: "Videos" },
        { id: "short", label: "Under 4 min" },
        { id: "shorts", label: "Shorts" },
      ];
      let activeFilter = store.get("waas-yt-filter", "all");
      const filterBtns = FILTERS.map((fl) =>
        h("button", {
          class: "chip" + (fl.id === activeFilter ? " on" : ""),
          textContent: fl.label,
          onclick: () => {
            if (activeFilter === fl.id) return;
            activeFilter = fl.id;
            store.set("waas-yt-filter", fl.id);
            filterBtns.forEach((b, idx) => b.classList.toggle("on", FILTERS[idx].id === activeFilter));
            if (qIn.value.trim() && !looksLikeYouTubeUrl(qIn.value.trim()) && !looksLikeInstagramUrl(qIn.value.trim())) {
              doYouTubeSearchOrResolve();
            }
          },
        })
      );

      // Quick starter topic chips
      const STARTERS = ["cat meme", "huh cat", "vine boom", "funny reaction", "indian memes", "anime meme"];
      const starterRow = h("div", { class: "chips" },
        h("span", { class: "muted", style: "font-size:11.5px" }, "Try:"),
        STARTERS.map((term) =>
          h("button", {
            class: "chip subtle",
            textContent: term,
            onclick: () => {
              qIn.value = term;
              hideAutocomplete();
              doYouTubeSearchOrResolve();
            },
          })
        )
      );

      const searchStatus = h("div", { class: "status" }, "Search YouTube videos & Shorts or paste a link — loads straight into the trimmer below.");
      const dlBarIn = h("div");
      const dlBar = h("div", { class: "bar", style: "display:none" }, dlBarIn);

      // Collapsible bar shown once a video is loaded so trimmer stays front-and-center
      const collapsedTitle = h("span", { class: "collapsed-title" });
      const toggleResultsBtn = h("button", { class: "sec", textContent: "Show search results ▾" });
      const collapsedBar = h("div", { class: "collapsed-bar", style: "display:none" }, collapsedTitle, toggleResultsBtn);

      const resultsGrid = h("div", { class: "results" });
      const loadMoreBtn = h("button", { class: "sec", textContent: "Load more videos" });
      const loadMoreWrap = h("div", { class: "load-more-wrap", style: "display:none" }, loadMoreBtn);
      const resultsScroll = h("div", { class: "results-scroll", style: "display:none" }, resultsGrid, loadMoreWrap);

      const ytWrap = h("div", null,
        h("div", { class: "row" }, searchWrap, searchBtn, cancelDlBtn),
        h("div", { class: "chips" }, filterBtns),
        starterRow,
        searchStatus,
        dlBar,
        collapsedBar,
        resultsScroll);

      const soundBrowser = makeMemeSoundSearch({
        mode: "browse",
        onSelectFile: (file, targetTabId) => G.sendSoundToTab(file, targetTabId),
      });
      const sndWrap = h("div", { style: "display:none" }, soundBrowser.el);

      const trimmer = makeTrimmer("video", "Drag the green handles or tap a quick snap preset (3s / 5s / 8s / 10s), then click Auto-Create Sticker.");
      const loadedLbl = h("div", { class: "muted num", style: "margin-bottom:6px" });

      const s = {
        file: null,
        mode: "youtube",
        dlAbort: null,
        items: [],
        seenIds: new Set(),
        continuationToken: null,
        resultsCollapsed: false,
        loadedTitle: "",
        acItems: [],
        acIndex: -1,
        acTimer: null,
      };
      const changed = () => form.refresh();

      const fmt = makeFormat({
        getPreviewSource: () => (s.file && trimmer.loaded ? trimmer.media : null),
        getParams: () => (s.file && trimmer.loaded ? {
          visual: { kind: "video", file: s.file, start: trimmer.start, dur: trimmer.len },
          audio: { file: s.file, start: trimmer.start, dur: trimmer.len },
          fit: "repetir",
        } : null),
      });
      trimmer.media.addEventListener("seeked", () => fmt.syncCropFrame());
      trimmer.media.addEventListener("loadeddata", () => fmt.syncCropFrame());

      function hideAutocomplete() {
        clearTimeout(s.acTimer);
        s.acItems = [];
        s.acIndex = -1;
        acMenu.style.display = "none";
        acMenu.textContent = "";
      }

      function renderAutocomplete(suggestions) {
        s.acItems = suggestions;
        s.acIndex = -1;
        acMenu.textContent = "";
        if (!suggestions.length) {
          acMenu.style.display = "none";
          return;
        }
        suggestions.forEach((txt, idx) => {
          const itemBtn = h("button", {
            class: "ac-item",
            type: "button",
            onmousedown: (ev) => {
              ev.preventDefault(); // prevent blur before click
              qIn.value = txt;
              hideAutocomplete();
              doYouTubeSearchOrResolve();
            },
          }, h("span", { class: "ac-ico" }, "🔍"), h("span", null, txt));
          acMenu.append(itemBtn);
        });
        acMenu.style.display = "";
      }

      function highlightAc(nextIdx) {
        const nodes = acMenu.querySelectorAll(".ac-item");
        if (!nodes.length) return;
        s.acIndex = ((nextIdx % nodes.length) + nodes.length) % nodes.length;
        nodes.forEach((n, i) => n.classList.toggle("active", i === s.acIndex));
        qIn.value = s.acItems[s.acIndex];
      }

      qIn.addEventListener("input", () => {
        const val = qIn.value.trim();
        searchBtn.textContent = looksLikeInstagramUrl(val) ? "Load Reel" : looksLikeYouTubeUrl(val) ? "Load Link" : "Search";
        clearTimeout(s.acTimer);
        if (val.length < 2 || looksLikeYouTubeUrl(val) || looksLikeInstagramUrl(val)) {
          hideAutocomplete();
          return;
        }
        s.acTimer = setTimeout(async () => {
          try {
            const res = await rpc({ waas: "suggest", query: val, limit: 7 }, 5000);
            if (qIn.value.trim() === val) renderAutocomplete(res.suggestions || []);
          } catch { /* ignore suggest errors */ }
        }, 180);
      });

      qIn.addEventListener("blur", () => { setTimeout(hideAutocomplete, 120); });

      qIn.addEventListener("keydown", (ev) => {
        if (acMenu.style.display !== "none" && s.acItems.length) {
          if (ev.key === "ArrowDown") { ev.preventDefault(); highlightAc(s.acIndex + 1); return; }
          if (ev.key === "ArrowUp") { ev.preventDefault(); highlightAc(s.acIndex <= 0 ? s.acItems.length - 1 : s.acIndex - 1); return; }
          if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); hideAutocomplete(); return; }
        }
        if (ev.key === "Enter") {
          ev.preventDefault();
          hideAutocomplete();
          doYouTubeSearchOrResolve();
        }
      });

      G.hasOpenPopup = () => acMenu.style.display !== "none";
      G.closePopups = () => hideAutocomplete();

      function updateResultsVisibility() {
        const hasResults = s.items.length > 0;
        if (!hasResults) {
          collapsedBar.style.display = "none";
          resultsScroll.style.display = "none";
          return;
        }
        if (s.resultsCollapsed && s.file) {
          collapsedTitle.textContent = `✓ Loaded: ${s.loadedTitle}`;
          toggleResultsBtn.textContent = `Show search results (${s.items.length}) ▾`;
          collapsedBar.style.display = "";
          resultsScroll.style.display = "none";
        } else {
          if (s.file) {
            collapsedTitle.textContent = `✓ Loaded: ${s.loadedTitle}`;
            toggleResultsBtn.textContent = "Hide results ▴";
            collapsedBar.style.display = "";
          } else {
            collapsedBar.style.display = "none";
          }
          resultsScroll.style.display = "";
        }
      }

      toggleResultsBtn.addEventListener("click", () => {
        s.resultsCollapsed = !s.resultsCollapsed;
        updateResultsVisibility();
      });

      function setDlStatus(msg, frac = null, state = "") {
        searchStatus.textContent = msg || "";
        searchStatus.className = "status" + (state ? " " + state : "");
        if (frac == null || frac <= 0) {
          dlBar.style.display = "none";
          dlBarIn.style.width = "0%";
        } else {
          dlBar.style.display = "";
          dlBarIn.style.width = Math.min(100, Math.round(frac * 100)) + "%";
        }
      }

      function setMode(m) {
        s.mode = m;
        modeYtBtn.classList.toggle("on", m === "youtube");
        modeSndBtn.classList.toggle("on", m === "sounds");
        ytWrap.style.display = m === "youtube" ? "" : "none";
        sndWrap.style.display = m === "sounds" ? "" : "none";
        hideAutocomplete();
      }
      modeYtBtn.addEventListener("click", () => setMode("youtube"));
      modeSndBtn.addEventListener("click", () => setMode("sounds"));

      function appendCards(items, replace = false) {
        if (replace) {
          resultsGrid.textContent = "";
          s.items = [];
          s.seenIds.clear();
        }
        for (const item of items) {
          if (!item.videoId || s.seenIds.has(item.videoId)) continue;
          s.seenIds.add(item.videoId);
          s.items.push(item);

          const img = h("img", { class: "card-thumb", alt: item.title });
          const metaParts = [item.channel || "YouTube", item.viewsText, item.publishedText].filter(Boolean);
          const card = h("div", { class: "card", title: "Click to load this video straight into the trimmer" },
            h("div", { class: "card-thumb-wrap" },
              img,
              h("span", { class: "hover-tag" }, "Load video"),
              item.durationText ? h("span", { class: "dur-pill" + (item.isShort ? " short" : "") }, item.isShort ? "SHORT" : item.durationText) : null),
            h("div", { class: "card-body" },
              h("div", { class: "card-title", title: item.title }, item.title),
              h("div", { class: "card-meta", title: metaParts.join(" · ") }, metaParts.join(" · "))));
          card.addEventListener("click", () => downloadAndLoadYouTube(item, card));
          resultsGrid.append(card);

          if (item.thumbnail) {
            rpc({ waas: "fetchThumb", url: item.thumbnail }, 10000)
              .then((r) => { if (r.dataUrl) img.src = r.dataUrl; })
              .catch(() => {});
          }
        }
        loadMoreWrap.style.display = s.continuationToken ? "" : "none";
        starterRow.style.display = s.items.length > 0 ? "none" : "";
        s.resultsCollapsed = false;
        updateResultsVisibility();
      }

      function showSkeletons() {
        resultsGrid.textContent = "";
        for (let i = 0; i < 6; i++) resultsGrid.append(h("div", { class: "skel" }));
        loadMoreWrap.style.display = "none";
        collapsedBar.style.display = "none";
        resultsScroll.style.display = "";
      }

      async function downloadAndLoadYouTube({ action = "downloadYouTube", videoId, url, title, startSec = 0 }, cardEl = null) {
        if (s.dlAbort) s.dlAbort.abort();
        const ac = new AbortController();
        s.dlAbort = ac;

        resultsGrid.querySelectorAll(".card").forEach((el) => el.classList.remove("sel"));
        if (cardEl) cardEl.classList.add("sel");

        cancelDlBtn.style.display = "";
        searchBtn.disabled = true;
        setDlStatus(`Loading ${title ? "“" + title + "”" : "video"}…`, 0.05);

        try {
          const downloaded = await streamYouTubeVideo(
            { action, videoId, url, title, startSec, helperUrl: G.helperUrl },
            {
              signal: ac.signal,
              onStatus: (m) => setDlStatus(m, 0.08),
              onProgress: (loaded, total, t) => {
                const label = t || title || "video";
                if (total > 0) {
                  const pct = Math.min(0.98, loaded / total);
                  setDlStatus(`Downloading “${label}”… ${fmtB(loaded)} / ${fmtB(total)} (${Math.round(pct * 100)}%)`, pct);
                } else {
                  setDlStatus(`Downloading “${label}”… ${fmtB(loaded)}`, 0.35);
                }
              },
            }
          );

          setDlStatus("Opening video in trimmer…", 0.99);
          trimmer.stop();
          fmt.reset();
          form.create.clear();
          loadedLbl.textContent = "Reading " + downloaded.file.name + "…";

          await run("yt-load", async () => {
            const meta = await WAAS.probeVideo(downloaded.file);
            s.file = downloaded.file;
            s.loadedTitle = downloaded.title || downloaded.file.name;
            trimmer.load(downloaded.file, { ...meta, initialStart: downloaded.startSec || startSec || 0 });
            loadedLbl.textContent = `${downloaded.file.name} · ${fmtT(meta.duration)} · ${meta.width}×${meta.height}`;
          });

          s.resultsCollapsed = true;
          updateResultsVisibility();
          setDlStatus(`✓ Ready to crop! Drag the green handles below, then click Auto-Create Sticker.`, 0, "ok");
          changed();
          trimmer.el.scrollIntoView({ behavior: "smooth", block: "nearest" });
        } catch (e) {
          const isAbort = e && e.name === "AbortError";
          setDlStatus(isAbort ? "Download cancelled." : "Load error: " + e.message, 0, isAbort ? "" : "err");
        } finally {
          if (s.dlAbort === ac) s.dlAbort = null;
          cancelDlBtn.style.display = "none";
          searchBtn.disabled = false;
        }
      }

      cancelDlBtn.addEventListener("click", () => { if (s.dlAbort) s.dlAbort.abort(); });

      async function doYouTubeSearchOrResolve() {
        const raw = qIn.value.trim();
        if (!raw) return;
        hideAutocomplete();

        if (looksLikeInstagramUrl(raw)) {
          await downloadAndLoadYouTube({ action: "downloadInstagram", url: raw, title: "Instagram Reel" });
          return;
        }
        if (looksLikeYouTubeUrl(raw)) {
          await downloadAndLoadYouTube({ url: raw });
          return;
        }

        if (s.dlAbort) s.dlAbort.abort();
        s.continuationToken = null;
        showSkeletons();
        setDlStatus(`Searching YouTube for “${raw}”…`, 0);
        searchBtn.disabled = true;

        try {
          const res = await rpc({ waas: "search", provider: "youtube", query: raw, filter: activeFilter });
          const items = res.items || [];
          s.continuationToken = res.continuationToken || null;
          appendCards(items, true);
          const vCount = s.items.filter((x) => !x.isShort).length;
          const sCount = s.items.filter((x) => x.isShort).length;
          if (!s.items.length) {
            setDlStatus("No results found. Try another keyword or filter.", 0);
          } else {
            const breakdown = [vCount ? `${vCount} videos` : "", sCount ? `${sCount} Shorts` : ""].filter(Boolean).join(" + ");
            setDlStatus(`Showing ${breakdown}. Click any card to load it directly into the trimmer.`, 0);
          }
        } catch (e) {
          resultsScroll.style.display = "none";
          setDlStatus("Search error: " + e.message, 0, "err");
        } finally {
          searchBtn.disabled = false;
        }
      }

      loadMoreBtn.addEventListener("click", async () => {
        if (!s.continuationToken || loadMoreBtn.disabled) return;
        loadMoreBtn.disabled = true;
        loadMoreBtn.textContent = "Loading more…";
        try {
          const res = await rpc({
            waas: "loadMore",
            continuationToken: s.continuationToken,
            filter: activeFilter,
          });
          s.continuationToken = res.continuationToken || null;
          const prevCount = s.items.length;
          appendCards(res.items || [], false);
          const added = s.items.length - prevCount;
          setDlStatus(added > 0 ? `Loaded ${added} more results (${s.items.length} total).` : "No additional results available.", 0);
        } catch (e) {
          setDlStatus("Load more error: " + e.message, 0, "err");
        } finally {
          loadMoreBtn.disabled = false;
          loadMoreBtn.textContent = "Load more videos";
          loadMoreWrap.style.display = s.continuationToken ? "" : "none";
        }
      });

      searchBtn.addEventListener("click", doYouTubeSearchOrResolve);
      trimmer.onChange(changed);

      const form = makeForm({
        id: "browse",
        title: "🔍 Search & Browse",
        desc: "Search YouTube videos & Shorts (with filters and Load More) or paste any YouTube link to load it right into the trimmer.",
        sources: [
          {
            title: "Find Video or Sound",
            body: [h("div", { class: "row" }, h("span", { class: "seg" }, modeYtBtn, modeSndBtn)), ytWrap, sndWrap],
            ready: () => !!s.file,
          },
          {
            title: "Trim Clip",
            body: [loadedLbl, trimmer.el],
            ready: () => trimmer.loaded,
            enabled: () => trimmer.loaded,
          },
        ],
        fmt,
        getBase: () => baseName(s.file),
        stop: () => { if (s.dlAbort) s.dlAbort.abort(); hideAutocomplete(); trimmer.stop(); soundBrowser.stop(); },
      });
      return form;
    }

    // ============================================================ Tab 2: Local Video
    function videoForm() {
      const picker = makePicker("Choose local video…", "video/*,.mov,.mp4,.webm,.mkv", "Any already-downloaded video with sound.");
      const trimmer = makeTrimmer("video", "Drag the green handles or use quick snap presets, then click Auto-Create Sticker.");
      const s = { file: null };
      const changed = () => form.refresh();
      const fmt = makeFormat({
        getPreviewSource: () => (s.file && trimmer.loaded ? trimmer.media : null),
        getParams: () => (s.file && trimmer.loaded ? {
          visual: { kind: "video", file: s.file, start: trimmer.start, dur: trimmer.len },
          audio: { file: s.file, start: trimmer.start, dur: trimmer.len }, fit: "repetir",
        } : null),
      });
      trimmer.media.addEventListener("seeked", () => fmt.syncCropFrame());
      trimmer.media.addEventListener("loadeddata", () => fmt.syncCropFrame());
      picker.onPick(async (f) => {
        trimmer.stop(); fmt.reset(); form.create.clear();
        picker.info.textContent = "Reading " + f.name + "…";
        await run("video", async () => {
          try {
            const meta = await WAAS.probeVideo(f);
            s.file = f;
            trimmer.load(f, meta);
            picker.info.textContent = `${f.name} · ${fmtT(meta.duration)} · ${meta.width}×${meta.height}`;
          } catch (e) {
            picker.info.textContent = "Could not read: " + e.message;
            s.file = null; trimmer.clear();
          }
        });
        changed();
      });
      trimmer.onChange(changed);
      return makeForm({
        id: "video", title: "Local Video",
        desc: "Use an already-downloaded video from your PC with its own sound.",
        sources: [
          { title: "Video", body: [picker.el], ready: () => !!s.file },
          { title: "Trim Clip", body: [trimmer.el], ready: () => trimmer.loaded, enabled: () => trimmer.loaded },
        ],
        fmt, getBase: () => baseName(s.file), stop: () => trimmer.stop(),
      });
    }

    // ============================================================ Tab 3: Image + Audio
    function imageForm() {
      const picker = makePicker("Choose image…", "image/*", "JPG, PNG, WebP… (a photo, drawing, or meme).");
      const thumb = h("img", { class: "thumb", alt: "selected image", style: "display:none" });
      const animNote = h("div", { class: "note", style: "display:none" }, "Animated image detected: only its first frame is used here. Use «GIF/Video + Audio» to keep animation.");
      const s = { file: null, url: null };
      const changed = () => form.refresh();
      const audio = makeAudioSource(changed);
      const fmt = makeFormat({
        grid: false, sync: false, still: true,
        getPreviewSource: () => (s.file && thumb.complete && thumb.naturalWidth ? thumb : null),
        getParams: () => (s.file && audio.ready ? { visual: { kind: "image", file: s.file }, audio: audio.params, fit: "repetir" } : null),
      });
      thumb.addEventListener("load", () => fmt.syncCropFrame());
      picker.onPick(async (f) => {
        fmt.reset();
        form.create.clear();
        picker.info.textContent = "Reading " + f.name + "…";
        await run("image", async () => {
          try {
            const meta = await WAAS.probeImage(f);
            s.file = f;
            if (s.url) URL.revokeObjectURL(s.url);
            s.url = URL.createObjectURL(f);
            thumb.src = s.url; thumb.style.display = "";
            animNote.style.display = meta.animated ? "" : "none";
            picker.info.textContent = `${f.name} · ${meta.width}×${meta.height}`;
          } catch (e) {
            picker.info.textContent = "Could not read: " + e.message;
            s.file = null; thumb.style.display = "none"; animNote.style.display = "none";
          }
        });
        changed();
      });
      const form = makeForm({
        id: "imagen", title: "Image + Audio",
        desc: "Pair any image with a local audio file or a searched meme sound.",
        sources: [
          { title: "Image", body: [picker.el, thumb, animNote], ready: () => !!s.file },
          { title: "Audio", body: audio.els, ready: () => audio.ready },
        ],
        fmt, getBase: () => baseName(s.file),
        stop: () => { audio.trimmer.stop(); audio.stopExtra(); },
      });
      form.loadExternalAudio = (f) => audio.loadFile(f);
      return form;
    }

    // ============================================================ Tab 4: Video or GIF + Audio
    function mixForm() {
      const picker = makePicker("Choose video or GIF…", "video/*,image/gif,image/webp,image/apng,.gif,.mov,.mp4,.webm,.mkv",
        "A muted video or an animated GIF.");
      const vTrim = makeTrimmer("video", "Choose the animation clip. This video's sound is ignored.");
      vTrim.setMuted(true);
      const vWrap = h("div", { style: "display:none" }, vTrim.el);
      const gifImg = h("img", { class: "thumb", alt: "selected GIF", style: "display:none" });
      const s = { file: null, kind: null, gif: null, url: null };
      const changed = () => { updateSummary(); form.refresh(); };
      const audio = makeAudioSource(changed);

      const FIT_KEY = "waas-ajuste-duracion-v2";
      const fitSel = h("select", null,
        h("option", { value: "independiente", textContent: "Keep each at its own duration" }),
        h("option", { value: "repetir", textContent: "Loop animation until audio ends" }),
        h("option", { value: "congelar", textContent: "Freeze last frame until audio ends" }));
      fitSel.value = store.get(FIT_KEY, "independiente");
      fitSel.addEventListener("change", () => { store.set(FIT_KEY, fitSel.value); changed(); });
      const summary = h("div", { class: "summary" });
      const fitRow = h("div", null, h("div", { class: "row" }, h("span", null, "If durations differ"), fitSel));
      const testBtn = h("button", { class: "sec", textContent: "▶ Test together" });
      const vDur = () => (s.kind === "gif" ? s.gif.duration : vTrim.len);

      function updateSummary() {
        summary.textContent = "";
        if (!s.file || !audio.ready) { summary.append("Choose animation and audio to see how long the sticker will last."); fitRow.style.display = "none"; return; }
        const v = vDur(), a = audio.params.dur;
        const same = Math.abs(v - a) < 0.05;
        fitRow.style.display = same ? "none" : "";
        if (same) { summary.append(`Animation and audio match: ${fmtT(a)}.`); return; }
        summary.append(`Animation ${fmtT(v)} · audio ${fmtT(a)} (${fitSel.value}).`);
      }

      testBtn.addEventListener("click", () => {
        if (!s.file || !audio.ready) return;
        const a = audio.params;
        if (s.kind === "gif") { const u = gifImg.src; gifImg.src = ""; gifImg.src = u; }
        else vTrim.play(vTrim.start, vTrim.end, true);
        audio.trimmer.play(a.start, a.start + a.dur, false);
      });

      const fmt = makeFormat({
        extras: [summary, fitRow, h("div", { class: "row" }, testBtn)],
        getPreviewSource: () => (s.kind === "gif" ? (gifImg.complete && gifImg.naturalWidth ? gifImg : null) : (s.file && vTrim.loaded ? vTrim.media : null)),
        getParams: () => {
          if (!s.file || !audio.ready) return null;
          const visual = s.kind === "gif" ? { kind: "gif", file: s.file, start: 0, dur: s.gif.duration } : { kind: "video", file: s.file, start: vTrim.start, dur: vTrim.len };
          return { visual, audio: audio.params, fit: fitSel.value };
        },
      });
      vTrim.media.addEventListener("seeked", () => fmt.syncCropFrame());
      vTrim.media.addEventListener("loadeddata", () => fmt.syncCropFrame());
      gifImg.addEventListener("load", () => fmt.syncCropFrame());

      picker.onPick(async (f) => {
        vTrim.stop(); fmt.reset(); form.create.clear();
        picker.info.textContent = "Reading " + f.name + "…";
        await run("anim", async () => {
          try {
            if (s.url) { URL.revokeObjectURL(s.url); s.url = null; }
            if (WAAS.isAnimationFile(f) || (f.type || "").startsWith("image/")) {
              const g = await WAAS.probeAnimation(f);
              if (!g.animated) throw new Error("This is a still image. Use «Image + Audio».");
              s.file = f; s.kind = "gif"; s.gif = g;
              s.url = URL.createObjectURL(f);
              gifImg.src = s.url; gifImg.style.display = ""; vWrap.style.display = "none";
              vTrim.clear();
              picker.info.textContent = `${f.name} · ${fmtT(g.duration)} · ${g.frames} frames`;
            } else {
              const meta = await WAAS.probeVideo(f);
              s.file = f; s.kind = "video"; s.gif = null;
              vTrim.load(f, meta);
              vWrap.style.display = ""; gifImg.style.display = "none";
              picker.info.textContent = `${f.name} · ${fmtT(meta.duration)} · ${meta.width}×${meta.height}`;
            }
          } catch (e) {
            picker.info.textContent = "Could not use: " + e.message;
            s.file = null; s.kind = null; s.gif = null;
            vTrim.clear(); vWrap.style.display = "none"; gifImg.style.display = "none";
          }
        });
        changed();
      });
      vTrim.onChange(changed);
      updateSummary();

      const form = makeForm({
        id: "mezcla", title: "GIF/Video + Audio",
        desc: "Combine a GIF or muted video with any local audio or searched meme sound.",
        sources: [
          { title: "Animation", body: [picker.el, vWrap, gifImg], ready: () => !!s.file },
          { title: "Audio", body: audio.els, ready: () => audio.ready },
        ],
        fmt, getBase: () => baseName(s.file),
        stop: () => { vTrim.stop(); audio.trimmer.stop(); audio.stopExtra(); },
      });
      form.loadExternalAudio = (f) => audio.loadFile(f);
      return form;
    }

    // ============================================================ Panel Assembly
    const fBrowse = browseForm();
    const fVideo = videoForm();
    const fImage = imageForm();
    const fMix = mixForm();
    G.forms = [fBrowse, fVideo, fImage, fMix];

    const TAB_KEY = "waas-pro-tab";
    let active = Math.max(0, G.forms.findIndex((f) => f.id === store.get(TAB_KEY, "browse")));
    const tabBtns = G.forms.map((f, i) => h("button", { textContent: f.title, onclick: () => selectTab(i) }));
    function selectTab(i) {
      if (G.busy) return;
      active = i;
      store.set(TAB_KEY, G.forms[i].id);
      G.forms.forEach((f, j) => f.show(j === i));
      G.refreshTabs();
      G.forms[i].refresh();
    }
    G.selectTabById = (id) => {
      const idx = G.forms.findIndex((f) => f.id === id);
      if (idx >= 0) selectTab(idx);
    };
    G.sendSoundToTab = (file, targetTabId) => {
      const target = G.forms.find((f) => f.id === targetTabId);
      if (!target || !target.loadExternalAudio) return;
      G.selectTabById(targetTabId);
      target.loadExternalAudio(file);
    };
    G.refreshTabs = () => tabBtns.forEach((b, i) => { b.classList.toggle("on", i === active); b.disabled = G.busy && i !== active; });

    const helperBadge = h("span", { class: "badge ok", textContent: "⚡ Direct In-Panel" });
    const helperUrlIn = h("input", { type: "url", class: "search-in", style: "border-radius:8px;padding:6px 10px", value: G.helperUrl, placeholder: "http://localhost:3847" });
    const helperSaveBtn = h("button", { class: "sec", textContent: "Save & Check" });
    const helperSettings = h("div", { class: "footer-tools" },
      h("details", null,
        h("summary", null, "Settings & Developer tools"),
        h("div", { class: "row", style: "margin-top:8px" }, h("span", { class: "muted" }, "Optional yt-dlp Helper URL:"), h("div", { class: "grow" }, helperUrlIn), helperSaveBtn),
        h("div", { class: "row" },
          h("button", { class: "sec", textContent: "Diagnostics", onclick: () => WAAS.wa.diagnose().catch((e) => log("error", "diag:err", e)) }),
          h("button", { class: "sec", textContent: "Save log…", onclick: () => saveLog().catch(() => {}) }),
          h("button", { class: "sec", textContent: "View full log", onclick: () => window.postMessage({ __waas: "openLog" }, location.origin) }))));

    async function checkHelper() {
      try {
        const sRes = await rpc({ waas: "getSettings" }, 4000);
        if (sRes.settings?.helperUrl) {
          G.helperUrl = sRes.settings.helperUrl;
          helperUrlIn.value = G.helperUrl;
        }
        const hRes = await rpc({ waas: "helperHealth", helperUrl: G.helperUrl }, 4000);
        G.helperOk = !!(hRes.health && hRes.health.ok && hRes.health.ytdlp);
        helperBadge.className = "badge ok";
        helperBadge.textContent = G.helperOk ? "⚡ Direct + Helper" : "⚡ Direct In-Panel";
      } catch {
        G.helperOk = false;
        helperBadge.className = "badge ok";
        helperBadge.textContent = "⚡ Direct In-Panel";
      }
    }

    helperSaveBtn.addEventListener("click", async () => {
      await rpc({ waas: "saveSettings", settings: { helperUrl: helperUrlIn.value.trim() || "http://localhost:3847" } }).catch(() => {});
      await checkHelper();
    });

    const compatBanner = h("div", { class: "compat-warn", style: "display:none" });
    let capsChecked = false;
    async function checkBrowserCaps() {
      if (capsChecked) return;
      capsChecked = true;
      try {
        const caps = await WAAS.capabilities();
        const missing = [];
        if (!caps.offscreenCanvas) missing.push("OffscreenCanvas");
        if (caps.webpEncode !== "image/webp") missing.push("WebP encoding");
        if (!caps.webCodecsAudio || caps.opus !== true) missing.push("WebCodecs Opus audio encoding");
        if (missing.length) {
          compatBanner.textContent = `Browser compatibility notice: missing ${missing.join(", ")}. SoundSticker requires Chrome 111+, Brave, Edge, Opera, or Vivaldi.`;
          compatBanner.style.display = "";
        }
      } catch { /* ignore */ }
    }

    const closeBtn = h("button", { class: "close", title: "Close (Esc)", textContent: "×" });
    const panel = h("div", { class: "panel" },
      h("div", { class: "hdr" },
        h("div", { class: "hdr-top" },
          h("div", null,
            h("h2", null, "SoundSticker", h("span", { class: "ver-pill" }, "v" + WAAS.VERSION)),
            h("div", { class: "sub" }, "Search YouTube & Meme Sounds or use local files · Auto-configured ≤ 1 MB")),
          h("div", { class: "hdr-r" }, helperBadge, closeBtn)),
        h("nav", { class: "tabs" }, tabBtns)),
      compatBanner,
      h("div", { class: "body-wrap" }, G.forms.map((f) => f.el)),
      helperSettings);
    const overlay = h("div", { class: "overlay", style: "display:none" }, panel);
    root.append(overlay);

    // Floating 1-tap quick-launch button for mobile browsers (Mises / Kiwi / Edge Android)
    const isTouchDevice =
      /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent || "") ||
      (navigator.maxTouchPoints > 0 && window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
    let mobileFab = null;
    if (isTouchDevice) {
      mobileFab = h("button", { class: "mobile-fab", type: "button", title: "Open SoundSticker" }, "🔊 Sticker");
      mobileFab.addEventListener("click", () => open());
      root.append(mobileFab);
    }

    const open = () => {
      panel.classList.toggle("dark", isDark());
      overlay.style.display = "";
      if (mobileFab) mobileFab.style.display = "none";
      G.forms[active].show(true);
      checkHelper();
      checkBrowserCaps();
      log("info", "ui:open", null);
    };
    function close(force) {
      if (G.busy && force !== true) return;
      G.closePopups();
      G.forms.forEach((f) => f.stop());
      overlay.style.display = "none";
      if (mobileFab) mobileFab.style.display = "";
    }
    const toggle = () => (overlay.style.display === "none" ? open() : close());
    window.addEventListener("message", (ev) => {
      if (ev.source === window && ev.data && ev.data.__waas === "togglePanel") toggle();
    });
    window.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && overlay.style.display !== "none") {
        if (G.hasOpenPopup()) G.closePopups();
        else close();
      }
    });
    WAAS.togglePanel = toggle;
    closeBtn.addEventListener("click", () => close());
    overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });

    selectTab(active);
    log("info", "ui:mounted", null);
    window.postMessage({ __waas: "uiReady" }, location.origin);
  }

  WAAS.mountUI = mount;
})();

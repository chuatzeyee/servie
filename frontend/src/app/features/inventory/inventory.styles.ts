/**
 * Inventory page styles. Base rules first, media queries last (an earlier
 * version put the phone block before the base table rules, so it never applied).
 */
export const INVENTORY_STYLES = `
  :host { display: block; }
  .tabbar { display: flex; align-items: center; justify-content: space-between; gap: var(--s3); margin-bottom: var(--s4); }
  .tabs { flex: none; }
  .tabs .sm { display: none; }
  .tabs .badge {
    font-family: var(--font-mono); font-size: 12px; font-weight: 600; line-height: 18px; padding: 0 7px;
    border-radius: 999px; background: var(--danger-tint); color: var(--danger);
  }
  .tab-tools { display: flex; align-items: center; gap: var(--s2); min-width: 0; flex: 0 1 420px; }
  .tab-search { flex: 1 1 0; width: 0; min-width: 0; }
  .scan-icon { display: none; }
  .filters { display: flex; gap: var(--s2); margin-bottom: var(--s3); }
  .filters .input { width: auto; min-width: 0; max-width: 200px; }

  .rooms-btn { margin-left: auto; }

  .stage-rail {
    display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); margin-bottom: var(--s4);
    background: var(--panel); border: 1px solid var(--line); border-radius: var(--r3); overflow: hidden; box-shadow: var(--neu-raised);
  }
  .stage-cell {
    display: flex; flex-direction: column; align-items: flex-start; gap: 6px; padding: var(--s4) var(--s3);
    border: 0; border-right: 1px solid var(--line-soft); background: none; color: inherit; font: inherit;
    text-align: left; cursor: pointer;
    transition: background-color var(--dur-1, 140ms) ease-out, box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
  }
  .stage-cell:last-child { border-right: 0; }
  .stage-cell:active { box-shadow: var(--neu-pressed); }
  /* latched: the stage filter that is on stays pressed in */
  .stage-cell.active { background: var(--duty-tint); box-shadow: var(--neu-latched); }
  .stage-n { font-size: 28px; font-weight: 600; line-height: 1; font-variant-numeric: tabular-nums; }
  .stage-cell.active .stage-n { color: var(--duty); }
  .stage-l { font-size: 12px; font-weight: 600; color: var(--ink-3); text-transform: uppercase; letter-spacing: 0.06em; line-height: 1.3; }

  .table-wrap { position: relative; overflow-x: auto; -webkit-overflow-scrolling: touch; }
  table { width: 100%; border-collapse: collapse; font-size: 15px; }
  th {
    text-align: left; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.07em;
    color: var(--ink-3); padding: 12px 14px; border-bottom: 1px solid var(--line); white-space: nowrap;
  }
  td { padding: 8px 14px; border-bottom: 1px solid var(--line-soft); vertical-align: middle; }
  tr:last-child td { border-bottom: none; }
  .assets tbody tr { cursor: pointer; transition: background-color var(--dur-1, 140ms) ease-out; }
  .assets tbody td { transition: background-color var(--dur-1, 140ms) var(--ease-out, ease-out); }
  .inv-btn { background: none; border: 0; padding: 0; min-height: 40px; font: inherit; font-weight: 600; color: var(--duty); cursor: pointer; }
  .storage-mark {
    white-space: nowrap;
    font-family: var(--font-mono); font-size: 11px; font-weight: 700; color: var(--red); border: 1px solid currentColor;
    border-radius: 4px; padding: 1px 5px; margin-left: 8px; vertical-align: 2px;
  }
  .tag-mark { color: var(--ink-4); margin-left: 6px; vertical-align: -2px; }
  .type { color: var(--ink-2); }
  .model { color: var(--ink-3); margin-left: 6px; font-size: 13px; }
  .stage-sel { width: 170px; min-height: 36px; padding: 6px 32px 6px 10px; font-size: 14px; }
  .muted { color: var(--ink-2); font-size: 13px; }
  .empty { color: var(--ink-3); text-align: center; padding: var(--s5) !important; }

  .tpl-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: var(--s4); }
  .tpl { padding: var(--s4); display: flex; flex-direction: column; gap: var(--s2); }
  .tpl-head { display: flex; justify-content: space-between; align-items: center; gap: var(--s2); }
  .tpl h3 { font-size: 16px; font-weight: 600; }
  .tpl-spec { font-size: 13px; color: var(--ink-3); margin: 0; }
  .tpl-notes { font-size: 14px; color: var(--ink-2); margin: 0; }
  .tpl-actions { display: flex; gap: var(--s2); margin-top: auto; padding-top: var(--s2); }


  .toast {
    position: fixed; right: var(--s4); bottom: var(--s4); z-index: var(--z-toast, 80); max-width: 420px;
    color: var(--danger); background: var(--panel); border: 1px solid var(--danger); border-radius: var(--r2);
    padding: var(--s3) var(--s4); font-size: 14px; box-shadow: 0 12px 32px rgba(0, 0, 0, 0.4);
  }

  @media (hover: hover) {
    .assets tbody tr:hover td { background: var(--raise); }
    .stage-cell:not(.active):hover { background: var(--raise); }
    .inv-btn:hover { text-decoration: underline; }
  }
  @media (pointer: coarse) { .stage-sel { min-height: 44px; font-size: 16px; } }

  @media (max-width: 1000px) {
    .tabbar { flex-direction: column; align-items: stretch; }
    .tabs { width: 100%; }
    .tabs > button { flex: 1; }
    .tab-tools { flex: none; }
    .stage-rail {
      display: flex; overflow-x: auto; scroll-snap-type: x proximity; gap: var(--s2); padding: 4px 4px 10px;
      background: none; border: 0; border-radius: 0; box-shadow: none; scrollbar-width: none;
      mask-image: linear-gradient(90deg, #000 88%, transparent);
    }
    .stage-rail::-webkit-scrollbar { display: none; }
    .stage-cell {
      flex: 0 0 auto; min-width: 104px; scroll-snap-align: start; padding: var(--s2) var(--s3); gap: 4px;
      border: 1px solid var(--line); border-radius: var(--r2); background: var(--panel); box-shadow: var(--neu-key);
    }
    .stage-cell:last-child { border-right: 1px solid var(--line); margin-right: var(--s6); }
    .stage-cell:active { box-shadow: var(--neu-pressed); transform: scale(0.97); transition-duration: 60ms; }
    .stage-cell.active { border-color: var(--duty); box-shadow: var(--neu-latched); }
    .stage-n { font-size: 20px; }
    .toast { left: var(--s3); right: var(--s3); max-width: none; bottom: calc(var(--above-nav, var(--mobile-nav-h, 64px)) + var(--s3)); }
  }

  @media (hover: hover) and (max-width: 1000px) {
    .stage-cell:not(.active):hover { transform: translateY(-1px); }
    .stage-cell:not(.active):active { transform: scale(0.97); }
  }

  @media (max-width: 600px) {
    .tabs .lg { display: none; }
    .tabs .sm { display: inline; }
    .tabs > button { padding: 0 var(--s1); }
    .scan-btn { display: none; }
    .scan-icon { display: inline-flex; flex: none; }
    .filters { display: grid; grid-template-columns: 1fr 1fr; }
    .filters .input { max-width: none; width: 100%; }
    .filters .stage-filter { display: none; }
    .rooms-btn { grid-column: 1 / -1; margin-left: 0; }
    .tpl-grid { grid-template-columns: 1fr; gap: var(--s3); }

    /* tables become lists: one card-like row per record */
    .stack thead { display: none; }
    .stack, .stack tbody { display: block; }
    .stack tr { display: grid; gap: 4px var(--s2); align-items: center; padding: var(--s3) var(--s4); border-bottom: 1px solid var(--line-soft); }
    .stack tr:last-child { border-bottom: 0; }
    .stack td { display: block; padding: 0; border: 0; min-width: 0; }
    .assets tr { grid-template-columns: 1fr auto auto; grid-template-areas: 'inv net del' 'type type type' 'wh as as' 'stage stage stage'; }
    .c-inv { grid-area: inv; } .c-net { grid-area: net; } .c-del { grid-area: del; }
    .c-type { grid-area: type; } .c-wh { grid-area: wh; } .c-as { grid-area: as; text-align: right; }
    .c-stage { grid-area: stage; padding-top: var(--s1) !important; }
    .c-del .icon-btn { width: 40px; height: 40px; }
    .stage-sel { width: 100%; min-height: 44px; font-size: 16px; }
  }
`;

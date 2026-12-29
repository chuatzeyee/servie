/** Table page: grouped task tables on desktop and tablet, tappable rows on phones. */
export const TABLE_STYLES = `
  :host { display: block; }
  .group-pick label { font-size: 13px; color: var(--ink-3); white-space: nowrap; }
  .group-pick .input { width: 160px; }
  .tgroup { margin-bottom: var(--s4); overflow: hidden; }
  .tg-head { display: flex; align-items: center; gap: var(--s3); padding: var(--s3) var(--s4); border-bottom: 1px solid var(--line-soft); }
  .tg-label { font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.09em; color: var(--ink-2); }
  .tg-count { font-size: 13px; color: var(--ink-3); }
  .tg-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; }
  table { width: 100%; border-collapse: collapse; font-size: 15px; }
  th {
    text-align: left; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em;
    color: var(--ink-3); padding: var(--s2) var(--s3); border-bottom: 1px solid var(--line); white-space: nowrap;
  }
  td { padding: 6px var(--s3); border-bottom: 1px solid var(--line-soft); vertical-align: middle; white-space: nowrap; }
  tbody tr { transition: background-color var(--dur-1) var(--ease-out); }
  tr:last-child td { border-bottom: none; }
  .col-title { width: 40%; min-width: 260px; white-space: normal; }
  .t-title {
    display: block; width: 100%; min-height: 44px; padding: 10px 0; background: none; border: none; color: var(--ink);
    font: inherit; font-size: 15px; line-height: 1.45; text-align: left; cursor: pointer;
    transition: color var(--dur-1, 140ms) ease-out;
  }
  .cell-sel { width: 140px; padding: 6px 30px 6px 10px; font-size: 14px; }
  .cell-sel[data-s='blocked'] { color: var(--danger); }
  .cell-sel[data-s='done'] { color: var(--ok); }
  .cell-date { width: 150px; padding: 6px 10px; font-size: 14px; }
  .t-owner { color: var(--ink-2); }
  .t-tags { display: flex; gap: 4px; }
  .tag { font-size: 12.5px; padding: 2px 10px; border-radius: 999px; background: var(--well); border: 1px solid var(--line); color: var(--ink-3); }
  .empty { color: var(--ink-3); font-size: 15px; }
  .rows { display: none; }
  .tbl-error {
    position: fixed; bottom: var(--s4); right: var(--s4); z-index: var(--z-toast, 80); color: var(--danger); background: var(--panel);
    border: 1px solid var(--danger); border-radius: var(--r2); padding: var(--s3) var(--s4); font-size: 14px;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.4);
  }
  @media (hover: hover) {
    .t-title:hover { color: var(--duty); }
    tbody tr:hover { background: var(--raise); }
    .row:hover { background: var(--raise); }
  }
  @media (pointer: coarse) { .cell-sel, .cell-date { font-size: 16px; min-height: 44px; } }
  @media (max-width: 1000px) {
    .tbl-error { left: var(--s3); right: var(--s3); bottom: calc(var(--above-nav, var(--mobile-nav-h, 64px)) + var(--s3)); }
  }
  @media (max-width: 600px) {
    .group-pick label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    .group-pick .input { width: 140px; }
    .tg-scroll { display: none; }
    .rows { display: block; list-style: none; margin: 0; padding: 0; }
    .rows li + li { border-top: 1px solid var(--line-soft); }
    .row {
      display: flex; flex-direction: column; gap: 6px; width: 100%; min-height: 64px; padding: var(--s3) var(--s4);
      background: none; border: 0; color: var(--ink); font: inherit; text-align: left; cursor: pointer;
      transition: background-color var(--dur-1, 140ms) ease-out;
    }
    .row:active { background: var(--raise); }
    .row-title { font-size: 15.5px; font-weight: 500; line-height: 1.4; }
    .row-meta { display: flex; align-items: center; gap: var(--s2); font-size: 13px; color: var(--ink-3); }
    .pill { font-size: 12px; font-weight: 600; padding: 1px 8px; border-radius: 999px; background: var(--raise); color: var(--ink-2); }
    .pill[data-s='in_progress'] { background: var(--duty-tint); color: var(--duty); }
    .pill[data-s='blocked'] { background: var(--danger-tint); color: var(--danger); }
    .pill[data-s='done'] { background: var(--green-tint); color: var(--ok); }
    .prio { font-size: 12px; font-weight: 600; color: var(--warn); }
    .prio[data-p='urgent'] { color: var(--danger); }
    .who {
      display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 50%;
      background: var(--duty-tint); color: var(--duty); font-size: 12px; font-weight: 700;
    }
    .due { margin-left: auto; }
  }
`;

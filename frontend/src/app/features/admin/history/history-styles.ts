/** What the History tab adds to ADMIN_STYLES (admin-ui.ts). */
export const HISTORY_STYLES = `
  :host { display: block; }
  .dates { display: flex; align-items: center; gap: var(--s2); }
  .dates label { display: flex; align-items: center; gap: 8px; color: var(--ink-3); font-size: 14px; }
  .bar .dates .input { width: 150px; padding-inline: 10px; }
  .bar .person { max-width: 200px; }
  .kinds { display: flex; flex-wrap: wrap; gap: 5px; padding: 0 var(--s4) var(--s4); }
  .kinds button { display: inline-flex; align-items: center; gap: 6px; min-height: 32px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 999px; background: none; color: var(--ink-2); font: inherit; font-size: 13.5px; font-weight: 500; white-space: nowrap; cursor: pointer; }
  .kinds button.on { border-color: var(--duty); background: var(--duty-tint); color: var(--ink); font-weight: 600; }
  .kinds button.on ng-icon { color: var(--duty); }
  .kinds button:focus-visible, .more:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
  .wait { padding: 0 var(--s4) var(--s4); }
  h3 { margin: 0; padding: 9px var(--s4); border-block: 1px solid var(--line-soft); background: var(--well); color: var(--ink-2); font-size: 14px; font-weight: 600; }
  ul { margin: 0; padding: 0; list-style: none; }
  li + li { border-top: 1px solid var(--line-soft); }
  .line { position: relative; display: grid; grid-template-columns: 38px minmax(0, 1fr) auto 32px; align-items: center; gap: 0 var(--s3); min-height: 60px; padding: 10px var(--s4); }
  .said { margin: 0; color: var(--ink-2); font-size: 15px; line-height: 1.45; overflow-wrap: anywhere; }
  .said strong { color: var(--ink); font-weight: 600; }
  .meta { display: flex; align-items: center; gap: var(--s3); color: var(--ink-3); font-size: 14px; }
  .kind { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
  time { min-width: 40px; text-align: right; font-variant-numeric: tabular-nums; }
  .more { display: grid; place-items: center; width: 32px; height: 32px; padding: 0; border: 0; border-radius: 50%; background: none; color: var(--ink-3); cursor: pointer; }
  /* the whole line opens it */
  .more::after { content: ''; position: absolute; inset: 0; }
  .more ng-icon { transition: transform var(--dur-2) var(--ease-out); }
  .open .more ng-icon { transform: rotate(180deg); }
  @media (hover: hover) { .line:has(.more):hover { background: var(--line-soft); } .line:hover .more { color: var(--ink); } }
  .fields { padding: 0 var(--s4) var(--s4) calc(var(--s4) + 38px + var(--s3)); }
  .fields p { margin: 0; color: var(--ink-3); font-size: 14px; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 14px; line-height: 1.45; }
  th, td { padding: 7px var(--s3) 7px 0; border-top: 1px solid var(--line-soft); text-align: left; vertical-align: top; overflow-wrap: anywhere; }
  thead th { border-top: 0; color: var(--ink-3); font-weight: 500; }
  tbody th { color: var(--ink-3); font-weight: 500; }
  td { color: var(--ink-3); }
  td.now:not(.none) { color: var(--ink); }
  footer { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--s2) var(--s4); padding: var(--s3) var(--s4); border-top: 1px solid var(--line); }
  footer p { margin: 0; color: var(--ink-3); font-size: 14px; }
  @media (max-width: 720px) {
    .bar .search { flex-basis: 100%; }
    .bar .person { flex: 1 1 100%; max-width: none; }
    .dates { flex: 1 1 100%; }
    .dates label { flex: 1 1 0; flex-direction: column; align-items: stretch; gap: 4px; min-width: 0; }
    .bar .dates .input { width: 100%; min-width: 0; padding-inline: 8px; }
    .kinds { flex-wrap: nowrap; padding: 0 var(--s3) var(--s3); overflow-x: auto; scrollbar-width: none; overscroll-behavior-x: contain; }
    .kinds::-webkit-scrollbar { display: none; }
    .kinds button { flex: none; }
    h3 { padding-inline: var(--s3); }
    .line { grid-template-columns: 38px minmax(0, 1fr) 24px; align-items: start; gap: 4px var(--s3); padding: var(--s3); }
    .row-lead { grid-row: 1 / 3; }
    .meta { grid-area: 2 / 2; gap: var(--s2); }
    .meta time { order: -1; min-width: 0; }
    .more { grid-area: 1 / 3; width: 24px; height: 24px; }
    .fields { padding: 0 var(--s3) var(--s3) calc(var(--s3) + 38px + var(--s3)); }
    table, tbody, tr, tbody th, td { display: block; padding: 0; border: 0; }
    thead { display: none; }
    tr { padding: var(--s2) 0; border-top: 1px solid var(--line-soft); }
    tbody th { color: var(--ink-2); font-weight: 600; }
    td::before { content: attr(data-l) ': '; color: var(--ink-3); }
    footer .btn { width: 100%; }
    footer { padding: var(--s3); }
  }
  @media (pointer: coarse) { .kinds button, .btn { min-height: 44px; } }
`;

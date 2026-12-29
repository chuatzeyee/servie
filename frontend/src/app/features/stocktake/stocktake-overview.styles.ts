/** The stocktake overview, on top of ADMIN_STYLES (features/admin/admin-ui.ts). */
export const OVERVIEW_STYLES = `
  :host { display: block; }
  .quarter { display: flex; align-items: center; gap: var(--s2); color: var(--ink-3); font-size: 14px; }
  .quarter .input { width: auto; min-width: 124px; }
  .find { flex: 0 1 260px; width: auto; }
  .empty.first { border-top: 0; }
  .stats { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .stats small { color: var(--ink-3); font-family: var(--font-ui); font-size: 15px; font-weight: 400; }
  .rows.bare { border-top: 0; }
  .start-error { margin-top: var(--s3); }
  .none { padding: var(--s5) var(--s4); color: var(--ink-3); font-size: 14.5px; }

  .room { display: grid; grid-template-columns: 38px minmax(0, 5fr) minmax(0, 6fr) 132px; gap: var(--s3); min-height: 84px; }
  .room .row-lead { background: var(--well); color: var(--ink-3); }
  .room[data-state='open'] .row-lead { background: var(--duty-tint); color: var(--duty); }
  .room[data-state='done'] .row-lead { background: var(--green-tint); color: var(--ok); }
  .how { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; gap: 6px var(--s3); color: var(--ink-3); font-size: 13.5px; }
  .state { color: var(--ink-2); font-weight: 600; }
  .room[data-state='open'] .state { color: var(--duty); }
  .room[data-state='done'] .state { color: var(--ok); }
  .figures { font-variant-numeric: tabular-nums; }
  .before { grid-column: 1 / -1; }
  .meter { grid-column: 1 / -1; height: 6px; border-radius: 999px; background: var(--well); box-shadow: var(--neu-inset); overflow: hidden; }
  .meter > span { display: block; height: 100%; border-radius: inherit; background: var(--duty-fill); }
  .room[data-state='done'] .meter > span { background: var(--ok); }
  .room .row-acts .btn { width: 100%; }

  .past { width: 100%; border: 0; border-bottom: 1px solid var(--line-soft); background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; transition: background-color var(--dur-1) var(--ease-out); }
  .rows > li:last-child .past { border-bottom: 0; }
  .past:focus-visible, .more:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
  .past .row-name, .past .row-sub { display: block; }
  .outcome { display: flex; gap: var(--s4); color: var(--ink-3); font-size: 13.5px; font-variant-numeric: tabular-nums; }
  .outcome > :last-child { min-width: 92px; font-weight: 600; text-align: right; }
  .short { color: var(--danger); }
  .whole { color: var(--ok); }
  .chev { flex: none; color: var(--ink-3); }
  .more { width: 100%; min-height: 48px; border: 0; border-top: 1px solid var(--line-soft); background: none; color: var(--duty); font: inherit; font-size: 14.5px; font-weight: 600; cursor: pointer; }
  @media (hover: hover) { .past:hover, .more:hover { background: var(--raise); } }

  .how-it { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); margin: 0; padding: 0; border-top: 1px solid var(--line-soft); list-style: none; counter-reset: step; }
  .how-it li { display: grid; grid-template-columns: auto minmax(0, 1fr); column-gap: var(--s3); padding: var(--s4); counter-increment: step; }
  .how-it li + li { border-left: 1px solid var(--line-soft); }
  .how-it li::before { content: counter(step); grid-row: span 2; color: var(--ink-3); font-family: var(--font-figure); font-size: 26px; font-weight: var(--w-figure); line-height: 1.1; }
  .how-it b { color: var(--ink); font-size: 14.5px; font-weight: 600; }
  .how-it span { margin-top: 2px; color: var(--ink-3); font-size: 14px; line-height: 1.45; }

  @media (max-width: 720px) {
    .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .stats > div { padding: var(--s3); }
    .stats > div:nth-child(3) { border-left: 0; }
    .stats > div:nth-child(n + 3) { border-top: 1px solid var(--line-soft); }
    .find { flex: 1 1 100%; }
    .room { grid-template-columns: 38px minmax(0, 1fr) auto; }
    .room .how { grid-column: 1 / -1; grid-row: 2; }
    .outcome { flex-direction: column; gap: 2px; text-align: right; }
    .how-it { grid-template-columns: minmax(0, 1fr); }
    .how-it li { padding: var(--s3); }
    .how-it li + li { border-left: 0; border-top: 1px solid var(--line-soft); }
  }
`;

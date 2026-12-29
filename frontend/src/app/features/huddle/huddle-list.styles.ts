/** Huddles list: create form, collapsible huddle cards, agenda, minutes and action items. */
export const HUDDLE_LIST_STYLES = `
  :host { display: block; }
  .new-huddle {
    display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) auto; align-items: end; gap: var(--s3);
    padding: var(--s4); margin-bottom: var(--s4);
  }
  .nh-actions { display: flex; gap: var(--s2); }
  .hud-grid { display: flex; flex-direction: column; gap: var(--s4); }
  .hud { overflow: hidden; }
  .hud-head {
    display: flex; justify-content: space-between; align-items: center; gap: var(--s4); padding: var(--s4) var(--s5);
    cursor: pointer; transition: background-color var(--dur-1, 140ms) ease-out;
  }
  .hud-head:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
  .hud-head h2 { font-size: 19px; font-weight: 600; }
  .hud-meta { display: flex; gap: var(--s2); align-items: center; flex-wrap: wrap; margin-top: 6px; font-size: 14px; color: var(--ink-3); }
  .meta-pill { padding: 2px 10px; border-radius: 999px; background: var(--raise); border: 1px solid var(--line-soft); font-size: 13px; color: var(--ink-2); }
  .meta-pill.has-minutes { color: var(--ok); background: var(--green-tint); border-color: transparent; font-weight: 600; }
  .hud-status { font-size: 12px; font-weight: 600; padding: 1px 8px; border-radius: 999px; border: 1px solid currentColor; }
  .hud-status[data-s='draft'] { color: var(--ink-3); }
  .hud-status[data-s='live'] { color: var(--ok); }
  .hud-status[data-s='ended'] { color: var(--ink-3); border-color: var(--line-strong); }
  .hud-actions { display: flex; align-items: center; gap: var(--s3); flex-shrink: 0; }
  .expand-hint { color: var(--ink-3); transition: transform var(--dur-2, 240ms) var(--ease-key, ease-out), color var(--dur-1) var(--ease-out); }
  .hud.expanded .expand-hint { transform: rotate(180deg); }
  .hud-body { border-top: 1px solid var(--line-soft); padding: var(--s4) var(--s5) var(--s5); }
  .agenda-tools { display: flex; gap: var(--s3); margin-bottom: var(--s4); flex-wrap: wrap; }
  .add-adhoc { display: flex; gap: var(--s2); flex: 1; min-width: 260px; }
  h3 { font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.1em; color: var(--ink-3); margin: var(--s5) 0 var(--s2); }
  h3:first-of-type { margin-top: 0; }
  .agenda { list-style: none; margin: 0; padding: 0; }
  .agenda li { display: flex; align-items: baseline; gap: var(--s3); padding: var(--s3) var(--s1); border-bottom: 1px solid var(--line-soft); font-size: 16px; }
  .agenda li:last-child { border-bottom: none; }
  .agenda-src { flex: none; font-size: 12px; font-weight: 600; padding: 1px 8px; border-radius: 999px; background: var(--raise); color: var(--ink-2); }
  .agenda-src[data-src='auto'] { color: var(--duty); background: var(--duty-tint); }
  .agenda-src[data-src='shortlist'] { color: var(--warn); background: var(--amber-tint); }
  .agenda-title { font-weight: 500; }
  .agenda-notes { color: var(--ink-3); font-size: 14px; flex: 1; }
  .rm { margin-left: auto; color: var(--ink-3); }
  .minute { border: 1px solid var(--line); border-radius: var(--r2); margin-bottom: var(--s3); background: var(--well); box-shadow: var(--neu-inset); }
  .minute > summary {
    display: flex; align-items: center; gap: var(--s3); min-height: 48px; padding: var(--s2) var(--s4);
    font-size: 15px; cursor: pointer; list-style: none; transition: color var(--dur-1) var(--ease-out);
  }
  .minute > summary::-webkit-details-marker { display: none; }
  .minute-when { font-weight: 600; }
  .minute-body { padding: var(--s4); border-top: 1px solid var(--line-soft); font-size: 15.5px; line-height: 1.7; white-space: pre-wrap; color: var(--ink-2); }
  .raw { margin: 0 var(--s4) var(--s3); }
  .raw summary { cursor: pointer; font-size: 13px; color: var(--ink-3); min-height: 32px; transition: color var(--dur-1) var(--ease-out); }
  .raw-body { border-top: none; color: var(--ink-3); font-size: 14px; }
  .action-row { display: flex; align-items: center; gap: var(--s3); padding: var(--s3) var(--s1); border-bottom: 1px solid var(--line-soft); font-size: 16px; }
  .action-row:last-child { border-bottom: none; }
  .action-text { flex: 1; line-height: 1.5; }
  .ok-chip { color: var(--ok); }
  .empty { color: var(--ink-3); font-size: 15px; padding: var(--s2) 0; line-height: 1.6; }
  .empty strong { color: var(--ink-2); }
  @media (hover: hover) {
    .hud-head:hover { background: var(--raise); }
    .hud-head:hover .expand-hint { color: var(--ink); }
    .rm:hover { color: var(--danger); }
    .minute > summary:hover, .raw summary:hover { color: var(--ink); }
  }
  @media (max-width: 1000px) {
    .new-huddle { grid-template-columns: 1fr 1fr; }
    .nh-title { grid-column: 1 / -1; }
    .nh-actions { justify-content: flex-end; }
  }
  @media (max-width: 600px) {
    .new-huddle { grid-template-columns: 1fr; }
    .nh-actions .btn { flex: 1; }
    .hud-head { flex-direction: column; align-items: stretch; gap: var(--s3); padding: var(--s4); }
    .hud-actions { justify-content: space-between; }
    .hud-body { padding: var(--s4); }
    .agenda-tools { flex-direction: column; }
    .add-adhoc { min-width: 0; }
    .agenda li { flex-wrap: wrap; position: relative; padding-right: 48px; }
    .agenda-notes { flex: 0 0 100%; }
    .rm { position: absolute; top: var(--s1); right: 0; margin-left: 0; }
  }
`;

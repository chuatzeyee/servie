/** Workload: one card per person; on phones compact rows with tasks behind a disclosure. */
export const WORKLOAD_STYLES = `
  :host { display: block; }
  .people { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: var(--s4); align-items: start; }
  .person { padding: var(--s4); }
  .p-head { display: flex; align-items: center; gap: var(--s3); }
  .p-avatar {
    display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 44px; flex-shrink: 0;
    border-radius: 50%; background: var(--duty-tint); color: var(--duty); font-size: 15px; font-weight: 700;
  }
  .p-id { flex: 1; min-width: 0; }
  .p-name { display: block; font-size: 16px; font-weight: 600; line-height: 1.3; }
  .p-role { font-size: 12px; font-weight: 600; color: var(--ink-3); text-transform: uppercase; letter-spacing: 0.08em; }
  .p-load { text-align: right; }
  .p-count { display: block; font-size: 28px; font-weight: 600; line-height: 1; font-variant-numeric: tabular-nums; }
  .p-load[data-load='high'] .p-count { color: var(--danger); }
  .p-load[data-load='medium'] .p-count { color: var(--warn); }
  .p-load[data-load='low'] .p-count { color: var(--ok); }
  .p-count-l { font-size: 12px; font-weight: 600; color: var(--ink-3); text-transform: uppercase; letter-spacing: 0.08em; }
  .avail { font-size: 13px; font-weight: 600; color: var(--ok); }
  .p-foot { display: flex; align-items: center; gap: var(--s2); }
  .p-foot:has(.p-meters) { margin-top: var(--s3); }
  .p-meters { display: flex; flex-wrap: wrap; gap: var(--s1); }
  .meter { font-size: 13px; font-weight: 500; padding: 2px 10px; border-radius: 999px; }
  .meter[data-k='overdue'], .meter[data-k='blocked'] { color: var(--danger); background: var(--danger-tint); }
  .meter[data-k='week'], .meter[data-k='urgent'] { color: var(--warn); background: var(--amber-tint); }
  .disclose { display: none; }
  .p-tasks-wrap { display: grid; grid-template-rows: 1fr; margin-top: var(--s3); transition: grid-template-rows var(--dur-2, 240ms) var(--ease-out, ease-out); }
  .p-tasks { display: flex; flex-direction: column; min-height: 0; overflow: hidden; }
  .p-task {
    display: grid; grid-template-columns: 10px 1fr auto; align-items: start; gap: var(--s3); width: 100%;
    padding: var(--s2) var(--s1); border: 0; border-top: 1px solid var(--line-soft); border-radius: var(--r1);
    background: none; color: var(--ink-2); font: inherit; font-size: 14.5px; text-align: left; cursor: pointer;
    transition: background-color var(--dur-1, 140ms) ease-out, color var(--dur-1, 140ms) ease-out;
  }
  .p-task:active { background: var(--raise); }
  .p-dot { width: 10px; height: 10px; margin-top: 6px; border-radius: 50%; background: var(--ink-4); }
  .p-dot[data-s='blocked'] { background: var(--danger); }
  .p-dot[data-s='in_progress'] { background: var(--ok); }
  .p-task-main { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .p-task-title { line-height: 1.4; }
  .p-status { font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; color: var(--ink-3); }
  .p-status[data-s='blocked'] { color: var(--danger); }
  .p-status[data-s='in_progress'] { color: var(--ok); }
  .p-due { font-size: 12px; color: var(--ink-3); padding-top: 2px; }
  .empty { color: var(--ink-3); font-size: 14px; margin: var(--s3) 0 0; }
  @media (hover: hover) { .p-task:hover { background: var(--raise); color: var(--ink); } }
  @media (max-width: 600px) {
    .people { grid-template-columns: 1fr; gap: var(--s2); }
    .person { padding: var(--s3); }
    .p-avatar { width: 36px; height: 36px; font-size: 13px; }
    .p-name { font-size: 15.5px; }
    .p-count { font-size: 22px; }
    .p-foot:not(:empty) { margin-top: var(--s2); }
    .p-foot:not(:has(.p-meters)) { justify-content: flex-end; }
    .p-count-l { display: none; }
    .person.idle .empty { display: none; }
    .disclose {
      display: inline-flex; align-items: center; gap: 4px; flex: none; min-height: 44px; margin: -6px -6px -6px auto;
      padding: 0 var(--s2); border: 0; border-radius: 999px; background: none; color: var(--ink-2); box-shadow: var(--neu-key);
      font: inherit; font-size: 14px; cursor: pointer;
      transition: background-color var(--dur-1, 140ms) ease-out, box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .disclose:active { background: var(--raise); box-shadow: var(--neu-pressed); transform: scale(0.97); transition-duration: 60ms; }
    .disclose ng-icon { transition: transform var(--dur-2, 240ms) var(--ease-key, ease-out); }
    .person.open .disclose ng-icon { transform: rotate(180deg); }
    /* folded, its tasks cannot be reached by the keyboard either */
    .p-tasks-wrap { grid-template-rows: 0fr; margin-top: 0; visibility: hidden; }
    .person.open .p-tasks-wrap { grid-template-rows: 1fr; visibility: visible; }
  }
`;

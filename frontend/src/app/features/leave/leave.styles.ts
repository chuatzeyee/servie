/** Leave page: who's-out strip, team calendar and my leave. The report sheet styles itself. */
export const LEAVE_STYLES = `
  :host { display: block; }
  .alert { color: var(--danger); margin: 0 0 var(--s3); }
  .empty { color: var(--ink-3); margin-top: var(--s4); }

  .out-strip {
    display: grid; grid-template-columns: 1fr 1fr; margin-bottom: var(--s4); overflow: hidden;
    background: var(--panel); border: 1px solid var(--line); border-radius: var(--r3); box-shadow: var(--neu-raised);
  }
  .out-cell { padding: var(--s3) var(--s4); min-height: 76px; }
  .out-cell + .out-cell { border-left: 1px solid var(--line-soft); }
  .out-label { display: block; margin-bottom: 6px; font-size: 12px; font-weight: 600; color: var(--ink-3); text-transform: uppercase; letter-spacing: 0.06em; }
  .all-in { color: var(--ok); font-size: 14px; }
  .bone { width: 60%; height: 32px; border-radius: 999px; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .chip {
    display: inline-flex; align-items: center; gap: 5px; min-height: 32px; padding: 4px 12px; border-radius: 99px;
    border: 1px solid var(--line-strong); background: none; color: var(--ink); font: inherit; font-size: 13px; white-space: nowrap;
  }
  button.chip {
    cursor: pointer; box-shadow: var(--neu-key);
    transition: transform var(--dur-1, 140ms) var(--ease-out, ease-out), box-shadow var(--dur-2) var(--ease-out);
  }
  button.chip:active { box-shadow: var(--neu-pressed); transform: scale(0.97); transition-duration: 60ms; }
  .chip em { font-style: normal; color: var(--ink-3); font-size: 12px; }
  .chip[data-t='annual'] { background: var(--green-tint); border-color: var(--green); }
  .chip[data-t='medical'] { background: var(--danger-tint); border-color: var(--danger); }
  .chip[data-t='planned'] { background: var(--amber-tint); border-color: var(--amber); }

  .tabs { margin-bottom: var(--s4); }

  .cal-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: var(--s2); }
  .cal-head h2 { font-size: 18px; font-weight: 600; }
  .legend { display: flex; gap: var(--s4); color: var(--ink-3); font-size: 13px; margin-bottom: var(--s2); }
  .legend span { display: inline-flex; align-items: center; gap: 6px; }
  .dot { width: 8px; height: 8px; border-radius: 99px; display: inline-block; flex: none; }
  .dot[data-t='annual'], .dot-annual { background: var(--green); }
  .dot[data-t='medical'], .dot-medical { background: var(--danger); }
  .dot[data-t='planned'], .dot-planned { background: var(--amber); }

  .cal-card { padding: var(--s2); }
  .cal-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 2px; }
  .dow { text-align: center; color: var(--ink-3); font-size: 12px; font-weight: 600; padding: 4px 0; text-transform: uppercase; }
  .cal-day {
    display: flex; flex-direction: column; align-items: center; gap: 2px; min-height: 52px; padding: 6px 2px 4px;
    background: none; border: none; border-radius: var(--r2); font: inherit; color: var(--ink-2); cursor: pointer;
    transition: background-color var(--dur-1, 140ms) ease-out, box-shadow var(--dur-2) var(--ease-out);
  }
  .cal-day:active { background: var(--raise); box-shadow: var(--neu-pressed); }
  .cal-day.dim { opacity: 0.35; }
  .cal-day.weekend .day-num { color: var(--ink-3); }
  .cal-day.today .day-num {
    display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px;
    border-radius: 99px; background: var(--duty); color: var(--duty-ink);
  }
  .cal-day.selected { background: var(--duty-tint); outline: 1px solid var(--duty); box-shadow: var(--neu-latched); }
  .day-num { font-size: 14px; line-height: 26px; }
  .day-marks { display: flex; gap: 3px; align-items: center; min-height: 10px; }
  .more { font-size: 12px; color: var(--ink-3); }

  .day-detail { margin-top: var(--s3); padding: var(--s4); }
  .day-detail h3 { font-size: 15px; font-weight: 600; margin: 0 0 var(--s2); }
  .detail-row { display: flex; align-items: center; gap: var(--s2); flex-wrap: wrap; padding: 6px 0; border-bottom: 1px solid var(--line-soft); }
  .detail-row:last-child { border-bottom: none; }
  .detail-name { font-weight: 500; }
  .detail-range { color: var(--ink-3); font-size: 13px; }
  .detail-note { color: var(--ink-3); font-size: 13px; width: 100%; }

  .totals { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--s3); margin-bottom: var(--s4); }
  .total-tile {
    display: flex; flex-direction: column; gap: 4px; padding: var(--s4);
    background: var(--panel); border: 1px solid var(--line); border-radius: var(--r3); box-shadow: var(--neu-raised);
  }
  .total-n { font-size: 28px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .total-l { color: var(--ink-3); font-size: 13px; }
  .total-l .dot { margin-right: 6px; }
  .my-row { display: flex; align-items: center; gap: var(--s3); padding: var(--s3) var(--s4); margin-bottom: var(--s2); }
  .my-main { flex: 1; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .my-range em { font-style: normal; color: var(--ink-3); }
  .my-days { color: var(--ink-3); font-size: 13px; }
  .my-note { color: var(--ink-3); font-size: 13px; }
  .my-actions { display: flex; gap: var(--s1); }


  @media (hover: hover) {
    .cal-day:not(.selected):hover { background: var(--raise); }
    button.chip:hover { transform: translateY(-1px); }
    button.chip:active { transform: scale(0.97); }
    .cal-head .icon-btn:first-child:hover ng-icon { transform: translateX(-2px); }
    .cal-head .icon-btn:last-child:hover ng-icon { transform: translateX(2px); }
  }
  @media (max-width: 600px) {
    .out-strip { grid-template-columns: 1fr; }
    .out-cell { min-height: 0; }
    .out-cell + .out-cell { border-left: none; border-top: 1px solid var(--line-soft); }
    .tabs { display: flex; }
    .tabs > button { flex: 1; }
    .legend { gap: var(--s3); }
    .cal-day { min-height: 48px; }
    .totals { gap: var(--s2); }
    .total-tile { padding: var(--s3); }
    .total-n { font-size: 24px; }
    .total-l { font-size: 12px; line-height: 1.35; }
    .total-l .dot { display: none; }
    .my-row { flex-wrap: wrap; padding: var(--s3); }
    .my-actions { width: 100%; justify-content: flex-end; }
  }
`;

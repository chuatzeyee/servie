/** Board page styles: desktop four lanes, tablet two, phone one lane at a time. */
export const BOARD_STYLES = `
  :host { display: block; }
  .filters { display: flex; gap: var(--s2); margin-bottom: var(--s4); }
  .search { flex: 1 1 260px; min-width: 0; }
  .filter-set { display: contents; }
  .filter-set .input { width: auto; flex: 0 1 190px; min-width: 0; }
  .filters-btn, .sheet-head, .show-btn, .filter-scrim, .lane-switch { display: none; }

  .lanes { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--s3); align-items: stretch; }
  /* the columns of a row are as tall as the tallest, and all of a column takes a dropped card */
  .lane { display: flex; flex-direction: column; background: var(--well); border: 1px solid var(--line-soft); border-radius: var(--r3); min-height: 260px; box-shadow: var(--neu-inset); }
  .lane-head { display: flex; justify-content: space-between; align-items: center; padding: var(--s3) var(--s3) var(--s2); }
  .lane-name { font-size: 15px; font-weight: 600; color: var(--ink); }
  .lane[data-status='blocked'] .lane-name { color: var(--danger); }
  .lane[data-status='done'] .lane-name { color: var(--ok); }
  .lane-count { font-size: 13px; color: var(--ink-3); }
  .lane-body { flex: 1 1 auto; display: flex; flex-direction: column; gap: var(--s2); padding: 0 var(--s2) var(--s2); min-height: 120px; }
  .lane-empty {
    color: var(--ink-3); font-size: 14px; text-align: center; padding: var(--s5) var(--s2);
    border: 1px dashed var(--line); border-radius: var(--r2);
  }
  .card-wrap { position: relative; border-radius: var(--r2); }
  /* where a saved task went: an even ring, once */
  .landed::after {
    content: ''; position: absolute; inset: 0; border-radius: inherit; pointer-events: none; opacity: 0;
    box-shadow: 0 0 0 2px var(--duty); animation: landed 900ms var(--ease-out);
  }
  @keyframes landed { from { opacity: 1; } }
  .card-wrap:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
  .lane-skel { padding: 0 var(--s2) var(--s2); }

  @keyframes lane-next { from { opacity: 0; transform: translateX(24px); } }
  @keyframes lane-prev { from { opacity: 0; transform: translateX(-24px); } }

  @media (max-width: 1000px) {
    .lanes { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .filters { flex-wrap: wrap; }
    .search { flex: 1 1 100%; }
    .filter-set .input { flex: 1 1 0; }
  }

  @media (max-width: 600px) {
    .filters { flex-wrap: nowrap; margin-bottom: var(--s3); }
    .search { flex: 1 1 0; }
    .filters-btn { display: inline-flex; flex: none; gap: 6px; }
    .filters-btn .badge {
      font-family: var(--font-mono); font-size: 12px; line-height: 18px; padding: 0 6px; border-radius: 99px;
      background: var(--duty); color: var(--duty-ink);
    }
    /* the three selects live in a bottom sheet on phones */
    .filter-set { display: none; }
    .filter-set.open {
      display: flex; flex-direction: column; gap: var(--s3); position: fixed; z-index: calc(var(--z-sheet, 70) + 1); left: 0; right: 0; bottom: 0;
      padding: var(--s4) var(--s4) calc(var(--s4) + env(safe-area-inset-bottom));
      background: var(--panel); border: 1px solid var(--line-strong); border-bottom: 0; border-radius: 20px 20px 0 0;
      box-shadow: 0 -16px 48px rgba(0, 0, 0, 0.45);
      animation: sheet-up var(--dur-3, 420ms) var(--ease-out, cubic-bezier(0.22, 1, 0.36, 1)) backwards;
    }
    .filter-set.open .input { flex: none; width: 100%; }
    .filter-set.open .sheet-head { display: flex; align-items: center; justify-content: space-between; }
    .sheet-head h2 { font-size: 18px; font-weight: 600; }
    .filter-scrim.open { display: block; position: fixed; inset: 0; z-index: var(--z-sheet, 70); background: rgba(10, 8, 6, 0.6); }
    .show-btn { display: inline-flex; }

    .lane-switch {
      display: flex; position: sticky; top: calc(-1 * var(--s4)); z-index: 5; width: 100%;
      margin: 0 0 var(--s3); box-shadow: 0 6px 12px -6px rgba(0, 0, 0, 0.6);
    }
    .lane-switch > button { flex: 1; flex-direction: column; gap: 0; padding: 4px 2px; line-height: 1.2; font-size: 13px; }
    .lanes { display: block; touch-action: pan-y; }
    .lane { display: none; background: none; border: 0; box-shadow: none; min-height: 40vh; }
    .lane.cur { display: block; }
    .lanes[data-dir='next'] .lane.cur { animation: lane-next 200ms var(--ease-out, ease-out); }
    .lanes[data-dir='prev'] .lane.cur { animation: lane-prev 200ms var(--ease-out, ease-out); }
    .lane-head { display: none; }
    .lane-body { padding: 0; }
  }
  @keyframes sheet-up { from { transform: translateY(100%); } }
`;

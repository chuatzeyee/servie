/** Styles for the Inventory key registry (cards and table views). */
export const KEY_STYLES = `
  :host { display: block; }
  .kt-toolbar { display: flex; align-items: center; gap: var(--s3); margin-bottom: var(--s4); flex-wrap: wrap; }
  .kt-edit-hint { color: var(--ink-3); font-size: 13px; margin-left: auto; }
  .kt-toolbar .seg + .btn { margin-left: auto; }
  .empty { color: var(--ink-3); padding: var(--s5) 0; }

  .key-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--s4); }
  .keycard { padding: 0; display: flex; flex-direction: column; }
  .key-body { padding: var(--s4); display: flex; flex-direction: column; gap: var(--s3); flex: 1; }
  .key-head { display: flex; align-items: center; gap: var(--s2); }
  .key-site { font-weight: 700; font-size: 14px; letter-spacing: 0.02em; flex: 1; }
  .key-label { font-size: 17px; font-weight: 650; line-height: 1.35; margin: 0; }
  .key-bar { display: flex; gap: var(--s2); padding: 0 var(--s4) var(--s4); }
  .key-bar .btn { flex: 1; }
  .key-roundel {
    width: 28px; height: 28px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center;
    background: var(--duty-tint); border: 1px solid var(--duty); color: var(--duty); font-weight: 700; font-size: 12px; flex: none;
  }
  .key-pill {
    border-radius: 999px; padding: 3px 10px; font-size: 12px; font-weight: 600; white-space: nowrap; flex: none;
    color: var(--ok); background: var(--green-tint); border: 1px solid var(--ok);
  }
  .key-pill[data-out='true'] { color: var(--warn); background: var(--amber-tint); border-color: var(--warn); }
  .key-holders { display: flex; flex-direction: column; }
  .key-holder {
    display: flex; align-items: center; gap: var(--s2); font-size: 14px; padding: var(--s1) 0;
    border-top: 1px solid var(--line-soft);
  }
  .kh-name { flex: 1; min-width: 0; }
  .kh-due { font-size: 12px; color: var(--ink-3); }
  .kh-due.over { color: var(--danger); font-weight: 600; }

  .table-wrap { position: relative; overflow-x: auto; -webkit-overflow-scrolling: touch; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  th {
    text-align: left; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.07em;
    color: var(--ink-3); padding: 12px 14px; border-bottom: 1px solid var(--line); white-space: nowrap;
  }
  td { padding: 10px 14px; border-bottom: 1px solid var(--line-soft); vertical-align: middle; transition: background-color var(--dur-1) var(--ease-out); }
  tr:last-child td { border-bottom: none; }
  .num { text-align: center; }
  tr.dirty td { background: var(--duty-tint); }
  .kt-label-cell { font-weight: 500; min-width: 200px; }
  .kt-building { font-size: 12px; border: 1px solid var(--line-strong); border-radius: var(--r1); padding: 3px 8px; color: var(--ink-2); }
  .kt-code-ro { font-size: 13px; color: var(--ink-3); }
  .kt-holders { color: var(--ink-3); font-size: 13px; max-width: 220px; }
  .kt-dim { color: var(--ink-4); }
  .key-table.editing .input { min-height: 40px; padding: 8px 10px; font-size: 14px; }
  .kt-no, .kt-copies { width: 72px; text-align: center; }
  .kt-label { min-width: 200px; }
  .kt-site { width: 112px; }
  .kt-code { width: 104px; }
  .kt-save-cell { min-width: 80px; }
  @media (hover: hover) { .key-table tbody tr:hover td { background: var(--raise); } }
  @media (max-width: 1200px) { .key-grid { grid-template-columns: repeat(2, 1fr); } }
  @media (max-width: 600px) {
    .key-grid { grid-template-columns: 1fr; gap: var(--s3); }
    .kt-toolbar .seg { flex: 1; }
    .kt-toolbar .seg > button { flex: 1; }
  }
  @media (pointer: coarse) { .key-table.editing .input { font-size: 16px; min-height: 44px; } }
`;

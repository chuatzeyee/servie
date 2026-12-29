export const REGISTER_STYLES = `
  form.card { padding: 0; }
  .part { display: grid; gap: var(--s4); margin: 0; padding: var(--s5); border: 0; min-width: 0; }
  .part + .part { border-top: 1px solid var(--line); }
  /* a legend is a heading here, inside the padding rather than on the border */
  legend { float: left; width: 100%; padding: 0; font-size: 18px; font-weight: 700; line-height: 1.3; }
  .fg { display: grid; gap: 6px; }
  .fg label { font-size: 15.5px; font-weight: 600; }
  .address { display: flex; align-items: stretch; min-width: 0; border: 1px solid var(--line-field); border-radius: var(--r2); background: var(--well); overflow: hidden; }
  .address:focus-within { border-color: var(--ring); box-shadow: var(--neu-glow); }
  .address .before { display: flex; align-items: center; padding: 0 2px 0 14px; color: var(--ink-3); font-size: 15px; white-space: nowrap; }
  .address .input { flex: 1; min-width: 0; padding-left: 0; border: 0; background: none; box-shadow: none; }
  .state { min-height: 1.45em; color: var(--ink-3); font-size: 15px; line-height: 1.45; }
  .state.bad { color: var(--danger); }
  .state.good { color: var(--ok); }
  .check { display: flex; align-items: flex-start; gap: 12px; padding: 4px 0; color: var(--ink); font-size: 16px; line-height: 1.5; cursor: pointer; }
  .check input { flex: none; width: 20px; height: 20px; margin: 2px 0 0; }
  .send { justify-items: start; }
  .next.card { margin: 0; padding: 0; list-style: none; overflow: hidden; }
  .next li + li { border-top: 1px solid var(--line); }
  .row { display: grid; gap: 2px; padding: 14px var(--s4); }
  .row .strong { color: var(--duty); font-size: 17px; }
  @media (hover: hover) { .row:hover { background: var(--raise); } }
  @media (max-width: 600px) {
    .part { padding: var(--s4); }
    /* the whole address does not fit beside what is typed */
    .address { display: grid; }
    .address .before { padding: 10px 14px 0; font-size: 13.5px; }
    .address .input { padding: 4px 14px 11px; }
    .send .btn { width: 100%; }
  }
`;

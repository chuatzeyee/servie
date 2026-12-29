/**
 * Shared CSS for the non-Ticket pages, included in each component's `styles`
 * array so every page header, segmented control and pressed state matches.
 * Breakpoints: phone <= 600px, tablet <= 1000px. Keep these small: they count
 * towards each component's 8 KB style budget.
 */

/** Page header: title left, primary action right, same rhythm on every page. */
export const PAGE_HEAD_STYLES = `
  .page-head {
    display: flex; align-items: center; justify-content: space-between; gap: var(--s3);
    min-height: 44px; margin-bottom: var(--s5);
  }
  .page-head h1 { font-size: 28px; font-weight: 650; letter-spacing: -0.025em; line-height: 1.15; margin: 0; }
  .page-head .sub { margin: 4px 0 0; color: var(--ink-3); font-size: 14px; line-height: 1.4; }
  .page-actions { display: flex; align-items: center; gap: var(--s2); flex-shrink: 0; }
  .page-actions .btn { white-space: nowrap; }
  /* inputs and selects that sit in a toolbar row match the 36px button height */
  .input.tool { height: var(--ctl-h, 36px); padding-top: 0; padding-bottom: 0; font-size: 15px; }
  @media (pointer: coarse) { .input.tool { height: 44px; font-size: 16px; } }
  @media (max-width: 600px) {
    .page-head { margin-bottom: var(--s4); }
    .page-head h1 { font-size: var(--t-h1, 24px); }
  }
`;

/** Segmented control / page tabs, the Ticket Analyser recipe: a recessed well, the selected segment the raised key in it. */
export const SEG_STYLES = `
  .seg {
    display: inline-flex; gap: 2px; padding: 2px; max-width: 100%;
    background: var(--well); border: 1px solid var(--line); border-radius: var(--r1); box-shadow: var(--neu-inset);
  }
  .seg > button {
    display: inline-flex; align-items: center; justify-content: center; gap: 6px;
    min-height: 32px; padding: 0 var(--s3); border: 0; border-radius: 6px;
    background: transparent; color: var(--ink-3); font: inherit; font-size: 14px; font-weight: 500;
    white-space: nowrap; cursor: pointer;
    transition: background-color var(--dur-1, 140ms) var(--ease-out, ease-out), color var(--dur-1, 140ms) var(--ease-out, ease-out),
      box-shadow var(--dur-2, 240ms) var(--ease-out, ease-out), transform var(--dur-1, 140ms) var(--ease-out, ease-out);
  }
  .seg > button.on {
    background: var(--raise); color: var(--ink); font-weight: 600; box-shadow: var(--neu-key), 0 0 0 1px var(--line-strong);
  }
  .seg > button:active:not(:disabled) { transform: scale(0.97); }
  .seg > button:disabled { box-shadow: none; }
  .seg > button:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
  .seg .n { font-family: var(--font-mono); font-size: 12px; color: var(--ink-3); font-variant-numeric: tabular-nums; }
  .seg > button.on .n { color: var(--ink-2); }
  @media (hover: hover) { .seg > button:hover { color: var(--ink); } }
  @media (pointer: coarse) { .seg > button { min-height: 44px; } }
`;

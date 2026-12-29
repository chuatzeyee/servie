/** The counting screen. On a phone the last answer and the field are docked over the bottom bar, at the thumb. */
export const COUNT_STYLES = `
  :host { display: block; }
  .back { display: inline-flex; align-items: center; gap: 8px; min-height: 36px; margin: 0 0 var(--s3); padding: 0; border: 0; background: none; color: var(--ink-2); font: inherit; font-size: 14.5px; font-weight: 500; cursor: pointer; }
  .back:focus-visible { outline: 2px solid var(--ring); outline-offset: 4px; border-radius: 4px; }
  .page { display: grid; grid-template-columns: minmax(0, 3fr) minmax(300px, 2fr); gap: var(--s4); align-items: start; }
  .list { overflow: clip; }
  .main { min-width: 0; }

  .head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s3); padding: var(--s4) var(--s5) 0; }
  .head h1 { margin: 0; color: var(--ink); font-size: 22px; font-weight: 650; line-height: 1.25; overflow-wrap: anywhere; }
  .head p { margin: 3px 0 0; color: var(--ink-3); font-size: 14px; }
  .finish { flex: none; }
  .err { margin: var(--s3) var(--s5) 0; padding: var(--s2) var(--s3); border-radius: var(--r2); background: var(--danger-tint); color: var(--danger); font-size: 14px; }

  .far { padding: var(--s5); }
  .count { display: flex; align-items: baseline; gap: var(--s3); margin: 0 0 var(--s3); color: var(--ink-3); font-size: 20px; }
  .count b { color: var(--ink); font-family: var(--font-figure); font-size: clamp(72px, 9vw, 104px); font-weight: var(--w-figure); line-height: 0.95; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; }
  .bar { height: 10px; border-radius: 999px; background: var(--well); box-shadow: var(--neu-inset); overflow: hidden; }
  .bar > span { display: block; height: 100%; border-radius: inherit; background: var(--ok); transition: width var(--dur-3) var(--ease-out); }

  .dock { padding: var(--s4) var(--s5); border-top: 1px solid var(--line-soft); }
  .answer { display: flex; align-items: center; gap: var(--s3); min-height: 64px; margin-bottom: var(--s3); padding: var(--s2) var(--s3); border-radius: var(--r2); background: var(--well); color: var(--ink-3); }
  .answer[data-o='sighted'] { background: var(--green-tint); }
  .answer[data-o='dup'], .answer[data-o='ambiguous'] { background: var(--amber-tint); }
  .answer[data-o='miss'] { background: var(--danger-tint); }
  .mark { flex: none; display: grid; place-items: center; width: 36px; height: 36px; border-radius: 50%; background: var(--panel); animation: said var(--dur-2) var(--ease-key); }
  .said { display: grid; min-width: 0; overflow-wrap: anywhere; color: var(--ink-2); font-size: 14.5px; line-height: 1.4; animation: said var(--dur-2) var(--ease-out); }
  .said b { color: var(--ink); font-size: 16px; font-weight: 600; }
  @keyframes said { from { opacity: 0; transform: translateY(4px); } }
  [data-o='sighted'] :is(.mark, ng-icon) { color: var(--ok); }
  [data-o='dup'] :is(.mark, ng-icon), [data-o='ambiguous'] :is(.mark, ng-icon) { color: var(--warn); }
  [data-o='miss'] :is(.mark, ng-icon) { color: var(--danger); }

  .cands { display: grid; max-height: 40vh; margin-bottom: var(--s3); overflow-y: auto; border-block: 1px solid var(--line); }
  .cands button { display: flex; align-items: center; justify-content: space-between; gap: var(--s3); min-height: 48px; padding: var(--s1) var(--s2); border: 0; background: none; color: var(--ink-3); font: inherit; font-size: 14px; text-align: left; cursor: pointer; }
  .cands button + button { border-top: 1px solid var(--line-soft); }
  .cands b { color: var(--ink); font-size: 15px; }
  .cands .neither { color: var(--ink-2); }
  .cands button:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }

  .hearing { display: flex; align-items: center; gap: var(--s2); margin: 0 0 var(--s2); color: var(--ink-2); font-size: 14px; overflow-wrap: anywhere; }
  .hearing.stopped { color: var(--warn); font-weight: 600; }
  .dot { flex: none; width: 10px; height: 10px; border-radius: 50%; background: var(--danger); animation: blink 1s infinite; }
  @keyframes blink { 50% { opacity: 0.3; } }

  .entry { display: flex; gap: var(--s2); }
  .box { flex: 1 1 auto; display: flex; min-width: 0; border: 1px solid var(--line-field); border-radius: var(--r2); background: var(--well); box-shadow: var(--neu-inset); }
  .box:focus-within { border-color: var(--ring); box-shadow: var(--neu-inset), var(--neu-glow); }
  .box .input { flex: 1 1 auto; min-width: 0; height: 52px; padding: 0 var(--s3); border: 0; background: none; box-shadow: none; font-size: 18px; }
  .tool { flex: none; display: grid; place-items: center; width: 46px; border: 0; border-left: 1px solid var(--line); background: none; color: var(--ink-2); cursor: pointer; }
  .tool:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
  .tool.on { background: var(--danger-tint); color: var(--danger); }
  .entry .btn { flex: none; min-width: 92px; min-height: 54px; border-radius: var(--r2); font-size: 16px; }

  .log { border-top: 1px solid var(--line-soft); padding: var(--s4) var(--s5); }
  .log h2 { margin: 0 0 var(--s1); color: var(--ink-3); font-size: 13.5px; font-weight: 600; }
  .log ul { margin: 0; padding: 0; list-style: none; }
  .log li { display: flex; align-items: flex-start; gap: var(--s3); padding: var(--s2) 0; }
  .log li + li { border-top: 1px solid var(--line-soft); }
  .log ng-icon { flex: none; margin-top: 3px; }
  .log .said { flex: 1 1 auto; font-size: 13.5px; }
  .log .said b { font-size: 14.5px; }
  .log time { flex: none; color: var(--ink-3); font-size: 13px; font-variant-numeric: tabular-nums; }
  .off { margin: 0; padding: var(--s5) var(--s4); color: var(--ink-3); text-align: center; }
  @media (hover: hover) { .back:hover, .tool:hover:not(.on) { color: var(--ink); } .cands button:hover { background: var(--raise); } }

  @media (max-width: 1000px) {
    .page { grid-template-columns: minmax(0, 1fr); }
  }
  @media (max-width: 600px) {
    .back { min-height: 44px; margin: calc(-1 * var(--s2)) 0 0; }
    /* one column of its own order: how far, what went just before, what is missing, and the dock last, so that it can stick */
    .page { display: flex; flex-direction: column; align-items: stretch; gap: var(--s3); }
    .main { display: contents; }
    .head, .far { background: var(--panel); border: 1px solid var(--line); }
    .head { padding: var(--s3) var(--s3) 0; border-bottom: 0; border-radius: var(--r3) var(--r3) 0 0; }
    .head h1 { font-size: 19px; }
    .far { margin-top: calc(-1 * var(--s3)); padding: var(--s3); border-top: 0; border-radius: 0 0 var(--r3) var(--r3); }
    .err { margin: 0; }
    .count { margin-bottom: var(--s2); font-size: 17px; }
    .count b { font-size: 68px; }
    .list { order: 2; flex: none; }
    .log { order: 1; padding: var(--s3); border: 1px solid var(--line); border-radius: var(--r3); background: var(--panel); }
    .log li:nth-child(n + 3) { display: none; }
    .dock { order: 3; position: sticky; bottom: calc(-1 * var(--s5)); z-index: 5; margin: 0 calc(-1 * var(--s3)); padding: var(--s2) var(--s3) var(--s3); border-top: 1px solid var(--line-strong); background: var(--raise); }
    .answer { min-height: 56px; margin-bottom: var(--s2); padding: var(--s1) var(--s2); }
    .entry .btn { min-width: 76px; }
  }
`;

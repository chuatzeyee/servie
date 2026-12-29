/** A row of equal cards to choose one from (`.choices > button.choice`), as Access has for profiles and Lists for lists. */
export const CHOICE_STYLES = `
  .choices { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: var(--s3); margin-bottom: var(--s4); }
  .choice {
    display: flex; flex-direction: column; gap: 2px; position: relative; min-width: 0; padding: var(--s3);
    border: 1px solid var(--line); border-radius: var(--r3); background: var(--panel); box-shadow: var(--neu-raised);
    color: var(--ink-2); font: inherit; text-align: left; cursor: pointer;
    transition: background-color var(--dur-1) var(--ease-out), border-color var(--dur-1) var(--ease-out);
  }
  .choice strong { color: var(--ink); font-size: 15.5px; font-weight: 600; line-height: 1.35; overflow-wrap: anywhere; }
  .choice > ng-icon { position: absolute; right: var(--s2); bottom: var(--s3); color: var(--duty); }
  .choice span { color: var(--ink-3); font-size: 14px; line-height: 1.4; }
  .choice .mark { color: var(--duty); font-weight: 600; }
  .choice.on { border-color: var(--duty); background: linear-gradient(var(--duty-tint), var(--duty-tint)) var(--panel); }
  .choice.on span:not(.mark) { color: var(--ink-2); }
  .choice:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
  @media (hover: hover) { .choice:not(.on):hover { border-color: var(--line-strong); background: var(--raise); } }
  @media (max-width: 720px) { .choices { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s2); } }
`;

/** The heading that stands over such a row, on the page itself. */
export const LEAD_STYLES = `
  .lead { display: flex; align-items: center; justify-content: space-between; gap: var(--s3); margin-bottom: var(--s3); }
  .lead > div { min-width: 0; }
  .lead .btn { flex: none; }
  @media (max-width: 720px) {
    .lead { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--s1) var(--s3); }
    .lead > div { display: contents; }
    .lead .sub { grid-row: 2; grid-column: 1 / -1; margin: 0; }
  }
`;

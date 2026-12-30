/** The card and its rows of the parts that Lists, Settings, setup and Servie's own cards share. */
export const SETTINGS_STYLES = `
  .admin-error {
    color: var(--danger);
    background: var(--danger-tint);
    border-radius: var(--r2);
    padding: var(--s2) var(--s3);
    font-size: 14px;
    margin-bottom: var(--s3);
  }
  .block {
    padding: var(--s4);
    margin-bottom: var(--s4);
  }
  h2 {
    font-size: var(--t-h2, 17px);
    font-weight: 600;
    line-height: 1.3;
    color: var(--ink);
    margin-bottom: var(--s3);
  }
  .field-row {
    display: flex;
    align-items: center;
    gap: var(--s3);
    padding: var(--s2) 0;
    border-bottom: 1px solid var(--line-soft);
    flex-wrap: wrap;
  }
  .field-row:last-child {
    border-bottom: none;
  }
  .field-row label {
    flex: none;
    min-width: 220px;
    font-size: 14.5px;
    color: var(--ink-2);
  }
`;

/** What a section of Settings adds to ADMIN_STYLES (admin-ui.ts): what stands under a control, a quiet button, a switch. */
export const SECTION_STYLES = `
  :host { display: block; }
  h2 { outline: none; }
  .ctl { min-width: 0; }
  .below { margin: 6px 0 0; color: var(--ink-3); font-size: 14px; line-height: 1.45; }
  .bad { margin: 6px 0 0; color: var(--danger); font-size: 14px; line-height: 1.45; }
  .input[aria-invalid='true'] { border-color: var(--danger); }
  .quiet { min-height: 32px; margin: 2px 0 -6px; padding: 0; border: 0; background: none; color: var(--duty); font: inherit; font-size: 14px; font-weight: 500; text-align: left; cursor: pointer; }
  @media (hover: hover) { .quiet:hover { text-decoration: underline; text-underline-offset: 3px; } }
  .quiet:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; border-radius: 4px; }
  .sw { position: relative; flex: none; appearance: none; width: 44px; height: 26px; margin: 0; border: 1px solid var(--line-field, var(--line-strong)); border-radius: 999px; background: var(--well); cursor: pointer; transition: background-color var(--dur-1) var(--ease-out); }
  .sw::after { content: ''; position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: var(--ink-3); transition: transform var(--dur-2) var(--ease-key), background-color var(--dur-1); }
  .sw:checked { border-color: var(--duty-fill); background: var(--duty-fill); }
  .sw:checked::after { background: var(--duty-fill-ink); transform: translateX(18px); }
  .sw:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
  .sw:disabled { opacity: 0.55; cursor: default; }
  @media (pointer: coarse) { .quiet { min-height: 44px; } }
`;

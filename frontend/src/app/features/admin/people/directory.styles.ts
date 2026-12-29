/** The rows of the People tab. They follow the width of the list, not of the window: beside the sidebar a tablet has little. */
export const DIRECTORY_STYLES = `
  .stats { grid-template-columns: repeat(4, minmax(0, 1fr)); margin-bottom: var(--s4); }
  .stats > div { padding-block: var(--s2); }
  .stats b { min-height: 1.15em; font-size: 24px; }
  .find { position: relative; flex: 1 1 200px; min-width: 0; }
  .find ng-icon { position: absolute; left: 12px; top: 50%; margin-top: -8px; color: var(--ink-3); pointer-events: none; }
  .bar .find .input { width: 100%; padding-left: 36px; padding-right: 10px; }
  .filters { display: flex; gap: var(--s2); }
  .filters .input { max-width: 156px; padding-left: 12px; padding-right: 32px; text-overflow: ellipsis; }
  .filters .on { border-color: var(--duty); color: var(--duty); }
  .filters option { color: var(--ink); background: var(--raise); }
  .filters-btn { display: none; }
  .load { display: flex; align-items: center; justify-content: space-between; gap: var(--s3); margin-top: 0; }
  .result { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s3); margin: 0 var(--s4) var(--s3); padding: var(--s2) var(--s2) var(--s2) var(--s3); border: 1px solid var(--line-strong); border-radius: var(--r2); color: var(--ink); font-size: 14.5px; line-height: 1.5; }
  .result.bad { border-color: var(--danger); }
  .result p { margin: 5px 0; }

  .people { container-type: inline-size; }
  .head, .row { display: grid; grid-template-columns: 18px 38px minmax(0, 1.5fr) minmax(0, 1fr) 150px var(--ctl-h); align-items: center; gap: var(--s3); }
  .head { min-height: 40px; padding: 0 var(--s4); border-top: 1px solid var(--line-soft); color: var(--ink-3); font-size: 13.5px; }
  .head .count { grid-column: 2 / 4; }
  .head .wide { padding-left: 11px; }
  .head .wide:last-child { padding-left: 15px; }
  .clear { min-height: 32px; margin-left: 4px; padding: 0 6px; border: 0; background: none; color: var(--duty); font: inherit; font-weight: 550; cursor: pointer; }
  input[type='checkbox'] { width: 17px; height: 17px; margin: 0; cursor: pointer; }
  .tick { display: grid; }
  .row-lead { background: var(--raise); color: var(--ink-2); box-shadow: inset 0 0 0 1px var(--line); }
  .off .row-lead { background: none; color: var(--ink-3); }
  .off .who { color: var(--ink-2); }
  .row.picked { background: var(--duty-tint); }
  .row-name { display: flex; align-items: center; flex-wrap: wrap; gap: 2px 8px; }
  .who { min-width: 0; padding: 0; border: 0; border-radius: 4px; background: none; color: inherit; font: inherit; text-align: left; overflow-wrap: anywhere; cursor: pointer; }
  .tag { padding: 1px 8px; border: 1px solid var(--line-strong); border-radius: 99px; color: var(--ink-3); font-size: 12.5px; font-weight: 500; white-space: nowrap; }
  .mail { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .job { min-width: 0; }
  .job .row-sub { display: block; padding-left: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .row .quiet { width: 100%; height: 34px; padding-left: 10px; padding-right: 30px; border-color: transparent; background-color: transparent; box-shadow: none; text-overflow: ellipsis; }
  .row .job .quiet { height: 28px; }
  .row .profile-sel { border-color: var(--line-strong); border-radius: 99px; padding-left: 14px; }
  .quiet option { color: var(--ink); background: var(--raise); }
  .quiet.none { color: var(--ink-3); }
  .row .quiet:focus { border-color: var(--ring); box-shadow: var(--neu-glow); }
  .fixed { padding-left: 15px; color: var(--ink-3); font-size: 14.5px; }
  .narrow { display: none; }
  .row .skeleton { grid-column: 1 / -1; height: 38px; }
  .savebar { color: var(--ink); font-size: 14.5px; font-weight: 600; }
  @media (hover: hover) {
    .row:hover { background: var(--line-soft); }
    .row.picked:hover { background: var(--duty-tint); }
    .who:hover { text-decoration: underline; text-underline-offset: 3px; }
    .row .quiet:hover { border-color: var(--line-field); }
  }
  @media (pointer: coarse) { .row .job .quiet { height: 44px; } .clear { min-height: 44px; } }

  /* a phone, or a narrow list: two lines, the whole row opens the person, and the boxes come once somebody is selected */
  @container (max-width: 620px) {
    .head, .row { grid-template-columns: 38px minmax(0, 1fr) auto; }
    .choosing .head, .choosing .row { grid-template-columns: 24px 38px minmax(0, 1fr) auto; }
    .head > input, .tick, .wide { display: none; }
    .choosing .head > input { display: block; }
    .choosing .tick { display: grid; }
    .head .count { grid-column: 1 / -1; }
    .choosing .head .count { grid-column: 2 / -1; }
    .narrow { display: inline; }
    .row { position: relative; }
    .row-name { flex-wrap: nowrap; }
    .who { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .own { display: none; }
    .who::after { content: ''; position: absolute; inset: 0; }
    .tick, app-row-menu { position: relative; z-index: 1; }
    .tick input { width: 22px; height: 22px; }
    .tick::after { content: ''; position: absolute; inset: -12px; }
  }
  @media (max-width: 720px) {
    .head { padding: 0 var(--s3); }
    .row { padding-right: 4px; }
    .result { margin-inline: var(--s3); }
    .stats { margin-bottom: var(--s3); }
    .stats > div { padding: var(--s2) var(--s3); }
    .filters-btn { display: inline-flex; }
    .filters { display: none; flex: 1 0 100%; }
    .filters.shown { display: grid; gap: var(--s2); }
    .bar .filters .input { width: 100%; max-width: none; }
    .add { flex: 1 0 100%; }
    /* the page keeps the height of the bottom bar free by itself */
    .savebar { bottom: calc(-1 * var(--s4)); gap: var(--s1); margin: var(--s2); padding: var(--s1) var(--s1) var(--s1) var(--s3); }
    .savebar .row-acts { gap: 4px; }
    .savebar .word { display: none; }
    .savebar .btn { padding-inline: 12px; }
  }
  @media (max-width: 600px) {
    .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .stats > div { display: flex; align-items: baseline; gap: 8px; }
    .stats b { font-size: 20px; }
    .stats > div:nth-child(3) { border-left: 0; }
    .stats > div:nth-child(n + 3) { border-top: 1px solid var(--line-soft); }
  }
`;

/**
 * The look every Admin tab shares, so that people, access, settings and history read as one place.
 *
 *   section.card.panel
 *     header.panel-head > div > h2 + p.sub            and .panel-acts on the right
 *     div.bar                                         search and filters, one height, wrapping as whole controls
 *     ul.rows > li.row                                avatar or icon (.row-lead), .row-main (.row-name, .row-sub), .row-acts
 *     div.field > label.field-l (+ span.help) + control   two columns on a desk, stacked on a phone
 *     div.empty > icon + strong + p + button          what is missing and how to begin
 *   div.stats > div > b + span                        a strip of figures
 *   div.savebar                                       stays in sight while something is not saved
 *
 * Counts towards each component's style budget: keep it small.
 */
export const ADMIN_STYLES = `
  .panel { padding: 0; margin-bottom: var(--s4); overflow: clip; }
  .panel-head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s3) var(--s4); flex-wrap: wrap; padding: var(--s4) var(--s4) var(--s3); }
  .panel-head > div:first-child { min-width: 0; flex: 1 1 260px; }
  h2 { margin: 0; color: var(--ink); font-size: var(--t-h2, 17px); font-weight: 600; line-height: 1.3; }
  .sub, .help { margin: 3px 0 0; color: var(--ink-3); font-size: 14px; line-height: 1.45; text-wrap: pretty; }
  .panel-acts { display: flex; align-items: center; gap: var(--s2); flex-wrap: wrap; }
  .panel-body { padding: 0 var(--s4) var(--s4); }
  .bar { display: flex; align-items: center; gap: var(--s2); flex-wrap: wrap; padding: 0 var(--s4) var(--s3); }
  .bar .input, .row .input { width: auto; height: var(--ctl-h, 36px); padding-block: 0; font-size: 14.5px; }
  .bar .grow { flex: 1 1 200px; min-width: 0; }
  .rows { margin: 0; padding: 0; list-style: none; border-top: 1px solid var(--line-soft); }
  .row { display: flex; align-items: center; gap: var(--s3); min-height: 64px; padding: var(--s2) var(--s4); border-bottom: 1px solid var(--line-soft); }
  .rows > .row:last-child { border-bottom: 0; }
  .row-lead { flex: none; display: grid; place-items: center; width: 38px; height: 38px; border-radius: 50%; background: var(--duty-tint); color: var(--duty); font-size: 13px; font-weight: 600; }
  .row-main { flex: 1 1 auto; min-width: 0; }
  .row-name { color: var(--ink); font-size: 15px; font-weight: 600; line-height: 1.35; overflow-wrap: anywhere; }
  .row-sub { color: var(--ink-3); font-size: 13.5px; line-height: 1.4; overflow-wrap: anywhere; }
  .row-acts { flex: none; display: flex; align-items: center; gap: var(--s2); }
  .field { display: grid; grid-template-columns: minmax(180px, 5fr) minmax(0, 7fr); align-items: center; gap: var(--s2) var(--s5); padding: var(--s3) var(--s4); border-top: 1px solid var(--line-soft); }
  .field-l { color: var(--ink); font-size: 14.5px; font-weight: 550; line-height: 1.4; }
  .field-l .help { display: block; font-weight: 400; }
  .field .input { height: 40px; padding-block: 0; font-size: 15px; }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); border-block: 1px solid var(--line-soft); }
  .stats > div { padding: var(--s3) var(--s4); }
  .stats > div + div { border-left: 1px solid var(--line-soft); }
  .stats b { display: block; color: var(--ink); font-family: var(--font-figure); font-size: 28px; font-weight: var(--w-figure); line-height: 1.15; font-variant-numeric: tabular-nums; }
  .stats span { color: var(--ink-3); font-size: 13.5px; }
  .empty { display: grid; justify-items: center; gap: 4px; padding: var(--s6) var(--s4); border-top: 1px solid var(--line-soft); text-align: center; }
  .empty ng-icon { margin-bottom: 6px; color: var(--ink-3); }
  .empty strong { color: var(--ink); font-size: 15.5px; font-weight: 600; }
  .empty p { margin: 0 0 var(--s2); max-width: 44ch; color: var(--ink-3); font-size: 14.5px; line-height: 1.5; }
  .savebar { position: sticky; bottom: var(--s3); z-index: 5; display: flex; align-items: center; justify-content: space-between; gap: var(--s3); margin: var(--s3); padding: var(--s2) var(--s2) var(--s2) var(--s4); border: 1px solid var(--line-strong); border-radius: var(--r3); background: var(--raise); box-shadow: 0 10px 28px -14px rgba(0, 0, 0, 0.5); }
  .admin-error { margin: 0 var(--s4) var(--s3); padding: var(--s2) var(--s3); border-radius: var(--r2); background: var(--danger-tint); color: var(--danger); font-size: 14px; }
  @media (max-width: 720px) {
    .panel-head { padding: var(--s3) var(--s3) var(--s2); }
    .bar { padding: 0 var(--s3) var(--s3); }
    .panel-body { padding: 0 var(--s3) var(--s3); }
    .row { padding: var(--s3); }
    .field { grid-template-columns: minmax(0, 1fr); padding: var(--s3); }
    .admin-error { margin-inline: var(--s3); }
    .savebar { bottom: var(--s2); }
  }
  @media (pointer: coarse) { .bar .input, .row .input, .field .input { height: 44px; font-size: 16px; } }
`;

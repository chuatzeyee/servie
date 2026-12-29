/**
 * Desktop sidebar folded to an icon rail (shell.component.ts adds .collapsed to .frame; the choice
 * lives in nav-collapse.ts). Above 1000px only: the tablet and phone top bar never sees any of it.
 *
 * The rail is 75px so its centre line (x 37) is exactly where the nav icons already sit: icons never
 * move, the width animates, labels fade and clip, the bell rides the right edge into the centre.
 * The account menu restyles itself on the rail ([rail] input); the bell panel follows --side-w.
 * Rail tooltips are fixed, centred on the --tip-y that rail-tips.ts keeps on each link.
 * Reduced motion needs nothing here: styles/_reduced-motion.scss settles every transition at once.
 */
export const SHELL_RAIL_STYLES = `
  .rail-toggle { display: none; }

  @media (min-width: 1001px) {
    .frame {
      --side-w: 280px; --rail-w: 75px;
      grid-template-columns: var(--side-w) minmax(0, 1fr);
      transition: grid-template-columns var(--dur-2) var(--ease-out);
    }
    .frame.collapsed { --side-w: var(--rail-w); }
    .brand-mark { min-width: 0; overflow: hidden; white-space: nowrap; }
    app-notification-bell { flex-shrink: 0; margin-left: auto; }

    /* the handle sits on the sidebar's edge and travels with it */
    .rail-toggle {
      position: absolute; z-index: var(--z-rail); top: 24px; left: calc(var(--side-w) - 14px);
      display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0;
      border: 1px solid var(--line-strong); border-radius: 50%; background: var(--panel); color: var(--ink-3); cursor: pointer;
      box-shadow: var(--neu-key);
      transition: left var(--dur-2) var(--ease-out), color var(--dur-1) var(--ease-out), border-color var(--dur-1) var(--ease-out),
        background-color var(--dur-1) var(--ease-out), box-shadow var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .rail-toggle ng-icon { transition: transform var(--dur-2) var(--ease-key); }
    /* a larger hit area, but not over the bell and its badge just left of the handle */
    .rail-toggle::before { content: ''; position: absolute; inset: -8px -8px -8px -2px; }
    .rail-toggle:active { transform: scale(0.94); box-shadow: var(--neu-pressed); }

    .side-nav a { overflow: hidden; white-space: nowrap; }
    .side-nav a ng-icon { flex-shrink: 0; }
    .label { transition: opacity var(--dur-2) var(--ease-out); }
    .nav-group {
      position: relative; height: calc(var(--s4) + var(--s1) + 1.6em); overflow: hidden; white-space: nowrap;
      transition: height var(--dur-2) var(--ease-out), padding var(--dur-2) var(--ease-out),
        color var(--dur-1) var(--ease-out), visibility var(--dur-1);
    }
    /* on the rail a group label becomes a short hairline */
    .nav-group::before {
      content: ''; position: absolute; top: 8px; left: var(--s3); right: var(--s3); visibility: visible;
      border-top: 1px solid var(--line); opacity: 0; transition: opacity var(--dur-2) var(--ease-out);
    }

    /* tooltips: fixed on the rail items so the scrolling nav cannot clip them */
    .collapsed .side-nav a::after, .rail-toggle::after {
      content: attr(aria-label); display: none; z-index: var(--z-popover); padding: 5px 10px;
      white-space: nowrap; pointer-events: none; color: var(--ink); font: 500 13px/1.4 var(--font-ui);
      background: var(--raise); border: 1px solid var(--line-strong); border-radius: var(--r1);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35); animation: enter-fade var(--dur-1) var(--ease-out) backwards;
    }
    .collapsed .side-nav a::after { position: fixed; left: calc(var(--rail-w) + var(--s1)); top: var(--tip-y); transform: translateY(-50%); }
    .rail-toggle::after { position: absolute; left: calc(100% + var(--s2)); top: 50%; transform: translateY(-50%); }
    .collapsed .side-nav a:focus-visible::after, .rail-toggle:focus-visible::after { display: block; }

    .collapsed {
      /* the app's 10px scrollbar (styles/_surfaces.scss) in a gutter kept in the right padding, so a
         scrolling rail shows its thumb without narrowing the links or moving the icons */
      .side-nav { padding-right: calc(var(--s3) - 10px); scrollbar-width: auto; scrollbar-gutter: stable; }
      .brand { padding: 0 5px 0 0; }
      .brand-mark { display: none; }
      .label { opacity: 0; transition-duration: var(--dur-1); }
      .nav-group { height: 17px; padding-block: 0; color: transparent; visibility: hidden; }
      .nav-group::before { opacity: 1; }
    }
    /* browsers without that scrollbar (Firefox): a thin one, the links narrowing only while it shows */
    @supports not selector(::-webkit-scrollbar) {
      .collapsed .side-nav { padding-right: var(--s3); scrollbar-width: thin; scrollbar-gutter: auto; }
    }
  }

  @media (min-width: 1001px) and (hover: hover) {
    .collapsed .side-nav a:hover::after, .rail-toggle:hover::after { display: block; }
    .rail-toggle:hover { color: var(--ink); border-color: var(--ring); background: var(--raise); transform: translateY(-1px); }
    .rail-toggle:active { transform: scale(0.94); }
    /* the chevron leans the way the sidebar will move */
    .rail-toggle[aria-expanded='true']:hover ng-icon { transform: translateX(-2px); }
    .rail-toggle[aria-expanded='false']:hover ng-icon { transform: translateX(2px); }
  }
`;

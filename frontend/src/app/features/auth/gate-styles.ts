/**
 * Shared look for the signed-out pages (sign in, request an account, public IT
 * request): one centred card, one brand mark, label and input grouped together.
 */
export const GATE_STYLES = `
  /* the organisation's banner, when there is one, then the card centred in the rest */
  :host { display: flex; flex-direction: column; min-height: 100vh; min-height: 100dvh; }
  .gate {
    flex: 1; display: flex; align-items: center; justify-content: center;
    padding: var(--s4) var(--s3) calc(var(--s4) + env(safe-area-inset-bottom)); background: var(--paper);
  }
  .gate-card { width: min(400px, 100%); padding: var(--s6); }
  .gate-card.wide { width: min(480px, 100%); }
  .gate-head { margin-bottom: var(--s5); }
  h1 { font-size: 21px; font-weight: 650; margin-top: var(--s2); }
  .gate-head p { margin: 6px 0 0; color: var(--ink-3); font-size: 14px; line-height: 1.5; }
  form { display: flex; flex-direction: column; gap: 18px; }
  .fg { display: grid; gap: 6px; }
  .fg .field { margin: 0; }
  .fg { animation: gate-rise var(--dur-3, 420ms) var(--ease-out, ease-out) both; animation-delay: calc(var(--i, 0) * 60ms + 80ms); }
  .wide-btn { justify-content: center; width: 100%; margin-top: var(--s1); }
  .error { color: var(--danger); background: var(--danger-tint); border-radius: var(--r2); padding: var(--s2) var(--s3); font-size: 14px; }
  .gate-alt { margin: var(--s4) 0 0; font-size: 14px; color: var(--ink-3); }
  /* keep the link visually subtle but give it a >=44px hit area */
  .gate-alt a { display: inline-block; padding: 14px 8px; margin: -14px -8px; background: none; text-decoration: underline; text-underline-offset: 3px; }
  .done p { color: var(--ink-2); margin: var(--s3) 0 var(--s4); line-height: 1.6; }
  @keyframes gate-rise { from { opacity: 0; transform: translateY(8px); } }
  @media (prefers-reduced-motion: reduce) { .fg { animation: none; } }
  @media (max-width: 480px) {
    .gate { padding-left: var(--s2); padding-right: var(--s2); }
    .gate-card, .gate-card.wide { width: 100%; padding: var(--s5) var(--s4); }
  }
`;

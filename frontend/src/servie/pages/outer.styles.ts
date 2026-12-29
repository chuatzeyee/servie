/** The pages outside an organisation: a bordered card in a calm column, labels in sentences. */
export const OUTER_STYLES = `
  h1 { margin: 0; font-size: 27px; font-weight: 700; line-height: 1.2; text-wrap: balance; }
  h2 { margin: 0; font-size: 18px; font-weight: 700; line-height: 1.3; }
  p { margin: 0; max-width: 62ch; color: var(--ink-2); font-size: 16px; line-height: 1.55; text-wrap: pretty; }
  .card { padding: var(--s5); }
  .card:hover { border-color: var(--line); }
  .stack { display: grid; gap: var(--s3); justify-items: start; }
  .acts { display: flex; flex-wrap: wrap; gap: var(--s2); }
  .strong { color: var(--ink); font-weight: 600; overflow-wrap: anywhere; }
  .quiet { color: var(--ink-3); font-size: 14.5px; }
  .problem { padding: var(--s2) var(--s3); border: 1px solid color-mix(in srgb, var(--danger) 35%, transparent); border-radius: var(--r2);
    background: var(--danger-tint); color: var(--danger); font-size: 15px; line-height: 1.45; }
  @media (max-width: 600px) {
    .card { padding: var(--s4); }
    .acts { width: 100%; }
    .acts > * { flex: 1 1 100%; }
  }
`;

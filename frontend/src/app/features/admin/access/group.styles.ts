/** The headings between groups of modules, and text for screen readers alone. */
export const GROUP_STYLES = `
  section > h3 { margin: 0; padding: var(--s3) var(--s4) var(--s2); border-top: 1px solid var(--line); background: color-mix(in srgb, var(--well) 45%, transparent); color: var(--ink-2); font-size: 14px; font-weight: 600; line-height: 1.4; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  @media (max-width: 720px) { section > h3 { padding-inline: var(--s3); } }
`;

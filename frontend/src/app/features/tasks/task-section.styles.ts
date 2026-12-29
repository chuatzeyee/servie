/**
 * Section recipe shared by the task drawer and its section components
 * (people, plan, links, discussion): a titled column with even gaps.
 */
export const TASK_SECTION_STYLES = `
  :host { display: block; }
  .sect { display: flex; flex-direction: column; gap: var(--s4); }
  .sect-title {
    font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.12em; color: var(--ink-3);
    padding-bottom: var(--s2); border-bottom: 1px solid var(--line-soft);
  }
  .empty-note { color: var(--ink-3); font-size: 14px; margin: 0; }
  .rm { color: var(--ink-3); }
  .add { align-self: flex-start; color: var(--duty); }
  @media (hover: hover) { .rm:hover { color: var(--danger); } }
`;

/* What the browser keeps in its top layer opens and closes softly with its own enter and leave. While it leaves it takes no
   press. Without allow-discrete it is there and gone at once. A key press makes all of it instant (styles/_motion.scss). */

/** For a popover `.menu`; whoever places it sets transform-origin and --pop-dy. */
export const MENU_MOTION = `
  .menu {
    opacity: 0; transform: translateY(var(--pop-dy, -4px)) scale(0.98); transform-origin: top right; pointer-events: none;
    transition: opacity var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out), overlay var(--dur-1) allow-discrete, display var(--dur-1) allow-discrete;
  }
  .menu:popover-open { opacity: 1; transform: none; pointer-events: auto; }
  @starting-style { .menu:popover-open { opacity: 0; transform: translateY(var(--pop-dy, -4px)) scale(0.98); } }
`;

/** For a modal dialog. --away is where it comes from and goes to, --away-o how much of it is seen there. */
export const DIALOG_MOTION = `
  dialog, dialog::backdrop {
    --time: var(--dur-1); opacity: var(--away-o, 0); pointer-events: none;
    transition: opacity var(--time) var(--ease-out), transform var(--time) var(--ease-out), overlay var(--time) allow-discrete, display var(--time) allow-discrete;
  }
  dialog { transform: var(--away, translateY(8px) scale(0.98)); }
  dialog::backdrop { opacity: 0; }
  dialog[open], dialog[open]::backdrop { --time: var(--dur-2); opacity: 1; pointer-events: auto; }
  dialog[open] { transform: none; }
  @starting-style {
    dialog[open] { opacity: var(--away-o, 0); transform: var(--away, translateY(8px) scale(0.98)); }
    dialog[open]::backdrop { opacity: 0; }
  }
`;

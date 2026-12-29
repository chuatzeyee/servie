// Clipboard helpers for the Reports view. Each resolves to whether the copy happened.

type TextField = HTMLInputElement | HTMLTextAreaElement;

/** Select the field's text and run the legacy copy command (works without the async clipboard). */
function legacyCopy(field: TextField): boolean {
  field.focus();
  field.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  }
}

/** Copy `text`; if the async clipboard is missing or refuses, select `field` and copy from it. */
export async function copyText(text: string, field: TextField): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) return legacyCopy(field);
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return legacyCopy(field);
  }
}

/** Copy a PNG as an image (ClipboardItem). False where the browser or context does not allow it. */
export async function copyImage(png: Blob): Promise<boolean> {
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) return false;
  try {
    const image = png.type === 'image/png' ? png : new Blob([png], { type: 'image/png' });
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })]);
    return true;
  } catch {
    return false;
  }
}

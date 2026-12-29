import { ComponentFixture } from '@angular/core/testing';

/** Draws, waits for what was asked and for the events a popover or a dialog sends a moment later, and draws again. */
export async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  for (let i = 0; i < 2; i++) {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  fixture.detectChanges();
}

/** Opens the menu whose button has this name and presses one of its entries. */
export async function choose(fixture: ComponentFixture<unknown>, menu: string, entry: string): Promise<void> {
  const el = fixture.nativeElement as HTMLElement;
  el.querySelector<HTMLButtonElement>(`app-more-menu button[aria-label="${menu}"]`)!.click();
  await settle(fixture);
  Array.from(el.querySelectorAll<HTMLButtonElement>('[role=menuitem]')).find((b) => b.textContent!.trim() === entry)!.click();
  await settle(fixture);
}

/** Answers the open dialog, with a name where it asks for one. */
export async function answer(fixture: ComponentFixture<unknown>, name?: string): Promise<void> {
  const dialog = (fixture.nativeElement as HTMLElement).querySelector('dialog[open]')!;
  if (name !== undefined) {
    const input = dialog.querySelector('input')!;
    input.value = name;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }
  dialog.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
  await settle(fixture);
}

export function pickOption(select: HTMLSelectElement, value: string): void {
  select.value = value;
  select.dispatchEvent(new Event('change'));
}

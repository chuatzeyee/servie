import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FacetRow } from '../models';
import { FacetComboboxComponent } from './facet-combobox.component';

@Component({
  standalone: true,
  imports: [FacetComboboxComponent],
  template: `<app-facet-combobox label="Topic" [options]="options" [value]="value()" (pick)="picked.push($event)"
    (cleared)="clears = clears + 1" />`,
})
class HostComponent {
  readonly options: FacetRow[] = [
    { label: 'Printer Issue', count: 1234 },
    { label: 'Email Issue', count: 40 },
    { label: 'Printer Toner', count: 3 },
  ];
  readonly value = signal('');
  readonly picked: string[] = [];
  clears = 0;
}

describe('FacetComboboxComponent', () => {
  let fixture: ComponentFixture<HostComponent>;
  let el: HTMLElement;

  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  /** The popover stays mounted for its short exit animation. */
  async function afterExit(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 260));
    await settle();
  }

  function key(target: Element, k: string): void {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  }

  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [HostComponent] });
    fixture = TestBed.createComponent(HostComponent);
    el = fixture.nativeElement as HTMLElement;
    document.body.appendChild(el);
    await settle();
  });

  afterEach(() => el.remove());

  it('opens a combobox with every value and its count', async () => {
    el.querySelector<HTMLButtonElement>('.trigger')!.click();
    await settle();
    const input = el.querySelector<HTMLInputElement>('input[role=combobox]')!;
    expect(document.activeElement).toBe(input);
    const options = Array.from(el.querySelectorAll('[role=option]')).map((o) => o.textContent!.trim());
    expect(options).toEqual(['Printer Issue1,234', 'Email Issue40', 'Printer Toner3']);
    expect(input.getAttribute('aria-activedescendant')).toBe(el.querySelector('[role=option]')!.id);
  });

  it('filters as you type and picks the active option with Enter', async () => {
    el.querySelector<HTMLButtonElement>('.trigger')!.click();
    await settle();
    const input = el.querySelector<HTMLInputElement>('input[role=combobox]')!;
    input.value = 'print';
    input.dispatchEvent(new Event('input'));
    await settle();
    expect(el.querySelectorAll('[role=option]').length).toBe(2);
    key(input, 'ArrowDown');
    await settle();
    key(input, 'Enter');
    await afterExit();
    expect(fixture.componentInstance.picked).toEqual(['Printer Toner']);
    expect(el.querySelector('[role=listbox]')).toBeNull();
    expect(document.activeElement).toBe(el.querySelector('.trigger'));
  });

  it('closes on Escape without picking', async () => {
    el.querySelector<HTMLButtonElement>('.trigger')!.click();
    await settle();
    key(el.querySelector('input[role=combobox]')!, 'Escape');
    await afterExit();
    expect(el.querySelector('[role=listbox]')).toBeNull();
    expect(fixture.componentInstance.picked).toEqual([]);
  });

  it('shows the active value with a remove button', async () => {
    fixture.componentInstance.value.set('Email Issue');
    await settle();
    expect(el.querySelector('.trigger')!.textContent).toContain('Email Issue');
    const remove = el.querySelector<HTMLButtonElement>('button.clear')!;
    expect(remove.getAttribute('aria-label')).toBe('Remove Topic filter: Email Issue');
    remove.click();
    expect(fixture.componentInstance.clears).toBe(1);
  });
});

import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DrawerComponent } from './drawer.component';

@Component({
  standalone: true,
  imports: [DrawerComponent],
  template: `
    <button id="trigger" (click)="open.set(true)">Open</button>
    <tk-drawer [open]="open()" title="Ticket INC0012345" (closed)="onClosed()">
      <a href="#" id="inside">Inside</a>
    </tk-drawer>
  `,
})
class HostComponent {
  readonly open = signal(false);
  closes = 0;
  onClosed(): void {
    this.closes++;
    this.open.set(false);
  }
}

describe('DrawerComponent', () => {
  let fixture: ComponentFixture<HostComponent>;
  let el: HTMLElement;

  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [HostComponent] });
    fixture = TestBed.createComponent(HostComponent);
    el = fixture.nativeElement as HTMLElement;
    await settle();
  });

  it('renders nothing while closed', () => {
    expect(el.querySelector('[role="dialog"]')).toBeNull();
  });

  it('opens as a labelled modal dialog and moves focus into it', async () => {
    const trigger = el.querySelector('#trigger') as HTMLButtonElement;
    trigger.focus();
    trigger.click();
    await settle();
    const dialog = el.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(dialog.getAttribute('aria-labelledby') ?? '')?.textContent).toContain('Ticket INC0012345');
    expect(dialog.contains(document.activeElement)).toBeTrue();
    expect(el.querySelector('tk-drawer')?.hasAttribute('title')).toBeFalse();
  });

  it('closes on Escape and returns focus to the trigger', async () => {
    const trigger = el.querySelector('#trigger') as HTMLButtonElement;
    trigger.focus();
    trigger.click();
    await settle();
    const dialog = el.querySelector('[role="dialog"]') as HTMLElement;
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(fixture.componentInstance.closes).toBe(1);
    expect(el.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes from the close button and the scrim', async () => {
    fixture.componentInstance.open.set(true);
    await settle();
    (el.querySelector('button.close') as HTMLButtonElement).click();
    expect(fixture.componentInstance.closes).toBe(1);
    fixture.componentInstance.open.set(true);
    await settle();
    (el.querySelector('.scrim') as HTMLElement).click();
    expect(fixture.componentInstance.closes).toBe(2);
  });
});

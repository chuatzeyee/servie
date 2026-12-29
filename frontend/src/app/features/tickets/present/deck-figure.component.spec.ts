import { ApplicationRef, Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DeckFigureComponent } from './deck-figure.component';

@Component({
  standalone: true,
  imports: [DeckFigureComponent],
  template: `<div [class.proportional-digits]="proportional()"><app-deck-figure [value]="value()" /></div>`,
})
class HostComponent {
  readonly proportional = signal(true);
  readonly value = signal('5,422');
}

function render(proportional: boolean) {
  TestBed.configureTestingModule({ imports: [HostComponent] });
  const fixture = TestBed.createComponent(HostComponent);
  fixture.componentInstance.proportional.set(proportional);
  rendered(fixture);
  return fixture;
}

/** Bindings, effects, then the after-render hook that writes the figure. */
function rendered(fixture: ComponentFixture<HostComponent>): void {
  fixture.detectChanges();
  TestBed.flushEffects();
  TestBed.inject(ApplicationRef).tick();
}

const digits = (el: HTMLElement) => Array.from(el.querySelectorAll('.d')).map((d) => `${d.textContent}${d.classList.contains('roll') ? '^' : d.classList.contains('tick') ? '*' : ''}`);

describe('DeckFigureComponent', () => {
  it('rolls each digit in from its own mask on the Nordic look, separators left still', () => {
    const fixture = render(true);
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelectorAll('.dm').length).toBe(4);
    expect(el.querySelector('.sep')?.textContent).toBe(',');
    expect(digits(el)).toEqual(['5^', '4^', '2^', '2^']);
    expect(el.querySelector('.visually-hidden')?.textContent).toBe('5,422');
  });

  it('rolls only the digits that changed when the figure updates', () => {
    const fixture = render(true);
    fixture.componentInstance.value.set('5,431');
    rendered(fixture);
    expect(digits(fixture.nativeElement)).toEqual(['5', '4', '3*', '1*']);
  });

  it('counts up as plain text on any other look', () => {
    const fixture = render(false);
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.dm')).toBeNull();
    expect(el.querySelector('.out')?.textContent).toMatch(/^[\d,]+$/);
  });
});

import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { EmptyStateComponent } from './empty-state.component';

@Component({
  standalone: true,
  imports: [EmptyStateComponent],
  template: `<tk-empty-state title="No tickets" text="Nothing between 21 and 27 Sep."><button>Jump</button></tk-empty-state>`,
})
class HostComponent {}

describe('EmptyStateComponent', () => {
  it('renders title, text and projected actions without a host tooltip', () => {
    TestBed.configureTestingModule({ imports: [HostComponent] });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h3')?.textContent?.trim()).toBe('No tickets');
    expect(el.querySelector('p')?.textContent?.trim()).toBe('Nothing between 21 and 27 Sep.');
    expect(el.querySelector('.actions button')?.textContent).toBe('Jump');
    expect(el.querySelector('tk-empty-state')?.hasAttribute('title')).toBeFalse();
  });
});

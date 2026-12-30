import { TestBed } from '@angular/core/testing';
import { ImportSystem } from '../models';
import { SystemPickerComponent } from './system-picker.component';

const SYSTEMS: ImportSystem[] = [
  { key: 'jira-service-management', name: 'Jira Service Management', logo: 'jira-service-management.svg' },
  { key: 'zendesk', name: 'Zendesk', logo: 'zendesk.svg' },
  { key: 'newcomer', name: 'Newcomer', logo: null },
  { key: 'other', name: 'Another system', logo: null },
];

describe('SystemPickerComponent', () => {
  function open(selected: string | null = null) {
    const f = TestBed.createComponent(SystemPickerComponent);
    f.componentRef.setInput('systems', SYSTEMS);
    f.componentRef.setInput('selected', selected);
    f.detectChanges();
    return { f, tiles: Array.from((f.nativeElement as HTMLElement).querySelectorAll('button')) };
  }

  it('shows every system by name, in the order given, with its logo, or a letter or an icon where there is none', () => {
    const { tiles } = open();
    expect(tiles.map((t) => t.querySelector('.name')!.textContent!.trim())).toEqual(['Jira Service Management', 'Zendesk', 'Newcomer', 'Another system']);
    expect(tiles.map((t) => t.querySelector('img')?.getAttribute('src') ?? null)).toEqual(['systems/jira-service-management.svg', 'systems/zendesk.svg', null, null]);
    expect(tiles[2].querySelector('.plate')!.textContent!.trim()).toBe('N');
    expect(tiles[3].querySelector('.plate svg')).not.toBeNull();
    expect(tiles.map((t) => t.classList.contains('other'))).toEqual([false, false, false, true]);
    // the name beside it says it already
    expect(tiles[0].querySelector('img')!.alt).toBe('');
  });

  it('says which one is chosen and tells what was picked', () => {
    const { f, tiles } = open('zendesk');
    expect(tiles.map((t) => t.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false', 'false']);
    expect(tiles.map((t) => getComputedStyle(t.querySelector('.tick')!).visibility)).toEqual(['hidden', 'visible', 'hidden', 'hidden']);
    const picked: string[] = [];
    f.componentInstance.picked.subscribe((k) => picked.push(k));
    tiles[3].click();
    expect(picked).toEqual(['other']);
  });

  it('holds a place for each system while the list is on its way', () => {
    const { f } = open();
    const places = () => (f.nativeElement as HTMLElement).querySelectorAll('.place').length;
    expect(places()).toBe(0);
    f.componentRef.setInput('systems', []);
    f.componentRef.setInput('waiting', true);
    f.detectChanges();
    expect(places()).toBe(13);
  });
});

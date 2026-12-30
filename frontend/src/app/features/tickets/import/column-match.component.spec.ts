import { TestBed } from '@angular/core/testing';
import { ImportMatch, ImportPreview } from '../models';
import { ColumnMatchComponent } from './column-match.component';

const count = (over = {}) => ({ day_first: 0, month_first: 0, either: 0, clear: 0, unreadable: 0, ...over });
const preview = (over: Partial<ImportPreview> = {}): ImportPreview => ({
  headers: ['Key', 'Summary', 'Created', 'Closed', 'Colour'],
  matches: { number: 'Key', description: 'Summary' },
  sample: [['D-1', 'VPN', '2026-04-03', '03/04/2026', 'red'], ['D-2', 'Mail', '2026-04-04', '05/06/2026', '']],
  rows: 2, dates: { Created: count({ clear: 2 }), Closed: count({ either: 2 }) },
  date_order: 'iso', dataset: 'incident', remembered: false, remembered_order: null, other_sheets: [], ...over,
});

describe('ColumnMatchComponent', () => {
  function open(over: Partial<ImportPreview> = {}) {
    const f = TestBed.createComponent(ColumnMatchComponent);
    f.componentRef.setInput('fileName', 'tickets.csv');
    f.componentRef.setInput('preview', preview(over));
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const sent: ImportMatch[] = [];
    f.componentInstance.confirmed.subscribe((m) => sent.push(m));
    return {
      f, el, sent,
      text: () => el.textContent!.replace(/\s+/g, ' '),
      go: () => el.querySelector<HTMLButtonElement>('button.go')!,
      choose: (id: string, value: string) => {
        const s = el.querySelector<HTMLSelectElement>(`#match-${id}`)!;
        s.value = value;
        s.dispatchEvent(new Event('change'));
        f.detectChanges();
      },
    };
  }

  it('shows the proposed column and its sample values beside each field, and the columns left out', () => {
    const { el, text } = open();
    expect(el.querySelector<HTMLSelectElement>('#match-number')!.value).toBe('Key');
    expect(el.querySelector('#match-number')!.closest('.field')!.textContent).toContain('D-1');
    expect(el.querySelector<HTMLSelectElement>('#match-caller')!.value).toBe('');
    expect(text()).toContain('Not imported Created, Closed, Colour');
  });

  it('sends the corrected match, without a date order when none is in question', () => {
    const { choose, go, sent } = open();
    choose('description', 'Colour');
    choose('opened', 'Created');
    choose('dataset', 'interaction');
    go().click();
    expect(sent).toEqual([{ mapping: { number: 'Key', description: 'Colour', opened: 'Created' }, date_order: null, dataset: 'interaction' }]);
  });

  it('needs the ticket number and the description', () => {
    const { choose, go } = open();
    expect(go().disabled).toBeFalse();
    choose('number', '');
    expect(go().disabled).toBeTrue();
  });

  it('asks which comes first only once a column that reads both ways is chosen', () => {
    const { el, choose, go, sent } = open();
    expect(el.querySelector('#match-order')).toBeNull();
    choose('closed_at', 'Closed');
    expect(el.querySelector<HTMLSelectElement>('#match-order')!.value).toBe('');
    expect(go().disabled).toBeTrue();
    choose('order', 'mdy');
    go().click();
    expect(sent[0].date_order).toBe('mdy');
  });

  it('shows a settled order, and counts the dates it cannot read', () => {
    const { el, text, go, sent } = open({
      matches: { number: 'Key', description: 'Summary', closed_at: 'Closed' }, dates: { Closed: count({ day_first: 1, either: 4, unreadable: 3 }) }, date_order: 'dmy',
    });
    expect(el.querySelector('#match-order')).toBeNull();
    expect(text()).toContain('Day first');
    expect(text()).toContain("3 dates can't be read and will be left empty");
    go().click();
    expect(sent[0].date_order).toBeNull();
  });

  it('says that a column has no readable date, or no date, instead of that all are clear', () => {
    const { choose, text } = open({ dates: { Created: count({ unreadable: 2 }), Closed: count({ clear: 1, unreadable: 1 }) } });
    choose('opened', 'Created');
    expect(text()).toContain("2 dates can't be read and will be left empty");
    expect(text()).toContain('Not recognised');
    expect(text()).not.toContain('Clear');
    choose('opened', 'Closed');
    expect(text()).toContain("1 date can't be read and will be left empty");
    expect(text()).not.toContain('Clear in every row');
    choose('opened', 'Colour');
    expect(text()).toContain('No dates');
    choose('opened', '');
    expect(text()).not.toContain('No dates');
  });

  it('counts what does not fit the chosen order when a file holds both', () => {
    const { choose, text } = open({
      matches: { number: 'Key', description: 'Summary', closed_at: 'Closed' }, dates: { Closed: count({ day_first: 5, month_first: 1, either: 4 }) }, date_order: 'ambiguous',
    });
    expect(text()).toContain('5 dates are day first and 1 is month first');
    choose('order', 'dmy');
    expect(text()).toContain("1 date can't be read and will be left empty");
  });

  it('offers a remembered match for checking, with its order', () => {
    const { el, text, sent } = open({
      matches: { number: 'Key', description: 'Summary', closed_at: 'Closed' }, date_order: 'ambiguous', remembered: true, remembered_order: 'dmy',
    });
    expect(text()).toContain('Matched the same way as last time');
    expect(el.querySelector<HTMLSelectElement>('#match-order')!.value).toBe('dmy');
    expect(sent).toEqual([]);
  });

  it('names the sheets it does not read', () => {
    expect(open({ other_sheets: ['Notes', 'Lists'] }).text()).toContain('Sheets not imported Notes, Lists');
  });

  it('takes the focus, so that a keyboard or a screen reader is at the start of it', () => {
    const f = TestBed.createComponent(ColumnMatchComponent);
    document.body.append(f.nativeElement);
    f.componentRef.setInput('fileName', 'tickets.csv');
    f.componentRef.setInput('preview', preview());
    f.detectChanges();
    expect(document.activeElement).toBe(f.nativeElement.querySelector('h3'));
    f.nativeElement.remove();
  });
});

import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NEUTRAL_WORDS, OrgProfileService } from '../../../core/org-profile.service';
import { EmailDraftComponent } from './email-draft.component';
import { mailtoUrl } from './report-model';

/** Let the copy promise chain finish without waiting out the feedback timer. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));
const text = (el: Element | null): string => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

describe('EmailDraftComponent', () => {
  let fixture: ComponentFixture<EmailDraftComponent>;
  let el: HTMLElement;
  const words = signal(NEUTRAL_WORDS);

  beforeEach(() => {
    words.set(NEUTRAL_WORDS);
    TestBed.configureTestingModule({
      imports: [EmailDraftComponent],
      providers: [{ provide: OrgProfileService, useValue: { words } }],
    });
    fixture = TestBed.createComponent(EmailDraftComponent);
    fixture.componentRef.setInput('subject', 'Management Weekly Update, 06 to 12 Jul 2026');
    fixture.componentRef.setInput('body', 'Director,\n\nVolumes: 54 walk-ins.');
    fixture.componentRef.setInput('attachment', 'it_ticket_summary_2026-07-06_2026-07-12.png');
    fixture.detectChanges();
    el = fixture.nativeElement as HTMLElement;
  });

  const subject = (): HTMLTextAreaElement => el.querySelector('#report-subject') as HTMLTextAreaElement;
  const body = (): HTMLTextAreaElement => el.querySelector('#report-body') as HTMLTextAreaElement;
  const button = (label: string): HTMLButtonElement | undefined =>
    Array.from(el.querySelectorAll('button')).find((b) => text(b) === label);
  const type = (field: HTMLInputElement | HTMLTextAreaElement, value: string): void => {
    field.value = value;
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };

  it('is headed as the organisation words it', () => {
    expect(text(el.querySelector('h2'))).toBe('Management Weekly Update');
    words.set({ ...NEUTRAL_WORDS, weekly_heading: 'Email to Sam' });
    fixture.detectChanges();
    expect(text(el.querySelector('h2'))).toBe('Email to Sam');
  });

  it('prefills the subject and body from the report', () => {
    expect(subject().value).toBe('Management Weekly Update, 06 to 12 Jul 2026');
    expect(body().value).toBe('Director,\n\nVolumes: 54 walk-ins.');
    expect(button('Reset to generated text')?.classList.contains('shown')).toBeFalse();
  });

  it('keeps edits until reset, and starts a fresh draft when the report changes', () => {
    type(body(), 'Director,\n\nEdited.');
    expect(button('Reset to generated text')?.classList.contains('shown')).toBeTrue();
    button('Reset to generated text')?.click();
    fixture.detectChanges();
    expect(body().value).toBe('Director,\n\nVolumes: 54 walk-ins.');

    type(subject(), 'My subject');
    fixture.componentRef.setInput('subject', 'Management Weekly Update, 13 to 19 Jul 2026');
    fixture.detectChanges();
    expect(subject().value).toBe('Management Weekly Update, 13 to 19 Jul 2026');
  });

  it('opens Outlook with the edited subject and body', () => {
    type(subject(), 'Weekly summary');
    type(body(), 'Line one\nLine two');
    const link = el.querySelector('a.outlook') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe(mailtoUrl('Weekly summary', 'Line one\nLine two'));
    expect(text(el.querySelector('.hint'))).toContain('it_ticket_summary_2026-07-06_2026-07-12.png');
  });

  it('copies the edited subject and confirms', async () => {
    const write = spyOn(navigator.clipboard, 'writeText').and.resolveTo();
    type(subject(), 'Weekly summary');
    button('Copy subject')?.click();
    await settle();
    fixture.detectChanges();
    expect(write).toHaveBeenCalledWith('Weekly summary');
    expect(button('Copied')).toBeDefined();
    expect(text(el.querySelector('[role="status"]'))).toBe('Subject copied');
  });

  it('copies the body by selecting it when the clipboard API refuses', async () => {
    spyOn(navigator.clipboard, 'writeText').and.rejectWith(new DOMException('denied', 'NotAllowedError'));
    let selected = '';
    spyOn(document, 'execCommand').and.callFake(() => {
      selected = body().value.slice(body().selectionStart, body().selectionEnd);
      return true;
    });
    button('Copy body')?.click();
    await settle();
    fixture.detectChanges();
    expect(selected).toBe('Director,\n\nVolumes: 54 walk-ins.');
    expect(text(el.querySelector('[role="status"]'))).toBe('Body copied');
  });

  it('says so when copying fails', async () => {
    spyOn(navigator.clipboard, 'writeText').and.rejectWith(new Error('no'));
    spyOn(document, 'execCommand').and.returnValue(false);
    button('Copy body')?.click();
    await settle();
    fixture.detectChanges();
    expect(text(el.querySelector('[role="status"]'))).toBe('Could not copy. Select the text and press Ctrl+C');
  });
});

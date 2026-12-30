import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { PresentComponent } from './present.component';

/** Stands in for the browser's own: a test says what was heard. */
class Heard {
  static last: Heard;
  onresult: ((e: unknown) => void) | null = null;
  onend: (() => void) | null = null;
  constructor() { Heard.last = this; }
  start(): void {}
  stop(): void {}
  say(transcript: string): void {
    this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript }], { isFinal: true })] });
  }
}

describe('PresentComponent, the notes', () => {
  const NOTES = '/api/huddles/7/minutes';
  let http: HttpTestingController;
  let fixture: ComponentFixture<PresentComponent>;
  let leave: jasmine.Spy;
  const names = ['SpeechRecognition', 'webkitSpeechRecognition'] as const;
  const page = window as unknown as Record<string, unknown>;
  const real = names.map((n) => page[n]);

  beforeEach(() => {
    names.forEach((n) => (page[n] = Heard));
    TestBed.configureTestingModule({
      imports: [PresentComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '7' }) } } }],
    });
    spyOn(TestBed.inject(AuthService), 'can').and.returnValue(false);
    leave = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(PresentComponent);
    fixture.detectChanges();
    http.expectOne('/api/huddles/7').flush({ success: true, data: { id: 7, title: 'Monday', status: 'live', items: [] }, error: null });
    http.match(() => true);
  });

  afterEach(() => names.forEach((n, i) => (page[n] = real[i])));

  const record = (text: string): void => {
    fixture.componentInstance.toggleRecording();
    Heard.last.say(text);
  };
  const answer = async (status: number, said: string): Promise<void> => {
    const asked = http.expectOne(NOTES);
    expect(asked.request.body).toEqual({ raw_transcript: said });
    asked.flush(status === 200 ? { success: true, data: {}, error: null } : { detail: 'no' }, { status, statusText: 'x' });
    await new Promise((r) => setTimeout(r));
  };

  it('are kept when they could not be saved, and go with the next recording', async () => {
    const it_ = fixture.componentInstance;
    record('the printer is back');
    const first = it_.exit();
    await answer(503, 'the printer is back');
    await first;
    expect(leave).not.toHaveBeenCalled(); // the page stays, and says so
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.saving.err').textContent).toContain("aren't saved yet");

    record('and the laptops came');
    const second = it_.exit();
    await answer(200, 'the printer is back\nand the laptops came');
    await second;
    expect(leave).toHaveBeenCalledOnceWith(['/huddles']);
    fixture.destroy();
    http.expectNone(NOTES); // nothing is sent twice
  });

  it('do not hold back somebody who presses Exit again, and are tried once more on the way out', async () => {
    const it_ = fixture.componentInstance;
    record('one thing');
    for (const time of [1, 2]) {
      const going = it_.exit();
      await answer(503, 'one thing');
      await going;
      expect(leave).toHaveBeenCalledTimes(time - 1);
    }
    fixture.destroy();
    http.expectOne(NOTES).flush({ success: true, data: {}, error: null });
  });
});

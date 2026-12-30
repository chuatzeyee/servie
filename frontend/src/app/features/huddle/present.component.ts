import {
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronLeft, lucideChevronRight, lucideMaximize, lucideMic, lucideX } from '@ng-icons/lucide';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { OrgProfileService } from '../../core/org-profile.service';
import { Huddle, HuddleItem } from '../../core/models';
import { ReferenceService } from '../../core/reference.service';
import { PRESENT_STYLES } from './present.styles';
import { SpeechRecognitionCtor, speechCtor } from '../shared/speech';
import { SwipeTracker } from '../shared/gestures';
import { BRAND, HOSTED } from '../../core/edition';


@Component({
  selector: 'app-present',
  standalone: true,
  imports: [DatePipe, NgIcon],
  providers: [provideIcons({ lucideChevronLeft, lucideChevronRight, lucideMaximize, lucideMic, lucideX })],
  host: { class: 'theme-dark' },
  template: `
    <div class="stage present-theme" (touchstart)="swipe.start($event)" (touchend)="onSwipe($event)">
      @if (huddle(); as h) {
        <!-- title slide -->
        @if (slide() === 0) {
          <section class="slide title-slide rise">
            <span class="slide-kicker mono">{{ brand }}</span>
            <h1>{{ h.title }}</h1>
            @if (h.scheduled_for) {
              <p class="slide-date">{{ h.scheduled_for | date: 'EEEE, d MMMM y' }}</p>
            }
            <p class="slide-count">{{ h.items.length }} items on the agenda</p>
          </section>
        } @else if (current()) {
          @if (current(); as item) {
          <section class="slide item-slide rise">
            <div class="slide-head">
              <span class="slide-kicker mono">Item {{ slide() }} of {{ h.items.length }}</span>
              <span class="slide-tags">
                @if (item.source === 'auto') {
                  <span class="slide-auto">Auto-picked</span>
                }
                @if (ref.categoryName(item.task?.category ?? ''); as category) {
                  <span class="slide-cat">{{ category }}</span>
                }
              </span>
            </div>

            <h1>{{ item.title }}</h1>

            @if (item.notes) {
              <p class="slide-notes">{{ item.notes }}</p>
            }

            @if (item.task; as t) {
              <div class="slide-facts">
                <div class="fact">
                  <span class="fact-l">Owner</span>
                  <span class="fact-v">{{ t.owner.full_name }}</span>
                </div>
                @if (t.end_date) {
                  <div class="fact">
                    <span class="fact-l">Due</span>
                    <span class="fact-v">{{ t.end_date | date: 'd MMM y' }}</span>
                  </div>
                }
                @if (t.approval_needed) {
                  <div class="fact hot">
                    <span class="fact-l">Approval</span>
                    <span class="fact-v">
                      {{ t.approval_needed }}
                      @if (t.approval_due) {
                        by {{ t.approval_due | date: 'd MMM' }}
                      }
                    </span>
                  </div>
                }
                @if (t.blocked_on) {
                  <div class="fact hot">
                    <span class="fact-l">Blocked on</span>
                    <span class="fact-v">{{ t.blocked_on }}</span>
                  </div>
                }
                @if (t.support_needed) {
                  <div class="fact">
                    <span class="fact-l">Support needed</span>
                    <span class="fact-v">{{ t.support_needed }}</span>
                  </div>
                }
              </div>
              @if (t.description) {
                <p class="slide-desc">{{ t.description }}</p>
              }
            }
          </section>
          }
        } @else {
          <!-- end slide -->
          <section class="slide title-slide rise">
            <span class="slide-kicker mono">End of agenda</span>
            <h1>Round the table</h1>
            <p class="slide-date">What are you working on this week? Any issues to raise?</p>
            @if (recording()) {
              <p class="rec-note">Recording. Notes will be cleaned up after the huddle.</p>
            }
          </section>
        }

        <!-- touch slide navigation: left/right thirds of the stage -->
        <button
          class="tapzone tapzone-prev"
          (click)="prev()"
          [disabled]="slide() === 0"
          aria-label="Previous slide"
        ></button>
        <button
          class="tapzone tapzone-next"
          (click)="next()"
          [disabled]="slide() > h.items.length"
          aria-label="Next slide"
        ></button>

        <!-- chrome -->
        <footer class="chrome" [class.hidden]="chromeHidden()">
          <div class="chrome-left">
            <button class="cbtn" (click)="exit()" title="Exit (Esc)" aria-label="Exit"><ng-icon name="lucideX" size="16" aria-hidden="true" /></button>
            <span class="chrome-title">{{ h.title }}</span>
          </div>
          <div class="chrome-mid">
            <button class="cbtn" (click)="prev()" [disabled]="slide() === 0" title="Previous (Left arrow)" aria-label="Previous">
              <ng-icon name="lucideChevronLeft" size="16" aria-hidden="true" />
            </button>
            <span class="chrome-pos mono" aria-live="polite">{{ slide() === 0 ? 'Start' : slide() > h.items.length ? 'End' : slide() + ' of ' + h.items.length }}</span>
            <button
              class="cbtn"
              (click)="next()"
              [disabled]="slide() > h.items.length"
              title="Next (Right arrow)"
              aria-label="Next"
            >
              <ng-icon name="lucideChevronRight" size="16" aria-hidden="true" />
            </button>
          </div>
          <div class="chrome-right">
            @if (speechAvailable) {
              <button class="cbtn rec" [class.on]="recording()" (click)="toggleRecording()" [attr.aria-pressed]="recording()" [attr.aria-label]="recording() ? 'Stop and save notes' : 'Record notes'">
                <span class="rec-dot" [class.idle]="!recording()"></span>
                <ng-icon class="rec-mic" name="lucideMic" size="18" aria-hidden="true" />
                <span class="rec-l">{{ recording() ? 'Stop and save notes' : 'Record notes' }}</span>
              </button>
            }
            @if (canFullscreen) {
              <button class="cbtn fs" (click)="fullscreen()" title="Fullscreen (F)" aria-label="Fullscreen"><ng-icon name="lucideMaximize" size="16" aria-hidden="true" /></button>
            }
          </div>
        </footer>

        @if (saving()) {
          <div class="saving rise">Cleaning up the minutes</div>
        }
        @if (savedOk()) {
          <div class="saving ok rise">
            Minutes saved. You'll find them in Huddles, under {{ h.title }}.
          </div>
        }
        @if (saveError()) {
          <div class="saving err rise" role="alert">Your notes aren't saved yet. <button type="button" class="again" (click)="saveMinutes()">Try again</button></div>
        }
      }
    </div>
  `,
  styles: [PRESENT_STYLES],
})
export class PresentComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private host: ElementRef<HTMLElement> = inject(ElementRef);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  auth = inject(AuthService);
  protected readonly brand = HOSTED ? BRAND : BRAND.toUpperCase();
  private readonly org = inject(OrgProfileService);

  protected readonly ref = inject(ReferenceService);

  huddle = signal<Huddle | null>(null);
  slide = signal(0);
  recording = signal(false);
  saving = signal(false);
  savedOk = signal(false);
  saveError = signal(false);
  chromeHidden = signal(false);

  speechAvailable = false;
  /** iOS Safari has no Fullscreen API for pages: hide the button there */
  readonly canFullscreen = typeof document !== 'undefined' && !!document.fullscreenEnabled;
  private recognition: InstanceType<SpeechRecognitionCtor> | null = null;
  private transcript: string[] = [];
  private hideTimer: ReturnType<typeof setTimeout> | null = null;

  current = computed<HuddleItem | null>(() => {
    const h = this.huddle();
    const i = this.slide();
    if (!h || i === 0 || i > h.items.length) {
      return null;
    }
    return h.items[i - 1];
  });

  ngOnInit(): void {
    void this.ref.load();
    const id = Number(this.route.snapshot.paramMap.get('id'));
    this.api.get<Huddle>(`/huddles/${id}`).subscribe((h) => {
      this.huddle.set(h);
      if (this.auth.can('huddles', 'manage') && h.status === 'draft') {
        this.api.post(`/huddles/${h.id}/status?new_status=live`).subscribe();
      }
    });

    const ctor = speechCtor();
    this.speechAvailable = !!ctor;
    if (ctor) {
      this.recognition = new ctor();
      this.recognition.continuous = true;
      this.recognition.interimResults = false;
      this.recognition.lang = this.org.speechLanguage();
      this.recognition.onresult = (event) => {
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          if (result.isFinal) {
            const text = result[0].transcript.trim();
            if (text) {
              this.transcript.push(text);
            }
          }
        }
      };
      this.recognition.onend = () => {
        if (this.recording()) {
          this.recognition?.start();
        }
      };
    }
    this.scheduleHide();
  }

  ngOnDestroy(): void {
    // Flip the flag and drop the keep-alive handler BEFORE stop(), otherwise
    // onend re-arms the mic on the destroyed component and it stays hot forever.
    this.recording.set(false);
    if (this.recognition) {
      this.recognition.onend = null;
      this.recognition.onresult = null;
      this.recognition.stop();
    }
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
    }
    // Safety net: if the user leaves (e.g. browser back) while a transcript is
    // pending, save it rather than silently discarding the recorded minutes.
    if (this.transcript.length > 0) {
      void this.saveMinutes();
    }
  }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') {
      this.next();
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      this.prev();
    } else if (e.key === 'Escape') {
      this.exit();
    } else if (e.key.toLowerCase() === 'f') {
      this.fullscreen();
    }
  }

  @HostListener('document:mousemove')
  onMove(): void {
    this.chromeHidden.set(false);
    this.scheduleHide();
  }

  private scheduleHide(): void {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
    }
    this.hideTimer = setTimeout(() => this.chromeHidden.set(true), 3500);
  }

  /** phones: swipe left or right to change slide (vertical swipes scroll the slide) */
  readonly swipe = new SwipeTracker();

  onSwipe(e: TouchEvent): void {
    const dir = this.swipe.end(e);
    if (dir === 1) {
      this.next();
    } else if (dir === -1) {
      this.prev();
    }
  }

  next(): void {
    const h = this.huddle();
    if (h && this.slide() <= h.items.length) {
      this.slide.set(this.slide() + 1);
      this.toTop();
    }
  }

  prev(): void {
    if (this.slide() > 0) {
      this.slide.set(this.slide() - 1);
      this.toTop();
    }
  }

  private toTop(): void {
    this.host.nativeElement.querySelector('.stage')?.scrollTo({ top: 0 });
  }

  fullscreen(): void {
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else {
      document.documentElement.requestFullscreen();
    }
  }

  toggleRecording(): void {
    if (this.recording()) {
      this.recording.set(false);
      this.recognition?.stop();
      // let the recognizer flush its final result before we snapshot the transcript
      setTimeout(() => this.saveMinutes(), 400);
    } else {
      this.recording.set(true); // what a failed save left is kept, and goes with the next one
      this.recognition?.start();
    }
  }

  /** Sends what was said. It leaves the page's memory only once the server has it. */
  protected async saveMinutes(): Promise<boolean> {
    const h = this.huddle();
    const sent = this.transcript.length;
    const raw = this.transcript.join('\n');
    if (!h || !raw.trim()) return true;
    if (this.saving()) return false;
    this.saving.set(true);
    this.saveError.set(false);
    try {
      await firstValueFrom(this.api.post(`/huddles/${h.id}/minutes`, { raw_transcript: raw }));
      this.transcript = this.transcript.slice(sent);
      this.savedOk.set(true);
      setTimeout(() => this.savedOk.set(false), 6000);
      return true;
    } catch {
      this.saveError.set(true);
      return false;
    } finally {
      this.saving.set(false);
    }
  }

  async exit(): Promise<void> {
    const toldAlready = this.saveError();
    if (this.recording()) {
      this.recording.set(false);
      this.recognition?.stop();
    }
    // Notes that cannot be saved keep the page open once; whoever presses Exit again wants to leave
    if (!(await this.saveMinutes()) && !toldAlready) return;
    const h = this.huddle();
    if (h && this.auth.can('huddles', 'manage') && h.status === 'live') {
      await firstValueFrom(this.api.post(`/huddles/${h.id}/status?new_status=ended`));
    }
    if (document.fullscreenElement) {
      document.exitFullscreen();
    }
    this.router.navigate(['/huddles']);
  }
}

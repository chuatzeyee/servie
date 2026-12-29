import { signal } from '@angular/core';
import { SpeechRecognitionCtor, speechCtor } from '../shared/speech';

type WakeLockNavigator = Navigator & {
  wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
};

/**
 * Voice sighting for a stocktake session: continuous speech recognition that
 * restarts itself until stopped, plus a screen wake lock while listening.
 * Final phrases are handed to `onFinal`; partial ones show in `interim`.
 */
export class StocktakeVoice {
  readonly listening = signal(false);
  /** Recognition died and could not be restarted: the user must tap again. */
  readonly micStopped = signal(false);
  readonly interim = signal('');
  readonly available: boolean;

  private recognition: InstanceType<SpeechRecognitionCtor> | null = null;
  private wakeLock: { release: () => Promise<void> } | null = null;
  private onVisibilityChange = (): void => {
    if (document.visibilityState === 'visible' && this.listening()) {
      // the screen slept or the tab was backgrounded: the wake lock is gone and
      // recognition may have died, so re-acquire and restart
      this.requestWakeLock();
      this.safeStart();
    }
  };

  constructor(private onFinal: (text: string) => void, private lang: string) {
    const ctor = speechCtor();
    this.available = !!ctor;
    if (ctor) {
      this.recognition = this.build(ctor);
    }
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  toggle(): void {
    if (this.listening()) {
      this.stop();
      return;
    }
    this.micStopped.set(false);
    this.listening.set(true);
    this.recognition?.start();
    this.requestWakeLock();
  }

  stop(): void {
    this.listening.set(false);
    this.micStopped.set(false);
    this.recognition?.stop();
    this.interim.set('');
    this.releaseWakeLock();
  }

  destroy(): void {
    this.stop();
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
  }

  private build(ctor: SpeechRecognitionCtor): InstanceType<SpeechRecognitionCtor> {
    const rec = new ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = this.lang;
    rec.onresult = (event) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result[0].transcript.trim();
        if (!result.isFinal) {
          this.interim.set(text);
          continue;
        }
        this.interim.set('');
        if (text) {
          this.onFinal(text);
        }
      }
    };
    rec.onend = () => {
      if (!this.listening()) {
        return;
      }
      try {
        rec.start(); // keep alive until the user stops
      } catch {
        // could not restart: surface a dead-mic state
        this.listening.set(false);
        this.micStopped.set(true);
      }
    };
    rec.onerror = () => this.interim.set('');
    return rec;
  }

  private safeStart(): void {
    try {
      this.recognition?.start();
    } catch {
      // already running: nothing to do
    }
  }

  private requestWakeLock(): void {
    // keep the screen awake during a voice session; feature-detected (Safari < 16.4)
    (navigator as WakeLockNavigator).wakeLock
      ?.request('screen')
      .then((lock) => (this.wakeLock = lock))
      .catch(() => {
        // denied (e.g. low battery): voice still works while the screen is awake
        this.wakeLock = null;
      });
  }

  private releaseWakeLock(): void {
    this.wakeLock?.release().catch(() => {
      // already released by the platform
    });
    this.wakeLock = null;
  }
}

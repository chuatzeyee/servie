/** Huddle present mode: projector slides on desktop, scrollable slides with a one-row control bar on phones. */
export const PRESENT_STYLES = `
      .stage {
        position: fixed;
        inset: 0;
        background: var(--paper);
        color: var(--ink);
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
      }
      .slide {
        max-width: 1100px;
        width: 100%;
        padding: var(--s7);
      }
      .slide-kicker {
        font-size: 13px;
        letter-spacing: 0.22em;
        color: var(--ink-3);
        text-transform: uppercase;
      }
      .title-slide h1 {
        font-size: clamp(40px, 7vw, 84px);
        font-weight: 700;
        letter-spacing: -0.03em;
        margin: var(--s4) 0;
        line-height: 1.05;
      }
      .slide-date {
        font-size: clamp(16px, 2vw, 24px);
        color: var(--ink-2);
        margin: 0;
      }
      .slide-count {
        color: var(--ink-3);
        margin-top: var(--s3);
        font-size: 15px;
      }
      .item-slide h1 {
        font-size: clamp(30px, 4.6vw, 58px);
        font-weight: 650;
        letter-spacing: -0.025em;
        line-height: 1.12;
        margin: var(--s4) 0;
      }
      .slide-head {
        display: flex;
        justify-content: space-between;
        align-items: center;
      }
      .slide-tags {
        display: flex;
        gap: var(--s2);
        flex-wrap: wrap;
        justify-content: flex-end;
      }
      .slide-auto {
        font-size: 13px;
        font-weight: 600;
        color: var(--ink-2);
        border: 1.5px solid var(--line-strong);
        border-radius: 4px;
        padding: 3px 10px;
      }
      .slide-cat {
        font-size: 13px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.1em;
        color: var(--duty);
        border: 1.5px solid currentColor;
        border-radius: 4px;
        padding: 3px 10px;
      }
      .present-theme .slide-cat {
        color: #7aa5e8;
      }
      .slide-notes {
        font-size: clamp(15px, 1.8vw, 21px);
        color: var(--ink-2);
        margin: 0 0 var(--s4);
      }
      .slide-facts {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
        gap: var(--s3);
        margin-top: var(--s5);
      }
      .fact {
        border: 1px solid var(--line);
        border-radius: var(--r3);
        padding: var(--s3) var(--s4);
        background: var(--card);
      }
      .fact.hot {
        border-color: rgba(224, 90, 78, 0.5);
      }
      .fact-l {
        display: block;
        font-size: 12px;
        text-transform: uppercase;
        letter-spacing: 0.1em;
        color: var(--ink-3);
        margin-bottom: 4px;
      }
      .fact-v {
        font-size: clamp(14px, 1.6vw, 19px);
        font-weight: 550;
      }
      .fact.hot .fact-v {
        color: #e05a4e;
      }
      .slide-desc {
        margin-top: var(--s5);
        font-size: 16px;
        color: var(--ink-2);
        max-width: 70ch;
      }
      .rec-note {
        margin-top: var(--s5);
        color: #e05a4e;
        font-size: 14px;
      }

      .tapzone {
        display: none;
        position: fixed;
        top: 0;
        bottom: 0;
        width: 33vw;
        background: none;
        border: none;
        padding: 0;
        cursor: pointer;
        z-index: 1;
        -webkit-tap-highlight-color: transparent;
      }
      .tapzone:disabled {
        pointer-events: none;
      }
      .tapzone-prev {
        left: 0;
      }
      .tapzone-next {
        right: 0;
      }
      .chrome {
        position: fixed;
        left: 50%;
        bottom: var(--s4);
        transform: translateX(-50%);
        display: flex;
        align-items: center;
        justify-content: center;
        flex-wrap: wrap;
        gap: var(--s5);
        max-width: calc(100vw - 16px);
        z-index: 2;
        background: var(--popover);
        border: 1px solid var(--line);
        border-radius: 999px;
        padding: var(--s2) var(--s4);
        box-shadow: 0 8px 32px rgba(0, 0, 0, 0.35);
        transition: opacity 300ms ease-out, transform 300ms ease-out;
      }
      .chrome.hidden {
        opacity: 0;
        transform: translateX(-50%) translateY(12px);
        pointer-events: none;
      }
      .chrome-left,
      .chrome-mid,
      .chrome-right {
        display: flex;
        align-items: center;
        gap: var(--s2);
      }
      .chrome-title {
        font-size: 13px;
        color: var(--ink-3);
        max-width: 200px;
        overflow: hidden;
        white-space: nowrap;
        mask-image: linear-gradient(90deg, #000 calc(100% - 20px), transparent);
      }
      .chrome-pos {
        font-size: 13px;
        color: var(--ink-2);
        min-width: 64px;
        text-align: center;
      }
      .cbtn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
      }
      .rec-mic {
        display: none;
      }
      .cbtn {
        background: none;
        border: 1px solid transparent;
        border-radius: 999px;
        color: var(--ink-2);
        font-size: 14px;
        padding: 6px 12px;
        cursor: pointer;
        transition: all 120ms ease-out;
      }
      @media (hover: hover) {
        .cbtn:hover:not(:disabled) {
          background: var(--inset);
          color: var(--ink);
        }
      }
      .cbtn:active:not(:disabled) {
        background: var(--inset);
      }
      .cbtn:disabled {
        opacity: 0.3;
        cursor: default;
      }
      .cbtn.rec {
        border-color: rgba(224, 90, 78, 0.4);
        color: #e05a4e;
        font-size: 12.5px;
      }
      .cbtn.rec.on {
        background: rgba(224, 90, 78, 0.12);
      }
      .rec-dot {
        display: inline-block;
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #e05a4e;
        animation: blink 1.2s infinite;
      }
      .rec-dot.idle {
        animation: none;
      }
      @keyframes blink {
        50% {
          opacity: 0.25;
        }
      }
      .saving {
        position: fixed;
        top: var(--s4);
        right: var(--s4);
        background: var(--popover);
        border: 1px solid var(--line);
        border-radius: var(--r2);
        padding: var(--s2) var(--s4);
        font-size: 13px;
        color: var(--ink-2);
      }
      .saving.ok {
        color: #4caf7d;
        border-color: rgba(76, 175, 125, 0.4);
      }
      .saving.err {
        color: #e05a4e;
        border-color: rgba(224, 90, 78, 0.5);
      }
      .again { margin-left: var(--s2); padding: 2px 4px; border: 0; background: none; color: var(--ink); font: inherit; font-weight: 600; text-decoration: underline; cursor: pointer; }
      .again:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
      @media (max-width: 700px) {
        /* phones: the slide scrolls inside the stage instead of being clipped */
        .stage {
          align-items: flex-start;
          overflow-y: auto;
          overscroll-behavior: contain;
        }
        .slide {
          padding: calc(var(--s5) + env(safe-area-inset-top)) var(--s4) calc(104px + env(safe-area-inset-bottom));
        }
        .title-slide {
          margin: auto 0;
        }
        .item-slide h1 {
          font-size: clamp(24px, 7vw, 30px);
        }
        .slide-head {
          flex-wrap: wrap;
          gap: var(--s2) var(--s3);
        }
        .slide-kicker {
          white-space: nowrap;
          letter-spacing: 0.14em;
        }
        .slide-tags {
          justify-content: flex-start;
        }
        /* facts as a borderless two-column list: label left, value right */
        .slide-facts {
          display: flex;
          flex-direction: column;
          gap: 0;
          margin-top: var(--s4);
        }
        .fact,
        .fact.hot {
          display: grid;
          grid-template-columns: 112px 1fr;
          gap: var(--s3);
          padding: var(--s2) 0;
          border: 0;
          border-bottom: 1px solid var(--line-soft);
          border-radius: 0;
          background: none;
        }
        .fact-l {
          margin: 3px 0 0;
        }
        .fact-v {
          font-size: 15px;
        }
        .chrome {
          flex-wrap: nowrap;
          gap: var(--s1);
          border-radius: 999px;
          width: calc(100vw - 16px);
          justify-content: space-between;
          padding: 4px;
          bottom: calc(var(--s2) + env(safe-area-inset-bottom));
        }
        .chrome-title,
        .rec-l,
        .tapzone {
          display: none !important;
        }
        .cbtn.rec {
          position: relative;
          width: 44px;
          padding: 0;
          border-radius: 50%;
        }
        .rec-mic {
          display: inline-flex;
        }
        .cbtn.rec .rec-dot {
          position: absolute;
          top: 8px;
          right: 8px;
        }
        .cbtn.rec .rec-dot.idle {
          display: none;
        }
      }
      @media (hover: none) {
        /* Touch devices: keep the chrome visible (no mousemove reveal) and
           expose tap zones for prev/next on the stage. */
        .chrome.hidden {
          opacity: 1;
          transform: translateX(-50%);
          pointer-events: auto;
        }
        .tapzone {
          display: block;
        }
      }
      @media (pointer: coarse) {
        .cbtn {
          min-width: 44px;
          min-height: 44px;
        }
      }
    `;

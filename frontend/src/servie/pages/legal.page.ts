import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { AGREEMENT } from '../legal/agreement';
import { DRAFT, LegalDocument } from '../legal/document';
import { OPERATOR } from '../legal/operator';
import { PRIVACY } from '../legal/privacy';
import { TERMS } from '../legal/terms';
import { FrameComponent } from './frame.component';
import { OUTER_STYLES } from './outer.styles';

const DOCUMENTS: Readonly<Record<string, LegalDocument>> = { terms: TERMS, privacy: PRIVACY, agreement: AGREEMENT };

/** The terms, the privacy notice and the data processing agreement. */
@Component({
  selector: 'servie-legal',
  standalone: true,
  imports: [FrameComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <servie-frame>
      <article>
        <h1>{{ document.title }}</h1>
        <p class="draft"><strong>{{ draft }}.</strong></p>
        <p class="quiet">Version {{ document.version }}, {{ document.date }}</p>
        <p class="who">Operator and Data Protection Officer: {{ operator.name }}, <a [href]="'mailto:' + operator.email">{{ operator.email }}</a></p>
        @for (block of document.blocks; track $index) {
          @if (block.heading) {<h2>{{ block.heading }}</h2>}
          @if (block.text) {<p>{{ block.text }}</p>}
          @if (block.list) {
            <ul>
              @for (item of block.list; track $index) {<li>{{ item }}</li>}
            </ul>
          }
        }
      </article>
    </servie-frame>
  `,
  styles: [
    OUTER_STYLES,
    `
      article { display: grid; gap: 14px; }
      h1 { font-size: 36px; }
      h2 { margin-top: 22px; font-size: 20px; }
      .draft { max-width: none; padding: 12px 16px; border: 1px solid color-mix(in srgb, var(--warn) 45%, transparent); border-radius: var(--r2); background: var(--amber-tint); color: var(--ink); }
      .who { padding-bottom: 18px; border-bottom: 1px solid var(--line); }
      ul { display: grid; gap: 9px; max-width: 64ch; margin: 0; padding-left: 1.15em; color: var(--ink-2); font-size: 16px; line-height: 1.55; }
      li::marker { color: var(--ink-4); }
    `,
  ],
})
export class LegalPage {
  protected readonly document = DOCUMENTS[inject(ActivatedRoute).snapshot.data['document'] as string];
  protected readonly draft = DRAFT;
  protected readonly operator = OPERATOR;
}

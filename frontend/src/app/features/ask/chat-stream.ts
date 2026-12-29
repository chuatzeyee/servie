/**
 * Server-sent events from POST /api/chatbot/ask/stream. The response text grows as it streams;
 * feed() takes the whole text so far and returns the events completed since the last call (an
 * event ends with a blank line, so a half-received one waits for the next call).
 */

export interface StreamSource {
  kind: 'kb' | 'ticket' | 'case';
  ref: string;
  title: string;
  url: string | null;
  has_images: boolean;
}

export type StreamEvent =
  | { event: 'sources'; data: { id: number; sources: StreamSource[] } }
  | { event: 'delta'; data: { text: string } }
  | { event: 'done'; data: { id: number; cited: string[]; matched: boolean } }
  | { event: 'error'; data: { message: string } };

export class SseReader {
  private used = 0;

  feed(textSoFar: string): StreamEvent[] {
    const out: StreamEvent[] = [];
    let end: number;
    while ((end = textSoFar.indexOf('\n\n', this.used)) !== -1) {
      const raw = textSoFar.slice(this.used, end);
      this.used = end + 2;
      let event = 'message';
      const data: string[] = [];
      for (const line of raw.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
      }
      if (!data.length) continue;
      try {
        out.push({ event, data: JSON.parse(data.join('\n')) } as StreamEvent);
      } catch {
        // a malformed event is skipped; the stream's 'done' or 'error' still decides the outcome
      }
    }
    return out;
  }
}

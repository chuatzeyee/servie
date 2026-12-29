/** Servie's own documents, as plain blocks. Every sentence is held to what the product does: a change of
 * behaviour is a change here, and a change of words is a new version (legal/operator.ts). */
export interface Block {
  /** One of the three. */
  readonly heading?: string;
  readonly text?: string;
  readonly list?: readonly string[];
}

export interface LegalDocument {
  readonly title: string;
  readonly version: string;
  readonly date: string;
  readonly blocks: readonly Block[];
}

export const DRAFT = 'Draft, to be read by the operator before registration opens';

export const h = (heading: string): Block => ({ heading });
export const p = (text: string): Block => ({ text });
export const list = (...items: readonly string[]): Block => ({ list: items });

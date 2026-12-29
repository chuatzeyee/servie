import { LegalDocument, h, list, p } from './document';
import { TERMS_VERSION } from './operator';

/** Adapted from Orbit's terms. Accepted by whoever registers an organisation, with the agreement. */
export const TERMS: LegalDocument = {
  title: 'Terms',
  version: TERMS_VERSION,
  date: '28 December 2026',
  blocks: [
    p('These terms cover the use of Servie, a service for IT support teams run by one person, the operator, free of charge. By registering an organisation you accept them and the data processing agreement on behalf of that organisation, and you confirm that you may do so. By signing in to an organisation that added you, you accept the parts that concern your account.'),
    h('Early preview'),
    p('Servie is an early preview. It has not yet been used by an organisation from day to day. Servie makes no backups of its own and cannot restore lost data. Keep the files you import, and a copy of whatever you cannot do without.'),
    h('Personal data'),
    list(
      'Servie handles personal data in accordance with the Personal Data Protection Act 2012 (PDPA). The privacy notice sets out how, and names the Data Protection Officer.',
      'Your organisation is the organisation under the PDPA for the personal data it enters. The operator processes that data on its behalf, as its data intermediary, under the data processing agreement.',
    ),
    h('Singapore only'),
    list(
      'Servie is offered to organisations in Singapore. When you register one you declare that it is in Singapore. One that is not may be removed.',
      'The source code is open under its licence, and anybody may run a copy of their own anywhere. This restriction is on this service.',
    ),
    h('Your account'),
    list(
      'You sign in with a Google account. Keep it safe: whoever holds it can do in Servie what you can.',
      'Use the address that your organisation added. Servie matches it to the verified address of the Google account, and to nothing else.',
      'The page keeps your sign-in in its browser tab. Close the tab or sign out on a computer that others use.',
    ),
    h('If you register an organisation'),
    list(
      'You name a data protection officer for your organisation. The operator writes to that person about a breach, so tell the operator when the contact changes.',
      'You must be entitled to enter the data you enter: the names and addresses of your people, and the contents of ticket exports. Where the PDPA requires consent, you obtain it. You tell your people what Servie holds about them.',
      'You answer requests for access and correction. Servie has no function that does this for you: an administrator looks up and corrects the entries.',
      'Look at an export before you import it. Servie turns the names of people into numbers and removes contact details from the text of tickets, but it can miss some. Do not import passwords, health records or anything classified.',
      'You give the administrator access to few people, and they keep their Google accounts safe.',
      'The request form at your address is open to anybody who knows it, without an account.',
      'The name and the address you choose must be your organisation\'s own. Do not take one that could be mistaken for another organisation or for Servie. An address cannot be changed, and it is not given out again after the organisation is deleted.',
      'Do not use Servie for anything unlawful, or to watch over a person rather than the work.',
    ),
    h('Limits'),
    list(
      'An organisation, an account and the service as a whole are each held to limits: people, storage, calls and AI use. They may change.',
      'Servie shares its free allowance with Orbit, another service of the operator. When Servie reaches its part for the month it stops until the date it shows, and nothing can be opened until then.',
    ),
    h('AI'),
    list(
      'The AI service is optional and off until an administrator of your organisation turns it on. Turning it on tells the operator to send the text that the notice beside the switch lists to Groq, in the United States. Turning it off stops that at once.',
      'What it writes is made by a machine and can be wrong. Check it before you act on it.',
      'It has a small daily limit that all organisations share, and the operator may withdraw it at any time. Servie works without it.',
    ),
    h('What the operator may do'),
    list(
      'Suspend or remove an organisation or an account that harms the service or other people, or that is not in Singapore.',
      'Pause or stop the service. Where that can be said in advance, it is said on the front page.',
      'Change these terms. A change of words is a new version.',
    ),
    h('No warranty'),
    p('Servie is provided as it is, with no warranty of any kind and no promise that it will be available or that data will be kept. As far as the law allows, the operator is not liable for loss that comes from using it. If you need more than that, host the code yourself.'),
    h('Law'),
    p('These terms are governed by the law of Singapore.'),
  ],
};

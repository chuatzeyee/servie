import { LegalDocument, h, list, p } from './document';
import { TERMS_VERSION } from './operator';

/** Adapted from Orbit's privacy policy to what Servie holds. The page shows the officer's contact above it. */
export const PRIVACY: LegalDocument = {
  title: 'Privacy notice',
  version: TERMS_VERSION,
  date: '28 December 2026',
  blocks: [
    p('Servie keeps an IT support team\'s tickets, tasks, assets and leave. It is offered to organisations in Singapore and handles personal data in accordance with the Personal Data Protection Act 2012 (PDPA). This notice says what Servie holds, why, where and for how long.'),
    h('Who is responsible'),
    list(
      'Your organisation decides what is entered and what it is used for. It is the organisation under the PDPA for that data, and its own data protection officer is your first contact.',
      'The operator of Servie processes that data on its behalf, as its data intermediary, under the data processing agreement.',
      'For your sign-in account, the record of registration and the counts that keep the service within its limits, the operator is the organisation responsible.',
    ),
    h('What Servie holds'),
    list(
      'From Google when you sign in: your name, your e-mail address, whether Google has verified it, your picture\'s address and the number Google gives your account. Servie asks Google for nothing else and never sees your password.',
      'What an administrator enters about you: name, work e-mail address, title, job title, teams and access.',
      'What the team records: tasks and who does them, comments, leave and other absences, huddles and their minutes, assets and who holds them, keys, loans and stocktakes.',
      'Tickets that the team imports. The names of callers and of the people assigned become numbers before anything is stored. The number of one person is always the same within an organisation, so the figures still add up. The text of a ticket is cleaned of names, e-mail addresses and phone numbers. The cleaning works by patterns, and can miss a name in the middle of a sentence.',
      'Requests sent with the public form: the name, e-mail address and place that the sender gives, and what they ask for.',
      'Each question asked of IT help, who asked it, what the answer quoted and whether it helped. The team\'s figures show the questions without names. The answers stay in the browser tab.',
      'When an organisation is registered: the Google number of the account that did it, the time, what was declared and accepted, and the contact of its data protection officer.',
      'A record of who changed what in the organisation, and daily counts of the calls that an organisation makes.',
    ),
    h('Consent'),
    list(
      'Servie takes your details from Google only when you choose to sign in. Being added by an administrator does nothing until you sign in.',
      'Your organisation decides the basis on which it enters data about you, and obtains your consent where the PDPA requires it.',
      'To withdraw, leave the organisation from Your account, and tell its officer what else you want removed. Your entry and what you did in the team stay until an administrator deletes them.',
    ),
    h('Purpose and notification'),
    list(
      'Servie uses personal data to do what the team uses it for, and for nothing else. It sets no advertising or tracking cookies, has no analytics of its own and sends no e-mail.',
      'It sends text to an AI model only where your organisation has turned that on, as set out under AI below.',
    ),
    h('Access and correction'),
    list(
      'Ask your organisation for what Servie holds about you, and for corrections. Its administrators can look up, correct and export it. There is no button for this in Servie.',
      'For your sign-in account, write to the Data Protection Officer of Servie.',
    ),
    h('Accuracy'),
    p('Your name and address come from Google or from your administrator, who can correct your entry at any time.'),
    h('Protection'),
    list(
      'No table can be read from a browser. Every call is checked against the caller\'s Google account, organisation and access, and the database itself keeps each organisation\'s rows apart from the others\'.',
      'Your sign-in is kept in the browser tab and ends when the tab is closed, or after the hours that your organisation sets, 12 unless changed.',
      'The browser also remembers, on this device only, choices such as the theme and the teams of a report. They stay after you sign out, and clearing the site\'s data removes them.',
      'The page shares its web address with other sites of the operator, which the browser does not keep apart from it.',
      'The operator, and Supabase as the host, can read the whole database. Nothing in it is encrypted against them.',
    ),
    h('Retention'),
    list(
      'Servie keeps what an organisation enters until the organisation deletes it. Only the questions asked of IT help are deleted by age, after 90 days.',
      'An administrator can delete a person, an import or the whole organisation. A person who only leaves or is deactivated stays in the records.',
      'After an organisation is deleted, its web address stays taken and the counts of its calls remain. They name nobody.',
      'Servie makes no backups of its own and cannot restore anything. Copies that Supabase makes for its own recovery can hold deleted data until they expire. The operator cannot delete from them.',
    ),
    h('Transfer'),
    list(
      'The database and the sign-in records are held by Supabase in its Singapore region. Servie\'s own code runs on Supabase\'s servers, usually those nearest to you.',
      'Outside Singapore: technical logs of each request (network address, path, browser) are kept by Supabase in data centres in the European Union. Supabase\'s support staff, who may be anywhere, can reach the project when the operator asks for help or when Supabase responds to an incident.',
      'Requests pass through Cloudflare\'s network on their way to Supabase.',
      'The pages are static files served by GitHub, which sees the network address of each visitor and nothing that a team enters.',
      'Signing in is by Google, under your own account and Google\'s terms.',
      'Only where AI is on: Groq, United States, receives the text that the notice beside the switch lists.',
    ),
    h('AI'),
    list(
      'It is off until an administrator of your organisation turns it on, after a notice that names the provider and says what is sent.',
      'Where it is on, Servie sends Groq the question asked of IT help with the articles and tickets that match it, the notes of a huddle that are to be tidied, the descriptions of tickets that no rule could label, and the figures of a period.',
      'E-mail addresses, phone numbers and names are replaced before anything is sent. Names are found by the list of people and by where they stand, so the name of somebody else can remain.',
      'Groq says that it does not train models on what is sent and by default does not keep it, except for up to 30 days to look into a fault or misuse.',
    ),
    h('Data breach notification'),
    list(
      'If the operator learns of unauthorised access to data, or its loss, the operator tells the officer of each organisation affected without undue delay, and aims to do so within 24 hours.',
      'Your organisation assesses the breach and, where it is notifiable, notifies the Personal Data Protection Commission within 3 calendar days of that assessment, and the people affected where the PDPA requires.',
      'For sign-in accounts the operator does this itself.',
    ),
    h('Accountability'),
    list(
      'This notice, the terms, the data processing agreement and the source code are public.',
      'A complaint about how your organisation uses your data goes to its officer. One about Servie goes to the officer named above. You may also complain to the Personal Data Protection Commission of Singapore.',
    ),
    h('Your sign-in account'),
    p('Servie shares its sign-in with Orbit, another service of the operator. The two share the account and nothing else: neither can read what is entered in the other. Deleting the account in Orbit also ends your sign-in here. To have the account deleted from both, write to the Data Protection Officer.'),
  ],
};

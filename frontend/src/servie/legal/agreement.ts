import { LegalDocument, h, list, p } from './document';
import { AGREEMENT_VERSION } from './operator';

/** Adapted from Orbit's data processing agreement. Accepted with the terms at registration. */
export const AGREEMENT: LegalDocument = {
  title: 'Data processing agreement',
  version: AGREEMENT_VERSION,
  date: '28 December 2026',
  blocks: [
    p('This agreement is between the organisation that registers on Servie (the organisation) and the person who runs Servie (the operator). It is part of the terms. It records, in writing, that the operator processes personal data on behalf of the organisation and for its purposes, in accordance with the Personal Data Protection Act 2012 (PDPA). The operator and its Data Protection Officer are named above.'),
    h('Roles'),
    list(
      'The organisation decides what personal data is entered and what it is used for. It is the organisation under the PDPA for that data. The operator is its data intermediary.',
      'For sign-in accounts, the record of registration and the counts that keep the service within its limits, the operator acts for itself and not under this agreement.',
    ),
    h('What is processed'),
    list(
      'About the people the organisation adds: name, work e-mail address, title, job title, teams, access, and what they do in Servie.',
      'About the team\'s work: tasks, comments, leave, huddles and minutes, assets and who holds them, keys, loans and stocktakes.',
      'About tickets: what the organisation imports, with the names of people as numbers and the text cleaned of contact details as far as patterns find them.',
      'About questions asked of IT help: the question, who asked it, what the answer quoted and whether it helped.',
      'About people who send a request with the public form: name, e-mail address, place and what they ask for.',
      'Where the organisation turns AI on: the text that the notice beside the switch lists, for as long as it takes to answer.',
    ),
    h('Consent'),
    list(
      'The operator adds nobody. A person whom the organisation adds joins only by signing in.',
      'The organisation decides the basis on which it enters data, obtains consent where the PDPA requires it, and acts on a withdrawal.',
    ),
    h('Purpose and notification'),
    list(
      'The operator processes the data only to provide Servie to the organisation, as the product\'s own functions do, and on the organisation\'s instructions given through the product. The operator uses it for no purpose of its own.',
      'The operator sends none of it to an AI model unless the organisation has turned AI on. That is an instruction, and turning it off withdraws it at once.',
      'The organisation tells its people, and those who send it requests, what Servie holds about them and why.',
    ),
    h('Access, correction and accuracy'),
    list(
      'The operator lets the organisation\'s administrators look up, correct and delete its data at any time, and export it within the monthly limit that Servie states.',
      'The organisation answers requests for access and correction, and keeps its entries correct.',
    ),
    h('Protection'),
    list(
      'The operator keeps the access rules of the product in force: no table can be read from a browser, every call is checked against the caller\'s account, organisation and access, and the database keeps each organisation\'s rows apart.',
      'The operator reads an organisation\'s data only where that is needed to keep the service running or to look into a fault or a breach, and tells the organisation where it has done so.',
      'The operator, and Supabase as the host, can read the data. Nothing is encrypted against them.',
      'The pages share a web address with other sites of the operator, which the browser does not keep apart from them.',
      'The organisation gives the administrator access to few people, and they keep their Google accounts safe.',
    ),
    h('Retention'),
    list(
      'The operator keeps the data until the organisation deletes it. Only questions asked of IT help are deleted by age, after 90 days. The organisation deletes what it no longer needs.',
      'When the organisation is deleted, everything in it is deleted from the database. Its web address and the counts of its calls remain.',
      'The operator makes no backups of its own and cannot restore lost data. Copies that Supabase makes for its own recovery can hold the data until they expire. The operator cannot delete from them.',
    ),
    h('Transfer'),
    list(
      'Supabase Pte. Ltd., Singapore: the database and the sign-in records, in its Singapore region. Supabase\'s servers that run Servie\'s code are usually those nearest to the caller. Supabase, Inc., United States, and its support staff elsewhere may reach the project when the operator asks for help or when Supabase responds to an incident.',
      'Outside Singapore: Supabase keeps technical logs of each request (network address, path, browser) in data centres in the European Union.',
      'Cloudflare, Inc., United States: the network that requests pass through on their way to Supabase.',
      'GitHub, Inc., United States: serves the static pages. It receives nothing that is entered.',
      'Google: a person signs in with their own Google account, under Google\'s terms with that person.',
      'Groq, United States, only for an organisation that turns AI on: receives the text that the notice beside the switch lists, with e-mail addresses, phone numbers and the names it finds replaced.',
      'The operator relies on Supabase\'s Data Processing Addendum for the handling above, and on Groq\'s Services Agreement and Customer Data Processing Addendum for AI. The operator offers AI only after entering that agreement and satisfying itself that it gives a standard of protection comparable to the PDPA. The operator tells the organisation before adding another party.',
      'The organisation accepts these locations for its data by accepting this agreement.',
    ),
    h('Data breach notification'),
    list(
      'The operator tells the organisation\'s data protection officer, at the contact given at registration, without undue delay after learning of unauthorised access to the organisation\'s data or its loss, and aims to do so within 24 hours, with what is known then and more as it is learnt. The notice comes from the operator\'s own e-mail: Servie sends none.',
      'The organisation assesses the breach, normally within 30 days, and where it is notifiable tells the Commission within 3 calendar days of that assessment, and the people affected where the PDPA requires.',
    ),
    h('Accountability'),
    list(
      'The operator publishes its Data Protection Officer\'s contact, its privacy notice, its terms, this agreement and the source code.',
      'The organisation names a data protection officer at registration and tells the operator when the contact changes.',
    ),
    h('End'),
    p('This agreement lasts for as long as the organisation exists on Servie. Either side may end it by deleting the organisation. After that the database holds none of its data, apart from its web address and counts, and Supabase\'s copies hold it until they expire.'),
  ],
};

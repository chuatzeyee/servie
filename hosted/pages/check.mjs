// Reads every file that would be published and stops at anything that must not be: a secret, an address
// that the page has no business with, a source map, an inline script, or a policy that is not ours.
//
//   SERVIE_PROJECT_URL=... SERVIE_PUBLISHABLE_KEY=... node hosted/pages/check.mjs <folder> [--local]
import { readFile, readdir } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { policyFor, readProject } from './policy.mjs';

const TEXT = new Set(['.html', '.js', '.css', '.svg', '.json', '.txt', '.webmanifest', '.map', '.md', '.xml']);
const EXPECTED = new Set([...TEXT, '.woff2', '.ico', '.png', '.webp', '.wasm']);

const SECRETS = {
  'a secret Supabase key': /sb_secret_[A-Za-z0-9_-]+/,
  'a JSON web token': /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  'a database address': /postgres(?:ql)?:\/\/[^\s"'`]+/i,
  'a Groq key': /gsk_[A-Za-z0-9]{20,}/,
  'a GitHub token': /(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/,
  'a Google key': /AIza[A-Za-z0-9_-]{35}/,
  'a Google client secret': /GOCSPX-[A-Za-z0-9_-]{20,}/,
  'a private key': /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  'an AWS key': /AKIA[A-Z0-9]{16}/,
  'the name of a setting of the function': /SERVIE_(?:DB_URL|SIGNING_KEY)|SUPABASE_(?:SERVICE_ROLE_KEY|SECRET_KEYS?|DB_URL)|GROQ_API_KEY|service_role/,
};

/** Hosts that the pages may name, beside the project: links, namespaces and what Angular's own errors point to. */
const HOSTS = new Set([
  'github.com', 'www.w3.org', 'angular.dev', 'g.co', 'openfontlicense.org', 'scripts.sil.org', 'example.com', 'localhost',
]);
const ADDRESS = /\bhttps?:\/\/([A-Za-z0-9.-]+)(?::\d+)?/g;

export function findingsIn(name, text, project) {
  const found = Object.entries(SECRETS).filter(([, pattern]) => pattern.test(text)).map(([what]) => `${name}: ${what}`);
  for (const [address, host] of text.matchAll(ADDRESS)) {
    if (address !== project.url && !HOSTS.has(host)) found.push(`${name}: the address ${address}`);
  }
  if (/%SERVIE_[A-Z]+%/.test(text)) found.push(`${name}: not finished (finish.mjs)`);
  for (const key of text.match(/sb_publishable_[A-Za-z0-9_-]+/g) ?? []) {
    if (key !== project.key) found.push(`${name}: another project's publishable key`);
  }
  return [...new Set(found)];
}

export function findingsInPage(html, project) {
  const found = [];
  const policies = [...html.matchAll(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/g)].map((match) => match[1]);
  if (policies.length !== 1 || policies[0] !== policyFor(project)) found.push('index.html: the policy is not the one of policy.mjs');
  const policyAt = html.indexOf('Content-Security-Policy');
  const firstLoad = html.search(/<(?:script|link|style|img)\b/);
  if (firstLoad !== -1 && firstLoad < policyAt) found.push('index.html: something is loaded before the policy');
  for (const [tag, attributes] of html.matchAll(/<script\b([^>]*)>/g)) {
    if (!/\bsrc="[^":]+"/.test(attributes)) found.push(`index.html: an inline script or one from elsewhere (${tag})`);
  }
  if (/\son[a-z]+\s*=/i.test(html)) found.push('index.html: an inline event handler');
  return found;
}

async function filesIn(folder) {
  const entries = await readdir(folder, { withFileTypes: true, recursive: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath ?? entry.path, entry.name));
}

export async function check(folder, project) {
  const found = [];
  const files = await filesIn(folder);
  for (const file of files) {
    const name = relative(folder, file);
    const type = extname(file);
    if (type === '.map') found.push(`${name}: a source map`);
    if (!EXPECTED.has(type)) found.push(`${name}: a kind of file that is not expected here`);
    if (!TEXT.has(type)) continue;
    const text = await readFile(file, 'utf8');
    found.push(...findingsIn(name, text, project));
    if (name === 'index.html') found.push(...findingsInPage(text, project));
  }
  if (!files.some((file) => relative(folder, file) === 'index.html')) found.push('there is no index.html');
  return { found, files: files.length };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [folder, ...flags] = process.argv.slice(2);
  const { found, files } = await check(folder, readProject(process.env, flags.includes('--local')));
  if (found.length) {
    console.error(found.join('\n'));
    process.exit(1);
  }
  console.log(`${files} files, nothing that must not be published`);
}

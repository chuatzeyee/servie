// node --test hosted/pages/pages.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { findingsIn, findingsInPage } from './check.mjs';
import { finish } from './finish.mjs';
import { policyFor, readProject } from './policy.mjs';

const KEY = 'sb_publishable_abcdefghijklmnop';
const URL_ = 'https://abcdefghijklmnopqrst.supabase.co';
const project = { url: URL_, key: KEY };
const template = await readFile(new URL('../../frontend/src/servie/index.html', import.meta.url), 'utf8');

test('takes only a project address and a publishable key', () => {
  assert.deepEqual(readProject({ SERVIE_PROJECT_URL: URL_, SERVIE_PUBLISHABLE_KEY: KEY }), project);
  for (const url of ['', `${URL_}/`, 'http://abcdefghijklmnopqrst.supabase.co', 'https://evil.example', `${URL_}; script-src *`, 'http://127.0.0.1:55400']) {
    assert.throws(() => readProject({ SERVIE_PROJECT_URL: url, SERVIE_PUBLISHABLE_KEY: KEY }), /SERVIE_PROJECT_URL/, url);
  }
  for (const key of ['', 'sb_secret_abcdefghijklmnop', 'eyJhbGciOi.eyJyb2xlIjoi.c2lnbmF0dXJl', `${KEY}" onload="x`]) {
    assert.throws(() => readProject({ SERVIE_PROJECT_URL: URL_, SERVIE_PUBLISHABLE_KEY: key }), /SERVIE_PUBLISHABLE_KEY/, key);
  }
  assert.equal(readProject({ SERVIE_PROJECT_URL: 'http://127.0.0.1:55400', SERVIE_PUBLISHABLE_KEY: KEY }, true).url, 'http://127.0.0.1:55400');
});

test('the policy lets the page talk to the function and Supabase Auth, and to nothing else of the project', () => {
  const policy = policyFor(project);
  assert.match(policy, /connect-src https:\/\/abcdefghijklmnopqrst\.supabase\.co\/functions\/v1\/servie\/ https:\/\/abcdefghijklmnopqrst\.supabase\.co\/auth\/v1\/(;|$)/);
  assert.match(policy, /default-src 'none'; script-src 'self';/);
  assert.doesNotMatch(policy, /unsafe-eval|\*|script-src[^;]*unsafe/);
});

test('a finished page passes, once', () => {
  const page = finish(template, project);
  assert.deepEqual([...findingsIn('index.html', page, project), ...findingsInPage(page, project)], []);
  assert.throws(() => finish(page, project), /once/);
  assert.ok(findingsIn('index.html', template, project).length);
});

test('finds what must not be published', () => {
  const page = finish(template, project);
  for (const [text, what] of [
    ['x="sb_secret_abc123"', 'secret Supabase key'],
    ['a="eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZSJ9.c2lnbmF0dXJlLXg"', 'web token'],
    ['postgresql://servie_api:pw@db/postgres', 'database address'],
    ['gsk_abcdefghijklmnopqrstuv', 'Groq'],
    ['SERVIE_SIGNING_KEY', 'setting of the function'],
    ['service_role', 'setting of the function'],
    ['fetch("https://tracker.example.net/x")', 'the address'],
    ['sb_publishable_another_project_key', "another project's"],
  ]) {
    assert.ok(findingsIn('main.js', text, project).some((finding) => finding.includes(what)), text);
  }
  for (const [from, to] of [
    ["script-src 'self'", "script-src 'self' 'unsafe-inline'"],
    ['</head>', '<script>alert(1)</script></head>'],
    ['</head>', '<script src="https://cdn.example.net/x.js"></script></head>'],
    ['<body>', '<body onload="x()">'],
    ['<head>', '<head><script src="start.js"></script>'],
  ]) {
    assert.ok(findingsInPage(page.replace(from, to), project).length, to);
  }
});

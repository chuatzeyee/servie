// After `ng build --configuration servie`: writes the project, its publishable key and the policy into
// index.html. Both values are public by design and come from the environment, never from the repository.
//
//   SERVIE_PROJECT_URL=... SERVIE_PUBLISHABLE_KEY=... node hosted/pages/finish.mjs <folder> [--local]
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { policyFor, readProject } from './policy.mjs';

export function finish(html, project) {
  const values = { '%SERVIE_PROJECT%': project.url, '%SERVIE_KEY%': project.key, '%SERVIE_POLICY%': policyFor(project) };
  return Object.entries(values).reduce((page, [mark, value]) => {
    if (page.split(mark).length !== 2) throw new Error(`index.html must have ${mark} once: build again before finishing`);
    return page.replace(mark, () => value);
  }, html);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [folder, ...flags] = process.argv.slice(2);
  if (!folder) throw new Error('Say which folder: node finish.mjs frontend/dist/servie/browser');
  const page = join(folder, 'index.html');
  const project = readProject(process.env, flags.includes('--local'));
  await writeFile(page, finish(await readFile(page, 'utf8'), project));
  console.log(`${page} talks to ${project.url} and nothing else`);
}

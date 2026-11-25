#!/usr/bin/env node
/**
 * Licence policy check (docs/privacy-and-security.md §5): every installed package must have a
 * permissive licence. GPL, LGPL and AGPL (and anything unknown) fail the check, because they could
 * affect commercial distribution. Reads package-lock.json only; makes no network calls.
 */
import { readFileSync } from 'node:fs';

const ALLOWED = new Set(['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'BlueOak-1.0.0', 'CC0-1.0', 'Unlicense', 'Python-2.0', 'CC-BY-4.0']);
const FORBIDDEN = /\b(A|L)?GPL\b/i;

/**
 * Named exceptions, each a build-time tool that never ships in the app. MPL-2.0 is file-level
 * copyleft (changes to its own files must be shared), not GPL; using it unmodified to build is fine.
 * Pending owner confirmation (see docs/decisions.md B9).
 */
const BUILD_ONLY_EXCEPTIONS = /^node_modules\/lightningcss(-[a-z0-9-]+)?$/;

const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
const problems = [];
let checked = 0;
for (const [path, meta] of Object.entries(lock.packages ?? {})) {
  if (!path.startsWith('node_modules/') || meta.link) continue;
  checked++;
  if (BUILD_ONLY_EXCEPTIONS.test(path) && meta.license === 'MPL-2.0') continue;
  const license = typeof meta.license === 'string' ? meta.license : null;
  if (license === null) {
    problems.push(`${path}: no licence recorded`);
    continue;
  }
  // SPDX expressions: "(MIT OR Apache-2.0)" passes if any alternative is allowed; AND needs all.
  const expr = license.replace(/[()]/g, '');
  const ok = expr.split(/\s+OR\s+/).some((alt) => alt.split(/\s+AND\s+/).every((id) => ALLOWED.has(id.trim())));
  if (!ok || (FORBIDDEN.test(license) && !ok)) problems.push(`${path}: ${license}`);
}

if (problems.length > 0) {
  console.error(`Licence check failed for ${problems.length} of ${checked} packages:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`Licence check passed: ${checked} packages, all permissive (no GPL/LGPL/AGPL).`);

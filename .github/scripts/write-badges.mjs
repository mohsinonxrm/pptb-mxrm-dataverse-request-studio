#!/usr/bin/env node
// Writes assets/badges/*.svg from package.json (`npm run badges`, #373), points the README's badge
// lines at the version's tag, and sets package.json's `configurations.readmeUrl` for the version
// (#435): `npm run badges -- --support` for a support release, automatic on its support/X.Y
// branch (#446).
// Run it after changing the version or a badge's dependency; check-release.mjs fails when any of
// them is out of date.
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { badgeMarkdown, badges, readmeUrlFor, repositoryOf, supportBranchOf } from './badges.mjs';

const pkgText = readFileSync('package.json', 'utf8');
const pkg = JSON.parse(pkgText);
mkdirSync('assets/badges', { recursive: true });
for (const { file, svg } of badges(pkg)) {
  writeFileSync(`assets/badges/${file}`, svg);
  console.log(`assets/badges/${file}`);
}

// README: each badge line, whatever ref it points at now, becomes this version's line
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const repo = escape(repositoryOf(pkg));
const lines = badgeMarkdown(pkg);
let readme = readFileSync('README.md', 'utf8');
badges(pkg).forEach(({ file }, i) => {
  const line = new RegExp(
    `^!\\[[^\\]]*\\]\\(https://raw\\.githubusercontent\\.com/${repo}/[^)]*/assets/badges/${escape(file)}\\)$`,
    'm',
  );
  readme = readme.replace(line, lines[i]);
});
writeFileSync('README.md', readme);
console.log('README.md badge lines');

// package.json: only the readmeUrl value changes, so the file keeps its formatting. A support
// release reads its README from support/X.Y: with --support, or when run on that branch (#446).
const currentBranch = () => {
  try {
    return execSync('git rev-parse --abbrev-ref HEAD', { encoding: 'utf8' }).trim();
  } catch {
    return undefined;
  }
};
const support = process.argv.includes('--support') || currentBranch() === supportBranchOf(pkg);
const readmeUrl = readmeUrlFor(pkg, { support });
const nextPkg = pkgText.replace(/("readmeUrl":\s*)"[^"]*"/, `$1${JSON.stringify(readmeUrl)}`);
if (nextPkg !== pkgText) writeFileSync('package.json', nextPkg);
console.log(`package.json readmeUrl → ${readmeUrl}`);

// What every release must update, checked against package.json's version (#372,
// RELEASING.md): the version's shape, package-lock.json, the CHANGELOG section, the README
// badges (#373) and the bundled icon. Also builds the GitHub Release notes from the CHANGELOG
// section. Used by check-release.mjs; pure functions, so they're unit tested
// (release-checks.test.mjs). Ported from FetchXML Studio.

import { badgeMarkdown, badges, readmeUrlFor, supportBranchOf } from './badges.mjs';

/** X.Y.Z, X.Y.Z-beta.N or X.Y.Z-rc.N: the shapes release.yml publishes */
export const VERSION_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-(beta|rc)\.(0|[1-9]\d*))?$/;

export const isPrerelease = (version) => version.includes('-');

/** The CHANGELOG's `## [name] - date` headings, in order, with their bodies */
export function changelogSections(changelog) {
  const sections = [];
  for (const line of changelog.split(/\r?\n/)) {
    // `## [name]`, `## [name] - YYYY-MM-DD`, and anything after the date (`(stable)`, `[YANKED]`)
    const heading = /^## \[([^\]]+)\](.*)$/.exec(line);
    if (heading) {
      sections.push({ name: heading[1], date: /^\s+-\s+(\S+)/.exec(heading[2])?.[1], body: [] });
    } else if (sections.length > 0) {
      sections[sections.length - 1].body.push(line);
    }
  }
  return sections.map((s) => ({ ...s, body: s.body.join('\n').trim() }));
}

const isIsoDate = (date) =>
  /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') &&
  !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) &&
  new Date(`${date}T00:00:00Z`).toISOString().startsWith(date);

/**
 * Problems with the release metadata, or [] when it's consistent.
 * @param {{ pkg: any, lock: any, changelog: string, readme: string, badgeFiles: Record<string, string | undefined>, branch?: string }} files
 *   badgeFiles: assets/badges/<file> contents by file name (undefined when missing); branch: the
 *   branch being checked or merged into, when known (it decides a stable release's readmeUrl, #446)
 */
export function checkReleaseFiles({ pkg, lock, changelog, readme, badgeFiles, branch }) {
  const problems = [];
  const version = pkg.version;
  if (!VERSION_PATTERN.test(version ?? '')) {
    problems.push(`package.json version "${version}" isn't X.Y.Z, X.Y.Z-beta.N or X.Y.Z-rc.N.`);
  }
  if (lock?.version !== version || lock?.packages?.['']?.version !== version) {
    problems.push(
      `package-lock.json has ${lock?.version} / ${lock?.packages?.['']?.version}, not ${version}. Set the version with \`npm version ${version} --no-git-tag-version\`.`,
    );
  }
  const sections = changelogSections(changelog);
  if (sections[0]?.name !== 'Unreleased') {
    problems.push('CHANGELOG.md must start with a `## [Unreleased]` section.');
  }
  // A second [Unreleased] (left by a forward merge) would strand its entries: they'd reach
  // neither a release section nor the notes.
  const unreleased = sections.filter((s) => s.name === 'Unreleased').length;
  if (unreleased > 1) {
    problems.push(
      `CHANGELOG.md has ${unreleased} [Unreleased] sections: merge them into the one at the top.`,
    );
  }
  const released = sections.find((s) => s.name !== 'Unreleased');
  if (released?.name !== version) {
    problems.push(
      `CHANGELOG.md's newest release section is [${released?.name}], not [${version}]. Rename [Unreleased] to \`## [${version}] - YYYY-MM-DD\` and add an empty [Unreleased] above it.`,
    );
  } else {
    if (!isIsoDate(released.date)) {
      problems.push(
        `CHANGELOG.md's [${version}] section needs a date: \`## [${version}] - YYYY-MM-DD\`.`,
      );
    }
    if (!/^\s*- /m.test(released.body)) {
      problems.push(`CHANGELOG.md's [${version}] section has no entries.`);
    }
  }
  const duplicates = sections.filter((s) => s.name === version).length;
  if (duplicates > 1) problems.push(`CHANGELOG.md has ${duplicates} [${version}] sections.`);
  // README badges: files in assets/badges/ generated from package.json, linked from the README
  // (PPTB's README viewer blocks img.shields.io)
  const stale = badges(pkg)
    .filter(({ file, svg }) => badgeFiles?.[file] !== svg)
    .map(({ file }) => file);
  if (stale.length > 0) {
    problems.push(`assets/badges/ is out of date (${stale.join(', ')}): run \`npm run badges\`.`);
  }
  // PPTB's details page reads configurations.readmeUrl: this version's README (#435). A stable
  // release reads main, or support/X.Y for a support release (#446); on those branches only their
  // own is right, elsewhere (a feature branch, a tag build) either is.
  const onMain = readmeUrlFor(pkg);
  const onSupport = readmeUrlFor(pkg, { support: true });
  const accepted = isPrerelease(version ?? '')
    ? [onMain]
    : branch === supportBranchOf(pkg)
      ? [onSupport]
      : branch === 'main'
        ? [onMain]
        : [onMain, onSupport];
  if (!accepted.includes(pkg.configurations?.readmeUrl)) {
    problems.push(
      `package.json configurations.readmeUrl isn't ${accepted.join(' or ')}: run \`npm run badges\`` +
        ` (with \`-- --support\` for a support release).`,
    );
  }
  // Each badge on a line of its own: an image inside a link shows as raw Markdown in PPTB (#412)
  const readmeLines = new Set(readme.split(/\r?\n/).map((l) => l.trim()));
  const missing = badgeMarkdown(pkg).filter((line) => !readmeLines.has(line));
  if (missing.length > 0) {
    problems.push(
      `README.md doesn't show these badges, each on a line of its own: ${missing.join(' ')}`,
    );
  }
  // A link whose text is an image or code: PPTB's README viewer shows it as raw Markdown (#412)
  const formattedLinks = readme.match(/\[(!\[[^\]]*\]\([^)]*\)|`[^`\]]*`)\]\([^)]*\)/g) ?? [];
  if (formattedLinks.length > 0) {
    problems.push(
      `README.md has links around an image or code, which PPTB's README viewer shows as raw Markdown: ${formattedLinks.join(' ')}`,
    );
  }
  // Any img.shields.io URL (an inline or reference-style image, or an <img>), outside code;
  // a mention in the text without the URL is fine
  const prose = readme.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  if (/https?:\/\/img\.shields\.io/i.test(prose)) {
    problems.push(
      "README.md uses img.shields.io, which PPTB's README viewer blocks: use the badges in assets/badges/.",
    );
  }
  return problems;
}

/** The icon the build must bundle at dist/icons/icon.svg (vite.config.ts toolIcon) */
export const expectedIconSource = (version) =>
  isPrerelease(version) ? 'icons/icon-insider.svg' : 'icons/icon.svg';

/**
 * The GitHub Release notes: the PPTB requirement, then the version's CHANGELOG section (its
 * own lead paragraph, entries and `[#n]` link definitions). release.yml appends GitHub's
 * generated list of PRs and the compare link.
 * @param {{ pkg: any, changelog: string, repository: string }} input
 */
export function releaseNotes({ pkg, changelog, repository }) {
  const version = pkg.version;
  const section = changelogSections(changelog).find((s) => s.name === version);
  if (!section) throw new Error(`CHANGELOG.md has no [${version}] section.`);
  const minApi = pkg.features?.minAPI;
  const parts = [];
  if (minApi) {
    parts.push(`> **Requires Power Platform ToolBox ${minApi} or later** (\`minAPI\` ${minApi}).`);
  }
  parts.push(section.body);
  parts.push(
    `See [CHANGELOG.md](https://github.com/${repository}/blob/v${version}/CHANGELOG.md) for earlier versions.`,
  );
  return `${parts.join('\n\n')}\n`;
}

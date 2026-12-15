#!/usr/bin/env node
// Fails when an installed artifact points at a sibling artifact with a repo-relative path
// (`claude/references/...`). After install the files live under `~/.claude/`, so a
// repo-relative runtime pointer resolves against the user's cwd and does not exist.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = 'claude';
const SCAN_DIRS = ['agents', 'commands', 'skills', 'references'];
const SCAN_FILES = ['CLAUDE.md'];

// Repo-relative path not already prefixed by `~/.claude/` or another path segment.
const REPO_RELATIVE =
  /(?<![\w/.~])claude\/(?:references|skills|agents|commands)\//;

// Lines that name repo layout descriptively rather than point at an installed file.
const ALLOWED_LINES = [
  /\*\*Exclusion clause \(operational/,
  /\*\*Documentation-primary classification:\*\*/,
  /Operational `\.md` files are tool artifacts/,
  /\*\*Operational files are not user documentation\.\*\*/,
  /\*\*Format-change protocol:\*\*/,
  /\*\*Phase C:\*\* DM synthesises Tracebloom's findings/,
];

function markdownFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.md'))
    .map((e) => join(e.parentPath ?? e.path, e.name));
}

const files = [
  ...SCAN_DIRS.flatMap((d) => markdownFiles(join(ROOT, d))),
  ...SCAN_FILES.map((f) => join(ROOT, f)),
];

const violations = [];
for (const file of files) {
  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((line, i) => {
      if (
        REPO_RELATIVE.test(line) &&
        !ALLOWED_LINES.some((re) => re.test(line))
      ) {
        violations.push(`${file}:${i + 1}`);
      }
    });
}

if (violations.length > 0) {
  process.stderr.write(
    `Repo-relative claude/... pointers found in installed artifacts (use ~/.claude/...):\n${violations.map((v) => `  ${v}`).join('\n')}\n`,
  );
  process.exit(1);
}

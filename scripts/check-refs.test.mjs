import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkSkill, githubSlug } from './check-refs.mjs';

/** A minimal skill tree. `files` overrides or adds paths relative to the root. */
function fixture(files = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'check-refs-'));
  const base = {
    'SKILL.md': [
      '# Skill',
      'Load `references/backend-database.md` and `references/frontend-data-layer.md`, `frontend-ui-interaction.md`, `frontend-app-shell-and-quality.md`, `frontend-ux.md`, `apple-hig.md`.',
      'See [Scope](#scope-always-apply).',
      '## Scope (always apply)',
      '### Section numbers',
      '| Group | File | Sections |',
      '|---|---|---|',
      '| Frontend | `frontend-data-layer.md` | §1–1 |',
      '| | `frontend-ui-interaction.md` | §2–2 |',
      '| | `frontend-app-shell-and-quality.md` | §3–3 |',
      '| | `frontend-ux.md` | §4–4 |',
      '| Own | `backend-database.md` | |',
      '---',
      '',
    ].join('\n'),
    'README.md': '# Readme\n',
    'references/backend-database.md': '# DB\n## 1. Naming\n## 3. Types\n### 3.1 Getting types out\nSee §3.1 and §1.\n',
    'references/frontend-data-layer.md': '# FE data\n## 1. Folders\nSee §4.\n',
    'references/frontend-ui-interaction.md': '# FE UI\n## 2. Styling\n',
    'references/frontend-app-shell-and-quality.md': '# FE shell\n## 3. Shell\n',
    'references/frontend-ux.md': '# FE UX\n## 4. Decisions\n',
    'references/apple-hig.md': '# HIG\nSee `hig-lookup.md` and `buttons.md › Style`.\n',
    'references/hig-lookup.md': '# Lookup\n| [Buttons](hig/buttons.md) | `buttons.md` |\n',
    'references/hig/buttons.md': '# Buttons\n## Style\nSee [Style](#style) and [Lookup](../hig-lookup.md).\n',
  };
  for (const [rel, text] of Object.entries({ ...base, ...files })) {
    if (text === null) continue;
    const full = path.join(root, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, text);
  }
  return root;
}

function run(files) {
  const root = fixture(files);
  try {
    return checkSkill(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('a clean tree passes', () => {
  const { failures } = run();
  assert.deepEqual(failures, []);
});

test('GitHub slugs keep one hyphen per space', () => {
  assert.equal(githubSlug('Versioning & Documentation Policy (always apply)'), 'versioning--documentation-policy-always-apply');
  assert.equal(githubSlug('Mobile (iOS, iPadOS)'), 'mobile-ios-ipados');
});

test('a section reference to a missing section fails', () => {
  const { failures } = run({ 'references/debugging.md': '# Debug\nSee `backend-database.md` §7.\n' });
  assert.ok(failures.some((f) => f.includes('backend-database.md has no section 7')), failures.join('\n'));
});

test('a frontend reference to the wrong frontend file fails and names the right one', () => {
  const { failures } = run({ 'references/debugging.md': '# Debug\nSee `frontend-ux.md` §3.\n' });
  assert.ok(failures.some((f) => f.includes('frontend-ux.md has no section 3 (§3 is in frontend-app-shell-and-quality.md)')), failures.join('\n'));
});

test('a bare § in a frontend file resolves across the shared sequence', () => {
  assert.deepEqual(run().failures, []);
  const { failures } = run({ 'references/frontend-data-layer.md': '# FE data\n## 1. Folders\nSee §9.\n' });
  assert.ok(failures.some((f) => f.includes('no section 9 in the frontend files')), failures.join('\n'));
});

test('a bare § continuing a list takes the file named before it', () => {
  const ok = run({ 'references/debugging.md': '# Debug\nSee `backend-database.md` §1, §3 and §3.1.\n' });
  assert.deepEqual(ok.failures.filter((f) => !f.includes('debugging.md: not named')), []);
  const bad = run({ 'references/debugging.md': '# Debug\n## 1. One\nSee `backend-database.md` §1, §5.\n' });
  assert.ok(bad.failures.some((f) => f.includes('backend-database.md has no section 5')), bad.failures.join('\n'));
});

test('a bare § after other words means the containing file', () => {
  const { failures } = run({ 'references/debugging.md': '# Debug\n## 1. One\nSee `backend-database.md` §3 for types, then (§2).\n' });
  assert.ok(failures.some((f) => f.includes('no section 2 in debugging.md')), failures.join('\n'));
});

test('"§N in `file.md`" points at that file', () => {
  const { failures } = run({ 'references/debugging.md': '# Debug\nSee §8 in `backend-database.md`.\n' });
  assert.ok(failures.some((f) => f.includes('backend-database.md has no section 8')), failures.join('\n'));
});

test('shorthand like "database §3" fails', () => {
  const { failures } = run({ 'references/debugging.md': '# Debug\n## 3. Three\nSee database §3.\n' });
  assert.ok(failures.some((f) => f.includes('"database §3" is shorthand')), failures.join('\n'));
});

test('a bare § in SKILL.md with no file is ambiguous', () => {
  const { failures } = run({ 'README.md': '# Readme\nSee §2.\n' });
  assert.ok(failures.some((f) => f.includes('bare §2 with no file named before it')), failures.join('\n'));
});

test('a missing path fails', () => {
  const { failures } = run({ 'README.md': '# Readme\nCopy `templates/missing.md`.\n' });
  assert.ok(failures.some((f) => f.includes('path templates/missing.md')), failures.join('\n'));
});

test('a dead anchor fails', () => {
  const { failures } = run({ 'README.md': '# Readme\n[x](SKILL.md#no-such-heading)\n' });
  assert.ok(failures.some((f) => f.includes('no heading with anchor #no-such-heading')), failures.join('\n'));
});

test('a HIG citation to a missing heading fails', () => {
  const { failures } = run({ 'references/apple-hig.md': '# HIG\nSee `hig-lookup.md` and `buttons.md › Colour`.\n' });
  assert.ok(failures.some((f) => f.includes('no heading "Colour" in buttons.md')), failures.join('\n'));
});

test('a HIG page missing from the lookup fails', () => {
  const { failures } = run({ 'references/hig/sheets.md': '# Sheets\n' });
  assert.ok(failures.some((f) => f.includes('references/hig/sheets.md: not listed')), failures.join('\n'));
});

test('a reference file named nowhere fails', () => {
  const { failures } = run({ 'references/orphan-notes.md': '# Orphan\n' });
  assert.ok(failures.some((f) => f.startsWith('orphan-notes.md: not named')), failures.join('\n'));
});

test('the section map must match the headings and list numbered files', () => {
  const { failures } = run({ 'references/frontend-ux.md': '# FE UX\n## 4. Decisions\n## 5. Memory\n', 'references/debugging.md': '# D\n## 1. One\n' });
  assert.ok(failures.some((f) => f.includes('frontend-ux.md is §4–4; its headings are §4–5')), failures.join('\n'));
  assert.ok(failures.some((f) => f.includes("debugging.md has numbered sections but isn't in the section map")), failures.join('\n'));
});

test('SKILL.md over 500 lines fails, over 450 warns', () => {
  const long = (n) => '# Skill\n' + 'x\n'.repeat(n);
  assert.ok(run({ 'SKILL.md': long(510) }).failures.some((f) => f.includes('the cap is 500')));
  assert.ok(run({ 'SKILL.md': long(460) }).warnings.some((w) => w.includes('keep it under 450')));
});

test('API item N beyond the list fails', () => {
  const arch = '# Arch\n## API design conventions\n1. one\n2. two\n## Next\n';
  const { failures } = run({ 'references/backend-architecture.md': arch, 'references/debugging.md': '# D\nSee API item 3 in `backend-architecture.md`.\n' });
  assert.ok(failures.some((f) => f.includes('API item 3: backend-architecture.md lists 2')), failures.join('\n'));
});

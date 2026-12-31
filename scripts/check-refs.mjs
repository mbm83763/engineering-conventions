#!/usr/bin/env node
/**
 * check-refs.mjs: checks that the skill's cross-references resolve.
 *
 *   node scripts/check-refs.mjs [skill-root]
 *
 * - Paths: `references/…`, `templates/…`, `global/…`, `evals/…`, `docs/images/…` and bare
 *   reference-file names (`backend-database.md`) exist.
 * - Section references: `file.md` §N, §N–M, §N.M, lists (§3–9, §11) and "§N in `file.md`" point
 *   at a real `## N.` / `### N.M` heading. A bare §N continues a list after a file, or else means
 *   the containing file.
 * - OWASP references: `file.md` A03 points at a file with an "A03 …" heading.
 * - Every top-level reference file is named in SKILL.md itself, because Claude may read only part of
 *   a file it finds through another file. A template may be named in either.
 * - `page.md › Heading` citations name a real HIG page and heading.
 * - Relative Markdown links and #anchors resolve (GitHub's heading slugs).
 * - "API item N" is within the numbered API design conventions in backend-architecture.md.
 * - Size: SKILL.md stays under 500 lines (warning above 450). Its body, which is what Claude Code loads,
 *   stays under 13,000 characters, so all of it fits in the 5,000 tokens kept after compaction (these
 *   files run at about 2.7 characters per token). A reference file stays under 28,000.
 *
 * Read-only, no network, no dependencies. Exit 0 when clean, 1 on any failure.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OWN_FILE_PREFIXES = /^(backend|frontend|mobile|desktop|contracts|firmware|security|reviewing|testing|analytics|product|debugging|tooling|git-and|apple-hig)/;
const SKILL_LINES_WARN = 450;
const SKILL_LINES_MAX = 500;
const SKILL_BODY_CHARS_MAX = 13_000;
const REFERENCE_CHARS_MAX = 28_000;

// ---------------------------------------------------------------------------
// Markdown helpers
// ---------------------------------------------------------------------------

/** Lines with fenced code blocks blanked out, so line numbers stay true. */
export function stripFences(text) {
  let inFence = false;
  return text.split(/\r?\n/).map((line) => {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      return '';
    }
    return inFence ? '' : line;
  });
}

/** GitHub's heading anchor: lowercase, drop punctuation except - and _, each space becomes a hyphen. */
export function githubSlug(text) {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
    .trim()
    .replace(/\s/g, '-');
}

/** Headings of a Markdown file: text, level, line, slug (with GitHub's -1, -2 suffixes for repeats). */
export function headingsOf(text) {
  const seen = new Map();
  const out = [];
  stripFences(text).forEach((line, i) => {
    const m = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (!m) return;
    const base = githubSlug(m[2]);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.push({ level: m[1].length, text: m[2].trim(), line: i + 1, slug: n === 0 ? base : `${base}-${n}` });
  });
  return out;
}

/** Section numbers ("3", "3.1") declared by `## 3. Title` / `### 3.1 Title` headings. */
export function sectionNumbersOf(text) {
  const nums = new Set();
  for (const h of headingsOf(text)) {
    if (h.level < 2) continue;
    const m = h.text.match(/^(\d+(?:\.\d+)*)\.?(\s|$)/);
    if (m) nums.add(m[1]);
  }
  return nums;
}

function walk(dir, filter) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full, filter) : filter(full) ? [full] : [];
  });
}

// ---------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------

export function checkSkill(root) {
  const failures = [];
  const warnings = [];
  const stats = { sectionRefs: 0, owaspRefs: 0, links: 0, paths: 0, citations: 0 };
  const rel = (f) => path.relative(root, f).split(path.sep).join('/');
  const fail = (file, line, msg) => failures.push(`${rel(file)}:${line}: ${msg}`);

  const refDir = path.join(root, 'references');
  const higDir = path.join(refDir, 'hig');
  const read = (f) => readFileSync(f, 'utf8');
  const cache = new Map();
  const textOf = (f) => (cache.has(f) ? cache.get(f) : cache.set(f, existsSync(f) ? read(f) : null).get(f));

  const topRefs = existsSync(refDir) ? readdirSync(refDir).filter((n) => n.endsWith('.md')) : [];
  const higPages = existsSync(higDir) ? readdirSync(higDir).filter((n) => n.endsWith('.md')) : [];
  const templates = walk(path.join(root, 'templates'), () => true);

  const ownFiles = [
    path.join(root, 'SKILL.md'),
    path.join(root, 'README.md'),
    ...topRefs.map((n) => path.join(refDir, n)),
    ...templates.filter((f) => f.endsWith('.md')),
    ...walk(path.join(root, 'evals'), (f) => /\.(md|ya?ml)$/.test(f) && !rel(f).startsWith('evals/results/') && !rel(f).includes('/files/')),
    ...walk(path.join(root, 'docs'), (f) => f.endsWith('.md')),
    ...walk(path.join(root, 'global'), (f) => f.endsWith('.md')),
  ].filter((f) => existsSync(f));
  const higFiles = higPages.map((n) => path.join(higDir, n));

  /** Where a bare reference-file name lives: references/ or templates/. */
  const resolveRefFile = (name) => {
    const cleaned = name.replace(/^references\//, '');
    if (cleaned.includes('/')) return path.join(root, cleaned);
    const inRefs = path.join(refDir, cleaned);
    if (existsSync(inRefs)) return inRefs;
    const tpl = templates.find((t) => path.basename(t) === cleaned);
    return tpl ?? inRefs;
  };

  const numbersOf = (file) => sectionNumbersOf(textOf(file) ?? '');
  // --- Section references ---------------------------------------------------
  // Words that only appear before a bare § as a shortened file name ("topics §5").
  const stemParts = new Set(topRefs.flatMap((n) => n.replace(/\.md$/, '').split('-')).filter((w) => w.length > 2));
  const FILE_RE = /(?:references\/)?([a-z0-9][a-z0-9-]*\.md)/g;
  const SECTION_RE = /§\s?(\d+(?:\.\d+)*)(?:\s?[–-]\s?(\d+))?/g;

  for (const file of ownFiles) {
    const lines = stripFences(read(file));
    const containing = path.basename(file);
    const isSkillDoc = file === path.join(root, 'SKILL.md') || file === path.join(root, 'README.md') || rel(file).startsWith('evals/') || rel(file).startsWith('docs/') || rel(file).startsWith('global/');

    lines.forEach((line, i) => {
      const files = [...line.matchAll(FILE_RE)].map((m) => ({ kind: 'file', name: m[1], start: m.index, end: m.index + m[0].length }));
      const secs = [...line.matchAll(SECTION_RE)].map((m) => ({ kind: 'sec', from: m[1], to: m[2], start: m.index, end: m.index + m[0].length }));
      const items = [...files, ...secs].sort((a, b) => a.start - b.start);
      items.forEach((item, idx) => {
        if (item.kind !== 'sec') return;
        stats.sectionRefs += 1;
        let target = null;
        const after = line.slice(item.end).match(/^\s*(?:in|of)\s+`?(?:references\/)?([a-z0-9][a-z0-9-]*\.md)/);
        if (after) target = after[1];
        else if (idx > 0) {
          const prev = items[idx - 1];
          const gap = line.slice(prev.end, item.start);
          if (prev.kind === 'file' && /^[`\s]*$/.test(gap)) target = prev.name;
          else if (prev.kind === 'sec' && prev.target && /^[\s,;/]*(?:(?:and|or|&)\s*)?$/.test(gap)) target = prev.target;
        }
        item.target = target;
        const nums = item.to ? range(item.from, item.to) : [item.from];
        if (target) {
          const tf = resolveRefFile(target);
          if (!existsSync(tf)) return fail(file, i + 1, `§${item.from} points at ${target}, which doesn't exist`);
          const have = numbersOf(tf);
          for (const n of nums) {
            if (!have.has(n)) fail(file, i + 1, `${target} has no section ${n}`);
          }
          return;
        }
        const word = line.slice(0, item.start).match(/([A-Za-z]+)\s*$/)?.[1]?.toLowerCase();
        if (word && word !== 'and' && stemParts.has(word)) {
          return fail(file, i + 1, `"${word} §${item.from}" is shorthand; name the file (\`…${word}….md\` §${item.from})`);
        }
        if (isSkillDoc) return fail(file, i + 1, `bare §${item.from} with no file named before it`);
        const have = numbersOf(file);
        for (const n of nums) if (!have.has(n)) fail(file, i + 1, `no section ${n} in ${containing}`);
      });
    });
  }

  // --- OWASP references: `file.md` A03, `file.md` A04 and A07 --------------------
  const OWASP_RE = /`(?:references\/)?([a-z0-9][a-z0-9-]*\.md)`\s((?:A\d\d(?:\s?(?:\/|,|and)\s?)?)+)/g;
  for (const file of ownFiles) {
    stripFences(read(file)).forEach((line, i) => {
      for (const m of line.matchAll(OWASP_RE)) {
        const heads = headingsOf(textOf(resolveRefFile(m[1])) ?? '').map((h) => h.text);
        for (const id of m[2].match(/A\d\d/g)) {
          stats.owaspRefs += 1;
          if (!heads.some((h) => h.startsWith(`${id} `))) fail(file, i + 1, `${m[1]} has no ${id} section`);
        }
      }
    });
  }

  // --- Paths ----------------------------------------------------------------------
  const PATH_RE = /`((?:references|templates|global|evals|docs\/images|scripts)\/[^`\s]+)`/g;
  const BARE_RE = /`([a-z0-9][a-z0-9-]*\.md)`/g;
  for (const file of ownFiles) {
    stripFences(read(file)).forEach((line, i) => {
      for (const m of line.matchAll(PATH_RE)) {
        const p = m[1].replace(/[#?].*$/, '').replace(/[.,;:]+$/, '');
        if (/[<>*{}]/.test(p)) continue;
        stats.paths += 1;
        if (!existsSync(path.join(root, p))) fail(file, i + 1, `path ${p} doesn't exist`);
      }
      for (const m of line.matchAll(BARE_RE)) {
        if (!OWN_FILE_PREFIXES.test(m[1])) continue;
        stats.paths += 1;
        if (!existsSync(resolveRefFile(m[1])) && !higPages.includes(m[1])) fail(file, i + 1, `${m[1]} doesn't exist in references/`);
      }
    });
  }

  // --- Markdown links and anchors -----------------------------------------------
  const LINK_RE = /!?\[(?:[^\]\[]|\[[^\]]*\])*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  for (const file of [...ownFiles, ...higFiles]) {
    stripFences(read(file)).forEach((line, i) => {
      const noCode = line.replace(/`[^`]*`/g, (s) => ' '.repeat(s.length));
      for (const m of noCode.matchAll(LINK_RE)) {
        const target = m[1].replace(/^<|>$/g, '');
        if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
        stats.links += 1;
        const [p, anchor] = target.split('#');
        const dest = p ? path.resolve(path.dirname(file), decodeURIComponent(p)) : file;
        if (!existsSync(dest)) {
          fail(file, i + 1, `link to ${target}: file not found`);
          continue;
        }
        if (anchor && dest.endsWith('.md')) {
          const slugs = new Set(headingsOf(textOf(dest)).map((h) => h.slug));
          if (!slugs.has(anchor.toLowerCase())) fail(file, i + 1, `link to ${target}: no heading with anchor #${anchor}`);
        }
      }
    });
  }

  // --- HIG citations ----------------------------------------------------------------
  const CITE_RE = /`([a-z0-9][a-z0-9-]*\.md) › ([^`]+)`/g;
  for (const file of ownFiles) {
    stripFences(read(file)).forEach((line, i) => {
      for (const m of line.matchAll(CITE_RE)) {
        if (m[1] === 'page.md') continue; // the format itself, as in "cite as `page.md › Heading`"
        stats.citations += 1;
        const page = path.join(higDir, m[1]);
        if (!existsSync(page)) {
          fail(file, i + 1, `citation ${m[1]} › ${m[2]}: no such HIG page`);
          continue;
        }
        const heads = headingsOf(textOf(page)).map((h) => h.text.replace(/\*\*/g, ''));
        for (const part of m[2].split(' › ')) {
          if (!heads.includes(part.trim())) fail(file, i + 1, `citation ${m[1]} › ${m[2]}: no heading "${part.trim()}" in ${m[1]}`);
        }
      }
    });
  }

  // --- Size, orphans --------------------------------------------------------------
  const skillPath = path.join(root, 'SKILL.md');
  const skill = textOf(skillPath) ?? '';
  const skillLines = skill.split(/\r?\n/);
  const lineCount = skill.endsWith('\n') ? skillLines.length - 1 : skillLines.length;
  if (lineCount > SKILL_LINES_MAX) fail(skillPath, lineCount, `SKILL.md has ${lineCount} lines; the cap is ${SKILL_LINES_MAX}`);
  else if (lineCount > SKILL_LINES_WARN) warnings.push(`SKILL.md has ${lineCount} lines; keep it under ${SKILL_LINES_WARN}`);
  stats.skillLines = lineCount;

  // Line endings differ between checkouts, so count characters without the \r.
  const chars = (text) => text.replace(/\r/g, '').length;
  const body = chars(skill.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, ''));
  if (body > SKILL_BODY_CHARS_MAX) fail(skillPath, 1, `SKILL.md has ${body} characters after the frontmatter; the cap is ${SKILL_BODY_CHARS_MAX}. Move detail to a reference file`);
  stats.skillChars = body;
  for (const name of topRefs) {
    const n = chars(textOf(path.join(refDir, name)));
    if (n > REFERENCE_CHARS_MAX) fail(path.join(refDir, name), 1, `${n} characters; the cap is ${REFERENCE_CHARS_MAX}. Split it by when each part is needed`);
  }

  const named = (text, name) => text.includes(name);
  const firstLevel = topRefs.filter((n) => named(skill, n));
  for (const name of topRefs) if (!named(skill, name)) failures.push(`${name}: not named in SKILL.md`);
  for (const name of templates.map((t) => path.basename(t))) {
    if (named(skill, name)) continue;
    const viaRef = firstLevel.some((n) => named(textOf(path.join(refDir, n)), name));
    if (!viaRef) failures.push(`${name}: not named in SKILL.md or in a reference file SKILL.md names`);
  }

  // --- API items --------------------------------------------------------------------
  const arch = textOf(path.join(refDir, 'backend-architecture.md'));
  if (arch) {
    const lines = stripFences(arch);
    const start = lines.findIndex((l) => /^## API design conventions/.test(l));
    const end = lines.findIndex((l, i) => i > start && /^## /.test(l));
    const count = start < 0 ? 0 : lines.slice(start, end < 0 ? undefined : end).filter((l) => /^\d+\.\s/.test(l)).length;
    for (const file of ownFiles) {
      stripFences(read(file)).forEach((line, i) => {
        for (const m of line.matchAll(/API item (\d+)/g)) {
          const n = Number(m[1]);
          if (n < 1 || n > count) fail(file, i + 1, `API item ${n}: backend-architecture.md lists ${count} API design conventions`);
        }
      });
    }
  }

  return { failures, warnings, stats };
}

function range(from, to) {
  const a = Number(from);
  const b = Number(to);
  if (from.includes('.') || !(b >= a)) return [from, to];
  return Array.from({ length: b - a + 1 }, (_, k) => String(a + k));
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
  const { failures, warnings, stats } = checkSkill(root);
  for (const w of warnings) console.warn(`warning: ${w}`);
  for (const f of failures) console.error(f);
  console.log(
    `checked ${stats.sectionRefs} section references, ${stats.owaspRefs} OWASP references, ${stats.paths} paths, ${stats.links} links, ${stats.citations} HIG citations; ` +
      `SKILL.md ${stats.skillLines} lines, ${stats.skillChars} characters; ${failures.length} failure(s)`,
  );
  process.exit(failures.length ? 1 : 0);
}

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
 *   the containing file (the four frontend files share one sequence, §1–29).
 * - The "Section numbers" map in SKILL.md matches the headings, and lists every numbered file.
 * - Every top-level reference file and template is named in SKILL.md or in a file SKILL.md names.
 * - Every page in references/hig/ is listed in references/hig-lookup.md.
 * - `page.md › Heading` citations name a real HIG page and heading.
 * - Relative Markdown links and #anchors resolve (GitHub's heading slugs).
 * - "API item N" is within the numbered API design conventions in backend-architecture.md.
 * - SKILL.md stays under 500 lines (warning above 450).
 *
 * Read-only, no network, no dependencies. Exit 0 when clean, 1 on any failure.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FRONTEND_GROUP = ['frontend-data-layer.md', 'frontend-ui-interaction.md', 'frontend-app-shell-and-quality.md', 'frontend-ux.md'];
const OWN_FILE_PREFIXES = /^(backend|frontend|mobile|desktop|contracts|firmware|security|analytics|product|debugging|tooling|git-and|apple-hig|hig-lookup)/;
const SKILL_LINES_WARN = 450;
const SKILL_LINES_MAX = 500;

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
  const stats = { sectionRefs: 0, links: 0, paths: 0, citations: 0 };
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
    ...topRefs.filter((n) => n !== 'hig-lookup.md').map((n) => path.join(refDir, n)),
    ...templates.filter((f) => f.endsWith('.md')),
    ...walk(path.join(root, 'evals'), (f) => /\.(md|ya?ml)$/.test(f) && !rel(f).startsWith('evals/results/') && !rel(f).includes('/files/')),
    ...walk(path.join(root, 'docs'), (f) => f.endsWith('.md')),
    ...walk(path.join(root, 'global'), (f) => f.endsWith('.md')),
  ].filter((f) => existsSync(f));
  const generatedFiles = [...higPages.map((n) => path.join(higDir, n)), path.join(refDir, 'hig-lookup.md')].filter((f) => existsSync(f));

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
  const frontendNumbers = () => {
    const all = new Map();
    for (const n of FRONTEND_GROUP) for (const num of numbersOf(path.join(refDir, n))) all.set(num, n);
    return all;
  };

  // --- Section references ---------------------------------------------------
  const sectionTableRange = (file, lines) => {
    if (path.basename(file) !== 'SKILL.md' || path.dirname(file) !== root) return [0, -1];
    const start = lines.findIndex((l) => /^### Section numbers/.test(l));
    if (start < 0) return [0, -1];
    const end = lines.findIndex((l, i) => i > start && /^---\s*$/.test(l));
    return [start, end < 0 ? lines.length : end];
  };

  // Words that only appear before a bare § as a shortened file name ("topics §5").
  const stemParts = new Set(topRefs.flatMap((n) => n.replace(/\.md$/, '').split('-')).filter((w) => w.length > 2));
  const FILE_RE = /(?:references\/)?([a-z0-9][a-z0-9-]*\.md)/g;
  const SECTION_RE = /§\s?(\d+(?:\.\d+)*)(?:\s?[–-]\s?(\d+))?/g;

  for (const file of ownFiles) {
    const lines = stripFences(read(file));
    const [tStart, tEnd] = sectionTableRange(file, lines);
    const containing = path.basename(file);
    const isSkillDoc = file === path.join(root, 'SKILL.md') || file === path.join(root, 'README.md') || rel(file).startsWith('evals/') || rel(file).startsWith('docs/') || rel(file).startsWith('global/');

    lines.forEach((line, i) => {
      if (i >= tStart && i <= tEnd) return;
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
            if (!have.has(n)) {
              const owner = FRONTEND_GROUP.includes(target) ? frontendNumbers().get(n) : null;
              fail(file, i + 1, `${target} has no section ${n}${owner ? ` (§${n} is in ${owner})` : ''}`);
            }
          }
          return;
        }
        const word = line.slice(0, item.start).match(/([A-Za-z]+)\s*$/)?.[1]?.toLowerCase();
        if (word && word !== 'and' && stemParts.has(word)) {
          return fail(file, i + 1, `"${word} §${item.from}" is shorthand; name the file (\`…${word}….md\` §${item.from})`);
        }
        if (isSkillDoc) return fail(file, i + 1, `bare §${item.from} with no file named before it`);
        const have = FRONTEND_GROUP.includes(containing) ? new Set(frontendNumbers().keys()) : numbersOf(file);
        for (const n of nums) if (!have.has(n)) fail(file, i + 1, `no section ${n} in ${FRONTEND_GROUP.includes(containing) ? 'the frontend files' : containing}`);
      });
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
  for (const file of [...ownFiles, ...generatedFiles]) {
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

  // --- SKILL.md: size, section map, orphans ---------------------------------------
  const skillPath = path.join(root, 'SKILL.md');
  const skill = textOf(skillPath) ?? '';
  const skillLines = skill.split(/\r?\n/);
  const lineCount = skill.endsWith('\n') ? skillLines.length - 1 : skillLines.length;
  if (lineCount > SKILL_LINES_MAX) fail(skillPath, lineCount, `SKILL.md has ${lineCount} lines; the cap is ${SKILL_LINES_MAX}`);
  else if (lineCount > SKILL_LINES_WARN) warnings.push(`SKILL.md has ${lineCount} lines; keep it under ${SKILL_LINES_WARN}`);
  stats.skillLines = lineCount;

  const [mStart, mEnd] = sectionTableRange(skillPath, skillLines);
  const mapText = mStart <= mEnd ? skillLines.slice(mStart, mEnd + 1).join('\n') : '';
  if (existsSync(skillPath) && mapText) {
    for (const name of FRONTEND_GROUP) {
      const m = mapText.match(new RegExp('`' + name.replace(/\./g, '\\.') + '`\\s*\\|\\s*§(\\d+)[–-](\\d+)'));
      const nums = [...numbersOf(path.join(refDir, name))].filter((n) => !n.includes('.')).map(Number);
      if (!m) {
        fail(skillPath, mStart + 1, `section map has no range for ${name}`);
        continue;
      }
      const lo = Math.min(...nums);
      const hi = Math.max(...nums);
      if (Number(m[1]) !== lo || Number(m[2]) !== hi) fail(skillPath, mStart + 1, `section map says ${name} is §${m[1]}–${m[2]}; its headings are §${lo}–${hi}`);
    }
    for (const name of topRefs) {
      if (numbersOf(path.join(refDir, name)).size === 0) continue;
      if (!mapText.includes('`' + name + '`')) fail(skillPath, mStart + 1, `${name} has numbered sections but isn't in the section map`);
    }
  }

  const named = (text, name) => text.includes(name);
  const firstLevel = topRefs.filter((n) => named(skill, n));
  for (const name of [...topRefs, ...templates.map((t) => path.basename(t))]) {
    if (named(skill, name)) continue;
    const viaRef = firstLevel.some((n) => named(textOf(path.join(refDir, n)), name));
    if (!viaRef) failures.push(`${name}: not named in SKILL.md or in a reference file SKILL.md names`);
  }

  // --- HIG pages listed in the lookup -------------------------------------------
  const lookup = textOf(path.join(refDir, 'hig-lookup.md'));
  if (higPages.length && lookup !== null) {
    for (const name of higPages) if (!lookup.includes('`' + name + '`')) failures.push(`references/hig/${name}: not listed in references/hig-lookup.md`);
  } else if (higPages.length) failures.push('references/hig/ exists but references/hig-lookup.md is missing');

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
    `checked ${stats.sectionRefs} section references, ${stats.paths} paths, ${stats.links} links, ${stats.citations} HIG citations; ` +
      `SKILL.md ${stats.skillLines} lines; ${failures.length} failure(s)`,
  );
  process.exit(failures.length ? 1 : 0);
}

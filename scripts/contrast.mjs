#!/usr/bin/env node
/**
 * contrast.mjs: WCAG 2.x contrast for a Tailwind v4 / shadcn token file, in light and dark.
 *
 *   node scripts/contrast.mjs src/globals.css [--pair fg:bg[:min]]...
 *
 * Reads the custom properties on `:root` (light) and `.dark` (dark). Values may be oklch(),
 * hex, rgb()/rgba(), hsl()/hsla(), a bare HSL triplet, or var(--x). Colours with alpha are
 * composited over the pair's background (and a translucent background over `--background`).
 *
 * Pairs checked in both modes:
 *   foreground on background                          4.5:1
 *   X-foreground on X, for every X that has one        4.5:1
 *   muted-foreground on background and card           4.5:1
 *   input and ring on background                      3:1   (WCAG 1.4.11: control borders, focus)
 *   border on background                              shown, not enforced (decorative divider)
 *   --pair fg:bg[:min]                                 4.5:1 unless min is given
 *
 * Also fails when a colour token on :root has no .dark override (frontend-ui-interaction.md §7), and
 * when there is no pair to check at all. A colour token that is in no pair is named in a note.
 * Read-only, no network, no dependencies. Exit 0 when every pair passes, 1 otherwise.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ---------------------------------------------------------------------------
// Colour parsing (all colours become gamma-encoded sRGB 0..1 plus alpha)
// ---------------------------------------------------------------------------

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const encode = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const decode = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

function num(token, percentScale = 1) {
  if (token === undefined || token === 'none') return 0;
  const t = token.trim();
  if (t.endsWith('%')) return (parseFloat(t) / 100) * percentScale;
  const v = parseFloat(t);
  if (Number.isNaN(v)) throw new Error(`not a number: ${token}`);
  return v;
}

function hueDeg(token) {
  const t = (token ?? '0').trim();
  if (t === 'none') return 0;
  const v = parseFloat(t);
  if (t.endsWith('rad')) return (v * 180) / Math.PI;
  if (t.endsWith('turn')) return v * 360;
  if (t.endsWith('grad')) return v * 0.9;
  return v;
}

/** OKLCH (L 0..1, C, h degrees) to gamma-encoded sRGB, clipped to the gamut. */
export function oklchToSrgb(L, C, h) {
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return lin.map((c) => clamp01(encode(clamp01(c))));
}

function hslToSrgb(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  return [0, 8, 4].map((n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))));
}

/** Splits "a b c / d" or "a, b, c, d" into [components, alpha]. */
function parts(inner) {
  const [main, alpha] = inner.split('/');
  const comps = main.trim().split(/[\s,]+/).filter(Boolean);
  if (alpha === undefined && comps.length === 4) return [comps.slice(0, 3), comps[3]];
  return [comps, alpha?.trim()];
}

/** Parses one colour value. Returns { rgb: [r,g,b] 0..1, alpha } or throws. */
export function parseColor(value) {
  const v = value.trim().toLowerCase();
  let m;
  if ((m = v.match(/^#([0-9a-f]{3,8})$/))) {
    let hex = m[1];
    if (hex.length === 3 || hex.length === 4) hex = [...hex].map((c) => c + c).join('');
    if (hex.length !== 6 && hex.length !== 8) throw new Error(`bad hex ${value}`);
    const n = (i) => parseInt(hex.slice(i, i + 2), 16) / 255;
    return { rgb: [n(0), n(2), n(4)], alpha: hex.length === 8 ? n(6) : 1 };
  }
  if ((m = v.match(/^oklch\((.*)\)$/))) {
    const [[L, C, h], a] = parts(m[1]);
    return { rgb: oklchToSrgb(num(L, 1), num(C, 0.4), hueDeg(h)), alpha: a === undefined ? 1 : clamp01(num(a)) };
  }
  if ((m = v.match(/^rgba?\((.*)\)$/))) {
    const [[r, g, b], a] = parts(m[1]);
    const ch = (t) => clamp01(t.trim().endsWith('%') ? num(t) : num(t) / 255);
    return { rgb: [ch(r), ch(g), ch(b)], alpha: a === undefined ? 1 : clamp01(num(a)) };
  }
  if ((m = v.match(/^hsla?\((.*)\)$/)) || (m = v.match(/^(-?[\d.]+(?:deg)?\s+[\d.]+%\s+[\d.]+%(?:\s*\/\s*[\d.]+%?)?)$/))) {
    const [[h, s, l], a] = parts(m[1]);
    return { rgb: hslToSrgb(hueDeg(h), num(s), num(l)), alpha: a === undefined ? 1 : clamp01(num(a)) };
  }
  if (v === 'white') return { rgb: [1, 1, 1], alpha: 1 };
  if (v === 'black') return { rgb: [0, 0, 0], alpha: 1 };
  if (v === 'transparent') return { rgb: [0, 0, 0], alpha: 0 };
  throw new Error(`unsupported colour value: ${value}`);
}

const over = (fg, bg) => ({ rgb: fg.rgb.map((c, i) => fg.alpha * c + (1 - fg.alpha) * bg.rgb[i]), alpha: 1 });

export function luminance(rgb) {
  const [r, g, b] = rgb.map(decode);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(fgRgb, bgRgb) {
  const a = luminance(fgRgb);
  const b = luminance(bgRgb);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// ---------------------------------------------------------------------------
// CSS token parsing
// ---------------------------------------------------------------------------

/** Custom properties declared in rule blocks, grouped as light (:root) and dark (.dark). */
export function parseTokens(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const light = new Map();
  const dark = new Map();
  const stack = [];
  let buf = '';
  for (const ch of text) {
    if (ch === '{') {
      stack.push(buf.trim());
      buf = '';
    } else if (ch === '}') {
      flush(buf, stack.at(-1));
      stack.pop();
      buf = '';
    } else if (ch === ';') {
      flush(buf, stack.at(-1));
      buf = '';
    } else buf += ch;
  }
  function flush(decl, selector) {
    const m = decl.trim().match(/^(--[\w-]+)\s*:\s*([\s\S]+)$/);
    if (!m || !selector) return;
    if (/\.dark\b/.test(selector)) dark.set(m[1], m[2].trim());
    else if (/:root\b/.test(selector)) light.set(m[1], m[2].trim());
  }
  return { light, dark };
}

function resolve(name, vars, seen = new Set()) {
  if (seen.has(name)) throw new Error(`var() cycle at ${name}`);
  seen.add(name);
  const raw = vars.get(name);
  if (raw === undefined) return undefined;
  const m = raw.match(/^var\(\s*(--[\w-]+)\s*(?:,\s*([\s\S]+))?\)$/);
  if (!m) return raw;
  return resolve(m[1], vars, seen) ?? m[2]?.trim();
}

const looksLikeColour = (v) => /^(#|oklch\(|rgba?\(|hsla?\(|var\(|-?[\d.]+(deg)?\s+[\d.]+%\s+[\d.]+%)/i.test(v.trim());

// ---------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------

export function checkCss(css, extraPairs = []) {
  const { light, dark } = parseTokens(css);
  const rows = [];
  const failures = [];
  const notes = [];

  for (const [name, value] of light) {
    if (looksLikeColour(value) && !dark.has(name) && dark.size > 0) failures.push(`${name} has no .dark override`);
  }
  if (dark.size === 0) notes.push('no .dark block found; dark mode not checked');

  const names = new Set([...light.keys(), ...dark.keys()].map((n) => n.slice(2)));
  const pairs = [];
  const add = (fg, bg, min, enforced = true) => {
    if (names.has(fg) && names.has(bg) && !pairs.some((p) => p.fg === fg && p.bg === bg)) pairs.push({ fg, bg, min, enforced });
  };
  add('foreground', 'background', 4.5);
  for (const n of [...names].sort()) if (n.endsWith('-foreground')) add(n, n.replace(/-foreground$/, ''), 4.5);
  add('muted-foreground', 'background', 4.5);
  add('muted-foreground', 'card', 4.5);
  add('input', 'background', 3);
  add('ring', 'background', 3);
  add('border', 'background', 3, false);
  for (const p of extraPairs) {
    if (!names.has(p.fg) || !names.has(p.bg)) failures.push(`--pair ${p.fg}:${p.bg}: token not found`);
    else {
      const i = pairs.findIndex((q) => q.fg === p.fg && q.bg === p.bg);
      if (i >= 0) pairs.splice(i, 1);
      pairs.push({ ...p, enforced: true });
    }
  }

  if (pairs.length === 0) failures.push('no pair to check: no --background/--foreground or --X/--X-foreground on :root or .dark');
  const covered = new Set(pairs.flatMap((p) => [p.fg, p.bg]));
  const unchecked = [...light].filter(([name, value]) => looksLikeColour(value) && !covered.has(name.slice(2))).map(([name]) => name);
  if (unchecked.length) notes.push(`not checked, in no pair: ${unchecked.join(', ')} (add a -foreground token or --pair fg:bg)`);

  const modes = [['light', light]];
  if (dark.size) modes.push(['dark', new Map([...light, ...dark])]);
  for (const [mode, vars] of modes) {
    const colour = (name) => parseColor(resolve(`--${name}`, vars));
    const base = mode === 'dark' ? { rgb: [0, 0, 0], alpha: 1 } : { rgb: [1, 1, 1], alpha: 1 };
    for (const p of pairs) {
      try {
        let page = vars.has('--background') ? colour('background') : base;
        if (page.alpha < 1) page = over(page, base);
        let bg = colour(p.bg);
        if (bg.alpha < 1) bg = over(bg, page);
        const fg = over(colour(p.fg), bg);
        const ratio = contrastRatio(fg.rgb, bg.rgb);
        const pass = ratio >= p.min;
        rows.push({ mode, fg: p.fg, bg: p.bg, ratio, min: p.min, result: !p.enforced ? 'info' : pass ? 'pass' : 'FAIL' });
        if (p.enforced && !pass) failures.push(`${mode}: --${p.fg} on --${p.bg} is ${ratio.toFixed(2)}:1, below ${p.min}:1`);
      } catch (e) {
        rows.push({ mode, fg: p.fg, bg: p.bg, ratio: NaN, min: p.min, result: 'ERROR' });
        failures.push(`${mode}: --${p.fg} on --${p.bg}: ${e.message}`);
      }
    }
  }
  return { rows, failures, notes };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const files = [];
  const pairs = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--pair') {
      const spec = argv[++i] ?? '';
      const [fg, bg, min] = spec.replace(/--/g, '').split(':');
      if (!fg || !bg) throw new Error(`--pair needs fg:bg[:min], got "${spec}"`);
      pairs.push({ fg, bg, min: min ? Number(min) : 4.5 });
    } else files.push(argv[i]);
  }
  if (files.length !== 1) throw new Error('usage: node contrast.mjs <globals.css> [--pair fg:bg[:min]]...');
  return { file: files[0], pairs };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { file, pairs } = parseArgs(process.argv.slice(2));
    const { rows, failures, notes } = checkCss(readFileSync(file, 'utf8'), pairs);
    const width = Math.max(...rows.map((r) => `--${r.fg} on --${r.bg}`.length), 10);
    console.log(`${'mode'.padEnd(6)}${'pair'.padEnd(width + 2)}${'ratio'.padStart(8)}${'min'.padStart(6)}  result`);
    for (const r of rows) {
      const ratio = Number.isNaN(r.ratio) ? '-' : `${r.ratio.toFixed(2)}:1`;
      console.log(`${r.mode.padEnd(6)}${`--${r.fg} on --${r.bg}`.padEnd(width + 2)}${ratio.padStart(8)}${String(r.min).padStart(6)}  ${r.result}`);
    }
    for (const n of notes) console.log(`note: ${n}`);
    for (const f of failures) console.error(`FAIL ${f}`);
    console.log(`${rows.length} checks, ${failures.length} failure(s)`);
    process.exit(failures.length ? 1 : 0);
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
}

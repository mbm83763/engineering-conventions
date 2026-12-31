import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkCss, contrastRatio, parseColor, parseTokens } from './contrast.mjs';

const ratio = (fg, bg) => contrastRatio(parseColor(fg).rgb, parseColor(bg).rgb);
const close = (actual, expected, places = 2) => assert.equal(actual.toFixed(places), expected.toFixed(places));

test('black on white is 21:1', () => close(ratio('#000', '#fff'), 21));

test('oklch(1 0 0) is white and oklch(0 0 0) is black', () => {
  assert.deepEqual(parseColor('oklch(1 0 0)').rgb.map((c) => Math.round(c * 255)), [255, 255, 255]);
  assert.deepEqual(parseColor('oklch(0 0 0)').rgb.map((c) => Math.round(c * 255)), [0, 0, 0]);
});

test('#777777 on white is 4.48:1, a failure', () => {
  close(ratio('#777777', '#ffffff'), 4.48);
  assert.ok(ratio('#777777', '#ffffff') < 4.5);
});

test('shadcn neutral muted-foreground oklch(0.556 0 0) on white passes at about 4.74:1', () => {
  const r = ratio('oklch(0.556 0 0)', 'oklch(1 0 0)');
  assert.ok(r >= 4.5 && Math.abs(r - 4.74) < 0.02, `got ${r}`);
});

test('rgb, hsl, percent lightness and a bare HSL triplet parse', () => {
  assert.deepEqual(parseColor('rgb(255 0 0)').rgb, [1, 0, 0]);
  assert.deepEqual(parseColor('rgba(0, 0, 255, 0.5)'), { rgb: [0, 0, 1], alpha: 0.5 });
  close(ratio('hsl(0 0% 0%)', 'hsl(0 0% 100%)'), 21);
  close(ratio('0 0% 0%', '0 0% 100%'), 21);
  close(ratio('oklch(0% 0 0)', 'oklch(100% 0 0)'), 21);
});

test('alpha is composited over the background', () => {
  const { rows } = checkCss(`:root { --background: #ffffff; --foreground: oklch(0 0 0 / 50%); }`);
  const row = rows.find((r) => r.fg === 'foreground');
  // 50% black over white is #808080 (128): 3.95:1
  assert.ok(Math.abs(row.ratio - 3.95) < 0.03, `got ${row.ratio}`);
  assert.equal(row.result, 'FAIL');
});

test('var() chains resolve, and .dark inherits what it does not override', () => {
  const css = `:root { --gray-9: #111111; --foreground: var(--gray-9); --background: #fff; }
               .dark { --background: #000; --foreground: #fafafa; --gray-9: #eee; }`;
  const { rows, failures } = checkCss(css);
  assert.equal(failures.length, 0, failures.join('\n'));
  assert.equal(rows.filter((r) => r.fg === 'foreground').length, 2);
});

test('a colour token with no .dark override fails', () => {
  const { failures } = checkCss(`:root { --background: #fff; --foreground: #000; --brand: #0055cc; }
                                 .dark { --background: #000; --foreground: #fff; }`);
  assert.ok(failures.some((f) => f.includes('--brand has no .dark override')), failures.join('\n'));
});

test('X-foreground on X pairs are found, input and ring use 3:1, border is info only', () => {
  const { rows } = checkCss(`:root { --background: #fff; --foreground: #000; --brand: #0055cc; --brand-foreground: #fff;
                             --input: #767676; --ring: #767676; --border: #eeeeee; }`);
  assert.ok(rows.some((r) => r.fg === 'brand-foreground' && r.bg === 'brand' && r.min === 4.5));
  assert.equal(rows.find((r) => r.fg === 'input').min, 3);
  assert.equal(rows.find((r) => r.fg === 'input').result, 'pass');
  assert.equal(rows.find((r) => r.fg === 'border').result, 'info');
});

test('an extra --pair is checked with its own minimum', () => {
  const css = `:root { --background: #fff; --foreground: #000; --success: #22aa55; }`;
  const { failures } = checkCss(css, [{ fg: 'success', bg: 'background', min: 4.5 }]);
  assert.ok(failures.some((f) => f.includes('--success on --background')), failures.join('\n'));
  assert.equal(checkCss(css, [{ fg: 'success', bg: 'background', min: 2 }]).failures.length, 0);
});

test('an unparseable value is reported, not skipped', () => {
  const { failures, rows } = checkCss(`:root { --background: #fff; --foreground: color-mix(in oklab, red, blue); }`);
  assert.ok(failures.some((f) => f.includes('unsupported colour value')), failures.join('\n'));
  assert.equal(rows[0].result, 'ERROR');
});

test('tokens are read from :root and .dark inside @layer, comments ignored', () => {
  const { light, dark } = parseTokens(`@layer base { :root { /* --x: red; */ --a: #fff; } .dark { --a: #000; } }`);
  assert.equal(light.get('--a'), '#fff');
  assert.equal(dark.get('--a'), '#000');
  assert.equal(light.has('--x'), false);
});

test('a file with nothing to check fails instead of passing on 0 checks', () => {
  const { rows, failures } = checkCss(':root { --success: #0a0; } .dark { --success: #0f0; }');
  assert.equal(rows.length, 0);
  assert.match(failures.join(), /no pair to check/);
});

test('a colour token that no pair covers is named', () => {
  const { failures, notes } = checkCss(':root { --background: #fff; --foreground: #000; --success: #0a0; --radius: 4px; }');
  assert.deepEqual(failures, []);
  assert.ok(notes.some((n) => /not checked/.test(n) && n.includes('--success') && !n.includes('--radius')), notes.join());
});

test('the token sample in frontend-ui-interaction.md passes', () => {
  const doc = readFileSync(new URL('../references/frontend-ui-interaction.md', import.meta.url), 'utf8');
  const { rows, failures } = checkCss(doc.match(/```css\r?\n\/\* globals\.css \*\/([\s\S]*?)```/)[1]);
  assert.deepEqual(failures, []);
  assert.equal(rows.length, 4);   // brand and success, light and dark
});

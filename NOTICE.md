# Notice

## Apple's Human Interface Guidelines

The pages in `references/hig/` (all except `liquid-glass.md`) and the page summaries in
`references/hig-lookup.md` are Apple Inc.'s text. They are reproduced from Apple's public
[Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/)
for AI-assisted design review, with a link to the source page at the top of each file. This
skill is not affiliated with or endorsed by Apple. This repository's own terms do not apply to
that text.

Whether publishing the full text is permitted is a question for a lawyer, not for this file.
The upstream repository's notice says the same.

The pages were copied unchanged from
[dickwu/apple-design-skill](https://github.com/dickwu/apple-design-skill) at commit
`e24b9f7477ec02df51f5e0fbfa00a75ae2e670d9` (2026-12-10). That repository generated them from
developer.apple.com on 2026-10-28: 123 pages for iOS, iPadOS and macOS, with guidance only for
tvOS, visionOS and watchOS omitted.

## Files from dickwu/apple-design-skill (MIT)

From the same commit:

| Path | How it was used |
|---|---|
| `references/hig/liquid-glass.md` | Copied unchanged. A hand-written guide by that project, not Apple's text. It mentions a `code-audit.md` that this skill doesn't carry |
| `references/hig-lookup.md` | Copied unchanged. Its format and the generator are MIT; its summaries are Apple's text (above) |
| `scripts/pull-hig.mjs` | Copied unchanged. Regenerates the two items above |
| `references/apple-hig.md` | Written for this skill. The always-load set, the "load by what is on screen" table and the citation rules are adapted from that project's `SKILL.md` |
| `scripts/check-refs.mjs`, `scripts/contrast.mjs` | Written for this skill after that project's scripts of the same names. No code was copied |

The MIT License that covers those files:

```text
MIT License

Copyright (c) 2026 Peilin Wu

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

// Unit tests for the chat Markdown parser and the run/composer helpers.
// Run: node scripts/test_chat_markdown.mjs
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Inside node_modules, so the bundle resolves the project's own React.
const outDir = await mkdtemp(path.join(root, 'node_modules', '.chat-test-'));
after(() => rm(outDir, { recursive: true, force: true }));

await build({
  stdin: {
    contents: `
      export * from './src/components/chat/markdown';
      export { findRunAnswer, sanitizeMessages } from './src/components/chat/types';
      export { isStaleReinjection } from './src/components/chat/AutoGrowComposer';
      export { createElement } from 'react';
      export { renderToStaticMarkup } from 'react-dom/server';`,
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  packages: 'external',
  jsx: 'automatic',
  outfile: path.join(outDir, 'chat.mjs'),
});
const chat = await import(pathToFileURL(path.join(outDir, 'chat.mjs')).href);
const { expandCitationBracket, parseInlineTokens } = chat;

const nav = { onOpenPerson() {}, onOpenArtifact() {}, onPlayBranchFilm() {}, onPlayPersonFilm() {} };
const sources = (...nums) => nums.map((index) => ({ index, kind: 'source', title: `Bron ${index}` }));
const upTo = (n) => sources(...Array.from({ length: n }, (_, i) => i + 1));

const html = (text, citations = []) =>
  chat.renderToStaticMarkup(chat.createElement(chat.EditorialProse, { text, nav, citations, lang: 'nl' }));
const strip = (markup) => markup.replace(/<br\/?>/g, '\n').replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'");
const badges = (markup) => [...markup.matchAll(/aria-label="Bron (\d+):/g)].map((m) => Number(m[1]));
/** Visible prose without the badge numbers. */
const prose = (markup) => strip(markup.replace(/<button[^>]*aria-label="Bron \d+:.*?<\/button>/g, ''));
const bold = (markup) => [...markup.matchAll(/<strong[^>]*>(.*?)<\/strong>/g)].map((m) => prose(m[1]));

test('bold sentence with an inline person chip and citations inside', () => {
  const out = html(
    'Volgens zijn dossier trouwde [[person:demo-root|Hendrik Bakker]] (1828-1887) in Delft eerst met **Maria de Vries** (7 augustus 1852) en daarna met haar zus **[[person:demo-p2|Anna de Vries]] (3 juni 1865) [1, 2]. Hij trouwde dus met zijn schoonzus**.',
    upTo(2),
  );
  assert.equal(
    prose(out),
    'Volgens zijn dossier trouwde Hendrik Bakker (1828-1887) in Delft eerst met Maria de Vries (7 augustus 1852) en daarna met haar zus Anna de Vries (3 juni 1865). Hij trouwde dus met zijn schoonzus.',
  );
  assert.deepEqual(bold(out), [
    'Maria de Vries',
    'Anna de Vries (3 juni 1865). Hij trouwde dus met zijn schoonzus',
  ]);
  assert.deepEqual(badges(out), [1, 2]);
});

test('list items that start with a bold chip', () => {
  const cases = [
    [
      '- **[[person:demo-p3|Pieter Jansen]] (link naar zijn vader Jan):** trouwde in 1856 met Clara Visser en na haar dood in 1861 met haar zus Johanna [87, 88].',
      'Pieter Jansen (link naar zijn vader Jan): trouwde in 1856 met Clara Visser en na haar dood in 1861 met haar zus Johanna.',
      'Pieter Jansen (link naar zijn vader Jan):',
      [87, 88],
    ],
    [
      '- **[[person:demo-p4|Klara Vermeulen]]:** trouwde in 1835 met haar volle neef, dominee Lucas Vermeulen [101].',
      'Klara Vermeulen: trouwde in 1835 met haar volle neef, dominee Lucas Vermeulen.',
      'Klara Vermeulen:',
      [101],
    ],
    [
      '- **[[person:demo-p5|Bram Smit]]:** trouwde in 1911 met zijn volle nicht Martha Brouwer [58].',
      'Bram Smit: trouwde in 1911 met zijn volle nicht Martha Brouwer.',
      'Bram Smit:',
      [58],
    ],
  ];
  for (const [input, text, strong, nums] of cases) {
    const found = html(input, sources(...nums));
    assert.equal(prose(found), text);
    assert.deepEqual(bold(found), [strong]);
    assert.deepEqual(badges(found), nums);
    // The same line without matching sources: no dead bracket, same prose.
    const dead = html(input, upTo(5));
    assert.equal(strip(dead), text);
    assert.deepEqual(badges(dead), []);
  }
});

test('expandCitationBracket', () => {
  const cases = {
    '[5]': [5],
    '[1, 2]': [1, 2],
    '[87, 88]': [87, 88],
    '[36, 37]': [36, 37],
    '[1–3]': [1, 2, 3],
    '[1-3]': [1, 2, 3],
    '[1-3, 7; 9]': [1, 2, 3, 7, 9],
    '[ref:4]': [4],
    '[sic]': null,
    '[onleesbaar]': null,
    '[1828]': null,
    '[0]': null,
    '[]': null,
  };
  for (const [raw, expected] of Object.entries(cases)) {
    assert.deepEqual(expandCitationBracket(raw), expected, raw);
  }
});

test('citations: ranges, neighbours and partly dead brackets', () => {
  assert.deepEqual(badges(html('Zie [1–3].', upTo(3))), [1, 2, 3]);
  assert.deepEqual(badges(html('Zie [1] [2], [3].', upTo(3))), [1, 2, 3]);
  assert.deepEqual(badges(html('Zie [36, 37].', sources(36, 37))), [36, 37]);
  assert.deepEqual(badges(html('Zie [2, 101].', upTo(3))), [2]);
  // Without an explicit index, the position in the list counts.
  assert.deepEqual(badges(html('Zie [2].', [{ kind: 'source', title: 'A' }, { kind: 'source', title: 'B' }])), [2]);
});

test('dead citations disappear without leaving gaps; ordinary brackets stay', () => {
  assert.equal(strip(html('In Delft [101], daarna Tiel [41] en Buren ([99]).')), 'In Delft, daarna Tiel en Buren.');
  assert.equal(strip(html('[101] Eerst Delft.')), 'Eerst Delft.');
  assert.equal(
    strip(html('Hij schreef "Backer" [sic] en [onleesbaar] in [1828] [101].')),
    'Hij schreef &quot;Backer&quot; [sic] en [onleesbaar] in [1828].',
  );
});

test('every chip kind works inside bold and italic', () => {
  const kinds = ['person:x', 'artifact:x', 'source:x', 'story:x', 'film:branch:x', 'film:person:x', 'doc:/a.pdf', 'x'];
  for (const kind of kinds) {
    for (const mark of ['**', '*', '***']) {
      assert.equal(strip(html(`Zie ${mark}[[${kind}|De Naam]] hier${mark}.`)), 'Zie De Naam hier.', mark + kind);
    }
  }
  assert.equal(strip(html('[[person:demo-root|**Jan**]] en [[person:jan-de-vries]]')), 'Jan en Jan de vries');
});

test('nesting order does not matter', () => {
  const tree = (s) => parseInlineTokens(s);
  assert.deepEqual(tree('**a *b* c**'), [
    { type: 'strong', children: [
      { type: 'text', value: 'a ' },
      { type: 'em', children: [{ type: 'text', value: 'b' }] },
      { type: 'text', value: ' c' },
    ] },
  ]);
  assert.equal(tree('***a* b**')[0].type, 'strong');
  assert.equal(tree('***a** b*')[0].type, 'em');
  assert.deepEqual(tree('**`a**b`**'), [{ type: 'strong', children: [{ type: 'code', value: 'a**b' }] }]);
  const link = tree('**[De *akte*](https://example.org/a_(1).pdf)**')[0].children[0];
  assert.equal(link.href, 'https://example.org/a_(1).pdf');
  assert.equal(link.children[1].type, 'em');
  assert.equal(strip(html('[klik](javascript:alert(1)) hier')), 'klik hier');
  assert.equal(strip(html('Backer [sic](zo gespeld)')), 'Backer [sic](zo gespeld)');
  assert.deepEqual(parseInlineTokens('**over twee\nregels**')[0].children.map((n) => n.type), ['text', 'break', 'text']);
});

test('no star leaks from any mix of markers, chips and citations', () => {
  const parts = ['**', '*', '***', '****', ' ', 'woord', '[[person:demo-root|Jan]]', '[1, 2]', '[101]', '.', ':', '(', ')', '`c`', '[sic]', '\n'];
  let seed = 7;
  const next = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let i = 0; i < 20000; i++) {
    const input = Array.from({ length: 2 + next(9) }, () => parts[next(parts.length)]).join('');
    const count = (nodes) => nodes.map((n) => ('children' in n ? count(n.children) : (n.value ?? '') + (n.word ?? '') + (n.punct ?? ''))).join('');
    const text = count(parseInlineTokens(input, (n) => n < 10));
    assert.ok(!text.includes('*'), `${JSON.stringify(input)} -> ${JSON.stringify(text)}`);
    assert.ok(!text.includes('[101]') && !text.includes('[['), input);
    // Words are never lost either.
    assert.equal(text.split('woord').length, input.split('woord').length, input);
  }
});

test('the genealogical birth star is content, not emphasis', () => {
  assert.equal(strip(html('Jan (*1828) en Piet (* 3 mei 1830) in **Tiel**')), 'Jan (*1828) en Piet (* 3 mei 1830) in Tiel');
  assert.equal(strip(html('*1852 was een mooi jaar*')), '1852 was een mooi jaar');
});

test('a chip that is still streaming never shows raw brackets', () => {
  const full = 'Zie **[[person:demo-p2|Anna de Vries]]** nu';
  for (let i = 1; i <= full.length; i++) {
    const text = strip(html(full.slice(0, i)));
    if (i >= 'Zie **[[person:'.length) assert.ok(!/\[\[|\*|person:/.test(text), text);
  }
});

test('findRunAnswer never returns the previous answer', () => {
  const session = chat.sanitizeMessages([
    { id: 'u1', role: 'user', text: 'a' },
    { id: 'a1', role: 'assistant', text: 'oud', status: 'completed', runId: 'r1' },
    { id: 'u2', role: 'user', text: 'b' },
    { id: 'a2', role: 'assistant', text: '', status: 'running', runId: 'r2' },
  ]);
  assert.equal(chat.findRunAnswer(session, { runId: 'r2' }).id, 'a2');
  assert.equal(chat.findRunAnswer(session.slice(0, 2), { runId: 'r2' }), undefined);
  assert.equal(chat.findRunAnswer(session.slice(0, 2), { knownAnswers: ['a1'] }), undefined);
  // The browser and the server give the same answer different ids; the run id links them.
  assert.equal(chat.findRunAnswer(session.slice(0, 2), { knownAnswers: ['a-local', 'r1'] }), undefined);
  assert.equal(chat.findRunAnswer(session, { knownAnswers: ['a1'] }).id, 'a2');
  assert.equal(chat.sanitizeMessages([{ id: 'x', role: 'assistant', status: 'error' }])[0].error, true);
});

test('late keyboard commits of sent text are recognised, new typing is not', () => {
  const sent = { text: 'Wie was zijn schoonzus', at: 1000 };
  const stale = (value, now = 1200, inputType = 'insertCompositionText') =>
    chat.isStaleReinjection(value, sent, now, inputType);
  assert.equal(stale('Wie was zijn schoonzus'), true);
  assert.equal(stale('schoonzus '), true);
  assert.equal(stale('s'), false);
  assert.equal(stale('En zijn broer'), false);
  assert.equal(stale('Wie was zijn schoonzus', 9000), false);
  assert.equal(stale('Wie was zijn schoonzus', 1200, 'insertFromPaste'), false);
  assert.equal(chat.isStaleReinjection('x', null, 0), false);
});

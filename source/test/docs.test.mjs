// The documentation against the code: the counts of worlds, the file maps, the
// link parameters, the ?dbg= switches and the keys. Each claim lives in several
// files (README, docs, AGENTS.md, template, dictionary), and these tests fail
// when one of them falls behind the source.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const src = path.join(root, 'source/src');
const read = (file) => readFileSync(path.join(root, file), 'utf8');
const sourceFiles = readdirSync(src).filter((file) => file.endsWith('.js')).sort();
const sourceText = sourceFiles.map((file) => readFileSync(path.join(src, file), 'utf8')).join('\n');

const catalogue = (() => {
  const files = ['constants.js', 'math.js', 'time.js', 'kepler.js', 'data.js', 'bodies.js'];
  const context = vm.createContext({});
  vm.runInContext(`${files.map((file) => readFileSync(path.join(src, file), 'utf8')).join('\n')}
    buildBodies(); globalThis.out = { BODY, MOONS, PROBES };`, context);
  return context.out;
})();

/** Every number written before `pattern` in `text`. */
const numbersBefore = (text, pattern) => [...text.matchAll(new RegExp(`\\b(\\d+)[ -]${pattern}`, 'g'))].map((m) => Number(m[1]));

test('the number of worlds, moons, probes and planets is the same in every document', () => {
  const { BODY, MOONS, PROBES } = catalogue;
  const ofType = (...types) => BODY.filter((body) => types.includes(body.meta[0])).length;
  const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
  const documents = ['README.md', 'docs/TECHNICAL.md', 'docs/CONTROLS.md', 'source/template.html', 'source/src/i18n.js'];
  for (const file of documents) {
    const text = read(file);
    // "66 worlds", "66 tracked worlds", "66-world picker", "all 66 worlds" (not "1 world unit")
    const worlds = [...numbersBefore(text, '(?:tracked )?worlds?\\b(?! unit)'), ...[...text.matchAll(/\ball (\d+)\b/g)].map((m) => Number(m[1]))];
    assert.ok(worlds.length, `${file} names no number of worlds`);
    for (const n of worlds) assert.equal(n, BODY.length, `${file}: ${n} worlds, the catalogue has ${BODY.length}`);
    for (const n of numbersBefore(text, '(?:tracked )?moons\\b')) assert.equal(n, MOONS.length, `${file}: ${n} moons`);
    for (const m of text.matchAll(/\b(\d+|[a-z]+) (?:historic )?(?:probes|spacecraft)\b/g)) {
      const n = words.includes(m[1]) ? words.indexOf(m[1]) : Number(m[1]);
      if (Number.isFinite(n)) assert.equal(n, PROBES.length, `${file}: ${m[0]}`);
    }
    for (const n of numbersBefore(text, 'planets\\b')) assert.equal(n, ofType('Terrestrial', 'Gas Giant', 'Ice Giant'), `${file}: ${n} planets`);
    for (const n of numbersBefore(text, 'dwarf planets\\b')) assert.equal(n, ofType('Dwarf Planet'), `${file}: ${n} dwarf planets`);
    for (const n of numbersBefore(text, '(?:main-belt )?asteroids\\b')) assert.equal(n, ofType('Asteroid'), `${file}: ${n} asteroids`);
  }
});

test('every source file is bundled and appears in the maps of AGENTS.md and TECHNICAL.md', () => {
  const build = read('source/build.mjs');
  const list = build.slice(build.indexOf('const FILES = ['), build.indexOf('];', build.indexOf('const FILES = [')));
  const bundled = [...list.matchAll(/'([a-z0-9-]+\.js)'/g)].map((m) => m[1]);
  assert.equal(new Set(bundled).size, bundled.length, 'a file is bundled twice');
  assert.deepEqual([...bundled].sort(), sourceFiles, 'FILES in build.mjs and source/src differ');

  // AGENTS.md: the Map table, where `shader-*.js` stands for a family of files
  const agents = read('AGENTS.md');
  const map = agents.slice(agents.indexOf('## Map'), agents.indexOf('## Coordinates'));
  const names = [...map.matchAll(/`([a-z0-9*-]+\.js)`/g)].map((m) => m[1]);
  const patterns = names.map((name) => new RegExp(`^${name.replace(/\./g, '\\.').replace(/\*/g, '[a-z0-9-]*')}$`));
  for (const file of sourceFiles) assert.ok(patterns.some((p) => p.test(file)), `AGENTS.md map lacks ${file}`);
  for (const [i, name] of names.entries()) assert.ok(sourceFiles.some((file) => patterns[i].test(file)), `AGENTS.md names a missing ${name}`);

  // TECHNICAL.md: the repository tree lists every file of source/src and tools/
  const technical = read('docs/TECHNICAL.md');
  const tree = technical.slice(technical.indexOf('```text'), technical.indexOf('```', technical.indexOf('```text') + 7));
  assert.deepEqual([...tree.matchAll(/^ {4}([a-z0-9-]+\.js)\s/gm)].map((m) => m[1]).sort(), sourceFiles, 'TECHNICAL.md tree and source/src differ');
  const tools = readdirSync(path.join(root, 'tools')).filter((file) => file.endsWith('.mjs')).sort();
  assert.deepEqual([...tree.slice(tree.indexOf('\ntools/')).matchAll(/^ {2}([a-z0-9-]+\.mjs)\s/gm)].map((m) => m[1]).sort(), tools, 'TECHNICAL.md tree and tools/ differ');
  const tests = readdirSync(here).filter((file) => file.endsWith('.test.mjs')).sort();
  assert.deepEqual([...tree.matchAll(/^ {4}([a-z0-9-]+\.test\.mjs)\s/gm)].map((m) => m[1]).sort(), tests, 'TECHNICAL.md tree and source/test differ');
});

test('the ?dbg= switches in AGENTS.md are the ones the code reads', () => {
  const read_ = new Set([...sourceText.matchAll(/isDebugPassEnabled\('([a-z0-9]+)'\)/g)].map((m) => m[1]));
  const line = read('AGENTS.md').split('\n').find((text) => text.includes('`?dbg=`'));
  const listed = new Set([...line.slice(line.indexOf('`?dbg=`') + 7).matchAll(/`([a-z0-9]+)`/g)].map((m) => m[1]));
  assert.deepEqual([...listed].sort(), [...read_].sort());
});

test('every link parameter the code reads is documented in CONTROLS.md, and only those', () => {
  const read_ = new Set();
  for (const m of sourceText.matchAll(/(?:queryParams|params|searchParams|URLSearchParams\(location\.search\))\.(?:get|has)\('([a-z0-9]+)'\)/g)) read_.add(m[1]);
  assert.ok(read_.has('date') && read_.has('dbg') && read_.size > 20, 'the parameter scan found too little');
  const controls = read('docs/CONTROLS.md');
  const section = controls.slice(controls.indexOf('## Link parameters'));
  // first cell of each row: `name`, `name=value`, and after a `name=value` its other values (`q=high`, `low`)
  const documented = new Set();
  for (const row of section.split('\n').filter((text) => text.startsWith('| `'))) {
    let valued = false;
    for (const m of row.split('|')[1].matchAll(/`([a-z0-9]+)(=[^`]*)?`/g)) {
      if (m[2] || !valued) documented.add(m[1]);
      valued ||= !!m[2];
    }
  }
  for (const name of read_) assert.ok(documented.has(name), `CONTROLS.md lacks ?${name}`);
  for (const name of documented) assert.ok(read_.has(name), `CONTROLS.md documents ?${name}, which the code does not read`);
});

test('every key the keyboard handles is in CONTROLS.md, and every letter there is handled', () => {
  const keyboard = readFileSync(path.join(src, 'keyboard.js'), 'utf8');
  const controls = read('docs/CONTROLS.md');
  const table = controls.slice(controls.indexOf('## Controls'), controls.indexOf('## Link parameters'));
  const label = {
    Comma: ',', Period: '.', Backslash: '\\', BracketLeft: '[', BracketRight: ']', Escape: 'Esc', Space: 'Space', Tab: 'Tab',
    ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Ctrl', ControlRight: 'Ctrl', AltLeft: 'Alt', AltRight: 'Alt',
    ArrowLeft: '←', ArrowRight: '→', Equal: '+', Minus: '-',
  };
  const codes = new Set([...keyboard.matchAll(/(?:case |code === )'([A-Za-z]+)'/g)].map((m) => m[1]));
  const handled = new Set();
  for (const code of codes) {
    if (/^Key[A-Z]$/.test(code)) handled.add(code.slice(3));
    else if (label[code]) handled.add(label[code]);
  }
  assert.ok(handled.has('W') && handled.has('Esc') && handled.size > 30, 'the key scan found too little');
  for (const key of handled) assert.ok(table.includes('`' + key + '`'), `CONTROLS.md lacks \`${key}\``);
  for (const m of table.matchAll(/`([A-Z])`/g)) assert.ok(handled.has(m[1]), `CONTROLS.md lists \`${m[1]}\`, which keyboard.js does not handle`);
  // the short table in the README names only keys that exist
  const readme = read('README.md');
  for (const m of readme.slice(readme.indexOf('| Key |')).matchAll(/`([A-Z])`/g)) assert.ok(handled.has(m[1]), `README lists \`${m[1]}\``);
});

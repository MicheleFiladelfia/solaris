// Interface state machines run against small stand-ins for the page: the
// sources are the browser's own, the DOM and the renderer are not.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');

/** Evaluate `files` after `prelude`, which declares what they use of the rest of the page. */
function load(files, prelude) {
  const context = vm.createContext({ console });
  vm.runInContext([prelude, ...files.map((file) => readFileSync(path.join(src, file), 'utf8'))].join('\n'), context);
  return (code) => vm.runInContext(code, context);
}

const PAGE = `
  let menuOpen = false, photoMode = false, tour = null, freeView = false, minimapVisible = true;
  let activePopover = null, loadProgress = 1, deviceDead = false;
  const hudHidden = () => menuOpen || photoMode || !!tour;
  const elements = {};
  const $ = (id) => (elements[id] ||= { id, inert: true });
  const bodyElement = { className: 'e' };
  const mapCanvas = { inert: true };
  const listeners = {};
  const addEventListener = (type, handler) => { listeners[type] = handler; };
  const calls = [];
  const togglePhotoMode = () => { calls.push('photo'); photoMode = !photoMode; applyBodyClass(); };
  const toggleFreeView = () => { calls.push('free'); freeView = !freeView; applyBodyClass(); };
  const toggleTour = () => { calls.push('tour'); tour = tour ? null : { speed: 1 }; applyBodyClass(); };
  const ensureAudioStarted = () => {};
  const updateHud = () => {};
`;

test('a lost device keeps its error screen whatever is pressed', () => {
  const run = load(['menu.js', 'keyboard.js'], PAGE);
  run('bindGlobalKeyboard(); deviceDead = true;');
  const key = (code) => run(`listeners.keydown({ code: ${JSON.stringify(code)}, key: '', target: { tagName: 'BODY' }, preventDefault() {} })`);
  for (const code of ['KeyF', 'KeyG', 'KeyY']) key(code);
  run('applyBodyClass()');
  assert.equal(run('bodyElement.className'), 'e');
  assert.equal(run('calls.length'), 0);
  for (const id of ['hud', 'lab', 'tip', 'touch', 'photobar']) assert.equal(run(`$('${id}').inert`), true, id);
  assert.equal(run('mapCanvas.inert'), true);
});

test('the same key does reach photo mode on a working device', () => {
  const run = load(['menu.js', 'keyboard.js'], PAGE);
  run('bindGlobalKeyboard()');
  run(`listeners.keydown({ code: 'KeyF', key: 'f', target: { tagName: 'BODY' }, preventDefault() {} })`);
  assert.equal(run('calls.join()'), 'photo');
  assert.equal(run('bodyElement.className'), 'g photo');
});

const WHEEL = `
  let menuOpen = false, travel = null, activePopover = null, tour = { speed: 1 }, fovDegrees = 50;
  const listeners = {};
  const addEventListener = (type, handler) => { listeners[type] = handler; };
  const document = { pointerLockElement: null };
  const canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) };
  const zooms = [];
  const stopTour = () => { tour = null; };
  const setFov = (degrees) => { fovDegrees = degrees; };
  const updateHud = () => {};
  const queueZoom = (fraction) => zooms.push(fraction);
  const { max, hypot, abs } = Math;
`;

test('a sideways scroll neither zooms nor ends the tour; Shift+wheel still zooms', () => {
  const run = load(['pointer.js'], WHEEL);
  run('bindWheel()');
  const wheel = (fields) => run(`listeners.wheel({ deltaX: 0, deltaY: 0, deltaMode: 0, clientX: 400, clientY: 300,
    target: { closest: () => null }, preventDefault() {}, ...${JSON.stringify(fields)} })`);
  wheel({ deltaX: 40 });
  wheel({ deltaX: 40, altKey: true });
  assert.equal(run('zooms.length'), 0);
  assert.equal(run('fovDegrees'), 50);
  assert.ok(run('tour'), 'the tour goes on');
  // Shift+wheel arrives as a sideways scroll on most systems
  wheel({ deltaX: 100, shiftKey: true });
  assert.equal(run('zooms.length'), 1);
  assert.ok(run('zooms[0]') < 0, 'wheel down moves away');
  assert.equal(run('tour'), null);
});

const EVENT_VIEW = `
  let focus = 3, eventLook = 7, freeView = false, followFocus = true, cinematicOrbitTime = 0, travel = null, tour = null;
  let touchDevice = false;
  const camera = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, velocityX: 0, velocityY: 0, velocityZ: 0 };
  const BODY = [{ id: 'sun', pos: [0, 0, 0], R: 109 }, { id: 'saturn', pos: [1e4, 0, 0], R: 9.1 }];
  const stopTour = () => {}, showToast = () => {}, T = (key) => key, applyBodyClass = () => {}, updateHud = () => {};
  const bodyPole = () => [0, 0, 1];
  const sunwardDirection = () => [-1, 0, 0];
  const activeSystemFocus = () => 3;
`;

test('leaving an event view hands the exposure back to the world in view', () => {
  // the exposure follows an event's target while it is in frame (exposureSubject)
  // and free view skips its nearest-world exposure while one is set
  for (const command of ['toggleFreeView()', 'diveIntoRings()', 'toggleCinematicOrbit()']) {
    const run = load(['constants.js', 'math.js', 'camera.js', 'keyboard.js'], EVENT_VIEW);
    run(command);
    assert.equal(run('eventLook'), -1, command);
  }
  assert.match(readFileSync(path.join(src, 'tour.js'), 'utf8'), /function startTour\(\) \{[^}]*\n {2}eventLook = -1;/);
});

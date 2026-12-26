// The ambience's controls, run against a small model of a Web Audio parameter
// (set and linear-ramp events, as the Web Audio specification evaluates them).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');

class Param {
  constructor(context, value) { this.context = context; this.initial = value; this.events = []; }
  get value() { return this.at(this.context.currentTime); }
  set value(v) { this.initial = v; }
  setValueAtTime(value, time) { this.insert({ ramp: false, value, time }); }
  linearRampToValueAtTime(value, time) { this.insert({ ramp: true, value, time }); }
  insert(event) {
    // the timeline is kept in time order, whatever the order of the calls
    const index = this.events.findIndex((other) => other.time > event.time);
    this.events.splice(index < 0 ? this.events.length : index, 0, event);
  }
  cancelScheduledValues(time) { this.events = this.events.filter((event) => event.time < time); }
  at(t) {
    let time = 0;
    let value = this.initial;
    for (const event of this.events) {
      if (t < event.time) return event.ramp ? value + (event.value - value) * (t - time) / (event.time - time) : value;
      time = event.time;
      value = event.value;
    }
    return value;
  }
}

function load() {
  const context = vm.createContext({
    console,
    localStorage: { getItem: () => null },
    document: { addEventListener() {} },
    setTimeout: () => 0,
    clearTimeout() {},
    saveSetting() {},
  });
  vm.runInContext(['constants.js', 'math.js', 'audio.js'].map((file) => readFileSync(path.join(src, file), 'utf8')).join('\n'), context);
  const audio = { currentTime: 0, state: 'suspended' };
  const master = { gain: new Param(audio, 0) };
  context.__setup = { audio, master };
  vm.runInContext('audioContext = __setup.audio; masterGain = __setup.master; audioStarted = true;', context);
  return { context, audio, gain: master.gain };
}

test('muting fades the sound out from where it is, and back in', () => {
  const { context, audio, gain } = load();
  gain.linearRampToValueAtTime(0.5, 4); // the start-up fade
  audio.currentTime = 100;
  vm.runInContext('toggleMute()', context);
  assert.ok(Math.abs(gain.at(100) - 0.5) < 1e-9, `level when muting ${gain.at(100)}`);
  assert.ok(Math.abs(gain.at(100.2) - 0.25) < 1e-9, `half-way ${gain.at(100.2)}`);
  assert.equal(gain.at(100.4), 0);
  audio.currentTime = 200;
  vm.runInContext('toggleMute()', context);
  assert.equal(gain.at(200), 0);
  assert.ok(Math.abs(gain.at(200.2) - 0.25) < 1e-9, `half-way back ${gain.at(200.2)}`);
  assert.equal(gain.at(200.4), 0.5);
});

test('muting during the start-up fade leaves from the level reached', () => {
  const { context, audio, gain } = load();
  gain.linearRampToValueAtTime(0.5, 4);
  audio.currentTime = 2;
  vm.runInContext('toggleMute()', context);
  assert.ok(Math.abs(gain.at(2) - 0.25) < 1e-9, `level when muting ${gain.at(2)}`);
  assert.equal(gain.at(2.4), 0);
  assert.equal(gain.at(5), 0, 'the start-up fade must not bring the sound back');
});

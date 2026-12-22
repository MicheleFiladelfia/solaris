// ============================================================================
// music.js — the cinematic tour's score, synthesized live (no audio files).
//
// A slow epic progression in D minor for an orchestra made of oscillators:
// a string section (detuned saws through a swelling lowpass), ostinato
// strings, low brass, a choir (saws through vowel formants), celesta, timpani
// and taiko, all in a generated concert-hall reverb. The tour drives one
// intensity (0..1) and a few cues on its own timeline:
//   rise   a reversed-cymbal swell that lands on the next cue
//   cut    one soft taiko stroke on a dissolve or a short move
//   hit    taiko, timpani and a brass "braaam" on an arrival
//   hush   the orchestra falls away (the Moon is about to cover the Sun)
//   bloom  totality: choir and brass open on a D major chord
// Tempo, harmony and voicing are fixed; only the layers that play change, so
// the score breathes with the flight without ever stopping on a wrong note.
// ============================================================================

const MUSIC_BPM = 72;
const MUSIC_STEP = 60 / MUSIC_BPM / 4; // one sixteenth, seconds
const MUSIC_LOOKAHEAD = 0.35;
// Eight bars each: bass (MIDI) and upper voicing. The tour moves from one
// section to the next, so the harmony travels too.
const MUSIC_SECTIONS = [
  // 0, the inner worlds: Dm | Bb | F | C | Dm | Bb | Gm | A
  [
    { bass: 38, chord: [50, 57, 62, 65, 69] },
    { bass: 34, chord: [46, 53, 58, 62, 65] },
    { bass: 41, chord: [53, 57, 60, 65, 69] },
    { bass: 36, chord: [48, 55, 60, 64, 67] },
    { bass: 38, chord: [50, 57, 62, 65, 69] },
    { bass: 34, chord: [46, 53, 58, 62, 65] },
    { bass: 43, chord: [55, 58, 62, 67, 70] },
    { bass: 33, chord: [45, 57, 61, 64, 69] },
  ],
  // 1, the cold: Bb | F/A | Gm | Dm | Eb | Bb/D | C | A
  [
    { bass: 34, chord: [46, 53, 58, 62, 69] },
    { bass: 33, chord: [45, 53, 60, 65, 69] },
    { bass: 31, chord: [43, 55, 58, 62, 70] },
    { bass: 38, chord: [50, 57, 62, 65, 69] },
    { bass: 39, chord: [51, 58, 62, 67, 70] },
    { bass: 38, chord: [50, 58, 62, 65, 70] },
    { bass: 36, chord: [48, 55, 60, 64, 67] },
    { bass: 33, chord: [45, 57, 61, 64, 69] },
  ],
  // 2, the way home, in D major: D | A/C# | Bm | G | D/F# | G | Asus4 | A
  [
    { bass: 38, chord: [50, 57, 62, 66, 69] },
    { bass: 37, chord: [49, 57, 61, 64, 69] },
    { bass: 35, chord: [47, 54, 59, 62, 66] },
    { bass: 31, chord: [43, 55, 59, 62, 67] },
    { bass: 42, chord: [54, 57, 62, 66, 69] },
    { bass: 31, chord: [43, 55, 59, 62, 67] },
    { bass: 33, chord: [45, 57, 62, 64, 69] },
    { bass: 33, chord: [45, 57, 61, 64, 69] },
  ],
];
const MUSIC_BLOOM_CHORD = { bass: 38, chord: [50, 57, 62, 66, 69, 74] }; // D major
// Celesta figure over a bar (step, chord tone index, octave shift).
const MUSIC_CELESTA = [[0, 2, 12], [3, 3, 12], [6, 4, 12], [8, 2, 24], [10, 3, 12], [13, 4, 12]];
const MUSIC_TAIKO = [[0, 1], [6, 0.55], [8, 0.8], [11, 0.5], [14, 0.65]];

const music = {
  bus: null, dry: null, wet: null, noise: null,
  playing: false, step: 0, nextTime: 0,
  intensity: 0, target: 0, bloom: 0, section: 0, playingSection: 0, sectionBar: 0,
};

const midiHz = (note) => 440 * 2 ** ((note - 69) / 12);

/** A stereo hall: decaying noise with early reflections, darker as it fades. */
function buildHallImpulse(context, seconds = 4.6) {
  const length = Math.floor(context.sampleRate * seconds);
  const impulse = context.createBuffer(2, length, context.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = impulse.getChannelData(channel);
    let low = 0;
    let seed = 1234567 + channel * 7654321;
    for (let i = 0; i < length; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const white = seed / 0x3fffffff - 1;
      const t = i / context.sampleRate;
      // the tail loses its highs faster than its lows, like air and seats do
      const damping = 0.18 + 0.8 * Math.exp(-t / 0.9);
      low += (white - low) * damping;
      const early = t < 0.09 && (i % 977 < 6) ? 0.8 : 0;
      data[i] = (low + early) * Math.exp(-t / 1.25) * (t < 0.012 ? t / 0.012 : 1);
    }
  }
  return impulse;
}

function ensureMusicGraph() {
  if (music.bus || !audioContext || !masterGain) return !!music.bus;
  const context = audioContext;
  const bus = context.createGain();
  bus.gain.value = 0;
  const compressor = context.createDynamicsCompressor();
  compressor.threshold.value = -16;
  compressor.knee.value = 12;
  compressor.ratio.value = 3.5;
  compressor.attack.value = 0.02;
  compressor.release.value = 0.4;
  const dry = context.createGain();
  dry.gain.value = 0.72;
  const wet = context.createGain();
  wet.gain.value = 0.55;
  const reverb = context.createConvolver();
  reverb.buffer = buildHallImpulse(context);
  dry.connect(compressor);
  wet.connect(reverb);
  reverb.connect(compressor);
  compressor.connect(bus);
  bus.connect(masterGain);
  // one second of white noise for cymbals, taiko skins and bow noise
  const noise = context.createBuffer(1, context.sampleRate, context.sampleRate);
  const samples = noise.getChannelData(0);
  let seed = 98765;
  for (let i = 0; i < samples.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    samples[i] = seed / 0x3fffffff - 1;
  }
  Object.assign(music, { bus, dry, wet, noise });
  return true;
}

/** Route a voice to the dry bus and the hall, panned. */
function musicOut(node, pan = 0, send = 0.5) {
  const context = audioContext;
  const panner = context.createStereoPanner();
  panner.pan.value = pan;
  node.connect(panner);
  panner.connect(music.dry);
  if (send > 0) {
    const sendGain = context.createGain();
    sendGain.gain.value = send;
    panner.connect(sendGain);
    sendGain.connect(music.wet);
  }
}

/** Sustained section strings: three detuned saws, a bow that opens the filter. */
function playStrings(note, time, duration, velocity, pan = 0, attack = 0.7) {
  const context = audioContext;
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = 0.7;
  const top = 700 + 2600 * velocity;
  filter.frequency.setValueAtTime(260, time);
  filter.frequency.linearRampToValueAtTime(top, time + attack * 1.2);
  filter.frequency.linearRampToValueAtTime(top * 0.6, time + duration);
  const env = context.createGain();
  const peak = 0.05 * velocity;
  env.gain.setValueAtTime(0.0001, time);
  env.gain.linearRampToValueAtTime(peak, time + attack);
  env.gain.setValueAtTime(peak, time + duration);
  env.gain.exponentialRampToValueAtTime(0.0001, time + duration + 1.4);
  const frequency = midiHz(note);
  for (const cents of [-9, 0, 8]) {
    const osc = context.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = frequency;
    osc.detune.value = cents;
    // ensemble vibrato
    const lfo = context.createOscillator();
    const depth = context.createGain();
    lfo.frequency.value = 4.6 + cents * 0.03;
    depth.gain.value = 4;
    lfo.connect(depth);
    depth.connect(osc.detune);
    osc.connect(filter);
    osc.start(time);
    lfo.start(time);
    osc.stop(time + duration + 1.5);
    lfo.stop(time + duration + 1.5);
  }
  filter.connect(env);
  musicOut(env, pan, 0.55);
}

/** Short bowed note for the ostinato. */
function playOstinato(note, time, velocity, pan) {
  const context = audioContext;
  const osc = context.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.value = midiHz(note);
  const osc2 = context.createOscillator();
  osc2.type = 'sawtooth';
  osc2.frequency.value = midiHz(note);
  osc2.detune.value = 11;
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(900 + 2400 * velocity, time);
  filter.frequency.exponentialRampToValueAtTime(420, time + 0.2);
  filter.Q.value = 1.2;
  const env = context.createGain();
  env.gain.setValueAtTime(0.0001, time);
  env.gain.linearRampToValueAtTime(0.06 * velocity, time + 0.012);
  env.gain.exponentialRampToValueAtTime(0.0001, time + 0.24);
  osc.connect(filter);
  osc2.connect(filter);
  filter.connect(env);
  musicOut(env, pan, 0.3);
  osc.start(time); osc2.start(time);
  osc.stop(time + 0.3); osc2.stop(time + 0.3);
}

/** Low brass: a growl that opens and closes ("braaam" when `swell`). */
function playBrass(notes, time, duration, velocity, swell = false) {
  const context = audioContext;
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = swell ? 3.5 : 1.4;
  const open = swell ? 2200 : 700 + 900 * velocity;
  filter.frequency.setValueAtTime(140, time);
  filter.frequency.exponentialRampToValueAtTime(open, time + (swell ? 0.35 : 0.5));
  filter.frequency.exponentialRampToValueAtTime(swell ? 380 : 420, time + duration);
  const env = context.createGain();
  const peak = (swell ? 0.11 : 0.05) * velocity;
  env.gain.setValueAtTime(0.0001, time);
  env.gain.linearRampToValueAtTime(peak, time + (swell ? 0.08 : 0.35));
  env.gain.setValueAtTime(peak * 0.85, time + duration);
  env.gain.exponentialRampToValueAtTime(0.0001, time + duration + (swell ? 2.2 : 1.0));
  for (const note of notes) {
    for (const [type, cents] of [['sawtooth', -6], ['sawtooth', 6], ['square', 0]]) {
      const osc = context.createOscillator();
      osc.type = type;
      osc.frequency.value = midiHz(note);
      osc.detune.value = cents;
      const g = context.createGain();
      g.gain.value = type === 'square' ? 0.35 : 0.6;
      osc.connect(g);
      g.connect(filter);
      osc.start(time);
      osc.stop(time + duration + 2.4);
    }
  }
  filter.connect(env);
  musicOut(env, 0, 0.6);
}

/** Choir "ah": saws through two vowel formants, slow attack, gentle vibrato. */
function playChoir(notes, time, duration, velocity) {
  const context = audioContext;
  const sum = context.createGain();
  sum.gain.value = 1;
  const formants = [[730, 6, 1], [1090, 7, 0.55], [2440, 9, 0.25]];
  const env = context.createGain();
  env.gain.setValueAtTime(0.0001, time);
  env.gain.linearRampToValueAtTime(0.06 * velocity, time + 1.4);
  env.gain.setValueAtTime(0.06 * velocity, time + duration);
  env.gain.exponentialRampToValueAtTime(0.0001, time + duration + 2.2);
  for (const [frequency, q, gain] of formants) {
    const band = context.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = frequency;
    band.Q.value = q;
    const g = context.createGain();
    g.gain.value = gain;
    sum.connect(band);
    band.connect(g);
    g.connect(env);
  }
  notes.forEach((note, index) => {
    for (const cents of [-12, 10]) {
      const osc = context.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = midiHz(note);
      osc.detune.value = cents;
      const lfo = context.createOscillator();
      const depth = context.createGain();
      lfo.frequency.value = 5.1 + index * 0.13 + cents * 0.01;
      depth.gain.value = 9;
      lfo.connect(depth);
      depth.connect(osc.detune);
      osc.connect(sum);
      osc.start(time); lfo.start(time);
      osc.stop(time + duration + 2.4); lfo.stop(time + duration + 2.4);
    }
  });
  musicOut(env, 0, 0.8);
}

/** Celesta: a bell of three partials. */
function playCelesta(note, time, velocity, pan) {
  const context = audioContext;
  const env = context.createGain();
  env.gain.setValueAtTime(0.0001, time);
  env.gain.linearRampToValueAtTime(0.03 * velocity, time + 0.005);
  env.gain.exponentialRampToValueAtTime(0.0001, time + 2.2);
  for (const [ratio, gain] of [[1, 1], [2, 0.35], [3.01, 0.12]]) {
    const osc = context.createOscillator();
    osc.frequency.value = midiHz(note) * ratio;
    const g = context.createGain();
    g.gain.value = gain;
    osc.connect(g);
    g.connect(env);
    osc.start(time);
    osc.stop(time + 2.3);
  }
  musicOut(env, pan, 0.7);
}

/** Drums: timpani (tuned) and taiko (a deep skin). */
function playDrum(time, velocity, tuned = 0) {
  const context = audioContext;
  const base = tuned ? midiHz(tuned) : 52;
  const osc = context.createOscillator();
  osc.frequency.setValueAtTime(base * (tuned ? 1.35 : 2.2), time);
  osc.frequency.exponentialRampToValueAtTime(base, time + (tuned ? 0.06 : 0.12));
  const env = context.createGain();
  const decay = tuned ? 1.6 : 0.9;
  env.gain.setValueAtTime(0.0001, time);
  env.gain.linearRampToValueAtTime((tuned ? 0.22 : 0.34) * velocity, time + 0.004);
  env.gain.exponentialRampToValueAtTime(0.0001, time + decay);
  osc.connect(env);
  osc.start(time);
  osc.stop(time + decay + 0.05);
  // the skin
  const skin = context.createBufferSource();
  skin.buffer = music.noise;
  const lowpass = context.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = tuned ? 900 : 380;
  const skinEnv = context.createGain();
  skinEnv.gain.setValueAtTime(0.12 * velocity, time);
  skinEnv.gain.exponentialRampToValueAtTime(0.0001, time + 0.18);
  skin.connect(lowpass);
  lowpass.connect(skinEnv);
  musicOut(env, 0, tuned ? 0.45 : 0.6);
  musicOut(skinEnv, 0, 0.5);
  skin.start(time, 0, 0.25);
}

/** A reversed cymbal: filtered noise swelling into `time + length`. */
function playRiser(time, length, velocity) {
  const context = audioContext;
  const source = context.createBufferSource();
  source.buffer = music.noise;
  source.loop = true;
  const highpass = context.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.setValueAtTime(5200, time);
  highpass.frequency.exponentialRampToValueAtTime(900, time + length);
  const env = context.createGain();
  env.gain.setValueAtTime(0.0001, time);
  env.gain.exponentialRampToValueAtTime(0.07 * velocity, time + length);
  env.gain.exponentialRampToValueAtTime(0.0001, time + length + 0.08);
  source.connect(highpass);
  highpass.connect(env);
  musicOut(env, 0, 0.7);
  source.start(time);
  source.stop(time + length + 0.1);
}

/** Schedule one sixteenth of the score. */
function scheduleMusicStep(step, time) {
  const level = music.intensity;
  const bar = Math.floor(step / 16);
  const inBar = step % 16;
  const bloom = music.bloom > 0.5;
  if (inBar === 0 && music.section !== music.playingSection) {
    // a new section starts from its first chord, on the bar
    music.playingSection = music.section;
    music.sectionBar = bar;
  }
  const progression = MUSIC_SECTIONS[music.playingSection];
  const harmony = bloom ? MUSIC_BLOOM_CHORD : progression[(bar - music.sectionBar) % progression.length];
  const barSeconds = MUSIC_STEP * 16;
  if (inBar === 0) {
    // the bed: strings in two octaves and a bass that is felt more than heard
    const velocity = 0.35 + 0.65 * level;
    harmony.chord.forEach((note, i) => playStrings(note, time, barSeconds * 0.98, velocity * (i === 0 ? 0.8 : 1), (i - 2) * 0.22));
    playStrings(harmony.bass, time, barSeconds * 0.98, 0.5 + 0.5 * level, 0, 0.9);
    if (level > 0.55 || bloom) playBrass([harmony.bass + 12, harmony.chord[1]], time, barSeconds * 0.9, smoothstep(0.55, 0.9, level) + (bloom ? 0.6 : 0));
    if (level > 0.78 || bloom) playChoir(harmony.chord.slice(1, 5).map((n) => n + 12), time, barSeconds, bloom ? 1 : smoothstep(0.78, 1, level));
    if (level > 0.5) playDrum(time, 0.5 + 0.5 * level, harmony.bass);
  }
  if (inBar === 8 && level > 0.68) playDrum(time, 0.4 + 0.4 * level, harmony.bass + 7);
  // ostinato: eighths, then sixteenths as the flight builds
  const sixteenths = level > 0.66;
  if (level > 0.32 && (sixteenths || inBar % 2 === 0)) {
    const figure = [harmony.bass + 12, harmony.bass + 19, harmony.bass + 24, harmony.bass + 19];
    const note = figure[(sixteenths ? inBar : inBar / 2) % 4];
    const accent = inBar % 4 === 0 ? 1 : 0.62;
    playOstinato(note, time, accent * smoothstep(0.32, 0.8, level), ((inBar % 4) - 1.5) * 0.2);
  }
  // celesta sparkle when the music is quiet and wondering
  const sparkle = smoothstep(0.08, 0.25, level) * (1 - smoothstep(0.6, 0.85, level));
  if (sparkle > 0.02) {
    for (const [at, tone, shift] of MUSIC_CELESTA) {
      if (at === inBar) playCelesta(harmony.chord[tone] + shift, time, sparkle, at % 3 === 0 ? -0.4 : 0.4);
    }
  }
  if (level > 0.82) {
    for (const [at, velocity] of MUSIC_TAIKO) if (at === inBar) playDrum(time, velocity * smoothstep(0.82, 1, level));
  }
}

/** Begin the score (the tour has started). */
function startMusic() {
  if (!audioContext || !ensureMusicGraph()) return;
  const now = audioContext.currentTime;
  music.playing = true;
  music.step = 0;
  music.nextTime = now + 0.12;
  music.intensity = music.target = 0.2;
  music.bloom = music.section = music.playingSection = music.sectionBar = 0;
  music.bus.gain.cancelScheduledValues(now);
  music.bus.gain.setValueAtTime(music.bus.gain.value, now);
  music.bus.gain.linearRampToValueAtTime(1, now + 2.5);
  setAmbienceLevel(0.25, 2);
}

/** Fade the score out (tour over or interrupted). */
function stopMusic(seconds = 2.5) {
  if (!music.playing) return;
  music.playing = false;
  if (!audioContext || !music.bus) return;
  const now = audioContext.currentTime;
  music.bus.gain.cancelScheduledValues(now);
  music.bus.gain.setValueAtTime(music.bus.gain.value, now);
  music.bus.gain.linearRampToValueAtTime(0, now + seconds);
  setAmbienceLevel(1, seconds);
}

/**
 * Per frame: follow the requested intensity and schedule the next notes.
 * `cues` are [audioTime, name] pairs already converted from tour time.
 */
function updateMusic(target, bloom, dt) {
  if (!music.playing || !audioContext || audioContext.state !== 'running') return;
  music.target = clamp(target, 0, 1);
  // a hush falls fast; the build-up takes its time
  const rate = music.target < music.intensity ? 1.6 : 0.45;
  music.intensity += (music.target - music.intensity) * min(1, dt * rate);
  music.bloom = bloom;
  const now = audioContext.currentTime;
  if (music.nextTime < now - 0.5) music.nextTime = now + 0.05; // after a stall, do not burst
  while (music.nextTime < now + MUSIC_LOOKAHEAD) {
    if (!muted) scheduleMusicStep(music.step, music.nextTime);
    music.step++;
    music.nextTime += MUSIC_STEP;
  }
}

/** One-shot cue at audio time `time` (seconds on the audio clock). */
function playMusicCue(name, time, strength = 1) {
  if (!music.playing || !audioContext || muted || audioContext.state !== 'running') return;
  const at = max(time, audioContext.currentTime + 0.01);
  if (name === 'rise') playRiser(at, 1.6, strength);
  else if (name === 'cut') {
    playDrum(at, 0.5 * strength);
    playDrum(at + 0.01, 0.2 * strength, 38);
  }
  else if (name === 'hit') {
    playDrum(at, strength);
    playDrum(at + 0.02, 0.8 * strength, 26);
    playBrass([26, 38, 45], at, 1.4, strength, true);
  } else if (name === 'bloom') {
    playDrum(at, strength, 26);
    playBrass([26, 38, 45, 50], at, 6, strength, true);
    playChoir([62, 66, 69, 74], at, 7, strength);
  }
}

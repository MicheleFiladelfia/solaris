// ============================================================================
// audio.js — procedural deep-space ambience (no audio files).
// The context is created lazily on the first user gesture; every parameter is
// then driven by the camera's proximity to the Sun, speed, and focused world.
// ============================================================================

let audioContext = null;
let masterGain = null;
let ambienceGain = null; // drone, wind and sonification: ducked under the tour's music
let droneFilter = null;
let windFilter = null;
let windGain = null;
let chimeTimer = 0;
let audioStarted = false;
let muted = loadMutedPreference();

function loadMutedPreference() {
  try {
    return localStorage.getItem('solarisMuted') === '1';
  } catch {
    return false;
  }
}

/** Four detuned sine/triangle voices through a slowly breathing lowpass. */
function createDroneVoices(context, destination) {
  const lowpass = context.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = 240;
  lowpass.Q.value = 0.6;
  lowpass.connect(destination);
  droneFilter = lowpass;

  const voices = [
    { frequency: 42.5, gain: 0.22, wave: 'sine' },
    { frequency: 63.8, gain: 0.13, wave: 'sine' },
    { frequency: 85.2, gain: 0.09, wave: 'sine' },
    { frequency: 127.6, gain: 0.03, wave: 'triangle' },
  ];

  voices.forEach((voice, index) => {
    const oscillator = context.createOscillator();
    const voiceGain = context.createGain();
    oscillator.type = voice.wave;
    oscillator.frequency.value = voice.frequency;
    voiceGain.gain.value = voice.gain;
    oscillator.connect(voiceGain);
    voiceGain.connect(lowpass);

    // A very slow LFO makes the pad breathe instead of sounding static.
    const lfo = context.createOscillator();
    const lfoGain = context.createGain();
    lfo.frequency.value = 0.02 + index * 0.011;
    lfoGain.gain.value = voice.gain * 0.55;
    lfo.connect(lfoGain);
    lfoGain.connect(voiceGain.gain);
    lfo.start();
    oscillator.start();
  });
}

/** Filtered noise + a swept bandpass: solar wind and engine hiss. */
function createSolarWind(context, destination) {
  const sampleCount = context.sampleRate * 4;
  const buffer = context.createBuffer(1, sampleCount, context.sampleRate);
  const samples = buffer.getChannelData(0);

  // Brown-ish noise: integrate white noise for a soft low-frequency rumble.
  let lastSample = 0;
  for (let i = 0; i < sampleCount; i++) {
    const white = Math.random() * 2 - 1;
    lastSample = lastSample * 0.985 + white * 0.015;
    samples[i] = lastSample * 3.2;
  }

  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = true;

  const bandpass = context.createBiquadFilter();
  bandpass.type = 'bandpass';
  bandpass.frequency.value = 420;
  bandpass.Q.value = 0.5;

  const noiseGainNode = context.createGain();
  noiseGainNode.gain.value = 0.10;

  windFilter = bandpass;
  windGain = noiseGainNode;

  source.connect(bandpass);
  bandpass.connect(noiseGainNode);
  noiseGainNode.connect(destination);
  source.start();

  const sweep = context.createOscillator();
  const sweepGain = context.createGain();
  sweep.frequency.value = 0.013;
  sweepGain.gain.value = 220;
  sweep.connect(sweepGain);
  sweepGain.connect(bandpass.frequency);
  sweep.start();
}

/** Start (or resume) the ambience. Safe to call from any user gesture. */
function ensureAudioStarted() {
  if (audioStarted) {
    if (audioContext && audioContext.state === 'suspended') audioContext.resume();
    return;
  }
  audioStarted = true;

  try {
    audioContext = new (window.AudioContext || window.webkitAudioContext)();
    const master = audioContext.createGain();
    master.gain.value = 0;
    master.connect(audioContext.destination);
    masterGain = master;
    const ambience = audioContext.createGain();
    ambience.connect(master);
    ambienceGain = ambience;

    createDroneVoices(audioContext, ambience);
    createSolarWind(audioContext, ambience);
    createSonification(audioContext, ambience);
    if (tour) { setAmbienceLevel(0.25, 0.1); startMusic(); }
    master.gain.linearRampToValueAtTime(muted ? 0 : 0.5, audioContext.currentTime + 4);
    scheduleSonificationEvents();
  } catch (error) {
    console.warn('audio:', error.message);
  }
}

/** A hidden tab draws no frames: the sound stops with them, and the tour's score stays in step. */
document.addEventListener('visibilitychange', () => {
  const change = document.hidden ? audioContext?.suspend() : audioContext?.resume();
  change?.catch(() => {});
});

/** Duck (or restore) the ambience bus over `seconds`. */
function setAmbienceLevel(level, seconds = 1) {
  if (!audioContext || !ambienceGain) return;
  const now = audioContext.currentTime;
  ambienceGain.gain.cancelScheduledValues(now);
  ambienceGain.gain.setValueAtTime(ambienceGain.gain.value, now);
  ambienceGain.gain.linearRampToValueAtTime(level, now + seconds);
}

/** Adapt the drone/wind to the current scene. */
function updateAmbience(sunProximity, speedNormalized, isGiant, warp, voices) {
  if (!audioContext || muted || audioContext.state !== 'running') return;

  const now = audioContext.currentTime;
  if (voices) updateSonification(voices, now);
  const targetDrone = (isGiant ? 170 : 240) + sunProximity * 120 + (warp ? 180 : 0) + speedNormalized * 90;
  const targetWind = 380 + sunProximity * 460 + (warp ? 380 : 0) + speedNormalized * 240;
  const targetWindGain = 0.08 + sunProximity * 0.18 + (warp ? 0.12 : 0) + speedNormalized * 0.08;

  droneFilter.frequency.setTargetAtTime(targetDrone, now, 0.35);
  windFilter.frequency.setTargetAtTime(targetWind, now, 0.35);
  windGain.gain.setTargetAtTime(targetWindGain, now, 0.35);
}

/** A short, quiet UI confirmation tick; only after the user has enabled sound. */
function playUiTone(frequency = 880, volume = 0.022) {
  if (!audioContext || !masterGain || muted || audioContext.state !== 'running') return;
  const now = audioContext.currentTime;
  const oscillator = audioContext.createOscillator();
  const envelope = audioContext.createGain();
  oscillator.type = 'triangle';
  oscillator.frequency.setValueAtTime(frequency, now);
  oscillator.frequency.exponentialRampToValueAtTime(frequency * 0.72, now + 0.045);
  envelope.gain.setValueAtTime(0.0001, now);
  envelope.gain.linearRampToValueAtTime(volume, now + 0.004);
  envelope.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
  oscillator.connect(envelope);
  envelope.connect(masterGain);
  oscillator.start(now);
  oscillator.stop(now + 0.06);
}

/** Toggle sound and persist the choice. */
function toggleMute() {
  muted = !muted;
  saveSetting('solarisMuted', muted ? '1' : '0');
  if (muted) clearTimeout(chimeTimer);
  else scheduleSonificationEvents();
  if (masterGain && audioContext) {
    // Fade from the current level. A bare ramp starts at the previous event:
    // after the start-up fade it cut in at once, and during it the start-up
    // ramp, still ahead on the timeline, brought the sound back after a mute.
    const now = audioContext.currentTime;
    const gain = masterGain.gain;
    const level = gain.value;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(level, now);
    gain.linearRampToValueAtTime(muted ? 0 : 0.5, now + 0.4);
  }
}

// ---------------------------------------------------------------------------
// Sonification. Space carries no sound, but spacecraft record plasma and radio
// waves in the audio band, and helioseismology turns the Sun's oscillations
// into tones. Each world gets the voice its data really has, fading in as the
// camera approaches (weights from main.js):
//   Sun      5-minute p-modes sped up ~42,000x: a beating hum near 130 Hz
//   Earth    whistler-mode chorus (rising chirps) and descending whistlers
//   Jupiter  decametric radio bursts, more frequent at Io's emission phases
//   Saturn   kilometric radiation (SKR) pulsing with the planet's rotation
//   Outside  the heliopause: Voyager's electron plasma tones near 2-3 kHz
// ---------------------------------------------------------------------------
const sonic = { sun: null, saturn: null, saturnTone: null, plasma: null, burst: null, weights: { sun: 0, earth: 0, jupiter: 0, saturn: 0, plasma: 0, io: 0 } };

function createSonification(context, destination) {
  // Sun: a cluster of p-mode tones whose slow beating is the solar "breath".
  const sunGain = context.createGain();
  sunGain.gain.value = 0;
  sunGain.connect(destination);
  [118.2, 124.9, 131.6, 135.1, 141.8, 148.4].forEach((frequency, i) => {
    const osc = context.createOscillator();
    const g = context.createGain();
    osc.frequency.value = frequency;
    g.gain.value = 0.05;
    const lfo = context.createOscillator();
    const lfoGain = context.createGain();
    lfo.frequency.value = 0.031 + i * 0.017;
    lfoGain.gain.value = 0.045;
    lfo.connect(lfoGain); lfoGain.connect(g.gain);
    osc.connect(g); g.connect(sunGain);
    osc.start(); lfo.start();
  });
  sonic.sun = sunGain;

  // Saturn: SKR, a gliding tone in a narrow band, pulsing with the rotation.
  const skrGain = context.createGain();
  skrGain.gain.value = 0;
  const skrFilter = context.createBiquadFilter();
  skrFilter.type = 'bandpass'; skrFilter.frequency.value = 700; skrFilter.Q.value = 6;
  const skr = context.createOscillator();
  skr.type = 'sawtooth'; skr.frequency.value = 420;
  const glide = context.createOscillator();
  const glideGain = context.createGain();
  glide.frequency.value = 0.07; glideGain.gain.value = 160;
  glide.connect(glideGain); glideGain.connect(skr.frequency);
  const pulse = context.createOscillator();
  const pulseGain = context.createGain();
  pulse.frequency.value = 0.25; pulseGain.gain.value = 0.5;
  const pulseBias = context.createGain();
  pulse.connect(pulseGain); pulseGain.connect(pulseBias.gain);
  skr.connect(skrFilter); skrFilter.connect(pulseBias); pulseBias.connect(skrGain); skrGain.connect(destination);
  pulseBias.gain.value = 0.5;
  skr.start(); glide.start(); pulse.start();
  sonic.saturn = skrGain;

  // Interstellar plasma: two faint, slowly drifting tones.
  const plasmaGain = context.createGain();
  plasmaGain.gain.value = 0;
  plasmaGain.connect(destination);
  [2180, 2650].forEach((frequency, i) => {
    const osc = context.createOscillator();
    osc.frequency.value = frequency;
    const drift = context.createOscillator();
    const driftGain = context.createGain();
    drift.frequency.value = 0.011 + i * 0.007; driftGain.gain.value = 60;
    drift.connect(driftGain); driftGain.connect(osc.frequency);
    const g = context.createGain();
    g.gain.value = 0.012;
    osc.connect(g); g.connect(plasmaGain);
    osc.start(); drift.start();
  });
  sonic.plasma = plasmaGain;

  // shared noise buffer for radio bursts
  const n = context.sampleRate;
  const buffer = context.createBuffer(1, n, context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < n; i++) data[i] = Math.random() * 2 - 1;
  sonic.burst = buffer;
}

function updateSonification(voices, now) {
  Object.assign(sonic.weights, voices);
  if (sonic.sun) sonic.sun.gain.setTargetAtTime(0.9 * voices.sun, now, 0.6);
  if (sonic.saturn) sonic.saturn.gain.setTargetAtTime(0.10 * voices.saturn, now, 0.6);
  if (sonic.plasma) sonic.plasma.gain.setTargetAtTime(voices.plasma, now, 1.2);
}

/** Short events: Earth's chorus and whistlers, Jupiter's radio bursts. */
function scheduleSonificationEvents() {
  clearTimeout(chimeTimer);
  if (!audioContext || muted) return;
  const w = sonic.weights;
  const now = audioContext.currentTime;
  if (audioContext.state === 'running') {
    if (w.earth > 0.03) {
      if (Math.random() < 0.85) playChirp(now, 1200 + Math.random() * 900, 2600 + Math.random() * 1600, 0.25 + Math.random() * 0.3, 0.010 * w.earth);
      else playChirp(now, 5200, 900, 1.6, 0.008 * w.earth);
    }
    if (w.jupiter > 0.03 && Math.random() < 0.35 + 0.6 * w.io) playRadioBurst(now, 0.035 * w.jupiter);
  }
  const busy = max(w.earth, w.jupiter);
  chimeTimer = setTimeout(scheduleSonificationEvents, busy > 0.03 ? 180 + Math.random() * 900 : 1500);
}

function playChirp(now, f0, f1, duration, volume) {
  const osc = audioContext.createOscillator();
  const env = audioContext.createGain();
  const pan = audioContext.createStereoPanner();
  osc.frequency.setValueAtTime(f0, now);
  osc.frequency.exponentialRampToValueAtTime(f1, now + duration);
  env.gain.setValueAtTime(0.0001, now);
  env.gain.exponentialRampToValueAtTime(volume, now + duration * 0.3);
  env.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  pan.pan.value = Math.random() * 1.2 - 0.6;
  osc.connect(env); env.connect(pan); pan.connect(ambienceGain || masterGain);
  osc.start(now); osc.stop(now + duration + 0.05);
}

function playRadioBurst(now, volume) {
  // L-bursts swell over a second; S-bursts are trains of millisecond clicks.
  const src = audioContext.createBufferSource();
  src.buffer = sonic.burst;
  const band = audioContext.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = 600 + Math.random() * 1800;
  band.Q.value = 3;
  const env = audioContext.createGain();
  const dur = 0.4 + Math.random() * 1.4;
  env.gain.setValueAtTime(0.0001, now);
  if (Math.random() < 0.5) {
    env.gain.exponentialRampToValueAtTime(volume, now + dur * 0.4);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  } else {
    for (let t = 0; t < dur; t += 0.03 + Math.random() * 0.05) {
      env.gain.setValueAtTime(volume * (0.4 + Math.random() * 0.6), now + t);
      env.gain.setValueAtTime(0.0001, now + t + 0.008);
    }
  }
  src.connect(band); band.connect(env); env.connect(ambienceGain || masterGain);
  src.start(now, Math.random() * 0.5, dur + 0.1);
}

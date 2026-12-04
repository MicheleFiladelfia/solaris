// ============================================================================
// audio.js — procedural deep-space ambience (no audio files).
// The context is created lazily on the first user gesture; every parameter is
// then driven by the camera's proximity to the Sun, speed, and focused world.
// ============================================================================

let audioContext = null;
let masterGain = null;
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

    createDroneVoices(audioContext, master);
    createSolarWind(audioContext, master);
    master.gain.linearRampToValueAtTime(muted ? 0 : 0.5, audioContext.currentTime + 4);
    scheduleChime();
  } catch (error) {
    console.warn('audio:', error.message);
  }
}

/** Adapt the drone/wind to the current scene. */
function updateAmbience(sunProximity, speedNormalized, isGiant, warp) {
  if (!audioContext || muted || audioContext.state !== 'running') return;

  const now = audioContext.currentTime;
  const targetDrone = (isGiant ? 170 : 240) + sunProximity * 120 + (warp ? 180 : 0) + speedNormalized * 90;
  const targetWind = 380 + sunProximity * 460 + (warp ? 380 : 0) + speedNormalized * 240;
  const targetWindGain = 0.08 + sunProximity * 0.18 + (warp ? 0.12 : 0) + speedNormalized * 0.08;

  droneFilter.frequency.setTargetAtTime(targetDrone, now, 0.35);
  windFilter.frequency.setTargetAtTime(targetWind, now, 0.35);
  windGain.gain.setTargetAtTime(targetWindGain, now, 0.35);
}

/** A rare, distant bell from a pentatonic scale. */
function scheduleChime() {
  clearTimeout(chimeTimer);
  if (!audioContext || muted) return;

  chimeTimer = setTimeout(() => {
    if (!audioContext || muted) return;

    const now = audioContext.currentTime;
    const scale = [146.8, 174.6, 220, 261.6, 293.7, 392, 440, 523.3];
    const frequency = scale[(Math.random() * scale.length) | 0] * (Math.random() < 0.3 ? 2 : 1);

    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    const panner = audioContext.createStereoPanner();
    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;

    const overtone = audioContext.createOscillator();
    const overtoneGain = audioContext.createGain();
    overtone.type = 'sine';
    overtone.frequency.value = frequency * 2.76;
    overtoneGain.gain.value = 0.18;

    panner.pan.value = Math.random() * 1.6 - 0.8;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.035, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 7);

    oscillator.connect(gain);
    overtone.connect(overtoneGain);
    overtoneGain.connect(gain);
    gain.connect(panner);
    panner.connect(masterGain);

    oscillator.start(now);
    overtone.start(now);
    oscillator.stop(now + 7.2);
    overtone.stop(now + 7.2);
    scheduleChime();
  }, 9000 + Math.random() * 18000);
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
  else scheduleChime();
  if (masterGain && audioContext) {
    masterGain.gain.linearRampToValueAtTime(muted ? 0 : 0.5, audioContext.currentTime + 0.4);
  }
}

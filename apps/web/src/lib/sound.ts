/**
 * Tiny synthesized sound kit: no audio files, just shaped noise and tones
 * through Web Audio. Muting is remembered across visits.
 */
let ctx: AudioContext | null = null;
let muted = localStorage.getItem('ch_muted') === '1';

export const isMuted = () => muted;
export function setMuted(m: boolean) {
  muted = m;
  localStorage.setItem('ch_muted', m ? '1' : '0');
}

function audio(): AudioContext | null {
  if (muted) return null;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** A short filtered noise burst: the snap of a card on felt. */
function snap(volume: number, freq: number, length = 0.07, delay = 0) {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + delay;
  const buf = a.createBuffer(1, Math.floor(a.sampleRate * length), a.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3;
  const src = a.createBufferSource();
  src.buffer = buf;
  const filter = a.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  filter.Q.value = 0.9;
  const gain = a.createGain();
  gain.gain.value = volume;
  src.connect(filter).connect(gain).connect(a.destination);
  src.start(t);
}

function tone(freq: number, delay: number, dur = 0.18, volume = 0.08, type: OscillatorType = 'triangle') {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + delay;
  const osc = a.createOscillator();
  osc.type = type;
  osc.frequency.value = freq;
  const gain = a.createGain();
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(volume, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(gain).connect(a.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

export const sfx = {
  draw: () => snap(0.5, 2400, 0.06),
  place: () => snap(0.7, 1500, 0.08),
  meld: () => {
    snap(0.6, 1600, 0.07);
    snap(0.5, 1800, 0.07, 0.07);
    snap(0.45, 2000, 0.07, 0.14);
  },
  deal: (n: number) => {
    for (let i = 0; i < n; i++) snap(0.25, 2200 + Math.random() * 600, 0.05, i * 0.045);
  },
  select: () => snap(0.18, 3200, 0.03),
  yourTurn: () => {
    tone(660, 0, 0.16, 0.05);
    tone(880, 0.09, 0.22, 0.05);
  },
  call: () => {
    tone(392, 0, 0.25, 0.07, 'sawtooth');
    tone(523, 0.12, 0.35, 0.06, 'sawtooth');
  },
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.11, 0.4, 0.06)),
  lose: () => [392, 330, 262].forEach((f, i) => tone(f, i * 0.14, 0.35, 0.05)),
  error: () => tone(180, 0, 0.15, 0.05, 'square'),
};

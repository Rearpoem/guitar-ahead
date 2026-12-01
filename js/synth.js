'use strict';

// Plucked-string tones rendered in the browser, no samples or libraries.

const toneCache = new Map();

// Karplus–Strong plucked string, rendered once per pitch and cached.
function toneBuffer(ctx, midi, harmonic) {
  const key = `${midi}${harmonic ? 'h' : ''}`;
  if (toneCache.has(key)) return toneCache.get(key);
  const sr = ctx.sampleRate;
  const freq = 440 * 2 ** ((midi - 69) / 12);
  const len = Math.floor(sr * (harmonic ? 2.4 : 3.2));
  const buf = ctx.createBuffer(1, len, sr);
  const out = buf.getChannelData(0);
  if (harmonic) {
    // A natural harmonic rings almost like a sine.
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      out[i] = 0.55 * Math.min(1, t * 300) * Math.exp(-t * 1.5) *
        (Math.sin(2 * Math.PI * freq * t) + 0.12 * Math.sin(4 * Math.PI * freq * t));
    }
  } else {
    const period = sr / freq;
    const n = Math.max(2, Math.floor(period - 0.6)); // the averaging filter adds half a sample of delay
    const frac = period - 0.5 - n; // the rest of the period goes through an allpass, for accurate pitch
    const c = (1 - frac) / (1 + frac);
    const t60 = clamp(4.2 - (midi - 40) * 0.07, 1.2, 4.2); // low strings ring longer
    const g = 0.001 ** (1 / (t60 * freq)); // loss per trip round the loop
    const line = new Float32Array(n);
    let lp = 0;
    let mean = 0;
    for (let i = 0; i < n; i++) {
      lp += 0.45 * (Math.random() * 2 - 1 - lp); // softened pick noise
      line[i] = lp;
      mean += lp / n;
    }
    for (let i = 0; i < n; i++) line[i] -= mean;
    let idx = 0;
    let last = 0;
    let apIn = 0;
    let apOut = 0;
    let peak = 0;
    for (let i = 0; i < len; i++) {
      const x = line[idx];
      out[i] = x;
      peak = Math.max(peak, Math.abs(x));
      const avg = 0.5 * (x + last);
      last = x;
      const ap = c * avg + apIn - c * apOut;
      apIn = avg;
      apOut = ap;
      line[idx] = ap * g;
      idx = idx + 1 === n ? 0 : idx + 1;
    }
    if (peak > 0) for (let i = 0; i < len; i++) out[i] *= 0.8 / peak;
  }
  const fade = Math.floor(sr * 0.05);
  for (let i = 0; i < fade; i++) out[len - 1 - i] *= i / fade;
  toneCache.set(key, buf);
  return buf;
}

// All sound is synthesised: city rumble, steps, horns, quacks and the beat for the dance.
export class Sound {
  start() {
    if (this.c) { this.c.resume(); return; }
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return; const c = this.c = new C(), m = this.m = c.createGain(); m.gain.value = .8; const comp = c.createDynamicsCompressor(); m.connect(comp).connect(c.destination);
    const len = c.sampleRate * 4, b = this.noise = c.createBuffer(1, len, c.sampleRate), d = b.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const bed = (f, q, g, type = 'lowpass') => { const s = c.createBufferSource(); s.buffer = b; s.loop = true; const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; const a = c.createGain(); a.gain.value = g; s.connect(fl).connect(a).connect(m); s.start(); return a; };
    bed(130, .4, .30); bed(620, .3, .035, 'bandpass'); this.rain = bed(5200, .2, .010, 'bandpass'); this.beatOn = false; this.next = 0; this.step = 0;
  }
  env(node, t, a, d, g) { const e = this.c.createGain(); e.gain.setValueAtTime(0.0001, t); e.gain.linearRampToValueAtTime(g, t + a); e.gain.exponentialRampToValueAtTime(.0001, t + a + d); node.connect(e).connect(this.m); return e; }
  hit(f, q, g, d, t = this.c.currentTime, type = 'bandpass') { const s = this.c.createBufferSource(); s.buffer = this.noise; const fl = this.c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; s.connect(fl); this.env(fl, t, .002, d, g); s.start(t, Math.random() * 3); s.stop(t + d + .1); }
  tone(f0, f1, d, g, type = 'sine', t = this.c.currentTime) { const o = this.c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + d); this.env(o, t, .004, d, g); o.start(t); o.stop(t + d + .1); }
  foot(run) { if (this.c) this.hit(run ? 420 : 300, .9, run ? .16 : .09, .07); }
  quack(p = 1, g = .4, t0 = 0) {
    if (!this.c) return; const c = this.c, t = c.currentTime + t0, o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(330 * p, t); o.frequency.linearRampToValueAtTime(390 * p, t + .04); o.frequency.exponentialRampToValueAtTime(190 * p, t + .24);
    const lfo = c.createOscillator(), lg = c.createGain(); lfo.frequency.value = 58; lg.gain.value = 60; lfo.connect(lg).connect(o.frequency); lfo.start(t); lfo.stop(t + .3);
    for (const [f, q, a] of [[1150, 6, 1], [2350, 8, .55], [620, 3, .5]]) { const b = c.createBiquadFilter(); b.type = 'bandpass'; b.frequency.setValueAtTime(f * 1.15, t); b.frequency.exponentialRampToValueAtTime(f * .8, t + .22); b.Q.value = q; o.connect(b); this.env(b, t, .012, .22, g * a); } o.start(t); o.stop(t + .3);
  }
  horn(vol) { if (!this.c || vol < .02) return; const t = this.c.currentTime, d = .18 + Math.random() * .5; for (const f of [415, 523]) { const o = this.c.createOscillator(); o.type = 'square'; o.frequency.value = f; const b = this.c.createBiquadFilter(); b.type = 'lowpass'; b.frequency.value = 1500; o.connect(b); const e = this.c.createGain(); e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(vol * .08, t + .02); e.gain.setValueAtTime(vol * .08, t + d); e.gain.linearRampToValueAtTime(0, t + d + .06); b.connect(e).connect(this.m); o.start(t); o.stop(t + d + .1); } }
  shutter() { if (this.c) { this.hit(3200, 2, .3, .03); this.hit(1800, 2, .25, .05, this.c.currentTime + .06); } }
  beat(on) {                                    // boom-bap, scheduled a little ahead
    if (!this.c) return; if (on && !this.beatOn) { this.next = this.c.currentTime + .06; this.step = 0; } this.beatOn = on; if (!on) return; const S = 60 / 94 / 4;
    while (this.next < this.c.currentTime + .15) { const k = this.step % 32, t = this.next + (k % 2 ? S * .22 : 0);
      if ([0, 7, 10, 16, 22, 26].includes(k)) this.tone(125, 42, .26, .85, 'sine', t); if (k % 8 === 4) { this.hit(1700, .7, .5, .16, t); this.tone(210, 140, .1, .25, 'triangle', t); } if (k % 2 === 0) this.hit(8200, 1.2, k % 4 ? .12 : .07, .035, t, 'highpass');
      const bass = { 0: 55, 6: 55, 10: 65.4, 16: 49, 22: 49, 26: 58.3 }[k]; if (bass) this.tone(bass, bass * .98, .3, .42, 'triangle', t); if ([0, 12, 16, 28].includes(k)) for (const f of k < 16 ? [220, 261.6, 329.6] : [196, 246.9, 293.7]) this.tone(f, f * .995, .5, .05, 'sawtooth', t);
      this.next += S; this.step++; }
  }
}

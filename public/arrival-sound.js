import { arrivalTiming } from './arrival.js';

// Short, quiet foley for the entrance. The button opts in; the scene never autoplays audio.
export function createArrivalSound(button) {
  const Audio = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let context;
  let master;
  let noise;
  let enabled = false;
  try { enabled = localStorage.getItem('shift-arrival-sound') === 'on'; } catch { /* Optional preference. */ }

  if (!Audio) {
    button.hidden = true;
    return { start() {}, phase() {}, stop() {} };
  }

  function show() {
    button.setAttribute('aria-pressed', String(enabled));
    button.textContent = enabled ? 'Звук включён' : 'Звук выключен';
  }

  function prepare() {
    try {
      if (!context) {
        context = new Audio();
        master = context.createGain();
        master.gain.value = 0;
        master.connect(context.destination);
        const samples = Math.round(context.sampleRate * .5);
        noise = context.createBuffer(1, samples, context.sampleRate);
        const data = noise.getChannelData(0);
        for (let i = 0; i < samples; i++) data[i] = Math.random() * 2 - 1;
      }
      if (context.state === 'suspended') void context.resume().catch(() => undefined);
      return true;
    } catch { return false; }
  }

  function gainTo(value) {
    if (!master) return;
    master.gain.cancelScheduledValues(context.currentTime);
    master.gain.setTargetAtTime(value, context.currentTime, .02);
  }

  function envelope(source, start, duration, level) {
    const volume = context.createGain();
    volume.gain.setValueAtTime(.0001, start);
    volume.gain.exponentialRampToValueAtTime(level, start + .018);
    volume.gain.exponentialRampToValueAtTime(.0001, start + duration);
    volume.connect(master);
    source.connect(volume);
    source.start(start);
    source.stop(start + duration + .015);
  }

  function pitch({ from, to, duration, level, delay = 0, type = 'sine' }) {
    const start = context.currentTime + delay;
    const oscillator = context.createOscillator();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, start + duration);
    envelope(oscillator, start, duration, level);
  }

  function texture({ frequency, duration, level, delay = 0 }) {
    const start = context.currentTime + delay;
    const sample = context.createBufferSource();
    sample.buffer = noise;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = frequency;
    sample.connect(filter);
    const volume = context.createGain();
    volume.gain.setValueAtTime(.0001, start);
    volume.gain.exponentialRampToValueAtTime(level, start + .02);
    volume.gain.exponentialRampToValueAtTime(.0001, start + duration);
    filter.connect(volume);
    volume.connect(master);
    sample.start(start);
    sample.stop(start + duration + .01);
  }

  button.addEventListener('click', () => {
    enabled = !enabled;
    if (enabled) prepare();
    else gainTo(0);
    try { localStorage.setItem('shift-arrival-sound', enabled ? 'on' : 'off'); } catch { /* Optional preference. */ }
    show();
  });
  show();
  return {
    start() {
      if (!enabled || reduced.matches || !prepare()) return;
      gainTo(.4);
      pitch({ from: 67, to: 42, duration: arrivalTiming.park / 1000, level: .19, type: 'triangle' });
      pitch({ from: 99, to: 59, duration: arrivalTiming.park / 1000 - .1, level: .055 });
      texture({ frequency: 660, duration: .44, level: .048, delay: 1.4 });
    },
    phase(phase) {
      if (!enabled || !context || reduced.matches) return;
      if (phase === 'park') texture({ frequency: 890, duration: .13, level: .11 });
      if (phase === 'stepOut') {
        const leaveCar = (arrivalTiming.walk - arrivalTiming.exit) / 1000;
        const enterOffice = (arrivalTiming.inside - arrivalTiming.exit) / 1000;
        texture({ frequency: 460, duration: .075, level: .083, delay: .32 });
        for (let delay = leaveCar; delay < enterOffice; delay += .38) {
          texture({ frequency: 460, duration: .075, level: .077, delay });
        }
      }
      if (phase === 'glass') {
        texture({ frequency: 930, duration: .44, level: .045, delay: .16 });
        pitch({ from: 177, to: 115, duration: .68, level: .024 });
      }
      if (phase === 'inside') {
        pitch({ from: 350, to: 347, duration: .28, level: .065 });
        pitch({ from: 523, to: 517, duration: .26, level: .04, delay: .085 });
      }
    },
    stop() { gainTo(0); },
  };
}

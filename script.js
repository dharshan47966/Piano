const $ = id => document.getElementById(id);
const keysBox = $("keys"), canvas = $("wave"), ink = canvas.getContext("2d");
const NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const LAYOUT = "awsedftgyhujkolp;"; // one letter per semitone, starting at C

let ctx, master, analyser, wet, metro;

// partials are [frequency multiple, wave shape, level]
const SOUNDS = {
  "Piano": { decay: 4, parts: [[1, "triangle", 1], [2, "sine", 0.35], [3, "sine", 0.12]] },
  "Organ": { decay: 20, parts: [[1, "sine", 0.8], [2, "sine", 0.5], [4, "sine", 0.25]] },
  "Music box": { decay: 2, parts: [[2, "sine", 1], [6, "sine", 0.2]] },
  "Synth": { decay: 6, parts: [[1, "sawtooth", 0.4], [1.005, "sawtooth", 0.4]] }
};

// First phrase of each tune, as positions on the keyboard
const SONGS = {
  twinkle: [0, 0, 7, 7, 9, 9, 7, 5, 5, 4, 4, 2, 2, 0],
  joy: [4, 4, 5, 7, 7, 5, 4, 2, 0, 0, 2, 4, 4, 2, 2]
};
let song = null, step = 0;
let octave = 4, sustain = false;
let tape = [], recording = false, recordStart = 0, timers = [];
const held = new Map();      // input source -> voice
const sustained = new Set(); // released voices waiting for the pedal

// Build the keyboard
let whites = 0;
const keyEls = [...LAYOUT].map((letter, i) => {
  const black = NAMES[i % 12].includes("♯");
  const el = document.createElement("div");
  el.className = `key ${black ? "black" : "white"}`;
  el.dataset.index = i;
  el.innerHTML = `<span>${letter}</span>`;
  if (black) el.style.left = `${whites * 10 - 3}%`;
  else whites++;
  keysBox.append(el);
  return el;
});

// Sound is generated in the browser, so no .wav files are needed
function setupAudio() {
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    analyser = ctx.createAnalyser();
    master.gain.value = $("volume").value;
    master.connect(analyser).connect(ctx.destination);

    // Room reverb made from fading noise
    const room = ctx.createConvolver(), length = ctx.sampleRate * 2;
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = impulse.getChannelData(c);
      for (let i = 0; i < length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3;
    }
    room.buffer = impulse;
    wet = ctx.createGain();
    wet.gain.value = $("reverb").value;
    master.connect(room).connect(wet).connect(analyser);
    draw();
  }
  ctx.resume();
}

function startVoice(midi) {
  const t = ctx.currentTime, freq = 440 * 2 ** ((midi - 69) / 12);
  const gain = ctx.createGain(), { decay, parts } = SOUNDS[$("sound").value];
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(0.3, t + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.001, t + decay);
  gain.connect(master);
  const oscs = parts.map(([mult, type, level]) => {
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq * mult;
    g.gain.value = level;
    osc.connect(g).connect(gain);
    osc.start(t);
    osc.stop(t + decay);
    return osc;
  });
  return { gain, oscs };
}

function stopVoice({ gain, oscs }) {
  const t = ctx.currentTime;
  gain.gain.cancelScheduledValues(t);
  gain.gain.setValueAtTime(gain.gain.value, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
  oscs.forEach(o => o.stop(t + 0.3));
}

function press(source, index, midi = (octave + 1) * 12 + index) {
  setupAudio();
  release(source);
  const el = keyEls[index];
  const voice = { ...startVoice(midi), el };
  if (recording) voice.note = { index, midi, at: performance.now() - recordStart, length: 300 };
  if (voice.note) tape.push(voice.note);
  held.set(source, voice);
  if (song && !String(source).startsWith("tape") && index === song[step]) { step++; showHint(); }
  el.classList.add("active");
  $("now").textContent = NAMES[midi % 12] + (Math.floor(midi / 12) - 1);
}

function release(source) {
  const voice = held.get(source);
  if (!voice) return;
  held.delete(source);
  if (voice.note) voice.note.length = performance.now() - recordStart - voice.note.at;
  sustain ? sustained.add(voice) : stopVoice(voice);
  if (![...held.values()].some(v => v.el === voice.el)) voice.el.classList.remove("active");
}

function setSustain(on) {
  sustain = on;
  if (!on) { sustained.forEach(stopVoice); sustained.clear(); }
}

function setOctave(step) {
  octave = Math.min(6, Math.max(2, octave + step));
  $("octave").textContent = `Octave ${octave}`;
}

// Computer keyboard
document.addEventListener("keydown", e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key === " ") { e.preventDefault(); setSustain(true); return; }
  if (e.repeat) return;
  if (key === "z") setOctave(-1);
  if (key === "x") setOctave(1);
  const index = LAYOUT.indexOf(key);
  if (key.length === 1 && index >= 0) { e.preventDefault(); press(e.code, index); }
});
document.addEventListener("keyup", e => {
  if (e.key === " ") setSustain(false);
  release(e.code);
});
window.addEventListener("blur", () => { [...held.keys()].forEach(release); setSustain(false); });

// Mouse and touch, including glide
keysBox.addEventListener("pointerdown", e => {
  const el = e.target.closest(".key");
  if (!el) return;
  e.target.releasePointerCapture(e.pointerId);
  press(e.pointerId, +el.dataset.index);
});
keyEls.forEach((el, i) => {
  el.addEventListener("pointerenter", e => { if (held.has(e.pointerId)) press(e.pointerId, i); });
});
["pointerup", "pointercancel"].forEach(type => document.addEventListener(type, e => release(e.pointerId)));
keysBox.addEventListener("pointerleave", e => release(e.pointerId));

// Controls
$("volume").addEventListener("input", e => { if (master) master.gain.value = e.target.value; });
$("labels").addEventListener("change", e => keysBox.classList.toggle("hide", !e.target.checked));
$("down").addEventListener("click", () => setOctave(-1));
$("up").addEventListener("click", () => setOctave(1));

function stopPlayback() {
  timers.forEach(clearTimeout);
  timers = [];
  [...held.keys()].filter(s => String(s).startsWith("tape")).forEach(release);
  $("play").textContent = "Play back";
  $("play").classList.remove("on");
}

$("record").addEventListener("click", () => {
  stopPlayback();
  if (recording) [...held.keys()].forEach(release);
  recording = !recording;
  if (recording) { tape = []; recordStart = performance.now(); }
  $("record").textContent = recording ? "Stop recording" : "Record";
  $("record").classList.toggle("on", recording);
  $("play").disabled = recording || !tape.length;
});

$("play").addEventListener("click", () => {
  if (timers.length) return stopPlayback();
  $("play").textContent = "Stop";
  $("play").classList.add("on");
  tape.forEach((n, i) => {
    timers.push(setTimeout(() => press(`tape${i}`, n.index, n.midi), n.at));
    timers.push(setTimeout(() => release(`tape${i}`), n.at + n.length));
  });
  timers.push(setTimeout(stopPlayback, Math.max(...tape.map(n => n.at + n.length)) + 50));
});

$("reverb").addEventListener("input", e => { if (wet) wet.gain.value = e.target.value; });
$("sound").addEventListener("change", e => e.target.blur());

// Lesson mode
function showHint() {
  keyEls.forEach(el => el.classList.remove("hint"));
  if (!song) return;
  if (step === song.length) {
    $("now").textContent = "Well played!";
    step = 0;
  }
  keyEls[song[step]].classList.add("hint");
}
$("song").addEventListener("change", e => {
  song = SONGS[e.target.value] || null;
  step = 0;
  showHint();
  e.target.blur();
});

// Metronome
function click() {
  const t = ctx.currentTime, osc = ctx.createOscillator(), g = ctx.createGain();
  osc.frequency.value = 1500;
  g.gain.setValueAtTime(0.2, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
  osc.connect(g).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + 0.05);
}
function toggleMetro() {
  if (metro) { clearInterval(metro); metro = null; }
  else {
    setupAudio();
    const bpm = Math.min(220, Math.max(40, +$("tempo").value || 90));
    $("tempo").value = bpm;
    click();
    metro = setInterval(click, 60000 / bpm);
  }
  $("metro").textContent = metro ? "Stop metronome" : "Start metronome";
  $("metro").classList.toggle("on", !!metro);
}
$("metro").addEventListener("click", toggleMetro);
$("tempo").addEventListener("change", () => { if (metro) { toggleMetro(); toggleMetro(); } });

// Live sound wave
function draw() {
  const data = new Uint8Array(analyser.fftSize);
  analyser.getByteTimeDomainData(data);
  ink.clearRect(0, 0, canvas.width, canvas.height);
  ink.strokeStyle = "#d9b56c";
  ink.lineWidth = 2;
  ink.beginPath();
  data.forEach((v, x) => ink.lineTo(x / (data.length - 1) * canvas.width, v / 255 * canvas.height));
  ink.stroke();
  requestAnimationFrame(draw);
}

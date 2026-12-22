// Web Audio API harmonic chime synthesizer (replaces Windows PlaySoundW across all platforms).

type NoteSpec = readonly [freq: number, at: number, len: number];

const FOCUS_DONE: readonly NoteSpec[] = [
  [523.25, 0.0, 0.22],
  [659.25, 0.14, 0.26],
  [783.99, 0.28, 0.42],
];

const BREAK_DONE: readonly NoteSpec[] = [
  [659.25, 0.0, 0.2],
  [523.25, 0.16, 0.34],
];

let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedCtx) {
    sharedCtx = new Ctx();
  }
  return sharedCtx;
}

export async function playWebPomodoroChime(focusDone: boolean): Promise<void> {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    await ctx.resume().catch(() => {});
  }
  const now = ctx.currentTime + 0.02;
  const notes = focusDone ? FOCUS_DONE : BREAK_DONE;
  for (const [freq, at, len] of notes) {
    const start = now + at;
    const end = start + len;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain = ctx.createGain();
    const subGain = ctx.createGain();

    osc1.type = "sine";
    osc1.frequency.setValueAtTime(freq, start);
    osc2.type = "sine";
    osc2.frequency.setValueAtTime(freq * 2, start);
    subGain.gain.setValueAtTime(0.22, start);

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(0.22, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0008, end);

    osc1.connect(gain);
    osc2.connect(subGain);
    subGain.connect(gain);
    gain.connect(ctx.destination);

    osc1.start(start);
    osc2.start(start);
    osc1.stop(end + 0.02);
    osc2.stop(end + 0.02);
  }
}

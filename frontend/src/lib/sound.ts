let audioCtx: AudioContext | null = null;
let userHasInteracted = false;
let unlockListenersAttached = false;

function ensureUnlockListeners(): void {
  if (typeof window === "undefined" || unlockListenersAttached) return;
  unlockListenersAttached = true;

  const unlock = () => {
    userHasInteracted = true;
    try {
      if (audioCtx && audioCtx.state === "suspended") {
        void audioCtx.resume().catch(() => {
          // ignore
        });
      }
    } catch {
      // ignore
    }
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
  };

  window.addEventListener("pointerdown", unlock, { passive: true, once: true });
  window.addEventListener("keydown", unlock, { passive: true, once: true });
}

if (typeof window !== "undefined") {
  ensureUnlockListeners();
}

export function playSignalChime(): void {
  if (typeof window === "undefined") return;
  ensureUnlockListeners();
  // Avoid Chrome autoplay warnings before the first user gesture
  if (!userHasInteracted) return;

  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) {
      audioCtx = new Ctx();
    }
    if (audioCtx.state === "suspended") {
      void audioCtx.resume().catch(() => {
        // ignore
      });
      return;
    }

    const now = audioCtx.currentTime;
    const notes = [587.33, 880]; // D5 -> A5 crisp chime
    notes.forEach((freq, idx) => {
      if (!audioCtx) return;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.25);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.28);
    });
  } catch {
    // Ignore autoplay blocks
  }
}

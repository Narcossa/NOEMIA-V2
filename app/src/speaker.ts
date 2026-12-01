// Parole fluide : le texte arrive du serveur par morceaux ; dès qu'une phrase est complète,
// elle part dans la file de la synthèse vocale d'iOS. NOÉMIA commence donc à parler pendant
// qu'elle rédige la suite, sans blanc entre les phrases.
// Avec la voix neuronale du serveur (Azure), chaque phrase est préparée dès qu'elle arrive
// et lue à son tour ; en cas de souci, la voix de l'iPhone prend le relais.
import * as Speech from "expo-speech";
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import { api } from "./api";
import { ExpoSpeechRecognitionModule } from "expo-speech-recognition";
import { Platform } from "react-native";

type Hooks = {
  onStart?: () => void;                 // première phrase lancée
  onSentence?: (s: string) => void;     // phrase en cours (sous-titres)
  onWord?: (w: string) => void;         // mot prononcé (lèvres)
  onEstimate?: (s: string, duration?: number) => void;  // pas de mots signalés : animation estimée (sur la durée de l'audio)
  onLevel?: (v: number) => void;        // volume réel de la voix neuronale (0..1), environ 20 fois par seconde
  onIdle?: () => void;                  // plus rien à dire
};

const END = /([.!?…:;])(\s+|$)/;

export class Speaker {
  private buf = "";
  private pending = 0;
  private started = false;
  private closed = false;
  private gen = 0;
  private waiters: (() => void)[] = [];
  voice?: string;
  rate = 1;
  muted = false;   // mode silencieux (question tapée au clavier) : texte seulement
  neural = false;  // voix neuronale du serveur
  private chain: Promise<void> = Promise.resolve();
  private player: AudioPlayer | null = null;

  constructor(private hooks: Hooks) {}

  get speaking() { return this.pending > 0; }

  // Nouveau tour de parole
  begin() {
    this.gen++;
    this.buf = ""; this.pending = 0; this.started = false; this.closed = false;
    this.chain = Promise.resolve();
    if (this.neural) setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true, interruptionMode: "duckOthers", shouldPlayInBackground: true }).catch(() => {});
    if (Platform.OS === "ios") {
      try { ExpoSpeechRecognitionModule.setCategoryIOS({ category: "playAndRecord", categoryOptions: ["defaultToSpeaker", "allowBluetooth"], mode: "spokenAudio" }); } catch {}
    }
  }

  push(delta: string) {
    this.buf += delta;
    for (;;) {
      const m = this.buf.match(END);
      // première phrase : on part aussi sur une virgule si elle est déjà longue
      const comma = !this.started && this.buf.length > 70 ? this.buf.indexOf(", ", 40) : -1;
      if (m && m.index !== undefined) { this.say(this.buf.slice(0, m.index + 1)); this.buf = this.buf.slice(m.index + m[0].length); continue; }
      if (comma > 0) { this.say(this.buf.slice(0, comma + 1)); this.buf = this.buf.slice(comma + 2); continue; }
      if (this.buf.length > 220) { const sp = this.buf.lastIndexOf(" ", 200); this.say(this.buf.slice(0, sp)); this.buf = this.buf.slice(sp + 1); continue; }
      break;
    }
  }

  // Le serveur a fini : on dit le reste
  end() {
    if (this.buf.trim()) this.say(this.buf);
    this.buf = "";
    this.closed = true;
    if (this.pending === 0) this.idle();
  }

  // Résout quand tout ce qui est en file a été dit
  whenIdle() { return this.pending === 0 && this.closed ? Promise.resolve() : new Promise<void>(r => this.waiters.push(r)); }

  private idle() {
    this.hooks.onIdle?.();
    const w = this.waiters; this.waiters = []; w.forEach(f => f());
  }

  // Phrase isolée (erreur, accueil…)
  sayNow(text: string) {
    this.begin(); this.push(text); this.end();
    return this.whenIdle();
  }

  async stop() {
    this.gen++;
    this.buf = ""; this.pending = 0; this.closed = true;
    const p = this.player; this.player = null;
    try { p?.pause(); p?.remove(); } catch {}
    await Speech.stop();
    const w = this.waiters; this.waiters = []; w.forEach(f => f());
  }

  private say(raw: string) {
    const text = raw.replace(/\s+/g, " ").trim();
    if (!text || !/[\p{L}\p{N}]/u.test(text)) return;
    const gen = this.gen;
    if (this.muted) {
      if (!this.started) { this.started = true; this.hooks.onStart?.(); }
      this.hooks.onSentence?.(text);
      return;
    }
    this.pending++;
    if (this.neural) return this.sayNeural(text, gen);
    this.speakLocal(text, gen, () => this.finished(gen));
  }

  // Voix neuronale : préparation immédiate, lecture à son tour
  private sayNeural(text: string, gen: number) {
    const ready: Promise<AudioPlayer | null> = api.tts(text).then(({ url }) => new Promise<AudioPlayer | null>(resolve => {
      const p = createAudioPlayer({ uri: url }, { keepAudioSessionActive: true });
      const t = setTimeout(() => { sub.remove(); resolve(p.isLoaded ? p : (p.remove(), null)); }, 6000);
      const sub = p.addListener("playbackStatusUpdate", st => { if (st.isLoaded && st.duration > 0) { clearTimeout(t); sub.remove(); resolve(p); } });
    })).catch(() => null);
    this.chain = this.chain.then(async () => {
      const p = await ready;
      if (gen !== this.gen) { p?.remove(); return; }
      if (!this.started) { this.started = true; this.hooks.onStart?.(); }
      this.hooks.onSentence?.(text);
      if (!p) return new Promise<void>(done => this.speakLocal(text, gen, done, true));
      this.player = p;
      await new Promise<void>(done => {
        // Volume réel de l'audio : les lèvres de l'avatar suivent le son, pas seulement le texte
        let samples: { remove: () => void } | null = null, lastSent = 0;
        if (this.hooks.onLevel && p.isAudioSamplingSupported) {
          try {
            p.setAudioSamplingEnabled(true);
            samples = p.addListener("audioSampleUpdate", d => {
              const now = Date.now();
              if (now - lastSent < 45) return;
              lastSent = now;
              const f = d.channels[0]?.frames ?? [];
              let sum = 0;
              for (let k = 0; k < f.length; k++) sum += f[k] * f[k];
              const rms = f.length ? Math.sqrt(sum / f.length) : 0;
              this.hooks.onLevel!(Math.min(1, Math.max(0, (rms - 0.012) * 7)));
            });
          } catch { samples = null; }
        }
        const sub = p.addListener("playbackStatusUpdate", st => {
          if (st.didJustFinish || gen !== this.gen) { sub.remove(); samples?.remove(); done(); }
        });
        p.play();
        this.hooks.onEstimate?.(text, p.duration);
      });
      p.remove();
      if (this.player === p) this.player = null;
    }).finally(() => this.finished(gen));
  }

  private speakLocal(text: string, gen: number, done: () => void, started = false) {
    let gotWord = false, timer: ReturnType<typeof setTimeout> | undefined;
    Speech.speak(text, {
      language: "fr-FR", voice: this.voice, rate: this.rate, pitch: 1.0,
      onStart: () => {
        if (gen !== this.gen) return;
        if (!this.started) { this.started = true; this.hooks.onStart?.(); }
        if (!started) this.hooks.onSentence?.(text);
        timer = setTimeout(() => { if (!gotWord && gen === this.gen) this.hooks.onEstimate?.(text); }, 300);
      },
      onBoundary: (ev: any) => {
        if (gen !== this.gen || typeof ev?.charIndex !== "number") return;
        const w = text.slice(ev.charIndex).match(/^[\p{L}'’-]+/u)?.[0];
        if (w) { gotWord = true; this.hooks.onWord?.(w); }
      },
      onDone: () => { clearTimeout(timer); done(); },
      onStopped: () => { clearTimeout(timer); done(); },
      onError: () => { clearTimeout(timer); done(); },
    });
  }

  private finished(gen: number) {
    if (gen !== this.gen) return;
    this.pending = Math.max(0, this.pending - 1);
    if (this.pending === 0 && this.closed) this.idle();
  }
}

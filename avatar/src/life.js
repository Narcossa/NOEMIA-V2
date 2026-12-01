// Moteur de vie de NOÉMIA : tout ce qui bouge sans qu'on le demande
// (respiration, clignements, regard, micro-mouvements), plus les émotions, le halo et la bouche.
// Il ne dessine rien : il produit à chaque image un état que le renderer applique.

const EMOTIONS = {
  neutre:        { smile: 0,    browUp: 0,    browIn: 0,   squint: 0 },
  sourire:       { smile: 0.55, browUp: 0.1,  browIn: 0,   squint: 0.12 },
  joie:          { smile: 1,    browUp: 0.35, browIn: 0,   squint: 0.22 },
  amusee:        { smile: 0.7,  browUp: 0.5,  browIn: 0,   squint: 0.15 },
  concentration: { smile: 0,    browUp: 0,    browIn: 0.7, squint: 0.18 },
  inquietude:    { smile: 0,    browUp: 0.7,  browIn: 0.7, squint: 0 },
  surprise:      { smile: 0.1,  browUp: 1,    browIn: 0,   squint: -0.1 },
};

const BLUE = [0.33, 0.6, 1.0];
const AMBER = [1.0, 0.62, 0.2];

export const HALO_STATES = ["repos", "ecoute", "reflexion", "parole", "action", "probleme"];
export const EMOTION_NAMES = Object.keys(EMOTIONS);

const approach = (x, target, k, dt) => x + (target - x) * (1 - Math.exp(-k * dt));
const rand = (a, b) => a + Math.random() * (b - a);

// Ressort amorti critique (implicite, stable) : suit la cible avec inertie, sans à-coup ni rebond.
// freq en Hz : plus elle est haute, plus le mouvement est vif.
function spring(v, key, x, target, freq, dt) {
  const w = 2 * Math.PI * freq, f = 1 + 2 * dt * w, ww = w * w;
  const vel = v[key] ?? 0, det = f + dt * dt * ww;
  v[key] = (vel + dt * ww * (target - x)) / det;
  return (f * x + dt * vel + dt * dt * ww * target) / det;
}

// Bruit lisse 1D (valeurs aléatoires interpolées) : des dérives organiques, jamais périodiques
const NOISE = Array.from({ length: 256 }, () => Math.random() * 2 - 1);
function noise(t, seed = 0) {
  const x = t + seed * 37.1, i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  return NOISE[i & 255] * (1 - u) + NOISE[(i + 1) & 255] * u;
}

export class Life {
  constructor() {
    this.t = 0;
    this.emotion = "neutre";
    this.halo = "repos";
    this.mouthKeys = [];      // [{t, jaw, w}] en secondes de this.t
    this.speaking = false;
    this.phase = Array.from({ length: 8 }, () => rand(0, Math.PI * 2));
    this.nextBlink = rand(1.5, 4);
    this.blinkStart = -1;
    this.doubleBlink = false;
    this.nextSaccade = 0;
    this.gazeTarget = [0, 0];
    this.s = {
      breath: 0, yaw: 0, pitch: 0, roll: 0, blinkL: 0, blinkR: 0, gazeX: 0, gazeY: 0,
      jaw: 0, mouthW: 0, smile: 0, browUp: 0, browIn: 0,
      haloColor: [...BLUE], haloInt: 0.4, lightInt: 1,
    };
    this.squint = 0;
    this.v = {};              // vitesses des ressorts
    this.level = 0;           // niveau sonore réel de la voix (0..1), s'il est fourni
    this.levelAt = -1;
    this.levelPeak = 0;
    this.lastHalo = "repos";
    this.lastEmotion = "neutre";
    this.nod = 0;             // impulsion de hochement sur les syllabes accentuées
    this.browKick = 0;
    this.blinkSpeed = 1;
    this.thinkGaze = [4, -2];
  }

  // Niveau sonore de la voix en cours de lecture (analyse de l'audio) : lèvres calées sur le son réel
  setLevel(v) { this.level = Math.max(0, Math.min(1, v)); this.levelAt = this.t; }

  setEmotion(name) { if (EMOTIONS[name]) this.emotion = name; }
  setHalo(state) { if (HALO_STATES.includes(state)) this.halo = state; }

  // Formes de bouche à venir ; remplace tout ce qui était prévu après la première clé
  queueMouth(keys) {
    if (!keys.length) return;
    this.mouthKeys = this.mouthKeys.filter(k => k.t < keys[0].t).concat(keys);
  }
  closeMouth(at = this.t) { this.queueMouth([{ t: at, jaw: 0, w: 0 }]); }

  #mouthTarget() {
    const keys = this.mouthKeys;
    while (keys.length > 1 && keys[1].t <= this.t) keys.shift();
    if (!keys.length || keys[0].t > this.t) return { jaw: 0, w: 0 };
    const a = keys[0], b = keys[1];
    // une forme tient ~70 % de son créneau puis glisse vers la suivante
    if (!b) return this.t - a.t < 0.12 ? a : { jaw: 0, w: 0 };
    const f = Math.min(1, Math.max(0, ((this.t - a.t) / (b.t - a.t) - 0.55) / 0.45));
    return { jaw: a.jaw + (b.jaw - a.jaw) * f, w: a.w + (b.w - a.w) * f };
  }

  update(dt) {
    dt = Math.min(dt, 0.05);
    this.t += dt;
    const t = this.t, s = this.s, v = this.v, ph = this.phase, e = EMOTIONS[this.emotion];
    const listening = this.halo === "ecoute", talking = this.halo === "parole", thinking = this.halo === "reflexion";

    // Changements d'état : un clignement accompagne souvent une nouvelle phrase ou une nouvelle émotion
    if (this.halo !== this.lastHalo) {
      if (talking || listening) this.#blinkSoon(0.08);
      this.lastHalo = this.halo;
      this.thinkGaze = [rand(3, 5) * (Math.random() < 0.5 ? -1 : 1), rand(-3, -1.5)];
    }
    if (this.emotion !== this.lastEmotion) { this.#blinkSoon(0.15); this.lastEmotion = this.emotion; }

    // Respiration : rythme légèrement irrégulier, plus ample au repos
    const br = Math.sin(t * 1.5 + ph[0] + 0.6 * noise(t * 0.2, 1));
    s.breath = br * (talking ? 0.6 : 1);

    // Bouche : formes prévues d'après le texte, ou niveau sonore réel s'il arrive
    const m = this.#mouthTarget();
    const live = t - this.levelAt < 0.15;
    let jawT = m.jaw;
    if (live) {
      // le son commande l'ouverture, les formes du texte gardent l'arrondi et l'étirement des lèvres
      const lv = Math.min(1, this.level * 1.6);
      jawT = 0.75 * lv + 0.25 * m.jaw;
      // syllabe accentuée : petit hochement et, parfois, sourcils qui se lèvent
      if (lv > this.levelPeak + 0.18 && lv > 0.45) { this.nod = 1; if (Math.random() < 0.35) this.browKick = 1; }
      this.levelPeak = Math.max(lv, this.levelPeak - dt * 1.5);
    } else if (talking && m.jaw > 0.55 && this.nod < 0.2 && Math.random() < dt * 2.5) this.nod = 0.8;
    jawT = Math.max(0, jawT + (this.emotion === "surprise" ? 0.18 : 0));
    s.jaw = Math.max(0, spring(v, "jaw", s.jaw, jawT, 9, dt));
    s.mouthW = spring(v, "mouthW", s.mouthW, m.w + e.smile * 0.35, 6, dt);
    this.nod = Math.max(0, this.nod - dt * 3.2);
    this.browKick = Math.max(0, this.browKick - dt * 2.4);

    // Expression : les émotions se fondent les unes dans les autres
    s.smile = spring(v, "smile", s.smile, e.smile, 1.1, dt);
    s.browUp = spring(v, "browUp", s.browUp, e.browUp + 0.35 * this.browKick + (thinking ? 0.12 : 0), 2.2, dt);
    s.browIn = spring(v, "browIn", s.browIn, e.browIn + (thinking ? 0.25 : 0), 1.6, dt);
    this.squint = spring(v, "squint", this.squint, e.squint, 1.6, dt);

    // Tête : dérive organique, tournée vers toi quand elle écoute ou parle, hochements sur les accents
    const towardUser = listening || talking ? 1 : 0;
    const yawT = 3.2 * noise(t * 0.18, 2) + 1.1 * noise(t * 0.55, 3) - 5 * towardUser + (thinking ? 1.8 * Math.sign(this.thinkGaze[0]) : 0);
    const pitchT = 1.6 * noise(t * 0.22, 4) + 1.0 * br + (talking ? 1.6 * s.jaw + 3.2 * this.nod : 0) + (listening ? 2 : 0) - (thinking ? 1.2 : 0);
    const rollT = 0.014 * noise(t * 0.15, 5) + (listening ? 0.025 : 0) + (thinking ? -0.012 : 0);
    s.yaw = spring(v, "yaw", s.yaw, yawT, 0.7, dt);
    s.pitch = spring(v, "pitch", s.pitch, pitchT, 1.4, dt);
    s.roll = spring(v, "roll", s.roll, rollT, 0.6, dt);

    // Regard : vers toi quand elle écoute ou parle, ailleurs quand elle réfléchit ; micro-saccades
    if (t >= this.nextSaccade) {
      const big = !towardUser && !thinking && Math.random() < 0.35;
      this.gazeTarget = thinking
        ? [this.thinkGaze[0] + rand(-0.6, 0.6), this.thinkGaze[1] + rand(-0.4, 0.4)]
        : [rand(-1, 1) * (big ? 3 : 1.2) - 3 * towardUser, rand(-0.8, 0.8) * (big ? 1.5 : 1)];
      if (big && Math.random() < 0.4) this.#blinkSoon(0.05);   // un grand mouvement d'yeux s'accompagne souvent d'un clignement
      this.nextSaccade = t + (thinking ? rand(0.9, 2) : towardUser ? rand(0.8, 2.6) : rand(0.5, 2.4));
    }
    s.gazeX = approach(s.gazeX, this.gazeTarget[0], 26, dt);   // les saccades restent rapides : c'est naturel
    s.gazeY = approach(s.gazeY, this.gazeTarget[1], 26, dt);

    // Clignements : vitesse variable, parfois doubles
    if (this.blinkStart < 0 && t >= this.nextBlink) {
      this.blinkStart = t;
      this.blinkSpeed = rand(0.85, 1.2);
      this.doubleBlink = Math.random() < 0.12;
    }
    let lid = 0;
    if (this.blinkStart >= 0) {
      const b = (t - this.blinkStart) * this.blinkSpeed;
      if (b < 0.075) lid = Math.sin((b / 0.075) * Math.PI / 2);
      else if (b < 0.1) lid = 1;
      else if (b < 0.25) lid = 1 - ((b - 0.1) / 0.15) ** 0.8;
      else if (this.doubleBlink) { this.doubleBlink = false; this.blinkStart = t; }
      else { this.blinkStart = -1; this.nextBlink = t + (talking ? rand(1.8, 4.2) : rand(2.4, 6.5)); }
    }
    const closure = Math.min(1, Math.max(lid, this.squint + (listening ? -0.05 : 0) + (thinking ? 0.06 : 0)));
    s.blinkL = Math.max(0, closure);
    s.blinkR = Math.max(0, closure);

    // Halo et lumières du corps
    let int, color = BLUE, light = 1;
    switch (this.halo) {
      case "ecoute": int = 0.95 + 0.3 * Math.sin(t * 6); light = 1.35; break;
      case "reflexion": int = 0.55 + 0.35 * Math.abs(Math.sin(t * 4.2)); light = 1.15; break;
      case "parole": int = 0.55 + 0.9 * s.jaw; light = 1.2 + 0.4 * s.jaw; break;
      case "action": int = 0.6 + 0.4 * (0.5 + 0.5 * Math.sin(t * 2.4)); light = 1.25; break;
      case "probleme": int = 0.8 + 0.15 * Math.sin(t * 3); color = AMBER; light = 0.9; break;
      default: int = 0.32 + 0.1 * (br * 0.5 + 0.5);
    }
    s.haloInt = approach(s.haloInt, int, 10, dt);
    s.lightInt = approach(s.lightInt, light, 6, dt);
    s.haloColor = s.haloColor.map((c, i) => approach(c, color[i], 6, dt));
    return s;
  }

  // Programme un clignement très bientôt (s'il n'y en a pas déjà un)
  #blinkSoon(delay) { if (this.blinkStart < 0) this.nextBlink = Math.min(this.nextBlink, this.t + delay); }
}

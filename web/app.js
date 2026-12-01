// NOÉMIA pour Windows : appli web installable depuis Microsoft Edge.
// Même cerveau et mêmes outils que sur l'iPhone (serveur du VPS), même avatar animé,
// reconnaissance vocale et voix « Natural » d'Edge.
import { NoemiaRenderer } from "./avatar/src/renderer.js";
import { Life } from "./avatar/src/life.js";
import { scheduleWord, estimateDuration } from "./avatar/src/lipsync-fr.js";
import { Backdrop, headOnScreen } from "./avatar/src/backdrop.js";
import { IMAGE, RIG } from "./avatar/src/rig.js";

const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids.flat()) if (k != null) e.append(k);
  return e;
};
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  del: k => { try { localStorage.removeItem(k); } catch {} },
};
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Paris";

// ---------------------------------------------------------------- thème jour / nuit
const daylight = () => { const h = new Date().getHours(); document.documentElement.dataset.daylight = h >= 7 && h < 19 ? "jour" : "nuit"; };
daylight(); setInterval(daylight, 60_000);

// ---------------------------------------------------------------- session
let token = store.get("noemia.token"), startAction = null;
if (location.hash.length > 1) {
  const p = new URLSearchParams(location.hash.slice(1));
  startAction = p.get("action");
  if (p.get("token")) { token = p.get("token"); store.set("noemia.token", token); }
  if (p.get("error")) $("#login-err").textContent = p.get("error") === "annule" ? "Connexion annulée." : p.get("error");
  history.replaceState(null, "", location.pathname);
}
$("#google").href = `/auth/google/start?redirect=${encodeURIComponent(location.origin + "/app/")}`;

function signOut() {
  store.del("noemia.token"); token = null;
  $("#app").hidden = true; $("#login").hidden = false;
}

async function api(path, init = {}) {
  const res = await fetch(path, { ...init, headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...(init.headers || {}) } });
  if (res.status === 401) { signOut(); throw new Error("Session expirée"); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Erreur serveur (${res.status})`);
  return data;
}

async function stream(path, body, onEvent, signal) {
  const res = await fetch(path, { method: "POST", signal, headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ ...body, tz: TZ, device: await device() }) });
  if (res.status === 401) { signOut(); throw new Error("Session expirée"); }
  if (!res.ok || !res.body) throw new Error(`Erreur serveur (${res.status})`);
  const reader = res.body.getReader(), dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
      if (line) try { onEvent(JSON.parse(line)); } catch {}
    }
  }
}

// Position du PC (si autorisée), pour la météo et le contexte
let position = null;
async function device() {
  if (!position && navigator.geolocation) {
    position = await new Promise(r => navigator.geolocation.getCurrentPosition(
      p => r({ lat: Math.round(p.coords.latitude * 1000) / 1000, lon: Math.round(p.coords.longitude * 1000) / 1000 }),
      () => r(false), { timeout: 4000, maximumAge: 3600_000 }));
  }
  return position ? { lieu: position, appareil: "PC Windows" } : { appareil: "PC Windows" };
}

// ---------------------------------------------------------------- avatar
const life = new Life();
const renderer = new NoemiaRenderer($("#avatar"));
renderer.load("avatar/assets/noemia.webp").catch(e => console.error(e));
const backdrop = new Backdrop($("#backdrop"));
const loginBackdrop = new Backdrop($("#login-bg"));
let last = performance.now();
(function frame(now) {
  const dt = (now - last) / 1000; last = now;
  feedLevel();
  const s = life.update(dt);
  if (!$("#app").hidden) {
    backdrop.draw(s, life.t, dt, headOnScreen($("#avatar"), RIG, IMAGE));
    renderer.draw(s, life.t);
  } else {
    const w = innerWidth, h = innerHeight;
    loginBackdrop.draw(s, life.t, dt, { x: w / 2, y: h * 0.42, r: Math.min(w, h) * 0.18, groundX: w / 2 });
  }
  requestAnimationFrame(frame);
})(last);

// ---------------------------------------------------------------- voix (Edge : voix « Natural »)
const settings = JSON.parse(store.get("noemia.web") || "{}");   // voix, vitesse, voixEcrit
const saveSettings = () => store.set("noemia.web", JSON.stringify(settings));

function frenchVoices() {
  const score = v => (/natural|online/i.test(v.name) ? 10 : 0) + (/denise|vivienne|eloise/i.test(v.name) ? 3 : 0) + (/fr-FR/i.test(v.lang) ? 2 : 0);
  return speechSynthesis.getVoices().filter(v => /^fr/i.test(v.lang)).sort((a, b) => score(b) - score(a));
}
const currentVoice = () => frenchVoices().find(v => v.name === settings.voix) || frenchVoices()[0];

// Voix neuronale du serveur (Azure) si elle est configurée, sinon voix d'Edge.
// Les phrases sont préparées dès qu'elles arrivent et lues dans l'ordre, sans blanc.
let neural = false;
// iPhone (Safari) : le son n'est autorisé que sur un lecteur « déverrouillé » par un toucher.
// Un seul lecteur sert donc à toutes les phrases ; le premier toucher le déverrouille, ainsi que la voix locale.
const player = new Audio();
player.setAttribute("playsinline", "");
const SILENCE = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=";
// Analyse du son joué : les lèvres de NOÉMIA suivent le volume réel de sa voix
// « var » : la boucle d'animation démarre avant ces déclarations
var audioCtx = null, analyser = null, levelBuf = null;
function setupAnalyser() {
  if (audioCtx) return;
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.3;
    levelBuf = new Float32Array(analyser.fftSize);
    audioCtx.createMediaElementSource(player).connect(analyser);
    analyser.connect(audioCtx.destination);
  } catch { audioCtx = null; analyser = null; }
}
function feedLevel() {
  if (!analyser || player.paused) return;
  analyser.getFloatTimeDomainData(levelBuf);
  let sum = 0;
  for (let i = 0; i < levelBuf.length; i++) sum += levelBuf[i] * levelBuf[i];
  const rms = Math.sqrt(sum / levelBuf.length);
  life.setLevel(Math.min(1, Math.max(0, (rms - 0.012) * 7)));   // seuil de bruit, puis mise à l'échelle de la voix
}
const unlockAudio = () => {
  setupAnalyser(); audioCtx?.resume().catch(() => {});
  player.src = SILENCE; player.play().catch(() => {});
  try { speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance(" "), { volume: 0 })); } catch {}
  removeEventListener("pointerdown", unlockAudio, true);
};
addEventListener("pointerdown", unlockAudio, true);
// Durée d'un extrait audio (pour caler les lèvres), sans le jouer
const durationOf = url => new Promise(ok => { const a = new Audio(); a.preload = "metadata"; a.onloadedmetadata = () => ok(a.duration); a.onerror = () => ok(0); a.src = url; });
class Speaker {
  constructor() { this.buf = ""; this.pending = 0; this.closed = true; this.gen = 0; this.waiters = []; this.muted = false; this.chain = Promise.resolve(); this.audio = null; }
  begin() { this.gen++; this.buf = ""; this.pending = 0; this.closed = false; this.started = false; this.chain = Promise.resolve(); }
  push(delta) {
    this.buf += delta;
    for (;;) {
      const m = this.buf.match(/([.!?…:;])(\s+|$)/);
      const comma = !this.started && this.buf.length > 70 ? this.buf.indexOf(", ", 40) : -1;
      if (m) { this.say(this.buf.slice(0, m.index + 1)); this.buf = this.buf.slice(m.index + m[0].length); continue; }
      if (comma > 0) { this.say(this.buf.slice(0, comma + 1)); this.buf = this.buf.slice(comma + 2); continue; }
      if (this.buf.length > 220) { const sp = this.buf.lastIndexOf(" ", 200); this.say(this.buf.slice(0, sp)); this.buf = this.buf.slice(sp + 1); continue; }
      break;
    }
  }
  end() { if (this.buf.trim()) this.say(this.buf); this.buf = ""; this.closed = true; if (!this.pending) this.idle(); }
  whenIdle() { return !this.pending && this.closed ? Promise.resolve() : new Promise(r => this.waiters.push(r)); }
  idle() { const w = this.waiters; this.waiters = []; w.forEach(f => f()); }
  sayNow(text) { this.begin(); this.push(text); this.end(); return this.whenIdle(); }
  stop() {
    this.gen++; this.buf = ""; this.pending = 0; this.closed = true;
    player.pause(); speechSynthesis.cancel(); life.closeMouth(); this.idle();
  }
  say(raw) {
    const text = raw.replace(/\s+/g, " ").trim();
    if (!/[\p{L}\p{N}]/u.test(text)) return;
    if (!this.started) { this.started = true; setPhase("parole"); }
    if (this.muted) { showSub(text); return; }
    const gen = this.gen;
    this.pending++;
    // Préparation immédiate de l'audio, lecture à son tour
    const audioP = neural
      ? api("/api/tts", { method: "POST", body: JSON.stringify({ text }) })
          .then(r => fetch(r.url)).then(r => r.ok ? r.blob() : Promise.reject())
          .then(async b => { const url = URL.createObjectURL(b); return { url, duration: await durationOf(url) }; })
          .catch(() => null)
      : Promise.resolve(null);
    this.chain = this.chain.then(async () => {
      if (gen !== this.gen) return;
      const a = await audioP;
      if (gen !== this.gen) return;
      showSub(text);
      if (a) await this.playAudio(a, text, gen); else await this.speakLocal(text, gen);
    }).finally(() => {
      if (gen !== this.gen) return;
      this.pending = Math.max(0, this.pending - 1);
      if (!this.pending && this.closed) { life.closeMouth(); this.idle(); }
    });
  }
  playAudio(clip, text, gen) {
    return new Promise(done => {
      const end = () => { player.onended = player.onerror = player.onpause = null; URL.revokeObjectURL(clip.url); done(); };
      player.onended = player.onerror = player.onpause = end;
      player.src = clip.url;
      audioCtx?.resume().catch(() => {});
      player.play().then(() => { if (gen === this.gen) scheduleSentence(text, 1, clip.duration || player.duration); })
        .catch(() => { player.onended = player.onerror = player.onpause = null; this.speakLocal(text, gen).then(done); });
    });
  }
  speakLocal(text, gen) {
    return new Promise(done => {
      const rate = settings.vitesse || 1;
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "fr-FR"; u.voice = currentVoice() || null; u.rate = rate;
      let gotWord = false, timer;
      u.onstart = () => { timer = setTimeout(() => { if (!gotWord && gen === this.gen) scheduleSentence(text, rate); }, 300); };
      u.onboundary = e => {
        if (gen !== this.gen || (e.name && e.name !== "word")) return;
        const w = text.slice(e.charIndex).match(/^[\p{L}'’-]+/u)?.[0];
        if (!w) return;
        gotWord = true;
        const d = estimateDuration(w, rate);
        life.queueMouth([...scheduleWord(w, life.t, d), { t: life.t + d, jaw: 0.05, w: 0 }]);
      };
      u.onend = u.onerror = () => { clearTimeout(timer); done(); };
      speechSynthesis.speak(u);
    });
  }
}
// Lèvres estimées d'après le texte ; avec l'audio neuronal, étirées sur sa durée réelle
function scheduleSentence(text, rate, duration) {
  let t = 0; const keys = [];
  for (const m of text.matchAll(/[\p{L}'’-]+|[.,;:!?…]/gu)) {
    if (/^[.,;:!?…]$/.test(m[0])) { keys.push({ t, jaw: 0, w: 0 }); t += /[,;:]/.test(m[0]) ? 0.18 : 0.3; continue; }
    const d = estimateDuration(m[0], rate); keys.push(...scheduleWord(m[0], t, d)); t += d + 0.04;
  }
  keys.push({ t, jaw: 0, w: 0 });
  const k = duration && isFinite(duration) && t > 0 ? (duration * 0.97) / t : 1;
  life.queueMouth(keys.map(x => ({ ...x, t: life.t + x.t * k })));
}
const speaker = new Speaker();

// ---------------------------------------------------------------- écoute (reconnaissance d'Edge)
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const UNFINISHED = /\b(et|ou|de|du|des|le|la|les|un|une|à|au|aux|pour|avec|que|qui|mais|donc|alors|puis|dans|sur|en|euh|si)\s*$/i;
const ear = {
  active: false, text: "", rec: null, timer: 0, startTimer: 0,
  start(patience = 7000) {
    if (!Recognition) { showSub("La reconnaissance vocale n'est pas disponible dans ce navigateur. Utilise Microsoft Edge, ou écris ta question."); return false; }
    this.active = true; this.text = "";
    const r = this.rec = new Recognition();
    r.lang = "fr-FR"; r.continuous = true; r.interimResults = true;
    r.onresult = e => {
      const t = Array.from(e.results).map(x => x[0].transcript).join(" ").trim();
      if (!t || !this.active) return;
      this.text = t; showSub(t, "toi");
      clearTimeout(this.startTimer); clearTimeout(this.timer);
      this.timer = setTimeout(() => this.finish(), UNFINISHED.test(t) ? 2200 : 1250);
    };
    r.onerror = e => { if (e.error === "not-allowed") showSub("Autorise le micro pour NOÉMIA (icône à gauche de la barre d'adresse)."); };
    r.onend = () => this.finish();
    r.start();
    this.startTimer = setTimeout(() => { if (!this.text) this.finish(); }, patience);
    return true;
  },
  finish() {
    if (!this.active) return;
    this.active = false; clearTimeout(this.timer); clearTimeout(this.startTimer);
    try { this.rec?.stop(); } catch {}
    const t = this.text.trim(); this.text = "";
    onHeard(t);
  },
  abort() { this.active = false; clearTimeout(this.timer); clearTimeout(this.startTimer); try { this.rec?.abort(); } catch {} },
};

// ---------------------------------------------------------------- état, sous-titres, fil
let phase = "repos", conversation = false, controller = null, card = null;
function setPhase(p) {
  phase = p;
  $("#mic").dataset.state = p;
  life.setHalo(p === "repos" ? "repos" : p === "ecoute" ? "ecoute" : p === "reflexion" ? "reflexion" : "parole");
  // Ce que fait le micro, écrit dessous : on sait toujours quoi faire
  $("#hint").textContent = p === "ecoute" ? "Je t'écoute… clique sur le micro pour envoyer"
    : p === "reflexion" ? "Je réfléchis…"
    : p === "parole" ? "Clique sur le micro pour m'interrompre · Échap pour terminer"
    : conversation ? "Clique sur le micro pour parler · Échap pour terminer" : "Clique sur le micro pour me parler, ou écris ta question";
  $("#hint").classList.toggle("active", p !== "repos");
}
function showSub(text, who = "noemia") {
  const s = $("#subtitle"); s.hidden = !text; s.textContent = who === "toi" ? `« ${text} »` : text; s.className = "subtitle" + (who === "toi" ? " toi" : "");
}

const thread = [];
function addThread(who, text, image) {
  thread.push({ who, text, image, at: Date.now() });
  renderThread();
}
function renderThread() {
  const ol = $("#thread"); ol.innerHTML = "";
  if (!thread.length) { ol.append(el("li", { className: "empty", textContent: "Vos échanges apparaîtront ici." })); return; }
  for (const m of thread.slice(-150)) {
    const li = el("li", { className: `msg ${m.who}` });
    if (m.image) li.append(el("img", { src: m.image, alt: "" }));
    li.append(el("span", { textContent: m.who === "action" ? "✓ " + m.text : m.text }));
    if (m.who !== "action") {
      const meta = el("div", { className: "meta" }, el("span", { textContent: new Date(m.at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) }));
      if (m.who === "noemia") {
        const tools = el("span");
        tools.append(el("button", { textContent: "Copier", onclick: () => navigator.clipboard?.writeText(m.text).catch(() => {}) }));
        tools.append(el("button", { textContent: "Réécouter", onclick: () => speaker.sayNow(m.text).then(() => setPhase("repos")) }));
        meta.append(tools);
      }
      li.append(meta);
    }
    ol.append(li);
  }
  ol.scrollTop = ol.scrollHeight;
}

// ---------------------------------------------------------------- un tour de conversation
const STATUS = { agenda_lister: "Je regarde ton agenda.", emails_chercher: "Je parcours tes emails.", email_lire: "Je le lis.",
  taches_lister: "Je regarde tes listes.", contacts_chercher: "Je cherche le contact.", memoire_chercher: "Je fouille dans ma mémoire.", meteo: "Je regarde la météo." };
const GOODBYE = /\b(au revoir|à plus|bonne nuit|merci c'est tout|c'est tout merci|ce sera tout|rien d'autre)\b/i;

async function runTurn(start, { muted = false } = {}) {
  setPhase("reflexion");
  life.setEmotion("concentration");
  speaker.muted = muted;
  speaker.begin();
  let said = false, reply = "";
  controller = new AbortController();
  const filler = setTimeout(() => { if (!said) { said = true; speaker.push("Hmm… "); } }, 2200);
  try {
    await start(ev => {
      if (ev.type === "emotion") life.setEmotion(ev.name);
      else if (ev.type === "text") { if (ev.text.trim()) said = true; reply += ev.text; speaker.push(ev.text); }
      else if (ev.type === "status" && !said && STATUS[ev.tool]) { said = true; speaker.push(STATUS[ev.tool] + " "); }
      else if (ev.type === "done") { const c = ev.cards[ev.cards.length - 1]; if (c) showCard(c); }
      else if (ev.type === "error") { life.setHalo("probleme"); speaker.push(ev.message); }
    }, controller.signal);
  } catch (e) {
    if (e.name !== "AbortError") { life.setEmotion("inquietude"); speaker.push(/fetch|network/i.test(e.message) ? "Je n'arrive pas à joindre mon serveur. Vérifie la connexion internet." : e.message); }
  }
  clearTimeout(filler);
  speaker.end();
  await speaker.whenIdle();
  speaker.muted = false;
  if (reply.trim()) addThread("noemia", reply.replace(/\s+/g, " ").trim());
  setTimeout(() => { if (phase === "repos") life.setEmotion("neutre"); }, 1500);
  if (conversation && !muted) listen(); else setPhase("repos");
}

function ask(text, opts = {}) {
  showSub(text, "toi");
  addThread("toi", text, opts.imageUrl);
  if (GOODBYE.test(text)) conversation = false;
  if (card && !card.actionId && card.kind !== "liste") clearCard();
  const body = opts.image ? { text, image: opts.image } : { text };
  return runTurn((onEvent, signal) => stream("/api/chat/stream", body, onEvent, signal), opts);
}

function onHeard(text) {
  if (!text) { conversation = false; setPhase("repos"); showSub("Je reste là si tu as besoin."); return; }
  ask(text);
}

function listen() {
  setPhase("ecoute");
  showSub("Je t'écoute…");
  if (!ear.start(conversation ? 6000 : 8000)) { conversation = false; setPhase("repos"); }
}

$("#mic").onclick = () => {
  if (phase === "parole") { controller?.abort(); speaker.stop(); conversation = true; return listen(); }
  if (phase === "ecoute") return ear.finish();
  if (phase === "reflexion") return;
  conversation = true; life.setEmotion("neutre"); listen();
};
addEventListener("keydown", e => {
  if (e.key === "Escape") { controller?.abort(); speaker.stop(); ear.abort(); conversation = false; setPhase("repos"); showSub("À tout à l'heure."); }
});
$("#composer").onsubmit = e => {
  e.preventDefault();
  const t = $("#text").value.trim(); if (!t) return;
  $("#text").value = ""; conversation = false; ear.abort();
  ask(t, { muted: settings.voixEcrit === false });
};

// ---------------------------------------------------------------- cartes
const ICONES = { "sun.max.fill": "☀️", "cloud.sun.fill": "⛅", "cloud.fill": "☁️", "cloud.fog.fill": "🌫️", "cloud.drizzle.fill": "🌦️", "cloud.rain.fill": "🌧️", "cloud.snow.fill": "🌨️", "cloud.bolt.rain.fill": "⛈️" };
const icone = i => ICONES[i] || "⛅";
const clearCard = () => { card = null; $("#card-zone").innerHTML = ""; };

function showCard(c) {
  card = c;
  const zone = $("#card-zone"); zone.innerHTML = "";
  const box = el("div", { className: "card" });
  const head = el("div", { className: "eyebrow" }, el("span", { textContent: c.eyebrow }));
  if (!c.actionId) head.append(el("button", { className: "close", textContent: "✕", title: "Fermer", onclick: clearCard }));
  box.append(head);
  const d = c.data || {};
  const buttons = (label, getEdits) => el("div", { className: "acts" },
    el("button", { textContent: "Annuler", onclick: async () => { clearCard(); await api(`/api/actions/${c.actionId}/cancel`, { method: "POST", body: "{}" }).catch(() => {}); addThread("action", "Annulé"); } }),
    el("button", { className: "go", textContent: label, onclick: () => confirmCard(c.actionId, getEdits?.()) }));

  if (c.kind === "email" && c.actionId && c.data) {
    const sujet = el("input", { value: d.sujet, "aria-label": "Sujet" });
    const corps = el("textarea", { value: d.corps, "aria-label": "Texte de l'email" });
    box.append(el("p", { textContent: "À : " + d.a.join(", ") }), sujet, corps,
      buttons("Envoyer", () => (sujet.value !== d.sujet || corps.value !== d.corps ? { sujet: sujet.value, corps: corps.value } : undefined)));
  } else if (c.kind === "evenement" && c.actionId && c.data) {
    const local = iso => { if (!iso) return ""; const x = new Date(iso); return new Date(x.getTime() - x.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
    const titre = el("input", { value: d.titre }), lieu = el("input", { value: d.lieu || "", placeholder: "Lieu" });
    const debut = el("input", { type: "datetime-local", value: local(d.debut), step: 300 }), fin = el("input", { type: "datetime-local", value: local(d.fin), step: 300 });
    box.append(titre);
    if (d.debut) box.append(el("div", { className: "row" }, el("label", { textContent: "Début" }), debut), el("div", { className: "row" }, el("label", { textContent: "Fin" }), fin));
    box.append(lieu, buttons("Confirmer", () => {
      const e = {};
      if (titre.value !== d.titre) e.titre = titre.value;
      if (lieu.value !== (d.lieu || "")) e.lieu = lieu.value;
      if (d.debut && debut.value !== local(d.debut)) e.debut = debut.value;
      if (d.fin && fin.value !== local(d.fin)) e.fin = fin.value;
      return Object.keys(e).length ? e : undefined;
    }));
  } else if (c.kind === "tache" && c.actionId && c.data) {
    const inputs = d.titres.map(t => el("input", { value: t }));
    box.append(...inputs, buttons("Ajouter", () => ({ titres: inputs.map(i => i.value.trim()).filter(Boolean) })));
  } else if (c.kind === "liste") {
    for (const t of d.taches) {
      const cb = el("input", { type: "checkbox" });
      const row = el("label", { className: "check" }, cb, el("span", { textContent: t.titre }));
      cb.onchange = () => {
        if (!cb.checked) return;
        cb.disabled = true; row.classList.add("done");
        api("/api/tasks/complete", { method: "POST", body: JSON.stringify({ liste: d.liste, id: t.id, titre: t.titre, compte: d.compte }) })
          .then(() => addThread("action", `${t.titre} : fait`)).catch(e => showSub(e.message));
      };
      box.append(row);
    }
  } else if (c.kind === "meteo") {
    box.append(el("h3", { textContent: `${icone(d.maintenant.icone)} ${c.title}` }),
      el("div", { className: "days" }, d.jours.map((j, i) => el("div", { className: "day" },
        el("div", { textContent: i === 0 ? "Auj." : new Date(j.date + "T12:00").toLocaleDateString("fr-FR", { weekday: "short" }) }),
        el("div", { className: "ic", textContent: icone(j.icone) }),
        el("div", { textContent: `${j.max}° / ${j.min}°` }),
        j.pluie ? el("div", { textContent: `💧 ${j.pluie} %`, style: "color:var(--halo)" }) : null))));
  } else if (c.kind === "photo") {
    box.append(el("img", { className: "photo", src: d.uri, alt: "" }));
  } else {
    if (c.title) box.append(el("h3", { textContent: c.title }));
    if (c.body) box.append(el("p", { textContent: c.body }));
    if (c.actionId) box.append(buttons(c.kind === "suppression" ? "Supprimer" : "Confirmer"));
  }
  zone.append(box);
  if (!c.actionId && !["liste", "meteo", "photo"].includes(c.kind)) setTimeout(() => { if (card === c) clearCard(); }, 12000);
}

async function confirmCard(id, edits) {
  clearCard();
  try {
    const r = await api(`/api/actions/${id}/confirm`, { method: "POST", body: JSON.stringify({ edits, tz: TZ }) });
    addThread("action", r.result); showSub(r.result);
    life.setEmotion("sourire"); await speaker.sayNow("C'est fait."); setPhase("repos");
  } catch (e) { showSub(e.message); }
}

// ---------------------------------------------------------------- bandeau « Aujourd'hui » et actions rapides
async function loadToday() {
  try {
    const pos = await device();
    const t = await api(`/api/today?tz=${encodeURIComponent(TZ)}${pos.lieu ? `&lat=${pos.lieu.lat}&lon=${pos.lieu.lon}` : ""}`);
    const box = $("#today"); box.innerHTML = "";
    const chip = (label, q, accent) => box.append(el("button", { className: "chip" + (accent ? " accent" : ""), textContent: label, onclick: () => { conversation = true; ask(q); } }));
    if (t.prochain?.debut) chip(`${new Date(t.prochain.debut).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })} · ${t.prochain.titre}`, `Parle-moi de mon rendez-vous « ${t.prochain.titre} ».`);
    else chip("Aucun rendez-vous restant", "Qu'est-ce que j'ai demain ?");
    if (t.meteo) chip(`${icone(t.meteo.icone)} ${t.meteo.temperature}°${t.meteo.max != null ? ` · max ${t.meteo.max}°` : ""}`, "Quel temps va-t-il faire cette semaine ?");
    if (t.taches) chip(`${t.taches} tâche${t.taches > 1 ? "s" : ""} aujourd'hui`, "Quelles sont mes tâches du jour ?");
    if (t.urgents) chip(`${t.urgents} email${t.urgents > 1 ? "s" : ""} important${t.urgents > 1 ? "s" : ""}`, "Résume-moi mes emails importants.", true);
  } catch {}
}

function quickActions() {
  const h = new Date().getHours();
  const base = [["Réunion", () => openMeeting()], ["Montrer une image", () => $("#file").click()]];
  const q = t => () => { conversation = true; ask(t); };
  const brief = kind => () => { conversation = true; addThread("toi", kind === "soir" ? "Ma journée" : "Mon point du matin"); runTurn((on, sig) => stream("/api/briefing/stream", { kind }, on, sig)); };
  const list = h >= 5 && h < 11 ? [["Mon point du matin", brief("matin")], ["Mes rendez-vous", q("Quels sont mes rendez-vous aujourd'hui ?")], ...base, ["Mes emails", q("Quels emails importants ai-je reçus ?")]]
    : h < 17 ? [["Prochain rendez-vous", q("C'est quoi mon prochain rendez-vous ?")], ...base, ["Mes emails", q("Quoi de neuf dans mes emails ?")], ["Courses", q("Montre-moi ma liste de courses.")]]
    : [["Ma journée", brief("soir")], ["Demain", q("Qu'est-ce qui m'attend demain ?")], ["Courses", q("Montre-moi ma liste de courses.")], ...base];
  const box = $("#quick"); box.innerHTML = "";
  for (const [label, fn] of list) box.append(el("button", { textContent: label, onclick: fn }));
}

// ---------------------------------------------------------------- image ou PDF
$("#btn-image").onclick = () => $("#file").click();
$("#file").onchange = async () => {
  const f = $("#file").files[0]; $("#file").value = "";
  if (!f) return;
  if (f.type === "application/pdf") {
    const data = btoa(new Uint8Array(await f.arrayBuffer()).reduce((s, b) => s + String.fromCharCode(b), ""));
    addThread("toi", `📄 ${f.name}`);
    setPhase("reflexion");
    try {
      const r = await api("/api/chat", { method: "POST", body: JSON.stringify({ text: "Résume ce document et dis-moi ce que je dois en faire.", tz: TZ, document: { data, media_type: "application/pdf" } }) });
      addThread("noemia", r.reply); await speaker.sayNow(r.reply);
    } catch (e) { showSub(e.message); }
    return setPhase("repos");
  }
  const img = await createImageBitmap(f);
  const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
  const cv = el("canvas", { width: Math.round(img.width * scale), height: Math.round(img.height * scale) });
  cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
  const url = cv.toDataURL("image/jpeg", 0.6);
  showCard({ kind: "photo", eyebrow: "Image", title: "", data: { uri: url } });
  conversation = true;
  ask("Qu'est-ce que tu vois ? Dis-moi l'essentiel et ce que je peux en faire.", { image: { data: url.split(",")[1], media_type: "image/jpeg" }, imageUrl: url });
};

// ---------------------------------------------------------------- mode réunion
function openMeeting() {
  if (!Recognition) return showSub("Le mode réunion a besoin de Microsoft Edge.");
  controller?.abort(); speaker.stop(); ear.abort(); conversation = false; setPhase("repos");
  const dlg = $("#meeting"), body = $("#meet-body"), acts = $("#meet-acts");
  let committed = "", current = "", running = true, seconds = 0;
  body.innerHTML = ""; const live = el("p", { textContent: "Je prends des notes. Laisse le PC près de vous, je m'occupe du reste.", style: "color:var(--muted)" }); body.append(live);
  const timer = setInterval(() => { seconds++; $("#meet-timer").textContent = `● ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`; }, 1000);
  let rec;
  const startRec = () => {
    rec = new Recognition(); rec.lang = "fr-FR"; rec.continuous = true; rec.interimResults = true;
    rec.onresult = e => { current = Array.from(e.results).map(x => x[0].transcript).join(" "); live.style.color = ""; live.textContent = (committed + " " + current).trim(); body.scrollTop = body.scrollHeight; };
    rec.onend = () => { committed = (committed + " " + current).trim(); current = ""; if (running) startRec(); };
    rec.start();
  };
  startRec();
  const stop = () => { running = false; clearInterval(timer); try { rec.stop(); } catch {} };
  acts.innerHTML = "";
  acts.append(el("button", { textContent: "Annuler", onclick: () => { stop(); dlg.close(); } }),
    el("button", { className: "go", textContent: "Terminer", onclick: async () => {
      stop();
      const transcript = (committed + " " + current).trim();
      body.innerHTML = ""; body.append(el("p", { textContent: "Je rédige le compte rendu…", style: "color:var(--muted)" })); acts.innerHTML = "";
      let s;
      try { s = await api("/api/meeting", { method: "POST", body: JSON.stringify({ transcript, minutes: Math.max(1, Math.round(seconds / 60)) }) }); }
      catch (e) { s = { titre: "Réunion", resume: "Je n'ai pas pu préparer le compte rendu : " + e.message, decisions: [], taches: [] }; }
      body.innerHTML = "";
      body.append(el("h2", { textContent: s.titre, style: "font:500 22px var(--display);margin:0 0 8px" }), el("p", { textContent: s.resume }));
      if (s.decisions.length) body.append(el("div", { className: "group", textContent: "Décisions" }), el("ul", {}, s.decisions.map(d => el("li", { textContent: d }))));
      if (s.taches.length) body.append(el("div", { className: "group", textContent: "Tâches à créer" }));
      const boxes = s.taches.map(t => { const cb = el("input", { type: "checkbox", checked: true }); body.append(el("label", { className: "check" }, cb, el("span", { textContent: t }))); return [cb, t]; });
      addThread("noemia", `Compte rendu « ${s.titre} » : ${s.resume}`);
      acts.append(el("button", { textContent: "Fermer", onclick: () => dlg.close() }));
      if (boxes.length) acts.append(el("button", { className: "go", textContent: "Créer les tâches cochées", onclick: async e => {
        const titres = boxes.filter(([cb]) => cb.checked).map(([, t]) => t);
        try { const r = await api("/api/tasks/add", { method: "POST", body: JSON.stringify({ titres, liste: "Réunions" }) }); e.target.textContent = `${titres.length} tâche(s) ajoutée(s) à « ${r.liste} »`; e.target.disabled = true; }
        catch (err) { e.target.textContent = err.message; }
      } }));
    } }));
  $("#meet-timer").textContent = "● 0:00";
  dlg.showModal();
}

// ---------------------------------------------------------------- profil
$("#btn-profile").onclick = () => openProfile();
// Téléphone : le fil des échanges s'ouvre par-dessus la scène
$("#btn-thread").onclick = () => { document.body.classList.add("thread-open"); renderThread(); };
$("#btn-thread-close").onclick = () => document.body.classList.remove("thread-open");
$("#btn-reset").onclick = async () => { await api("/api/reset", { method: "POST", body: "{}" }).catch(() => {}); thread.length = 0; renderThread(); showSub("Nouvelle conversation. Mes souvenirs sont conservés."); };

// Profil : un menu clair, chaque rubrique s'ouvre sur sa page avec un bouton « ‹ Profil ».
const ICON = {
  sparkles: "M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z",
  volume: "M4 9h4l5-4v14l-5-4H4zM16.5 8.5a5 5 0 0 1 0 7",
  google: "M20.5 12.2c0-.6-.1-1.2-.2-1.7H12v3.3h4.8a4.1 4.1 0 0 1-1.8 2.7v2.2h2.9c1.7-1.6 2.6-3.9 2.6-6.5zM12 21c2.4 0 4.5-.8 5.9-2.2l-2.9-2.2c-.8.5-1.8.9-3 .9a5.3 5.3 0 0 1-5-3.6H4v2.3A9 9 0 0 0 12 21z",
  help: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01",
  key: "M14.5 9.5a4 4 0 1 0-5 3.9V21h3v-2h2v-2h-2v-3.6a4 4 0 0 0 2-3.9z",
  logout: "M10 4H5v16h5M15 8l4 4-4 4M19 12H9",
  chevron: "M9 5l7 7-7 7",
  back: "M15 5l-7 7 7 7",
  check: "M5 12.5l4.5 4.5L19 7.5",
};
const svg = (name, size = 20) => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("width", size); s.setAttribute("height", size); s.setAttribute("aria-hidden", "true");
  s.innerHTML = `<path d="${ICON[name]}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`;
  return s;
};
// Noms des voix de Windows sans le jargon (« Microsoft Denise Online (Natural) - French (France) » → « Denise »)
const voiceName = v => v.name.replace(/^Microsoft\s+/i, "").replace(/\s*Online.*$|\s*-\s*French.*$|\s*\(.*$/i, "").trim() || v.name;
const PAGE_TITLES = { menu: "Profil", voix: "Voix", comptes: "Comptes Google", aide: "Aide et prise en main", avance: "Avancé" };

async function openProfile(page = "menu") {
  const dlg = $("#profile"), body = $("#profile-body");
  if (!dlg.open) dlg.showModal();
  $("#profile-title").textContent = PAGE_TITLES[page];
  body.innerHTML = "<p class='note'>Chargement…</p>";
  let me;
  try { me = await api("/api/me"); } catch (e) { body.innerHTML = ""; body.append(el("p", { className: "note", textContent: e.message })); return; }
  body.innerHTML = "";
  const view = el("div", { className: "page" });
  body.append(view);
  const section = (...rows) => el("div", { className: "section" }, ...rows);
  const note = t => el("p", { className: "note", textContent: t });
  const close = fn => () => { dlg.close(); fn(); };
  if (page !== "menu") view.append(el("button", { className: "back", onclick: () => openProfile() }, svg("back", 18), el("span", { textContent: "Profil" })));

  if (page === "menu") {
    const row = (icon, title, sub, onclick, danger) => el("button", { className: "prow" + (danger ? " danger" : ""), onclick },
      el("span", { className: "badge" }, svg(icon)), el("span", { className: "row-text" }, el("b", { textContent: title }), sub ? el("small", { textContent: sub }) : null),
      danger ? null : svg("chevron", 18));
    neural = me.voix.length > 0 && me.settings.voixNeurale !== "off";
    const vId = me.settings.voixNeurale ?? me.voix[0]?.id;
    const vLabel = neural ? (me.voix.find(v => v.id === vId)?.label.split(" (")[0] ?? "Voix neuronale") : (currentVoice() ? voiceName(currentVoice()) : "Voix de Windows");
    view.append(el("h3", { className: "hello", textContent: me.settings.persona?.surnom || me.name }),
      section(
        row("sparkles", "Ma NOÉMIA", "Personnalité, ton, vocabulaire, agendas", close(() => startOnboarding("surnom"))),
        row("volume", "Voix", vLabel, () => openProfile("voix")),
        row("google", "Comptes Google", `${me.accounts.length} compte${me.accounts.length > 1 ? "s" : ""} relié${me.accounts.length > 1 ? "s" : ""}`, () => openProfile("comptes")),
        row("help", "Aide et prise en main", "Tutoriel, idées de phrases", () => openProfile("aide")),
        row("key", "Avancé", "Abonnement Claude, connecteur, conversation", () => openProfile("avance"))),
      section(row("logout", "Se déconnecter", null, async () => {
        if (!confirm("Se déconnecter ? Tu devras te reconnecter avec Google.")) return;
        await api("/api/logout", { method: "POST", body: "{}" }).catch(() => {}); dlg.close(); signOut();
      }, true)));
  }

  if (page === "voix") {
    const list = el("div", { className: "section" });
    const pick = (label, on, onclick) => el("button", { className: "prow choice" + (on ? " on" : ""), "aria-pressed": on, onclick }, el("span", { className: "row-text" }, el("b", { textContent: label })), on ? svg("check") : el("span"));
    const draw = () => {
      list.innerHTML = "";
      const cur = me.settings.voixNeurale ?? me.voix[0]?.id;
      if (me.voix.length) for (const v of [...me.voix, { id: "off", label: "Voix de Windows (sans connexion)" }])
        list.append(pick(v.label, cur === v.id, async () => {
          me.settings.voixNeurale = v.id; neural = v.id !== "off"; draw();
          await saveSettingsRemote({ voixNeurale: v.id });
          speaker.sayNow("Voici ma voix. Elle te plaît ?").then(() => setPhase("repos"));
        }));
      if (!me.voix.length || cur === "off") for (const v of frenchVoices().slice(0, 6))
        list.append(pick(voiceName(v), currentVoice()?.name === v.name, () => {
          settings.voix = v.name; saveSettings(); draw();
          speaker.sayNow("Voici ma voix. Elle te plaît ?").then(() => setPhase("repos"));
        }));
    };
    draw();
    const rate = el("input", { type: "range", min: 0.8, max: 1.2, step: 0.05, value: me.settings.rate ?? settings.vitesse ?? 1, "aria-label": "Vitesse de la voix" });
    rate.onchange = async () => { const r = Number(rate.value); settings.vitesse = r; saveSettings(); await saveSettingsRemote({ rate: r }); speaker.sayNow("Je parle à cette vitesse.").then(() => setPhase("repos")); };
    const vocal = el("input", { type: "checkbox", checked: settings.voixEcrit !== false });
    vocal.onchange = () => { settings.voixEcrit = vocal.checked; saveSettings(); };
    view.append(note(me.voix.length ? "Ma voix est la même sur l'iPhone et les PC. Clique sur une voix pour l'écouter." : "La voix neuronale n'est pas encore activée sur le serveur : j'utilise les voix de Windows."),
      list,
      section(el("label", { className: "prow" }, el("span", { className: "row-text" }, el("b", { textContent: "Vitesse" })), el("span", { className: "ob-rate" }, el("span", { textContent: "Lente" }), rate, el("span", { textContent: "Rapide" }))),
        el("label", { className: "prow" }, el("span", { className: "row-text" }, el("b", { textContent: "Répondre à voix haute quand j'écris" })), vocal)));
  }

  if (page === "comptes") {
    view.append(note("Agenda, tâches, emails et contacts de chaque compte sont accessibles à NOÉMIA. Pour ajouter un compte, utilise l'appli iPhone."),
      section(...me.accounts.map(a => el("div", { className: "prow" }, el("span", { className: "row-text" }, el("b", { textContent: a.email }), el("small", { textContent: a.label + (a.is_primary ? " · principal" : "") }))))));
  }

  if (page === "aide") {
    view.append(section(
      el("button", { className: "prow", onclick: close(() => startOnboarding("tuto")) }, el("span", { className: "row-text" }, el("b", { textContent: "Revoir la prise en main" })), svg("chevron", 18)),
      el("button", { className: "prow", onclick: close(() => startOnboarding(0)) }, el("span", { className: "row-text" }, el("b", { textContent: "Refaire tous mes réglages" })), svg("chevron", 18))),
      note("Clique sur une phrase pour me la dire :"));
    try {
      for (const t of (await loadGuide()).examples) {
        const list = el("div", { className: "ob-phrases" });
        for (const p of t.phrases) list.append(el("button", { className: "chip", textContent: `« ${p} »`, onclick: close(() => { conversation = true; ask(p); }) }));
        view.append(el("div", { className: "group", textContent: t.theme }), list);
      }
    } catch {}
  }

  if (page === "avance") {
    view.append(el("div", { className: "group", textContent: "Abonnement Claude" }));
    if (me.forfait) {
      view.append(section(el("div", { className: "prow" }, el("span", { className: "row-text" },
        el("b", { textContent: me.forfait.connecteurs ? "Relié, avec tes connecteurs Claude" : "Relié" }),
        el("small", { textContent: `Modèle ${me.forfait.model === "opus" ? "Opus" : "Sonnet"} · si l'abonnement est épuisé, je bascule sur mon cerveau de secours` })), svg("check"))),
        el("button", { className: "btn danger", textContent: "Délier l'abonnement", onclick: async () => { if (!confirm("Délier ton abonnement Claude ?")) return; await api("/api/forfait", { method: "DELETE" }); openProfile("avance"); } }));
    } else {
      const tok = el("input", { type: "password", placeholder: "sk-ant-oat01-…", autocomplete: "off", id: "jeton" });
      const msg = el("p", { className: "note", role: "alert" });
      view.append(note("Dans PowerShell, lance « claude setup-token », connecte-toi, puis colle ici le jeton affiché. Il est chiffré et ne sert qu'à toi."),
        el("label", { className: "field-label", htmlFor: "jeton", textContent: "Jeton Claude" }), tok,
        el("button", { className: "btn", textContent: "Relier mon abonnement", onclick: async e => {
          e.target.disabled = true; msg.textContent = "Vérification auprès de Claude…";
          try { await api("/api/forfait", { method: "PUT", body: JSON.stringify({ token: tok.value.trim(), model: "sonnet" }) }); openProfile("avance"); }
          catch (err) { msg.textContent = err.message; e.target.disabled = false; }
        } }), msg);
    }
    view.append(el("div", { className: "group", textContent: "NOÉMIA dans l'appli Claude" }),
      note("Cette adresse permet à l'appli Claude de consulter ton agenda, tes emails, tes tâches et ma mémoire. Garde-la secrète."));
    const mcpBox = el("div", { className: "stack" });
    const showKey = url => {
      mcpBox.innerHTML = "";
      mcpBox.append(el("code", { className: "url", textContent: url }), el("div", { className: "btns" },
        el("button", { className: "btn", textContent: "Copier l'adresse", onclick: e => navigator.clipboard.writeText(url).then(() => (e.target.textContent = "Adresse copiée")) }),
        el("button", { className: "btn danger", textContent: "Désactiver", onclick: async () => { await api("/api/mcp-key", { method: "DELETE" }); openProfile("avance"); } })));
    };
    mcpBox.append(el("button", { className: "btn ghost", textContent: me.mcp ? "Créer une nouvelle adresse" : "Créer l'adresse", onclick: async () => showKey((await api("/api/mcp-key", { method: "POST", body: "{}" })).url) }));
    view.append(mcpBox, el("div", { className: "group", textContent: "Conversation" }),
      el("button", { className: "btn ghost", textContent: "Repartir d'une conversation neuve", onclick: close(() => $("#btn-reset").click()) }));
  }
}

// ---------------------------------------------------------------- parcours « Tuto – Aide »
// Réglages guidés juste après la connexion, puis prise en main ; relançable depuis le profil.
// Les étapes viennent du serveur (les mêmes que sur l'iPhone) ; NOÉMIA dit chaque étape à voix haute.
let guide = null;
const loadGuide = async () => (guide ??= await api("/api/onboarding"));
Object.assign(ICON, {
  mic: "M9 3h6v11H9zM5 11a7 7 0 0 0 14 0M12 18v3",
  hand: "M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11.5V6a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-7 7h-.5A6.5 6.5 0 0 1 4 15.5l-1-3a1.5 1.5 0 0 1 2.7-1.2L8 14",
  keyboard: "M3 7h18v10H3zM7 11h.01M11 11h.01M15 11h.01M8 14h8",
  bolt: "M13 3L5 13h6l-1 8 8-10h-6z",
  users: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.8-3.3 3.3-5 6.5-5s5.7 1.7 6.5 5M16 4.5a3.5 3.5 0 0 1 0 6.5M18 15c2 .6 3.2 2.3 3.5 5",
  "device-desktop": "M3 4h18v12H3zM8 20h8M12 16v4",
});
const saveSettingsRemote = patch => api("/api/settings", { method: "PATCH", body: JSON.stringify(patch) }).catch(() => {});

async function startOnboarding(from = 0) {
  let g, me;
  try { [g, me] = await Promise.all([loadGuide(), api("/api/me")]); } catch (e) { return showSub(e.message); }
  const steps = g.steps;
  const persona = { ...(me.settings.persona || {}) };
  if (!persona.surnom) persona.surnom = me.name;
  for (const s of steps) if (s.kind === "choice" && persona[s.key] == null) persona[s.key] = s.default;
  let i = typeof from === "string" ? Math.max(0, steps.findIndex(s => s.id === from)) : from;
  const box = $("#onboard");
  controller?.abort(); ear.abort(); conversation = false; clearCard();
  document.body.classList.add("onboarding");

  const finish = async thenAsk => {
    await saveSettingsRemote({ persona, onboarding: { done: true, at: new Date().toISOString() } });
    speaker.stop(); box.hidden = true; box.innerHTML = ""; document.body.classList.remove("onboarding"); setPhase("repos");
    if (thenAsk) { conversation = true; ask(thenAsk); }
    else showSub(`À toi de jouer${persona.surnom ? ", " + persona.surnom : ""}. Touche le micro ou écris-moi.`);
  };
  const go = d => { i = Math.min(steps.length - 1, Math.max(0, i + d)); render(); };
  const option = (label, hint, selected, onclick) =>
    el("button", { className: "ob-opt" + (selected ? " on" : ""), onclick }, el("b", { textContent: label }), hint ? el("span", { textContent: hint }) : null);

  function render() {
    const s = steps[i];
    speaker.stop();
    box.hidden = false; box.innerHTML = "";
    box.append(el("div", { className: "ob-progress" }, el("span", { style: `width:${Math.round(((i + 1) / steps.length) * 100)}%` })),
      el("div", { className: "eyebrow", textContent: `Tuto et réglages · ${i + 1}/${steps.length}` }),
      el("h2", { textContent: s.title }));
    const c = el("div", { className: "ob-content" });
    box.append(c);

    if (s.kind === "intro" || s.kind === "permissions") c.append(el("p", { textContent: s.body }));
    if (s.kind === "choice") {
      const opts = el("div", { className: "ob-opts" });
      const draw = () => { opts.innerHTML = ""; for (const o of s.options) opts.append(option(o.label, o.hint, persona[s.key] === o.value, () => { persona[s.key] = o.value; draw(); })); };
      draw(); c.append(opts);
    }
    if (s.kind === "text") {
      const field = s.key === "surnom" ? el("input", { value: persona[s.key] ?? "", placeholder: s.placeholder })
        : el("textarea", { value: persona[s.key] ?? "", placeholder: s.placeholder, rows: 3 });
      field.oninput = () => { persona[s.key] = field.value.trim(); };
      field.onkeydown = e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); go(1); } };
      c.append(field);
      if (s.optional) c.append(el("p", { className: "note", textContent: "Facultatif : tu peux passer cette question." }));
      setTimeout(() => field.focus(), 50);
    }
    if (s.kind === "voice") {
      const opts = el("div", { className: "ob-opts" });
      const cur = () => me.settings.voixNeurale ?? me.voix[0]?.id;
      const draw = () => {
        opts.innerHTML = "";
        for (const v of [...me.voix, { id: "off", label: "Voix de Windows (hors ligne)" }])
          opts.append(option(v.label, null, cur() === v.id, async () => {
            me.settings.voixNeurale = v.id; neural = v.id !== "off"; draw();
            await saveSettingsRemote({ voixNeurale: v.id });
            speaker.sayNow("Bonjour, je suis NOÉMIA. Cette voix te plaît ?").then(() => setPhase("repos"));
          }));
      };
      if (me.voix.length) { draw(); c.append(opts); }
      else c.append(el("p", { className: "note", textContent: "La voix neuronale n'est pas encore activée sur le serveur : j'utilise pour l'instant les voix de Windows (réglables dans le profil)." }));
      const rate = el("input", { type: "range", min: 0.8, max: 1.2, step: 0.05, value: me.settings.rate ?? settings.vitesse ?? 1 });
      rate.onchange = async () => {
        const r = Number(rate.value); settings.vitesse = r; saveSettings(); me.settings.rate = r;
        await saveSettingsRemote({ rate: r });
        speaker.sayNow("Je parle à cette vitesse.").then(() => setPhase("repos"));
      };
      c.append(el("label", { className: "ob-rate" }, el("span", { textContent: "Plus lente" }), rate, el("span", { textContent: "Plus rapide" })));
    }
    if (s.kind === "permissions") {
      const state = el("p", { className: "note" });
      c.append(el("div", { className: "ob-opts" },
        option("Autoriser le micro", "Pour que je t'entende", false, async () => {
          try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach(t => t.stop()); state.textContent = "Micro autorisé."; }
          catch { state.textContent = "Micro refusé : clique sur l'icône à gauche de la barre d'adresse pour l'autoriser."; }
        }),
        option("Autoriser la position", "Pour la météo et les trajets", false, async () => { position = null; state.textContent = (await device()).lieu ? "Position autorisée." : "Position refusée ou indisponible."; })),
        state);
    }
    if (s.kind === "tutorial") {
      const grid = el("div", { className: "ob-tips" });
      for (const t of s.tips.filter(t => t.device !== "ios"))
        grid.append(el("div", { className: "ob-tip" }, el("i", {}, svg(ICON[t.icon] ? t.icon : "help", 20)), el("b", { textContent: t.title }), el("span", { textContent: t.body })));
      c.append(grid);
    }
    if (s.kind === "done") {
      c.append(el("p", { textContent: s.body }),
        el("button", { className: "btn", textContent: `Essayer : « ${s.tryPhrase} »`, onclick: () => finish(s.tryPhrase) }));
    }

    const nav = el("div", { className: "ob-nav" });
    nav.append(i > 0 ? el("button", { className: "btn ghost", textContent: "Précédent", onclick: () => go(-1) }) : el("span"));
    nav.append(el("button", { className: "link", textContent: s.kind === "done" ? "Terminer" : "Passer le tuto", onclick: () => finish() }));
    if (s.kind !== "done") nav.append(el("button", { className: "btn", textContent: i === 0 ? "Commencer" : "Suivant", onclick: () => go(1) }));
    box.append(nav);
    speaker.sayNow(s.say).then(() => setPhase("repos"));
  }
  render();
}

// ---------------------------------------------------------------- démarrage
async function boot() {
  if (!token) { $("#login").hidden = false; return; }
  $("#app").hidden = false;
  setPhase("repos");
  renderThread();
  quickActions(); setInterval(quickActions, 15 * 60_000);
  loadToday(); setInterval(loadToday, 10 * 60_000);
  if (startAction === "reunion") openMeeting();
  try {
    const me = await api("/api/me");
    neural = (me.voix?.length ?? 0) > 0 && me.settings?.voixNeurale !== "off";
    if (!me.settings?.onboarding?.done && startAction !== "reunion") startOnboarding(0);
    else showSub(`Bonjour ${me.settings?.persona?.surnom || me.name}. Touche le micro ou écris-moi.`);
    const h = await api("/api/history?limit=30");
    for (const x of h.reverse()) thread.push({ who: x.role === "toi" ? "toi" : x.role === "action" ? "action" : "noemia", text: x.text, at: new Date(x.at.replace(" ", "T") + "Z").getTime() });
    renderThread();
  } catch {}
}
speechSynthesis.onvoiceschanged = () => {};
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
boot();

// Parcours « Tuto – Aide » : juste après la connexion, NOÉMIA fait connaissance (ton, tutoiement,
// vocabulaire, voix…), demande ses accès puis montre comment lui parler. Relançable depuis le profil.
// Les étapes viennent du serveur, les mêmes que dans l'appli Windows ; NOÉMIA dit chaque étape.
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ExpoSpeechRecognitionModule } from "expo-speech-recognition";
import { Avatar, type AvatarHandle } from "../avatar/Avatar";
import { api, type GuideStep, type Me } from "../api";
import { Speaker } from "../speaker";
import { requestAll } from "../device";
import { askNotificationPermission } from "../notifications";
import { useDaylight } from "../theme";
import { FadeIn } from "../ui";

type Props = { from?: string | number; onDone: (tryPhrase?: string) => void };

const TIP_ICONS: Record<string, string> = { mic: "🎙", hand: "✋", keyboard: "⌨️", check: "✅", bolt: "⚡", users: "👥", "brand-apple": "📱", help: "❓" };

export function Onboarding({ from = 0, onDone }: Props) {
  const { c, mode } = useDaylight();
  const insets = useSafeAreaInsets();
  const avatar = useRef<AvatarHandle>(null);
  const [ready, setReady] = useState(false);
  const [steps, setSteps] = useState<GuideStep[] | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [i, setI] = useState(0);
  const [persona, setPersona] = useState<Record<string, string>>({});
  const [perm, setPerm] = useState("");
  const [error, setError] = useState("");

  const send = (m: Parameters<AvatarHandle["send"]>[0]) => avatar.current?.send(m);
  const speaker = useRef(new Speaker({
    onStart: () => send({ type: "halo", state: "parole" }),
    onWord: word => send({ type: "word", word, rate: speaker.current.rate }),
    onEstimate: (text, duration) => send({ type: "speak", text, rate: speaker.current.rate, duration }),
    onLevel: v => send({ type: "level", v }),
    onIdle: () => { send({ type: "silence" }); send({ type: "halo", state: "repos" }); },
  }));

  useEffect(() => {
    Promise.all([api.guide(), api.me()]).then(([g, m]) => {
      const p: Record<string, string> = { ...(m.settings.persona ?? {}) };
      if (!p.surnom) p.surnom = m.name;
      for (const s of g.steps) if (s.kind === "choice" && p[s.key] == null) p[s.key] = s.default;
      setPersona(p); setMe(m); setSteps(g.steps);
      setI(typeof from === "string" ? Math.max(0, g.steps.findIndex(s => s.id === from)) : from);
      const sp = speaker.current;
      sp.voice = m.settings.voice; sp.rate = m.settings.rate ?? 1;
      sp.neural = (m.voix?.length ?? 0) > 0 && m.settings.voixNeurale !== "off";
    }).catch(e => setError(e.message));
    return () => { speaker.current.stop(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (ready) send({ type: "theme", value: mode }); }, [ready, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  // NOÉMIA dit chaque étape
  const step = steps?.[i];
  useEffect(() => {
    if (!ready || !step) return;
    setPerm("");
    send({ type: "emotion", name: step.kind === "done" ? "joie" : "sourire" });
    speaker.current.stop().then(() => speaker.current.sayNow(step.say));
  }, [ready, step?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = async (tryPhrase?: string) => {
    await speaker.current.stop();
    await api.patchSettings({ persona, onboarding: { done: true, at: new Date().toISOString() } }).catch(() => {});
    onDone(tryPhrase);
  };
  const go = (d: number) => setI(x => Math.min((steps?.length ?? 1) - 1, Math.max(0, x + d)));
  const set = (key: string, value: string) => setPersona(p => ({ ...p, [key]: value }));

  const changeVoice = async (id: string) => {
    if (!me) return;
    setMe({ ...me, settings: { ...me.settings, voixNeurale: id } });
    speaker.current.neural = id !== "off";
    await api.patchSettings({ voixNeurale: id }).catch(() => {});
    await speaker.current.sayNow("Bonjour, je suis NOÉMIA. Cette voix te plaît ?");
  };
  const changeRate = async (d: number) => {
    if (!me) return;
    const r = Math.round(Math.min(1.2, Math.max(0.8, (me.settings.rate ?? 1) + d)) * 100) / 100;
    setMe({ ...me, settings: { ...me.settings, rate: r } });
    speaker.current.rate = r;
    await api.patchSettings({ rate: r }).catch(() => {});
    await speaker.current.sayNow("Je parle à cette vitesse.");
  };

  const askPermissions = async () => {
    setPerm("Autorisations en cours…");
    try {
      const speech = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      await askNotificationPermission();
      const p = await requestAll();
      const ok = [speech.granted && "micro", p.calendrier && "agenda", p.rappels && "rappels", p.position && "position", p.sante && "santé"].filter(Boolean);
      setPerm(ok.length ? `Autorisé : ${ok.join(", ")}.` : "Rien n'a été autorisé : tu pourras le faire dans Réglages.");
    } catch (e: any) { setPerm(e.message); }
  };

  const Opt = ({ label, hint, on, onPress }: { label: string; hint?: string; on: boolean; onPress: () => void }) => (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }}
      style={[st.opt, { borderColor: on ? c.halo : c.line, backgroundColor: on ? c.haloGlow.replace(/[\d.]+\)$/, "0.12)") : c.panel }]}>
      <Text style={{ color: c.ink, fontSize: 15, fontWeight: "600" }}>{label}</Text>
      {hint ? <Text style={{ color: c.muted, fontSize: 13, marginTop: 2 }}>{hint}</Text> : null}
    </Pressable>
  );

  const body = () => {
    if (!step || !me) return null;
    switch (step.kind) {
      case "intro": case "permissions":
        return (<>
          <Text style={[st.p, { color: c.muted }]}>{step.body}</Text>
          {step.kind === "permissions" ? (<>
            <Opt label="Autoriser mes accès" hint="Micro, notifications, agenda, rappels, position, santé" on={false} onPress={askPermissions} />
            {perm ? <Text style={[st.note, { color: c.muted }]}>{perm}</Text> : null}
          </>) : null}
        </>);
      case "choice":
        return step.options.map(o => <Opt key={o.value} label={o.label} hint={o.hint} on={persona[step.key] === o.value} onPress={() => set(step.key, o.value)} />);
      case "text":
        return (<>
          <TextInput value={persona[step.key] ?? ""} onChangeText={v => set(step.key, v)} placeholder={step.placeholder} placeholderTextColor={c.muted}
            multiline={step.key !== "surnom"} returnKeyType="next" onSubmitEditing={() => go(1)} blurOnSubmit
            style={[st.input, { color: c.ink, borderColor: c.line, backgroundColor: c.panel, minHeight: step.key === "surnom" ? 0 : 84 }]} />
          {step.optional ? <Text style={[st.note, { color: c.muted }]}>Facultatif : tu peux passer cette question.</Text> : null}
        </>);
      case "voice": {
        const cur = me.settings.voixNeurale ?? me.voix?.[0]?.id ?? "off";
        return (<>
          {(me.voix?.length ? [...me.voix, { id: "off", label: "Voix de l'iPhone (hors ligne)" }] : [])
            .map(v => <Opt key={v.id} label={v.label} on={cur === v.id} onPress={() => changeVoice(v.id)} />)}
          {!me.voix?.length ? <Text style={[st.note, { color: c.muted }]}>La voix neuronale n'est pas encore activée sur le serveur : j'utilise la voix de l'iPhone (réglable dans le profil).</Text> : null}
          <View style={st.rate}>
            <Pressable onPress={() => changeRate(-0.05)} style={[st.round, { borderColor: c.line }]} accessibilityLabel="Plus lente"><Text style={{ color: c.ink, fontSize: 18 }}>−</Text></Pressable>
            <Text style={{ color: c.ink, fontVariant: ["tabular-nums"] }}>Vitesse {Math.round((me.settings.rate ?? 1) * 100)} %</Text>
            <Pressable onPress={() => changeRate(0.05)} style={[st.round, { borderColor: c.line }]} accessibilityLabel="Plus rapide"><Text style={{ color: c.ink, fontSize: 18 }}>+</Text></Pressable>
          </View>
        </>);
      }
      case "tutorial":
        return step.tips.filter(t => t.device !== "web").map(t => (
          <View key={t.title} style={[st.tip, { borderColor: c.line }]}>
            <Text style={st.tipIcon}>{TIP_ICONS[t.icon] ?? "•"}</Text>
            <View style={{ flex: 1 }}>
              <Text style={{ color: c.ink, fontSize: 15, fontWeight: "600" }}>{t.title}</Text>
              <Text style={{ color: c.muted, fontSize: 13, marginTop: 2, lineHeight: 18 }}>{t.body}</Text>
            </View>
          </View>
        ));
      case "done":
        return (<>
          <Text style={[st.p, { color: c.muted }]}>{step.body}</Text>
          <Pressable onPress={() => finish(step.tryPhrase)} style={[st.primary, { backgroundColor: c.halo }]} accessibilityRole="button">
            <Text style={st.primaryText}>Essayer : « {step.tryPhrase} »</Text>
          </Pressable>
        </>);
    }
  };

  return (
    <View style={[st.root, { backgroundColor: c.bg }]}>
      <Avatar ref={avatar} onReady={() => setReady(true)} />
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={st.sheetWrap} pointerEvents="box-none">
        <View style={[st.sheet, { backgroundColor: c.panelSoft, borderColor: c.line, paddingBottom: insets.bottom + 14 }]}>
          {!steps || !me ? (
            error ? <Text style={{ color: c.danger }}>{error}</Text> : <ActivityIndicator color={c.halo} />
          ) : (<>
            <View style={[st.bar, { backgroundColor: c.line }]}><View style={{ width: `${((i + 1) / steps.length) * 100}%`, height: "100%", backgroundColor: c.halo }} /></View>
            <Text style={[st.eyebrow, { color: c.halo }]}>TUTO ET RÉGLAGES · {i + 1}/{steps.length}</Text>
            <FadeIn key={step?.id} axis="x" from={20} duration={220} style={{ gap: 10 }}>
              <Text style={[st.title, { color: c.ink }]}>{step?.title}</Text>
              <ScrollView style={{ maxHeight: 330 }} contentContainerStyle={{ gap: 8 }} keyboardShouldPersistTaps="handled">{body()}</ScrollView>
            </FadeIn>
            <View style={st.nav}>
              {i > 0 ? <Pressable onPress={() => go(-1)} hitSlop={10} accessibilityRole="button" style={st.navBtn}><Text style={{ color: c.halo, fontSize: 15, fontWeight: "600" }}>Précédent</Text></Pressable> : <View style={st.navBtn} />}
              <Pressable onPress={() => finish()} hitSlop={10} accessibilityRole="button" style={st.navBtn}><Text style={{ color: c.muted, fontSize: 15 }}>{step?.kind === "done" ? "Terminer" : "Passer le tuto"}</Text></Pressable>
              {step?.kind !== "done" ? (
                <Pressable onPress={() => go(1)} style={[st.next, { backgroundColor: c.halo }]} accessibilityRole="button">
                  <Text style={st.primaryText}>{i === 0 ? "Commencer" : "Suivant"}</Text>
                </Pressable>
              ) : <View />}
            </View>
          </>)}
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const st = StyleSheet.create({
  root: { flex: 1 },
  sheetWrap: { position: "absolute", left: 0, right: 0, bottom: 0 },
  sheet: { marginHorizontal: 10, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 18, paddingTop: 14, gap: 10 },
  bar: { height: 4, borderRadius: 2, overflow: "hidden" },
  eyebrow: { fontSize: 11, fontWeight: "600", letterSpacing: 1.6 },
  title: { fontSize: 22, fontWeight: "400" },
  p: { fontSize: 15, lineHeight: 21 },
  note: { fontSize: 13, lineHeight: 18 },
  opt: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, textAlignVertical: "top" },
  rate: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 16, marginTop: 6 },
  round: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  tip: { flexDirection: "row", gap: 10, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  tipIcon: { fontSize: 18, width: 26 },
  nav: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 4 },
  next: { borderRadius: 22, paddingHorizontal: 20, minHeight: 44, justifyContent: "center" },
  navBtn: { minHeight: 44, minWidth: 70, justifyContent: "center" },
  primary: { borderRadius: 14, paddingVertical: 13, alignItems: "center", marginTop: 4 },
  primaryText: { color: "#fff", fontSize: 15, fontWeight: "600" },
});

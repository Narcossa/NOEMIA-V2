// Profil : un menu clair, chaque rubrique s'ouvre sur sa propre page (glissement latéral, retour « ‹ Profil »).
// Ma NOÉMIA · Voix · Rappels et silence · Comptes Google · Accès de l'iPhone · Aide · Avancé · Déconnexion.
import { useEffect, useState, type ReactNode } from "react";
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, linkGoogleAccount, type Guide, type Me, type Settings } from "../api";
import { frenchVoices, say, type VoiceInfo } from "../voice";
import { DEFAULTS, reschedule } from "../notifications";
import { currentPermissions, requestAll, type Permissions } from "../device";
import { FadeIn, Icon, type IconName } from "../ui";
import type { Palette } from "../theme";

type Props = { visible: boolean; onClose: (s?: Settings) => void; onSignedOut: () => void; c: Palette; onGuide: (from: string | number) => void; onAsk: (text: string) => void };
type Page = "menu" | "voix" | "rappels" | "comptes" | "acces" | "aide" | "avance";

const TITLES: Record<Page, string> = {
  menu: "Profil", voix: "Voix", rappels: "Rappels et silence", comptes: "Comptes Google",
  acces: "Accès de l'iPhone", aide: "Aide et prise en main", avance: "Avancé",
};
const hh = (h: number, m = 0) => `${h} h${m ? String(m).padStart(2, "0") : ""}`;

export function Profile({ visible, onClose, onSignedOut, c, onGuide, onAsk }: Props) {
  const insets = useSafeAreaInsets();
  const [page, setPage] = useState<Page>("menu");
  const [me, setMe] = useState<Me | null>(null);
  const [voices, setVoices] = useState<VoiceInfo[]>([]);
  const [settings, setSettings] = useState<Settings>({});
  const [error, setError] = useState("");
  const [perms, setPerms] = useState<Permissions | null>(null);
  const [claudeToken, setClaudeToken] = useState("");
  const [linking, setLinking] = useState(false);
  const [mcpUrl, setMcpUrl] = useState("");
  const [examples, setExamples] = useState<Guide["examples"] | null>(null);

  const load = async () => {
    try {
      const m = await api.me();
      setMe(m);
      setSettings({ ...DEFAULTS, ...m.settings });
      setVoices(await frenchVoices());
      setPerms(await currentPermissions());
      setError("");
    } catch (e: any) { setError(e.message); }
  };
  useEffect(() => { if (visible) { setPage("menu"); load(); setMcpUrl(""); setExamples(null); } }, [visible]);
  useEffect(() => { if (page === "aide" && !examples) api.guide().then(g => setExamples(g.examples)).catch(() => {}); }, [page]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (patch: Settings) => setSettings(s => ({ ...s, ...patch }));
  const save = async () => { try { await api.saveSettings(settings); await reschedule(settings); } catch {} };
  const close = async () => { await save(); onClose(settings); };
  const guide = async (from: string | number) => { await save(); onGuide(from); };

  const addAccount = async () => {
    try { const email = await linkGoogleAccount(); if (email) await load(); }
    catch (e: any) { Alert.alert("Ajout impossible", e.message); }
  };
  const linkForfait = async () => {
    setLinking(true);
    try { await api.connectForfait(claudeToken.trim(), "sonnet"); setClaudeToken(""); await load(); }
    catch (e: any) { Alert.alert("Abonnement non relié", e.message); }
    setLinking(false);
  };

  // --- briques d'affichage
  const T = (p: { children: ReactNode; muted?: boolean }) =>
    <Text style={{ color: p.muted ? c.muted : c.ink, fontSize: p.muted ? 13 : 16, lineHeight: p.muted ? 18 : 21 }}>{p.children}</Text>;
  const Note = ({ children }: { children: ReactNode }) => <Text style={[st.note, { color: c.muted }]}>{children}</Text>;
  const Section = ({ children }: { children: ReactNode }) => <View style={[st.section, { backgroundColor: c.bg, borderColor: c.line }]}>{children}</View>;
  const Line = ({ children, onPress, last, a11y }: { children: ReactNode; onPress?: () => void; last?: boolean; a11y?: string }) => (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? "button" : undefined} accessibilityLabel={a11y}
      style={({ pressed }) => [st.line, { borderColor: c.line, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth, backgroundColor: pressed && onPress ? c.line : "transparent" }]}>
      {children}
    </Pressable>
  );
  const Check = ({ on }: { on: boolean }) => on ? <Icon name="check" color={c.halo} size={20} /> : <View style={{ width: 20 }} />;
  const Action = ({ label, onPress, danger, disabled }: { label: string; onPress: () => void; danger?: boolean; disabled?: boolean }) => (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button"
      style={({ pressed }) => [st.action, { borderColor: danger ? c.danger : c.halo, backgroundColor: danger ? "transparent" : c.halo, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 }]}>
      <Text style={{ color: danger ? c.danger : "#fff", fontSize: 16, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
  const Stepper = ({ value, onChange, min, max, step = 1, fmt, label }: { value: number; onChange: (v: number) => void; min: number; max: number; step?: number; fmt: (v: number) => string; label: string }) => (
    <View style={st.stepper}>
      <Pressable onPress={() => onChange(Math.max(min, value - step))} style={[st.stepBtn, { borderColor: c.line }]} accessibilityRole="button" accessibilityLabel={`${label} : moins`}><Text style={{ color: c.ink, fontSize: 20 }}>−</Text></Pressable>
      <Text style={{ color: c.ink, minWidth: 66, textAlign: "center", fontSize: 15, fontVariant: ["tabular-nums"] }}>{fmt(value)}</Text>
      <Pressable onPress={() => onChange(Math.min(max, value + step))} style={[st.stepBtn, { borderColor: c.line }]} accessibilityRole="button" accessibilityLabel={`${label} : plus`}><Text style={{ color: c.ink, fontSize: 20 }}>+</Text></Pressable>
    </View>
  );

  const b = settings.briefing ?? DEFAULTS.briefing, e = settings.bilan ?? DEFAULTS.bilan, q = settings.quiet ?? DEFAULTS.quiet;
  const neural = me?.voix ?? [];
  const voiceId = settings.voixNeurale ?? neural[0]?.id ?? "off";
  const voiceLabel = voiceId === "off" || !neural.length ? "Voix de l'iPhone" : neural.find(v => v.id === voiceId)?.label.split(" (")[0] ?? "Voix neuronale";
  const permCount = perms ? Object.values(perms).filter(Boolean).length : 0;

  // --- menu principal
  const MenuRow = ({ icon, title, sub, onPress, danger }: { icon: IconName; title: string; sub?: string; onPress: () => void; danger?: boolean }) => (
    <Line onPress={onPress} a11y={sub ? `${title}, ${sub}` : title}>
      <View style={[st.badge, { backgroundColor: danger ? "transparent" : c.panel, borderColor: c.line }]}><Icon name={icon} color={danger ? c.danger : c.halo} size={20} /></View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: danger ? c.danger : c.ink, fontSize: 16, fontWeight: "500" }}>{title}</Text>
        {sub ? <Text style={{ color: c.muted, fontSize: 13, marginTop: 1 }} numberOfLines={1}>{sub}</Text> : null}
      </View>
      {!danger ? <Icon name="chevronRight" color={c.muted} size={18} /> : null}
    </Line>
  );

  const pages: Record<Page, () => ReactNode> = {
    menu: () => (<>
      {me ? <Text style={[st.hello, { color: c.ink }]}>{me.settings.persona?.surnom || me.name}</Text> : null}
      <Section>
        <MenuRow icon="sparkles" title="Ma NOÉMIA" sub="Personnalité, ton, vocabulaire, agendas" onPress={() => guide("surnom")} />
        <MenuRow icon="volume" title="Voix" sub={`${voiceLabel} · vitesse ${Math.round((settings.rate ?? 1) * 100)} %`} onPress={() => setPage("voix")} />
        <MenuRow icon="bell" title="Rappels et silence" sub={[b.enabled && `Point du matin ${hh(b.hour, b.minute)}`, e.enabled && `Bilan ${hh(e.hour, e.minute)}`].filter(Boolean).join(" · ") || "Aucun rappel quotidien"} onPress={() => setPage("rappels")} />
        <MenuRow icon="google" title="Comptes Google" sub={me ? `${me.accounts.length} compte${me.accounts.length > 1 ? "s" : ""} relié${me.accounts.length > 1 ? "s" : ""}` : undefined} onPress={() => setPage("comptes")} />
        <MenuRow icon="shield" title="Accès de l'iPhone" sub={perms ? `${permCount} sur 4 autorisés` : undefined} onPress={() => setPage("acces")} />
        <MenuRow icon="help" title="Aide et prise en main" sub="Tutoriel, idées de phrases, Siri" onPress={() => setPage("aide")} />
        <MenuRow icon="key" title="Avancé" sub="Abonnement Claude, connecteur, nouvelle conversation" onPress={() => setPage("avance")} />
      </Section>
      <Section>
        <MenuRow icon="logout" title="Se déconnecter" danger onPress={() => Alert.alert("Se déconnecter ?", "Tu devras te reconnecter avec Google.", [
          { text: "Annuler", style: "cancel" },
          { text: "Se déconnecter", style: "destructive", onPress: async () => { await api.logout(); onClose(); onSignedOut(); } },
        ])} />
      </Section>
    </>),

    voix: () => (<>
      {neural.length ? (<>
        <Note>Ma voix est la même sur l'iPhone et les PC. Touche une voix pour l'écouter.</Note>
        <Section>
          {[...neural, { id: "off", label: "Voix de l'iPhone (sans connexion)" }].map((v, k, arr) => (
            <Line key={v.id} last={k === arr.length - 1} onPress={() => { update({ voixNeurale: v.id }); if (v.id === "off") say("Voici ma voix de l'iPhone.", { voice: settings.voice, rate: settings.rate }); }}
              a11y={`${v.label}${voiceId === v.id ? ", choisie" : ""}`}>
              <View style={{ flex: 1 }}><T>{v.label}</T></View><Check on={voiceId === v.id} />
            </Line>
          ))}
        </Section>
      </>) : <Note>La voix neuronale n'est pas encore activée sur le serveur : j'utilise la voix de l'iPhone.</Note>}
      {voiceId === "off" || !neural.length ? (<>
        <Note>Voix de l'iPhone</Note>
        <Section>
          {voices.length === 0 ? <Line last><T muted>Aucune voix française trouvée.</T></Line> : null}
          {voices.slice(0, 6).map((v, k, arr) => (
            <Line key={v.identifier} last={k === arr.length - 1} onPress={() => { update({ voice: v.identifier }); say("Voici ma voix. Elle te plaît ?", { voice: v.identifier, rate: settings.rate }); }}>
              <View style={{ flex: 1 }}><T>{v.name}</T><T muted>{v.quality === "Enhanced" ? "Qualité améliorée" : "Qualité normale"}</T></View>
              <Check on={(settings.voice ?? voices[0]?.identifier) === v.identifier} />
            </Line>
          ))}
        </Section>
        <Note>Pour une voix plus naturelle : Réglages › Accessibilité › Contenu énoncé › Voix › Français, puis télécharge Aurélie en qualité « Améliorée ».</Note>
      </>) : null}
      <Section>
        <Line last><T>Vitesse</T><Stepper label="Vitesse" value={Math.round((settings.rate ?? 1) * 100)} min={80} max={120} step={5} fmt={v => `${v} %`} onChange={v => update({ rate: v / 100 })} /></Line>
      </Section>
    </>),

    rappels: () => (<>
      <Section>
        <Line><T>Point du matin</T><Switch value={b.enabled} onValueChange={v => update({ briefing: { ...b, enabled: v } })} accessibilityLabel="Point du matin" /></Line>
        {b.enabled ? <Line><T muted>Heure</T><Stepper label="Heure du point du matin" value={b.hour * 60 + b.minute} min={300} max={660} step={15} fmt={v => hh(Math.floor(v / 60), v % 60)} onChange={v => update({ briefing: { ...b, hour: Math.floor(v / 60), minute: v % 60 } })} /></Line> : null}
        <Line><T>Bilan du soir</T><Switch value={e.enabled} onValueChange={v => update({ bilan: { ...e, enabled: v } })} accessibilityLabel="Bilan du soir" /></Line>
        {e.enabled ? <Line><T muted>Heure</T><Stepper label="Heure du bilan" value={e.hour * 60 + e.minute} min={960} max={1380} step={15} fmt={v => hh(Math.floor(v / 60), v % 60)} onChange={v => update({ bilan: { ...e, hour: Math.floor(v / 60), minute: v % 60 } })} /></Line> : null}
        <Line last><T>Rappel avant un rendez-vous</T><Stepper label="Rappel" value={settings.reminderMinutes ?? 10} min={5} max={60} step={5} fmt={v => `${v} min`} onChange={v => update({ reminderMinutes: v })} /></Line>
      </Section>
      <Note>Heures de silence : aucun rappel ni alerte email pendant cette plage.</Note>
      <Section>
        <Line><T>À partir de</T><Stepper label="Début du silence" value={q.from} min={18} max={23} fmt={v => hh(v)} onChange={v => update({ quiet: { ...q, from: v } })} /></Line>
        <Line last><T>Jusqu'à</T><Stepper label="Fin du silence" value={q.to} min={5} max={10} fmt={v => hh(v)} onChange={v => update({ quiet: { ...q, to: v } })} /></Line>
      </Section>
    </>),

    comptes: () => (<>
      <Note>Agenda, tâches, emails et contacts de chaque compte sont accessibles à NOÉMIA. Touche un compte secondaire pour le gérer.</Note>
      <Section>
        {me?.accounts.map(a => (
          <Line key={a.id} onPress={a.is_primary ? undefined : () => Alert.alert(a.email, "Que veux-tu faire ?", [
            { text: "Marquer comme compte pro", onPress: () => api.renameAccount(a.id, "pro").then(load) },
            { text: "Retirer ce compte", style: "destructive", onPress: () => api.removeAccount(a.id).then(load) },
            { text: "Annuler", style: "cancel" },
          ])}>
            <View style={{ flex: 1 }}><T>{a.email}</T><T muted>{a.label}{a.is_primary ? " · principal" : ""}</T></View>
            {!a.is_primary ? <Icon name="chevronRight" color={c.muted} size={18} /> : null}
          </Line>
        ))}
      </Section>
      <Action label="Ajouter un compte Google" onPress={addAccount} />
    </>),

    acces: () => (<>
      <Note>Ces accès me permettent de connaître ton sommeil, ta position, ton agenda iCloud et tes Rappels. Tu peux tout retirer dans Réglages › Confidentialité.</Note>
      <Section>
        {perms ? (["calendrier", "rappels", "position", "sante"] as const).map((k, i) => (
          <Line key={k} last={i === 3}>
            <T>{{ sante: "Santé", calendrier: "Calendrier", rappels: "Rappels", position: "Position" }[k]}</T>
            <Text style={{ color: perms[k] ? c.halo : c.muted, fontSize: 14, fontWeight: "600" }}>{perms[k] ? "Autorisé" : "Non autorisé"}</Text>
          </Line>
        )) : null}
      </Section>
      {permCount < 4 ? <Action label="Autoriser les accès" onPress={async () => setPerms(await requestAll())} /> : null}
    </>),

    aide: () => (<>
      <Section>
        <Line onPress={() => guide("tuto")}><Icon name="play" color={c.halo} size={18} /><View style={{ flex: 1 }}><T>Revoir la prise en main</T></View><Icon name="chevronRight" color={c.muted} size={18} /></Line>
        <Line last onPress={() => guide(0)}><Icon name="refresh" color={c.halo} size={18} /><View style={{ flex: 1 }}><T>Refaire tous mes réglages</T></View><Icon name="chevronRight" color={c.muted} size={18} /></Line>
      </Section>
      <Note>Touche une phrase pour me la dire :</Note>
      {examples?.map(ex => (
        <View key={ex.theme}>
          <Text style={[st.group, { color: c.muted }]}>{ex.theme.toUpperCase()}</Text>
          <Section>
            {ex.phrases.map((p, k) => (
              <Line key={p} last={k === ex.phrases.length - 1} onPress={() => onAsk(p)}><Text style={{ color: c.halo, fontSize: 15, flex: 1 }}>« {p} »</Text></Line>
            ))}
          </Section>
        </View>
      ))}
      <Text style={[st.group, { color: c.muted }]}>SIRI ET ÉCRAN D'ACCUEIL</Text>
      <Note>Dis « Dis Siri, parle à NOÉMIA » ou « Dis Siri, point du matin NOÉMIA ». Tu peux aussi associer « Parler à NOÉMIA » au bouton Action (Réglages › Bouton Action) et ajouter ma vignette sur l'écran d'accueil.</Note>
    </>),

    avance: () => (<>
      <Text style={[st.group, { color: c.muted }]}>ABONNEMENT CLAUDE</Text>
      {me?.forfait ? (<>
        <Section>
          <Line last><View style={{ flex: 1 }}>
            <T>{me.forfait.connecteurs ? "Relié, avec tes connecteurs Claude" : "Relié"}</T>
            <T muted>Modèle {me.forfait.model === "opus" ? "Opus" : "Sonnet"} · depuis le {new Date(me.forfait.depuis.replace(" ", "T") + "Z").toLocaleDateString("fr-FR")}</T>
          </View><Icon name="check" color={c.halo} size={20} /></Line>
        </Section>
        <Note>Si ton abonnement est épuisé, je bascule toute seule sur mon cerveau de secours.</Note>
        <Action label="Délier l'abonnement" danger onPress={() => Alert.alert("Délier ton abonnement Claude ?", "Je répondrai avec mon cerveau de secours, sans tes connecteurs.", [
          { text: "Annuler", style: "cancel" }, { text: "Délier", style: "destructive", onPress: () => api.disconnectForfait().then(load) },
        ])} />
      </>) : (<>
        <Note>Sur ton PC, lance « claude setup-token » dans PowerShell, connecte-toi, puis colle ici le jeton affiché. Il est chiffré et ne sert qu'à toi.</Note>
        <Text style={[st.label, { color: c.ink }]}>Jeton Claude</Text>
        <TextInput value={claudeToken} onChangeText={setClaudeToken} placeholder="sk-ant-oat01-…" placeholderTextColor={c.muted}
          secureTextEntry autoCapitalize="none" autoCorrect={false} style={[st.input, { color: c.ink, borderColor: c.line, backgroundColor: c.bg }]} accessibilityLabel="Jeton Claude" />
        <Action label={linking ? "Vérification…" : "Relier mon abonnement"} disabled={!claudeToken.trim() || linking} onPress={linkForfait} />
      </>)}

      <Text style={[st.group, { color: c.muted }]}>NOÉMIA DANS L'APPLI CLAUDE</Text>
      <Note>Cette adresse permet à l'appli Claude de consulter ton agenda, tes emails, tes tâches et ma mémoire. Garde-la secrète.</Note>
      {mcpUrl ? (<>
        <Section><Line last><Text selectable style={{ color: c.ink, fontSize: 13, flex: 1 }}>{mcpUrl}</Text></Line></Section>
        <Action label="Copier l'adresse" onPress={() => Clipboard.setStringAsync(mcpUrl).then(() => Alert.alert("Adresse copiée", "Dans Claude › Réglages › Connecteurs › Ajouter un connecteur personnalisé, colle cette adresse."))} />
        <Action label="Désactiver l'adresse" danger onPress={() => api.revokeMcpKey().then(() => { setMcpUrl(""); load(); })} />
      </>) : (
        <Action label={me?.mcp ? "Créer une nouvelle adresse" : "Créer l'adresse"} onPress={() => api.newMcpKey().then(r => setMcpUrl(r.url)).catch(err => setError(err.message))} />
      )}

      <Text style={[st.group, { color: c.muted }]}>CONVERSATION</Text>
      <Action label="Repartir d'une conversation neuve" onPress={() => api.reset().then(() => Alert.alert("C'est fait", "Je repars d'une conversation neuve. Mes souvenirs sont conservés."))} />
    </>),
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={page === "menu" ? close : () => setPage("menu")}>
      <View style={[st.root, { backgroundColor: c.panel }]}>
        <View style={[st.head, { borderColor: c.line }]}>
          {page !== "menu" ? (
            <Pressable onPress={() => setPage("menu")} accessibilityRole="button" accessibilityLabel="Retour au profil" hitSlop={10} style={st.back}>
              <Icon name="chevronLeft" color={c.halo} size={20} /><Text style={{ color: c.halo, fontSize: 16, fontWeight: "600" }}>Profil</Text>
            </Pressable>
          ) : <View style={st.back} />}
          <Text style={[st.title, { color: c.ink }]} numberOfLines={1}>{TITLES[page]}</Text>
          <Pressable onPress={close} accessibilityRole="button" accessibilityLabel="Fermer le profil" hitSlop={10} style={[st.back, { justifyContent: "flex-end" }]}>
            <Text style={{ color: c.halo, fontSize: 16, fontWeight: "600" }}>Fermer</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 40, gap: 12 }}>
          {error ? <Text style={{ color: c.danger }}>{error}</Text> : null}
          <FadeIn key={page} axis="x" from={page === "menu" ? -24 : 24} duration={220} style={{ gap: 12 }}>
            {pages[page]()}
          </FadeIn>
        </ScrollView>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  root: { flex: 1 },
  head: { flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  back: { width: 90, flexDirection: "row", alignItems: "center", gap: 2, minHeight: 44 },
  title: { flex: 1, textAlign: "center", fontSize: 17, fontWeight: "600" },
  hello: { fontSize: 24, fontWeight: "400", marginTop: 4, marginBottom: 2 },
  section: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  line: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingHorizontal: 14, paddingVertical: 10 },
  badge: { width: 36, height: 36, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  group: { fontSize: 12, fontWeight: "600", letterSpacing: 1.2, marginTop: 10, marginBottom: 6, marginLeft: 4 },
  note: { fontSize: 13, lineHeight: 19, marginHorizontal: 4 },
  label: { fontSize: 14, fontWeight: "600", marginLeft: 4 },
  stepper: { flexDirection: "row", alignItems: "center", gap: 6 },
  stepBtn: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 12, fontSize: 16 },
  action: { borderWidth: 1, borderRadius: 14, minHeight: 50, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
});

// Petits éléments d'interface partagés : icônes, boutons légendés, apparitions en fondu, bouton micro, carte d'action.
// Une seule famille d'icônes (traits de 1,8, coins arrondis) pour tout l'écran : pas d'émoji comme bouton.
import { useEffect, useRef, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";
import type { Card } from "./api";
import type { Palette } from "./theme";

export const MicIcon = ({ color, size = 28 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round">
    <Rect x={9} y={3} width={6} height={11} rx={3} /><Path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </Svg>
);
export const StopIcon = ({ color, size = 24 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24"><Rect x={6} y={6} width={12} height={12} rx={2} fill={color} /></Svg>
);
export const ProfileIcon = ({ color, size = 20 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round">
    <Circle cx={12} cy={8} r={4} /><Path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
  </Svg>
);

export const CameraIcon = ({ color, size = 20 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinejoin="round">
    <Path d="M4 8h3l2-3h6l2 3h3v11H4z" /><Circle cx={12} cy={13} r={3.5} />
  </Svg>
);

// Tracés des icônes (grille 24 × 24)
const PATHS: Record<string, string> = {
  keyboard: "M3 7h18v10H3zM7 11h.01M11 11h.01M15 11h.01M8 14h8",
  chat: "M4 5h16v11H9l-5 4z",
  close: "M6 6l12 12M18 6L6 18",
  chevronRight: "M9 5l7 7-7 7",
  chevronLeft: "M15 5l-7 7 7 7",
  sun: "M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0",
  moon: "M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  mail: "M3 6h18v12H3zM3 7l9 6 9-6",
  cart: "M3 4h2l2.5 11h11L21 8H6.2M9 20h.01M17 20h.01",
  users: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.8-3.3 3.3-5 6.5-5s5.7 1.7 6.5 5M16 4.5a3.5 3.5 0 0 1 0 6.5M18 15c2 .6 3.2 2.3 3.5 5",
  alarm: "M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 9v4l2.5 2M4 4l3 2.5M20 4l-3 2.5",
  check: "M5 12.5l4.5 4.5L19 7.5",
  volume: "M4 9h4l5-4v14l-5-4H4zM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12",
  bell: "M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0",
  shield: "M12 3l7 3v5.5c0 4.5-3 8-7 9.5-4-1.5-7-5-7-9.5V6z",
  help: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01",
  sparkles: "M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z",
  key: "M14.5 9.5a4 4 0 1 0-5 3.9V21h3v-2h2v-2h-2v-3.6a4 4 0 0 0 2-3.9z",
  logout: "M10 4H5v16h5M15 8l4 4-4 4M19 12H9",
  google: "M20.5 12.2c0-.6-.1-1.2-.2-1.7H12v3.3h4.8a4.1 4.1 0 0 1-1.8 2.7v2.2h2.9c1.7-1.6 2.6-3.9 2.6-6.5zM12 21c2.4 0 4.5-.8 5.9-2.2l-2.9-2.2c-.8.5-1.8.9-3 .9a5.3 5.3 0 0 1-5-3.6H4v2.3A9 9 0 0 0 12 21z",
  refresh: "M20 11a8 8 0 0 0-14.5-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.5 4.5L20 16M20 20v-4h-4",
  play: "M8 5v14l11-7z",
  image: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9.5h.01",
};

export type IconName = keyof typeof PATHS | "mic" | "stop" | "camera" | "user";

export function Icon({ name, color, size = 22 }: { name: IconName; color: string; size?: number }) {
  if (name === "mic") return <MicIcon color={color} size={size} />;
  if (name === "stop") return <StopIcon color={color} size={size} />;
  if (name === "camera") return <CameraIcon color={color} size={size} />;
  if (name === "user") return <ProfileIcon color={color} size={size} />;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <Path d={PATHS[name]} />
    </Svg>
  );
}

// Animations : respecte le réglage « Réduire les animations » de l'iPhone
let reduceMotion = false;
AccessibilityInfo.isReduceMotionEnabled().then(v => { reduceMotion = v; }).catch(() => {});
AccessibilityInfo.addEventListener?.("reduceMotionChanged", v => { reduceMotion = v; });

// Apparition douce (fondu + léger glissement), pour les cartes, sous-titres et changements d'écran
export function FadeIn({ children, style, from = 12, duration = 260, axis = "y" }: { children: ReactNode; style?: StyleProp<ViewStyle>; from?: number; duration?: number; axis?: "x" | "y" }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(v, { toValue: 1, duration: reduceMotion ? 0 : duration, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Animated.View style={[style, { opacity: v, transform: [axis === "x"
      ? { translateX: v.interpolate({ inputRange: [0, 1], outputRange: [from, 0] }) }
      : { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [from, 0] }) }] }]}>
      {children}
    </Animated.View>
  );
}

// Bouton rond avec sa légende dessous : on sait toujours à quoi il sert
export function LabeledButton({ icon, label, onPress, c, a11y }: { icon: IconName; label: string; onPress: () => void; c: Palette; a11y?: string }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={a11y ?? label} hitSlop={6} style={s.labeled}>
      {({ pressed }) => (<>
        <View style={[s.round, { borderColor: c.line, backgroundColor: pressed ? c.line : c.panelSoft }]}>
          <Icon name={icon} color={c.ink} size={21} />
        </View>
        <Text style={[s.label, { color: c.ink }]} numberOfLines={1}>{label}</Text>
      </>)}
    </Pressable>
  );
}

export type Phase = "repos" | "ecoute" | "reflexion" | "parole";

// Ce que fait le micro selon le moment, écrit sous le bouton
export const micCaption = (phase: Phase, inConversation: boolean) =>
  phase === "ecoute" ? "Je t'écoute… touche pour envoyer"
  : phase === "reflexion" ? "Je réfléchis…"
  : phase === "parole" ? "Touche pour m'interrompre"
  : inConversation ? "Touche pour parler · appui long pour finir" : "Touche pour me parler";

export function MicButton({ phase, onPress, onLongPress, c }: { phase: Phase; onPress: () => void; onLongPress?: () => void; c: Palette }) {
  const label = phase === "ecoute" ? "Arrêter l'écoute" : phase === "parole" ? "Interrompre NOÉMIA" : "Parler à NOÉMIA";
  return (
    <Pressable onPress={onPress} onLongPress={onLongPress} delayLongPress={600} accessibilityRole="button" accessibilityLabel={label}
      accessibilityHint="Appui long pour terminer la conversation"
      style={({ pressed }) => [s.mic, { borderColor: c.halo, backgroundColor: c.btn, shadowColor: c.halo,
        shadowRadius: phase === "ecoute" ? 26 : 14, transform: [{ scale: pressed ? 0.95 : 1 }], opacity: phase === "reflexion" ? 0.7 : 1 }]}>
      {phase === "parole" ? <StopIcon color={c.btnInk} /> : <MicIcon color={c.btnInk} />}
    </Pressable>
  );
}

export function ActionCard({ card, c, onConfirm, onCancel }: { card: Card; c: Palette; onConfirm: () => void; onCancel: () => void }) {
  return (
    <View style={[s.card, { backgroundColor: c.panelSoft, borderColor: c.line }]} accessibilityRole="summary">
      <Text style={[s.eyebrow, { color: c.halo }]}>{card.eyebrow.toUpperCase()}</Text>
      <Text style={[s.cardTitle, { color: c.ink }]}>{card.title}</Text>
      {card.body ? <Text style={[s.cardBody, { color: c.muted }]} numberOfLines={9}>{card.body}</Text> : null}
      {card.actionId ? (
        <View style={s.acts}>
          <Pressable onPress={onCancel} style={[s.act, { borderColor: c.line }]} accessibilityRole="button">
            <Text style={[s.actText, { color: c.ink }]}>Annuler</Text>
          </Pressable>
          <Pressable onPress={onConfirm} style={[s.act, { backgroundColor: c.halo, borderColor: c.halo }]} accessibilityRole="button">
            <Text style={[s.actText, { color: "#fff" }]}>{card.kind === "email" ? "Envoyer" : card.kind === "suppression" ? "Supprimer" : "Confirmer"}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

export const s = StyleSheet.create({
  mic: { width: 76, height: 76, borderRadius: 38, borderWidth: 2, alignItems: "center", justifyContent: "center", shadowOpacity: 0.8, shadowOffset: { width: 0, height: 0 } },
  card: { alignSelf: "stretch", marginHorizontal: 16, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 16, gap: 4 },
  eyebrow: { fontSize: 11, fontWeight: "600", letterSpacing: 1.6 },
  cardTitle: { fontSize: 16, fontWeight: "600" },
  cardBody: { fontSize: 14, lineHeight: 20 },
  acts: { flexDirection: "row", gap: 10, marginTop: 12 },
  act: { flex: 1, borderWidth: 1, borderRadius: 10, paddingVertical: 11, alignItems: "center" },
  actText: { fontSize: 15, fontWeight: "600" },
  labeled: { alignItems: "center", gap: 5, minWidth: 64 },
  round: { width: 50, height: 50, borderRadius: 25, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  label: { fontSize: 12, fontWeight: "600" },
});

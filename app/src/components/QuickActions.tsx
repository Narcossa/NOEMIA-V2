// Actions rapides : des suggestions en un toucher, qui changent selon le moment de la journée.
// « Réunion » lance le mode réunion (prise de notes puis compte rendu).
import { Pressable, ScrollView, StyleSheet, Text } from "react-native";
import type { Palette } from "../theme";
import { Icon, type IconName } from "../ui";

export type QuickAction = { label: string; icon: IconName; ask?: string; special?: "reunion" | "briefing" | "bilan" | "photo" };

export function quickActionsFor(date = new Date()): QuickAction[] {
  const h = date.getHours();
  const jour = date.getDay(); // 0 = dimanche
  const base: QuickAction[] = [{ label: "Réunion", icon: "users", special: "reunion" }, { label: "Regarde ça", icon: "camera", special: "photo" }];
  const emails: QuickAction = { label: "Mes emails", icon: "mail", ask: "Quels emails importants ai-je reçus ?" };
  const courses: QuickAction = { label: "Courses", icon: "cart", ask: "Montre-moi ma liste de courses." };
  const demain: QuickAction = { label: "Demain", icon: "calendar", ask: "Qu'est-ce qui m'attend demain ?" };
  if (h >= 5 && h < 11) return [{ label: "Mon point du matin", icon: "sun", special: "briefing" }, { label: "Mes rendez-vous", icon: "calendar", ask: "Quels sont mes rendez-vous aujourd'hui ?" }, ...base, emails];
  if (h >= 11 && h < 17) return [{ label: "Prochain rendez-vous", icon: "calendar", ask: "C'est quoi mon prochain rendez-vous ?" }, ...base, emails, courses];
  if (h >= 17 && h < 23) return [{ label: "Ma journée", icon: "moon", special: "bilan" }, demain, courses, ...base, ...(jour === 5 ? [{ label: "Ce week-end", icon: "calendar" as const, ask: "Qu'est-ce que j'ai de prévu ce week-end ?" }] : [])];
  return [demain, { label: "Réveil", icon: "alarm", ask: "Règle mon réveil pour demain matin." }, ...base];
}

export function QuickActions({ c, onPick }: { c: Palette; onPick: (a: QuickAction) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.row} keyboardShouldPersistTaps="handled">
      {quickActionsFor().map(a => (
        <Pressable key={a.label} onPress={() => onPick(a)} accessibilityRole="button"
          style={({ pressed }) => [st.chip, { borderColor: c.halo, backgroundColor: pressed ? c.halo : c.panelSoft }]}>
          {({ pressed }) => (<>
            <Icon name={a.icon} color={pressed ? "#fff" : c.halo} size={16} />
            <Text style={[st.text, { color: pressed ? "#fff" : c.halo }]}>{a.label}</Text>
          </>)}
        </Pressable>
      ))}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  row: { gap: 8, paddingHorizontal: 18 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 40, borderRadius: 999, borderWidth: 1, paddingHorizontal: 14 },
  text: { fontSize: 14, fontWeight: "600" },
});

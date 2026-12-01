// NOÉMIA : choix de l'écran selon la connexion (première rencontre, parcours « Tuto – Aide », compagnon).
import { useCallback, useEffect, useState } from "react";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { api, getToken } from "./src/api";
import { Welcome } from "./src/screens/Welcome";
import { Onboarding } from "./src/screens/Onboarding";
import { Companion } from "./src/screens/Companion";
import { FadeIn } from "./src/ui";
import "./src/notifications"; // déclare la tâche d'arrière-plan au démarrage

type State =
  | { screen: "loading" }
  | { screen: "welcome" }
  | { screen: "onboarding"; from: string | number }
  | { screen: "companion"; greeting?: string; firstAsk?: string };

// Le parcours n'a jamais été fait : on le propose avant d'utiliser NOÉMIA
const needsGuide = () => api.me().then(m => !m.settings?.onboarding?.done).catch(() => false);

export default function App() {
  const [state, setState] = useState<State>({ screen: "loading" });

  useEffect(() => {
    getToken().then(async t => {
      if (!t) return setState({ screen: "welcome" });
      setState(await needsGuide() ? { screen: "onboarding", from: 0 } : { screen: "companion" });
    });
  }, []);

  const signedOut = useCallback(() => setState({ screen: "welcome" }), []);
  const signedIn = useCallback(async (name: string) => {
    if (await needsGuide()) return setState({ screen: "onboarding", from: 0 });
    setState({
      screen: "companion",
      greeting: `Enchantée${name ? " " + name : ""}. J'ai maintenant accès à ton agenda, tes tâches et tes emails. Touche le bouton quand tu veux me parler.`,
    });
  }, []);
  const guide = useCallback((from: string | number) => setState({ screen: "onboarding", from }), []);

  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      {/* Fondu entre les écrans : accueil → parcours → NOÉMIA */}
      {state.screen !== "loading" ? (
        <FadeIn key={state.screen} from={0} duration={350} style={{ flex: 1 }}>
          {state.screen === "welcome" && <Welcome onSignedIn={signedIn} />}
          {state.screen === "onboarding" && <Onboarding from={state.from} onDone={firstAsk => setState({ screen: "companion", firstAsk })} />}
          {state.screen === "companion" && <Companion greeting={state.greeting} firstAsk={state.firstAsk} onSignedOut={signedOut} onGuide={guide} />}
        </FadeIn>
      ) : null}
    </SafeAreaProvider>
  );
}

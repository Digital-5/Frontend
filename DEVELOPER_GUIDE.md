# Developer Guide

> **📖 Schnellstart:** Siehe [README.md](README.md) für Installation und Basics!

Dieser Guide ergänzt die README mit tiefergehenden Entwicklungs-Patterns und Architektur-Entscheidungen.

---

## 🏗️ Architektur-Prinzipien

### View-Komponenten (Presentational Components)

**Ziel:** Views sind reine UI-Komponenten ohne Business Logic.

```typescript
// ✅ GOOD: View nimmt Daten via Props, gibt Actions via Callbacks zurück
type LoginViewProps = {
  onSubmit?: (_credentials: { email: string; password: string }) => void;
  errorMessage?: string;
  isLoading?: boolean;
};

export default function LoginView({ onSubmit, errorMessage, isLoading }: LoginViewProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  
  const handleLogin = () => {
    onSubmit?.({ email, password });
  };
  
  return (/* UI */)
}
```

```typescript
// ❌ BAD: View macht direkt API Calls
export default function LoginView() {
  const handleLogin = async () => {
    const response = await fetch('/api/login', { /* ... */ }); // ❌ Nicht hier!
  };
}
```

### Separation of Concerns

| Layer | Verantwortung | Beispiel |
|-------|--------------|----------|
| **Views** | Darstellung, Eingaben, lokale Rückmeldungen | `src/views/SignupView.tsx` |
| **AppShell** | Navigation, Zugriff, Aktionen und Lebenszyklus | `src/views/AppShell.tsx` |
| **Services** | Konten, Nachrichten, geschützter Speicher und HTTP | `src/service/Messenger.ts`, `src/service/api.ts` |
| **Theme** | Farbrollen, Typografie und Icons | `src/theme/` |

---

## UI-Standard

Hier stehen die verbindlichen Regeln für neue und überarbeitete Oberflächen.
Die [Lucid-Entwurfsvorlage](stitch_modern_violet_messenger/DESIGN.md) beschreibt die
visuelle Idee. Für konkrete Werte gelten die Tokens und Komponenten der App.
Ändere gemeinsame Stile dort statt in einzelnen Screens.

### Farben, Schrift und Abstände

- **Theme:** `AppShell` setzt System, Light oder Dark für die ganze App.
  Definiere Styles mit [themedStyles](src/theme/useTheme.ts). Für einzelne Props
  wie Icon-Farben nutze `palettes[useTheme()]`. Keine statische Palette, eigenen
  Farbcodes oder separaten Theme-Abfragen pro Screen. Neue Farbrollen in
  [lucidColors.ts](src/theme/lucidColors.ts) für beide Modi prüfen.
- **Flächen:** `surface` für den Screen, `surfaceContainerLow` für Karten,
  `surfaceContainerHigh` für Eingaben und sekundäre Aktionen. Gliedere durch
  Flächen und Abstand statt durch Trennlinien. `onSurface` für Inhalte,
  `onSurfaceVariant` für Hinweise, `tertiaryText` für Bestätigung, `errorText`
  für Fehler. Normaler Text braucht mindestens 4,5:1 Kontrast, auch an beiden
  Enden eines Verlaufs. QR-Codes behalten in beiden Modi einen hellen Hintergrund.
- **Schrift:** [LucidTypeScale](src/theme/lucidFonts.ts) bevorzugen:
  Manrope für Überschriften (`headlineSm`), Inter für Bedienelemente,
  Fließtext (`bodyMd`) und Hinweise (`labelSm`). Sondergrößen nur mit
  `LucidFonts`. Keine eigene Schriftfamilie oder abgeschaltete Schriftskalierung.
- **Layout:** 20 Einheiten Seitenabstand, 24 für zentrierte Formulare.
  Karten: 16 Innenabstand und Radius 16. Radius 14 für Eingaben und Aktionen.
  8 zwischen eng verwandten Elementen, 12–16 innerhalb eines Abschnitts,
  24 zwischen Abschnitten. Abstände über `gap` statt Leertext setzen.

### Navigation und Aktionen

- Für Unterseiten mit Zurück-Navigation [ScreenHeader](src/components/ScreenHeader.tsx)
  verwenden. Er berücksichtigt den oberen sicheren Bereich. Inhalt scrollbar
  halten und unten Platz für die Systemleiste lassen.
- Für Formulare und Karten [ActionButton](src/components/ActionButton.tsx)
  verwenden. Ein Verb beschreibt das Ergebnis. Pro Entscheidung höchstens eine
  primäre Aktion. Zusammengehörige Aktionen in `ActionRow` setzen: Sie füllen
  den Platz gleichmäßig und rücken bei schmaler Ansicht oder großer Schrift
  untereinander. Keine festen Höhen für Text oder abgeschnittenen Aktionsnamen.
- Führt eine Option auf eine andere Seite und braucht eine Erklärung, nutze
  `NavigationCard` aus demselben Modul. Icon, Titel, Hinweis und Pfeil bilden
  **eine** Tippfläche. Beim Gerätewechsel gehört „No invite needed.“ zur
  Option „Move from my old phone“, nicht zur Registrierung. Auf der Folgeseite
  klar benennen, welches Gerät den QR-Code zeigt und welches ihn scannt.
- Namen über `IconName` und `iconMap` in [icons.ts](src/theme/icons.ts) anmelden,
  mit [Icon](src/components/Icon.tsx) darstellen. Reine Icon-Buttons brauchen
  `accessibilityRole="button"` und einen verständlichen `accessibilityLabel`.
  Für Standardaktionen und Zurück mindestens 48 × 48 Einheiten vorsehen.

| Variante | Einsatz | Beispiel |
|---|---|---|
| `primary` (Standard) | Nächster Schritt, violetter Verlauf mit `onAction` | Create account |
| `secondary` | Alternative oder Abbruch, neutrale Fläche | Cancel |
| `inline` | Aktion im Eingabefeld, ohne eigene Fläche oder eigenen Rahmen im Ruhezustand | Paste |
| `link` | Option mit niedrigerer Priorität | Continue |
| `danger` | Widerruf oder Datenverlust, mit klarer Konsequenz im Text | Cancel invitation |

### Eingaben und Rückmeldung

- Beschrifte jedes Feld sichtbar, mit passendem zugänglichem Namen und ggf.
  dauerhaftem Formathinweis. Die Tastatur darf weder Feld noch Aktion verdecken.
  Siehe [InviteEntry](src/views/InviteEntry.tsx) für Fokus, Scrollen und Tastatur.
- Erst nach Interaktion validieren. Bei ungültigen Angaben das erste betroffene
  Feld fokussieren und in Textform erklären, wie es weitergeht. Meldungen in
  einer `accessibilityLiveRegion="polite"` aktualisieren. Nie allein auf Farbe setzen.
- Während einer Anfrage `busy` setzen und doppelte Ausführung verhindern.
  Erfolg, Fehler, leeren Zustand und erneuten Versuch vorsehen. Bei ungewissem
  Ergebnis denselben Vorgang fortsetzen, keinen zweiten auslösen.
- Nur nach ausdrücklichem Tippen einfügen, kopieren oder teilen. Bei abgelehntem
  Zugriff eine Alternative nennen. Einfügen löst kein Absenden aus. Codes nie
  kürzen, in der Diagnose wiedergeben oder mit Abbruchschlüsseln teilen.
- Bei Registrierung und Aktivierung bilden Eingabe und „Paste“ **ein abgerundetes
  Feld** wie beim Benutzernamen. Nur ein kurzer, mittig ausgerichteter senkrechter
  Strich trennt die Eingabe links vom Zwischenablage-Icon und „Paste“ rechts.
  Fokus und Fehler der Eingabe am gemeinsamen Außenrahmen zeigen. „Paste“ bleibt
  separat fokussierbar und antippbar (mindestens 48 × 48). Bei Platzmangel nur
  das Icon ausblenden, nie die Aktion aus dem Feld verschieben. Bestätige das
  Einfügen, nicht die Gültigkeit der Einladung. Prüfe beide Themes bei 320
  Einheiten Breite und vergrößerter Schrift.

### Bildschirmschutz

- Neue Screens sind standardmäßig geschützt. Nur die Chatliste und die
  Einstellungen vor der Anmeldung dürfen in [AppShell](src/views/AppShell.tsx)
  der abschaltbaren Regel folgen. Entscheidend ist der angezeigte Inhalt:
  Anmeldung und Aktivierung teilen sich den Routennamen mit der Chatliste.
- [useScreenSecurity](src/views/useScreenSecurity.ts) wartet vor dem Anzeigen
  auf die lokale Einstellung und die native Bestätigung. Bei einem Fehler
  nur den erneuten Versuch anbieten. Beim Wechsel zwischen geschützten
  Screens die Sperre nicht lösen.
- Verwende [PrivacyModal](src/components/ScreenPrivacy.tsx) für Dialoge. Sie
  liegen über dem Hauptfenster und brauchen eine eigene schwarze Abdeckung.
  Öffne z. B. **New chat** erst nach der Bestätigung des Fensterschutzes.
  Keine Kontaktnamen, Codes oder Nachrichten an `Alert.alert` übergeben:
  Systemdialoge übernehmen den Schutz nicht zuverlässig. Im Hintergrund
  keine Formulare zurücksetzen.

#### Warum ein lokales Android-Modul?

Auf iOS verwenden wir `expo-screen-capture`. Die Android-Version 8.0.10
(Expo SDK 54) registriert ab Android 14 auch ohne JS-Listener einen
[Screenshot-Callback](https://developer.android.com/about/versions/14/features/screenshot-detection)
und deklariert für ältere Versionen Lesezugriffe auf Fotos. Berechtigungen
aus dem Manifest zu entfernen schaltet den Callback nicht ab. Wir wollen
Aufnahmen verhindern, nicht erkennen. Deshalb schließt [package.json](package.json)
das Paket nur beim Android-Autolinking aus.

Der Android-Build kompiliert bereits Kotlin. Das
[lokale Expo-Modul](modules/d5-screen-security) hat eine einzige Schnittstelle:
`setProtectedAsync(boolean)` setzt [FLAG_SECURE](https://developer.android.com/security/fraud-prevention/activities)
und steuert ab Android 13 zusätzlich die Vorschau in der App-Übersicht.
Auch beim Wiederherstellen eines Fensters nur auf dem UI-Thread arbeiten:
Expo kann beim Kaltstart das erste Resume-Ereignis auf dem JS-Thread nachholen.
Bildschirmregeln, Schalter und Speicherung bleiben in TypeScript.

`setFlags` plant die Änderung zunächst nur ein. Beim Einschalten bleibt die
Abdeckung bis zum nächsten geschützten Frame sichtbar. Beim Ausschalten muss
zuerst ein Frame ohne private Inhalte gezeichnet sein. Teste deshalb auch
eine laufende Bildschirmaufnahme beim Wechsel zwischen Einstellungen und
Registrierung in beide Richtungen, nicht nur einzelne Screenshots.

Bei jedem SDK-Upgrade prüfen, ob Expo den Schutz ohne Erkennung und zusätzliche
Berechtigungen auch nach einem Fensterwechsel bietet. Dann das lokale Modul
und die Android-Ausnahme entfernen. Bis dahin nach nativen Änderungen neu
bauen, das zusammengeführte Manifest prüfen und auf einem leeren Testgerät
Kaltstart, Rückkehr aus der App-Übersicht und beide Schalterstellungen testen.
Bei ausgeschaltetem Schutz muss die abgemeldete Einstellungsseite in Aufnahmen
sichtbar sein, die Registrierung dagegen nicht. Keine echten Codes oder Chats
aufnehmen.

### Beispiel: eine Karte mit Aktion

```tsx
import { StyleSheet, Text, View } from 'react-native';
import ActionButton from '../components/ActionButton';
import Icon from '../components/Icon';
import { palettes } from '../theme/lucidColors';
import { LucidTypeScale } from '../theme/lucidFonts';
import { themedStyles, useTheme } from '../theme/useTheme';

type RetryCardProps = { isChecking: boolean; onRetry: () => void };

export default function RetryCard({ isChecking, onRetry }: RetryCardProps) {
  const colors = palettes[useTheme()];
  const styles = useStyles();
  return (
    <View style={styles.card}>
      <Icon name="warning" color={colors.errorText} />
      <Text accessibilityLiveRegion="polite" style={styles.message}>
        {isChecking ? 'Checking access…' : 'Could not check access. Check your connection.'}
      </Text>
      <ActionButton label="Check again" busy={isChecking} onPress={onRetry} />
    </View>
  );
}

const useStyles = themedStyles(colors => StyleSheet.create({
  card: { backgroundColor: colors.surfaceContainerLow, borderRadius: 16, padding: 16, gap: 12 },
  message: { ...LucidTypeScale.bodyMd, color: colors.onSurface },
}));
```

### Chat-Sprechblasen

Der Pfeil nutzt für beide Seiten denselben gespiegelten SVG-Pfad. Er überlappt die Blase in derselben Farbe und braucht keine Fläche in Hintergrundfarbe. Die reduzierte Deckkraft beim Senden gilt für Blase und Pfeil gemeinsam.

`react-native-svg` ist auf eine Version mit iOS-Mindestziel 15.1 für das native Ressourcen-Bundle festgelegt. Ältere Versionen setzen dort 12.4, was Xcode 27.3 beim Simulator-Build ablehnt.

### Kontaktprofil im Chat

Ein Tipp auf den Namen im Chat-Kopf zeigt den lokal gespeicherten Namen, den verfügbaren `@Benutzernamen` und das Profilbild (aktuell ein Platzhalter). Der Stift neben dem Anzeigenamen bearbeitet ihn direkt im Profil, ohne den Benutzernamen zu ändern oder weitere Daten zu laden.

---

## 📝 Code Conventions

### Naming Conventions

```typescript
// ✅ Views: PascalCase + "View" Suffix
LoginView.tsx
ProfileView.tsx
SettingsView.tsx

// ✅ Props Types: PascalCase + "Props" Suffix
type LoginViewProps = { /* ... */ }

// ✅ Callbacks: "on" Prefix
onSubmit, onPress, onChange, onLogout

// ✅ Boolean Props: "is" oder "has" Prefix
isLoading, hasError, isVisible
```

### TypeScript Best Practices

```typescript
// ✅ Nutze Type statt Interface für Props
type MyViewProps = {
  title: string;
  count?: number;  // Optional mit ?
};

// ✅ Callback Parameter mit _ prefixen wenn ungenutzt (ESLint)
type OnSubmit = (_data: FormData) => void;

// ✅ Explicit Return Types für komplexe Funktionen
function calculateTotal(items: Item[]): number {
  return items.reduce((sum, item) => sum + item.price, 0);
}
```

---

## 🧩 Komponenten-Patterns

### KeyboardAvoidingView Pattern

Für Formulare auf Mobile:

```typescript
import { KeyboardAvoidingView, Platform } from 'react-native';

<KeyboardAvoidingView
  style={styles.container}
  behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
>
  {/* Form Content */}
</KeyboardAvoidingView>
```

### Controlled Input Pattern

```tsx
const colors = palettes[useTheme()];
const [value, setValue] = useState('');

<Text>Username</Text>
<TextInput
  accessibilityLabel="Username"
  value={value}
  onChangeText={setValue}
  placeholder="Username"
  placeholderTextColor={colors.onSurfaceVariant}
  autoCapitalize="none"
  autoCorrect={false}
/>
```

---

## 🔄 State Management

### Wann `useState` nutzen?

```typescript
// ✅ Für UI-lokalen State (Form Inputs, Toggles, etc.)
const [email, setEmail] = useState('');
const [isVisible, setIsVisible] = useState(false);

// ❌ Nicht für: API Daten, User Session, App-weiter State
// → Diese gehören in einen externen State Manager (später)
```

---

## 🎯 Definition of Done

Bevor du einen PR öffnest, checke:

- [ ] Code folgt Naming Conventions (`*View.tsx`, `*Props`, etc.)
- [ ] Keine hardcoded Colors/Fonts (nur aus `src/theme/`)
- [ ] Light, Dark und Wechsel im Systemmodus geprüft, auch bei 320 Layout-Einheiten und großer Schrift
- [ ] Tastatur, Zurück-Navigation, Screenreader-Beschriftungen, Fokus und Fehlerrückmeldung geprüft
- [ ] Laden, Doppeltippen, Erfolg, Fehler und erneuter Versuch getestet, ohne private Daten auszugeben
- [ ] TypeScript Types für alle Props definiert
- [ ] `npm run lint` läuft ohne Fehler
- [ ] `npm run typecheck` läuft ohne Fehler
- [ ] `npm test` läuft durch
- [ ] Web-Vorschau (`npm run web`) und betroffene native Funktionen auf dem Gerät geprüft
- [ ] Keine `console.log` Statements vergessen
- [ ] Business Logic ist außerhalb der View (via Props)

---

## 🚨 Häufige Fehler

### 1. Font Loading Race Condition

```typescript
// ❌ BAD: View rendert bevor Fonts geladen sind
export default function App() {
  const [fontsLoaded] = useFonts({ /* ... */ });
  return <LoginView />;  // Fonts noch nicht da!
}

// ✅ GOOD: Warte auf Fonts
export default function App() {
  const [fontsLoaded] = useFonts({ /* ... */ });
  
  if (!fontsLoaded) {
    return null;  // Oder Loading Spinner
  }
  
  return <LoginView />;
}
```

### 2. Fehlende Platform Check

```typescript
// ❌ BAD: iOS-spezifisches Feature ohne Check
<SomeComponent behavior="padding" />

// ✅ GOOD: Platform Check
<SomeComponent behavior={Platform.OS === 'ios' ? 'padding' : 'height'} />
```

### 3. Uncontrolled Inputs

```typescript
// ❌ BAD: Uncontrolled (schwer zu testen)
<TextInput defaultValue="test" />

// ✅ GOOD: Controlled mit useState
const [value, setValue] = useState('test');
<TextInput value={value} onChangeText={setValue} />
```

---

## 🔍 Debugging Workflows

### Metro Bundler Probleme

```bash
# 1. Cache löschen
npx expo start --clear

# 2. node_modules neu installieren
rm -rf node_modules package-lock.json
npm install

# 3. Watchman Cache löschen (macOS)
watchman watch-del-all
```

### TypeScript Errors

```bash
# TypeScript Compiler isoliert ausführen
npx tsc --noEmit

# Mit verbose output
npx tsc --noEmit --listFiles
```

### Layout Debugging

```typescript
// Temporär border hinzufügen um Layout zu sehen
const useStyles = themedStyles(colors => StyleSheet.create({
  debugBox: {
    borderWidth: 2,
    borderColor: colors.primary,
  },
}));
```

---

## 🚀 Nächste Schritte

Dieses Projekt ist noch in früher Entwicklung. Geplant:

- [ ] **Navigation:** React Navigation oder Expo Router
- [ ] **State Management:** Context API oder Zustand
- [ ] **API Integration:** Axios + React Query
- [ ] **Authentication:** JWT Token Management
- [ ] **Testing:** E2E Tests mit Detox
- [ ] **CI/CD:** Automatische Builds und Deployments

---

**Bei Fragen:** Schau zuerst in die [README.md](README.md) oder frag im Team! 🤝

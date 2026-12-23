# D5 Frontend

D5 ist ein Ende-zu-Ende-verschlüsselter Messenger für Android und iOS mit React Native und Expo. Im Browser kannst du die Startseite und die Einstellungen ohne Anmeldung ausprobieren.

## Konto und Einladungen

Verwende ein Backend mit Migration **V14**. Einladungen sind einmal verwendbare
Codes, keine Links. Es gibt keine Weiterleitung über eine Website.

1. **Erstes Konto:** Bei einer neuen Installation gibt der Betreiber den
   15 Minuten gültigen Startcode aus der privaten Setup-Konsole weiter.
   Das erste Konto hat dieselben Rechte wie alle anderen Mitglieder.
2. **Sign Up:** Benutzernamen wählen, den vollständigen Code unter **Invite code**
   einfügen und **Create account** antippen. **Paste** liest die Zwischenablage
   nur auf Anforderung und löst keine Registrierung aus. Groß- und Kleinschreibung,
   `-` und `_` müssen erhalten bleiben.
3. **Weitere Mitglieder:** Unter **Settings → Invitations → Create invite code**
   erzeugst du einen sieben Tage gültigen Code. **Copy code** und **Share code**
   geben nur den Code weiter. **Cancel invitation** widerruft die letzte auf
   diesem Gerät gespeicherte Einladung. Ein neuer Code macht den alten nicht
   ungültig. Es gibt weder eine Liste eingeladener Personen noch eine Meldung
   über die Einlösung. Auch Kontakte und Zustellrechte bleiben unverändert.

**Unterbrochene Registrierung:** Mit **Retry signup** auf demselben Gerät und
Server fortsetzen. Die App speichert den Versuch vor dem ersten Senden geschützt
und verwendet dieselbe Registrierungs-ID, denselben Code und dasselbe Schlüsselpaar
mit dem ursprünglichen öffentlichen Schlüsselpaket. Erst nach dem Speichern der
Konto-ID entfernt sie den Versuch. Bei einem ungültigen Code einen neuen anfordern.

**Bestehendes Konto:** Berechtigte Bestandskonten können nach der Umstellung
sieben Tage weiterarbeiten. **Activate account** funktioniert auch danach mit
einem Mitgliedscode, ohne Chats, Konto-ID oder Schlüssel zu ersetzen. Bei einer
Sperre pausiert die App die Zustellung, ohne lokale Daten zu löschen.
**Move from my old phone** überträgt ein aktives Konto ohne Einladung.

## Bildschirmschutz

**Settings → Privacy → Screen security** ist auf dem Smartphone standardmäßig
eingeschaltet. Die Auswahl gilt nur für dieses Gerät und bleibt nach einem
Neustart erhalten. Der Schutz sperrt Bildschirmaufnahmen, soweit das
Betriebssystem das unterstützt, und verdeckt den Inhalt im App-Umschalter.

Wenn du ihn ausschaltest, lassen sich nur die Chatliste **einschließlich der
Nachrichtenvorschau** und die Einstellungen vor der Anmeldung aufnehmen.
Registrierung, Aktivierung, Kontoeinstellungen mit Einladungen, Gerätewechsel,
neue Kontakte, Profile, Sicherheitsnummern, Unterhaltungen und Fotos bleiben geschützt.

Android sperrt die Aufnahme über das App-Fenster. Auf iOS hängt die
Aufnahmesperre von der Systemversion ab. Die Webvorschau bietet diesen
Schutz nicht. Er gilt weder für andere Apps noch für das Gerät deines
Gesprächspartners oder eine externe Kamera.

## Einstellungen und Entwicklerdiagnose

- Unter **Settings → Appearance** lässt sich **System**, **Light** oder **Dark**
  auswählen. **System** übernimmt das Erscheinungsbild des Betriebssystems und
  wechselt live mit, wenn es sich bei geöffneter App ändert (ist es unbekannt,
  gilt Dark). Die Auswahl gilt für die ganze App und bleibt nach einem Neustart
  erhalten. Die Einstellung wird lokal gespeichert und benötigt kein Backend.
  Ohne gespeicherte Auswahl ist System der Standard; eine früher gespeicherte
  Light- oder Dark-Auswahl bleibt erhalten. Damit System dem Betriebssystem
  folgt, braucht es einen nativen Build mit `"userInterfaceStyle": "automatic"`
  und `expo-system-ui` (neuer Dev-Build bzw. neue APK); ältere Builds melden
  weiterhin immer Light.
- **Settings → Developer diagnostics** ist auch vor der Anmeldung und in der
  Android-Release-APK sichtbar. Die App prüft die gespeicherte Backend-URL beim
  Öffnen der Einstellungen, bei der Rückkehr in den Vordergrund und alle 15
  Sekunden, solange die Einstellungen im Vordergrund sind. **Check now** löst
  eine manuelle Prüfung aus. Der Readiness-Endpunkt (`/api/v1/actuator/health/readiness`
  bei der Standardkonfiguration) prüft auch die Datenbank. Nur `UP` mit einer
  erfolgreichen HTTP-Antwort wird als **Online** angezeigt.
- Die Diagnose zeigt Versions- und Build-Informationen, HTTP-Status, Dauer und
  Zeitpunkt der letzten Serverprüfung sowie den letzten erfassten App-Fehler mit
  vorhandenem JavaScript-Stacktrace. App-Fehler bleiben bis zum Löschen,
  nächsten Fehler oder Neustart sichtbar. Unter **Last crash** wird nach Möglichkeit nur die Kategorie des letzten
  ungefangenen Fehlers mit Anzahl 1 gespeichert, kein Fehlertext oder Stacktrace. Die App überträgt diese Diagnoseinfos nicht.
  Release-Stacktraces können minifizierte Funktionsnamen enthalten.
- Fehler in der Diagnose sind standardmäßig eingeklappt und zeigen nur die
  erste Zeile; **Expand** zeigt die vollständigen Details mit Stacktrace.
  Das Teilen-Menü enthält nur Fehlerkategorie und Anzahl, auch nach dem Aufklappen.

## Messaging and Firebase notifications (Android)

Build the sibling `SignalProtocolReactLib` (`npm ci`, then `npm run build`) and run the
updated Backend. Sign up with a username and an invite code, tap **New chat**, and enter the
other person's exact username. The pencil in a chat changes the contact's name
only on your device.

All protocol crypto (key generation, PQXDH, ratchet, auth tokens) and the
encryption of local chat history run in a hidden WebView (`src/crypto`), so they
never block the UI thread. Its script is generated by `npm run build:crypto`,
which runs automatically on `npm install`, `npm start`, and `npm run android`.
Run it manually before a direct Gradle build or after rebuilding
`SignalProtocolReactLib`. Private keys and sessions stay in SecureStore; chats
and contacts are cached in memory and saved as encrypted files.
The web preview keeps signed-out Settings available. Use the mobile app to
create or move an account: the browser build has no native SecureStore or WebView.

1. In Firebase **Project settings**, add an Android app with package
   `com.digital5.messenger`. Download `google-services.json` into the Frontend
   root (next to `app.json`). Git ignores this file.
2. Enable the Firebase Cloud Messaging API (HTTP v1). Give the backend's service
   identity the **Firebase Cloud Messaging API Admin** role on that project.
   Configure Application Default Credentials on the backend host. For local
   development with a service-account JSON, keep it **outside both repositories**
   and set these in the shell that starts Spring:

   ```powershell
   $env:D5_FIREBASE_PROJECT_ID = 'your-firebase-project-id'
   $env:GOOGLE_APPLICATION_CREDENTIALS = 'C:\secrets\d5-firebase-admin.json'
   ```

   If Spring runs in a container, pass the project ID to the container and
   mount the credentials read-only at the path used by the container's
   `GOOGLE_APPLICATION_CREDENTIALS`. Never put this admin JSON in the app.
3. In Frontend, run `npx expo prebuild --platform android` and `npm run android`
   to rebuild the native app. Push needs a native build (not Expo Go) on a
   Google Play-capable Android device or emulator. Set the app's backend URL
   in Settings; a physical phone cannot use the emulator's `10.0.2.2` address.
   Use HTTPS on devices outside local development. For local HTTP testing only,
   set `$env:D5_ALLOW_LOCAL_HTTP = '1'` before prebuild.
   If the generated `android` folder has stale Firebase settings, add `--clean`
   to prebuild only if you do not need to preserve manual native changes.
4. Create an account on each test installation, then open
   **Settings → Enable notifications** on the recipient. Background the
   recipient's app and send a message from the other account.

The push says only **“You have a new message”**: no sender, chat ID, plaintext,
or ciphertext is sent to FCM. Opening the app fetches encrypted messages from the
Backend as usual. Push delivery is best effort; messaging also works without it.

### Inbox protection and retries

Deploy the matching backend through migration V14 on every relay instance first. In **Settings**, **Enable inbox protection** allows only approved senders to deliver new texts and photos. This is one-way and cannot be switched off. Opening a chat grants nothing. Use **Request permission to send** in a contact’s profile. The recipient can accept, decline or block in Settings. **Accept** applies only to the request shown. If it changed, refresh the list and decide again. **Allow delivery** in a profile is a separate grant.

After approval or a temporary first-contact failure, tap the failed text to retry. The 24-hour retry window begins when D5 prepares an encrypted envelope, not when you wrote the draft. For **Inbox full**, wait for the recipient to free space, then tap to retry. D5 keeps the original encrypted bytes, ID and timestamp. Only a matching 201 envelope confirms sending. **Delivery uncertain** is not proof of failure: use the retry action if offered rather than sending a new copy.

Deleting the message, clearing the chat or deleting the chat stops its local retries, not mail the relay already accepted. Deleting a chat removes its visible history and alias but keeps the session and any required identity check.

### Comparing security codes

A username lookup opens a chat; it does not verify a person. On first contact you can send without verifying, or choose **Compare security codes**. Compare both full codes in person or on a trusted call: your code should be the contact code on the other device, and vice versa.

If the contact’s identity changes, verification is cleared. Text stays on this device, including after restarting. **Not now** leaves it on hold. **Codes don’t match — cancel** cancels the reviewed sends without trusting the key. Only confirm a match if the codes agree; the button names how many held messages it will send. A change alone does not explain why the key changed.

### Moving to a new phone

Update both phones and deploy the matching backend (migration V15) on every relay instance. Use the same HTTPS server on both phones. On the new phone choose **Move from my old phone**. On the old phone choose **Profile → Move to a new phone**, scan the private QR code in D5 and compare all four groups before approving. Never share the QR code: it contains the archive key. Keep both apps open until the move finishes.

The move includes contacts, text, replies and delivered photos still stored on the old phone. The serialized archive, including Base64 photos, must fit in 8 MiB. Larger moves stop before approval, without truncating history. Pending or unavailable photos, verification checkmarks, session keys and send queues do not move. The new phone has a new safety number.

The old phone encrypts the archive with XChaCha20-Poly1305 and signs the approval. The relay holds encrypted history for at most the ten-minute pairing window; it is not a backup. The new phone saves the chats before completing the move. If interrupted, reopen **Move from my old phone** on that device. The old phone checks the matching receipt before erasing local data. The relay keeps that receipt for 24 hours.

If a waiting message came from a different phone, ask the sender to message you from their current phone and compare codes there before retrying the move. Only after a fresh relay check and a verified match can you explicitly discard the listed previous-phone messages. Ask for a resend first. A failed lookup or missing local key does not authorize discard.

After the new phone takes over, **Retry cleanup** on the old phone removes local keys, chats and contacts. It does not repeat the transfer. An interrupted cleanup resumes on startup before chats, polling or signup become available.

### Sending a private photo

Open the updated app on both devices at least once so the recipient advertises support. In a one-to-one chat, choose a photo from the gallery. The sender resizes and re-encodes it as a still JPEG, then encrypts it on-device. Only ciphertext is uploaded: the file key and receipt proof travel in a separate end-to-end encrypted chat message. The sender and recipient do not need to be online at the same time.

A clock on an outgoing photo means it is uploading or queued. Only a matching receipt earns the photo checkmark (“Saved on recipient’s device”); the text checkmark means “Sent to server”. Neither means the message was opened. If 14 days pass without confirmation, tap the grey bubble (“delivery unconfirmed – tap to retry”) while the local photo is still available. This creates a fresh encrypted transfer, not a duplicate chat message. Expiry applies to the server transfer, not local chat history or the next text in the conversation.

If a contact’s identity changes, old photo jobs stop rather than forwarding an old file key or retrying the photo for the new identity. Check the new safety number in the chat and choose the photo again if you still want to send it. New uploads use `X-Photo-Staged: true`. Only acceptance of the encrypted message with `X-Photo-Transfer-Id` makes the bytes available. If delivery is refused, an unlinked upload does not block a phone move.

### Release checks

Use the [UI/UX library](docs/ui-ux-library.md) for design decisions and web and native verification.

Run `npm run typecheck`, `npm run lint`, `npm test -- --runInBand` and `node --test scripts/test-*.mjs`. Check the paired builds with the [cold retry journey](scripts/e2e/README.md). On two Android devices, verify denial, approval, manual retry and revocation in the app.

For a release check, turn off push and take the recipient offline, then send a photo followed by text. Close the sender, restart a staging API with the same database, and open only the recipient. Verify both appear and that delivery is confirmed when the sender returns. Also check the gallery-cancel and expired-retry flows on a native build; mock picker tests do not exercise OS permissions or the native JPEG encoder.

---

## Voraussetzungen

Bevor du startest, stelle sicher, dass **Node.js** auf deinem System installiert ist:

- **Node.js** >= 20.19 ([Download](https://nodejs.org/))
- **npm** (wird automatisch mit Node.js installiert)

Prüfe deine Installation:

```bash
node --version   # Sollte v20.19.0 oder höher anzeigen
npm --version    # Sollte eine Version anzeigen
```

> **Hinweis:** Ohne Node.js funktionieren `npm install` und andere Commands nicht!

---

## �🚀 Quick Start

### Installation

Für den [Bildschirmschutz](DEVELOPER_GUIDE.md#bildschirmschutz) brauchst du
einen nativen Build. Expo Go enthält das lokale Android-Modul nicht.

```bash
# Dependencies installieren
npm install

# App für die gewünschte Plattform bauen und starten
npm run android   # oder: npm run ios (macOS)
npm run web       # alternativ: Webvorschau
```

Mit `npm start` kannst du später den Entwicklungsserver starten und wählen:
- **`w`** → Web im Browser öffnen (`http://localhost:8081`)
- **`a`** → Android Emulator/Gerät
- **`i`** → iOS Simulator (nur macOS)

### Verfügbare Commands

```bash
npm start          # Expo Dev Server starten
npm run web        # Direkt im Browser öffnen
npm run android    # Android App starten
npm run ios        # iOS App starten (nur macOS)

npm run lint       # Code mit ESLint prüfen
npm run typecheck  # TypeScript Typen prüfen
npm test           # Jest Tests ausführen
```

---

## Projektstruktur und neue Screens

Der [UI-Standard im Developer Guide](DEVELOPER_GUIDE.md#ui-standard) ist die
verbindliche Referenz für Farben, Manrope und Inter, Abstände, Interaktion und
Barrierefreiheit. Dort findest du ein vollständiges Komponentenbeispiel.

- [App.tsx](App.tsx) lädt Schriften und startet den [CryptoHost](src/crypto/CryptoHost.tsx).
- Lege neue Screens in [src/views](src/views) an. Übergib Daten und `on…`-Callbacks
  über einen Props-Typ, wie bei [SignupView](src/views/SignupView.tsx).
- Verwende die Farb- und Schriftrollen aus [src/theme](src/theme) sowie gemeinsame
  [Komponenten](src/components) wie `ScreenHeader`, `ActionButton`, `ActionRow` und `Icon`.
- Verbinde die View in [AppShell](src/views/AppShell.tsx) mit Navigation und
  [Services](src/service). HTTP, Kontodaten und Schlüssel gehören nicht in die View.
- Prüfe Änderungen mit [Jest](__tests__), in beiden Farbmodi, bei großer Schrift
  und auf einem schmalen Gerät mit geöffneter Tastatur.

---

## 🧪 Testing

```bash
# Alle Tests ausführen
npm test

# Tests im Watch Mode
npm test -- --watch

# Coverage Report
npm test -- --coverage
```

Tests liegen in `__tests__/` und nutzen Jest + React Native Testing Library.

---

## 🔍 Code Quality

### Vor jedem Commit

```bash
# ESLint prüfen
npm run lint

# TypeScript Typen prüfen
npm run typecheck

# Tests ausführen
npm test
```

### ESLint Regeln

- Unused Variables mit `_` Prefix sind erlaubt (z.B. `_credentials`)
- React Hooks Rules sind aktiv
- TypeScript Strict Mode

---

## 🐛 Troubleshooting

### Metro Bundler Fehler

```bash
# Cache löschen und neu starten
npx expo start --clear
```

### Port 8081 bereits belegt

```powershell
# Windows (PowerShell)
taskkill /F /IM node.exe

# macOS/Linux
killall node
```

### TypeScript Fehler "Cannot find module"

```bash
# node_modules neu installieren
rm -rf node_modules package-lock.json
npm install
```

### Fonts laden nicht

Stelle sicher, dass `App.tsx` die Fonts mit `useFonts` lädt und `SplashScreen.hideAsync()` erst nach dem Laden aufruft.

---

## 📦 Dependencies

Die Versionen von Expo, React Native, Schriften und Entwicklungswerkzeugen
stehen in [package.json](package.json). `npm ci` installiert die im
[Lockfile](package-lock.json) festgehaltenen Versionen.

---

## 🤝 Contributing

1. **Branch erstellen:** `git checkout -b feature/dein-feature`
2. **Entwickeln:** Code schreiben, testen, committen
3. **Lint + Typecheck:** `npm run lint && npm run typecheck`
4. **Push:** `git push origin feature/dein-feature`
5. **Pull Request:** Auf GitHub PR erstellen

---

## 📄 License

Private Project — Digital-5 Team

---

## 💡 Support

Bei Fragen oder Problemen:
- Checke zuerst die **Troubleshooting** Sektion
- Schaue in die **DEVELOPER_GUIDE.md** für tiefergehende Infos
- Frag im Team Channel

**Happy Coding! 🚀**

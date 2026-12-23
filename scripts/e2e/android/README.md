# Native Android protected-inbox journey

Run `run.py` **on the emulator/relay host** (Windows Python on Windows, not WSL localhost forwarding). It drives two installed apps with UIAutomator and Android input. It does not build an APK, start a server, choose a connected device, install, clear data, or tear down someone else’s fixture.

Use matching invite-only, protected-inbox app and relay builds. This optional journey requires a private local operator for code entry. The host-only guards require neither a device nor a relay.

### Fixture contract

* **APK:** use the candidate’s signed, standalone x86_64 `com.digital5.messenger` APK with the bundled WebView crypto and a throwaway signing key. Build the release variant (`:app:assembleRelease`) with the matching sibling protocol library; set `EXPO_NO_DOTENV=1`, `D5_ALLOW_LOCAL_HTTP=1` and `EXPO_PUBLIC_API_URL=http://127.0.0.1:18880/api/v1` before prebuild/bundling. Supply the SHA-256 from that build, not from the device. Do not use a Metro shell or a production build.
* **Guests:** the fixture owner creates two **new**, English stock x86_64 AVDs in a fresh private Android/AVD home (`avdmanager create avd`, then `emulator -avd NAME -port PORT -no-snapshot`). The launch names must be `d5Alice` / `d5Bob` each followed by a fresh `secrets.token_hex(16)` generated **before launch**. Keep the expected names, explicit serials (`emulator-PORT`), and launch handles. Do not discover names on connected devices and pass them back as ownership proof.
* **ADB:** use current SDK platform-tools. The owner starts an empty non-default loopback adb server in the same private home, with USB restricted to a nonexistent serial (`adb -L tcp:localhost:$ADB_PORT --one-device d5-no-usb server nodaemon`), `ADB_LOCAL_TRANSPORT_MAX_PORT=1`, `ADB_MDNS_AUTO_CONNECT=0` and `ANDROID_ADB_SERVER_PORT=$ADB_PORT` for the emulators. Use a dedicated OS user or job with no personal AVDs, keys or credentials. Pin all provisioning commands to this server and the two verified launch transports. On each clean guest, install the APK (no reinstall), unlock the screen and set `adb -H 127.0.0.1 -P "$ADB_PORT" -t "$TID" reverse --no-rebind tcp:18880 "tcp:$RELAY_PORT"`. Do not substitute the default adb server, reuse an AVD, or perform a data wipe.
* **Relay:** use `NativeLeaseTest.java` with the candidate backend: a real Spring Boot server on a random loopback port, fresh migrated in-memory H2, no push. The directory with `bound-port` and `lease-proof` is the handoff. Generic HTTP 200 or an arbitrary API URL is not sufficient.

From a frontend checkout with a sibling `../Backend`, use a private, unrecorded local terminal with JDK 21 and Maven 3.9. Set `RELAY_DIR` to a new private path on the emulator host. Export only committed sources and test properties, never deployment config. Keep Maven in the foreground and use `-DforkCount=0` so the production setup prompt can use the terminal directly. Do not redirect, record or screenshot the terminal or either guest. Bash example (use equivalent native paths on Windows):

```bash
set -eo pipefail
for marker in CI GITHUB_ACTIONS GITLAB_CI JENKINS_URL TEAMCITY_VERSION TF_BUILD BUILDKITE CIRCLECI SSH_TTY SSH_CONNECTION SSH_CLIENT ASCIINEMA_REC; do
    if [[ -v $marker ]]; then echo 'Private local terminal required' >&2; exit 1; fi
done
mkdir -m 700 "${RELAY_DIR:?fresh private path required}"
BACKEND_REF=${BACKEND_REF:?matching backend commit required}
git -C ../Backend archive "$BACKEND_REF" pom.xml src/main/java src/main/resources/db/migration \
    src/test/resources/application.properties | tar -x -C "$RELAY_DIR"
mkdir -p "$RELAY_DIR/src/test/java/com/digital5" "$RELAY_DIR/home"
cp scripts/e2e/android/NativeLeaseTest.java "$RELAY_DIR/src/test/java/com/digital5/"
(cd "$RELAY_DIR" && python3 -c 'import pathlib,secrets; pathlib.Path("lease-proof").write_bytes(secrets.token_hex(16).encode())' &&
  printf '<settings/>' > settings.xml && env -i PATH="$PATH" JAVA_HOME="$JAVA_HOME" HOME="$PWD/home" \
    MAVEN_SKIP_RC=1 JAVA_TOOL_OPTIONS="-Duser.home=\"$PWD/home\"" mvn -B -ntp -s settings.xml -gs settings.xml \
    -DforkCount=0 -Dmaven.repo.local="$PWD/m2" '-Dtest=NativeLeaseTest#serveUntilReleased' test)
```

### Run and interpret

Confirm `PRIVATE` at the setup prompt only if the session is private. If no prompt is available, stop. In a second private terminal, wait for `bound-port`, configure both reverse mappings and use the same `RELAY_DIR` and the two launch receipts from the frontend checkout:

```bash
python3 -B scripts/e2e/android/run.py --adb "$SDK/platform-tools/adb" --adb-port "$ADB_PORT" \
  --alice "$ALICE_SERIAL" "$ALICE_LAUNCH_NAME" --bob "$BOB_SERIAL" "$BOB_LAUNCH_NAME" \
  --relay-dir "$RELAY_DIR" --sha256 "$APK_SHA256"
```

Both transports, running AVD names, installed APK hashes, reverse mappings and the lease-marked readiness response are checked before launch. The runner pins transport IDs and checks the boot identity inside each device shell command. The signup screen must show the loopback URL and **Online** before registration on each guest.

At the first pause, type the setup code directly into Bob’s app within 15 minutes. At the second, create an invitation in Bob’s settings, type it directly into Alice’s app and return Bob to chats. Each time, hide the keyboard without submitting and type only `READY` in the runner terminal. The runner presses **Create account** and checks for **New chat**. Never put codes in commands, the clipboard, files or logs. UI hierarchies stream in memory only.

Require exit 0 and `NATIVE_UI_COMPLETE`. Before approval and again before manual retry, the runner checks both chats at least three times over ≥9 seconds: Alice must still see one denied bubble and Bob’s chat must stay empty. Explicit retry must leave one outgoing bubble, deliver the message to Bob and allow new messages in both directions. After revoke, Alice’s denial must persist and Bob’s live chat must exclude that body for ≥15 seconds. A new reverse-direction message must still reach Alice.

Then `touch "$RELAY_DIR/released"` and require **one** passing `NativeLeaseTest`, zero skipped, in the first terminal. Release the fixture also on failure; stop only the owned processes and discard both AVDs and private state. Never retain raw UI dumps or app databases.

Host-only guards (not a native pass): `python3 -B -m unittest discover -s scripts/e2e/android -p test_guards.py`. The boot-identity test needs `sh` on PATH. On Windows, use `python` and add Git for Windows' `bin` directory to the current shell's PATH.

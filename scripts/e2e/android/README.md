# Native Android protected-inbox test

From the **Frontend checkout**, run the guards (Python 3.11+, standard library only):

```sh
python3 -B -m unittest discover -s scripts/e2e/android -p test_guards.py -v
```

## Inputs

* **App:** obtain a signed, standalone x86_64 `com.digital5.messenger` APK and its SHA-256 from the candidate build. The APK must contain the production JS bundle and WebView crypto built from the matching sibling `SignalProtocolReactLib`. Build with `EXPO_NO_DOTENV=1`, `D5_ALLOW_LOCAL_HTTP=1` and `EXPO_PUBLIC_API_URL=http://127.0.0.1:18880/api/v1`. Do not use production credentials, a personal signing key, Expo Go or Metro. Keep build provenance with the test result. The runner checks the bytes, not their source history, and does not build the APK.
* **Relay:** Linux or WSL, Git, JDK 21 (`JAVA_HOME`) and Maven 3.9 (`mvn` on PATH or `MVN` set to its executable). The default relay input is the committed `HEAD` of `../Backend`, not dirty files. Override with `--backend PATH --backend-ref REF` to use the matching candidate commit or tree. Only the POM, main Java, migration SQL, and **test** properties are exported. The launcher uses a fresh, migrated in-memory H2 and random loopback port with push disabled. Maven uses private settings/home and a fresh repository; allow Maven Central or supply `--m2 PATH` for an offline copy of a prewarmed dependencies-only repository (mirror id `central-only`). No personal settings or deployment files are required.
* **Android host:** a current SDK with `adb`, `emulator`, hardware acceleration, an English stock x86_64 system image with WebView and UIAutomator, and disk/RAM for two simultaneous **new** guests. The tested selector is `android-36.1/google_apis_playstore/x86_64`; change `--image` for another installed stock image. No serial, pre-existing AVD, backend URL or personal Android profile is an input.

## Run

Linux example (bash); `SDK`, `APK` and `APK_SHA256` are inputs:

```bash
run=(python3 -B scripts/e2e/android/run.py)
relay=(--backend ../Backend --backend-ref HEAD)
# Optional for offline use:
if [[ -n ${M2_REPO:-} ]]; then relay+=(--m2 "$M2_REPO"); fi
guest=(--sdk "${SDK:?path to installed SDK}")
```

For **WSL with the Windows SDK**, use WSL paths for `SDK` and `WINDOWS_PYTHON` (Windows Python 3.11+). Add the following **before** the commands below. `NTFS_QA` must be an existing access-controlled local NTFS directory outside the source repos, not a WSL UNC path. The worker, private adb home and AVDs are created beneath a unique child and deleted on exit. Windows localhost forwarding to WSL must work; the runner checks a per-run readiness header **from Windows** before launching the app. Do not expose the relay on a LAN.

```bash
guest+=(--windows-python "${WINDOWS_PYTHON:?Windows Python executable}" \
        --guest-scratch "${NTFS_QA:?local NTFS scratch parent}")
```

```bash
# Independent checks. Neither command installs the APK or proves messaging.
"${run[@]}" --relay-check "${relay[@]}"
"${run[@]}" --boot-check "${guest[@]}"

# Acceptance: both private guests + real relay + the build-provenance-matched APK.
"${run[@]}" "${relay[@]}" "${guest[@]}" \
  --apk "${APK:?candidate standalone APK}" --sha256 "${APK_SHA256:?builder digest}"
```

The boot check requires **both** launch receipts, matching per-run AVD names and two concurrently boot-complete, transport-ID-pinned guests on a private loopback ADB server. USB is restricted to a nonexistent serial; automatic emulator scanning and mDNS auto-connect are disabled. The runner stops only owned process groups/jobs. No `adb kill-server`, global config edits, data clear or personal AVD reuse. Keep only the exit status, phase lines and build provenance, not private keys, databases or UI dumps.

## What counts as a pass

The runner drives the installed app screens with Android input and UIAutomator. Alice and Bob register synthetic accounts. Bob enables inbox protection. Alice requests access and observes a permission-specific denial; approval does not silently retry. After explicit retry Bob must see the exact incoming bubble, and a new message and reply must arrive in both directions. After Bob revokes access Alice must see another permission-specific denial. Bob’s open conversation must retain a known good message and not show the revoked body for at least 15 seconds, and a reverse-direction liveness message must reach Alice.

Require exit 0 **and** `PASS native protected inbox`, after the fixture releases and exactly one unskipped relay test passes. `TWO_GUEST_BOOT_ONLY`, relay readiness alone and guard-test success are not native messaging results. A timeout means a required condition was not observed.

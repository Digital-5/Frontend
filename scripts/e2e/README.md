# Two Messenger clients, one loopback relay

Run this from `Frontend` to test **app-to-relay delivery**, not the native UI. Each Node worker runs the real `Messenger`, API, outbox, local store and crypto engine (its inline fallback), backed by the sibling Signal protocol library. The Backend's `ProtocolInteropTest` starts Spring on a random `127.0.0.1` port and migrates a fresh H2 database in PostgreSQL mode.

## Run

Use three trusted Git checkouts side by side: `Frontend`, `Backend` (with `scripts/run-delivery-smoke.py`), and `SignalProtocolReactLib`. Use a POSIX host with Python 3.9+, Git, Node 22.12+ or newer, Maven 3.9 on `PATH`, and a Java 21 JDK (`JAVA_HOME` or `PATH`). In fresh **test** checkouts, prepare the locked JS dependencies once:

```sh
(cd ../SignalProtocolReactLib && npm ci --ignore-scripts && npm run build)
npm ci --ignore-scripts
```

Supply a **test-only Maven repository directory** primed for the selected Backend POM's `test` goal (including compiler, Surefire and JUnit provider dependencies). Use the repository, **not** an entire Maven home or a settings file. There is no fallback to a user's Maven cache. The runner copies the supplied cache before running Maven offline, with generated user and global settings. If the cache was populated through a mirror, add `--maven-mirror-id` with its repository ID.

```sh
python3 -B scripts/e2e/run.py --maven-repo "$E2E_MAVEN_REPO"
```

With `E2E_MAVEN_REPO` exported, `python3 -B scripts/e2e/run.py` is equivalent. Inputs default to this checkout's **HEAD tree**, the sibling Backend's **HEAD tree** and the sibling library's **HEAD commit**. Staged and unstaged application edits are **not** included. The fixture itself comes from the directory containing `run.py`. For a frozen snapshot:

```sh
python3 -B scripts/e2e/run.py --frontend-tree "$FRONTEND_TREE" \
  --backend-tree "$BACKEND_TREE" --library-commit "$LIBRARY_COMMIT" \
  --maven-repo "$E2E_MAVEN_REPO" > scripts/e2e/manifest.json
```

Supply full 40-hex object IDs available in the respective repositories. Use `--frontend`, `--backend` or `--library` for other checkouts. `--frontend-modules` opts into a matching install for a worktree without dependencies. Both npm install inventories must match the selected locks (optional platform dependencies may be absent). Both workers must resolve the selected library, whose built JS must match a fresh build from its pinned sources. Don't change these inputs during a run.

## What must pass

1. Two synthetic accounts register and find each other. The recipient enables inbox protection and grants the sender delivery.
2. The relay accepts the first encrypted POST. Only then does the test discard the **201 response**. The sender records uncertain delivery; the recipient decrypts the message, persists it and ACKs **204**.
3. After sender worker termination, a new worker recovers the account and uncertain message from disk. Retry uses the same serialized request, key and creation header, returns the same envelope ID, and leaves one recipient chat record and an empty queue. The restarted sender decrypts the ratcheted reply.
4. Revoking the grant denies a fresh send (**403**); the recipient still decrypts and ACKs a message queued before revoke. Its observed page sizes must be `1, 0, 0, 1, 0`.

Exit zero requires the app verdict, expected observations, Maven exit zero, and exactly one passing, unskipped `ProtocolInteropTest#twoLibraryClientsExchangeEncryptedMessagesOverHttp`. A green build or an absent report does not qualify. To test just the result gate: `(cd scripts/e2e && python3 -B -m unittest -v test_gate)`.

## Isolation and evidence

`frozen.py` exports allowlisted Git blobs, not whole worktrees. The Backend helper stages Java, migrations, the POM and its test harness/properties. Only the staged Node entry is replaced. Neither production settings nor existing server/device data is needed. The client fetch adapter refuses other origins and redirects. Each device has private file-backed Expo SecureStore and document APIs; Node supplies fetch and WebCrypto. This does **not** exercise native screens, WebView, keystore durability, push, photos or a PostgreSQL server.

Raw child output is discarded. Success prints one JSON object with pins, source/lock/fixture hashes, rebuilt JS digest, tool versions, counts and allowlisted observations. Failure prints a sanitized reason, never a request or raw log. Device files, raw reports and the copied Maven cache live in a private `.run-*` directory, removed on normal exit. After a forced process kill, delete any abandoned run directory privately. Do not publish run directories or manifests; this directory ignores both. A result applies only to its printed inputs: rerun on the exact release candidate.

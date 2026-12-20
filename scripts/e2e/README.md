# Headless Messenger retry

From `Frontend` on POSIX, use Python 3.9+, Node 22.12+, JDK 21 and Maven 3.9. Install matching dependencies in the sibling Signal library and the app, then run against a primed, test-only Maven cache:

```sh
(cd ../SignalProtocolReactLib && npm ci --ignore-scripts && npm run build)
npm ci --ignore-scripts
python3 scripts/e2e/run.py --maven-repo "$E2E_MAVEN_REPO"
```

The runner uses the checked-out app and sibling `Backend` (`--frontend` / `--backend` override them). For a mirror-tagged cache, add `--maven-mirror-id <id>`. Backend’s `ProtocolInteropTest` runs offline on a random loopback port with fresh in-memory H2; its staging helper excludes server configuration and data.

Two Node processes run real Messenger and Signal crypto with file-backed Expo storage. The relay accepts a message; the sender loses the 201 response. After the recipient decrypts and ACKs, a cold sender retries the identical body, idempotency key and creation header. The relay returns the original ID, the inbox stays empty, one received message remains, and the restarted sender decrypts a ratcheted reply.

Pass requires the client verdict and one passing, unskipped JUnit method. No native UI or device keystore is exercised; approval and revocation are covered by the native suite.

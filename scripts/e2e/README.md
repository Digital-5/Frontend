# Headless Messenger retry and phone move

From `Frontend` on POSIX, use Python 3.9+, Node 22.12+, JDK 21 and Maven 3.9. Install matching dependencies in the sibling Signal library and the app, then run against a primed, test-only Maven cache:

```sh
(cd ../SignalProtocolReactLib && npm ci --ignore-scripts && npm run build)
npm ci --ignore-scripts
python3 scripts/e2e/run.py --maven-repo "$E2E_MAVEN_REPO"
```

On Windows with the same prerequisites and `mvn.cmd` on PATH, run `python -B scripts\e2e\run.py --maven-repo "$env:USERPROFILE\.m2\repository"` in PowerShell. The runner uses the checked-out app and sibling `Backend` (`--frontend` / `--backend` override them). For a mirror-tagged cache, add `--maven-mirror-id <id>`. Backend’s `ProtocolInteropTest` runs offline on a random loopback port with fresh in-memory H2; its staging helper excludes server configuration and data.

Two Node processes run real Messenger and Signal crypto with file-backed Expo storage. The matching Backend harness supplies only the sender’s invitation over private stdin. The sender creates the recipient’s invitation with its signed account. Both devices must report verified access. Codes travel to the workers over IPC, never through arguments, environment variables or test output.

The recipient accepts the sender’s listed request by ID. The relay accepts a message; the sender loses the 201 response. After the recipient decrypts and ACKs, a cold sender retries the identical body, idempotency key and creation header. The relay returns 201 with the original ID. A fresh inbox GET after retry must be empty, one received message must remain, and the restarted sender must decrypt a ratcheted reply.

The sender then pairs with a third, empty device. The journey checks approval, the completion receipt, old-device cleanup and a cold restart on the replacement. Both directions of chat history must survive without a resend.

Pass requires the client verdict and one passing, unskipped JUnit method. This test does not cover the native permission UI or device keystore.

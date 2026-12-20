# D5 project assessment

**Assessment date:** 17 December 2026<br>
**Scope:** Current D5 workspace: Expo/React Native client, TypeScript protocol library, Spring Boot backend, and workspace documentation.

This is a portfolio and engineering review, not a cryptographic audit, security certification, or claim of production readiness. It describes the current workspace, which includes uncommitted Frontend and library changes; verify and commit the intended changes before presenting a clean public snapshot.

## Ratings

| Area | Rating | Assessment |
|---|---:|---|
| CV and portfolio value | **8/10** | A real encrypted, asynchronous messaging flow across a mobile client, reusable protocol package, API, and database is stronger than a routine CRUD or mock-chat project. It offers credible topics for a technical interview. Its presentation currently understates that work, and the most important client recovery paths need improvement. |
| Code quality | **6.5/10** | The protocol library shows good separation of concerns, state-in/state-out operations, validated serialization, and focused cryptographic tests. Backend key allocation uses transactional locking. The mobile service currently combines key lifecycle, storage, transport, and message processing, while the app test is only a placeholder. |
| Following the documented protocol scope | **7.5/10** | The core setup and header-encrypted ratchet are informed by PQXDH revision 3 and Double Ratchet revision 4, section 4. D5 documents its custom wire format and correctly says it is not compatible with Signal. Several operational limitations remain, including signed-key rotation and cleanup of skipped keys. |
| General architecture | **7/10** | Keeping protocol logic in a transport-agnostic library, private state on the client, and routing/storage in the server is a sensible division. A monolithic API and polling are reasonable for this project’s scale. Reliability suffers because related client state is saved in separate, non-atomic SecureStore operations. |

These are relative project-review judgments, not standardized grades. The “spec” rating assesses the explicitly scoped implementation; it does not mean full Signal compatibility or a security audit.

## What is strong

- The project covers more than a UI mockup: key generation, registration, prekey distribution, asynchronous envelope delivery, local encryption/decryption, ratchet updates, and recipient acknowledgement are represented across the components.
- The protocol library owns handshake and ratchet logic rather than asking the app to assemble cryptographic steps. Its serializer validates versioned state and its unit tests cover handshakes, tampering, out-of-order delivery, and serialization.
- The backend validates key and envelope structure and uses transactions and account locks around prekey allocation. The protocol is documented as custom and non-interoperable instead of being presented as official Signal software.
- A runnable two-client HTTP interoperability test gives the backend and protocol library a stronger integration story than independent unit tests alone.
- The trust-boundary and limitation documentation is unusually useful for a student portfolio: it acknowledges server-visible metadata, device-only key storage, lack of username lookup, single-device scope, and lack of an ongoing post-quantum ratchet.

## Main engineering gaps

### 1. Client crash consistency and retry semantics

`Frontend/src/service/Messenger.ts` saves ratchet state, chat history, the processed-envelope list, contact previews, and acknowledgement separately. If the process stops after advancing and saving the ratchet but before recording the received envelope as processed, the server can redeliver ciphertext whose message key has already been consumed. The retry can then fail, even though decryption succeeded before the interruption.

Sending has a related ambiguity: after a network error, the server may have accepted the envelope. The client persists the advanced ratchet and marks the local message failed, but does not have a durable outbox and stable delivery identifier to safely determine or retry that send. Treat these as delivery correctness issues, not just UI polish.

**Recommendation:** persist sessions, messages, processed envelope IDs, and outbox state transactionally in an encrypted local database; keep long-term identity/prekey secrets in platform secure storage. Use stable message IDs and explicit retry states. Add restart/failure-injection tests around each persistence and acknowledgement boundary.

### 2. Simultaneous first messages

An exploratory check with two library clients independently starting a chat at the same time found that trying to decrypt the other party’s `INITIAL` message using the already-created outbound session failed. Both sides have established a session for their own handshake, but that does not make the two independently derived handshake states equivalent.

**Recommendation:** define a deterministic crossed-handshake policy—how to identify, select, or retain sessions when both peers initiate—and cover it with a permanent two-client regression test. Avoid silently assuming that "a session exists for this peer" means every initial envelope belongs to that session.

### 3. Identity verification is not complete in the UI

The client computes and stores a peer fingerprint, but the reviewed UI does not expose a fingerprint verification flow or tell the user when a known identity key changes. A valid prekey signature shows that a key was signed by the identity key supplied with the bundle; it does not establish that the identity belongs to the intended person.

**Recommendation:** surface a QR/fingerprint comparison flow, persist the verified identity, and warn on key changes. Do not describe a locally calculated but unverified fingerprint as verified identity.

### 4. Scope and lifecycle still need product decisions

- The library supports signed-prekey rotation at the API boundary, but the client does not rotate signed EC or last-resort KEM keys. Accounts therefore have no implemented signed-key refresh and grace-period workflow.
- Skipped-key count limits exist, and a four-week cleanup helper exists in the library, but the reviewed receive/persist path does not call that helper. Skipped keys can remain in serialized sessions until evicted by the count limit.
- One-time prekey replenishment runs at app startup rather than continuously. This is documented, but leaves a lifecycle gap if an account consumes its pool during a long-running app session.
- Registration creates accounts as `UNVERIFIED`, but the current client has no account activation, sign-in recovery, or device recovery flow. The identity private key is also the account’s authentication credential.
- The protocol library is post-quantum at initial KEM-assisted session setup, but uses classical X25519/XEdDSA identity authentication and the ordinary Double Ratchet afterwards. PQXDH revision 3 itself warns that its authentication is not quantum-secure. Do not claim active-quantum-resistant authentication or a post-quantum ratchet.
- AES-256-GCM is the selected message-body AEAD. That is an implementation choice, not by itself proof of a protocol-spec violation; document its nonce/message-key assumptions and review them. Avoid implying that using named primitives alone establishes security.

### 5. Portfolio discoverability and test/CI

The workspace project guide currently describes the Frontend as a mock-data prototype that does not call the backend, while the current working tree contains a client API and messaging service. Correct this mismatch before sharing the project. The frontend README also has older setup instructions and dependency versions.

Frontend CI runs its placeholder test twice, does not type-check, and depends on a sibling local package that is not available in a standalone Frontend checkout. The library and backend are separate Git repositories, complicating a one-command clean checkout and combined CI. The Backend workflow deploys on pushes to `main`, so production deployment should be kept separate from normal verification and protected with explicit review and release controls.

**Recommendation:** publish one concise overview with a working architecture diagram, the two-client demo, exact limitations, and reproducible setup instructions. Pin or publish the library dependency in a reproducible way, then make type-checking, focused client tests, library tests, backend tests, and the real HTTP interoperability test required CI checks. Separate deploy from test workflows.

## Simplify or label incomplete behavior

The following items create false expectations or noise for a reviewer:

- The chat screen labels its peer “online” without an implemented presence service. Remove the indicator or label it accurately.
- `AccountStatus.UNVERIFIED` has no activation flow in the current client. Implement the status flow or clearly mark/remove the unused status rather than implying account review exists.
- The legacy `/messages/send`, `/messages/get`, and older key routes remain alongside the current protocol API; some return `501 Not Implemented`. Remove unused routes when safe or clearly identify them as legacy.
- API URL configuration accepts HTTP. Keep that for explicitly local development only and make HTTPS the default for any shared or release build.
- The app has an unused Firebase dependency among its mobile dependencies, along with two theme systems and old/dead UI paths. Remove unused dependencies and components as cleanup, but prioritize message correctness and identity verification first.
- The UI is more polished than its behavior. Avoid investing in more decorative chat features before delivery status, identity verification, recovery, and a reliable two-device demo work.

## Best next steps

1. Fix and test transactional receive persistence and idempotent send retry.
2. Decide and test the crossed-initial-message/session policy.
3. Add a visible identity-verification flow and changed-identity warning.
4. Update the stale project guide; give a fresh clone one clear setup and two-device demo path.
5. Improve CI so the actual client, library, backend, and HTTP interop contract are checked together; separate CI from production deployment.
6. Only then add larger features such as push delivery, contact discovery, or multi-device support.

## CV framing

If accurate for your contribution, a concise project description is:

> Built a React Native end-to-end encrypted messaging prototype with PQXDH session setup, a header-encrypted Double Ratchet, and a Spring Boot/PostgreSQL relay for offline message delivery.

Describe it as a **Signal-inspired, custom protocol prototype**—not “Signal-compatible” or production-audited. In an interview, explain the trust boundary and then discuss how you would make ratchet state, message persistence, retries, and acknowledgement crash-safe.

## Validation performed for this assessment

- Protocol library: **8 Jest suites, 74 tests passed**; TypeScript build passed.
- Frontend: TypeScript type-check and ESLint passed. The existing frontend Jest test is a placeholder and was not treated as meaningful coverage.
- Backend: Maven test suite passed, including the optional TypeScript-client HTTP interoperability test with `SIGNAL_LIB_DIR` set.
- The simultaneous-initiation observation above came from a separate exploratory two-client check; it is **not** yet a permanent automated test.

Passing these checks shows that the exercised paths work in this workspace; it does not validate native secure storage on every platform or establish production security.

# Digital5 UI/UX library

Scope: the Expo SDK 54 / React Native 0.81 messenger. This library synthesizes 50 research assignments and a 10-reviewer reconciliation pass. The candidate ledger is not a list of approved rules. Each decision below states what Digital5 adopts, what depends on runtime or product policy, and what was excluded. Use the design tokens and existing security/messaging behavior unless a separate change is approved.

## Accessibility and layout

- **A1 – Adopt: measure contrast on the rendered state.** Use WCAG 2.2 AA as the web baseline and WCAG2ICT as informative guidance for native software. Normal text, including timestamps, needs 4.5:1; meaningful non-text indicators need 3:1 against adjacent colors, subject to the criterion's exceptions.[19][20][136]
  Composite alpha before measuring and never round a failing ratio up.[141][136]
  Check sent, received, pending and failed states in each theme; don't use the large-text exception for small bold labels. Status must not rely on color alone.[19]
- **A2 – Adopt: measure the hit region, not the icon.** Web AA target size is 24 × 24 CSS px with specified exceptions, including spacing; 44 × 44 CSS px is the separate enhanced AAA criterion.[19][142]
  Digital5 aims for 44 × 44 pt on iOS and 48 × 48 dp on Android, platform design targets, not interchangeable WCAG conformance thresholds.[5][15]
  Test actual hit areas, including clipping by parents and overlap with neighbors. An icon can stay compact.
- **A3 – Adopt: named, reachable actions and useful state announcements.** Give controls a name, role and state; keep switch labels stable and don't force screen-reader focus to move just to announce a status.[19][22][106]
  Give chat actions an alternative to long-press and preserve a visible Close or Cancel in dialogs. Use headings for section navigation. Test with TalkBack/VoiceOver and Switch Access; an `accessible` prop alone does not prove native focus or speech.[22][13][104]
- **A4 – Adopt: allow text to wrap and the page to scroll.** Use platform scaling, flexible bounds, and `useWindowDimensions` where responsive structure actually changes; don't shrink the text just to hold a fixed row.[25][128][129]
  At 320 logical units and large text, check long profile/status text, button rows, bottom controls and QR centering. Test portrait, landscape and wide layouts; newer Android restrictions depend on target SDK and screen size, not just OS version.[84][85][117]
- **A5 – Conditional: keyboard and bidi.** Reproduce any overlap on the pinned Android and iOS builds. Expo's current keyboard guidance is a starting point, not proof that every screen needs the same avoidance mode or a new dependency.[85][134]
  Test the last field and Save/Cancel with the keyboard open and text enlarged. Use logical layout directions for UI chrome, and separately test that mixed-direction display names and handles don't scramble surrounding punctuation.[62][94][95]
  Do not normalize identifiers, adopt a nickname profile, or display a confusable skeleton as part of a layout fix.[113][114]

## Motion, loading and feedback

- **M1 – Adopt: reserve geometry, not the user's time.** The 200 ms indicator delay is a Digital5 choice, not a WCAG or usability threshold. Lock repeat actions and expose busy state immediately where supported; results replace pending UI immediately, with no minimum spinner dwell. Check fast completion, the boundary, slow completion and rejection using fake timers. NN/g's response-time bands and Fluent's preview iOS shimmer advice describe different things; neither specifies this delay.[35][119]
- **M2 – Adopt: short, purposeful motion only.** The 180 ms invite fade signals a newly returned code; it never gates code, Copy, or Share. Leave existing codes and historical timeline notices static. Avoid adding transitions to repeatedly used chat actions. Prefer opacity or small transforms, no layout shift during the effect, and honor Reduce Motion or an unknown setting for optional motion. This is local craft guidance informed by the pinned Emil Expo skill, platform APIs, and Fluent; WCAG 2.3.3 is AAA and is not a claim that a plain opacity fade fails AA.[28][23][118]
  Check the definition and exceptions in the Understanding note.[135]
- **M3 – Conditional: longer waits.** Say what is happening and keep a safe exit when one actually exists; use measured progress only when available. Don't promise cancellation after a transfer can no longer be stopped. A preview shimmer for structured iOS content and decades-old percent-done studies don't establish a rule for brief requests.[119][137][138]
- **M4 – Adopt: actionable errors stay in context.** Say what failed and what to do next, separate the error from body text, and stop showing field errors tied to an abandoned submission. Keep actionable service-wide issues visible. Announce important status without stealing focus or repeating it every tick.[50][75][19]
  On web, use a suitable live region and exercise the actual rendered DOM.[61]

## Messenger interaction and confirmations

- **C1 – Adopt: follow the current intent.** At the latest edge, reveal newly arrived messages; while reading history, keep position and offer a jump to latest. Distinguish an intentional local send from a passive arrival, and test first load, own send, failed send, passive arrival, status-only changes and variable-height photos. Verify inverted-list anchoring on real builds. Don't change unread policy or infer read receipts from a scroll offset. Pinned FlatList guidance is for tuning, not a reason to set fixed row heights on variable-height chat bubbles.[133]
- **C2 – Adopt: use precise delivery wording.** Relay acceptance is not recipient delivery or reading. Keep uncertain delivery distinct from definite failure, and preserve existing retry, identity-check and delivery enforcement. Explain the next available action and label errors as well as styling them.[19][75]
  Conditional: a new unread badge policy, draft persistence, reply-to-photo metadata or recovery of text before a row exists needs separate behavior and privacy review. Slack, Google Messages and Teams are examples, not requirements for D5 shortcuts, fallback routing or persistence.[55][122][125]
- **C3 – Adopt: disclose scope before irreversible actions.** Use specific verbs and an explicit Cancel. Say whether the action affects local history, a code's future use, or another party. Don't claim revocation was newly performed when an idempotent response can't establish prior state. Follow platform conventions for native alerts; for custom web dialogs apply APG keyboard containment, Escape, initial focus and focus return. Prefer safe initial focus where appropriate and don't confuse initial focus with a native default button.[115][105][108]
- **C4 – Conditional: undo only when real.** Common reversible actions need less friction, but don't implement a trash buffer, extend retention or promise remote removal based on Apple's product example.[115][124]
  Reject legacy Win32 Yes/No and default-button conventions as a general mobile rule, and don't require typed confirmation solely because an enterprise product does.[116][108]

## QR, privacy and portability

- **Q1 – Adopt: protect the symbol's quiet zone.** Keep a clear four-module margin on each side; don't cover it with branding, decoration or rounded clipping.[98]
  Google's approximately two image pixels per module is scanner input guidance, not an on-screen CSS size or QR standard requirement.[99]
  Check the densest supported code at the smallest layout and decode on a real camera; center the code within its actual container.
- **Q2 – Adopt: in-context permissions and a recovery path.** Ask when a user initiates the relevant feature, explain why when appropriate, and keep existing alternatives available when denied or blocked.[88][90][132]
  Keep Add Chat manual username entry reachable; a new way to transmit a transfer secret by clipboard or image import is not approved by camera guidance. Browser clipboard behavior differs across engines; keep manual entry available if programmatic paste fails.[131]
- **Q3 – Reject scope creep.** No copied AI data terms, ChatGPT host-card constraints, SMS fallback, unpublished one-handed requirements, passkey rollout, or protocol changes. AI product and research examples may inform a future approved AI surface; HAX and PAIR are guidance, not conformance standards.[39][40][41]
  The latter research is useful for future user controls, not evidence that such a surface belongs in this messenger.[44][46]
  The small 2023 FIDO study is mobile-browser research and is not a native account recovery directive.[101]

## Verification matrix

| Level | Run | What it cannot prove |
| --- | --- | --- |
| Component | TypeScript and lint; full Jest; focused error, speed, accessibility-state and scroll regressions | Native list anchoring, assistive-technology speech, hardware and frame performance |
| Web | Offline RN Web smoke at normal/narrow widths; keyboard entry and focus return; large text/zoom; reduced motion, forced colors and real browser AT where available.[105][111][112] | Native flows or end-to-end capture protection; lab timings do not establish field INP.[60] |
| Native accessibility | Release build on Android and iOS; check contact lookup, chat, profile editing, invite, settings and transfer with platform AT. Use Android manual checks and iOS Inspector/XCUITest per screen/state.[13][102] | Automated audit results alone don't establish usability or conformance.[102] |
| Native performance | Cold-start a release build on a named slow reference device; record model, OS, refresh rate and build; exercise chat scroll/photo load, screen changes and fast/slow feedback. Examine JS and UI performance separately.[139][140][72] | A dev build, one average FPS value or a web screenshot cannot certify native motion feel. |

## Source dispositions

The cited set is intentionally smaller than the candidate ledger. The direct RN Web accessibility route was dropped after a 404. Versioned RN 0.81 docs replace floating docs for runtime claims; the Android rendering redirect is cited at its current destination. The Airbnb snippet and Linear onboarding tips are not implementation authority. The ACM abstracts and Fluent preview are context only, not timing requirements. WhatsApp's localized result was not evidence for QR transfer. Standards, informative guidance, platform rules and product behavior are not pooled into a single threshold.

## Sources

[5] https://developer.apple.com/design/human-interface-guidelines/accessibility
[13] https://developer.android.com/guide/topics/ui/accessibility/testing
[15] https://support.google.com/accessibility/android/answer/7101858
[19] https://www.w3.org/TR/WCAG22
[20] https://www.w3.org/TR/wcag2ict-22
[22] https://reactnative.dev/docs/0.81/accessibility
[23] https://reactnative.dev/docs/0.81/accessibilityinfo
[25] https://reactnative.dev/docs/0.81/usewindowdimensions
[28] https://github.com/emilkowalski/skills/blob/82d613b20ae1ef6e8c1951232d8f8edabf784f95/skills/animate-expo/SKILL.md
[35] https://www.nngroup.com/articles/response-times-3-important-limits
[39] https://developers.openai.com/plugins/concepts/ui-guidelines
[40] https://help.openai.com/en/articles/7730893-data-controls-in-chatgpt
[41] https://www.anthropic.com/news/updates-to-our-consumer-terms
[44] https://www.microsoft.com/en-us/research/publication/guidelines-for-human-ai-interaction
[46] https://pair.withgoogle.com/chapter/feedback-controls
[50] https://design-system.service.gov.uk/components/error-message
[55] https://slack.com/help/articles/226410907-View-all-your-unread-messages
[60] https://web.dev/articles/inp
[61] https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Reference/Attributes/aria-live
[62] https://developer.apple.com/design/human-interface-guidelines/right-to-left
[72] https://developer.apple.com/documentation/xcode/understanding-hitches-in-your-app
[75] https://cloudscape.design/patterns/general/errors/error-messages
[84] https://developer.android.com/about/versions/16/behavior-changes-16
[85] https://expo.dev/changelog/sdk-54
[88] https://developer.apple.com/design/human-interface-guidelines/privacy
[90] https://developer.android.com/training/permissions/requesting
[94] https://www.unicode.org/reports/tr9
[95] https://www.w3.org/TR/string-meta
[98] https://www.qrcode.com/en/howto/code.html
[99] https://developers.google.com/ml-kit/vision/barcode-scanning/android
[101] https://fidoalliance.org/wp-content/uploads/2023/05/FIDO-Alliance-UX-Guidelines-for-Passkey-Creation-and-Sign-ins.pdf
[102] https://developer.apple.com/documentation/accessibility/performing-accessibility-audits-for-your-app
[104] https://support.google.com/accessibility/android/answer/6122836
[105] https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal
[106] https://www.w3.org/WAI/ARIA/apg/patterns/button
[108] https://design.gitlab.com/patterns/destructive-actions
[111] https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/forced-colors
[112] https://developer.chrome.com/docs/devtools/rendering/emulate-css
[113] https://www.rfc-editor.org/rfc/rfc8266.txt
[114] https://www.unicode.org/reports/tr39
[115] https://developer.apple.com/design/human-interface-guidelines/alerts
[116] https://learn.microsoft.com/en-us/windows/win32/uxguide/mess-confirm
[117] https://developer.apple.com/design/human-interface-guidelines/layout
[118] https://fluent2.microsoft.design/motion
[119] https://fluent2.microsoft.design/components/ios/core/shimmer/usage
[122] https://support.google.com/messages/answer/6080324?hl=en
[124] https://support.apple.com/guide/iphone/delete-messages-and-attachments-iph2c9c4bfcb/27/ios/27
[125] https://support.microsoft.com/en-us/accessibility/teams/use-a-screen-reader-to-chat-in-microsoft-teams
[128] https://www.bbc.co.uk/accessibility/forproducts/guides/mobile/content-resizing
[129] https://www.lightningdesignsystem.com/2e1ef8501/p/962e74-localization
[131] https://developer.mozilla.org/en-US/docs/Web/API/Clipboard_API
[132] https://web.dev/articles/permissions-best-practices
[133] https://reactnative.dev/docs/0.81/optimizing-flatlist-configuration
[134] https://docs.expo.dev/guides/keyboard-handling
[135] https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html
[136] https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html
[137] https://dl.acm.org/doi/10.1145/317456.317459
[138] https://dl.acm.org/doi/10.1145/1294211.1294231
[139] https://developer.android.com/topic/performance/issues/render
[140] https://reactnative.dev/docs/0.81/performance
[141] https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html
[142] https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html

# ChấmPro v17 iOS: release gates (not ready for App Store yet)
Source pinned to Android v17 commit 85950af3fdc53be7d024f2bffa3bd78da4e03dd9.
CI compiles an **unsigned** xcarchive. It does NOT sign, export IPA, install on iPhone, connect App Store Connect, deploy WordPress, or change Android.
## Verified/automated
- Byte-for-byte comparison of v17 app-preview/grader.mjs, omr-native.mjs, omr-verified-paper.mjs, auto-scan-policy.mjs, omr.mjs against the generated iOS app.
- Compile iOS device archive on hosted macOS; plugin packaging for native file share + offline QR fallback, third-party license inventory.
- Release branch has no change to Android app-preview or shared production services.
## Blocking release checks
1. Verify vendor jsQR bundled binary provenance and Apache 2.0 notice. Do not submit with inventory marked unverified.
2. Deploy companion WordPress CORS only to a staging environment. Verify exact allowed iOS origin capacitor://localhost, preflight OPTIONS (WordPress must answer OPTIONS), request authentication and status; sync Worker staging ALLOWED_ORIGINS. Never wildcard CORS.
3. Verify WordPress PKCE deep link and direct email registration on iOS, refresh signed license, offline access and D1/R2 account isolation; do not claim success based on compile.
4. Apple StoreKit 2: real product identifiers from App Store Connect, verified server-side transactions, refunds and purchase restoration, no external checkout language. No mock transactions as completed purchases.
5. Implement user-initiated account deletion in iOS and secure server-side fulfillment (shared mrhien.com identity requires user consent for scope); cannot replace with logout or email-only flow.
6. Review data policy and Apple Privacy declarations: student name/marks/photos, retention, deletion, sharing; app privacy manifests/reason APIs; Apple review account.
7. Confirm logo/print sheet ownership, merchant rights, names/trademarks and App Review metadata.
8. Test with real iPhones/iPads: 4 sheet types, camera permission, slow phones, blur/light, disconnected state, Excel/QR, login and sync, compare p50/p95 grading latency and correctness to Android v17.
9. Apple Developer membership + certificate/provisioning/signing + TestFlight. Never commit secrets to GitHub.

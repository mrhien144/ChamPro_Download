# ChấmPro v17 iOS — Release gates
Source pinned to Android v17 commit 85950af3fdc53be7d024f2bffa3bd78da4e03dd9.
This is **unsigned QA**, not an App Store deliverable. GitHub does NOT deploy to production.
## CI checks
- Run synthetic Canvas OMR correctness checks over four original layout geometries, two brightness conditions, and log p50/p95 scan-engine latency for Android reference/iOS-bundled identical sources. This benchmark runs on GitHub macOS with synthetic images; it is NOT a camera or iPhone speed certificate.
- Capacitor 8 iOS device archive compiled on hosted macOS (arm64).
- Exact OMR/scoring source files grader.mjs, omr-native.mjs, omr-verified-paper.mjs, omr.mjs and auto-scan-policy.mjs unchanged from Android v17.
- Native file share and QR fallback bundled, official pinned jsQR, LICENSE/NOTICE inventory verified by SHA256 checks.
- No changes to Android, website, or production WordPress/Worker deployment. The iOS build uses the production ChấmPro icon from web/icons/champro-512.png, replacing legacy CP TEST assets in generated iOS bundles.
## Pending before App Store / payment of Apple fee
1. Staging install and test WordPress CORS companion, verify OPTIONS preflight and capacitor://localhost origin for registration, license exchange and refresh. Test Worker staging origin allowlist and signed device sync D1/R2. Not yet deployed.
2. Staging only: signed in-app deletion-request intake exists but must be deployed, tested and completed by admin; secure server-side deletion/retention of ChấmPro user data remains unfinished. Shared mrhien.com identity requires explicit scope and authentication before any data removal.
3. StoreKit 2 products and server-verified Apple transactions (including restore/revoke/refund), dependent on actual App Store Connect product IDs. No mock purchases.
4. Review privacy manifest and App Store privacy disclosure for students, marks and photos. Rights to logo, sheet design and brand remain to be verified.
5. Test actual iPhone/iPad camera (four forms), speed and accuracy p50/p95 vs Android v17, offline persistence, QR and Excel, login/deep links, sync and share. Build success cannot guarantee equivalent grading speed.
6. Configure Apple Developer Team, app identifier, signing cert/provisioning, generate signed IPA and TestFlight.
Do not submit unsigned xcarchive to App Store or place keys in repo.

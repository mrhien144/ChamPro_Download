# ChamPro privacy erasure v67 + WordPress 1.1.0 (candidate)

Status as of 1 Jan 2027 23:57 Vietnam: **locally tested, NOT deployed**. No production account, photo or payment record was deleted or inspected. The original iOS 66.0 (66001) App Store build and GitHub main release source are unchanged. Existing IAP QA passed; required App Store device screenshots have been delivered and accepted. The only validation error currently shown in ASC is unpublished App Privacy.

## What this candidate changes

- Authenticated WordPress administration of an existing, user-originated account deletion request. The administrator must verify the exact request reference and scope before starting. The normal WordPress account stays intact for SinhPro and unrelated HienSoft services.
- Existing WordPress-to-sync HMAC secret authenticates a separate, scoped server-to-server operation. No secret appears in the package. Entry point is disabled until an additive D1 flag has been deliberately enabled after the exact content deployment has been verified.
- First phase freezes ChamPro entitlement, sync, device sessions and stale D1 writers. Wait at least 20 minutes (existing sync token is 10 minutes and photo-write lease up to 5 minutes), then check active writers. Deletes only exact account-scoped D1 records and R2 prefix, with retries, rechecks and a guard against re-creation by the old platform Worker. Unknown account-associated tables cause refusal, not blind deletion.
- WordPress cleanup targets only verified ChamPro entitlement/trial metadata, known sync keys, device records matching the exact UID, and known slot names. It never calls wp_delete_user or deletes WordPress roles, WooCommerce orders or SinhPro data.
- Financial/legal retention is deliberately separate: if D1 payments exist, content is erased and access removed, identifying display/email fields scrubbed; a restricted account row required by the existing financial FK and purchase records are held for administrator review of legally required retention. Completion is not automatic. User notification is attempted only after the actual worker + WordPress result is verified; failure keeps request pending.
- PHP server still has public privacy, terms, deletion form and iOS /legal and /delete-request routes. The existing wp_option for the draft text is not migrated or overwritten. App Privacy must stay unpublished until verified on the actual server.

## Local QA

Run in this directory:

    python3 bundle.py
    node --check worker-v67-privacy.js
    node tests/qa-existing-v66.mjs
    node tests/privacy-erase.test.mjs
    php tests/privacy-wp.test.php

The PHP mock test was executed using PHP 8.3 WebAssembly because the cloud machine lacks native PHP. Actual WordPress server version and actual production D1 schemas have NOT been verified since building this candidate. SQLite mock regression tests pass older per-exam and per-paper deletion, account isolation, retries and photo CAS. New targeted tests pass HMAC gate, request binding, active lease wait, no cross-account writes, D1 triggers, R2 prefix isolation, repeated call, financial hold, and refusal on unknown account-associated tables; synthetic WordPress test passes nonce, scope and unrelated metadata preservation. Deployment syntax compiled; missing credentials stops without remote mutation.

## Deployment steps, pending authorization and production verification

1. Put candidate files under platform/sync-v67-privacy/ in mrhien144/ChamPro_Download, except github/champro-privacy-v67.yml under .github/workflows/. Use the separate branch qa/champro-privacy-v67 and protected existing environment champro-sync-staging-qa to run **read-only** preflight. Do not use the iOS release workflow. deploy-privacy.py without --deploy performs live **schema and configuration reads only**. It checks exact known v66 content digest (last successful deploy run 51970757422), exact owner-isolated Worker bindings, D1 recovery bookmark, table columns, unknown account tables, no secrets printed, and local mock tests. Existing source or schema drift stops execution. Do not relax these checks to force deployment.
2. Only after the preflight is verified and explicit production change approval is accepted, commit the reviewed candidate to main. Workflow main push passes --deploy: additive privacy tables/triggers only, verified single-module Worker content upload; existing bindings and QA gate preserved. Verify source and enable one feature flag row. This deployment never processes any real deletion. Rollback only if exact candidate and unchanged settings are verified; preserve additive schema as safety.
3. Create WordPress plugin ZIP from folder champro-v60-privacy/, containing wordpress/champro-v60-privacy.php and wordpress/privacy-erasure-admin.php. Overwrite the current 1.0.0 with 1.1.0 on the verified mrhien.com site without resetting existing privacy config. Check active version and real option schema, current device limit/native auth/meta keys, current shared-platform worker bindings and server logs. Do not enable the privacy page or claim actual deletion until verified. API needs the existing CHAMPRO_SYNC_HMAC_SECRET on both server and Worker; do not expose it.
4. Use a dedicated disposable synthetic account created with explicit authorization, not the current Apple review account or real teacher/student data. Verify request reception, admin start locks only ChamPro, user can still sign into unrelated service, completion only after wait and absence of active writers, exact D1/R2 deletion and no other account touched. Use test account only. Check completion notice. Financial hold remains a human retention decision; never delete WooCommerce invoices or assume a tax retention deadline.
5. Once the live workflow is verified, ask teacher to check saved 3 policy fields on WordPress and tick confirmation/publication. Verify /wp-json/champro/v60/legal and /?champro_v60=privacy respond 200 with actual content; in ASC use specific privacy URL and publish accurate privacy disclosures, add iOS v66 and both IAPs to one draft, and only then send for review if all requirements satisfied. StoreKit tests were local, so actual sandbox/TestFlight testing remains a separate check, if a physical device is available.

## Security caveat

The candidate has only been tested with isolated data and stub WordPress, **not live**. Financial retention rules and full production plugin data inventories still need verification. Do not present this package as a completed release or production-ready deletion service. Trigger and D1 table metadata must be verified, and WP integration must be tested. All credentials must remain in host configuration/GitHub protected secrets; never copy them into this package.


QA branch: the workflow is intentionally read-only, triggers only on qa/champro-privacy-v67, and never passes --deploy. A separate reviewed production change is required.

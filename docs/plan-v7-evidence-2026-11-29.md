# Plan v7 verification — 2026-11-29

Supersedes `docs/plan-v7-evidence-2026-11-22.md` as the latest automated checkpoint while explicitly honoring the owner's decision to **skip iOS USDZ Quick Look device verification** for now.

## Resolved automated & in-app evidence (`berrystudio-v121`)

| Area | Result | Evidence |
| --- | --- | --- |
| Root static quality (`oxlint js`) | Passed | Zero errors across all `js/` modules. |
| Root unit & contract suite (`npm test`) | Passed | Covers 5 reviewed families (`woven-a-line-skirt`, `woven-basic-bodice`, `woven-basic-dress`, `woven-basic-trousers`, `woven-basic-shirt` across 44 catalog mannequins / 264 shirt variants), P7-05 revision-bound maker/sample approval expiry (`test/plan-v7-remaining-parts.test.js`, `test/shirt-program-and-manifest.test.js`), P7-07 bounded `lengthenHem` / `widenSeam` geometry commands, grounded brief trade-offs, P7-08/P7-09 concept-vs-draft gap flagging, Plan 7 §5 scorecard, `P7-01` `berrystudio.release-manifest.v1`, plus 1:1 EN/AR i18n parity. |
| P7-03 / P7-04 / WP-43 Collared Woven Shirt (`woven-basic-shirt`) | Implemented & tested | `js/shirt-configurator.js`, `js/pattern-program.js`, `js/construction-acceptance.js`, `js/construction-packet.js`, and `js/design-brief.js` draft front/back bodices, long/short sleeves, collar stand, and two-piece collar leaf with `<= 1e-6 mm` declared shoulder/side/collar-stand parity across all 44 mannequins. |
| P7-06 Cloth Lab GPU Fit Maps & Runway Poses | Implemented & tested | `cloth-lab/src/cloth/ClothMesh.jsx`, `Scene.jsx`, `App.jsx`, `AvatarPanel.jsx`, and `collisionRig.js` add live zero-rebuild GPU Strain %, Contact Pressure, X-Ray Fit overlays, 360° Turntable, and `editorial` / `showcase` / `arms_up` poses. |
| P7-05 maker & sewn-sample lifecycle | Implemented & tested | `js/maker-sample-review.js` + `js/construction-evidence-record.js` bind verdicts to exact `(revision, geometryFingerprint)` and expire them automatically on any geometry or brief mutation; default unapproved projects remain capped at `geometry-checked` with `productionEligible: false`. |
| P7-07 bounded geometry edits & grounded advice | Implemented & tested | `js/project-revisions.js` & `js/project-review.js` support preview/accept/undo `lengthenHem` & `widenSeam` obeying piece locks; `js/design-brief.js` exposes `getGroundedBriefGuidance()` citing `docs/pattern-program-contract.md` and `js/construction-packet.js`. |
| P7-08 / P7-09 concept-vs-draft comparison | Implemented & tested | `js/concept-draft-compare.js` & `js/image-studio-panel.js` surface modeled features vs visual cues absent from the 2D draft alongside back-view/scale caveats. |
| Plan 7 §5 Quality Scorecard & P7-10 / P7-01 templates | Implemented & tested | `js/quality-scorecard.js` and `js/release-manifest.js` export live per-family metrics, `berrystudio.pilot-session.v1` templates, and `berrystudio.release-manifest.v1` from the Export scorecard modal. |
| Cloth Lab & Playwright E2E | Passed | `cd cloth-lab && npm test && npm run lint` passed (`51` files / `1,013` tests); CI Playwright smoke suite passed `72/72`. |

## Skipped / external non-automated gates

| Area | Status | Notes |
| --- | --- | --- |
| Physical iOS Quick Look / USDZ | **Skipped by request** | Deferred per user instruction (`skip USDZ for now`). |
| P7-10 human designer & maker cohort (`8–12`) | External fieldwork | Protocol & session templates live in `evaluation/p7-10/` and the in-app Scorecard modal. |
| Physical maker & sewn-sample fieldwork | External shop sign-off | In-app workflow (`openConstructionEvidenceModal`) is ready to record real pseudonymous verdicts once physical samples are sewn. |
| P7-11 subscription & billing | Deferred by Plan 7 | Remains last after P7-10 pilot evidence. |

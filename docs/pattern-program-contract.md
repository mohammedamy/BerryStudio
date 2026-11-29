# Plan 7 — typed pattern-program engine

This release implements bounded, reviewable declarative pattern-program families across six starter blocks:

1. `woven-a-line-skirt` (`skirt-front`, `skirt-back`, `waistband`)
2. `woven-basic-bodice` (`bodice-front`, `bodice-back`, optional `darts: 'none' | 'waist'`)
3. `woven-basic-dress` (`bodice-front`, `bodice-back`, `skirt-front`, `skirt-back`)
4. `woven-basic-trousers` (`trouser-front`, `trouser-back`, `waistband`)
5. `woven-basic-shirt` (`bodice-front`, `bodice-back`, `sleeve`, `collar-stand`, `collar`)
6. `woven-modest-abaya` (`bodice-front`, `bodice-back`, `sleeve`, `cuff`)

None of these families constitute a general program language, physical fit approval, or construction approval.

The program engine accepts only `defineVariable`, `placePoint`, `lineBetween`, `promotePiece`, `setPieceRole`, `setPieceConstruction`, `addDart`, and `addCurve` operations. Its validator rejects unknown fields, duplicate names, unknown or mistyped references, malformed formulas, executable text, invalid loops, degenerate darts, non-adjacent curve edges, and unsupported roles before output. Formulas are limited to numbers, named measurements/variables, arithmetic, and parentheses.

A complete saved Design brief must declare the supported garment family, woven fabric, supported length (where applicable), and required measurements (`waist`/`hips` for skirt; `chest`/`waist` for bodice or shirt; `chest`/`hips` for abaya; `chest`/`waist`/`hips` for dress; `waist`/`hips`/`inseam` for trousers). The engine derives typed pieces, renders an indicative technical flat, runs `PatternValidator`, opens the normal new-project review, and stores the typed operations, configuration, inputs, provenance, and validation with the accepted project without mutating the source project.

## Explicit boundaries and release honesty

- Short / regular / long skirt & dress lengths map to fixed 45 / 60 / 85 cm skirt spans; shirt & abaya body lengths map to calibrated garment spans (`56 / 64 / 74 cm` and `125 / 138 / 150 cm`); trouser short / regular / long lengths scale from `inseam` (`inseam * 0.78`, `inseam`, `inseam + 6`).
- Hip/seat shaping, crotch rise ease, armhole sleeve-cap ease, shoulder/waist/cuff joins, closures, waistband attachment, and grading fit still require maker review and sewn-sample verification before cutting or production.
- Bounding-shelf fabric yardage estimates in `construction-packet.js` (`estimateFabricAndNotions`) are indicative geometric estimates for 150 cm fabric width and exclude directional nap, stripe/plaid matching, and fabric shrinkage testing.
- Unsaved brief text disables the program action; the saved brief, configurator selection, and operations travel together into the new project. Acceptance rechecks account access.
- Measurement names cannot be redefined as program variables. Point references must identify points rather than variables or lines; extra top-level fields are rejected. No provider-generated JavaScript or image-to-pattern construction execution is permitted.

# Chess pairing engine decision record

| Field | Value |
| --- | --- |
| Date | 2026-12-09 |
| Product | TourneyCraft / PBEL Chess Manager |
| Ruleset | FIDE Swiss System, Dutch System (C.04.3), effective 1 February 2026 |
| Ruleset label stored on tournaments | `FIDE-Dutch-C.04.3-2026` |
| Status | In-house TypeScript Dutch engine; **not FIDE-certified**; **not** JA/`bbpPairings` bit-for-bit |
| License | No GPL engines (`bbpPairings` not vendored) |

## Decision

1. **Do not vendor `bbpPairings`.** It is GPL. Owner declined shipping GPL inside TourneyCraft.
2. **Extend `lib/chess/dutch.ts`** toward fuller C.04.3:
   - Article 1.1 / 1.2 — TPN assigned at starting-list lock; rank by score then ascending TPN
   - Article 1.7 / 5.2 — absolute / strong / mild colour preference + allocation (incl. 5.2.5 initial-colour)
   - Article 1.8 / C3 — topscorers on final round; hard absolute-preference restriction for non-topscorers
   - Articles 3–4 — S1/S2 candidate search with transpositions and resident exchanges (capped for club sizes)
   - C1–C5 absolute / PAB criteria; C6–C21 quality ranking of imperfect candidates; float history (1.4)
3. **Do not advertise FIDE approval** until formal certification is obtained.

## Validation gate (before a live event)

- [x] Engine passes unit tests (`lib/chess/dutch.test.ts`)
- [x] No rematches when a legal alternative exists (C1)
- [x] Colour history / preference (1.7 + 5.2 including last-two-same absolute)
- [x] TPN + initial-colour (5.1 / 5.2.5)
- [x] Bye goes to lowest eligible score; no repeat PAB (C2 / C5)
- [x] Late entries and withdrawals respected (`chessPlayerStatus`)
- [x] Chief arbiter can review draft pairings before publish
- [x] Manual overrides require a reason and are audited

Still not claimed: FIDE certification or bit-for-bit parity with `bbpPairings`.

## License note

If the owner later accepts GPL for `bbpPairings`, replace the core of `dutch.ts` with an adapter that shells out to or embeds that engine, keeping the same input/output contract so UI and Firestore stay unchanged.

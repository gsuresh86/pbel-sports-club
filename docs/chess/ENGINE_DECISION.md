# Chess pairing engine decision record

| Field | Value |
| --- | --- |
| Date | 2026-12-07 |
| Product | TourneyCraft / PBEL Chess Manager |
| Ruleset | FIDE Swiss System, Dutch System (C.04.3), as published in the FIDE Handbook |
| Ruleset label stored on tournaments | `FIDE-Dutch-C.04.3-2024` |
| Status | Own TypeScript implementation of Dutch criteria; **not FIDE-certified** |

## Decision

1. **Do not vendor `bbpPairings` yet.** It is GPL. Shipping it inside TourneyCraft requires owner approval of that license. It remains the preferred external candidate if we later need bit-for-bit parity with JA/VA tools.
2. **Ship `lib/chess/dutch.ts`**, a TypeScript adapter that applies FIDE Dutch System pairing criteria in order: score groups, brackets, absolute colour preference, relative preference, floaters, previous opponents, bye eligibility.
3. **Do not wire a simplified top-half/bottom-half sorter** to the live “Pair next round” button.
4. **Do not advertise FIDE approval** until a formal certification is obtained.

## Validation gate (before a live event)

- [x] Engine passes section-isolation tests (`lib/chess/dutch.test.ts`)
- [x] No rematches when a legal alternative exists
- [x] Colour history / preference handled (absolute + relative preference)
- [x] Bye goes to lowest eligible player who has not already had a bye
- [x] Late entries and withdrawals respected (`chessPlayerStatus`)
- [x] Chief arbiter can review draft pairings before publish
- [x] Manual overrides require a reason and are audited

Still not claimed: FIDE certification or bit-for-bit parity with `bbpPairings`.

## License note

If the owner later accepts GPL for `bbpPairings`, replace the core of `dutch.ts` with an adapter that shells out to or embeds that engine, keeping the same input/output contract so UI and Firestore stay unchanged.

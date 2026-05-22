# TODO

## Spec Reviews

### `pi-log-analyst-spec.md` — amendments required

Identified in [progressive-escalation-structure.md](./progressive-escalation-structure.md) §7.4 and §7.7.

- [x] **§4.2 parser entry types:** add handling for `custom` entries with `customType === "concern-state"`; surface as `concernPhases: Record<string, { phase: string; since: string }>` in `SessionContext`
- [x] **§4 ingestion:** add a manifest reader (alongside the session parser) to load `~/.pi/agent/concerns/manifest.json` before analysis runs
- [x] **§10 recommendation engine:** consult `concernPhases` (from session) and `escalationHistory` / `signalRecurrenceCounts` (from manifest) when grading recommendations — contextualise `autonomyGrade` against the concern's current phase rather than always defaulting to the lowest grade
- [x] **§6.4 harness recommendations action:** update `lastReviewedSessionId` and `signalRecurrenceCounts` in the manifest after writing recommendations

### `minimal-harness-principles.md` — MHP review

- [x] Review whether the principles as written fully anticipate the two-axis structure (GAFA for awareness, GAFI for implementation) being applied simultaneously to the same concern — the progressive-escalation-structure guidance treats them as parallel tracks on the same concern, but the MHP states them sequentially; confirm this is the intended reading
- [x] Consider whether the principles should explicitly reference the concern manifest / cross-session recurrence tracking as the evidential basis for escalation decisions (currently FUP-9 only mentions logging and analysis tools in general terms)
- [x] Consider whether de-escalation (stepping back from `controlling` to `encouraging` when a signal stops recurring) should be explicitly addressed — it is implied by FUP-8 (harness revisited as models improve) but not stated

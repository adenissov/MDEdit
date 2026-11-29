# MDEdit metrics: the first data point

These figures were measured on 2026-11-29 with `node 8-metrics/transcript-metrics.mjs <transcript folder>`.
The input is all 66 local Claude Code transcripts of the project: the coordinating session and every
agent. The figures cover the time from the first requirements prompt to the commit they were taken at.

**How to read them**
- **Active h:** wall-clock time in which at least one session or agent was working. A pause over 20
  minutes counts as idle. Agents that ran in parallel count once, so this is *not* agent-hours.
- **Owner prompt h:** the same measure over the owner's typed prompts, with pauses over 30 minutes
  idle. It is a **lower bound** on the owner's time. Reading reports, testing by hand and thinking
  away from the keyboard are not in it. `HUMAN-HOURS.csv` collects those from now on.
- **Est. API cost:** an **estimate** at API list prices (Opus 5.5: $4 in, $20 out, $0.20 cache read per
  million tokens; Fable 5.2: $8, $40, $0.20; cache writes at 1.25× or 2× the input price). It is not
  what the project cost: the work ran on a subscription.

| Phase (ends at commit) | Calendar h | Active h | Owner prompts | Owner prompt h | Output Mtok | Cache-read Mtok | Est. API cost |
|---|---|---|---|---|---|---|---|
| Requirements v0.4 (`c36d5e2`) | 1.2 | 1.2 | 20 | 1.2 | 0.1 | 2.8 | $4 |
| Architecture contest (`ff721d0`) | 6.5 | 1.5 | 4 | 0.1 | 0.9 | 53.8 | $75 |
| Test contest (`42f0468`) | 15.4 | 2.1 | 9 | 0.2 | 0.8 | 68.8 | $45 |
| Build preparation and measurement prototype (`a6c1a34`) | 3.3 | 3.2 | 0 | 0.0 | 0.9 | 137.0 | $54 |
| Core contest and merge (`abeae5a`) | 30.0 | 4.2 | 9 | 0.2 | 1.3 | 324.2 | $140 |
| M4: first working app (`ae45e66`) | 3.1 | 3.1 | 2 | 0.0 | 0.4 | 102.1 | $32 |
| M5–M10: release candidate 1 (`e7b52a4`) | 23.5 | 21.4 | 29 | 3.1 | 3.1 | 1,188.0 | $360 |
| Reviews, fixes, change batches M11–M16, to rc.11 and the public repo | 347.7 | 32.1 | 132 | 10.6 | 3.4 | 997.9 | $377 |
| **Total** | **430.6** | **68.9** | **205** | **15.5** | **10.6** | **2,874.7** | **about $1,090** |

By model: Opus 5.5 produced 8.9 Mtok of output (about $920 estimated), Fable 5.2 produced 1.7 Mtok
(about $165), and a few Sonnet 5.5 calls cost almost nothing.

**Milestones**
- Requirements to the first working app (M4: both views, the view switch, save, checked end to end):
  about **15 h active** over 2.5 calendar days.
- Requirements to release candidate 1: about **37 h active** over 3.5 calendar days.
- Calendar time is longer than active time because of nights, and one 24.5-hour stop when both
  coders hit the 5-hour usage limit at the same moment.

**Owner time against agent time:** the owner's typed prompts account for at least 15.5 h, against
68.9 h of active time. About 70 % of that owner time came after release candidate 1, in field use,
change requests and acceptance. That matches gap G1 in `GAPS.md`: the human work moved to
specification and acceptance.

**Tests before and after the code**
- Before: 408 contract cases (326 visible, 82 hidden) and 17 property tests.
- After: 52 more contract cases, 242 Rust unit tests, 283 UI unit tests, and about 1,160 end-to-end checks.
- Sources: `../5-contest/JUDGEMENT.md`, `../6-milestones/M12-REPORT.md`, and the reports' suite results.

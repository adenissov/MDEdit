Typing latency, Event Timing p95 per run (ms), 3 runs; verdict on the median: < 40 pass, 40–49 marginal, >= 50 miss; "not robust" when single runs fall in different classes.

| Document | View | p95 per run | median | range | p50 median | max of max | verdict |
|---|---|---|---|---|---|---|---|
| prose-500k.md | formatted | 48, 48, 48 | 48 | 48–48 | 32 | 64 | marginal |
| prose-500k.md | raw | 48, 48, 32 | 48 | 32–48 | 32 | 48 | marginal (not robust: marginal / pass) |
| tables-lists-500k.md | formatted | 48, 48, 48 | 48 | 48–48 | 32 | 72 | marginal |
| tables-lists-500k.md | raw | 48, 48, 48 | 48 | 48–48 | 32 | 64 | marginal |
| one-paragraph-500k.md | formatted | 136, 152, 144 | 144 | 136–152 | 88 | 160 | miss |
| one-paragraph-500k.md | raw | 64, 64, 32 | 64 | 32–64 | 48 | 72 | miss (not robust: miss / pass) |
| prose-2m.md | formatted | 104, 112, 112 | 112 | 104–112 | 80 | 136 | miss |
| prose-2m.md | raw | 48, 48, 48 | 48 | 48–48 | 40 | 64 | marginal |

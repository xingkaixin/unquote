# Performance Benchmarks

Run the release gate with:

```sh
pnpm benchmark
```

The command deterministically regenerates every default fixture, force-builds
the app, runs the benchmark in headless Chrome, writes
`benchmark/results/latest.json`, and exits with a non-zero status when a budget
is exceeded or a required measurement path fails. It does not depend on
workstation-only input.

Runs with fixture path arguments are partial reports and default to the ignored
`.turbo/unquote-benchmark/selected.json` instead of replacing the tracked full
baseline. This includes `pnpm benchmark:agent`. `UNQUOTE_BENCH_OUTPUT` always
overrides either default when a specific report path is required.

Set `UNQUOTE_BENCH_CHROME` to use a Chrome executable outside the default macOS
and Linux locations. Runner-specific budgets can be supplied with
`UNQUOTE_BENCH_FIRST_RECORD_BUDGET_MS`, `UNQUOTE_BENCH_COMPLETE_BUDGET_MS`,
`UNQUOTE_BENCH_SEARCH_BUDGET_MS`,
`UNQUOTE_BENCH_EXPAND_PATH_BUDGET_MS`, `UNQUOTE_BENCH_EXPAND_ALL_BUDGET_MS`,
`UNQUOTE_BENCH_DOM_NODES_BUDGET`, `UNQUOTE_BENCH_HEAP_BUDGET_MB`,
`UNQUOTE_BENCH_AGENT_READY_BUDGET_MS`, and
`UNQUOTE_BENCH_AGENT_TOOL_BUDGET_MS`, and
`UNQUOTE_BENCH_AGENT_TRAJECTORY_BUDGET_MS`,
`UNQUOTE_BENCH_AGENT_TRAJECTORY_READY_BUDGET_MS`,
`UNQUOTE_BENCH_AGENT_TRAJECTORY_ITEM_SELECTION_BUDGET_MS`, and
`UNQUOTE_BENCH_AGENT_TRAJECTORY_DOM_NODES_BUDGET`.

## CI Gate

Pull requests that can affect parser or rendering performance run the Benchmark
workflow on GitHub's Ubuntu runner. Budget overruns fail the job. The JSON
report is retained as the `benchmark-results` artifact for 14 days.

The workflow runs the same `pnpm benchmark` command as a clean local checkout.
That command regenerates the synthetic Agent session and the case 2/case 4
fixtures before each run. CI writes its report outside the checkout so it cannot
replace the tracked local baseline.

Latency budgets gate on the median (p50) of three samples so a single slow run
on a shared runner does not trip the check. p95 remains in the report for
diagnostics. Override a pathological runner with the `UNQUOTE_BENCH_*_BUDGET_*`
environment variables above.

The GitHub `ubuntu-latest` job keeps the local release defaults except for
Trajectory readiness, which uses 130 ms. Four runs measured Trajectory p50
values of 83.4–116.8 ms on the shared runner, while the same commit measured
50.5 ms locally. The runner-specific limit retains the stricter 100 ms local
gate while leaving about 11% above the slowest observed shared-runner median.
Agent session readiness used a 700 ms runner limit while the Agent view waited
for React's 300 ms Suspense retry throttle. Without that wait the shared runner
measured 116.8 ms and 196.2 ms p50 for the two Agent fixtures, so the job uses
the 600 ms default.

Generate ignored local JSONL fixtures with:

```sh
pnpm benchmark:fixtures
pnpm benchmark:case4-fixture
pnpm benchmark:case4-fixture -- --rows=100000 --out=case4-100K-rows.jsonl --force
```

`benchmark:fixtures` always replaces the default ignored files from fixed
inputs. The Agent fixture uses a fixed seed and synthetic identifiers, paths,
messages, tool calls, results, and token counts; it contains no captured user or
rollout data.

## Release Budgets

| Metric | Budget |
|---|---:|
| First record visible p50 | 1500 ms |
| Complete UI parse p50 | 3000 ms |
| Search ready p50 | 3000 ms |
| Expand Path ready p50 | 400 ms |
| Expand All ready p50 | 800 ms |
| Agent session ready p50 | 600 ms |
| Agent tool expand ready p50 | 150 ms |
| Agent trajectory build p50 | 50 ms |
| Agent trajectory ready p50 | 100 ms |
| Agent trajectory item selection ready p50 | 60 ms |
| Agent trajectory DOM nodes max | 1400 |
| DOM nodes max | 3000 |
| JS heap used max | 256 MB |

## UI bundle budgets

`pnpm check` builds the Web and Chrome-extension surfaces, then runs
`pnpm check:ui-bundle-budget`. The gate measures three independent costs for
each surface:

- initial JavaScript is the entry and every static module preload referenced by
  the built HTML;
- total UI JavaScript includes every synchronous and on-demand UI chunk, but
  excludes parser/search workers and the separately budgeted extension
  background;
- initial CSS includes the stylesheets referenced by that surface's built HTML.

Static Web pages (localized changelogs) are measured separately because their
styles are not downloaded with the application entry. Each static page has a
10,000 byte / 3,000 byte gzip CSS budget. Localized homepages (`/zh-CN/`,
`/ja/`) and interactive topic landing pages (`/jsonl-viewer/`,
`/json-unescape/`, `/agent-log-viewer/`, `/sse-viewer/`, and their `/zh-CN/`
counterparts) share the application entry assets and are gated against the Web
initial JavaScript and CSS budgets.

The current Web build measures about 261 KiB / 87 KiB gzip for initial JS and
648 KiB / 211 KiB gzip for all UI JS. The extension carries a small options-page
wrapper and measures about 248 KiB / 81 KiB gzip initially and 630 KiB / 203
KiB gzip in total. Record export formatting and download logic is loaded on
demand when a copy or export action runs. The ceilings preserve growth headroom
without permitting the previous 706 KiB initial payload to return. Chunk layout
is deliberately not budgeted because bundler releases may regroup the same
modules without changing the amount of JavaScript loaded by either surface.

| Metric per surface | Budget |
|---|---:|
| Initial JavaScript | 630,000 bytes |
| Initial JavaScript gzip | 205,000 bytes |
| Total UI JavaScript | 870,000 bytes |
| Total UI JavaScript gzip | 285,000 bytes |
| Initial CSS | 45,000 bytes |
| Initial CSS gzip | 9,800 bytes |

## Baseline

Captured at `2026-12-29T03:19:48.633Z` with Node v24.24.0, macOS arm64, 10 CPU
cores, 32 GB memory, 3 samples, and 1 warmup per fixture.

| Fixture | Records | Core p95 | First record p95 | Complete p95 | Search p50 | Build p50 | Trajectory ready p50 | Item selection p50 | Trajectory DOM max | DOM max | Heap max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `benchmark/case1-agent-session.jsonl` | 433 | 10.41 ms | 86.4 ms | 147.7 ms | 66 ms | 1.4 ms | 49.8 ms | 49.5 ms | 450 | 641 | 5.31 MB |
| `benchmark/case1-agent-session-5K.jsonl` | 5005 | 10.97 ms | 296.8 ms | 349.9 ms | 66.5 ms | 5.3 ms | 83.5 ms | 49.8 ms | 287 | 641 | 11.34 MB |
| `benchmark/case2-1MB.jsonl` | 1610 | 18.26 ms | 120.1 ms | 153.4 ms | 66.8 ms | — | — | — | — | 851 | 5.11 MB |
| `benchmark/case2-5MB.jsonl` | 7956 | 81.46 ms | 279.4 ms | 297.3 ms | 83 ms | — | — | — | — | 851 | 9.48 MB |
| `benchmark/case2-10MB.jsonl` | 15765 | 183.63 ms | 211.6 ms | 260.4 ms | 149.2 ms | — | — | — | — | 851 | 14.97 MB |
| `benchmark/case4-5K-rows.jsonl` | 5000 | 39.96 ms | 193.3 ms | 351 ms | 84.8 ms | — | — | — | — | 785 | 7.65 MB |

Both `pnpm benchmark` and `pnpm benchmark:agent` require the two synthetic
Agent fixtures. The first contains 48 turns and 433 records in 1.13 MB; the
second contains 556 turns and 5,005 records in 1.12 MB. Together they exercise
streamed parsing and both virtualized Agent panes at ordinary and high session
volume. This capture measured Agent session readiness at 101.5 ms and 129 ms
p50, tool expansion at 40.2 ms and 39.2 ms p50, and trajectory projection at
1.4 ms and 5.3 ms p50, respectively.

The three Agent-only trajectory metrics have the following sorted samples
`[min, p50, max]`; with three samples, p50 is the middle sample and p95 is the
same as max. Times are milliseconds.

| Fixture | Metric | Sorted samples | Average | p50 | Max |
|---|---|---:|---:|---:|---:|
| `case1-agent-session` | Trajectory ready | [49.7, 49.8, 50.3] | 49.93 | 49.8 | 50.3 |
| `case1-agent-session` | Item selection ready | [49.1, 49.5, 49.8] | 49.47 | 49.5 | 49.8 |
| `case1-agent-session` | Trajectory DOM nodes | [450, 450, 450] | 450 | 450 | 450 |
| `case1-agent-session-5K` | Trajectory ready | [66.5, 83.5, 100.7] | 83.57 | 83.5 | 100.7 |
| `case1-agent-session-5K` | Item selection ready | [49.2, 49.8, 50.7] | 49.9 | 49.8 | 50.7 |
| `case1-agent-session-5K` | Trajectory DOM nodes | [287, 287, 287] | 287 | 287 | 287 |

`core p95` measures `@unquote/core` forced JSONL parsing. `first record p95`
measures the time from dropping a local JSONL file to `record-1` becoming
visible; an Agent session fixture may instead first show the Agent view.
`complete p95` measures the time until the UI stats show all expected
records. `searchReadyMs` measures the header search interaction for the
benchmark query `nested`; generated case 2 and case 4 fixtures contain that term
in every Record, so the gate exercises the high-result-count path rather than a
no-result fast path. `expandPathReadyMs` measures one visible stringified
JSON toggle in the first record that exposes one. `expandAllReadyMs` covers the
displayed record only, so values recorded before the three-column redesign are
not comparable. `agentSessionReadyMs` waits for the Agent shell and session
metrics to become usable. `agentToolReadyMs` expands a tool card and waits for
its details. The benchmark requires both metrics for fixtures declared as
`agent-session`; a schema drift that falls back to the JSON view fails the run
instead of recording a misleading fast sample.

`agentTrajectoryReadyMs` starts immediately before clicking the Trajectory tab,
after the tool measurement. It waits for the shell's `trajectory` output view,
`data-trajectory-ready`, an overview bucket count above zero, and an item whose
rectangle has positive size and intersects its ledger list rectangle, then waits
two animation frames. It reads the overview's aggregate bucket-count attribute;
it does not inspect individual chart buckets. `agentTrajectoryItemSelectionReadyMs`
starts immediately before clicking that mounted item. It completes only when the
same button has `aria-current="true"` and the detail root's
`data-trajectory-detail-item-token` equals that button's
`data-trajectory-item-token`, followed by two animation frames. Both attributes
carry the presentation item's safe ordinal token, not an original item id.

At Trajectory mount, `agentTrajectoryDomNodes` is exactly
`1 + trajectoryRoot.querySelectorAll('*').length`. The runner samples the full
page DOM at the same point and includes that sample in the existing global
`domNodes` maximum. A missing visible item, timeout, or identity mismatch fails
the measurement path rather than producing zero or silently skipping it. These
three values are required and budgeted only for `agent-session` fixtures; plain
JSON and JSONL fixtures neither require nor report them.

The millisecond defaults preserve the existing approximately 2.18× regression
headroom, rounding up to the next 10: the slowest values in the 2026-08-15 full
report yield `ceil10(34.3 × 2.18) = 80 ms` for Trajectory ready and
`ceil10(25 × 2.18) = 60 ms` for item selection. The ready budget remains at its
established 100 ms rather than tightening after one successful capture. The DOM
node budget is structural rather than statistical: the overview renders at most
`trajectoryOverviewSpanLimit` (1,000) per-event spans before falling back to
aggregated buckets, and the non-chart shell measures about 250 nodes, so the
budget is `ceil50((1000 + 250) × 1.1) = 1400` nodes. The defaults are therefore
100 ms, 60 ms, and 1400 nodes. The corresponding environment overrides are
`UNQUOTE_BENCH_AGENT_TRAJECTORY_READY_BUDGET_MS`,
`UNQUOTE_BENCH_AGENT_TRAJECTORY_ITEM_SELECTION_BUDGET_MS`, and
`UNQUOTE_BENCH_AGENT_TRAJECTORY_DOM_NODES_BUDGET`.

Agent fixtures also report `agentTrajectoryBuildMs` from exactly one
`unquote:agentTrajectory:build` PerformanceMeasure. The entry covers only the
pure trajectory projection created when the Trajectory view first requests the
memoized model; parsing, Agent-view rendering, and Trajectory DOM readiness are
outside its duration. Missing, duplicate, or invalid entries are recorded under
`measurementFailures.agentTrajectoryBuildMs` instead of being treated as zero.
The benchmark requires one valid sample per run and gates each Agent fixture's
p50 at 50 ms; `UNQUOTE_BENCH_AGENT_TRAJECTORY_BUDGET_MS` provides the usual
runner-specific override.

The 50 ms limit comes from three successful `ubuntu-latest` reports for the
same head SHA `b324219837d20e2358d9db9ba91051b96c8cbbb0`, each with three
samples and no measurement or budget failures:

| Workflow run | 5K p50 | 5K max |
|---|---:|---:|
| `31899249716` | 21.8 ms | 26.5 ms |
| `31899354974` | 19.1 ms | 19.3 ms |
| `31899454700` | 18.8 ms | 37.1 ms |

The slowest p50 was 21.8 ms, the cross-run p50 spread was 3.0 ms, and the
slowest individual sample was 37.1 ms. `37.1 + 3.0 = 40.1 ms`; the next 10 ms
boundary is 50 ms. That leaves 28.2 ms above the slowest p50 and 12.9 ms above
the slowest individual sample, while remaining below the 600 ms stop limit.

Chrome Performance recordings include `unquote:*` user timing entries for the
main hot paths: `parse:first-batch`, `parse:complete`, `search:request`,
`search:memory`, `search:file`, `recordRows:build`, `expand:all:collect`, and
`expand:path`, plus `agentTrajectory:build` for Agent fixtures. `search:request`
spans dispatch to a terminal worker response,
while `search:memory` and `search:file` isolate the two execution paths. Use
these entries with Chrome DevTools Performance traces to confirm whether search, tree row
construction, or expanded-path state is the active bottleneck before optimizing.

`case4-5K-rows` is the high-record-count release fixture. It uses the same
release budgets as the smaller fixtures: first record p50 under 1500 ms,
complete and search p50 under 3000 ms, Expand Path p50 under 400 ms, Expand All
p50 under 800 ms, DOM nodes under 3000, and JS heap under 256 MB. Agent fixtures
add session-ready p50 under 600 ms, tool-expand p50 under 150 ms, and trajectory
projection p50 under 50 ms, Trajectory ready p50 under 100 ms, item selection
ready p50 under 60 ms, and Trajectory DOM nodes under 1400. Use
`benchmark:case4-fixture -- --rows=100000` for local 100k-row stress runs; the
100k fixture is intentionally generated locally instead of committed.


## Copy and export payload limits

Copy resolves batches of up to 64 records and stops at 20,000,000 UTF-8 output
bytes or 5,000 records. Multi-record reads are capped at 256 KiB of source bytes
and halve the batch on overflow; a single record may use up to 20,000,000 source
bytes before parsing. Already full records, including browse-cache hits, are reused.
Copy serialization yields to a browser task after an 8 ms slice and checks
cancellation before continuing. A single record is still serialized synchronously. Without Blob streaming, the whole file must fit this read budget.

Export retains serialized parts until the Blob download is created, so it is
capped at 64 MiB of UTF-8 output, including formatting and separators. This leaves
room within the 256 MiB heap budget for UTF-16 strings, Blob construction, and the
current record. Serialization stops at the remaining output budget. Oversized
exports fail without downloading a partial file; users can filter fewer records.
This output cap is not a bound on the AST size of an individual source record.

Full-record hydration and streaming export share one worker per local-file access.
Export awaits parsing and consumption of each record before requesting the next.
Without a worker, the same 512 KiB main-thread input budget applies. Overlapping parse
batches queue in request order; queued cancellation and disposal reject without
starting another worker. The 15-second parse timeout begins when a batch starts,
and the idle worker is released after 30 seconds.


Browse-time Full Records use FIFO eviction at 500 records or 32 MiB of estimated
retained data, reserving most of the 256 MiB heap budget for parsing and views.
The estimate includes UTF-16 strings, raw stringified JSON, truncated lossless
values, and object/property overhead; it is not an engine heap measurement.
One oversized record remains available for display until another record is loaded,
so browsing does not repeatedly hydrate a record that can never enter the cache.

## Local analysis workspaces

Comparison, record tables, field profiles, problem excerpt export and turn report export are loaded on demand. The combined total UI budget is 870,000 bytes / 285,000 bytes gzip. The combined extension measurement is approximately 630 KiB / 203 KiB gzip.

Comparison accepts up to 512 KiB per input, visits at most 50,000 nodes and caps changes at 5,000. It yields every 250 nodes and displays 50 differences per page. Value previews retain at most 1,000 UTF-16 code units plus omission markers, preserve Unicode code points, and label omitted content. Changed scalar previews show context around the first difference.

Record tables display 50 rows per page and retain at most 100,000 matching rows / 20 MiB of projected cells. Each serialized cell is bounded to 64 KiB / 20,000 nodes; local-file hydration starts with 64 records and halves batches that exceed the 4 MiB read budget. Successful batches are processed before the next read; a single record that exceeds the budget is rejected. Scans yield between batches and reject cancellation before publication or download.

The node inspector decodes JWT strings of at most 20,000 UTF-16 code units; longer strings are shown without a decoded view. Decoding runs once per selected node inside the on-demand JSON workspace chunk.

Field profiles update fixed-size counters for the selected columns during the same scan, before filtering. They do not retain additional records or perform a second parse. Counts cover all valid scanned records; aborted or failed scans publish no profile.

Problem excerpt export selects at most 1,000 records and streams local records one at a time, finishing redaction and serialization before parsing the next. Selected source lines share an 8 MiB UTF-8 read budget; serialized content and traversal retain their 8 MiB / 50,000-node limits. Only serialized text accumulates across records; a single record still requires a full parse. Redaction yields every 250 visited nodes. Markdown previews display 10,000 characters per page.

Turn report export applies the same limits to the Records that hold the selected turns' content: at most 1,000 records, the shared 8 MiB read budget, 8 MiB of rendered content and 50,000 nodes per record.

Failed local-file previews retain at most 512 source characters plus an ellipsis,
with bounded error text and context. Record identity and error coordinates remain
exact. Copy and export resolve the complete source line; an unresolved truncated
error cannot be serialized as complete data.

Table filters and field profiles read nodes before display serialization. Only
matching rows serialize cells under the cell budget, so an excluded oversized
value cannot fail a query merely because it is too large to display.

## Fluid hover integration

Fixed menus and output tabs share one decorative hover highlight. Motion uses
the native Web Animations API with a fast, non-bouncing 80 ms ease-out curve
(falling back to direct inline styles when `Element.prototype.animate` is
unavailable) and snaps geometry immediately under `prefers-reduced-motion:
reduce`. Click targets and keyboard navigation remain with the UI primitives; virtualized
records and trajectories do not use this effect.

The effect requires no third-party motion runtime and adds about 0.5 KiB of CSS,
within the budgets above.

## Web loading and fonts

IBM Plex Sans and JetBrains Mono are bundled from pinned Fontsource variable-font
packages. `packages/ui/src/fonts.css` declares only the `latin` and `latin-ext`
variable-font subsets so unused Cyrillic, Greek, and Vietnamese subsets are not
emitted into CSS or extension packages. The app, localized changelogs, and
static guides share those font declarations; Vite emits the four WOFF2 files as
separate hashed assets so font binaries stay out of render-blocking CSS and work
with `font-src 'self'`. The two `latin` subsets total 86,116 bytes across all
weights (132,276 bytes including `latin-ext`).

Static changelogs import base chrome from `apps/web/src/static-page.css`.
Interactive topic landing pages share the application stylesheet and adopt
their build-time pre-rendered prose from the DOM instead of bundling localized
guide copy into client JavaScript. The font declarations count toward the local
CSS budgets; ceilings remain 45,000 bytes / 9,800 bytes gzip for the
application surfaces and interactive landing pages, and 10,000 bytes / 3,000
bytes gzip for each static changelog page.

Workers Static Assets serves hashed `/assets/` files with a one-year immutable
browser cache through `apps/web/public/_headers`. HTML keeps the default
revalidation so deployments can update asset references. The CSP allows only the
Umami script and reporting origin beyond `'self'`; fonts and styles need no
third-party origin.

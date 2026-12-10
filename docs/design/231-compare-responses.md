# #231 Compare responses

Three pieces, each its own PR into `dev`:

1. **Compare runs** (this PR): diff two of a mode's runs from this session.
2. **Run on the secondary connection**: send the same request to PPTB's second
   connection and compare the two responses.
3. **Before / after for writes**: GET the row before and after an Update or
   Upsert and show what changed.

## Decisions (owner, 2026-11-29)

| Question | Decision |
| --- | --- |
| Scope | All three, as three PRs. |
| Where bodies come from | This session, in memory. Run history keeps no bodies (#226), and that stays. |
| Writes on the secondary | Allowed after a confirmation that names both environments. |
| Grid results | Rows matched by key, plus a JSON diff. |

## 1. Compare runs

### Bodies: `state/runBodies.ts`
- `addRun({ …, body })` strips the body from the run, so it never reaches
  history or localStorage, and hands it to the setter (`useRecentRuns`),
  which keeps it with `putRunBody` under the environment it records the run
  in. A connection switched mid-request can't split the two.
- Keyed by environment (`getOrgScope()`), mode and run id. Retrieve
  Multiple's later pages go to the run's environment too.
- Memory is bounded:
  - at most 40 bodies, and about 60 M characters of JSON in all, the oldest
    going first;
  - one body over about 20 M characters is listed as too large to compare.
- Sizes are estimated: a list of over 50 rows is sampled (40 rows spread
  across it, times the count). Retrieve Multiple puts its body again after every page
  (Retrieve all), so it can't afford to serialize all rows each time.
- `clearAllHistory()` clears the bodies too. Closing DRS forgets them.
- Modes that pass a body: Retrieve Multiple, Retrieve Single, Retrieve
  NextLink, Predefined Query, Execute Function, Execute Action, Execute
  Workflow, Create and Upsert. A null body (a 204) isn't kept, so a write
  without `return=representation` has nothing to compare.
- Modes that don't:
  - binary downloads (file, image, attachment);
  - Batch and the bulk modes, whose results are per-item;
  - Update (the host returns no row, #224; PR 3 covers it), Delete, Merge,
    Associate and Disassociate, which return no body.

### Diff: `engine/compare/compareResponses.ts`
- **Row lists** (`{ value: [...] }` or an array of objects) are matched on a
  key column. The candidates are columns that are present, non-empty and
  distinct in every row on both sides, ranked:
  1. the table's primary key (from metadata, using the run snapshot's `table`);
  2. the `…id` column that the `@odata.context` entity set starts with;
  3. other `…id` columns;
  4. the rest.

  The user can pick another candidate. With none, the dialog says so and
  suggests `$select`-ing the key.
- **One object** (a retrieved row, a function or action result) is compared
  field by field.
- **Anything else**, and every body, can also be compared as text in a JSON
  diff: Monaco's DiffEditor, loaded lazily like the other editors. The text
  is `stableJson`, with keys sorted so key order never shows as a change. It
  isn't drawn when both sides together are over 4 M characters (estimated
  before serializing).
- The DiffEditor wrapper disposes its models before the editor, which Monaco
  reports as an error. `SafeDiffEditor` keeps the models, detaches them on
  unmount, then disposes them.
- **Annotations** (any property with `@`, at any depth: an expanded row's
  etag too) are left out unless asked for, in the JSON tab as well. An etag
  differs on every change, and a formatted value repeats its column's change.
- **Partly loaded runs:** when a side has an `@odata.nextLink`, the Rows tab
  says so: rows on pages it didn't load show as added or removed.
- **Key matching** ignores case, since GUIDs can come back either way.

### UI
- **Recent runs** gets **Compare runs** next to Search runs once two of the
  mode's runs have kept bodies.
- **The dialog:**
  - Run A and Run B pickers. They list every run with a body, to the second;
    too-large runs are disabled.
  - It opens on the two newest, the older as A.
  - Differing URLs are shown.
  - Below that is `ResponseCompare`: summary badges (status change, added,
    removed, changed, unchanged), the key picker, the annotations checkbox,
    then **Rows** or **Columns**, and **JSON** tabs.
- `ResponseCompare` takes two `{ label, status, body }` sides, so PR 2 reuses
  it for Primary and Secondary, and PR 3 for Before and After.

## 2. Run on both connections

### Decisions (owner, 2026-11-29)
| Question | Decision |
| --- | --- |
| Manifest | `features.connections` `{ "min": 1, "max": 2 }`. ToolBox launches DRS with its two-slot picker; the second slot is optional. |
| Modes | Reads: Retrieve Multiple, Retrieve Single, Predefined Query, Execute Function. Writes with a body: Create, Execute Action, Execute Workflow. |
| Placement | **Run on both**, a secondary button beside Execute, shown only with a second connection. |

### Host
- `pptbBridge` reads the second connection with
  `toolboxAPI.connections.getConnection('secondary')`, beside the primary,
  on start and on every `connection:updated` (ToolBox sends it when the
  connections change). It's `session.secondary` (`{ name, url, environment }`
  or null). A failed read gives null (nothing org-scoped depends on it, and
  ToolBox may already route `'secondary'` elsewhere); no primary, no
  secondary.
- ToolBox routes `'secondary'` to whatever slot 2 holds at the moment of the
  call, so Run on both reads it afresh (`readSecondaryConnection`) before
  the confirmation, after it, and again just before sending to it. A slot
  changed meanwhile stops the send ("Not sent") rather than write to an
  environment nobody confirmed.
- `dvHost.queryData`, `create` and `execute` take a `target`. The executors
  of the seven modes, and their `runtime` entries, take it after the
  headers. Without one, the host call is made exactly as before (no extra
  argument), so the primary path is unchanged.

### UI: `shell/compare/RunOnBoth.tsx`
- `UrlBar` gets `runOnBoth: (target) => Promise<ExecResult>`; each mode
  passes its own runtime call with the same state and headers as Execute.
- The button is disabled with Execute (same blockers) and while it runs.
- A write (any method but GET) always asks: `confirmWrite` takes several
  targets, lists both environments, and the strictest rule applies (typed
  on Production with safe mode). A mode without a spec yet gets a generic
  one. If either connection changes while the dialog is open, nothing is
  sent.
- It sends to the primary, then the secondary (each can raise the host's
  header prompt), and shows each side's status, time and error message,
  then `ResponseCompare` (Primary vs Secondary).
- The request is built from the primary's metadata. A table or column
  missing on the secondary comes back as the secondary's error.
- The responses don't go to Recent runs or the mode's results.
- While it runs, Execute (and Ctrl+Enter) waits, and the dialog can't be
  closed (closing would lose the answers, and seeing them again would mean
  sending again). A second connection removed in ToolBox resets the dialog.
- Headers go to both, impersonation included: the dialog says the user must
  exist in both.

## 3. Before and after (Update, Upsert)

### Decisions (owner, 2026-11-29)
| Question | Decision |
| --- | --- |
| How it's switched on | An option in the request (sidebar → Compare → Before and after), off by default, saved with the request. |
| Columns | The whole row, so side effects (plug-ins, workflows, rollups, `modifiedon`) show too. Annotations hidden by default, as everywhere. |

### How
- `UpdateState` / `UpsertState` get `beforeAfter?: boolean`. Off is no field
  at all (`on || undefined`), so a save made before it existed hashes the
  same and doesn't turn dirty.
- `runtime.readRow(path)` (`executeReadRow`): one GET of the whole row with
  no headers (no consent prompt), handled like Retrieve Single; a missing
  row is a 404.
- Execute, when it's on: read the row, send, and if the write succeeded read
  it again. Update reads `/<set>(<id>)` (PATCH and PUT); Upsert reads its own
  key path (GUID or alternate key), so an alternate-key upsert that creates
  the row finds it after.
- The reads sit inside Execute, after the write confirmation and inside the
  URL bar's re-entry guard. A failed read never stops the write.
- Results shows `BeforeAfter` under the write's result card
  (`ResultsView.afterWriteCard`): `ResponseCompare` of Before vs After, by
  column. No row before (an upsert that created it) compares `{}` with the
  row's columns that have a value (a new row's ~170 empty columns as
  "— → null" said nothing), with no status-change badge. A failed write isn't
  read again, and says so.
- The row path comes from the resolved request (`sent`), so a secret
  `{{variable}}` in the id or key reads the row that's written.
- The before read takes time, so the write is sent only if the connection
  is still the one the URL bar confirmed; otherwise "Not sent".
- Results opens as soon as the write answers; the after read fills in.
- Batch and collection export ignore the option: it belongs to a single
  Update or Upsert.
- The reads run as the signed-in user, not the request's impersonated
  caller, as the option's pane says.

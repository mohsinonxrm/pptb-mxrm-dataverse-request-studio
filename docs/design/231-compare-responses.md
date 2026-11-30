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

## 2. Run on the secondary connection (next)
- Manifest: `features.connections` goes from `1` to `{ "min": 1, "max": 2 }`.
  PPTB's picker then shows an optional second slot
  (`resolveConnectionSlots`, `selectMultiConnection`).
- The secondary's name and URL come from
  `toolboxAPI.connections.getConnection('secondary')`. The tool context has
  `secondaryConnectionUrl` / `connectionUrls`.
- Every host call takes a `connectionTarget` (`dataverseAPI.d.ts`). `dvHost`
  passes `undefined` today. A run on the secondary threads `'secondary'`
  through the mode's `runtime` call, including the executor's own lookups
  (`requireExistingRecord`, `executeAssociate`'s source retrieve).
- **Reads** run on both connections and open the compare.
- **Writes** ask first, naming both environments, like the write
  confirmations (#241).
- The request is built with the primary's metadata. A table or column that's
  missing on the secondary comes back as the secondary's error, shown on its
  side.

## 3. Before / after for writes (after that)
- For Update and Upsert, optionally GET the row (the columns the body sets)
  before sending and again after, and show both in `ResponseCompare`.
- This is the "best-effort GET" the Update path never did.

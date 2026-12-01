# #267 Request tests and a collection runner

Two PRs into `dev`:

1. **Request tests** (this PR): checks on a response, and rules that set a
   variable from it, run after every Execute.
2. **Collection runner** (next): run a set of saved requests in order, with
   their tests, and report pass / fail.

## Decisions (owner, 2026-11-30)

| Question | Decision |
| --- | --- |
| Split | Tests first, then the runner. |
| How the runner sends | Each request as a one-part `$batch` (Batch's converter, 13 modes), so every response has its real status, body and headers. |
| Where tests live | With the saved request, like its own variables (`SavedRequest.tests`). |
| Chaining | "Set a variable" writes an environment variable, as Save as variable does. |

## 1. Request tests

### Rules: `engine/tests/requestTests.ts`

Rules are declarative. No scripts run, so nothing a saved request or an
imported file holds can execute code.

- **Check** reads one thing from the response and compares it:
  - the status (`equals 201`, or a class: `2xx`), the time in ms, a body
    path, or a response header;
  - ops are equals, doesn't equal, exists, doesn't exist, contains, matches
    (a regular expression), less than, more than.
- **Set a variable** reads a body path or a header and writes an environment
  variable. It only runs on a successful response, and only for a single
  value (not an object or a list).
- **Body paths** are written as the JSON shows them:
  - `value[0].name`, `value.length`, `@odata.count`,
    `name@OData.Community.Display.V1.FormattedValue`;
  - at each object, the longest key the path starts with wins, so keys with
    dots need no quoting. `['a.b']` quotes one. An empty path is the whole
    body.
- **Comparing:**
  - numbers, booleans and `null` compare by value; GUIDs without case;
    objects and arrays as JSON;
  - contains looks in a string, or for an equal item in an array;
  - less / more than compares numbers, or ISO dates.
- **Headers:** ToolBox's typed calls return none, so a header check on such
  a response is **skipped**, and says why. The runner sends every request as
  a `$batch`, which has them. The requests that already go that way (#225)
  have them after Execute too.
- `normalizeTests` keeps only well-formed rules, at most 50, with unique
  ids. Loading, importing and the store all go through it.
- **Safety** (tests come from saved and imported libraries, and run on the
  UI thread):
  - paths read the response's own keys only (`constructor`, `__proto__`
    aren't in it);
  - a "matches" pattern that can take exponential time (a quantified group
    holding a quantifier or an alternation: `(a+)+`, `(a|a)*`) is refused
    by the editor and dropped by `normalizeTests`, and the text matched is
    capped at 10,000 characters;
  - a status class (`2xx`) goes only with equals or doesn't equal.

### Where they live

- While editing: `state/requestTests.ts`, one list per mode for the session,
  dropped on a connection change, like the request's own variables.
- Save writes them onto the entry (`SavedRequest.tests`; absent when none).
  Load puts them back. A change to them makes the request unsaved, as a
  change to its variables does.
- The library's own export and import carry them, cleaned on import.
  Collection export (Postman, Insomnia, Bruno) doesn't: their tests are
  scripts.

### UI: `shell/tests/RequestTests.tsx`

- Results shows a **Tests** button on every response: grid, detail, write
  card, error, count only, no rows. It reads **Add tests**, or
  `Tests 3/4` with a pass or fail icon.
- The button opens a dialog listing each test with its outcome (what it
  got, why it failed or was skipped), with edit and remove, and an editor to
  add one: Check or Set a variable, what it reads, the op and the value.
  The body path field suggests paths from the response.
- Set-variable rules run once per response (`useRequestTestRun`): a
  remount of Results (a tab switch) doesn't set them again over a value
  changed since, and neither does a later page of the same run (`mergePage`
  carries the mark, `carryApplied`).
- The request on screen comes from `ActiveModeContext` (the frame's
  `activeId`), the same key as its variables.
- Modes without Results (Batch, the bulk modes, file / image / attachment)
  don't have tests.

## 2. Collection runner

### Decisions (owner, 2026-11-30)

| Question | Decision |
| --- | --- |
| Where it opens | **Run…** in the Saved library's footer, next to Export and Import. |
| On a failure | Keep going and report everything; **Stop at the first failure** is an option. |
| What a run leaves | The last report, for the session, with **Copy report** (Markdown). Nothing goes to run history. |

### The run: `engine/runner/collectionRun.ts`

- The host calls are injected (`RunDeps`: convert, send, the org URL, a
  connection-changed check), so the run is tested without a host.
- **For each checked request, in order:**
  1. Requests the runner can't send (Manage File / Image / Attachment, Bulk
     Delete / Write, Batch, Execute Multiple) are **skipped**. Those are the
     modes Batch can't convert (`BATCHABLE_MODES`).
  2. Its `{{variables}}` resolve as Execute resolves them
     (`resolveState`): the environment's, then its own, then whatever
     earlier requests in the run set, which win (an imported collection's
     file values are each request's own, and chaining must beat them). An
     undefined one: **not sent**.
  3. Execute's own refusals run on the resolved request: an id or name that
     would change the URL's shape (#221), and impersonation it can't send
     (both headers, the all-zero placeholder; #109). The converter refuses
     a single-column Delete or a PUT with no column, which would otherwise
     delete the whole row or fail (#225); Batch gains that too.
  4. Batch's converter (`convertSnapshot`) builds the parts; `itemToWire`
     makes each one's wire request (with the environment URL for an
     associate's absolute `@odata.id`).
  5. Each part goes as a one-part `$batch` (`sendWire` → `dvHost.rawRequest`
     → `fromRaw`), so the response has its real status, body and headers.
     The connection is checked again before every part, so a write never
     goes to a connection switched to mid-request. Disassociate of several
     targets sends several parts; the tests run on the last, and an earlier
     part that failed fails the step.
  6. Its tests run on the response. The step **passes** when no test fails
     and, unless a test checks the status (a 404 can be what's expected),
     the response succeeded.
  7. "Set a variable" values feed the requests after it, and each is
     written onto the environment's latest list (`onSet`), so a change made
     during the run isn't undone.
- **Stops:** Stop between requests; **Stop at the first failure** after a
  failed or not-sent request; and a connection change, always. The rest
  are listed as skipped, with why.
- **Secrets:** the path a step shows (and Copy report copies) is built again
  from the request as written when a secret variable is in it, and secret
  values are masked in messages, so a secret's value never appears.
- **Known differences from Execute:** the runner sends what Batch sends.
  - Associate / Disassociate of several targets go as independent parts:
    not as one change set ("All or nothing"), and Associate doesn't skip
    targets already linked.
  - A read's Prefer is the request's own pane (formatted values), not the
    host's `include-annotations="*"`, so a test on another annotation can
    differ.

### UI: `editors/CollectionRunner.tsx`

- Lists every saved request of the connection, every mode, oldest first by
  when each was first saved (`createdAt`, which saving over an entry keeps;
  a collection import stamps it in the file's order; older entries fall
  back to `savedAt`), so requests made in order run in order. A filter narrows the list by name (a collection's
  "Folder / " prefix); **Check all shown**; move up / down. Requests the
  runner can't send are listed, disabled.
- A filter narrows the run too: only checked requests it shows run, and
  the dialog says how many checked ones it hides.
- A run with writes asks once (`confirmWrite`, like Batch): the
  environment, "N requests, M of them change data", the word typed on
  Production with safe mode or above 100 writes. A connection change while
  it's open: not run.
- The report fills in as the run goes: each request's status, method and
  HTTP status, time, tests; details (path, message, each test) open for a
  failure. A run in progress keeps the dialog open; Stop ends it.
- Run is held from the click until the run ends, the confirmation
  included; Stop sits beside Run, not in its place.
- The report is stamped with the connection it ran on (Copy report names
  it). The last report, order and checks stay for the session, per
  connection.

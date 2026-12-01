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

## 2. Collection runner (next)

- Pick saved requests (or a collection imported by #230, by its name
  prefix) and their order.
- One confirmation before the run names the environment and counts the
  writes (#241), like Batch's.
- Each request goes as a one-part `$batch` through Batch's converter, so
  headers can be tested. It runs with its own variables, and set-variable
  rules feed the next request.
- The report shows each request's status, time and tests, and a summary run
  goes to run history.

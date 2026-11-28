# #227 — Request variables (`{{name}}`) (design)

Status: **approved by the owner on 2026-11-28**, with the decisions below.

## Decisions (2026-11-28)

- **Phasing:** all four PRs in v1.8.0. PR 1 is the engine, environment variables, the dialog, every mode and secrets. PR 2 is exports. PR 3 is request variables. PR 4 is capture from a response.
- **Request scope:** kept, as PR 3.
- **Secrets in the Code tab:** shown as `{{name}}`, so pasted code never carries one. The URL bar does the same. Execute and validation use the real value.
- **Typed fields:** variables go only in text inputs and the JSON body. Number, choice, boolean and lookup values go through the JSON body.
- **Batch and Bulk:** Batch item fields resolve; Bulk Write stays out of scope (taken as proposed in §7.5).

Refs #227. Related: #6 (cross-org copy), #27 (collection export), #217 (header values in exports), #225 (response headers, Use as If-Match).

Sources: `dev` @ `449ccdd`. File references are `path:line` at that commit, under `src/`.

---

## 1. How a request is built today

- **Every mode builds from one `state` object.** Each mode keeps one local `state` (seeded by `useModeDraft`).
  - `useMemo(() => buildX(state))` gives the URL bar its `relativeUrl` (e.g. `modes/CreateMode.tsx:124-126`).
  - Each mode assembles the Code tab's `CodegenInputs` by hand from the same build (`engine/codeGenerators.ts:69-118`).
  - On Execute the mode passes the **whole state** to an executor, which **rebuilds** the URL and body from it (e.g. `executeCreate` → `buildCreateBody(s)`, `engine/dataverseExecutor.ts:823`).
- **No single "request as built" exists.** The builders (`urlBuilder.ts`, `executeBuilders.ts`, `binaryBuilders.ts`, `fieldBody.ts`) are what everything shares.
- **The builders encode.** `enc()` (`urlBuilder.ts:95-105`) percent-encodes query values, so a literal `{{x}}` in a `$filter` becomes `%7B%7Bx%7D%7D`. Alternate-key values are encoded per type (`:433-467`).
- **Typed inputs drop or refuse anything that isn't their type:**
  - `RecordPicker` emits only a parsed GUID (`primitives/RecordPicker.tsx:404-413`), and every mode blocks Execute on `!isRecordGuid`.
  - Number, money, choice and boolean fields store typed values (`editors/FieldSetEditor.tsx:1285-1457`).
  - Lookups store an id picked from a list.
- **These are stored as free text:**
  - text, memo, date-time and uniqueidentifier fields;
  - filter values (`editors/filter/filterTree.ts:24-67`);
  - header values;
  - alternate-key values;
  - the raw JSON body (`rawBody`);
  - Batch item fields (`engine/batch/batchModel.ts:33-57`).
- **Persistence:**
  - Saved requests store the mode `state` under `drs:saved-requests:v1:<org>` (`state/savedRequests.ts:76-166`).
  - Run history stores a state snapshot plus `built.relativeUrl` (`state/runHistory.ts`).
  - Display settings are one global blob in the ToolBox settings store, with one per-org sub-map (`scopeByOrg`, `state/displaySettings.ts:71-157`).
- **Exports:** `savedToCollection.ts` rebuilds each saved request with the **same builders** and `composeHeaders`. `collectionFormats.ts` writes Postman v2.1, Insomnia v4 and Bruno, and each already has a variables section with `{{baseUrl}}`, `{{accessToken}}` and the impersonation placeholders (`:113-131, 216-221, 240-269, 348-366`).

## 2. The core decision: resolve the state, then build

Variables are substituted **in the mode state, before any builder runs**.

```
state ──resolve(vars)──▶ resolved state ──buildX()──▶ URL bar / Code tab / Execute / validation
   └── saved, drafted, history snapshot (unresolved, keeps {{name}})
```

- **One pure function, `resolveVariables(value, vars)`** (`engine/variables.ts`). It walks the state deeply and replaces `{{name}}` in every string. Numbers, booleans and object keys are left alone.
- **One hook per mode**, `const { resolved, problems } = useResolvedState(state)`. The mode uses `resolved` wherever it uses `state` today for building, validation, the Code tab and Execute. It keeps `state` for drafts, saving and the history snapshot.
- **Why here:**
  - **Encoding stays correct:** the builders encode the **value**, never the placeholder. That's the issue's "resolve before URL encoding".
  - **The rest stays unchanged:** existing validation (GUID checks, filter literals, JSON parsing, impersonation GUIDs) runs on resolved values, so a variable holding a bad id is caught by the existing blocker.
  - **The views agree:** the URL bar, Code tab and Execute already agree today because they share builders. Feeding them the same resolved state keeps that.
  - **The work is mechanical:** about 20 modes, a few lines each. No builder or executor changes.
- **What I rejected:**
  - Substituting the built URL or body text: encoding has already happened by then, and there's no single built request.
  - Teaching each builder about variables: that would mean a dozen builders and two encoders.

### 2.1 Syntax and rules

- **Names:** `{{name}}`, with optional spaces inside (`{{ name }}`). A name matches `[A-Za-z_][A-Za-z0-9_.-]*`, as in Postman.
- **No nesting:** a value that contains `{{x}}` is not resolved again. That avoids cycles, and the result is easy to predict.
- **Unknown names:** `{{missing}}` blocks Execute with an advisory: "`{{missing}}` isn't defined for this environment." The URL bar and Code tab show it as-is.
- **Inside a raw JSON body:**
  - A placeholder **inside a JSON string** (`"name": "{{acct}}"`) gets the value JSON-escaped, so a `"` in it doesn't break the body.
  - A placeholder **outside a string** (`"revenue": {{amount}}`) gets the value as written, so numbers, booleans and `null` work. A small scanner tracks whether it's inside a string.
  - The body is parsed after resolving, so the existing JSON blocker reports a value that doesn't fit.
- **Record ids:** `RecordPicker` accepts `{{name}}` in its GUID box as well as a GUID. The mode's GUID check runs on the resolved value: "`{{acct}}` is `abc`, which isn't a GUID."
- **Typed fields (number, choice, boolean, lookup) don't take variables in the form.** Use the JSON body for those (see §2.1, "Inside a raw JSON body"). That's the same answer the form already gives for anything it can't express. A text toggle per field could come later; see §7, decision 4.

## 3. Variables and where they live

| Scope | Holds | Stored in | In saved requests / exports |
|---|---|---|---|
| **Environment** (per org) | e.g. `testAccountId`, `callerId` | ToolBox settings store, new key `settingsKey('variables')`, a map from org to a list of `{ name, value, secret }` | Not in saved requests. Exports emit the definition: the value, or empty for a secret (PR 2) |
| **Request** (per saved request), PR 3 | values that belong with one request | A new optional `variables` field on `SavedRequest`, not on the mode state | Saved with the request. Exported as collection variables. Never secret |

- **Precedence:** request variables first, then environment variables.
- **The org key** is the same lowercased host `useActiveOrg()` uses, so switching connection switches variable sets. That also covers #6: copy a request to another org and its `{{testAccountId}}` resolves there.
- **Secret variables** (from the issue's comment) are environment-scope only:
  - **Stored** only in the ToolBox settings store, never in localStorage, mode state, saved requests or run history.
  - **Masked** in the Variables dialog, with a reveal button.
  - **Exported** with an empty value (PR 2), as Bruno's `secret` and Postman's secret type do.
  - **In run history**, the URL is built with secrets left as `{{name}}`. The snapshot is already unresolved.
  - **Saving, the DRS JSON export and collection exports** carry the placeholder, never the value. That's the issue's acceptance criterion.

**As built (PR 3):** while a request is edited, its variables live in a session store, one list per mode (`state/requestScopedVariables.ts`, dropped on a connection switch like the drafts), not in the mode state, so no mode changed. `useResolvedState` reads the mode from `ModeIdContext` and resolves with `mergeVariables(env, own)`. The header's Save writes the list onto the entry (`SavedRequest.variables`); loading an entry puts its list back (an entry without one clears it); a difference from the saved entry's list counts as unsaved. Import cleans the list (valid names, strings, never secret). An export defines a variable with the first entry's own value, else the environment's.

## 4. UI

- **Variables dialog:** opened from the header's **…** menu and from a small `{x}` chip in the URL bar when the request uses variables. It's a table of name, value and Secret switch for the current environment, with add / delete and the org name in the title. Fluent 2: one primary button (**Done**), and a MessageBar for problems.
- **URL bar:** shows the resolved URL. Its tooltip lists the variables the request uses (`{{testAccountId}} = 5cd8…`, secrets as `••••`).
- **Code tab:** resolved, with secrets as `{{name}}`, so pasted code never carries a secret. See §7, decision 3.
- **In the record picker:** the By GUID box takes `{{name}}` and shows the resolved value under it, or says the name is unknown or its value isn't a GUID. Other inputs show the placeholder as typed; the URL bar's Variables button lists what each resolves to. (As built in PR 1: a per-field hint in every editor is a follow-up.)
- **Not in PR 1:** autocomplete for `{{` in inputs. That's a follow-up.

## 5. Exports (PR 2)

`savedToCollection.ts` builds through the same builders, so `{{x}}` in a query would come out percent-encoded. Before building, each placeholder is replaced with an encoding-safe sentinel (`DRSVAR7x…` and so on: letters and digits only). The builders run, and the sentinels are then swapped back:

- **Postman and Bruno:** to `{{name}}`.
- **Insomnia:** to `{{ _.name }}`.

Each format's variables section gets one entry per variable used: the value for non-secret environment and request variables, empty for secrets. The DRS JSON export keeps the state as saved (placeholders) and adds the request variables.

**As built (PR 2):** `tokenizeDeep` / `untokenize` in `engine/variables.ts`. Tokens are `zzdrsvar<n>x` (text, and inside a JSON string) and `"zzdrsvar<n>q"` (outside a JSON string, so the body still parses); `savedToCollectionItem` puts the placeholders back and returns the names, and a JSON body with a placeholder goes out as text (`json: true`). The dialog defines the names used with this environment's values; `baseUrl`, `accessToken`, `uploadUrl` and the impersonation variables keep their own definitions. Limits: a filter value on a number or GUID column is quoted in the export (the builder can't tell what the variable will hold), and the other client substitutes the raw value, so OData escaping (`''`) isn't applied to it.

## 6. Capture from a response (PR 4)

**As built:** `shell/SaveAsVariableButton.tsx`, a popover asking for the name (suggested from the table, `accountId` / `accountEtag`). It sets an environment variable: an existing one keeps its place and its secret flag, otherwise it's appended. On the result card it sits next to Copy ID (not after deleting a whole row); on the Headers tab it's offered for any response with an ETag, with or without Use as If-Match.

- **"Save as variable"** on the result card's record id. That's `resolvedId`, which comes from the record id, the `OData-EntityId` header or the body's primary key (`views/results/WriteResultCard.tsx:167-171`). It's the issue's "created record id".
- **The same for the ETag**, next to PR 3 of #225's **Use as If-Match**.
- It writes an environment variable, after asking for the name.

## 7. Decisions for the owner

1. **Phasing.** PR 1: the engine, environment variables and the dialog, wired into every mode (URL bar, Code tab, Execute, validation), with secrets. PR 2: exports. PR 3: request variables. PR 4: capture. All four in v1.8.0, or PR 1 and 2 now and the rest later?
2. **Request scope.** The issue asks for it, but environment variables cover the main uses (#6 and test ids). Keep it as PR 3, or drop it until someone asks?
3. **Code tab and secrets.** I propose that the Code tab shows secrets as `{{name}}` (safe to paste anywhere) and everything else resolved. Alternatively, show secrets resolved too, since the code is on your screen.
4. **Typed fields.** Variables go only in text inputs and the JSON body for now (§2.1). Is that acceptable, or should number, choice and lookup fields get a "use a variable" toggle in PR 1?
5. **Batch and Bulk.** Batch item fields are text, so they'd resolve like everything else. Bulk Write's rows come from a file or grid, so they'd stay out of scope. Agreed?

## 8. Tests (PR 1)

- **`variables.ts`:**
  - syntax, spaces, unknown names, no recursion;
  - the JSON-string escaping scanner;
  - deep resolution, including that numbers and keys are left alone.
- **One test per mode family** (read, write, relate, execute, batch) checking that:
  - the URL bar, the Code tab and the executor all see the resolved value;
  - an unknown variable blocks Execute;
  - the saved and drafted state still holds `{{name}}`.
- **Secrets:** that a secret's value is in neither saved requests, run history, the DRS JSON export nor the Code tab.
- **Live in PPTB:**
  - `{{testAccountId}}` in Retrieve Single and Update;
  - a `{{name}}` in a `$filter` value with spaces and quotes;
  - a secret `{{callerId}}` header;
  - an org switch changing the values.

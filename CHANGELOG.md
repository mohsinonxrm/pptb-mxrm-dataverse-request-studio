# Changelog

All notable changes to Dataverse Request Studio will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.8.0] - 2026-12-09

Requests you can reuse and check. `{{variables}}` per environment and per
request ([#227]), request tests and a collection runner ([#267]), and imports
of Postman, Insomnia and Bruno collections ([#230]). You can compare two runs,
run a request on a second connection, or see a row before and after a write
([#231]). Update one column, clear a column and Upsert by alternate key now
run, with their response headers ([#225]). The Code tab adds C# SDK and
PowerShell code ([#232]), and Retrieve Multiple adds change tracking
([#233]).

It was iterated through `1.8.0-beta.1` and `1.8.0-beta.2` (detailed below).
Each tag was checked in Power Platform ToolBox 1.2.8 against a live
environment first. It includes 1.7.1's security fix.

It needs **Power Platform ToolBox 1.2.8 or later**. When ToolBox launches DRS
it offers a second connection slot. The second connection is optional: pick
only the primary to work as before.

### ✨ Added

- **Request variables** ([#227]): `{{name}}` in ids, values, headers and
  bodies. Values are kept per environment or saved with the request, and can
  be secret. **Save as variable** takes a returned id or ETag, and collection
  exports keep the placeholders.
- **Request tests and a collection runner** ([#267]): declarative checks on the
  status, time, body and headers after every Execute, and **Set a variable**
  from a response. **Run…** in the Saved library runs the checked requests in
  order, with a report you can copy as Markdown.
- **Import Postman, Insomnia and Bruno collections** ([#230]) into the Saved
  library. Imports also open `$ref`, function calls and single-column
  updates.
- **Compare runs, Run on both connections, and Before and after** ([#231]).
- **Update one column, clear a column, and Upsert by alternate key run**
  ([#225]) through ToolBox's `$batch`, with Dataverse's real status. Their
  **Headers** tab shows the response headers, and **Use as If-Match** takes the
  returned ETag.
- **C# SDK and PowerShell (Xrm) code** in the Code tab ([#232]).
- **Change tracking in Retrieve Multiple** ([#233]), with **Get changes** from
  the delta link.

### 🐛 Fixed since 1.7.1

The fixes listed under `1.8.0-beta.1` below ([#225], [#227], [#230], [#429],
[#431], [#456], [#459]).

### 🔒 Security

- **DOMPurify 3.5.1 in the Monaco editor** ([#469]), as in 1.7.1 and
  `1.8.0-beta.2`.

### 🔧 Internal

- **tar 8.1.6 in the release tooling** (Dependabot alerts 38–51). `tar` before
  8 has a set of high advisories: PAX header injection, symlink escapes from
  the extraction directory, and memory exhaustion (GHSA-mpg7-vg3p-wc3m,
  GHSA-3wwj-8j6r-q339 and others). It comes in only through
  `@pptb/types` → `@pptb/validate`, and no release of either has moved past
  `tar` 7. So an override pins it to 8.1.6. `pptb-validate`'s CLI never
  extracts an archive (`tar.x` is only in a helper it doesn't export), and it
  loads and runs as before. The published package doesn't change.

### ⚠️ Known issues

- **Impersonation on `$batch` requests:** ToolBox's own impersonation setting
  doesn't reach the requests DRS sends through `$batch` (the three [#225]
  shapes and the collection runner). The `MSCRMCallerID` / `CallerObjectId`
  headers do.
- **Throttling:** ToolBox doesn't pass Dataverse's `Retry-After` through, so a
  429 can't say how long to wait ([#361]).
- **`$batch` continue-on-error:** ToolBox's `$batch` response parser fails when
  a failed request is followed by more requests. DRS explains it and suggests
  putting requests that might fail last ([#198]).
- **Execute modes on very large environments:** a `$metadata` document over
  16 MB can't load on ToolBox versions without
  [PowerPlatformToolBox/desktop-app#737](https://github.com/PowerPlatformToolBox/desktop-app/pull/737).
  DRS explains the limit ([#79]).
- **Binary modes** (file / image / attachment) compose the request and its
  code, but Execute returns 501 because ToolBox doesn't expose those
  operations.

[#79]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/79
[#198]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/198
[#225]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/225
[#227]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/227
[#230]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/230
[#231]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/231
[#232]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/232
[#233]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/233
[#267]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/267
[#361]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/361
[#429]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/429
[#431]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/431
[#456]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/456
[#459]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/459
[#469]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/469

## [1.8.0-beta.2] - 2026-12-09

A security fix to 1.8.0-beta.1, the same one 1.7.1 makes. Nothing else
changes.

Still a **prerelease** on the npm `beta` tag, with the gold Insider icon.
It needs **Power Platform ToolBox 1.2.8 or later**.

### 🔒 Security

- **DOMPurify 3.5.1 in the Monaco editor** ([#469]). A new advisory, rated
  high, affects the DOMPurify that Monaco bundles, before 3.5.0: a
  `SAFE_FOR_TEMPLATES` bypass, where template expressions reassemble when
  sanitized output is parsed again (GHSA-hrxw-jjj6-2g2j, GHSA-qm7q-q8h9-jg8q).
  DRS's override now resolves it to 3.5.1, and `npm audit --omit=dev` reports
  0 again. It shipped first in 1.7.1.

[#469]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/469

## [1.8.0-beta.1] - 2026-12-01

The first 1.8.0 beta: requests you can reuse and check. It adds `{{variables}}`
per environment and per request ([#227]), request tests and a collection runner
([#267]), and importing Postman, Insomnia and Bruno collections ([#230]). You can
compare two runs, run a request on a second connection, or see a row before and
after a write ([#231]). Update one column, clear a column and Upsert by
alternate key now run, with their response headers ([#225]). The Code tab adds
C# SDK and PowerShell code ([#232]), and Retrieve Multiple adds change tracking
([#233]).

Still a **prerelease** on the npm `beta` tag, with the gold Insider icon.
It needs **Power Platform ToolBox 1.2.8 or later**. When ToolBox launches DRS it
now offers a second connection slot. The second connection is optional: pick
only the primary to work as before.

### ✨ Added

- **Compare runs** ([#231]). Once a mode has two runs from this session,
  Recent runs has **Compare runs**: pick two and see how the responses differ.
  A row list is matched on the primary key (or another column you pick) and
  lists the rows added, removed and changed, with each changed cell; one row
  or a function's result lists the columns that differ; the **JSON** tab is a
  side-by-side diff of the bodies, keys sorted. Annotations such as the etag
  and formatted values are left out unless you ask. Responses are kept in
  memory for this session only, never in run history, and clearing history
  clears them.

- **Run on both connections** ([#231]). DRS can now take a second connection
  when ToolBox launches it (optional: pick only the primary to work as
  before). With one, **Run on both** beside Execute sends the request to each
  connection and compares the two responses, as Compare runs does. It's in
  Retrieve Multiple, Retrieve Single, Predefined Query and Execute Function,
  and in Create, Execute Action and Execute Workflow, where it always asks
  first and names both environments. The request is built from the primary's
  metadata; the responses aren't added to Recent runs.

- **Before and after** ([#231]). Update and Upsert have a **Before and
  after** option (off by default, saved with the request). With it on,
  Execute reads the whole row, sends the request, then reads the row again,
  and Results lists every column that changed, including ones a plug-in,
  workflow or rollup changed. An upsert that creates the row lists the
  columns it set. The reads run as you, without the request's headers, and a
  failed read never stops the request.

- **Request tests** ([#267]). Results has a **Tests** button on every
  response: add checks on the status (a code or `2xx`), the time, a value
  at a body path (`value[0].name`, `value.length`) or a response header, and
  each runs after every Execute, with what it got and why it failed. **Set a
  variable** writes an environment variable from the response, so the next
  request can use a created row's id as `{{name}}`. Tests are saved with
  the request and carried by the library's export and import. No scripts
  run: tests are declarative.

- **Collection runner** ([#267]). **Run…** in the Saved library runs the
  requests you check, in the order shown (oldest first, as they were made;
  an imported collection in its file's order), with their tests: each goes as a one-part `$batch`, so its response
  headers can be tested too, and a value a request sets with **Set a
  variable** is used by the requests after it. A run that changes data asks
  once first, naming the environment. **Stop at the first failure** is an
  option; the report lists each request's status, time and tests, stays for
  the session, and **Copy report** copies it as Markdown.

- **Request variables** ([#227]). Write `{{name}}` in a record id (By GUID),
  a text field, a filter value, an alternate-key value, a header, a Batch item
  or the JSON body, and set its value in **Variables** (More actions →
  **Variables…**, or the `{x}` button in the URL bar). Each environment has its
  own values, so the same request runs against another org with that org's
  ids. The URL bar, the Code tab and Send use the values; drafts, saved
  requests and run history keep the `{{name}}`. A variable the environment
  doesn't define blocks Send and says which. In the JSON body a value inside
  a string is escaped, and one outside a string goes in as written, so
  `{{amount}}` can be a number. Mark a variable **Secret** and its value is
  masked, stays out of saved requests and run history, and shows as
  `{{name}}` in the URL bar and Code tab while Send uses it.
- **Collection exports keep variables** ([#227]). A saved request exported to
  Postman, Insomnia or Bruno keeps its `{{name}}` placeholders (Insomnia's
  `{{ _.name }}`) in the URL, headers and body, instead of percent-encoding
  them, and the collection defines each variable with this environment's
  value. A secret is defined with an empty value, to fill in the client. A
  placeholder outside a JSON string stays unquoted, so a number stays a
  number.
- **Variables saved with a request** ([#227]). The Variables dialog has a
  **This request** section next to the environment's: those values are saved
  with the request, restored when you load it, and used before the
  environment's. Changing one marks the request as unsaved. They go into the
  saved-requests export, and a collection export defines a variable with the
  request's own value when it has one. They're never secret.
- **Save a returned value as a variable** ([#227]). A write's result card has
  **Save as variable** next to Copy ID, and the Headers tab has it for the
  response's ETag (the `etag` header, or the row's `@odata.etag`). It asks for
  a name, suggested from the table (`accountId`, `accountEtag`), and sets that
  variable for the environment: a new one, or a new value for an existing one
  (a secret stays secret). The next request can use it as `{{accountId}}`.
- **Imports open relationships, functions and single-column updates**
  ([#230]). A pasted cURL command or a collection's request can now be:
  - a `$ref`: `POST` / `PUT` opens Associate, and `DELETE` opens
    Disassociate (by key, by `$id`, or a lookup);
  - a function call, unbound or bound: it opens Execute Function, with its
    parameters read inline or from `@p` aliases;
  - `PUT <set>(<id>)/<column>` with `{"value": …}`: it opens Update on that
    column.

  Each is checked like the rest: GUID ids, a navigation property the table
  has, a row of the right table, a parameter the function has, a value the
  column takes.
- **Import a Postman, Insomnia or Bruno collection** ([#230]). The Saved
  library's **Import** takes a Postman collection (v2.0 / v2.1), an Insomnia
  v4 export or a Bruno collection JSON, as well as a DRS export. A dialog
  lists each request with the mode it opens, or why it can't be imported,
  and saves the ones you pick; nothing is run. Each request is read the way
  a pasted cURL command is: a Dataverse Web API URL, a table in this
  environment, record ids that are GUIDs, a JSON body, and no credential
  headers. A leading `{{baseUrl}}`-style variable is read as the environment's
  address, so the requests run against the connection you're on. Other
  `{{name}}` placeholders are kept, and a value the file gives for one is
  saved as the request's own variable; the dialog names those it doesn't
  give. A collection DRS exported imports back to the same requests. Folders
  become a `Folder / Request` name, and a name already in the library gets a
  `(2)` suffix. A request that runs as another user, bypasses business logic
  or needed its address guessed is pointed out and isn't picked until you
  pick it. A variable value with a line break isn't imported, and neither is
  a secret, or a value whose name looks like a credential.
- **C# SDK and PowerShell (Xrm) code** ([#232]). Two new Code tab formats
  write the request as Dataverse SDK calls instead of an HTTP call.
  **C# SDK** uses `ServiceClient`: a `QueryExpression` for a query (with
  `$filter` as conditions and Dataverse query functions as their
  `ConditionOperator`), an `Entity` with `Create`, `Update`, `Upsert` or
  `Delete` for a write, `Associate` / `Disassociate`, and an
  `OrganizationRequest` for actions and functions. **PowerShell (Xrm)** does
  the same with the Microsoft.Xrm.Data.PowerShell module: FetchXML through
  `Get-CrmRecordsByFetch`, `New-CrmRecord`, `Set-CrmRecord`,
  `Invoke-CrmAction` and so on. With the table's metadata loaded, a lookup
  becomes an `EntityReference`, a choice an `OptionSetValue` and money a
  `Money`; the bypass and duplicate-detection headers become optional
  parameters, and an ETag a `RowVersion`. A request with no faithful SDK form
  (an `$expand`, a lambda, deep insert, a file's bytes, …) says why in the
  snippet, and the C# one sends the Web API request through `ExecuteWebRequest`.
- **Change tracking in Retrieve Multiple** ([#233]). The Prefer pane has a
  **Track changes** switch for tables with change tracking enabled (for any
  other table it's off and says why). Execute then sends
  `Prefer: odata.track-changes` with the annotations and the page size, and
  the results offer **Get changes**, which runs the response's
  `@odata.deltaLink` and shows the rows created, updated or deleted since. Each
  run's delta link replaces the last one, and **Copy delta link** copies it.
  Deleted rows show a **Deleted** badge with their id. Dataverse rejects
  `$filter`, `$orderby`, `$expand` and `$top` with change tracking, so each
  one blocks Execute with an advisory instead of being dropped. Every Code tab
  format sends the header; Xrm.WebApi can't, so that tab shows fetch, and
  Power Automate uses "Invoke an HTTP request".
- **Update one column, clear a column, and Upsert by alternate key now run**
  ([#225]). Execute used to refuse these three requests because ToolBox's
  typed calls can't send them; now each goes through ToolBox's `$batch` as a
  one-request batch, exactly as the Code tab shows it:
  `PUT <set>(<id>)/<column>` with `{ "value": … }`,
  `DELETE <set>(<id>)/<column>`, and `PATCH <set>(<key>='value',…)` with the
  Prefer and precondition you set. The result carries Dataverse's real status,
  so an alternate-key Upsert with `return=representation` says whether it
  created (201) or updated (200) the row and shows it, and a stale ETag is a
  412. ToolBox's own impersonation setting doesn't reach a `$batch` request;
  the `MSCRMCallerID` / `CallerObjectId` headers do (DRS sends them on the
  `$batch` itself, since Dataverse ignores them inside it), and the modes say
  so where you pick these shapes. Dataverse refuses `If-Match` on a single
  column's URL, so the Precondition pane says it doesn't apply to a
  single-column PUT or clear, and nothing is sent. ToolBox refuses a URL with
  some `%` characters in it, so an alternate-key value with `%` is stopped
  before sending, with a message saying to use the GUID.
- **Response headers for these three requests** ([#225]). Their results'
  **Headers** tab shows Dataverse's headers for the request (`etag`,
  `preference-applied`, …) and says they come from the `$batch` response,
  with the batch's own rate-limit headers in their own group. Other requests still say ToolBox doesn't expose headers. After an
  Upsert, **Use as If-Match** puts the returned ETag into the Precondition
  pane, so the next Send fails with 412 if the row has changed since.

### 🐛 Fixed

- **Opening a recent run in Execute Action or Execute Function** ([#459]).
  It loads the run asynchronously (it looks up the action first), and the
  saved request Save was targeting was put back before the load finished,
  so the load then pointed Save at the run instead. Save keeps targeting
  the saved request now.

- **Loading a saved request the mode refuses** ([#456]). A saved request
  whose table or action this environment doesn't have is refused, and the
  current request stays, but its own variables and tests had already been
  replaced by the refused entry's. They now come along only when the mode
  takes the entry.

- **An Associate runs before its target table is loaded** ([#230]). A
  loaded or imported Associate failed with "Pick at least one target" until
  a target was picked by hand, because the requests name the target table's
  entity set. The mode and Send now load that table first.
- **A variable can't add a request to a `$batch`** ([#227]). A request URL
  whose variable's value had a line break went into the batch as is, so the
  value could start another request. Batch now refuses a URL with a line
  break or control character.
- **A saved request with a `{{name}}` record id can be imported** ([#227]).
  The saved-requests import refused it as "isn't a GUID"; the value is
  checked when the request runs, as for one you saved here.
- **A stale ETag on an Upsert says so** ([#225]). A 412 for an ETag that no
  longer matched read "the record's existence state didn't match your
  selection", which is about create-only and update-only. It now says the ETag
  is stale.
- **A write DRS stops before sending says why** ([#225]). The result read
  "Failed · 400 Bad Request, see the JSON tab", as if Dataverse had answered.
  It now reads **Not sent** with the reason.
- **Manage Image asks for the table once** ([#429]). With no table picked, the
  preview's **Choose a table** only switched to Target, where an identical
  Step 1 card asked again. It now opens Target with the table list open, and
  Target shows no second card for the step.
- **Impersonating a user that doesn't exist says so** ([#431]). With
  `MSCRMCallerID` or `CallerObjectId` on, Dataverse answers 404 when that user
  isn't found, and the error card said "Record (or entity) not found", which
  points at the record. When the 404 names the impersonated user, the card
  now reads **Impersonated user not found**, names the header, and says to
  check the id in HTTP headers. A missing record still gets the usual 404.

### 🔧 Internal

- **Development dependencies with security advisories updated.**
  typescript-eslint 8.74.0, which brings minimatch 11 (GHSA-g3hv-75wg-m249,
  Dependabot alert 37), cross-spawn 7.1.2 (GHSA-ghv9-86vm-4v8m) and tar 7.5.21
  (outside GHSA-25mm-r35j-6hgm's range). They're lint and release tooling: the
  published package doesn't change.

- **Old betas and support releases keep their own ToolBox README** ([#446]).
  `configurations.readmeUrl` now reads the branch the version is released
  from: `release/X.Y` for a beta, `support/X.Y` for a support release
  (`npm run badges -- --support`, automatic on that branch), `main`
  otherwise. Release and support branches are kept, frozen, after their line
  moves on (RELEASING.md), so those links keep working. The release check
  knows the branch a PR targets: on `main` or `support/X.Y` only that
  branch's `readmeUrl` passes.

- **Groundwork for sending requests ToolBox's typed calls can't** ([#225]).
  The host bridge can now send one request as a one-part `$batch` and return
  Dataverse's real status, the operation's response headers and its body.
  The request path is made relative to `/api/data/v9.2/` (a second literal
  `?` is encoded, since ToolBox would drop what follows it), the part carries
  only the headers Dataverse doesn't assume (no credentials, no default
  `Accept` / `OData-*`, no JSON `Content-Type`), and a response too large for
  the `$batch` path (16 MB) or one ToolBox can't read gets its own message.
  No mode uses it yet, so nothing changes in the app.

[#225]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/225
[#232]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/232
[#227]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/227
[#230]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/230
[#231]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/231
[#267]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/267
[#456]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/456
[#459]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/459
[#446]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/446
[#233]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/233
[#429]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/429
[#431]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/431

## [1.7.1] - 2026-12-09

A security fix to 1.7.0. Nothing else changes.

### 🔒 Security

- **DOMPurify 3.5.1 in the Monaco editor** ([#469]). A new advisory, rated
  high, affects the DOMPurify that Monaco bundles, before 3.5.0: a
  `SAFE_FOR_TEMPLATES` bypass, where template expressions reassemble when
  sanitized output is parsed again (GHSA-hrxw-jjj6-2g2j, GHSA-qm7q-q8h9-jg8q).
  DRS's override now resolves it to 3.5.1, and `npm audit --omit=dev` reports
  0 again.

[#469]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/469

## [1.7.0] - 2026-12-01

A guided builder. Each request type says what it does and opens on its first
step ([#289], [#297]). Results get a summary line, a Columns menu and Open in
Dataverse ([#290], [#292], [#293]). The advisory chip says what to fix, and a
blocked Execute opens it ([#295]). One badge rule applies in every mode
([#296]), choosing a scope is one step ([#397]), and the header shows the
saved request's name ([#298]).

It was iterated through `1.7.0-beta.1` and `1.7.0-beta.2` (detailed below);
each tag was checked in Power Platform ToolBox 1.2.8 against a live
environment first.

It needs **Power Platform ToolBox 1.2.8 or later** ([#408]).

### ✨ Added

- **Each request type says what it does, and opens on its first step**
  ([#289], [#297]).
- **A summary line at the top of Results** ([#290]), a **Columns** menu
  ([#292]) and **Open in Dataverse** for a returned record ([#293]).
- **The advisory chip says what to fix, and a blocked Execute opens it**
  ([#295]).
- **The header shows the saved request's name**, with an **Unsaved** tag
  ([#298]).

### 🔄 Changed

- **Power Platform ToolBox 1.2.8 or later is required** ([#408]).
- **One sidebar badge rule in every mode** ([#296]), **clearer pane names**
  ([#301]) and **choosing a scope is one step** ([#397]).

### 🐛 Fixed since 1.6.0

The fixes from a review of this work ([#413]–[#422]), listed under
`1.7.0-beta.1` below, and each version's README showing its own badges
([#435]), under `1.7.0-beta.2`.

### ⚠️ Known issues

- **`$batch` continue-on-error:** ToolBox's `$batch` response parser fails when
  a failed request is followed by more requests. DRS explains it and suggests
  putting requests that might fail last ([#198]).
- **Execute modes on very large environments:** a `$metadata` document over
  16 MB can't load on ToolBox versions without
  [PowerPlatformToolBox/desktop-app#737](https://github.com/PowerPlatformToolBox/desktop-app/pull/737);
  DRS explains the limit ([#79]).
- **Binary modes** (file / image / attachment) compose the request and its
  code, but Execute returns 501 because ToolBox doesn't expose those
  operations.

[#79]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/79
[#198]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/198
[#289]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/289
[#290]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/290
[#292]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/292
[#293]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/293
[#295]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/295
[#296]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/296
[#297]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/297
[#298]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/298
[#301]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/301
[#397]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/397
[#408]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/408
[#413]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/413
[#422]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/422
[#435]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/435

## [1.7.0-beta.2] - 2026-11-21

The second 1.7.0 beta. The app is the same as 1.7.0-beta.1; the README on npm
and on ToolBox's details page now shows this version's own badges and
requirements ([#435]).

Still a **prerelease** on the npm `beta` tag, with the gold Insider icon.
It needs **Power Platform ToolBox 1.2.8 or later**.

### 🐛 Fixed

- **Each version's README shows its own badges** ([#435]). The badge images and
  the README ToolBox's details page reads (`readmeUrl`) came from `main`, the
  latest stable release. So npm's 1.7.0-beta.1 page showed "version 1.6.0",
  "Power Platform ToolBox ≥ 1.2.0" and "@pptb/types 1.2.7", although 1.7 needs
  ToolBox 1.2.8. The badges now point at the version's own git tag, and
  `readmeUrl` at the release branch for a beta (`main` for a stable release),
  because ToolBox's validator fetches it before the tag exists. `npm run badges`
  updates both for each release, and the release check fails when they're
  stale.

[#435]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/435

## [1.7.0-beta.1] - 2026-11-21

The first 1.7.0 beta: a guided builder. Each request type says what it does
and opens on its first step ([#289], [#297]). Results get a summary line, a
Columns menu and Open in Dataverse ([#290], [#292], [#293]). The advisory chip
says what to fix, and a blocked Execute opens it ([#295]). One badge rule
applies in every mode ([#296], [#417]), and choosing a scope is one step
([#397]). It also fixes the findings of a review of this work ([#413]–[#422]).

Still a **prerelease** on the npm `beta` tag, with the gold Insider icon.
It needs **Power Platform ToolBox 1.2.8 or later** ([#408]).

### ✨ Added

- **The header shows the saved request's name** ([#298]). Once a request is
  saved or loaded from Saved, its name sits next to the request type, with an
  **Unsaved** tag while it has changes. Click the name to rename it; Enter
  saves, Esc cancels. A request that was never saved shows nothing, and a long
  name truncates.
- **A first step in every request type's Builder** ([#297]). Until the first
  step is done, the Builder shows what the request does (the request-type
  picker's description), "Step 1 · Choose a table" (or choose an action, a
  function, a workflow, paste a next link, add requests, enter the parent
  email), and a button that opens that picker. Manage File and Manage
  Attachment now open on that step; Manage Image keeps opening on its preview,
  where the button leads to Target.
- **The advisory chip says what to fix, and a blocked Execute opens it**
  ([#295]). With blockers, the chip next to Execute reads "2 to fix" (warnings
  and notes keep the icon and count) and the drawer is titled "2 things to fix
  before you can send". Execute stays focusable while it's blocked: clicking
  it, or pressing Enter or Space on it, opens the drawer and announces the
  title to screen readers.
- **Open a returned record in Dataverse** ([#293]). "Open in Dataverse" opens
  the record's form in the model-driven app. It's on the Retrieve Single
  detail card, on write results that return a record (not after a delete),
  and in the Retrieve Multiple toolbar for one selected row. Inside ToolBox
  it opens in the browser profile set on the connection, so you're already
  signed in. Rows without a primary ID (aggregates, `$apply`) don't offer it.
- **Choose which columns Results shows** ([#292]). A Columns button in the
  results toolbar lists every column in the response, each with a checkbox.
  The choice is saved per table, so re-running the same table keeps it, and
  "Show all columns" brings them all back. The button reads "Columns · 4 of
  23" while some are hidden. CSV export and row search follow the grid's
  columns, and a column filter on a hidden column stops applying.
- **Each request type says what it does** ([#289]). The request-type picker
  shows one plain sentence under every type (for example "Get one record by
  its ID, with the columns and related rows you choose."), and each group has
  a tagline. Search matches the sentence too, so "alternate key" finds
  Upsert. Screen readers hear it as the option's description, after its name.
- **A summary line at the top of Results** ([#290]). Above the Grid / Detail,
  JSON and Headers tabs: the status, time and size, then for a list the rows on
  this page, the total (with `$count`) and whether more pages follow. It shows on
  every results view, including empty results, errors and Count only, and wraps
  in a narrow pane. The grid footer now keeps only the grid's own state: filters,
  expanded lines, loading more pages and the selection.

### 🔄 Changed

- **Power Platform ToolBox 1.2.8 or later is required** ([#408]). DRS
  declares `minAPI` 1.2.8 and builds against `@pptb/types` 1.2.8, as FetchXML
  Studio and Command Bar Studio do. DRS used to run on ToolBox 1.2.0 and check
  at runtime what the host could send (#273). Every supported host now sends
  request headers, the page size and `$batch`, so the code and copy for older
  hosts are gone:
  - the "Not sent by this version of Power Platform ToolBox" notices;
  - the Execute blockers for headers an older host would drop;
  - the read-before-update fallback;
  - the disabled All or nothing switch;
  - "Execute keeps `$top`".

  If you decline ToolBox's header prompt, a single-valued Associate /
  Disassociate still checks that the record exists before it updates it.
- **Clearer pane names; the first tab stays "Builder"** ([#301]). The Builder
  tab shows whichever pane the sidebar selects (Target, Field set, Headers…),
  so a name per request type (Body, Changes, Confirm…) would be wrong on every
  other pane. The tab keeps its name, and four labels say what they hold:
  - Execute Action, Custom API and Custom Action: **Pick an action**, **Pick a
    Custom API** and **Pick a custom action**, not "Pick oob action",
    "Pick custom-api action" and "Pick custom-action action";
  - Execute Workflow: the picker's sidebar section is **Workflow**, not
    "Target";
  - Merge: the first pane is **Target**, like the other modes, not
    "Merge entity type";
  - Manage Image Data: the preview pane opens with its title, **Image
    preview**.
- **Choosing a scope is one step, asked once** ([#397]). Without an entity
  scope, the first-run screen had three prompts saying the same thing: the
  scope button in primary blue, a tip pointing at it, and a "No entities listed
  yet" message with its own primary button. Now the scope button is always an
  outline button, like the rest of the header, and the Target pane's first-step
  card says **Step 1 · Choose a scope**, with the one button that opens it. The
  tip is gone. Execute stays the screen's primary action, as Fluent 2 asks.
- **One sidebar badge rule in every mode** ([#296]). A clause shows
  **required** when required data is missing, **!** when it's set but invalid
  (a bad GUID, a row with problems), and a checkmark when it's set and valid.
  The `?`, `⚠` and `req` badges some modes used are gone, so the same state
  looks the same everywhere and matches what the advisory drawer says.
  Retrieve Single now marks the record as **required** once a table is picked.

### 🐛 Fixed

- **Open in Dataverse opens the row you can see ticked** ([#413]). A row
  search or column filter that hides a selected row now drops it from the
  selection, so the footer count and Open in Dataverse agree with the rows
  on screen. Before, a hidden row could still be opened.
- **Loading the next page keeps the selection** ([#418]). Scrolling to the
  end of the grid loads more rows without clearing what you ticked, so Open
  in Dataverse stays on. A new run still clears it.
- **The summary says "total 5,000+" when Dataverse stopped counting**
  ([#414]). `$count` stops at 5,000 rows (500 for elastic tables); the
  summary now shows the plus sign and, on hover, the same explanation as the
  Count only view, instead of a total of exactly 5,000.
- **Copy as TSV follows the grid** ([#415]), like the CSV export: the columns
  shown, in their order and with their headers, the "(Raw)" columns, and only
  the rows the search lists. It used to copy every column in the response.
- **Next Link results remember columns per table** ([#416]). The grid now
  knows the table from the link's entity set, so hiding a column on one table
  no longer hides it on every other next link, and the rows offer Open in
  Dataverse.
- **The one badge rule in every mode** ([#417]). Merge (Master and
  Subordinate), Manage File, Manage Image, Execute Workflow, bound Execute
  Action and Function, Delete and Update show **required** for a missing
  record and **!** for an id that isn't a GUID, like Retrieve Single. Merge
  showed a checkmark for a bad id. The Parameters rows of Execute Action and
  Function, and Create's Field set, show **required** instead of "N req
  unset".
- **"Step 1 · Choose a scope" only when there's a table to choose**
  ([#420]). It no longer shows in a bound action's or function's Target
  pane, or once a loaded request has a table. Batch and ExecuteMultiple
  requests say in one line that tables are suggested once you choose a
  scope, with a link that opens it.
- **A blocked Execute takes keyboard focus to the drawer** ([#421]).
  Opening the "to fix" drawer from Execute (click, Enter or Space) moves
  focus to its first **Open** button, and Escape brings it back to Execute.
  Opening it from the chip doesn't move focus.
- **Smaller fixes** ([#422]):
  - The request-type description in the sidebar card is read by screen
    readers, not only shown on hover.
  - A write result's raw **Open** is now **Open Web API URL**, so it isn't
    confused with **Open in Dataverse** next to it.
  - Open in Dataverse isn't offered for intersect (N:N) tables, which have
    no form, and opens an activity row as its own type (email, task…) when
    the row has `activitytypecode`.
  - The summary shows sizes under 1 KB in bytes, and no size for an empty
    body (a 204), instead of "0.0 KB".
  - With columns hidden, the grid's "Filtered" line says hidden columns
    aren't searched.

### 🔧 Internal

- **Tests for the Results features** ([#419]). Component tests now render
  the grid (with a `ResizeObserver` stub that reports a size), the Columns
  menu, the toolbar's Open in Dataverse and Copy as TSV, the Open in
  Dataverse button and the write result's buttons, with regression tests for
  [#413], [#414], [#415], [#418] and [#421], and a table-driven test of the
  badge rule ([#417]).

[#289]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/289
[#290]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/290
[#292]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/292
[#293]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/293
[#295]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/295
[#296]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/296
[#297]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/297
[#298]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/298
[#301]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/301
[#397]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/397
[#408]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/408
[#413]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/413
[#414]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/414
[#415]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/415
[#416]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/416
[#417]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/417
[#418]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/418
[#419]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/419
[#420]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/420
[#421]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/421
[#422]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/422

## [1.6.0] - 2026-11-21

Productivity. Recent runs survive a reload or restart ([#226]). Throttled
requests are explained ([#269]). Retrieve Multiple can count only ([#272]).
The Code tab writes Python ([#270]), and a cURL command can be imported
([#271]). The JSON body editor and hand-typed URLs get suggestions from the
table's metadata ([#268]). Results suggest the next step ([#291]), and every
mode lists what blocks Execute ([#294]). The package is about half the size
and loads less at startup ([#236]).

It was iterated through `1.6.0-beta.1` (detailed below), which was checked in
Power Platform ToolBox 1.2.8 against a live environment. Since that beta, the
README renders on ToolBox's details page, and every tag is checked in ToolBox
first (listed here).

Request headers need **Power Platform ToolBox 1.2.7 or later**. On older hosts
a request with an impersonation header isn't sent, and DRS explains why.

### ✨ Added

- **Recent runs survive a reload or restart** ([#226]), with a searchable
  history per mode and environment.
- **Count only** in Retrieve Multiple ([#272]), **Python** code ([#270]) and
  **Import a cURL command** ([#271]).
- **Suggestions from the table's metadata** in the JSON body editor and in
  hand-typed URLs ([#268]).
- **Results suggest the next step** after 0 rows and errors, and **Copy
  error report** ([#291]).
- **Every mode lists what blocks Execute in Advisories** ([#294]).
- **Throttling is explained** ([#269]), and Retrieve all pauses instead of
  failing.
- **All or nothing for Associate and Disassociate** ([#224]).

### 🔄 Changed

- **A smaller, faster-loading package** ([#236]).

### 🐛 Fixed since 1.5.0

Listed under the beta below, plus the fix since it:

- **The README renders correctly on the Power Platform ToolBox details page**
  ([#412]). The Version badge was a link around an image, which ToolBox's
  README renderer shows as raw Markdown. It is now a plain image, and the
  release check flags any badge that isn't on a line of its own and any link
  around an image or code. Same fix as FetchXML Studio 1.5.1.

### 🔧 Internal

- **Every tag is checked in PPTB first** ([#385]). Each PR was checked in PPTB
  on its own build, but the build a tag publishes (every merged change plus the
  version bump, built by `release.yml`) wasn't run in PPTB until it was on npm.
  RELEASING.md's new *Before every tag* step loads the rehearsal's `package`
  tarball in PPTB, with a short smoke list, before any beta, stable or hotfix
  tag. The smoke test of the published beta before `latest` stays. Same step as
  FetchXML Studio.

### ⚠️ Known issues

- **`$batch` continue-on-error:** ToolBox's `$batch` response parser fails when
  a failed request is followed by more requests. DRS explains it and suggests
  putting requests that might fail last ([#198]).
- **Execute modes on very large environments:** a `$metadata` document over
  16 MB can't load on ToolBox versions without
  [PowerPlatformToolBox/desktop-app#737](https://github.com/PowerPlatformToolBox/desktop-app/pull/737);
  DRS explains the limit ([#79]).
- **Binary modes** (file / image / attachment) compose the request and its
  code, but Execute returns 501 because ToolBox doesn't expose those
  operations.

[#79]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/79
[#198]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/198
[#224]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/224
[#226]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/226
[#236]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/236
[#268]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/268
[#269]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/269
[#270]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/270
[#271]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/271
[#272]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/272
[#291]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/291
[#294]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/294
[#385]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/385
[#412]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/412

## [1.6.0-beta.1] - 2026-11-07

The first 1.6.0 beta. Recent runs survive a reload or restart ([#226]),
throttled requests are explained ([#269]), Retrieve Multiple can count only
([#272]), the Code tab writes Python ([#270]) and a cURL command can be
imported ([#271]). The JSON body editor and hand-typed URLs get suggestions
from the table's metadata ([#268]), results suggest the next step ([#291]) and
every mode lists what blocks Execute ([#294]). The package is about half the
size and loads less at startup ([#236]).

Still a **prerelease** on the npm `beta` tag, with the gold Insider icon.
Power Platform ToolBox **1.2.7 or later** is recommended.

### ✨ Added

- **The JSON body editor knows the table** ([#268]). In a field set's JSON view
  (Create, Update, Upsert, Bulk Write rows and entity parameters):
  - **Keys:** typing `"` lists the columns the form can set. Lookups are
    listed as their `@odata.bind` keys, one per target for Customer and other
    polymorphic lookups.
  - **Values:**
    - Choice, Status and State columns list their values with labels, for
      example `Accounting · 1`; typing a number narrows the list. Multi-select
      choices list theirs as strings.
    - A lookup key inserts `"/<entityset>(<guid>)"`, with the GUID selected.
  - **Hover:** a key shows its column's display name, type and whether it's
    required.
  - **Type check:** a value of the wrong JSON type is underlined, for example
    text in a Currency column. The check follows the same rules as switching
    back to the Form view, with one difference: a multi-select value given as
    an array is underlined too, because a JSON body is sent as typed and
    Dataverse wants `"1,2"`.

  With *Advanced Find only* on, columns Advanced Find hides aren't listed, but
  they still get hover text and type checks. Unknown keys and annotations
  aren't underlined, because the pane already lists them. The table's option
  values, lookup targets and date behaviour load when the JSON view opens, in
  one request per column type.

- **Hand-typed URLs get suggestions** ([#268]). The Batch custom request URL and
  Retrieve query options, the Paste OData URL dialog and Retrieve Next Link list
  what fits where the caret is:
  - **Path:** tables and unbound functions and actions, then a row's navigation
    properties and bound operations, or a table's `$count`.
  - **Query options:** option names, columns in `$select` and `$orderby`
    (lookups as `_<column>_value`), `asc` / `desc`, navigation properties in
    `$expand` and the options inside `$expand(…)`, for the nav's own table.
  - **`$filter`:** columns, `nav/column` paths, `contains` / `startswith` /
    `endswith`, then operators and `and` / `or`.

  The list opens as you type, not when you paste a URL. ↑ / ↓ move through it,
  Enter or Tab inserts, Esc closes it, and Ctrl+Space opens it again. *Advanced
  Find only* narrows it like the pickers. Lambdas (`any` / `all`) aren't
  suggested yet.

- **Results suggest the next step** ([#291]):
  - **0 rows:** **Edit $filter** opens the $filter, **Run without $filter**
    removes it from the builder and runs again (with **Restore $filter**
    afterwards), and **Copy request URL**.
  - **403:** the card names the missing privilege when Dataverse's message has
    one, for example `prvReadAccount` (Read access on account).
  - **401:** the card says to sign in to the connection again in ToolBox's
    Connection Manager.
  - **Unknown entity set** ("Resource not found for the segment …"): the card
    suggests the closest table in your entity scope. In Retrieve NextLink,
    **Use** fixes the URL.
  - **Every error**, including failed writes: **Copy error report** copies the
    method, URL, status, error code and message. It never includes request
    headers, so no credentials or impersonation ids.
- **Every mode lists what blocks Execute in Advisories** ([#294]). Create,
  Associate, Disassociate, Execute Action / Function / Workflow, Manage File /
  Image / Attachment, Predefined Query, `$batch`, Bulk Write and Bulk Delete
  used to explain a disabled Execute only in its tooltip. Now the blocker is
  in the Advisories drawer, like the read modes, and **Open** goes to the
  sidebar node that fixes it, for example the first unset required parameter
  or the first Bulk Write row with a problem. What blocks Execute is
  unchanged.
- **Open on any advisory shows the Builder and focuses the field** ([#294]),
  from any tab, in every mode.
- **Recent runs survive a reload or restart** ([#226]). Each mode keeps its
  runs against each environment: the last 200 runs, with the request, status,
  row count, duration and time. Response bodies are never kept, and neither
  are credential or impersonation headers.
  - Under Recent runs, **Show all** (or **Search runs**) opens the mode's
    history: search by URL, status or method, and click a run to restore it.
  - Settings → **Request history** turns it off (which also clears it) or
    clears it.
- **Throttling is explained** ([#269]). When Dataverse's service protection
  limits refuse a request (429: `0x80072322` requests, `0x80072321` execution
  time, `0x80072326` concurrent requests), the result names the limit and says
  what to do. Read results offer **Try again**; a failed write says it didn't
  run.
  - **Retrieve all** pauses instead of failing. The rows so far are kept, and
    **Continue** asks for the refused page again.
  - Waiting the exact `Retry-After` time needs response headers, which
    ToolBox doesn't pass through yet.
- **Count only in Retrieve Multiple** ([#272]). Under $count, **Count only**
  shows just the number of rows matching your $filter, with **Copy count**.
  It asks for one row with `$count=true` and reads `@odata.count`, because
  Dataverse rejects $filter on `<set>/$count` and ToolBox can't read that
  plain-text answer. Dataverse counts up to 5,000 rows (500 for elastic
  tables); past that, the result says more rows match. Pasting a `/$count` URL
  turns Count only on.
- **Python code** ([#270]). The Code tab has a **Python** format that sends
  the request with `requests`: the URL, your headers, and the body as a
  Python dict (or the file's bytes for an upload). Multi-request modes send
  each request in order on one session. In `$batch` and ExecuteMultiple,
  **Python (requests)** posts the multipart body. Put your token in
  `ACCESS_TOKEN`.
- **Import a cURL command** ([#271]). More actions (**…**) → **Import cURL
  command…** reads a pasted `curl` command, for example from your
  browser's Copy as cURL (bash or cmd) or DRS's own cURL code, and opens it
  in the mode that sends it, filled in but not run:
  - GET a table → Retrieve Multiple (the query is checked like Paste OData
    URL), GET a row → Retrieve Single.
  - POST to a table → Create, PATCH → Update with `If-Match` or Upsert
    without it, DELETE → Delete (a row or one column). The body opens in the
    field set's JSON view; Prefer, `If-Match` and the bypass headers fill
    their panes.
  - POST to an action → Execute Action, Custom API or Custom Action, with
    the body read into its parameters (row references and new rows
    included). A parameter it can't read is refused, not sent as null.
  - POST `$batch` → `$batch`, with change sets kept.
  - `Authorization`, cookies and browser headers are left out, and the
    dialog lists what was left out or changed. Functions, associations,
    alternate keys and file uploads aren't imported yet.
- **All or nothing for Associate and Disassociate** ([#224]). With two or
  more targets on a one-to-many or many-to-many relationship, turn on **All
  or nothing** under the target records to send their requests as one
  `$batch` change set. If any target fails, Dataverse rolls back the rest, so
  nothing is linked or unlinked; the results list the failed target and mark
  the others **Not applied**. A change set holds at most 1,000 requests. It's off by default: each target
  is still sent on its own, and a failure leaves the targets before it
  changed. The Code tab follows the choice: with it on, fetch, Python, C#,
  PowerShell and cURL post one `$batch`, and `Xrm.WebApi.executeMultiple`
  nests the requests in a change set. Needs Power Platform ToolBox 1.2.7 or
  later; on an older ToolBox the option is unavailable and the requests go
  one at a time.

### 🐛 Fixed

- **Screen readers and speech input get the right names; status and URL
  colours are readable** ([#387]):
  - Each results row's checkbox is named after the record (or its row
    number), like the header's **Select all rows**.
  - Recent runs, and the rows in run history, are named by what they show
    ("GET just now · 200 · 3 rows") and then their URL, so speech users can
    say what they see. So are the buttons whose tooltip used to rename them
    (**Saved**, **Refresh**, **Copy URL**, **Copy ID**, **Open**, **Copy**,
    **Save** in the Code tab, **Paste** and **Clear** in Retrieve NextLink,
    and a binary file's **Change**): the tooltip now describes the button.
    In the $filter editor, **NOT** is named by its text and the query
    function picker has a name.
  - The status pill ("200 OK · 82 ms") is a Fluent filled badge, as the
    design specifies, with a check on success, and its time is no longer
    faded.
  - The purple of the URL bar's `$select`, `$filter`, … names and the
    $filter editor's function labels follows the theme as the design pairs
    it: a shade deeper in light, the lighter "relate" purple in dark (it
    stayed the light-theme purple before). The ƒ badge is dark violet in
    dark.
  - The selected **AND** / **OR** is a Fluent primary button: brand blue
    with white text in Retrieve modes, the mode's colour elsewhere. In dark it
    was white on a light tint.
  - All of these meet 4.5:1 contrast in light and dark.
- **Execute Function no longer lists query functions** ([#384]). `Last7Days`,
  `Contains`, `Between` and the other `$filter` query functions only work
  inside a `$filter`, and the picker was meant to hide them. It missed them
  because Dataverse declares them unbound.
- **JSON bodies are checked in the PPTB VS Code extension** ([#255]). The
  extension serves DRS's files from another origin than the page, so
  Monaco's workers couldn't start. The JSON editors then showed no error
  squiggles and offered no formatting or folding, and threw an error on
  every edit. Where a worker can't start, the same code now runs on the
  page. That includes a worker that fails after it was created, for
  example one a host's CSP forbids, or one whose file is gone after DRS
  updated while open. ToolBox desktop still uses real workers.
- **Update and Upsert results show what came back** ([#224]). A 204 used
  to show a made-up `{"@odata.context": "update"}` body in the JSON tab;
  now it shows none. ToolBox's update passes no row back, even with
  `Prefer: return=representation` (Upsert's default), so the result says so
  and points to **Retrieve this record**.
- **Retrieve NextLink names the right table** ([#224]). The table came from
  trimming the entity set's plural (`mailboxes` became `mailboxe`); now it's
  looked up in the environment's entity list, and left blank when unknown.
- **Manage Image's preview has a sidebar entry** ([#224]). The pane with the
  operation banner, the 144×144 preview tile and the pipeline had no sidebar
  item: once you left it, only loading a request (or **Open** on _Image
  operations run externally_) brought it back, so the picked record's
  initials on the tile went unseen. A **Preview** section now heads the
  sidebar, named after the picked record and badged with its initials, and
  **Open** highlights it.

### 🔄 Changed

- **A smaller, faster-loading package** ([#236]). The npm package is about
  1.8 MB (6.7 MB unpacked), down from 3.6 MB (14.5 MB), and DRS loads less
  at startup:
  - The editors load only the languages DRS shows (JSON, FetchXML and the
    Code tab's formats) instead of all of Monaco's: its TypeScript, CSS and
    HTML language services (~7.6 MB of workers) and ~80 language files are
    gone.
  - Every mode except Retrieve Multiple, the one DRS opens on, loads the
    first time you pick it, as do the Code tab, the cURL import and the
    write-result card. The startup bundle is ~1.7 MB, down from ~2 MB.
  - The editors still highlight every Code tab format, and JSON is still
    checked, formatted and folded. The JavaScript in the Code tab's Editor
    playground loses what TypeScript's language service gave it: error
    squiggles, completions, hover and formatting.
  - CI fails the build if the package, or its startup bundle, grows past
    its budget, or if an unused Monaco worker comes back.

### 🔧 Internal

- Executor clean-ups ([#224]): one `API_VERSION` constant, matching the
  `v9.2` ToolBox calls; unused exports and `void` import keepers removed;
  the executor's module header describes what it does today. Manage
  Image's preview tile takes its initials from the picked record instead of
  a fixed `?`.
- `src/mock/` is renamed for what it holds ([#224]): the table registry and
  CSDL action types are in `src/metadata/`, the environment in `src/env/`.
  No behaviour change.
- One header composition ([#244]): Create, Update, Upsert, Delete, Merge
  and Bulk Write, the collection exports and `$batch` all build the
  precondition, duplicate-detection and bypass headers in
  `engine/requestHeaders.ts`, so Execute, the Code tab and exports can't
  drift apart. A test checks they match.
- One Recent-runs push ([#244]): every mode adds its run with `addRun`,
  which stamps the id and time and keeps the list at `RECENT_SHOWN`.

[#224]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/224
[#244]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/244
[#236]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/236
[#255]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/255
[#268]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/268
[#291]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/291
[#294]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/294
[#226]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/226
[#269]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/269
[#272]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/272
[#270]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/270
[#271]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/271
[#384]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/384
[#387]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/387

## [1.5.0] - 2026-11-07

Writes ask before they're sent, naming the environment, and Production gets a
safe mode that's on by default ([#241]). Read and execute requests send their
headers, and impersonation is never dropped silently ([#109]). The entity scope
moves from Settings to a button in the header ([#42]). Ids, names and filter
values are checked and typed before they go into a URL ([#221]). The sidebar
works with a screen reader and the keyboard ([#243]).

It was iterated through `1.5.0-beta.1` (detailed below). Since that beta, the
Insider icon, the README badges and the release workflow changed (listed here).

Request headers need **Power Platform ToolBox 1.2.7 or later**. On older hosts
a request with an impersonation header isn't sent, and DRS explains why.

### ✨ Added

- **Writes ask before they're sent**, naming the environment and its type, and
  **Production safe mode** is on by default ([#241]).
- **The entity scope is a button in the header** ([#42]).
- **Read, Execute Function, Associate / Disassociate and Bulk Delete Job send
  their headers**, and impersonation is never dropped silently ([#109]).
- **Execute Custom API and Custom Action list your own operations first**.

### 🛡️ Security and data safety

- **Ids, names, filter values and function parameters are checked and typed**
  before they go into a URL, and imported saved requests are checked deeply
  ([#221]).

### 🐛 Fixed since 1.4.0

Listed under the beta below. Among them: the sidebar with a screen reader and
the keyboard ([#243]), expired metadata that was served as fresh ([#334]), and
choosing a file no longer reads it into memory ([#222]).

### 🔄 Changed

- **The Insider icon's gold corner is bigger, deeper gold and flush with the
  corner** ([#363]). The old stamp's right point sat inside the hexagon's edge,
  leaving a thin blue gap, and the light gold faded at small sizes. The stamp
  now fills the corner, about 1.5 times larger, in two tones of gold
  (`#CC8A00` and `#F2A100`) split on the same diagonal as the blue.
  Prerelease builds only; the release icon is unchanged. Same change as
  FetchXML Studio.
- **The README's badges show in the ToolBox** ([#373]). Power Platform ToolBox
  shows a tool's README in a window that only loads images from GitHub, so the
  `img.shields.io` badges didn't appear there. They're now SVG files in
  `assets/badges/`, linked from `raw.githubusercontent.com` as in Command Bar
  Studio and FetchXML Studio, and generated from `package.json` by
  `npm run badges`: version, Power Platform ToolBox ≥ 1.2.0, `@pptb/types`,
  React, TypeScript, Fluent UI and license. The version badge links to npm, in
  place of the npm `latest` and `beta` badges. The links point at `main`, so
  the ToolBox shows them from the 1.5.0 release on.

### 🔧 Internal

- **Releases check what they must update** ([#372]). A new `check-release.mjs`
  runs in CI (every PR, and pushes to the long-lived branches) and in the
  release build. It fails when any of these don't match `package.json`'s
  version:
  - the version's shape (`X.Y.Z`, `X.Y.Z-beta.N` or `X.Y.Z-rc.N`);
  - `package-lock.json`;
  - the CHANGELOG (a dated `[X.Y.Z]` section with entries, under a single
    `[Unreleased]`);
  - after the build, the bundled icon (the Insider icon for pre-releases).

  The GitHub Release notes are built by the same script: the PPTB requirement,
  the CHANGELOG section and a link to the full CHANGELOG, then GitHub's PR
  list. A release no longer falls back to a PR list alone when the section is
  missing, because the check fails first. RELEASING.md gains a table of what
  every release changes and an *After every release* checklist, and forward
  merges now keep the higher version. Ported from FetchXML Studio's check.
- **The release check covers the README badges** ([#373]): the files in
  `assets/badges/` match `package.json`, the README shows them, and no README
  image comes from `img.shields.io`.
- **The release workflow is hardened** ([#376]), as FetchXML Studio's was.
  - **Separate jobs:** `release.yml` is split into `build`, `publish` and
    `github-release`. The job that installs and runs the dependencies
    (`npm ci --ignore-scripts`, no cache, tests, build) only reads the
    repository. Only `publish` can get the npm OIDC token, only for a tag push,
    and it installs no project dependencies: it publishes the tarball `build`
    packed. Only `github-release` can write to the repository.
  - **More checks before publishing:** the release build now also runs the
    runtime audit, lint and the root-absolute asset check, so a tag on a commit
    that skipped CI can't publish. The package-contents check now runs on the
    tarball that gets published, not a dry-run pack.
  - **Pinned versions:** npm is pinned to 11.21.1 instead of `npm@latest`, and
    Node to 24.22.0. Actions are pinned by commit SHA (checkout v7.0.1,
    setup-node v7.1.0, upload-artifact v7.0.2, download-artifact v8.0.2), each
    at least 14 days old.
  - **Rehearsal:** running the workflow by hand runs every check and
    `npm publish --dry-run`, with no npm token and no GitHub Release. A stable
    version that isn't on `main` yet rehearses as `latest`, with a warning.
  - **`latest` can't move back:** a stable tag gets `latest` only for main's own
    version line, and a `support/X.Y` commit is checked first. Support branches
    merge forward into `main`, so before this, a support release first published
    (or retried after a failed publish) once its commit had reached `main` would
    have gone to `latest`.
  - **CI** uses the same Node and action pins and `npm ci --ignore-scripts`,
    doesn't keep the checkout's token, and runs the runtime audit.
  - **RELEASING.md** covers the jobs, the pins, re-runs and rehearsals; how to
    bring a `support/X.Y` cut from an older tag onto this workflow before its
    first tag; and the recommended `publish` environment and `v*` tag ruleset.

### ⚠️ Known issues

- **`$batch` continue-on-error:** ToolBox's `$batch` response parser fails when
  a failed request is followed by more requests. DRS explains it and suggests
  putting requests that might fail last ([#198]).
- **Execute modes on very large environments:** ToolBox can't load a
  `$metadata` document over 16 MB until a ToolBox release includes
  [PowerPlatformToolBox/desktop-app#737](https://github.com/PowerPlatformToolBox/desktop-app/pull/737);
  DRS explains the limit ([#79]).
- **ToolBox VS Code extension:** Monaco's workers may run on the main thread,
  so JSON IntelliSense may not work there ([#255]).
- **Binary modes** (file / image / attachment) compose the request and its
  code, but Execute returns 501 because ToolBox doesn't expose those
  operations.

[#42]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/42
[#79]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/79
[#109]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/109
[#198]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/198
[#221]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/221
[#222]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/222
[#241]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/241
[#243]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/243
[#255]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/255
[#334]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/334
[#363]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/363
[#372]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/372
[#373]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/373
[#376]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/376

## [1.5.0-beta.1] - 2026-10-30

The first 1.5.0 beta. Writes now ask before they're sent, naming the
environment, and Production gets a safe mode that's on by default ([#241]).
Read and execute requests send their headers, and impersonation is never
dropped silently ([#109]). The entity scope moves from Settings to a button in
the header ([#42]). Ids, names and filter values are checked and typed before
they go into a URL ([#221]). There are also accessibility, metadata-cache and
copy fixes, and 272 new tests for the write path.

Still a **prerelease** on the npm `beta` tag, with the gold Insider icon.
Power Platform ToolBox **1.2.7 or later** is recommended: older hosts can't
send request headers, so a request with an impersonation header isn't sent
on them.

### ✨ Added

- **The entity scope is a button in the header** ([#42]), after the request
  type, instead of Settings → Query Scope. It reads **Choose scope** until you
  pick one, then the scope itself (`Contoso › Sales Core v1.2.0`, `+1` for
  more, or **All entities**), with the full list as a tooltip when it's cut
  off. Its popover holds the entity source, publishers, solutions and
  Advanced Find only, and changes apply right away, per environment as
  before:
  - removing a publisher also removes its solutions;
  - solutions are grouped Unmanaged / Managed, show `Name vX.Y.Z`, and search
    matches the name, unique name or version;
  - on first run a tip points at the button, once per environment;
  - without a scope, the entity picker is disabled and reads "Choose a scope
    to list entities", and the pane's **Choose scope** opens the popover. With
    one, it counts the entities in scope.

  The same design as FetchXML Studio's and Command Bar Studio's. Settings
  keeps a pointer to the button.
- **Writes ask before they're sent** ([#241]). The confirmation names the
  target: the environment (connection name, URL and type, with Production
  highlighted), the operation, the table and the scope. Execute and Ctrl+Enter
  both go through it.
  - Merge, Execute Action / Custom API / Custom Action, Execute Workflow, Bulk
    Write, `$batch` and ExecuteMultiple with writes, and multi-target
    Associate / Disassociate always ask.
  - Create, Update, Upsert, Delete and single-target Associate / Disassociate
    ask on a Production connection.
  - On Production, and for more than 100 records (or batch writes) anywhere,
    you type the table (or operation) name before the button enables.
  - If the connection changes while the confirmation is open, nothing is sent.
  - The Bulk Delete Job confirmation names the environment too.
- **The header shows the connection and its environment type** inside
  ToolBox too, with Production in red ([#241]).
- **Production safe mode** in Settings → Safety, on by default ([#241]).
- **README: "What this tool changes"** lists every request that changes data,
  when it asks, and what DRS stores locally ([#241]).
- **Read, Execute Function, Associate / Disassociate and Bulk Delete Job
  requests send their headers** ([#109]). The Headers pane says which rows
  Execute sends and marks the rest as Code tab only. Later pages of a
  Retrieve Multiple send the first page's headers, so they run as the same
  user. It's an allow-list, so a plain read still sends none and never asks
  for consent:
  - impersonation (`MSCRMCallerID`, and a new `CallerObjectId` preset for
    the Microsoft Entra object id) in all of them;
  - `If-None-Match` and `Consistency` on reads. A matching etag shows as
    **304 Not Modified**, not as an error;
  - the bypass headers on Associate / Disassociate.
  The page size's `Prefer` still keeps ToolBox's
  `odata.include-annotations="*"`; other preferences stay in the Code tab.
- **Impersonation is never dropped silently** ([#109]).
  - On a ToolBox older than 1.2.7, which can't send headers, a request with
    an impersonation header isn't sent, instead of running as you. The same
    goes for Associate / Disassociate with a bypass header.
  - Both impersonation headers at once, or the presets' all-zero
    placeholder, aren't sent either.
  - A declined header prompt on Associate / Disassociate asks once and sends
    nothing, rather than falling back to a request without your headers.
- **Execute Custom API and Custom Action list your own operations first**
  ([#248]). A Dynamics org has well over a thousand of them, nearly all
  Microsoft's. The Operation list now groups them:
  - **Your org & ISVs** first, **Microsoft** below. Nothing is hidden, and
    search covers both groups (publisher names too).
  - Each one shows its solution's publisher, and so does the summary card.
  - The Scope list counts your own operations per scope ("12 ops, 2 yours").
  - Execute Action (WinOpportunity, QualifyLead, …) is unchanged.

### 🐛 Fixed

- **The sidebar works with a screen reader and the keyboard** ([#243]). It
  announced itself as a tree, but arrow keys did nothing, nested clauses
  were read as top-level ones, and every parent said "expanded" although
  nothing collapses. It's now a "Request structure" navigation landmark:
  - each section has a heading and is a list named by it, and nested
    clauses (an `$expand` relationship's clauses, required parameters, Bulk
    Write rows) are nested lists, so their level is read;
  - Tab moves between clauses, Enter or Space opens one, and the open one
    is marked as current;
  - the chevrons, which looked collapsible but weren't, are gone;
  - the "modified" marker and the ✓ badge are read out;
  - keyboard focus shows a ring inside the sidebar;
  - the table name after an expanded relationship (`primarycontactid →
    Contact`) has enough contrast to read.
- **Small labels are readable again** ([#330]). Badges such as "req",
  "null", "File", "max 32 MB", "soon", "lookup" and the Results count used
  Fluent's extra-small size, a 10px dot, so their text spilled out or was
  cut off. They now use the small size, as the sidebar badges do since
  [#200].
- **Expired metadata is refetched, not served as fresh** ([#334]). The table
  list, and the columns of a table not yet loaded this session, are cached
  for an hour. When that hour is up and they're fetched again, other pickers
  now wait for the fetch instead of getting the old data, and a failed fetch
  is retried on the next use instead of the old data counting as fresh for
  another hour.
- **Retrieve Multiple's checks run once the table's columns arrive**
  ([#347]). A saved request loaded before its table's metadata showed no
  advisories, and Execute wasn't blocked for a query Dataverse rejects, until
  you changed something.
- **Save and the Saved library use the current request and environment**
  ([#347]). The header kept calling the handlers from when the mode last
  published them, so they could read old data. Loading a saved Retrieve
  Multiple request whose table this environment doesn't have now says so,
  even when the table list arrived after the mode opened.
- **Text follow-ups** ([#317]):
  - Associate and Disassociate say "Target record" when one target is
    picked or the relationship takes only one, in the pane and the sidebar,
    and "Target records" otherwise.
  - An action or function that returns `Collection(<type>)` lists one item's
    properties when the type is known, and a Custom API response with a
    publisher prefix (`msdyn_ActivateProcessesResponse`) lists its
    properties and is labelled complex, instead of being described as an
    entity. On a Dynamics org that's several hundred operations.
- **Copy buttons go through ToolBox and say whether they worked** ([#242]).
  Inside ToolBox, the webview can refuse the browser clipboard, and a
  refused copy did nothing at all: you then pasted whatever was on the
  clipboard before. Every Copy button (URL bar, Code tab, results, write
  result, previews, Power Automate, …) now uses ToolBox's own clipboard
  inside ToolBox (the browser's outside it), and confirms the copy with a
  short "Copied" note or on the button itself. When it fails, it says
  "Couldn't copy" and what to do instead. Retrieve NextLink's Paste says
  when the clipboard can't be read.
- **Choosing a file no longer reads it into memory** ([#222]). Manage File,
  Image and Attachment Data keep the file's name, size and type only: Execute
  can't send binary content from inside ToolBox, and the Code tab uses a
  placeholder for the bytes, so a large file used to freeze the tool for
  nothing. Manage Image previews the chosen image through an object URL (up
  to 5 MB). A pasted base64 body is capped at 10 MB, with a message.
- **Non-ASCII file names work in generated upload code** ([#222]). The
  `x-ms-file-name` header only takes ASCII (and `fetch` / XHR throw on such
  a header), so a name like `报告.pdf` or `Résumé.docx` travels as the
  `x-ms-file-name` query parameter instead, as Microsoft documents, in both
  the single-request and chunked uploads.
- **Invalidating one table's metadata now refetches it** ([#335]). The next
  read used to return the old table from the in-memory registry. Nothing
  invalidates a single table yet, so this changes nothing you can see today.
- **"Advanced Find only" works, and is off by default** ([#44]), matching
  FetchXML Studio:
  - Off: the table, column and relationship pickers offer everything.
  - On: they offer only what Advanced Find shows (`IsValidForAdvancedFind`).
    Image and File columns are always offered.
  - Metadata now loads unfiltered, and only the pickers are scoped, so a
    column already in a request keeps working either way. Before, the switch
    did nothing, and columns and relationships that Advanced Find hides were
    never offered.
  - The read pickers still never offer columns that can't be read, and new
    sorts, filter rules and functions start on a column the picker offers.
  - The Create form doesn't treat columns Advanced Find hides (such as
    `owneridtype`) as required, as before.
  - A setting saved by an earlier version is reset to off once.
  - Loading a saved request, pasting a URL and a batch item's entity set
    check the table against every table, so a saved request for a table
    outside the Query Scope loads instead of being reported missing.
- **Ids and names are checked before they go into a URL** ([#221]). A record
  id must be a GUID, and a navigation property or column name a plain name,
  before Execute enables. This applies in Associate, Disassociate, Execute
  Action / Function / Workflow, Predefined Query and the file, image and
  attachment modes. The other modes already checked. The executor refuses
  them too, so a value like `x)/other_nav` can't send a different request.
- **A query function on a related table's column is caught inside `any` /
  `all` too** ([#336]). Dataverse rejects a function such as `EqualUserId`
  whose column runs through a relationship
  (`PropertyName='parentcustomerid_account/ownerid'`). Outside a lambda
  this already blocked Execute with an explanation; inside one it wasn't
  checked, so the request was sent and failed.
- **Filter values are typed** ([#221]). A number, GUID or date column's
  value goes into `$filter` unquoted only when it is one. Anything else is
  quoted and escaped, and Execute is blocked with a message naming the value,
  instead of a Dataverse 400. The DateTime fallback now escapes quotes. The
  same applies to the Dataverse query functions (`LastXDays`, `Under`, …),
  `$expand` inner filters and Bulk Delete Job. Filter column, lambda and
  `$expand` names must be names too. EntityName columns (`objecttypecode`)
  are now compared as strings, as the Web API expects.
- **Execute Function parameters are typed the same way** ([#221]). GUID and
  date values go into the URL unquoted only when they are one, and record
  references are escaped.
- **Imported saved requests are checked deeply** ([#221]). Entries whose
  ids, names or query trees would change the URL are skipped, and the import
  status says which and why. Copying or moving from another connection's
  library applies the same check.
- **Retrieve Single no longer turns on `If-None-Match: null`** by default
  ([#109]). Execute sends that header now, and `null` never matches an etag;
  saved requests that have it still run without it.
- **Time zone independent times in a DST gap keep their digits** ([#337]).
  Such a time is stored as typed, with no conversion. When it fell in the
  hour your clocks skip (02:30 on a spring-forward day), the results grid and
  the Update / Merge comparison showed it an hour later, and changing only
  its date, or just clicking into the time picker and out, sent the later
  time. The time picker itself still shows it an hour on, because it can
  only hold a local time.
- **Exported URLs encode spaces** ([#221]). Postman, Insomnia and Bruno
  collections, cURL / fetch / XHR / C# / PowerShell code and the HTTP-action
  URIs write `%20`. The URL bar still shows spaces.

### 🔧 Internal

- **Release model leftovers** ([#197]):
  - `.github/dependabot.yml` sends grouped weekly updates into `dev` with a 14-day
    cooldown, the same policy as FetchXML Studio and Command Bar Studio.
    `RELEASING.md` describes it.
  - `SECURITY.md` has the shared supported-versions table.
- **Alternate-key column types go through the shared type lookup**
  ([#318]). Key columns typed separately (#64) now resolve the way every
  other column does, Image and File included. No visible change: a key
  column can't be an Image or File column.
- **Saved-request tests no longer re-import the store per test** ([#319]).
  The store's startup (credential scrub, then read) is one function,
  `startSavedStore()`, that the module runs at load and the tests call
  directly. Those tests went from about 415 ms to about 20 ms each, so
  they no longer time out when several test runs share the machine. One
  test still loads the module afresh to check the startup wiring.
- **ESLint and a package check in CI** ([#273]), as in FetchXML Studio and
  Command Bar Studio:
  - `npm run lint` runs ESLint (recommended JS / TypeScript rules, React
    hooks, jsx-a11y) with no warnings allowed, in CI. It also stops direct
    `navigator.clipboard` use (#242). Fixing its findings removed dead code
    and caught a crash: the `$apply` editor called two hooks after an early
    return, so React threw when a table's metadata arrived after the
    editor first rendered.
  - CI and the release workflow check what `npm pack` would publish: the
    files ToolBox needs, no sources or source maps, and a size budget.
  - `npm run finalize-package` is gone; CI and the release workflow cover
    it. `minAPI` stays at 1.2.0: DRS detects what the host can do at
    runtime.
- **Tests for the write path** ([#235]): 272 new tests, 804 in all.
  - A parity test checks, mode by mode, that Execute sends exactly what the
    Code tab shows: method, URL, body and headers, apart from the documented
    differences (headers the host builds, the reads' allow-list and page
    size).
  - The write executors' refusals: PUT of one column, alternate-key Upsert,
    single-property Delete, unsafe ids, and impersonation on an older
    ToolBox.
  - Modules that had no tests: date and time values, the bypass headers,
    workflow arguments, request validation, the query advisories, mode
    drafts, the metadata cache and provider, and the ToolBox bridge's events.

[#197]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/197
[#42]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/42
[#347]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/347
[#330]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/330
[#242]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/242
[#317]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/317
[#334]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/334
[#235]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/235
[#273]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/273
[#319]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/319
[#318]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/318
[#248]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/248
[#335]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/335
[#222]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/222
[#44]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/44
[#336]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/336
[#109]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/109
[#221]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/221
[#337]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/337
[#241]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/241

## [1.4.0] - 2026-10-30

The first stable release since 1.1.4, and the biggest so far. The work planned
for v1.2.0, v1.3.0 and v1.4.0 ships together, so there are no 1.2.x or 1.3.x
releases. It was iterated through `1.4.0-beta.1` to `1.4.0-beta.3` (detailed
below), and each beta was verified end to end in Power Platform ToolBox
against live Dataverse environments.

Request headers and page sizes on Execute need **Power Platform ToolBox 1.2.7
or later**. On older versions DRS keeps working and explains what can't be
sent.

### ✨ Added

- **Four new modes:** Bulk Write (`CreateMultiple` / `UpdateMultiple` /
  `UpsertMultiple`), Bulk Delete Job, `$batch` (change sets with `$n`
  references) and ExecuteMultiple ([#8], [#10], [#9], [#11]).
- **Request headers through ToolBox 1.2.7+:** the Headers pane, `Prefer`
  (page size, annotations) and `If-Match` are sent on Execute, and the write,
  Execute Action and Execute Workflow modes send impersonation and bypass
  headers, after a one-time approval in ToolBox ([#43], [#23], [#266]).
- **A reworked results grid:** paging that honours your page size, Retrieve all
  that pauses every 50,000 rows, CSV / JSON export and Copy as TSV ([#12],
  [#219], [#223]).
- **A portable saved-request library:** export / import, other connections'
  libraries, and requests that never overwrite or silently lose each other.
- **Smaller additions:** an OpenAPI 3 document in the Code tab, Recent runs that
  restore a request, Predefined Query over a row's related records, and Execute
  Workflow's declared input arguments ([#28], [#2], [#5], [#4]).

### 🔄 Changed

- **Update sends `If-Match: *` by default** on ToolBox 1.2.7+, so an Update of a
  record that doesn't exist fails instead of creating it.
- **Execute Custom API / Custom Action list every operation by type**, and each
  mode keeps its unsaved request when you switch modes.
- **In-app dialogs** replace the browser's native confirm / alert boxes, and
  errors show the real status.
- **Faster startup:** Monaco and the less-used modes load on demand.

### 🛡️ Security and data safety

- **Credential headers are never sent, saved or exported** ([#217]).
- **CSV export and Copy as TSV neutralise spreadsheet formulas** ([#239]).
- **The Monaco editor bundles DOMPurify 3.4.17**, and CI and the release
  workflow check it.
- **Writes can't create records by accident:** Update and single-valued
  Associate / Disassociate guard against it on every ToolBox version.

### 🐛 Fixed since the last stable release

Dozens of fixes, listed under each beta below. The ones found while testing the
betas:
- Manage Image Data and Manage File Data list their columns ([#305]).
- Malformed ETags are caught before they're sent ([#264]).
- A startup race that could leave DRS without a connection ([#281]).
- Execute Workflow can retry a failed workflow list ([#306]).

### ⚠️ Known issues

- **`$batch` continue-on-error:** ToolBox's `$batch` response parser fails when
  a failed request is followed by more requests. DRS explains it and suggests
  putting requests that might fail last ([#198]).
- **Execute modes on very large environments:** ToolBox 1.2.7 and 1.2.8 can't
  load a `$metadata` document over 16 MB. The fix is merged in ToolBox
  ([PowerPlatformToolBox/desktop-app#737](https://github.com/PowerPlatformToolBox/desktop-app/pull/737));
  until a ToolBox release includes it, DRS explains the limit ([#79]).
- **ToolBox VS Code extension:** Monaco's workers may run on the main thread,
  so JSON IntelliSense may not work there ([#255]).
- **Tool icon:** ToolBox draws SVG tool icons as a single-colour mask until
  [PowerPlatformToolBox/desktop-app#738](https://github.com/PowerPlatformToolBox/desktop-app/pull/738)
  ships ([#25]).
- **Sidebar keyboard navigation:** the clause tree has no arrow-key model yet
  ([#243]).
- **Binary modes** (file / image / attachment) compose the request and its
  code, but Execute returns 501 because ToolBox doesn't expose those
  operations.

[#2]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/2
[#4]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/4
[#5]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/5
[#8]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/8
[#9]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/9
[#10]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/10
[#11]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/11
[#12]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/12
[#23]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/23
[#25]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/25
[#28]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/28
[#43]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/43
[#79]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/79
[#198]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/198
[#217]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/217
[#219]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/219
[#223]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/223
[#239]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/239
[#243]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/243
[#255]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/255
[#264]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/264
[#266]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/266
[#281]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/281
[#305]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/305
[#306]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/306

## [1.4.0-beta.3] - 2026-10-27

The third 1.4.0 beta fixes what a full regression pass on beta.2 turned up
([#304]). The headline fix: Manage Image Data and Manage File Data can pick
columns again. The rest are smaller fixes to error handling, wording and
the saved-request library.

Still a **prerelease** on the npm `beta` tag, with the gold Insider icon.
Every fix was verified in Power Platform ToolBox 1.2.8 against a live
Dataverse environment.

### 🐛 Fixed

- **Manage Image Data and Manage File Data list their columns again**
  ([#305]). Image and File columns report the type `Virtual` and aren't
  Advanced Find-eligible, so DRS dropped them, and both modes said the table
  had no Image or File columns, even Account's `entityimage`.
  - They're now loaded in the same metadata request, and `entityimage` can
    also be used in `$select`.
  - Each column's size limit and full-size image setting come from the
    environment, so upload size checks use the column's real limit, and the
    table's primary image is marked as thumbnail-only.
  - **Order by** doesn't offer Image or File columns, which can't be sorted
    on.
  - A required Image or File column no longer blocks Create or Bulk Write.
    Those columns are uploaded separately and aren't in the field set.
- **Execute Workflow can retry a failed workflow list** ([#306]). If loading
  the on-demand workflows fails (for example a brief `HTTP 401` from the
  host), the error has a **Retry** button, and the picker says the workflows
  didn't load instead of "No activated workflows in this environment".
- **Associate and Disassociate name the right HTTP verb** ([#307]).
  Disassociate's targets pane said each target fires a POST; it fires a
  DELETE. Single-valued navigation properties said a PUT sets the lookup;
  it's a PATCH with `<nav>@odata.bind`. Disassociate also showed the "Target
  records" heading twice.
- **Saved-request library** ([#308]):
  - With **All modes** off, an empty list says how many requests are saved
    in other modes, instead of "No saved requests yet".
  - Loading a saved request over a saved request you've edited asks before
    discarding your changes.
  - After you delete the saved entry a request came from, **Save** works
    again without editing the request first.
- **Smaller wording fixes** ([#309]):
  - Execute Action and Execute Function results point at the **JSON** tab.
  - The response properties of an action or Custom API come from the
    environment's `$metadata`, including inherited properties, instead of a
    note about a "mock CSDL".
  - Recent runs show a row count only for reads ("1 row", "6 rows"), not
    "204 · 1 rows" for writes. Associate and Disassociate say how many
    links were done ("3 of 5 linked"), and Bulk Write how many rows were
    written.
  - The **Learn more** link on an unknown-column error goes to *Select
    columns*, or *Order rows* for `$orderby`.

[#304]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/304
[#305]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/305
[#306]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/306
[#307]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/307
[#308]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/308
[#309]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/309

## [1.4.0-beta.2] - 2026-10-24

The second 1.4.0 beta fixes the issues found while testing beta.1 and
finishes the v1.4.0 milestone:
- paged reads now honour your page size;
- Retrieve all stays fast on very large tables;
- Execute Action and Execute Workflow send their headers (impersonation,
  bypass);
- malformed ETags are caught before they're sent;
- a startup race that could leave DRS without a connection is fixed.

Still a **prerelease** on the npm `beta` tag, with the gold Insider icon.
Every fix was verified in Power Platform ToolBox 1.2.8 against a live
Dataverse environment.

### 🛡️ Security

- **DOMPurify 3.4.17 in the Monaco editor.** Monaco bundles its own copy of
  DOMPurify, and 1.4.0-beta.1 shipped 3.1.7, which open Dependabot alerts
  (up to high severity) cover. The build now swaps in the npm package at
  3.4.17, and CI and the release workflow check the bundled version.
  Command Bar Studio and FetchXML Studio use the same fix.

### 🐛 Fixed

- **A page size no longer turns `$top` into "up to 5,000 rows"** ([#219]).
  Retrieve Multiple used to drop `$top` whenever `Prefer: odata.maxpagesize`
  was set, but Execute never sent that Prefer.
  - On ToolBox 1.2.7+, Execute now sends the page size you set for
    Retrieve Multiple, Predefined Query or Retrieve NextLink. In Retrieve
    Multiple, scrolling and Retrieve all ask for the same size on every
    page. ToolBox asks you to approve the `Prefer` header the first time.
    Execute still asks for all annotations, so the grid renders as before.
    Retrieve NextLink no longer starts with a page size of 50, so a pasted
    link keeps the size it was made with unless you set one.
  - On older ToolBox versions, Execute keeps `$top`, and the hints suggest
    `$top` instead of a page size that can't be sent.
  - `Prefer` now puts `odata.maxpagesize` last: in the Code tab, in
    `$batch` parts and in exported collections. Dataverse rejects it before
    `odata.include-annotations` with `0x80060888` "Invalid prefer header",
    so requests with a page size and annotations used to fail.
- **Retrieve all stays responsive on large tables** ([#223]).
  - Pages reach the grid in batches. The size is added up page by page,
    instead of re-measuring everything loaded after every page, which slowed
    down with every page.
  - It pauses every 50,000 rows (or 1,000 pages) and says how many rows are
    loaded. **Continue** loads the next batch. It used to stop silently after
    200 pages, so the grid and exports could look complete when they weren't.
  - Response sizes are counted in UTF-8 bytes, so text in other scripts is
    no longer undercounted.
- **Recent runs keeps up with paging** ([#211]): after scrolling or Retrieve
  all, the entry shows the rows loaded, with "more available" or "all pages".
- **Execute Action and Execute Workflow send your request headers** ([#266]).
  On ToolBox 1.2.7+, the enabled rows in their Headers pane (for example
  `MSCRMCallerID` / `CallerObjectId` impersonation, or `MSCRM.*` bypass
  headers) now go out with the request, after ToolBox asks you to approve
  them. They used to be dropped, so an action or workflow ran as you without
  saying so. Reads (apart from the page size, [#219]), relate, Execute
  Function, Bulk Delete and the file / image / attachment modes still run
  with ToolBox's own headers ([#109]).
- **A malformed ETag is caught before it's sent** ([#264]). Update,
  Upsert and Delete send the **Specific ETag** trimmed. They block Execute,
  with the reason, unless it is a quoted tag such as `W/"12345678"` (or
  `*`). Before, a bare version number, curly quotes, JSON escaping
  (`W/\"…\"`) or stray text went out and Dataverse answered with a 412 or
  400 that didn't point back at the value. **Fix** corrects those paste
  mistakes in one click. `$batch` parts and exported collections send the
  trimmed value too.
- **Error and result titles name the right source** ([#209]).
  - When ToolBox reports no HTTP status, the error card says the message
    comes from Dataverse only when it carries a Dataverse `0x8…` code. It
    names ToolBox only for ToolBox's own messages, such as its
    response-size limit, and claims neither source otherwise. The size hint
    also mentions `$top` for requests without a page size.
  - Create results name the record by the primary name the response
    returns, so a new contact shows its full name instead of
    "record <id>".
- **"N populated" counts only values that will be sent** ([#210]). The badge
  and the red "missing" marker on required rows ignore the empty values a
  table pre-fills for its required columns, the same way the required count
  does. Before, a new contact could read "2 populated" with Last Name and
  Owner still empty. The **Set** filter still lists those pre-filled rows, so
  they stay visible to fill in.
- **No more "No active Dataverse connection" after the connection is
  picked** ([#281]). When ToolBox bound the connection while DRS was still
  starting up, DRS could miss it and stay on that error until it was
  reopened. It now listens for the connection from the start, and Retry asks
  ToolBox again.
- **Code → Editor no longer fakes a run** ([#240]). Its **Run (mock)**
  button ignored the edited code and always showed the same two sample
  account rows, which read like "your code works". The button is gone: the
  editor is for editing and copying, and **Execute** sends the request the
  builder shows.
- **The "…" menu has no dead items, and the counts are right** ([#265]).
  **Duplicate request** and **Export OpenAPI** did nothing and are removed.
  OpenAPI is one of the Code tab's formats, with **Save**. The mode picker and
  the Code tab now count their modes (23) and formats (10) instead of saying
  18 and 8.
- **Docs caught up** ([#237]). CONTRIBUTING lists `npm test` and the CI
  checks, and describes the tag-driven release (RELEASING.md) instead of a
  manual publish. README describes the per-org metadata caches and the
  Retrieve all pause.

[#109]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/109
[#209]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/209
[#210]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/210
[#211]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/211
[#219]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/219
[#223]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/223
[#237]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/237
[#240]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/240
[#264]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/264
[#265]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/265
[#266]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/266
[#281]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/281

## [1.4.0-beta.1] - 2026-10-21

The biggest release so far: four new modes (Bulk Write, Bulk Delete Job,
`$batch`, ExecuteMultiple), request headers sent through Power Platform ToolBox
1.2.7+, a reworked results grid, a portable saved-request library, and dozens of
fixes. The work planned for v1.2.0, v1.3.0 and v1.4.0 ships together, so
there are no separate 1.2.x or 1.3.x releases; the few items still open move
to later milestones.

This is a **prerelease** on the npm `beta` tag. It uses the gold Insider icon.
Every change was verified end-to-end in Power Platform ToolBox against live
Dataverse environments.

### ✨ Added

- **Bulk Write mode** ([#8]): `CreateMultiple` / `UpdateMultiple` /
  `UpsertMultiple` / `DeleteMultiple` over a grid of rows, with a per-table
  support check.
- **Bulk Delete Job mode** ([#10]): a `BulkDelete` system job built from a
  query, started now or scheduled, with live job status.
- **`$batch` Request mode** ([#9]): change sets (atomic, with `$n` Content-ID
  references) and independent requests, continue-on-error, "Add last request"
  from the read, write, relate and execute modes, and per-part results. Recent runs show the batch status and
  a per-part summary ([#204]).
- **ExecuteMultiple mode** ([#11]): independent requests with
  continue-on-error, on the `$batch` engine, with SDK
  `ExecuteMultipleRequest` (C#), raw `$batch` and PPTB `dataverseAPI` code.
- **Request headers through Power Platform ToolBox 1.2.7+** ([#43], [#23]):
  Create, Update, Upsert, Delete, Merge and Bulk Write now send their preconditions (`If-Match` / `If-None-Match`), `MSCRM.*`
  bypass headers, duplicate detection and impersonation are now sent. ToolBox
  asks you to approve additional headers once; choose **Approve for this
  tool** so it doesn't ask again. On older hosts, requests that depend on a
  header stay blocked with an explanation, as in 1.1.4.
- **Results grid** ([#12], [#15], [#16], [#17]): CSV (as shown or raw) and
  JSON export, persisted column widths, extra-small / small / medium density,
  a per-column filter row, and an indexed row search.
- **Saved-request library**:
  - versioned, with Export / Import to a JSON file ([#105]);
  - export as a Postman, Insomnia or Bruno collection ([#27]);
  - copy or move saved requests from other connections ([#6]);
  - an "All modes" view, and clearer name-clash messages ([#125]).
- **OpenAPI 3 document** for the current request in the Code tab ([#28]).
- **Click a recent run to restore it** into its mode ([#2]).
- **Retrieve this record** from the Create, Update, Upsert and Merge result
  card ([#3]).
- **Execute Workflow shows the workflow's declared input arguments** ([#4]).
- **Predefined Query over a row's related records** ([#5]).
- **Address shortcut chips** in the `$filter` builder ([#7]).
- **EntitySpecific parameters** can reference an existing record or build a
  new instance ([#1]).
- **Response-size hint**, and outer `$top` with a nested collection `$expand`
  no longer blocks ([#126]).

### 🔄 Changed

- **Execute Custom API / Custom Action list every operation by type**,
  Microsoft's own included, classified from Dataverse data (`customapi`,
  `workflow` + `sdkmessage`); the name is only a fallback when those lookups
  fail ([#54]).
- **Update sends `If-Match: *` by default** on ToolBox 1.2.7+, so an Update of
  a record that doesn't exist returns 404 instead of creating it ([#43]). The
  first Update shows ToolBox's header approval prompt.
- **Each mode keeps its unsaved request** when you switch modes ([#101]).
- **Switching the ToolBox connection resets the prepared request** and
  reloads metadata, caches and lists for the new environment ([#52], [#93],
  [#107]).
- **In-app dialogs** replace the browser's native confirm / alert boxes
  ([#111]).
- **Errors show the real status** and no made-up response headers ([#59]);
  Electron's IPC wrapper is stripped from host messages ([#188]).
- **Multi-target Associate / Disassociate report each target**, including
  "Partial success" ([#99]).
- **Faster startup:** Monaco and the less-used modes load on demand ([#22]);
  long picker lists are capped and filtered lazily ([#21]).
- **Render errors are contained** to the mode or pane that failed ([#19]).

### 🛡️ Security and data safety

- **Credential headers are never sent, saved or exported** ([#217]):
  `Authorization`, `Proxy-Authorization` and `Cookie` are stripped from saved
  requests (including ones saved by earlier versions), library exports, the
  Code tab, OpenAPI and `$batch` parts. Impersonation ids become variables in
  Postman / Insomnia / Bruno exports.
- **CSV export and Copy as TSV neutralise spreadsheet formulas** ([#239]).
- **Update can't create a record on ToolBox < 1.2.7** ([#218]): DRS checks the
  record exists first.
- **Single-valued Associate / Disassociate can't create the source record**
  ([#254]).
- **The saved-request library is never overwritten when it can't be read**
  ([#220]); damaged or newer-version items are kept as they are. Import and the
  other-connections view no longer drop `$batch`, ExecuteMultiple and Bulk
  requests.
- **Bulk Write sends its bypass and other headers** on ToolBox 1.2.7+, so
  "bypass custom business logic" really skips plug-ins ([#257]). Bulk Write
  and Bulk Delete Job errors show the real status.
- **The library never evicts a request silently** at its 200-request cap
  ([#100]).

### 🐛 Fixed

**Queries**

- `$orderby` on a lookup uses `_<col>_value` ([#62]).
- `$expand` always emits an inner `$filter` and nested `$expand` ([#63]).
- `not` is kept on negated groups when parsing a `$filter` ([#117]), and a
  double `not` on `contains` / `startswith` / `endswith` cancels out ([#207]).
- Record search text is percent-encoded and wildcards match literally ([#95]).
- Stale paging no longer overwrites newer results; page errors are shown
  ([#98]).
- The footer and Recent runs count the same rows for `$expand` queries
  ([#122]).
- Date filters and grid cells show the picked date west of UTC ([#106]).

**Writes**

- DateTime fields keep the date and time you pick for each behaviour ([#92]).
- The JSON body editor keeps what you type, including nulls and unknown keys
  ([#91]).
- One required-field rule for Form and JSON mode; the required count matches
  the list ([#124], [#199]).
- A choice column without a default isn't pre-filled ([#203]).
- Update's Field set no longer uses Create wording or warns about unset
  required fields ([#80]).
- Merge lists its tables from the unscoped entity list, adds `lead`, and reads
  lookups from `_<col>_value` ([#97], [#96]).
- Disassociate reads the current single-valued lookup correctly ([#57]).
- By GUID entries are normalised, an invalid one drops the picked record, and
  the mode and text survive pane switches ([#94], [#189]).
- The previous saved request isn't overwritten after switching tables
  ([#58]).
- Record-picker names refresh after DRS writes to the record ([#81]).
- The record picker can't get stuck on "Searching…" ([#104], [#121]).
- The Execute spinner clears when a request throws ([#102]).
- Settings aren't saved before they load, and earlier changes are kept
  ([#103]).
- Metadata refreshes in place and re-enriches refreshed columns ([#53]).

**Execute**

- Collection-bound operations run on the entity set, and functions run from
  the built URL ([#55]).
- Execute Action sub-modes reset on switch; a loaded snapshot's binding is
  checked ([#56]).
- Valid OData literals and escaping in Function URLs ([#61], [#110]).
- Alternate-key Upsert URL literals and encoding ([#64]).
- Parameter collections clear after Enter; an empty number isn't added as 0;
  an untyped reference starts empty ([#246]).
- The `$metadata` size-limit message no longer names a ToolBox version
  ([#113]).

**Code, copy and accessibility**

- Code tab generator correctness across formats ([#60]).
- C# snippets escape backslashes, quotes and line breaks in header values
  ([#244]).
- Copy fixes: bypass wording, 201 / 204 badges, single name in Disassociate
  ([#123]).
- Prefer and Precondition help say what ToolBox actually sends ([#108]).
- The Field set's Send-as-null switch stays clear of the value input at narrow
  widths ([#112]).
- Accessibility: labelled inputs, mode-picker state, readable sidebar badges,
  live-region reset ([#20], [#120], [#200]).
- DRS asks you to reopen it when a lazily loaded part is missing after an
  update ([#187]).
- Relative asset URLs, so the editor loads under the ToolBox VS Code extension
  ([#212]).

### 🧰 Developer

- Vitest suite for the request engine, code generators, storage and exporters
  ([#18]); CI on pull requests and pushes to `dev` / `main`, with Prettier
  and a check for root-absolute asset URLs ([#65], [#212]).
- `@pptb/types` 1.2.7 and `features.connections` declared ([#43]).
- Opt-in bundle report: `npm run build:analyze` ([#22]).
- README, CONTRIBUTING, SECURITY and templates brought up to date ([#66]).
- Dependency security updates (Vite, esbuild, PostCSS, Babel and others).

### ⚠️ Known issues

- **`$batch` continue-on-error:** ToolBox's `$batch` response parser fails when
  a failed request is followed by more requests. DRS explains it and suggests
  putting requests that might fail last ([#198]).
- **Execute modes on very large environments:** ToolBox 1.2.7 and 1.2.8 can't
  load a `$metadata` document over 16 MB. Fixed in ToolBox
  ([PowerPlatformToolBox/desktop-app#737](https://github.com/PowerPlatformToolBox/desktop-app/pull/737));
  until that ships, DRS explains the limit ([#79]).
- **ToolBox VS Code extension:** Monaco's workers may run on the main thread,
  so JSON IntelliSense may not work there ([#255]).
- **Tool icon:** ToolBox draws SVG tool icons as a single-colour mask until
  [PowerPlatformToolBox/desktop-app#738](https://github.com/PowerPlatformToolBox/desktop-app/pull/738)
  ships ([#25]).
- **Impersonation on reads:** `MSCRMCallerID` / `CallerObjectId` are only
  sent by the write modes; read, relate and execute requests run as you
  ([#219]).
- **Sidebar keyboard navigation:** the clause tree has no arrow-key model yet
  ([#243]).
- **Binary modes** (file / image / attachment) compose the request and its
  code, but Execute returns 501 because ToolBox doesn't expose those
  operations.

[#1]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/1
[#2]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/2
[#3]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/3
[#4]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/4
[#5]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/5
[#6]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/6
[#7]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/7
[#8]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/8
[#9]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/9
[#10]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/10
[#11]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/11
[#12]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/12
[#15]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/15
[#16]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/16
[#17]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/17
[#18]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/18
[#19]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/19
[#20]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/20
[#21]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/21
[#22]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/22
[#23]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/23
[#25]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/25
[#27]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/27
[#28]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/28
[#43]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/43
[#52]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/52
[#53]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/53
[#54]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/54
[#55]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/55
[#56]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/56
[#57]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/57
[#58]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/58
[#59]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/59
[#60]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/60
[#61]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/61
[#62]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/62
[#63]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/63
[#64]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/64
[#65]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/65
[#66]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/66
[#79]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/79
[#80]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/80
[#81]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/81
[#91]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/91
[#92]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/92
[#93]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/93
[#94]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/94
[#95]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/95
[#96]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/96
[#97]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/97
[#98]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/98
[#99]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/99
[#100]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/100
[#101]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/101
[#102]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/102
[#103]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/103
[#104]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/104
[#105]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/105
[#106]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/106
[#107]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/107
[#108]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/108
[#110]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/110
[#111]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/111
[#112]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/112
[#113]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/113
[#117]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/117
[#120]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/120
[#121]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/121
[#122]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/122
[#123]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/123
[#124]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/124
[#125]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/125
[#126]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/126
[#187]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/187
[#188]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/188
[#189]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/189
[#198]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/198
[#199]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/199
[#200]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/200
[#203]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/203
[#204]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/204
[#207]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/207
[#212]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/212
[#217]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/217
[#218]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/218
[#219]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/219
[#220]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/220
[#239]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/239
[#243]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/243
[#244]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/244
[#246]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/246
[#254]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/254
[#255]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/255
[#257]: https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/257

## [1.1.4] - 2026-10-17

Bug-fix release. Every fix below was verified end-to-end in Power Platform
ToolBox 1.2.7 against a live Dataverse environment.

### 🐛 Fixed

- **Table list loads on first open**
  ([#41](https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/41),
  [#44](https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/44)).
  The entity list waits for the PPTB connection instead of showing
  "0 entities" until a tab switch. Load errors and "no active connection"
  show in the Target pane with a **Retry** button. Solution scoping no longer
  caches an empty list, and "All Entities" no longer drops tables that aren't
  Advanced-Find-eligible.
- **Request headers PPTB can't send block Execute instead of being silently
  dropped**
  ([#45](https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/45)).
  An ETag precondition, Upsert "create-only" / "update-only", or any bypass
  option now disables Execute with an explanation. Before, an Upsert set to
  create-only could overwrite an existing row. The default Update
  (`If-Match: *`) still runs. Sending the headers is planned with PPTB 1.2.7
  support ([#43](https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/43)).
- **Delete confirmation shows the right record after loading a saved request**
  ([#46](https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/46)).
  The name is resolved for the saved record id: PPTB 1.2.7's bare single-record
  response is now recognised. The record picker no longer keeps the previously
  picked name.
- **Execute can't fire twice while a request is running**
  ([#47](https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/47)).
  A held or repeated Ctrl+Enter no longer creates duplicate records.
- **No crash on a literal `%`**
  ([#48](https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/48))
  in Retrieve NextLink's parsed view or Execute Function's URL preview.
- **cURL and PowerShell snippets keep `$select`, `$filter`, `$top`, `$ref`**
  ([#49](https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/49)).
  URLs and headers are single-quoted, so the shell no longer expands them.
- **JavaScript snippets are valid with quotes and reserved characters**
  ([#50](https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/50))
  — fetch, Xrm.WebApi, executeMultiple and XHR.
- **Power Automate tab no longer says "Delete a row" for a column delete**
  ([#51](https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/51)).
  Requests the connector's row actions can't express map to
  "Invoke an HTTP request".
- **URL bar and Code tab fill in as soon as a table is picked**
  ([#78](https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/78)).
- **Paste OData URL accepts an `@odata.nextLink`**
  ([#83](https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/83)).
  `$skiptoken` is dropped with a warning instead of rejecting the paste.
- **Tool icon ships at `dist/icons/icon.svg`**
  ([#25](https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/25)),
  where PPTB looks for it. Prerelease builds use the Insider icon. The icon's
  `viewBox` is cropped to the hexagon, so it fills PPTB's 20 px icon slot.

### ✨ Improved

- **Solution pickers show unique name, version and managed state**
  ([#40](https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/40))
  on a second line under each name, so patches can be told apart. Search
  matches them too.

### 📦 Packaging

- **No more `npm-shrinkwrap.json` in the package.** Installing the tool no
  longer pins every transitive dependency. `finalize-package` now runs
  `validate` → `build`. The lockfile is committed as `package-lock.json`,
  which npm never publishes, so `npm ci` works in the repo
  ([#65](https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/65)).
- **README:** the version badge now reads from npm instead of a hard-coded
  version.

### ⚠️ Known issues

- **The tool icon shows in a single colour in Power Platform ToolBox 1.2.7,
  and not at all when the tool is loaded locally.** PPTB draws every SVG tool
  icon as a single-colour mask. Colour icons will render once
  [PowerPlatformToolBox/desktop-app#738](https://github.com/PowerPlatformToolBox/desktop-app/pull/738)
  ships
  ([#25](https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/25)).
- **Execute Action / Function / Custom API** can't list operations on
  environments whose `$metadata` is larger than 16 MB. This is a regression
  in Power Platform ToolBox 1.2.7; it worked in 1.2.6
  ([#79](https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/79),
  [PowerPlatformToolBox/desktop-app#736](https://github.com/PowerPlatformToolBox/desktop-app/issues/736)).
  The Execute modes now explain the limit instead of showing the raw host
  error. The same host limit fails any single response over 16 MB. Use
  `$top` / `$select` for large tables.

## [1.1.3] - 2026-06-10

### ✨ Added

- **Auto-switch to Builder tab on sidebar item click**
  ([#32](https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/32))
  — clicking any sidebar nav item while on the Code or Results tab now
  automatically switches the active tab back to Builder, making the selected
  editor panel immediately visible. Previously the tab had to be switched
  manually first. Applies across all 17 modes.

### 🔧 Internal

- **Prettier added as dev tooling** — `.prettierrc` (single quotes, 2-space
  indent, semis, `printWidth: 100`), `.prettierignore`, `.gitattributes` (LF
  line endings repo-wide), and `.vscode/settings.json` (Prettier as default
  formatter with `formatOnSave`). Added `format` and `format:check` npm
  scripts. Full codebase normalised in one pass to eliminate quote-style
  inconsistency introduced by a recent VS Code built-in formatter change.

## [1.1.2] - 2026-06-08

### 🐛 Fixed

- **`refreshAll()` race condition** (`metadataProvider.ts`) — the Settings
  "Refresh metadata" button now drains any in-flight `buildTable` promises via
  `Promise.allSettled` before clearing the cache. Previously an orphaned fetch
  that settled after the clear could call `__registerLiveTable` with
  pre-refresh data, silently overwriting the fresh registration.

- **Silent bad-hop in OData parse validation** (`odataParser.ts`) — when the
  parser walks a nav-path `$filter` column and encounters an unknown or
  non-ManyToOne navigation segment, it now emits an actionable warning (naming
  the bad segment and its owner table) instead of silently skipping validation.
  A separate warning is emitted when the related entity's metadata times out
  during the walk.

- **`resolveNavPath` leaf lookup now matches `oDataName`** (`mock/metadata.ts`)
  — the leaf-column search now also checks `ColumnMeta.oDataName` (e.g.
  `_primarycontactid_value`) in addition to `logicalName`. This closes a gap
  where a round-tripped or pasted OData `$filter` that preserved the lookup
  wire form as the path leaf would resolve to `undefined`, causing the `$filter`
  encoder to fall back to string-quoting a value that should be unquoted
  (GUID / integer).

## [1.1.1] - 2026-06-08

### 🐛 Fixed

- **Custom OptionSet (and other typed) values incorrectly quoted as strings in
  `$filter` over a lookup navigation** ([#33](https://github.com/mohsinonxrm/pptb-mxrm-dataverse-request-studio/issues/33)).
  Filtering on a related-entity column via a nav path — e.g.
  `msdyn_opportunityid/abc_salesstage eq 809770000` — emitted the value as a
  quoted `Edm.String` (`'809770000'`), which Dataverse rejects with HTTP 500
  / `0x80060888`. Standard columns appeared to work only by coincidence (the
  root entity happened to own a same-named column). Root cause: the `$filter`
  encoder resolved the leaf column against the **root** table instead of
  walking the relationship to the **related** entity, so the leaf's
  `AttributeType` never drove the quoting decision. The encoder now resolves
  nav-path leaves against the correct related entity, so numeric/boolean/choice
  types are emitted unquoted and strings/GUIDs are quoted, consistently.

### ✨ Added / Changed (architecture)

- **Single, metadata-driven nav-path resolver (`resolveNavPath`)** in
  `mock/metadata.ts` — now the one source of truth for resolving a
  slash-delimited path (`nav/.../leaf`, alias-aware) to its leaf `ColumnMeta`,
  owner table, visited chain, and first not-yet-loaded hop. The `$filter`
  encoder (`colLookup`), the filter editor's leaf/pending-target resolution,
  and the `$orderby` warnings all route through it, eliminating duplicated
  walk logic that had drifted out of sync.
- **Related-entity metadata pre-warming (`useWarmReferencedTables`)** — the
  Retrieve Multiple / Retrieve Single modes now walk the `$filter`, `$expand`,
  `$apply`, and `$orderby` trees and pre-fetch the related entities they
  reference. This makes correct type resolution independent of whether the
  user opened the relevant editor — covering **saved-request reload**,
  **pasted OData URLs**, and **direct Execute**. Targeted (only referenced
  entities) and self-healing across multi-hop paths, so it stays clear of the
  100-concurrent-request cap.
- **Paste-OData parsing** now validates and pre-loads nav-path filter leaves
  instead of skipping them.
- **Metadata cache TTL raised from 5 minutes to 1 hour**, with a new
  **Settings → Refresh metadata** button (`metadata.refreshAll`) to force a
  fresh pull after publishing schema changes mid-session.

## [1.1.0] - 2026-05-25

### ✨ Added

- **Scope-setup guidance banner** — when the tool loads with the entity scope
  unconfigured (i.e. `entityScopeMode` is `publisher-solution` or
  `solution-only` but no solutions have been selected), a contextual
  `MessageBar` (warning intent) is shown at the top of the Target pane across
  **all 14 modes** that use `TargetEditor`. The banner provides a mode-specific
  hint and an **Open Settings** button that opens the Settings drawer directly.
  It disappears automatically once the user selects a publisher / solution (or
  switches to *All Entities*) — no dismiss cookie required, because the
  condition is purely reactive to the persisted `DisplaySettings` state.

- **`OpenSettingsProvider` / `useOpenSettings` / `useRegisterOpenSettings`**
  (`src/host/useOpenSettings.tsx`) — new React context that provides a
  stable `() => void` callback to open the Settings drawer from any component
  in the tree without prop-drilling. Uses a ref-based registration pattern
  (zero provider re-renders). `FrameHeader` registers the callback on mount;
  any consumer calls `useOpenSettings()` to get it.

- **`useScopedEntities` now exposes `needsSetup: boolean` and
  `scopeMode: EntityScopeMode`** — consumers can detect the
  unconfigured-scope condition and tailor guidance text accordingly.

### 🔍 Settings persistence confirmation

- Verified that all `DisplaySettings` (scope mode, selected publisher /
  solution IDs, display flags) are persisted via `window.toolboxAPI.settings`
  under the namespaced key `pptb-dataverse-request-studio:displaySettings`.
  The prefix is distinct from other PPTB tools (e.g. FetchXML Studio). No
  changes to the persistence layer were required.

---

## [1.0.0] - 2026-05-24

Initial public release of Dataverse Request Studio — a metadata-driven studio
for composing, previewing, and executing Microsoft Dataverse Web API requests
inside Power Platform ToolBox.

### ✨ Added

#### 📖 Read group (4 modes)

- **Retrieve Multiple** — full OData composer:
  `$select` / `$filter` / `$orderby` / `$expand` / `$top` / `$skip` /
  `$count` / `$apply` (groupby + aggregate). Filter tree with AND/OR
  combinators, group nesting, NOT toggles, column-vs-column comparisons,
  lambda `any`/`all` on collection-valued navs, and the full Dataverse
  query-function family (`Microsoft.Dynamics.CRM.*`). Virtualized results
  grid with infinite scroll via `@odata.nextLink`.
- **Retrieve Single** — by primary key OR alternate key (composite alternate
  keys supported via `(col1='v1',col2='v2')` URL syntax).
- **Retrieve NextLink** — paste a server-emitted `@odata.nextLink` URL to
  continue paging any prior query.
- **Predefined Query** — execute saved-query (`?savedQuery=<id>`) and
  user-query (`?userQuery=<id>`) requests with a layout-aware results grid
  that mirrors the source view's column order from `layoutxml`.

#### ✏️ Write group (5 modes)

- **Create Record** — `POST /<set>` with metadata-driven `FieldSetEditor`,
  required-field guard, `Prefer: return=representation` toggle, return-set
  `$select`, Form ↔ JSON body-mode switcher (Monaco editor for JSON edits),
  and the `MSCRM.*` bypass-header family.
- **Update Record** — `PATCH /<set>(<id>)` multi-field OR `PUT /<set>(<id>)/<col>`
  single-column. Diff view (before → after) with per-row drill-down that
  flips the method pill from PATCH to PUT automatically.
- **Upsert Record** — full upsert / create-only / update-only / etag-guarded
  variants. By GUID OR alternate key.
- **Delete Record** — `DELETE /<set>(<id>)` with a typed-confirmation safety
  affordance + cascade-impact preview. Single-property delete via
  `DELETE /<set>(<id>)/<col>` and `PUT /<set>(<id>)/<col>` with `{"value": null}`
  also supported.
- **Merge Records** — `POST /Merge` for `account` / `contact` / `incident`
  with target + subordinate record cards, field-override matrix, and
  PerformParentingChecks / SuppressDuplicateDetection settings.

#### 🔗 Relate group (2 modes)

- **Associate** — collection-valued `POST /<set>(<id>)/<nav>/$ref` OR
  single-valued `PATCH @odata.bind`. Cardinality detected from metadata; verb
  auto-flips with the nav picker. Polymorphic lookups (Customer, Owner,
  `regardingobjectid`) emit the correct target-disambiguated
  `<navName>@odata.bind` binding shape.
- **Disassociate** — collection-valued `DELETE /<set>(<id>)/<nav>(<targetId>)/$ref`
  OR single-valued `PATCH @odata.bind: null`. Same polymorphism story.

#### ⚡ Execute group (3 modes)

- **Execute Action** — OOB / Custom API / Custom Action invocation via
  bound `POST /<set>(<id>)/Microsoft.Dynamics.CRM.<Action>` OR unbound
  `POST /<Action>`. CSDL-driven parameter form with type-aware controls:
  EntityReference (record picker), EntityCollection (multi-record picker),
  Edm primitives (typed inputs), Enum / Status-code OptionSet (live-resolved
  picker), ComplexType (nested form). Required-first UX with optional params
  collapsed into an Accordion; Form ↔ JSON toggle via Monaco; Request body
  preview card.
- **Execute Function** — OData function calls with `?@p1=...` parameter
  aliasing OR inline literal encoding. Colorized URL preview. Same
  type-aware controls as actions.
- **Execute Workflow** — runs on-demand workflows via
  `POST /workflows(<id>)/Microsoft.Dynamics.CRM.ExecuteWorkflow` with the
  bound record id. Live picker over activated, on-demand process workflows
  (`statecode eq 1 and type eq 1 and ondemand eq true and category eq 0`).

#### 💾 Binary group (3 modes)

- **Manage File Data** — File-column upload / download / delete pipelines:
  - 3 upload paths — single-request `PATCH /<set>(<id>)/<col>` with
    `x-ms-file-name` header, chunked PATCH with session token in `Location`
    response, or `InitializeFileBlocksUpload` / `UploadBlock` /
    `CommitFileBlocksUpload` messages.
  - 4 download paths — single GET `/$value`, ranged GET with `Range` header,
    message-based block download via `InitializeFileBlocksDownload` /
    `DownloadBlock`, or `GetFileSasUrl` function for SAS-URL handoff.
  - Delete via `DELETE /<set>(<id>)/<col>` OR `POST /DeleteFile {FileId}`.
- **Manage Image Data** — Image columns with thumbnail vs full-size download
  (`?size=full`), `CanStoreFullImage` awareness, and explicit pointers to
  the file-column messages path for full-size uploads. Three doc-equivalent
  delete forms (DELETE, PATCH-to-null, PUT-with-null).
- **Manage Attachment / Note** — `activitymimeattachment.body` and
  `annotation.documentbody`. Inline base 64 (≲ 4 MB) OR
  `Initialize{Attachment|Annotation}BlocksUpload` /
  `Commit{Attachment|Annotation}BlocksUpload` messages. Single-request
  GET `/$value` OR message-based block download.

#### 🔍 Cross-cutting capabilities

- **Live Dataverse metadata** — tables, columns, relationships, alternate
  keys, action / function CSDL all fetched lazily from the host's
  `dataverseAPI`. Singleton TTL cache (5-minute TTL) with in-flight promise
  dedup. Type-specific column properties (Targets, OptionSet, MaxLength,
  MinValue / MaxValue, Format) loaded on-demand per column.
- **Antipattern advisories** — real-time guidance per the Microsoft
  query-antipatterns doc: `FilteringOnCalculatedColumns`,
  `LargeAmountOfLogicalAttributes`, large-text `contains`, leading-wildcard
  rewrites. Surfaces inline at the source AND aggregates into an Advisory
  drawer in the URL bar.
- **Polymorphic lookup support** — Customer, Owner, and multi-target
  lookups (`regardingobjectid`) emit the correct target-disambiguated
  `<navName>@odata.bind` binding shape automatically.
- **Code generators** — every mode emits the same request as
  `Xrm.WebApi.online.execute` (single + `executeMultiple` batch), `fetch`,
  `curl`, and PowerShell `Invoke-RestMethod` snippets. Multi-request
  pipelines (chunked uploads, message-based binary ops) render as full
  ordered sequences in the Code tab.
- **Saved-request library** — per-org localStorage persistence (50-entry
  cap per org), auto-suggested names, rename / delete / overwrite, dirty-state
  detection. Cross-tab sync via `storage` event listener.
- **Results grid** — virtualized via `@fluentui-contrib/react-data-grid-react-window`
  for smooth scrolling of large result sets. Per-AttributeTypeCode cell
  renderers (Switch for Boolean, Badge for Picklist / Status, lookup
  formatted-value rendering, locale-formatted dates / numbers / money).
  Sort indicators driven by `$orderby` state. Search bar + density toggle.
  Infinite scroll fires `onLoadMore` 10 rows from the bottom; Retrieve-All
  walks every page until exhausted.
- **PPTB host integration** — `isEmbedded()`-aware UI: theme syncs with the
  host, environment-aware URLs resolve via `getSession().environmentUrl`,
  header / theme controls hide when the host owns them. Bypass headers
  surface in the Code tab for external execution.
- **Standalone mode** — runs in a regular browser via `npm run dev`. Execute
  returns `501 Not Implemented` (no host bridge), but the URL bar, body
  preview, and Code tab work end-to-end.

#### 🎨 UX

- **Required-first parameter UX** — required action params / required
  create columns surface in the main pane; optional params collapse into
  an Accordion with a "N of M set" badge.
- **Two-dropdown cascading picker** — Scope (group / bound entity) +
  Operation for Execute modes. Picking a scope filters the operation list;
  scope change cascades-resets the operation.
- **Form ↔ JSON toggle** — Monaco-backed JSON editor for action params and
  create / update bodies. Two-way live sync via `setValues` so edits in JSON
  reflect in the form and vice versa.
- **Diff view in Update mode** — fetches the current record on entry,
  shows changed rows (before → after) with color coding, unchanged rows
  collapsed under a "Show unchanged" toggle.
- **Operation-specific result narratives** — `WriteResultCard` renders
  per-operation success / failure copy (Create returns 204 with
  `OData-EntityId`; Delete returns 204; binary ops return 501 framed as
  "request built, run externally"; ETag-stale 412 has its own narrative).
- **Sidebar with clause tree** — every mode has the same shell: target
  pane on the left, active editor in the center, URL bar + Execute on the
  bottom. Sections expand into clause sub-items with dirty markers.
- **Theme support** — light + dark via Fluent v9 themes, with studio-owned
  CSS variables for brand / method palettes. Group-color cascade overrides
  Fluent's brand tokens per mode group (Read = blue, Write = green,
  Relate = purple, Execute = orange, Binary = brown-red).

### 🏗️ Technical

- **TypeScript strict mode** — zero `any` (with eslint-escape-hatched
  exceptions documented inline). Discriminated unions for `ColumnMeta`,
  `FileUploadMethod`, `Advisory`, every clause node type.
- **Vite 7** — production build splits Monaco into its own chunk
  (~3.7 MB on disk, lazy-loaded on Code-tab open). Main bundle ~1.87 MB
  raw / 494 KB gzipped.
- **Fluent UI v9 (9.73)** — no v8 / v0 fallbacks. Custom `triggerButton`
  styling for `NavPathColumnPicker` uses `!important` over Fluent tokens
  to defeat the appearance-variant specificity in dark mode.
- **`@pptb/types` 1.2.1** — official Power Platform ToolBox type
  definitions; `features.minAPI: "1.2.0"` in the manifest pins the
  required host version.
- **AGPL-3.0-only** license.

### 🔗 References

- [Use the Dataverse Web API](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/overview)
- [Query antipatterns](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/query-antipatterns)
- [File column data](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/file-column-data)
- [Image column data](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/image-column-data)
- [Attachment & Note file data](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/attachment-annotation-files)
- [Use Web API actions](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/use-web-api-actions)
- [Use Web API functions](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/use-web-api-functions)
- [Associate / Disassociate](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/associate-disassociate-entities-using-web-api)
- [Retrieve and execute predefined queries](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/retrieve-and-execute-predefined-queries)

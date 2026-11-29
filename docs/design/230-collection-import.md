# #230 — Import Postman / Insomnia / Bruno collections

Status: built in one PR for v1.8.0 (2026-11-29). It depends on #271 (cURL import)
and #227 (request variables).

## Decisions (agreed 2026-11-29)

| Question | Decision |
| --- | --- |
| Formats | Postman v2.0 / v2.1, Insomnia v4 and Bruno collection JSON: the three DRS exports. They're detected from the file. |
| Where it lands | The Saved library. The library's **Import** opens a preview dialog when the file is a collection; it lists each request with its mode or why it's skipped, and saves the ones you pick. |
| Variables | Values the file gives become the request's own variables (#227 PR 3). Placeholders it gives no value for are left to the environment, and the dialog names them. `accessToken` is never imported. |
| Coverage | The same requests the cURL import opens. Anything else is listed as skipped, with the cURL import's reason. |

## How it works

- **`engine/collectionImport/collectionFile.ts`** reads the file into a neutral list: folders, name, method, URL, enabled headers and body.
  - Insomnia's `{{ _.name }}` becomes `{{name}}`.
  - Insomnia's `parameters` are added to the URL.
  - A form, file or GraphQL body is a reason to skip the request.
  - Auth, scripts, tests and examples aren't read.
  - Limits: at most 500 requests, 16 folder levels and 20 MB.
- **`engine/collectionImport/importCollection.ts`** passes each request through `importCommand`, the cURL import's reader that takes an already-parsed request.
  - That reader applies the same checks: a Dataverse Web API URL, a known table, GUID ids, a JSON body, and no credentials or browser headers.
  - `savedStateFor` builds the saved state from the mode's initial state (now in `state/initialModeStates.ts`) and the same `applyImport` functions the modes use, then serializes it the way the mode would save it.
- **Base URL.** A URL that starts with a variable has it read as the environment's address:
  - With an `https://` value (expanded through nested variables, such as `{{url}}/api/data/v{{version}}/`), the host is dropped. A host other than the connected one gets one note for the file.
  - With no value in the file (Microsoft's Postman setup keeps `{{webapiurl}}` in an environment file), the URL is read as being under `/api/data/v9.2/`, with a warning on that request.
- **Placeholders through the reader.** The reader wants GUIDs and JSON, so `tokenizeImportText` swaps each `{{name}}` for a token that passes, and `untokenizeImport` puts them back in the saved state:
  - a GUID-shaped token in a key, `({{acct}})`, or for a variable whose value is a GUID;
  - the quoted export token (#227 PR 2) outside a JSON string;
  - the bare export token anywhere else.
- **Saving.**
  - `importedEntryProblem` checks each request once more, as it does for any entry from outside the library (#221).
  - A name already in the library gets `(n)`; those rows start unpicked.
  - The library's 200-request limit is checked before anything is saved.

## Untrusted files

An independent review before the PR (a crafted file trying to send something other than what the dialog shows) led to these:

- **Control characters.** A file variable whose value has a line break or control character isn't imported, and the file gets a note. A resolved `$batch` request URL with one is refused in `itemToWire`. Before this, a variable could add a request to a batch; that was possible since #227, and an imported file made it easy to miss.
- **Rows to review.** A request that sets an impersonation header (`MSCRMCallerID`, `CallerObjectId`) or a bypass header, or whose address was guessed, or whose record-id variable has a non-GUID value says so in orange. Those rows start unpicked.
- **Credentials.** A Postman `secret` variable's value isn't read. A variable whose name looks like a credential (token, secret, password, API key, auth, cookie) isn't kept as a request variable, because those are never secret; it's listed to define in Variables.
- **Size.**
  - Nested variable expansion stops at 4,096 characters.
  - The JSON string scan answers by binary search, so a large body with many placeholders stays fast.
- **Token collisions.** A request that already contains the import tokens' text is skipped rather than read back wrong.
- **Format details.**
  - Postman v2.0's `id` variable names are read.
  - A Postman dynamic variable (`{{$guid}}`) or an Insomnia template tag in any field makes the request skipped.
  - An Insomnia GraphQL body is skipped.
  - Bruno uses the file's active environment.
- **Tables.** The dialog waits for the table list before reading, so requests aren't reported as unknown tables while it loads.

## Round trip

`importCollection.test.ts` exports a library to each format, imports it back, and checks that the re-imported requests export to the same method, path, headers and body. Variables are kept and a secret is left out.

## Fixed along the way

The saved-requests import refused an entry whose record id was a `{{name}}` placeholder (allowed since #227 PR 1). `importedEntryProblem` now lets a whole-value placeholder through; the mode checks the resolved value before sending.

## Not in this PR

- File uploads. The cURL import doesn't open them either.
- Associate / Disassociate (`$ref`), functions and single-column PUT were left out of this PR and added straight after, for both imports. See "Follow-up" below.
- Insomnia v5 (YAML) and Bruno `.bru` folders.
- Postman environment files, imported as environment variables.

## Follow-up: $ref, functions and single-column PUT

The shared reader (`importCommand`) now opens these, so the cURL import and a collection import both get them.

- **`$ref`.**
  - `POST <set>(<id>)/<nav>/$ref` for a collection-valued navigation, and `PUT …/<nav>/$ref` for a lookup, become an Associate. The body's `@odata.id` must name a row of the navigation's target table.
  - `DELETE …/<nav>(<rid>)/$ref`, `DELETE …/<nav>/$ref?$id=…` and, for a lookup, `DELETE …/<nav>/$ref` become a Disassociate.
  - The method has to fit the navigation's cardinality.
- **Functions.**
  - `GET <Function>(…)`, unbound or bound (`<set>[(<id>)]/Microsoft.Dynamics.CRM.<Function>(…)`), become an Execute Function call.
  - Parameters are read inline or from `@p` aliases, and each URL literal is turned into the JSON value `decodeParamFromBody` already reads. Literals: quoted text with `''`, numbers, booleans, `null`, enum members (flags combined), `{'@odata.id': …}` references, JSON lists, and unquoted GUIDs and dates.
  - An unbound call is recognised before the path is split, so a parameter holding `)` still reads.
- **Single-column PUT.**
  - `PUT <set>(<id>)/<column>` with `{"value": …}` opens Update in PUT mode on that column. The value is read with `decodeFieldBody`, as a PATCH body is.
  - A `null` value is refused: clearing a column is a `DELETE` of the column.
- **Round trip.** A DRS export of these imports back to the same request. The exception is clearing a lookup: Disassociate sends that as `PATCH <nav>@odata.bind: null`, so it comes back as the Update that sends that PATCH.
- **Found live.** An imported Associate failed with "Pick at least one target" (400, not sent). `buildAssociateRequests` needs the target table's metadata, which only the target picker loaded. The mode now subscribes to the navigation's target table, and `executeAssociate` loads it before building. A saved Associate run in a fresh session had the same gap.

// Loading a saved request (#456): the mode decides first, and only an entry
// it accepts brings its own variables (#227) and tests (#267) along. A
// refused one (another mode's, or a table / action this environment lacks)
// leaves the current request's untouched.

import type { SavedRequest } from './savedRequests';
import { normalizeRequestVariables, setRequestVariables } from './requestScopedVariables';
import { setRequestTests } from './requestTests';

/** Resolves true when the mode took the entry. */
export async function loadSavedEntry(
  entry: SavedRequest,
  modeId: string,
  onLoadSaved: (entry: SavedRequest) => void | boolean | Promise<void | boolean>,
): Promise<boolean> {
  let accepted: void | boolean;
  try {
    accepted = await onLoadSaved(entry);
  } catch (e) {
    console.error('Loading the saved request failed', e);
    return false;
  }
  if (accepted === false) return false;
  setRequestVariables(modeId, normalizeRequestVariables(entry.variables));
  setRequestTests(modeId, entry.tests);
  return true;
}

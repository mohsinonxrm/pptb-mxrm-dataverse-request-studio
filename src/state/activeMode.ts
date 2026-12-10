// The request type on screen (#267): its id keys the request's own tests and
// variables. Provided by the frame; null outside it (tests, previews).
import { createContext, useContext } from 'react';

export const ActiveModeContext = createContext<string | null>(null);

export const useActiveModeId = (): string | null => useContext(ActiveModeContext);

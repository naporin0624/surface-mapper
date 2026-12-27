import type { Messages } from './messages';

export const EMPTY_RESPONSE = 'empty response';
export const UNKNOWN_ERROR = 'unknown error';
export const DISCARDED_SWITCHED = 'edits discarded: collection switched';
export const DISCARDED_UNCONFIRMED = 'edits discarded: collection unconfirmed';
export const DISCARDED_ORIGIN_CHANGED = 'edits discarded: origin changed';
export const DISCARDED_RECREATED = 'edits discarded: mapping recreated';
export const DISCARDED_UNIDENTIFIED = 'edits discarded: mapping unidentified';
export const DISCARDED_REMOVED = 'edits discarded: mapping removed';
export const IMPORT_CHECKING = 'import refused: checking';
export const IMPORT_DISCONNECTED = 'import refused: disconnected';

/** Why unsent edits were thrown away. */
const localizeDiscarded = (t: Messages, text: string): string => {
  switch (text) {
    case DISCARDED_SWITCHED:
      return t.errorDiscardedSwitched;
    case DISCARDED_UNCONFIRMED:
      return t.errorDiscardedUnconfirmed;
    case DISCARDED_ORIGIN_CHANGED:
      return t.errorDiscardedOriginChanged;
    case DISCARDED_RECREATED:
      return t.errorDiscardedRecreated;
    case DISCARDED_UNIDENTIFIED:
      return t.errorDiscardedUnidentified;
    case DISCARDED_REMOVED:
      return t.errorDiscardedRemoved;
    default:
      return text;
  }
};

export const localizeError = (t: Messages, text: string): string => {
  switch (text) {
    case EMPTY_RESPONSE:
      return t.errorEmptyResponse;
    case UNKNOWN_ERROR:
      return t.errorUnknown;
    case IMPORT_CHECKING:
      return t.errorImportChecking;
    case IMPORT_DISCONNECTED:
      return t.errorImportDisconnected;
    default:
      return localizeDiscarded(t, text);
  }
};

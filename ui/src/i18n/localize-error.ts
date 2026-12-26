import type { Messages } from './messages';

export const EMPTY_RESPONSE = 'empty response';
export const UNKNOWN_ERROR = 'unknown error';
export const EDITS_DISCARDED = 'edits discarded';
export const IMPORT_PAUSED = 'import paused';

export const localizeError = (t: Messages, text: string): string => {
  switch (text) {
    case EMPTY_RESPONSE:
      return t.errorEmptyResponse;
    case UNKNOWN_ERROR:
      return t.errorUnknown;
    case EDITS_DISCARDED:
      return t.errorEditsDiscarded;
    case IMPORT_PAUSED:
      return t.errorImportPaused;
    default:
      return text;
  }
};

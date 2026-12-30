// Shared timings, sizes, and runtime-file names for the GNOME extension.
// Values match the previous single-file implementation so keyboard behavior stays the same.

export const FOCUS_FILE = 'pen-helper-focus';
export const MODE_FILE = 'pen-helper-mode';
export const EDITABLE_FILE = 'pen-helper-editable';
export const TAP_FILE = 'pen-helper-tap';

export const CTL_BIN = '/usr/local/bin/pen-helper-ctl';
export const PAD_BIN = '/usr/local/bin/pen-handwriting-pad';

export const POLL_INTERVAL_MS = 250;
export const ADDRESS_OPEN_DELAY_MS = 220;
export const ADDRESS_RELEASE_DELAY_MS = 250;
export const APP_EDITABLE_DELAY_MS = 180;
export const APP_EDITABLE_RETRY_MS = 150;
export const APP_EDITABLE_RETRY_LIMIT = 5;
export const OUTSIDE_TAP_POLL_MS = 120;
export const OUTSIDE_TAP_IME_TRIES = 3;
export const OUTSIDE_TAP_ATSPI_TRIES = 10;
export const DAEMON_TAP_REUSE_MS = 600;
export const RECENT_TAP_MS = 2500;
export const TAP_MATCH_PX = 20;
export const TAP_SLOP_PX = 15;
export const TAP_MAX_MS = 700;
export const KEYBOARD_HIT_SLOP_PX = 4;
export const HIDE_BUTTON_PARENT_DEPTH = 4;

export const ADDRESS_BAR_MIN_Y = 24;
export const ADDRESS_BAR_MAX_Y = 108;
export const ADDRESS_BAR_MIN_X = 80;
export const ADDRESS_BAR_RIGHT_INSET = 120;

export const FLOAT_WIDTH_RATIO = 0.72;
export const FLOAT_HEIGHT_RATIO = 0.36;
export const FLOAT_BOTTOM_MARGIN = 48;
export const FLOAT_DEFAULT_LIFT = 24;
export const DOCK_LANDSCAPE_HEIGHT_RATIO = 0.38;
export const DOCK_PORTRAIT_HEIGHT_RATIO = 0.28;

export const MIN_PILL_RIGHT_INSET = 148;
export const MIN_PILL_BOTTOM_INSET = 56;

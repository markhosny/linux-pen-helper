(function (ns) {
  ns.PING_INTERVAL_MS = 2500;
  ns.DOUBLE_TAP_MOVE_PX = 12;
  ns.DOUBLE_TAP_MAX_MS = 400;
  ns.DOUBLE_TAP_GAP_MS = 450;
  ns.DOUBLE_TAP_SLOP_PX = 30;
  ns.DOUBLE_TAP_SHOW_DELAY_MS = 60;
  ns.FOCUS_KEYBOARD_WINDOW_MS = 900;
  ns.GESTURE_MAX_AGE_SEC = 3;
  ns.RECENT_POINTER_MS = 1500;
  ns.EDITABLE_HIT_SLOP_PX = 8;
  ns.TOAST_MS = 1100;
  ns.KEYBOARD_MAX_HEIGHT_RATIO = 0.4;
  ns.KEYBOARD_BAR_PX = 74;
  ns.KEYBOARD_GAPS_PX = 24;
  ns.KEYBOARD_KEY_MIN_PX = 34;
  ns.KEYBOARD_KEY_MAX_DOCKED_PX = 64;
  ns.KEYBOARD_KEY_MAX_FLOAT_PX = 52;
  ns.FLOAT_DEFAULT_WIDTH = 560;
  ns.FLOAT_DEFAULT_HEIGHT = 220;
  ns.FLOAT_MARGIN_PX = 16;
  ns.DRAG_START_PX = 6;
  ns.PAGE_PAD_EXTRA_PX = 12;
  ns.REVEAL_GAP_PX = 12;
  ns.REVEAL_TOP_PX = 8;
  ns.LIFT_TOP_PX = 8;
  ns.BORDER_SIDE_MAX_PX = 20;

  ns.TEXT_INPUT_TYPES = ['text', 'search', 'email', 'url', 'tel', 'password', 'number', ''];

  ns.LAYOUTS = {
    en: [
      ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
      ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
      ['SHIFT', 'z', 'x', 'c', 'v', 'b', 'n', 'm', 'BS'],
    ],
    ar: [
      ['ض', 'ص', 'ث', 'ق', 'ف', 'غ', 'ع', 'ه', 'خ', 'ح', 'ج', 'د'],
      ['ش', 'س', 'ي', 'ب', 'ل', 'ا', 'ت', 'ن', 'م', 'ك', 'ط'],
      ['SHIFT', 'ئ', 'ء', 'ؤ', 'ر', 'لا', 'ى', 'ة', 'و', 'ز', 'ظ', 'BS'],
    ],
    arShift: [
      ['َ', 'ً', 'ُ', 'ٌ', 'لإ', 'إ', '‘', '÷', '×', '؛', '<', '>'],
      ['ِ', 'ٍ', ']', '[', 'لأ', 'أ', 'ـ', '،', '/', ':', '"'],
      ['SHIFT', '~', 'ْ', '}', '{', 'لآ', 'آ', '’', ',', '.', '؟', 'BS'],
    ],
    sym: [
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
      ['@', '#', '$', '%', '&', '*', '-', '+', '(', ')'],
      ['/', '\\', ':', ';', '"', "'", '?', '!', ',', '.', 'BS'],
    ],
  };
})(globalThis.PenChrome);

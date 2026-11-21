/**
 * Chord model shared by {@link AveKeybind} and anything that has to label a
 * stored binding (menus, cheat-sheets).
 *
 * Entries are DOM `KeyboardEvent.code` values (`"KeyS"`, `"ControlLeft"`,
 * `"Numpad1"`), not `key`: the code names the physical key, so the same binding
 * survives a layout change and the left/right modifiers stay distinguishable.
 */
export type KeybindKeys = string[];

/** Longest chord that can be recorded; the fifth key commits it immediately. */
export const MAX_KEYS = 5;

/** Modifier codes, in the order they are displayed at the front of a chord. */
const MODIFIER_RANK: Record<string, number> = {
    ControlLeft: 0,
    ControlRight: 1,
    ShiftLeft: 2,
    ShiftRight: 3,
    AltLeft: 4,
    AltRight: 5,
    MetaLeft: 6,
    MetaRight: 7,
};

/** Sort rank of keys that are not modifiers; keeps their press order. */
const NON_MODIFIER_RANK = 100;

/** Display names of the modifier keys; the side prefix is added separately. */
const MODIFIER_NAMES: Record<string, string> = {
    ControlLeft: "Ctrl",
    ControlRight: "Ctrl",
    ShiftLeft: "Shift",
    ShiftRight: "Shift",
    AltLeft: "Alt",
    AltRight: "Alt",
    MetaLeft: "Win",
    MetaRight: "Win",
};

/** Punctuation keys whose `code` is not readable on its own. */
const PUNCTUATION_NAMES: Record<string, string> = {
    Backquote: "`",
    Backslash: "\\",
    BracketLeft: "[",
    BracketRight: "]",
    Comma: ",",
    Equal: "=",
    IntlBackslash: "\\",
    IntlRo: "\\",
    IntlYen: "¥",
    Minus: "-",
    Period: ".",
    Quote: "'",
    Semicolon: ";",
    Slash: "/",
};

/** Named keys (navigation, editing, locks) whose `code` reads poorly. */
const SPECIAL_NAMES: Record<string, string> = {
    ArrowDown: "↓",
    ArrowLeft: "←",
    ArrowRight: "→",
    ArrowUp: "↑",
    Backspace: "Backspace",
    CapsLock: "CapsLock",
    ContextMenu: "Menu",
    Delete: "Del",
    End: "End",
    Enter: "Enter",
    Escape: "Esc",
    Home: "Home",
    Insert: "Ins",
    NumLock: "NumLock",
    PageDown: "PgDn",
    PageUp: "PgUp",
    Pause: "Pause",
    PrintScreen: "PrtSc",
    ScrollLock: "ScrollLock",
    Space: "Space",
    Tab: "Tab",
};

/** Numpad keys that are not a plain digit; digits fall through unchanged. */
const NUMPAD_NAMES: Record<string, string> = {
    Add: "+",
    Comma: ",",
    Decimal: ".",
    Divide: "/",
    Enter: "Enter",
    Equal: "=",
    Multiply: "*",
    Subtract: "-",
};

/**
 * Display label of one key.
 *
 * `translate` is only consulted for the words the language packs own — the
 * numpad prefix today; key names are physical, not prose, and stay as they are.
 */
function keyLabel(code: string, translate: (key: string) => string): string {
    const modifier = MODIFIER_NAMES[code];
    if (modifier !== undefined) {
        const side = code.endsWith("Left") ? "L " : code.endsWith("Right") ? "R " : "";
        return `${side}${modifier}`;
    }

    const numpad = /^Numpad(.+)$/.exec(code);
    if (numpad !== null) {
        return `${translate("ave.keybind.numpad")} ${NUMPAD_NAMES[numpad[1]] ?? numpad[1]}`;
    }

    const letter = /^Key([A-Z])$/.exec(code);
    if (letter !== null) return letter[1];

    const digit = /^Digit(\d)$/.exec(code);
    if (digit !== null) return digit[1];

    if (/^F\d{1,2}$/.test(code)) return code;

    return PUNCTUATION_NAMES[code] ?? SPECIAL_NAMES[code] ?? code;
}

/**
 * Renders a chord as `Ctrl + Shift + S`, the same text the control shows.
 *
 * Pass the `t` of `useTranslation()` as `translate` so the words that live in
 * the language packs follow the interface language.
 */
export function formatKeybind(keys: readonly string[], translate: (key: string) => string): string {
    return keys.map((code) => keyLabel(code, translate)).join(" + ");
}

/** Stable sort that moves the modifiers to the front, in the usual order. */
export function sortKeys(keys: readonly string[]): KeybindKeys {
    return [...keys].sort(
        (left, right) =>
            (MODIFIER_RANK[left] ?? NON_MODIFIER_RANK) -
            (MODIFIER_RANK[right] ?? NON_MODIFIER_RANK),
    );
}

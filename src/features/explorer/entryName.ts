/**
 * Windows file-name rules shared by the rename input and the Rust command.
 *
 * The input uses {@link isForbiddenNameCharacter} and
 * {@link containsForbiddenNameCharacter} to reject keystrokes and pastes, and
 * {@link validateEntryName} for the rules a keystroke filter cannot express
 * (reserved device names, a trailing dot or space). `src-tauri/src/commands/fs.rs`
 * mirrors the same rules: the frontend is a convenience, never the guarantee.
 */

/**
 * Characters Windows refuses in a name: the reserved punctuation plus every
 * control character (which can only arrive through a paste or an IME).
 */
const FORBIDDEN_NAME_CHARACTERS = /[<>:"/\\|?*\p{Cc}]/u;

/**
 * Device names that are reserved whatever their extension: `CON.txt` still
 * names the console device, not a file.
 */
const RESERVED_NAMES = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

/** Whether a single typed character may not appear in an entry name. */
export function isForbiddenNameCharacter(character: string): boolean {
    return FORBIDDEN_NAME_CHARACTERS.test(character);
}

/** Whether any character of `value` may not appear in an entry name. */
export function containsForbiddenNameCharacter(value: string): boolean {
    return FORBIDDEN_NAME_CHARACTERS.test(value);
}

/**
 * Why `name` cannot be used as an entry name, or `null` when it can.
 *
 * The reason is only used for tests and debugging: the UI shows one generic
 * notification, because the user does not need to know which rule was hit.
 */
export function validateEntryName(name: string): string | null {
    // A name made only of spaces is visually empty: treat it like an empty
    // input so cancelling it does not raise a warning.
    if (name.trim().length === 0 || name === "." || name === "..") return "empty";

    if (containsForbiddenNameCharacter(name)) return "characters";

    // Windows silently strips these instead of refusing the name, which would
    // leave the entry with a different name than the user typed.
    if (name.endsWith(" ") || name.endsWith(".")) return "trailing";

    if (RESERVED_NAMES.test(name)) return "reserved";

    return null;
}

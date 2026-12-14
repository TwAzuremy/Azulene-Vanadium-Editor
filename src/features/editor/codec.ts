import type { Encoding, Eol } from "@/bindings.ts";

/**
 * Encodes one chunk of editor text for the disk.
 *
 * The editor always holds LF; `eol` decides what the file gets. Chunks arrive
 * on line boundaries, so replacing `\n` per chunk can never split a `\r\n`.
 * The BOM is prepended only to the first chunk.
 */
export function encodeChunk(text: string, encoding: Encoding, eol: Eol, bom: boolean): Uint8Array {
    let body =
        eol === "crlf"
            ? text.replaceAll("\n", "\r\n")
            : eol === "cr"
              ? text.replaceAll("\n", "\r")
              : text;

    if (bom) body = `\uFEFF${body}`;

    if (encoding === "utf16Le" || encoding === "utf16Be") {
        const little = encoding === "utf16Le";
        const bytes = new Uint8Array(body.length * 2);

        for (let i = 0; i < body.length; i += 1) {
            const code = body.charCodeAt(i);
            bytes[i * 2 + (little ? 0 : 1)] = code & 0xff;
            bytes[i * 2 + (little ? 1 : 0)] = code >> 8;
        }

        return bytes;
    }

    // `utf8Bom` is just UTF-8; `hasBom` already carried the decision.
    return new TextEncoder().encode(body);
}

/**
 * Decodes a whole file, yielding between slices so a 50 MiB load does not
 * freeze the window.
 *
 * `TextDecoder` strips the BOM for the UTF encodings, so callers get clean
 * editor text; the BOM is remembered in metadata through `stat_file`.
 */
export async function decodeFile(
    bytes: Uint8Array,
    encoding: Encoding,
): Promise<{ text: string; utf16: boolean }> {
    // `stat_file` reports `utf16Le`/`utf16Be`; `TextDecoder` wants the
    // hyphenated WHATWG labels and would throw on the raw variant names.
    const label =
        encoding === "utf16Le" ? "utf-16le" : encoding === "utf16Be" ? "utf-16be" : "utf8";
    const decoder = new TextDecoder(label);
    const slice = 4 * 1024 * 1024;

    if (bytes.length <= slice) {
        return { text: decoder.decode(bytes), utf16: label !== "utf8" };
    }

    const parts: string[] = [];
    for (let offset = 0; offset < bytes.length; offset += slice) {
        const end = Math.min(offset + slice, bytes.length);
        const stream = end < bytes.length;
        parts.push(decoder.decode(bytes.subarray(offset, end), { stream }));

        // Give the renderer a chance between slices; the decode itself is
        // synchronous and would otherwise block the first paint.
        await new Promise((resolve) => setTimeout(resolve, 0));
    }

    return { text: parts.join(""), utf16: label !== "utf8" };
}

/**
 * Normalizes CRLF and lone CR to LF.
 *
 * The editor holds LF only; `encodeChunk` puts the file's original EOL back on
 * save. Without this, every `\r` would show up as a control character and the
 * CRLF conversion on save would double the `\r`.
 */
export function normalizeEol(text: string): string {
    return text.includes("\r") ? text.replaceAll("\r\n", "\n").replaceAll("\r", "\n") : text;
}

/**
 * Detects whether a document predominantly indents with tabs or spaces.
 *
 * Only the first lines are sampled: indentation style is a property of the
 * file as a whole, and scanning a 50 MiB document to answer this would be
 * wasteful. Files without a clear majority are treated as space-indented,
 * matching the project default.
 */
export function detectIndentStyle(text: string): "tabs" | "spaces" {
    let tabs = 0;
    let spaces = 0;
    let lines = 0;
    let start = 0;

    while (start < text.length && lines < 5000) {
        const newline = text.indexOf("\n", start);
        const end = newline === -1 ? text.length : newline;

        if (text.charCodeAt(start) === 9) {
            tabs += 1;
        } else if (text.startsWith("    ", start)) {
            spaces += 1;
        }

        start = end + 1;
        lines += 1;
    }

    return tabs > spaces ? "tabs" : "spaces";
}

/** Longest line in `text`, counted in UTF-16 code units, taking the first `limit`. */
export function longestLine(text: string, limit = 10 * 1024 * 1024): number {
    const capped = text.length > limit ? text.slice(0, limit) : text;
    let longest = 0;
    let current = 0;

    for (let i = 0; i < capped.length; i += 1) {
        if (capped.charCodeAt(i) === 10) {
            if (current > longest) longest = current;
            current = 0;
        } else {
            current += 1;
        }
    }

    return Math.max(longest, current);
}

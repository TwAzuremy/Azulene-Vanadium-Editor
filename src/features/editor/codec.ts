import { invoke } from "@tauri-apps/api/core";
import type { Encoding, Eol } from "@/bindings.ts";

const UTF_ENCODINGS: ReadonlySet<Encoding> = new Set([
    "utf8",
    "utf8Bom",
    "utf16Le",
    "utf16Be",
    "utf32Le",
    "utf32Be",
]);

/**
 * Canonical name of an encoding for the footer and metadata.
 *
 * `Other` keeps the detector's label (for example `windows-1251`) so the
 * footer can show what the file actually is instead of a generic bucket.
 */
export function canonicalEncodingLabel(encoding: Encoding, label?: string): string {
    switch (encoding) {
        case "utf8":
        case "utf8Bom":
            return "UTF-8";
        case "utf16Le":
            return "UTF-16LE";
        case "utf16Be":
            return "UTF-16BE";
        case "utf32Le":
            return "UTF-32LE";
        case "utf32Be":
            return "UTF-32BE";
        case "ascii":
            return "ASCII";
        case "iso88591":
            return "ISO-8859-1";
        case "windows1252":
            return "Windows-1252";
        case "gb2312":
            return "GB2312";
        case "gbk":
            return "GBK";
        case "big5":
            return "Big5";
        case "shiftJis":
            return "Shift_JIS";
        case "eucKr":
            return "EUC-KR";
        case "other":
            return label !== undefined && label !== "" ? label : "Other";
        case "unknown":
            return "";
    }
}

/** Encoding label passed to `encoding_rs` for legacy encoders. */
function legacyEncodingLabel(encoding: Encoding, label?: string): string {
    switch (encoding) {
        case "windows1252":
            return "windows-1252";
        case "gb2312":
        case "gbk":
            // encoding_rs maps the GB2312 label to its GBK decoder/encoder.
            return "gbk";
        case "big5":
            return "big5";
        case "shiftJis":
            return "shift_jis";
        case "eucKr":
            return "euc-kr";
        case "other":
            if (label === undefined || label === "") {
                throw new Error("The detected encoding has no label");
            }
            return label;
        default:
            throw new Error(`No legacy encoder for ${encoding}`);
    }
}

/** WHATWG TextDecoder label for encodings the renderer decodes itself. */
function decoderLabel(encoding: Encoding, label?: string): string {
    switch (encoding) {
        case "utf8":
        case "utf8Bom":
            return "utf-8";
        case "utf16Le":
            return "utf-16le";
        case "utf16Be":
            return "utf-16be";
        case "windows1252":
            return "windows-1252";
        case "gb2312":
        case "gbk":
            return "gbk";
        case "big5":
            return "big5";
        case "shiftJis":
            return "shift_jis";
        case "eucKr":
            return "euc-kr";
        case "other":
            if (label === undefined || label === "") {
                throw new Error("The detected encoding has no label");
            }
            return label;
        default:
            throw new Error(`No decoder for ${encoding}`);
    }
}

function encodeUtf32(text: string, little: boolean): Uint8Array {
    const bytes = new Uint8Array(text.length * 4);
    let offset = 0;

    for (let i = 0; i < text.length;) {
        let code = text.codePointAt(i) ?? 0;
        i += code > 0xffff ? 2 : 1;

        if (code >= 0xd800 && code <= 0xdfff) {
            // An unpaired surrogate is not a Unicode scalar value.
            code = 0xfffd;
        }

        bytes[offset + (little ? 0 : 3)] = code & 0xff;
        bytes[offset + (little ? 1 : 2)] = (code >> 8) & 0xff;
        bytes[offset + (little ? 2 : 1)] = (code >> 16) & 0xff;
        bytes[offset + (little ? 3 : 0)] = (code >> 24) & 0xff;
        offset += 4;
    }

    return bytes.subarray(0, offset);
}

function encodeSingleByte(text: string, max: number): Uint8Array {
    const bytes = new Uint8Array(text.length);
    let offset = 0;

    for (let i = 0; i < text.length;) {
        const code = text.codePointAt(i) ?? 0;
        i += code > 0xffff ? 2 : 1;
        bytes[offset] = code <= max ? code : 0x3f;
        offset += 1;
    }

    return bytes.subarray(0, offset);
}

function decodeLatin1(bytes: Uint8Array): string {
    let out = "";
    const chunk = 8192;
    for (let i = 0; i < bytes.length; i += chunk) {
        out += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return out;
}

function decodeAscii(bytes: Uint8Array): string {
    let out = "";
    const chunk = 8192;
    for (let i = 0; i < bytes.length; i += chunk) {
        const codes: number[] = [];
        for (const byte of bytes.subarray(i, i + chunk)) codes.push(byte < 0x80 ? byte : 0xfffd);
        out += String.fromCharCode(...codes);
    }
    return out;
}

function decodeUtf32(bytes: Uint8Array, little: boolean): string {
    let out = "";
    for (let i = 0; i + 4 <= bytes.length; i += 4) {
        const code = little
            ? (bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24)) >>> 0
            : ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;

        out +=
            code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)
                ? "\uFFFD"
                : String.fromCodePoint(code);
    }
    return out;
}

/**
 * Encodes one chunk of editor text for the disk.
 *
 * The editor always holds LF; `eol` decides what the file gets. Chunks arrive
 * on line boundaries, so replacing `\n` per chunk can never split a `\r\n`.
 * The BOM is prepended only to the first chunk.
 */
export async function encodeChunk(
    text: string,
    encoding: Encoding,
    eol: Eol,
    bom: boolean,
    encodingLabel?: string,
): Promise<Uint8Array> {
    let body =
        eol === "crlf"
            ? text.replaceAll("\n", "\r\n")
            : eol === "cr"
              ? text.replaceAll("\n", "\r")
              : text;

    if (bom && UTF_ENCODINGS.has(encoding)) body = `\uFEFF${body}`;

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

    if (encoding === "utf32Le" || encoding === "utf32Be") {
        return encodeUtf32(body, encoding === "utf32Le");
    }

    if (encoding === "ascii") return encodeSingleByte(body, 0x7f);
    if (encoding === "iso88591") return encodeSingleByte(body, 0xff);

    if (encoding === "utf8" || encoding === "utf8Bom") {
        // `utf8Bom` is just UTF-8; `hasBom` already carried the decision.
        return new TextEncoder().encode(body);
    }

    if (encoding === "unknown") throw new Error("Cannot save with an unknown encoding");

    // Legacy encodings need `encoding_rs`; the raw command takes the UTF-8
    // text and returns the encoded bytes.
    const input = new TextEncoder().encode(body);
    const buffer = await invoke<ArrayBuffer>("encode_chunk", input, {
        headers: { "x-encoding": legacyEncodingLabel(encoding, encodingLabel) },
    });
    return new Uint8Array(buffer);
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
    encodingLabel?: string,
): Promise<{ text: string; unitBytes: number }> {
    const slice = 4 * 1024 * 1024;
    const unitBytes =
        encoding === "utf16Le" || encoding === "utf16Be"
            ? 2
            : encoding === "utf32Le" || encoding === "utf32Be"
              ? 4
              : 1;

    if (encoding === "utf32Le" || encoding === "utf32Be") {
        const little = encoding === "utf32Le";
        const parts: string[] = [];
        let start = 0;

        // Skip a leading BOM, matching TextDecoder's default BOM handling.
        if (bytes.length >= 4) {
            const first = little
                ? (bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24)) >>> 0
                : ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
            if (first === 0xfeff) start = 4;
        }

        for (let offset = start; offset < bytes.length; offset += slice) {
            const end = offset + ((Math.min(offset + slice, bytes.length) - offset) & ~3);
            if (end <= offset) break;
            parts.push(decodeUtf32(bytes.subarray(offset, end), little));
            if (end < bytes.length) await new Promise((resolve) => setTimeout(resolve, 0));
        }

        return { text: parts.join(""), unitBytes };
    }

    if (encoding === "iso88591" || encoding === "ascii") {
        const parts: string[] = [];
        const decode = encoding === "iso88591" ? decodeLatin1 : decodeAscii;
        for (let offset = 0; offset < bytes.length; offset += slice) {
            const end = Math.min(offset + slice, bytes.length);
            parts.push(decode(bytes.subarray(offset, end)));
            if (end < bytes.length) await new Promise((resolve) => setTimeout(resolve, 0));
        }
        return { text: parts.join(""), unitBytes };
    }

    const decoder = new TextDecoder(decoderLabel(encoding, encodingLabel));

    if (bytes.length <= slice) {
        return { text: decoder.decode(bytes), unitBytes };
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

    return { text: parts.join(""), unitBytes };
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

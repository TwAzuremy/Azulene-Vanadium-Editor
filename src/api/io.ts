import { invoke } from "@tauri-apps/api/core";
import { commands } from "@/bindings.ts";
import { call } from "@/ipc/client.ts";
import { log } from "@/log/log.ts";
import type {
    FileMeta,
    LineWindow,
    SaveBeginResult,
    SaveCommitResult,
    SaveOptions,
} from "@/bindings.ts";

/**
 * Result of one raw `save_chunk` call.
 *
 * Declared here rather than imported: `save_chunk` is a raw command (its
 * argument is a `tauri::ipc::Request`), so specta never sees its return type
 * and `bindings.ts` does not export it.
 */
type SaveChunkResult = { written: number };

/**
 * Chunk size for `save_chunk` and for the decode loop.
 *
 * 512 KiB keeps a single raw IPC message small enough that the main thread can
 * interleave rendering, while still amortizing the per-call overhead over a
 * multi-megabyte save.
 */
export const IO_CHUNK_BYTES = 512 * 1024;

/**
 * File I/O used by the editor.
 *
 * `statFile` and the save lifecycle commands are generated bindings; the two
 * commands that move raw bodies are invoked by hand because
 * `tauri::ipc::Response` / `tauri::ipc::Request` are not specta types.
 */
export const ioApi = {
    statFile: (path: string): Promise<FileMeta> => call(() => commands.statFile(path)),

    /**
     * Reads the whole file as bytes.
     *
     * The backend answers with a raw body, which Tauri turns into an
     * `ArrayBuffer`; JSON/base64 would inflate the transfer and add a full
     * intermediate string.
     */
    readFileBytes: async (path: string): Promise<Uint8Array> => {
        const buffer = await invoke<ArrayBuffer>("read_file_bytes", { path });
        return new Uint8Array(buffer);
    },

    saveBegin: (path: string, options: SaveOptions): Promise<SaveBeginResult> =>
        call(() => commands.saveBegin(path, options)),

    /**
     * Appends one chunk to an open save session.
     *
     * The session id and the byte offset travel as headers because the command
     * body is the raw chunk; the backend rejects a chunk whose offset does not
     * match what it has already written.
     */
    saveChunk: async (
        sessionId: string,
        offsetBytes: number,
        bytes: Uint8Array,
    ): Promise<SaveChunkResult> =>
        invoke<SaveChunkResult>("save_chunk", bytes, {
            headers: {
                "x-save-id": sessionId,
                "x-offset": String(offsetBytes),
            },
        }),

    saveCommit: (sessionId: string): Promise<SaveCommitResult> =>
        call(() => commands.saveCommit(sessionId)),

    saveAbort: async (sessionId: string): Promise<void> => {
        try {
            await call(() => commands.saveAbort(sessionId));
        } catch (error) {
            // Aborting is best-effort cleanup: the temp file may already be
            // gone after a failed commit, and that is not worth surfacing.
            log.warn(`save_abort failed for ${sessionId}`, error);
        }
    },

    lineWindow: (path: string, firstLine: number, count: number): Promise<LineWindow> =>
        call(() => commands.lineWindow(path, firstLine, count)),
};

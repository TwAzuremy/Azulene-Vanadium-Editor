import { ioApi } from "@/api/io.ts";
import i18n from "i18next";
import { useDocStore } from "@/stores/doc.ts";
import { getRuntime } from "@features/editor/docRuntime.ts";
import { encodeChunk } from "@features/editor/codec.ts";
import type { DocumentSnapshot } from "@ui/editor/editorImplementation.ts";
import { normalizeError } from "@/ipc/error.ts";
import { log } from "@/log/log.ts";

/** Result of one save attempt, as the scheduler needs to see it. */
export type SaveOutcome = "saved" | "conflict" | "clean" | "failed" | "skipped";

export type SaveRequest = {
    /** Snapshot captured synchronously before the view could switch away. */
    snapshot: DocumentSnapshot;

    /** Overwrite the disk even if it changed (the conflict banner's action). */
    force?: boolean;
};

/**
 * Writers are serialized: two documents saving at once would each open a
 * sibling temp file, and on Windows the rename dance is much easier to reason
 * about with a single writer.
 */
let writeQueue: Promise<unknown> = Promise.resolve();

/**
 * Saves one document through the session protocol.
 *
 * The caller must pass a snapshot taken while the document was still active;
 * this function never reads the view. That is what makes it safe to call from
 * a tab-switch handler: the snapshot is captured, then the view switches, and
 * the write proceeds in the background.
 */
export function saveDocument(path: string, request: SaveRequest): Promise<SaveOutcome> {
    const meta = useDocStore.getState().docs[path];

    if (meta === undefined || meta.readOnly || meta.mode !== "editor") {
        return Promise.resolve("skipped");
    }

    if (meta.saveState === "writing") {
        // The in-flight save will see the newer version on commit and requeue.
        return Promise.resolve("skipped");
    }

    if (request.snapshot.version === meta.savedVersion) {
        useDocStore.getState().patch(path, { saveState: "clean" });
        return Promise.resolve("clean");
    }

    const run = writeQueue.then(() => performSave(path, request));
    writeQueue = run.then(
        () => undefined,
        () => undefined,
    );

    return run;
}

async function performSave(path: string, request: SaveRequest): Promise<SaveOutcome> {
    const { snapshot, force = false } = request;
    const meta = useDocStore.getState().docs[path];

    if (meta === undefined) return "skipped";

    const store = useDocStore.getState();
    store.patch(path, { saveState: "writing", error: null });

    const eol = meta.eol === "mixed" ? "lf" : meta.eol;
    let sessionId: string | null = null;

    try {
        const begin = await ioApi.saveBegin(path, {
            encoding: meta.encoding,
            eol,
            bom: meta.hasBom,
            expectedSize: meta.baseStat.size,
            expectedMtimeMs: meta.baseStat.mtimeMs,
            force,
        });

        if (begin.kind === "conflict") {
            store.patch(path, {
                saveState: "conflict",
                error: i18n.t("ave.save.conflict.title"),
            });
            return "conflict";
        }

        sessionId = begin.session.sessionId;

        // Chunks are encoded and written in order. Legacy encodings are
        // encoded in the backend, so the offset is only known after encoding;
        // sequencing inside the chain keeps every offset exact.
        let written = 0;
        let chain: Promise<unknown> = Promise.resolve();
        let failed = false;

        // A rope leaf may end between the two halves of a surrogate pair;
        // the high half is carried into the next chunk so UTF-8 encoding
        // does not turn it into U+FFFD.
        let carry = "";
        let firstChunk = true;

        const write = (text: string) => {
            const isFirst = firstChunk;
            firstChunk = false;

            chain = chain.then(async () => {
                if (failed) return;

                const bytes = await encodeChunk(
                    text,
                    meta.encoding,
                    eol,
                    isFirst && meta.hasBom,
                    meta.encodingLabel,
                );
                const offset = written;
                written += bytes.length;

                const result = await ioApi.saveChunk(sessionId as string, offset, bytes);
                if (result.written !== offset + bytes.length) {
                    failed = true;
                    throw new Error(
                        `save_chunk wrote ${result.written} bytes, expected ${offset + bytes.length}`,
                    );
                }
            });
        };

        snapshot.forEachChunk(128 * 1024, (chunk) => {
            let text = carry + chunk;
            carry = "";

            const last = text.charCodeAt(text.length - 1);
            if (last >= 0xd800 && last <= 0xdbff) {
                carry = text.slice(-1);
                text = text.slice(0, -1);
            }

            if (text !== "") write(text);
        });

        if (carry !== "") write(carry);

        await chain;

        const commit = await ioApi.saveCommit(sessionId);

        if (commit.kind === "conflict") {
            store.patch(path, {
                saveState: "conflict",
                error: i18n.t("ave.save.conflict.title"),
            });
            return "conflict";
        }

        const runtime = getRuntime(path);
        const stillDirty = runtime.version !== snapshot.version;

        store.patch(path, {
            saveState: stillDirty ? "pending" : "clean",
            savedVersion: snapshot.version,
            // Mixed input is written as LF; record what actually reached disk.
            eol,
            baseStat: commit.saved,
            size: commit.saved.size,
            mtimeMs: commit.saved.mtimeMs,
            lastSavedAt: Date.now(),
            error: null,
        });

        return "saved";
    } catch (error) {
        const normalized = normalizeError(error);
        log.error(`Autosave failed for ${path}: ${normalized.message}`);

        // `typeof` rather than `!== null`: flow analysis misreads this branch
        // as null-only, and some IDE inspections then offer a "simplify to
        // false" fix that would leak the session's temp file.
        if (typeof sessionId === "string") await ioApi.saveAbort(sessionId);

        store.patch(path, {
            saveState: "failed",
            error: normalized.message,
        });

        return "failed";
    }
}

import { createContext, useCallback, useContext, useMemo, useState } from "react";

/**
 * Identity of one submenu inside a level. Only equality matters: whoever claims
 * the level is the single submenu allowed to be open.
 */
export type ContextMenuLevelId = string;

/**
 * Shared state of one menu level, i.e. a list of rows where **at most one**
 * submenu may be open. {@link AveContextMenu} provides it for the top level and
 * every {@link AveContextSubMenu} provides a fresh one for its own dropdown, so
 * each nesting level stays exclusive on its own.
 */
export type ContextMenuLevelValue = {
    /** The submenu that currently owns the level, if any. */
    openId: ContextMenuLevelId | null;
    /** Opens `id`, closing whichever submenu owned the level before. */
    claim: (id: ContextMenuLevelId) => void;
    /** Closes the level only if `id` still owns it. */
    release: (id: ContextMenuLevelId) => void;
    /** Closes whatever is open; used when the pointer moves to another row. */
    close: () => void;
};

export const ContextMenuLevelContext = createContext<ContextMenuLevelValue | null>(null);

/** Creates the state to hand to a level's provider; see {@link ContextMenuLevelValue}. */
export function useContextMenuLevelValue(): ContextMenuLevelValue {
    const [openId, setOpenId] = useState<ContextMenuLevelId | null>(null);

    const claim = useCallback((id: ContextMenuLevelId) => setOpenId(id), []);

    // A late release from a submenu that already lost the level must not clear
    // the one that replaced it.
    const release = useCallback(
        (id: ContextMenuLevelId) => setOpenId((current) => (current === id ? null : current)),
        [],
    );

    const close = useCallback(() => setOpenId(null), []);

    return useMemo(() => ({ openId, claim, release, close }), [openId, claim, release, close]);
}

/**
 * State of the level the calling row belongs to, or `null` outside a menu (a
 * row rendered on its own still works, it just has nothing to coordinate with).
 */
export function useContextMenuLevel(): ContextMenuLevelValue | null {
    return useContext(ContextMenuLevelContext);
}

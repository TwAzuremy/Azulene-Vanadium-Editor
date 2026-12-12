import "./ave-context-menu-item.scss";
import React, { forwardRef, useEffect, useId, useState } from "react";
import { AveTextProps } from "@ui/text/AveText.tsx";
import { combinedClassName } from "@lib/dom/className.ts";
import AveIcon from "@ui/icon/AveIcon.tsx";
import { useDebounceFn } from "@/hooks/useDebounceFn.ts";
import AveContextMenuItem from "./AveContextMenuItem.tsx";
import { CONTEXT_MENU_ROW, CONTEXT_MENU_SURFACE } from "./contextMenuSurface.ts";
import { useMovingHighlight } from "@lib/dom/useMovingHighlight.ts";
import {
    ContextMenuLevelContext,
    useContextMenuLevel,
    useContextMenuLevelValue,
} from "./contextMenuLevel.ts";

/** How long the pointer must rest on the row before the dropdown opens. */
const HOVER_DELAY = 200;

/**
 * Grace period after the pointer leaves the row before the dropdown closes.
 *
 * The panel is a child of the row, so moving into it never counts as leaving —
 * the delay only covers the pointer briefly overshooting the menu, which would
 * otherwise close and re-open the panel with the full hover delay.
 */
const LEAVE_DELAY = 300;

/**
 * Props of {@link AveContextSubMenu}. Native `<div>` attributes are forwarded to
 * the row element (the one that also owns `ave-context-submenu`); `className`
 * is **merged** with it.
 */
export type AveContextSubMenuProps = {
    /** Leading glyph, laid out in a fixed slot so rows line up with and without one. */
    icon?: React.ReactNode;
    /** Label; expects an `<AveText>` so the row can flex and style it. */
    text: React.ReactElement<AveTextProps>;
    /** Greys the row out and keeps the dropdown from opening. */
    disabled?: boolean;
} & React.HTMLAttributes<HTMLDivElement>;

/**
 * A menu row that opens a nested menu on hover. It is a
 * {@link AveContextMenuItem} with a chevron and a panel in its children, so it
 * inherits the row's layout, hover and disabled styling.
 *
 * Open state is shared with the siblings of its level ({@link ContextMenuLevelContext}),
 * which keeps at most one dropdown open and lets a hover on any other row close
 * this one immediately. The panel gets a level of its own, so nesting works to
 * any depth.
 */
const AveContextSubMenu = forwardRef<HTMLDivElement, AveContextSubMenuProps>(
    (
        { className, icon, text, disabled = false, children, onMouseEnter, onMouseLeave, ...props },
        ref,
    ) => {
        const level = useContextMenuLevel();
        const childLevel = useContextMenuLevelValue();
        const selfId = useId();

        // Only used outside a menu: a standalone submenu should still work.
        const [localOpen, setLocalOpen] = useState(false);
        const open = level ? level.openId === selfId : localOpen;

        const { run: runShow, cancel: cancelShow } = useDebounceFn(
            () => {
                if (disabled) return;
                if (level) level.claim(selfId);
                else setLocalOpen(true);
            },
            { wait: HOVER_DELAY },
        );

        const { run: runHide, cancel: cancelHide } = useDebounceFn(
            () => {
                if (level) level.release(selfId);
                else setLocalOpen(false);
            },
            { wait: LEAVE_DELAY },
        );

        // Unmounting must not leave a dangling claim behind: the level would
        // remember an id nobody can release and stay permanently "occupied".
        const release = level?.release;
        useEffect(() => () => release?.(selfId), [release, selfId]);

        // A disabled row must not keep its dropdown open (or open it later).
        useEffect(() => {
            if (!disabled) return;
            cancelShow();
            release?.(selfId);
        }, [disabled, cancelShow, release, selfId]);

        const closeChildLevel = childLevel.close;

        // Its own band: the panel is a separate surface from the menu it hangs
        // from, so the parent's highlight stays on this row while the pointer
        // moves through the panel's rows.
        const highlight = useMovingHighlight({
            rowSelector: CONTEXT_MENU_ROW,
            surfaceAttribute: CONTEXT_MENU_SURFACE,
        });
        const hideHighlight = highlight.hide;

        // A closed panel keeps its content mounted for the fade; the band must
        // not stay lit on a row nobody is pointing at.
        useEffect(() => {
            if (!open) hideHighlight();
        }, [open, hideHighlight]);

        // The panel is only hidden, not unmounted, so its own level would keep
        // remembering a nested dropdown and show it again the next time this
        // panel opens. Reset it as soon as the panel goes away.
        useEffect(() => {
            if (open) return;
            closeChildLevel();
        }, [open, closeChildLevel]);

        return (
            <AveContextMenuItem
                {...props}
                ref={ref}
                icon={icon}
                text={text}
                trailing={<AveIcon name={"right"} size={"small"} />}
                hovered={open}
                disabled={disabled}
                className={combinedClassName("ave-context-submenu", className)}
                onMouseEnter={(event) => {
                    onMouseEnter?.(event);
                    if (disabled) return;

                    // Re-entering during the grace period keeps the panel open
                    // instead of replaying the hover delay.
                    cancelHide();
                    runShow();
                }}
                onMouseLeave={(event) => {
                    onMouseLeave?.(event);

                    // Left before the hover delay elapsed: the panel never opened,
                    // and a pending open must not fire afterwards.
                    cancelShow();
                    runHide();
                }}
            >
                <ContextMenuLevelContext.Provider value={childLevel}>
                    <div
                        ref={highlight.surfaceRef}
                        className={"ave-context-submenu__container"}
                        {...{ [CONTEXT_MENU_SURFACE]: "" }}
                    >
                        {/*
                         * The panel's own moving highlight; see
                         * {@link useMovingHighlight} for why it is one band.
                         */}
                        <div
                            ref={highlight.highlightRef}
                            className={"ave-context-menu__highlight"}
                            aria-hidden={true}
                        />
                        {children}
                    </div>
                </ContextMenuLevelContext.Provider>
            </AveContextMenuItem>
        );
    },
);

export default AveContextSubMenu;

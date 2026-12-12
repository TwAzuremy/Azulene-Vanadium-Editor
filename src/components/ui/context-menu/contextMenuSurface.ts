/** A row of any context-menu surface; the band only ever sits on one of these. */
export const CONTEXT_MENU_ROW = ".ave-context-menu__item";

/**
 * Marks a menu surface — the menu itself, and every submenu panel. A row
 * belongs to the *nearest* surface above it, so each level keeps its own moving
 * highlight without either side knowing the tree.
 */
export const CONTEXT_MENU_SURFACE = "data-menu-surface";

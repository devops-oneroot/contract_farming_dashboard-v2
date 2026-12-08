"use client";

import { useRouter } from "next/navigation";
import type { KeyboardEvent, MouseEvent } from "react";

/**
 * Makes a whole table row open its detail: a page (pass the href) or a
 * dialog (pass a function).
 *
 *   const rowLink = useRowLink();
 *   <tr {...rowLink(`/farmers/${f._id}`)}>        // navigates
 *   <tr {...rowLink(() => setOpen(r), "align-top")}> // opens a dialog
 *   <tr {...rowLink(undefined)}>                  // plain row, nothing to open
 *
 * Clicks the row must NOT take, so no cell needs its own stopPropagation:
 * - on anything interactive inside it (links, buttons, inputs, selects,
 *   audio controls, role="button"...) - that control does its own thing;
 * - from a portal (a Select's menu, an audio player's dialog): React bubbles
 *   those through the row although they are not inside it on the page;
 * - the end of a text selection - copying a mobile number is not "open".
 * Ctrl/Cmd-click or middle-click on a page link opens it in a new tab, and
 * Enter opens the row from the keyboard.
 */
const INTERACTIVE =
  'a,button,input,select,textarea,label,summary,audio,video,[role="button"],[role="link"],' +
  '[role="checkbox"],[role="switch"],[role="menuitem"],[role="option"],[contenteditable="true"],[data-row-ignore]';

function ignored(e: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>) {
  const row = e.currentTarget;
  const target = e.target as Node | null;
  if (!target || !row.contains(target)) return true; // came from a portal
  const el = target instanceof Element ? target : target.parentElement;
  const hit = el?.closest(INTERACTIVE);
  if (hit && hit !== row && row.contains(hit)) return true;
  return false;
}

export function useRowLink() {
  const router = useRouter();

  return (to: string | (() => void) | undefined | null | false, className = "") => {
    if (!to) return className ? { className } : {};

    const open = (newTab: boolean) => {
      if (typeof to === "function") to();
      else if (newTab) window.open(to, "_blank", "noopener");
      else router.push(to);
    };

    return {
      className: `row-link ${className}`.trim(),
      tabIndex: 0,
      onClick: (e: MouseEvent<HTMLElement>) => {
        if (ignored(e)) return;
        if (window.getSelection()?.toString()) return;
        open(e.ctrlKey || e.metaKey);
      },
      onAuxClick: (e: MouseEvent<HTMLElement>) => {
        if (e.button !== 1 || typeof to !== "string" || ignored(e)) return;
        e.preventDefault();
        open(true);
      },
      onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
        if (e.key !== "Enter" || e.target !== e.currentTarget) return;
        e.preventDefault();
        open(e.ctrlKey || e.metaKey);
      },
    };
  };
}

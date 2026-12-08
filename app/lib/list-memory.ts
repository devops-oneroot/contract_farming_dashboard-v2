/**
 * Remembers where a list was left - its address with filters and page - so a
 * detail page's "Back" returns to exactly that, not to the list's first page.
 *
 * Per browser tab (sessionStorage): a list left in one tab never steers the
 * Back button in another. Every access is guarded - storage can be blocked,
 * and then Back simply goes to the list's start.
 */
const key = (list: string) => `oneroot:list-url:${list}`;

/** Called by the list whenever its address changes. */
export function rememberListUrl(list: string, url: string) {
  try {
    sessionStorage.setItem(key(list), url);
  } catch {
    // Storage blocked: Back falls back to the list's start.
  }
}

/** Where to go back to: the remembered address when it is this list's, else `fallback`. */
export function listUrl(list: string, fallback: string) {
  try {
    const saved = sessionStorage.getItem(key(list));
    if (saved && saved.startsWith(fallback)) return saved;
  } catch {
    // Storage blocked.
  }
  return fallback;
}

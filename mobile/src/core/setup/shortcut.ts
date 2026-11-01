/**
 * The pre-built Apple Pay shortcut is shared as an iCloud link (owner decision, 1 November 2026).
 * The app never fetches it: a tap hands the URL to iOS, which opens it in the Shortcuts app. Only
 * an exact iCloud shortcut link is accepted, so no other remote address can be opened this way.
 */
const ICLOUD_SHORTCUT = /^https:\/\/www\.icloud\.com\/shortcuts\/[0-9a-f]{32}$/;

export function isICloudShortcutLink(url: string): boolean {
  return ICLOUD_SHORTCUT.test(url);
}

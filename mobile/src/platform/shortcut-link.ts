import { isICloudShortcutLink } from '@/core/setup/shortcut';

/**
 * The owner's iCloud link to the pre-built "OX Agent: Record Apple Pay" shortcut. Null until the
 * owner creates it (see docs/apple-pay-shortcut.md); the setup screen then falls back to the
 * manual steps. A value that is not an exact iCloud shortcut link is ignored.
 */
const LINK: string | null = null;

export const SHORTCUT_LINK: string | null = LINK !== null && isICloudShortcutLink(LINK) ? LINK : null;

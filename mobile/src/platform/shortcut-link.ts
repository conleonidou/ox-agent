import { isICloudShortcutLink } from '@/core/setup/shortcut';

/**
 * The owner's iCloud link to the pre-built "OX: Record Apple Pay" shortcut. Set by the owner on 10 November 2026
 * (see docs/apple-pay-shortcut.md); were it null, the setup screen would fall back to the
 * manual steps. A value that is not an exact iCloud shortcut link is ignored.
 */
const LINK: string | null = 'https://www.icloud.com/shortcuts/5c5dc6b5fcaa45e7a99f4137be421ed6';

export const SHORTCUT_LINK: string | null = LINK !== null && isICloudShortcutLink(LINK) ? LINK : null;

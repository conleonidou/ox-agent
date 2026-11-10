import { requireNativeModule } from 'expo';

type OxStorageModule = {
  /** Creates (if needed) and returns the Life Graph directory, excluded from iCloud and device backups. */
  lifeGraphDirectory(): string;
  isExcludedFromBackup(path: string): boolean;
  /** When the welcome was finished or skipped (epoch ms), or null; kept in UserDefaults (welcome-setup-design 7.1). */
  welcomeDoneAt(): number | null;
  setWelcomeDoneAt(millis: number | null): void;
  /** When "I haven't paid" was last tapped on the gone-quiet Apple Pay row (epoch ms), or null (section 6.2). */
  applePayQuietDismissedAt(): number | null;
  setApplePayQuietDismissedAt(millis: number | null): void;
};

export default requireNativeModule<OxStorageModule>('OxStorage');

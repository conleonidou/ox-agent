import { requireNativeModule } from 'expo';

type OxStorageModule = {
  /** Creates (if needed) and returns the Life Graph directory, excluded from iCloud and device backups. */
  lifeGraphDirectory(): string;
  isExcludedFromBackup(path: string): boolean;
};

export default requireNativeModule<OxStorageModule>('OxStorage');

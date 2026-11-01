import { isICloudShortcutLink } from './shortcut';

describe('iCloud shortcut link', () => {
  it('accepts only an exact iCloud shortcut link', () => {
    expect(isICloudShortcutLink('https://www.icloud.com/shortcuts/0123456789abcdef0123456789abcdef')).toBe(true);
    for (const url of [
      'http://www.icloud.com/shortcuts/0123456789abcdef0123456789abcdef',
      'https://icloud.com/shortcuts/0123456789abcdef0123456789abcdef',
      'https://www.icloud.com.evil.example/shortcuts/0123456789abcdef0123456789abcdef',
      'https://www.icloud.com/shortcuts/0123456789abcdef0123456789abcdef?x=1',
      'https://www.icloud.com/shortcuts/0123456789ABCDEF0123456789ABCDEF',
      'https://www.icloud.com/photos/0123456789abcdef0123456789abcdef',
      'shortcuts://',
      '',
    ]) {
      expect(isICloudShortcutLink(url)).toBe(false);
    }
  });
});

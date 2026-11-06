import { dark, darkElevated, light, themeFor } from './theme';

const GREY = /^#([0-9A-F]{2})\1\1$/;

describe('monochrome theme', () => {
  it.each([
    ['light', light],
    ['dark', dark],
    ['dark elevated', darkElevated],
  ])('every %s token is a pure grey (black, white or grey only)', (_, tokens) => {
    for (const [name, value] of Object.entries(tokens)) {
      // Reported as an object so a failure names the offending token.
      expect({ name, value, grey: GREY.test(value) }).toEqual({ name, value, grey: true });
    }
  });

  it('sheets brighten only in Dark Mode', () => {
    expect(themeFor('light', true)).toBe(light);
    expect(themeFor('dark', false)).toBe(dark);
    expect(themeFor('dark', true).card).toBe(darkElevated.card);
    expect(themeFor('dark', true).foreground).toBe(dark.foreground);
  });

  it('light and dark define the same tokens', () => {
    expect(Object.keys(dark).sort()).toEqual(Object.keys(light).sort());
  });
});

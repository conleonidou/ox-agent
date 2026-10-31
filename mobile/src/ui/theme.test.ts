import { dark, light } from './theme';

const GREY = /^#([0-9A-F]{2})\1\1$/;

describe('monochrome theme', () => {
  it.each([
    ['light', light],
    ['dark', dark],
  ])('every %s token is a pure grey (black, white or grey only)', (_, tokens) => {
    for (const [name, value] of Object.entries(tokens)) {
      // Reported as an object so a failure names the offending token.
      expect({ name, value, grey: GREY.test(value) }).toEqual({ name, value, grey: true });
    }
  });

  it('light and dark define the same tokens', () => {
    expect(Object.keys(dark).sort()).toEqual(Object.keys(light).sort());
  });
});

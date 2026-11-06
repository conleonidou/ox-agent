import { evaluateMapDisplay, MAP_DISPLAY_REQUEST } from './map-display';

const ON = { personal: true, mapOn: true, pins: 2 };

describe('evaluateMapDisplay', () => {
  it('allows the map in personal memory with the switch on and a place to pin', () => {
    expect(evaluateMapDisplay(MAP_DISPLAY_REQUEST, ON)).toEqual({ kind: 'ALLOW', reason: 'ALLOWED' });
  });

  it('denies by default, in a fixed order', () => {
    expect(evaluateMapDisplay({ ...MAP_DISPLAY_REQUEST, lat: 35.17 }, ON).reason).toBe('INVALID_REQUEST');
    expect(evaluateMapDisplay({ ...MAP_DISPLAY_REQUEST, payload: 'VISIT_POSITION' }, ON).reason).toBe('INVALID_REQUEST');
    expect(evaluateMapDisplay(null, ON).reason).toBe('INVALID_REQUEST');
    expect(evaluateMapDisplay(MAP_DISPLAY_REQUEST, { ...ON, personal: false, mapOn: false }).reason).toBe('NOT_PERSONAL');
    expect(evaluateMapDisplay(MAP_DISPLAY_REQUEST, { ...ON, mapOn: false }).reason).toBe('MAP_OFF');
    expect(evaluateMapDisplay(MAP_DISPLAY_REQUEST, { ...ON, pins: 0 })).toEqual({ kind: 'DENY', reason: 'NO_PINS' });
  });
});

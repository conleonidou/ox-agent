import { setupSteps } from './steps';

const off = { authorization: 'notDetermined', precise: false, enabled: false };
const on = { authorization: 'always', precise: true, enabled: true };

describe('setup steps', () => {
  it('starts with nothing done', () => {
    expect(setupSteps({ purchases: 0, unreadPurchases: 0, visits: off })).toEqual({ applePay: 'todo', visits: 'todo', done: 0, total: 2, complete: false });
  });

  it('counts Apple Pay as set up once any purchase reached OX, readable or not', () => {
    expect(setupSteps({ purchases: 1, unreadPurchases: 0, visits: off }).applePay).toBe('done');
    expect(setupSteps({ purchases: 0, unreadPurchases: 1, visits: off }).applePay).toBe('done');
  });

  it('counts visits only while recording with Always and Precise Location', () => {
    expect(setupSteps({ purchases: 0, unreadPurchases: 0, visits: on }).visits).toBe('done');
    expect(setupSteps({ purchases: 0, unreadPurchases: 0, visits: { ...off, authorization: 'always', precise: true } }).visits).toBe('todo');
    expect(setupSteps({ purchases: 0, unreadPurchases: 0, visits: { ...on, precise: false } }).visits).toBe('needsAttention');
    expect(setupSteps({ purchases: 0, unreadPurchases: 0, visits: { ...on, authorization: 'whenInUse' } }).visits).toBe('needsAttention');
  });

  it('is complete when both are done', () => {
    expect(setupSteps({ purchases: 3, unreadPurchases: 0, visits: on })).toMatchObject({ done: 2, complete: true });
  });
});

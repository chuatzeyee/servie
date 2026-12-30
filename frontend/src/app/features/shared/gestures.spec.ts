import { follow, lastSpeed } from './gestures';

describe('lastSpeed', () => {
  it('is that of the last 80 ms, whatever came before', () => {
    const held = [{ y: 0, t: 0 }, { y: 0, t: 500 }];
    expect(lastSpeed([...held, { y: 20, t: 520 }, { y: 40, t: 540 }])).toBe(1);
    expect(lastSpeed([{ y: 0, t: 0 }, { y: 200, t: 100 }, { y: 200, t: 400 }])).toBe(0); // stopped, then let go
  });
});

describe('follow', () => {
  it('goes down with the finger and only a little up', () => {
    expect([80, 0, -30, -600].map(follow)).toEqual([80, 0, -5, -12]);
  });
});

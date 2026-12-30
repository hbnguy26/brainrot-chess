import { describe, expect, it } from 'vitest';
import { MIN_RD, START_RATING, START_RD, conservative, performance, rateGame, rdAfter, update } from './rating';

const fresh = { rating: START_RATING, rd: START_RD };

describe('Glicko-1 rating', () => {
  it('matches the worked example in Glickman\'s Glicko paper (one game at a time)', () => {
    // Paper: r=1500, RD=200 plays 1400/30 (win), 1550/100 (loss), 1700/300 (loss) in one period -> 1464, 151.4.
    // Played one game per period the numbers differ slightly, so check direction and rough size instead.
    let me = { rating: 1500, rd: 200 };
    me = update(me, { rating: 1400, rd: 30 }, 1);
    expect(me.rating).toBeGreaterThan(1500);
    me = update(me, { rating: 1550, rd: 100 }, 0);
    me = update(me, { rating: 1700, rd: 300 }, 0);
    expect(me.rating).toBeGreaterThan(1440);
    expect(me.rating).toBeLessThan(1490);
    expect(me.rd).toBeGreaterThan(140);
    expect(me.rd).toBeLessThan(165);
  });

  it('scores a quicker win higher, and any win above a draw', () => {
    expect(performance('white', 20)).toBeCloseTo(0.96);
    expect(performance('white', 200)).toBeCloseTo(0.6);
    expect(performance('white', 900)).toBeCloseTo(0.6);
    expect(performance('draw', 30)).toBe(0.5);
    expect(performance('black', 30)).toBe(0);
  });

  it('beating a hard day is worth more than beating an easy one', () => {
    const hard = rateGame(fresh, { rating: 1800, rd: 80 }, 1).player.rating;
    const easy = rateGame(fresh, { rating: 1200, rd: 80 }, 1).player.rating;
    expect(hard - START_RATING).toBeGreaterThan(easy - START_RATING);
  });

  it('moves the player and the day in opposite directions', () => {
    const r = rateGame(fresh, fresh, 1);
    expect(r.player.rating).toBeGreaterThan(START_RATING);
    expect(r.day.rating).toBeLessThan(START_RATING);
  });

  it('becomes more certain with games, never below the floor, and less certain while away', () => {
    let me = fresh;
    for (let i = 0; i < 200; i++) me = update(me, { rating: 1500, rd: 60 }, 0.5);
    expect(me.rd).toBe(MIN_RD);
    expect(rdAfter(MIN_RD, 0)).toBe(MIN_RD);
    expect(rdAfter(MIN_RD, 30)).toBeGreaterThan(MIN_RD);
    expect(rdAfter(MIN_RD, 365)).toBeCloseTo(START_RD);
    expect(rdAfter(MIN_RD, 5000)).toBe(START_RD);
  });

  it('ranks a steady player above one lucky first win', () => {
    const lucky = rateGame(fresh, fresh, 1).player;
    let steady = fresh;
    for (let i = 0; i < 10; i++) steady = rateGame(steady, { rating: 1500, rd: 100 }, 0.8).player;
    expect(lucky.rating).toBeGreaterThan(START_RATING);
    expect(conservative(steady)).toBeGreaterThan(conservative(lucky));
  });
});

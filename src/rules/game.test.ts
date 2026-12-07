import { describe, expect, it } from 'vitest';
import { RULES, SLOTS } from '../config';
import { GameRules } from './game';

const BALL = SLOTS.indexOf('ball');
const TICKET = SLOTS.indexOf('ticket');
const LUCKY = SLOTS.indexOf('lucky');
const K = RULES.ladderKnockback;

describe('shots and runs', () => {
  it('grows the jackpot by one every jackpotShots shots', () => {
    const g = new GameRules();
    for (let i = 0; i < RULES.jackpotShots - 1; i++) g.onShot();
    expect(g.jackpot).toBe(RULES.jackpotBase);
    g.onShot();
    expect(g.shots).toBe(RULES.jackpotShots);
    expect(g.jackpot).toBe(RULES.jackpotBase + 1);
  });

  it('a new run clears score, shots and ladders but keeps the jackpot and tower', () => {
    const g = new GameRules();
    g.jackpot = 1500;
    g.onSlot(TICKET);
    g.onSlot(LUCKY);
    g.onShot();
    g.newRun();
    expect({ tickets: g.tickets, shots: g.shots, ladder: g.ladder, jackpot: g.jackpot, tower: g.pearlReserve }).toEqual({
      tickets: 0,
      shots: 0,
      ladder: { ball: 0, ticket: 0 },
      jackpot: 1500,
      tower: RULES.pearlReserveStart - 1,
    });
  });
});

describe('ladders and party time', () => {
  it('starts a timed Ball Party when the ball ladder tops and ends it exactly on time', () => {
    const g = new GameRules();
    g.tick(10);
    for (let i = 0; i < RULES.ladderSteps - 1; i++) g.onSlot(BALL);
    expect(g.partyEnds.ball).toBeNull();
    g.onSlot(BALL);
    expect(g.partyEnds.ball).toBe(10 + RULES.partySeconds);
    expect(g.ladder.ball).toBe(0);
    g.tick(10 + RULES.partySeconds - 0.001);
    expect(g.partyEnds.ball).not.toBeNull();
    g.tick(10 + RULES.partySeconds);
    expect(g.partyEnds.ball).toBeNull();
  });

  it('knocks the opposing ladder back, never below zero', () => {
    const g = new GameRules();
    for (let i = 0; i < 3; i++) g.onSlot(BALL);
    g.onSlot(TICKET);
    expect(g.ladder).toEqual({ ball: Math.max(0, 3 - K), ticket: 1 });
    g.onSlot(TICKET);
    g.onSlot(TICKET);
    expect(g.ladder).toEqual({ ball: 0, ticket: 3 });
    g.onSlot(BALL);
    expect(g.ladder).toEqual({ ball: 1, ticket: Math.max(0, 3 - K) });
  });

  it('pays the ticket ladder in ascending order, then the top value on every hit during Ticket Party', () => {
    const g = new GameRules();
    const paid: number[] = [];
    for (let i = 0; i < RULES.ladderSteps + 2; i++) {
      const before = g.tickets;
      g.onSlot(TICKET);
      paid.push(g.tickets - before);
    }
    const top = RULES.ticketLadder[RULES.ticketLadder.length - 1];
    expect(paid).toEqual([...RULES.ticketLadder, top, top]);
    expect(g.partyEnds.ticket).not.toBeNull();
  });

  it('doubles balls during Ball Party', () => {
    const g = new GameRules();
    expect(g.onSlot(BALL)).toEqual([{ type: 'dropBalls', count: RULES.ballsPerBallHit }]);
    for (let i = 1; i < RULES.ladderSteps; i++) g.onSlot(BALL);
    expect(g.onSlot(BALL)).toEqual([{ type: 'dropBalls', count: RULES.ballsPerBallHit * 2 }]);
  });

  it('refreshes an active party when its ladder tops again', () => {
    const g = new GameRules();
    for (let i = 0; i < RULES.ladderSteps; i++) g.onSlot(BALL);
    g.tick(20);
    for (let i = 0; i < RULES.ladderSteps; i++) g.onSlot(BALL);
    expect(g.partyEnds.ball).toBe(20 + RULES.partySeconds);
  });
});

describe('pearl circulation', () => {
  it('LUCKY releases pearls from the tower reserve until it is empty, without moving ladders', () => {
    const g = new GameRules();
    g.onSlot(BALL);
    for (let i = 0; i < RULES.pearlReserveStart; i++) expect(g.onSlot(LUCKY)).toEqual([{ type: 'dropPearl' }]);
    expect(g.pearlReserve).toBe(0);
    expect(g.drainNotices().filter((n) => n.text === 'LUCKY! Big pearl released')).toHaveLength(RULES.pearlReserveStart);
    expect(g.onSlot(LUCKY)).toEqual([]);
    expect(g.drainNotices()).toEqual([]); // an empty tower adds no feed line
    expect(g.ladder).toEqual({ ball: 1, ticket: 0 });
  });

  it('a pearl returned by the lift can be released again', () => {
    const g = new GameRules();
    g.pearlReserve = 0;
    g.returnPearl();
    expect(g.onSlot(LUCKY)).toEqual([{ type: 'dropPearl' }]);
    expect(g.pearlReserve).toBe(0);
  });
});

describe('pearl pockets', () => {
  it('pays normal values outside Ball Party, including yellow', () => {
    const g = new GameRules();
    expect(g.onPocket('green')).toBe(RULES.pocketPay.normal.green);
    expect(g.onPocket('red')).toBe(RULES.pocketPay.normal.red);
    expect(g.onPocket('yellow')).toBe(RULES.pocketPay.normal.yellow);
    expect(g.jackpot).toBe(RULES.jackpotBase);
  });

  it('pays the progressive jackpot on yellow during Ball Party and can pay it twice in one party', () => {
    const g = new GameRules();
    for (let i = 0; i < 2 * RULES.jackpotShots; i++) g.onShot();
    const grown = RULES.jackpotBase + 2;
    expect(g.jackpot).toBe(grown);
    for (let i = 0; i < RULES.ladderSteps; i++) g.onSlot(BALL);
    expect(g.onPocket('red')).toBe(RULES.pocketPay.party.red);
    expect(g.onPocket('yellow')).toBe(grown);
    expect(g.jackpot).toBe(RULES.jackpotBase);
    expect(g.onPocket('yellow')).toBe(RULES.jackpotBase);
  });
});

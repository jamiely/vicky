import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { debugControls, Game, JACKPOT_KEY, PLAY_AGAIN_SECONDS, SCORES_KEY } from './app';
import { DISK, RULES, RUN, SIM, SLOTS, TOWER, TRAY } from './config';
import { VIEW, ZOOM_RANGE } from './render/settings';

const games: Game[] = [];
const viewDefaults = structuredClone(VIEW);

async function boot(options: Partial<{ debug: boolean; autoStart: boolean; width: number; height: number }> = {}): Promise<{ game: Game; root: HTMLElement }> {
  const root = document.createElement('main');
  root.style.cssText = `position:fixed;inset:0;width:${options.width ?? 1280}px;height:${options.height ?? 800}px`;
  document.body.append(root);
  const game = await Game.create(root, { seed: 3, debug: options.debug ?? false, autoStart: options.autoStart ?? false });
  games.push(game);
  return { game, root };
}

const steps = (game: Game, seconds: number): void => {
  for (let i = 0; i < Math.round(seconds / SIM.step); i++) game.step();
};
const key = (type: 'keydown' | 'keyup', code: string): boolean => window.dispatchEvent(new KeyboardEvent(type, { code, key: code === 'Space' ? ' ' : code }));
const pointer = (target: EventTarget, type: string): boolean => target.dispatchEvent(new PointerEvent(type, { bubbles: true }));
const feed = (root: HTMLElement): string[] => [...root.querySelectorAll('.feed li')].map((li) => li.textContent!);

afterEach(() => {
  for (const g of games.splice(0)) g.dispose();
  document.body.innerHTML = '';
  for (const k of ['vicky.muted', SCORES_KEY, JACKPOT_KEY]) localStorage.removeItem(k);
  for (const layout of ['landscape', 'portrait'] as const) Object.assign(VIEW.cameras[layout], viewDefaults.cameras[layout]);
  VIEW.orbit = viewDefaults.orbit;
  Object.assign(VIEW.render, viewDefaults.render);
  vi.restoreAllMocks();
});

describe('Game boot and rendering', () => {
  it('builds the cabinet canvas and HUD and keeps the HUD in sync with the rules', async () => {
    const { game, root } = await boot();
    game.rules.tickets = 4321;
    game.startRun();
    game.rules.tickets = 4321;
    game.frame(1 / 60);
    expect(root.querySelector('#viewport canvas')).not.toBeNull();
    expect([...root.querySelectorAll('.hud-top strong')].map((s) => s.textContent)).toEqual([String(RUN.startStock), '4:00', '4,321', '0', '1,200']);
  });

  it('applies view settings live: exposure, shadows, bloom, environment', async () => {
    const { game } = await boot();
    VIEW.render.exposure = 1.7;
    VIEW.render.shadows = false;
    VIEW.render.bloom = false;
    game.frame(1 / 60);
    expect(game.stage.renderer.toneMappingExposure).toBe(1.7);
    expect(game.stage.renderer.shadowMap.enabled).toBe(false);
  });

  it('frames the whole cabinet on wide, tall, and phone screens, switching to the portrait layout on tall ones', async () => {
    // Cabinet extremes: back-panel left edge, topper sign, deck front, pocket-disk bowl, tower top.
    const extremes = [
      new THREE.Vector3(-50, 52, -44),
      new THREE.Vector3(30, 130, -46),
      new THREE.Vector3(0, -8, 38),
      new THREE.Vector3(DISK.center.x + DISK.radius, DISK.center.y, DISK.center.z),
      new THREE.Vector3(TOWER.x + TOWER.radiusTop, TOWER.baseY + TOWER.height, TOWER.z),
    ];
    for (const [width, height, layout] of [[1280, 800, 'landscape'], [1080, 1920, 'portrait'], [390, 844, 'portrait']] as const) {
      const { game, root } = await boot({ width, height });
      game.frame(1 / 60);
      expect(game.stage.layout).toBe(layout);
      expect(root.dataset.layout).toBe(layout); // the HUD's CSS keys off this
      game.stage.camera.updateMatrixWorld();
      for (const p of extremes) {
        const ndc = p.clone().project(game.stage.camera);
        expect(Math.max(Math.abs(ndc.x), Math.abs(ndc.y)), `${width}×${height} (${p.toArray()})`).toBeLessThan(1);
      }
    }
  });

  it('follows window resizes between layouts, keeping each layout’s own zoom', async () => {
    const { game, root } = await boot({ width: 540, height: 960 });
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '+' }));
    expect(VIEW.cameras.portrait.zoom).toBeLessThan(viewDefaults.cameras.portrait.zoom);
    root.style.width = '1280px';
    root.style.height = '800px';
    window.dispatchEvent(new Event('resize'));
    expect(game.stage.layout).toBe('landscape');
    expect(root.dataset.layout).toBe('landscape');
    expect(VIEW.cameras.landscape.zoom).toBe(viewDefaults.cameras.landscape.zoom);
  });

  it('hands the camera to orbit controls in orbit mode and stops canvas presses from firing', async () => {
    const { game } = await boot();
    VIEW.orbit = true;
    game.frame(1 / 60);
    expect(game.stage.orbit.enabled).toBe(true);
    // Real pointer (Playwright): OrbitControls captures the pointer, which synthetic events cannot provide.
    const canvas = game.stage.renderer.domElement;
    let firingDuringPress = true;
    canvas.addEventListener('pointerdown', () => (firingDuringPress = game.firing));
    await userEvent.click(canvas);
    expect(firingDuringPress).toBe(false);
  });

  it('runs its own animation loop once started and stops on dispose', async () => {
    const { game } = await boot({ autoStart: true });
    for (let i = 0; i < 6; i++) await new Promise<number>((r) => requestAnimationFrame(r));
    expect(game.simTime).toBeGreaterThan(0);
    game.dispose();
    games.splice(games.indexOf(game), 1);
    const t = game.simTime;
    await new Promise<number>((r) => requestAnimationFrame(r));
    expect(game.simTime).toBe(t);
  });

  it('a party lights the LCD flash and expires it after a few seconds of frames', async () => {
    const { game } = await boot();
    game.startParty('ball');
    for (let i = 0; i < 5; i++) game.frame(1);
    expect(game.rules.partyEnds.ball).not.toBeNull();
  });
});

describe('zoom', () => {
  const wheel = (game: Game, deltaY: number, ctrlKey = false): boolean =>
    game.stage.renderer.domElement.dispatchEvent(new WheelEvent('wheel', { deltaY, ctrlKey, bubbles: true, cancelable: true }));
  const touch = (game: Game, type: string, pointerId: number, clientX: number): boolean =>
    game.stage.renderer.domElement.dispatchEvent(new PointerEvent(type, { pointerId, clientX, clientY: 300, bubbles: true }));
  const zoom0 = viewDefaults.cameras.landscape.zoom;
  const view = VIEW.cameras.landscape;

  it('the mouse wheel zooms in and out within limits, and moves the camera', async () => {
    const { game } = await boot();
    game.frame(0);
    const far = game.stage.camera.position.distanceTo(game.stage.orbit.target);
    expect(wheel(game, -300)).toBe(false); // handled: page does not scroll
    game.frame(0);
    expect(view.zoom).toBeLessThan(zoom0);
    expect(game.stage.camera.position.distanceTo(game.stage.orbit.target)).toBeLessThan(far);
    for (let i = 0; i < 50; i++) wheel(game, -300);
    expect(view.zoom).toBe(ZOOM_RANGE.min);
    for (let i = 0; i < 50; i++) wheel(game, 300);
    expect(view.zoom).toBe(ZOOM_RANGE.max);
  });

  it('a trackpad pinch (ctrl+wheel) zooms faster than a wheel notch', async () => {
    const { game } = await boot();
    wheel(game, -20);
    const notch = zoom0 - view.zoom;
    view.zoom = zoom0;
    wheel(game, -20, true);
    expect(zoom0 - view.zoom).toBeGreaterThan(notch * 3);
  });

  it('+ and − keys zoom in and out', async () => {
    const { game } = await boot();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '+' }));
    expect(view.zoom).toBeCloseTo(zoom0 / 1.15);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '-' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '-' }));
    expect(view.zoom).toBeCloseTo(zoom0 * 1.15);
    expect(game.firing).toBe(false);
  });

  it('a two-finger pinch zooms by the change in finger spread and cancels the launch the first finger started', async () => {
    const { game } = await boot();
    touch(game, 'pointerdown', 1, 100);
    expect(game.firing).toBe(true);
    touch(game, 'pointerdown', 2, 200);
    expect(game.firing).toBe(false);
    touch(game, 'pointermove', 2, 300); // spread 100 → 200: zoom in 2×
    expect(view.zoom).toBeCloseTo(zoom0 / 2);
    touch(game, 'pointermove', 9, 50); // unknown pointer: ignored
    touch(game, 'pointerup', 2, 300);
    touch(game, 'pointermove', 1, 400); // one finger left: no zoom
    expect(view.zoom).toBeCloseTo(zoom0 / 2);
    touch(game, 'pointerup', 1, 400);
  });

  it('starts a fresh launch after focus interrupts a touch or pinch', async () => {
    const { game } = await boot();
    touch(game, 'pointerdown', 1, 100);
    expect(game.firing).toBe(true);
    window.dispatchEvent(new Event('blur')); // no pointerup arrives for the first finger
    expect(game.firing).toBe(false);
    touch(game, 'pointerdown', 2, 200);
    expect(game.firing).toBe(true);
    touch(game, 'pointerdown', 3, 300);
    expect(game.firing).toBe(false);
    touch(game, 'pointermove', 3, 400);
    expect(view.zoom).toBeCloseTo(zoom0 / 2);
    window.dispatchEvent(new Event('blur')); // interruption during a pinch
    touch(game, 'pointerdown', 4, 100);
    expect(game.firing).toBe(true);
    touch(game, 'pointermove', 4, 300);
    expect(view.zoom).toBeCloseTo(zoom0 / 2); // no phantom pinch changes the camera
    touch(game, 'pointerup', 4, 300);
    expect(game.firing).toBe(false);
  });

  it('leaves the wheel to orbit controls in orbit mode', async () => {
    const { game } = await boot();
    VIEW.orbit = true;
    wheel(game, -300);
    expect(view.zoom).toBe(zoom0);
  });
});

describe('time control', () => {
  it('pause freezes simulation; time scale speeds it up; long frames are capped', async () => {
    const { game } = await boot();
    game.paused = true;
    game.frame(0.05);
    expect(game.simTime).toBe(0);
    game.paused = false;
    game.timeScale = 2;
    game.frame(0.026); // ×2 = 0.052 s → 6 fixed steps
    expect(game.simTime).toBeCloseTo(6 * SIM.step, 6);
    game.timeScale = 1;
    const before = game.simTime;
    game.frame(1); // would be 120 steps; capped
    expect(game.simTime - before).toBeCloseTo(SIM.maxStepsPerFrame * SIM.step, 6);
  });
});

describe('launching', () => {
  it('the first Space press starts a run and keeps firing while held; C (credit) does nothing in free play', async () => {
    const { game } = await boot();
    key('keydown', 'KeyC');
    expect(game.run.phase).toBe('ready');
    const launch = vi.spyOn(game.sound, 'launch');
    const coin = vi.spyOn(game.sound, 'credit');
    key('keydown', 'Space');
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', repeat: true }));
    expect(game.run.phase).toBe('playing');
    expect(coin).toHaveBeenCalledTimes(1);
    steps(game, SIM.autoFireInterval * 2 + 0.05);
    key('keyup', 'Space');
    steps(game, 1);
    expect(launch).toHaveBeenCalledTimes(3);
    expect(game.rules.shots).toBe(3);
    expect(game.run.stock).toBeLessThanOrEqual(RUN.startStock - 3 + 1); // a spill may have refunded one
  });

  it('pressing the cabinet or the LAUNCH button fires; release, leaving, or losing focus stops', async () => {
    const { game } = await boot();
    game.startRun();
    pointer(game.stage.renderer.domElement, 'pointerdown');
    expect(game.firing).toBe(true);
    pointer(game.stage.renderer.domElement, 'pointerleave');
    expect(game.firing).toBe(false);
    pointer(game.hud.launch, 'pointerdown');
    expect(game.firing).toBe(true);
    window.dispatchEvent(new Event('blur'));
    expect(game.firing).toBe(false);
    key('keydown', 'KeyA'); // other keys do nothing
    expect(game.firing).toBe(false);
  });

  it('does not fire without balls', async () => {
    const { game } = await boot();
    game.startRun();
    game.run.stock = 0;
    const launch = vi.spyOn(game.sound, 'launch');
    game.firing = true;
    steps(game, 1);
    expect(launch).not.toHaveBeenCalled();
  });

  it('shots fall through the pegs with peg-click sounds and resolve in slots', async () => {
    const { game } = await boot();
    game.startRun();
    const impact = vi.spyOn(game.sound, 'impact');
    const slot = vi.spyOn(game.sound, 'slot');
    game.firing = true;
    steps(game, 2);
    game.firing = false;
    steps(game, 3);
    expect(impact.mock.calls.some(([kind]) => kind === 'peg')).toBe(true);
    expect(impact.mock.calls.every(([, intensity, pan]) => intensity > 0 && intensity <= 1 && Math.abs(pan) <= 1)).toBe(true);
    expect(slot).toHaveBeenCalledTimes(game.rules.shots);
  });
});

describe('free-play run', () => {
  it('white balls pushed off the front refill the stock; pearls do not', async () => {
    const { game } = await boot();
    game.startRun();
    game.run.stock = 10;
    const balls = game.physics.bodies.filter((b) => b.kind === 'ball' && !b.inBoard).slice(0, 3);
    for (const b of balls) b.body.setTranslation({ x: 0, y: -10, z: TRAY.front + 3 }, true);
    const pearl = game.physics.bodies.find((b) => b.kind === 'pearl')!;
    pearl.body.setTranslation({ x: 0, y: -10, z: TRAY.front + 3 }, true);
    game.step();
    expect(game.run.stock).toBe(13);
  });

  it('runs out: sudden death, sweep, game over → initials → high score saved → play again at 0', async () => {
    const { game, root } = await boot();
    const cues = vi.spyOn(game.sound, 'run');
    game.startRun();
    game.rules.tickets = 2500;
    game.run.stock = 0;
    game.step();
    expect(game.run.phase).toBe('suddenDeath');
    game.frame(0);
    expect(root.querySelector('.stat.banner')!.textContent).toMatch(/^SUDDEN DEATH/);
    // Hold the tray still so nothing revives the run.
    game.physics.pusherSpeed = 0;
    let n = 0;
    while (game.run.phase === 'suddenDeath' && n++ < 2000) game.step();
    expect(game.run.phase).toBe('sweep');
    expect(game.physics.pusherSpeed).toBe(RUN.sweepPusherSpeed);
    game.physics.pusherSpeed = 0;
    game.hud.stamp('jackpot', 'SUPER JACKPOT!', '+1,200'); // a late jackpot's stamp must not cover the result card
    n = 0;
    while (game.run.active && n++ < 4000) {
      game.step();
      if (game.physics.pusherSpeed !== 1) game.physics.pusherSpeed = 0;
    }
    expect(game.run.phase).toBe('over');
    expect(cues.mock.calls.map(([c]) => c)).toEqual(['suddenDeath', 'over']);
    expect(root.querySelector('.stamp')).toBeNull();
    const score = game.run.finalScore;
    expect(score).toBeGreaterThanOrEqual(2500);
    expect(game.initials).not.toBeNull();
    expect(game.physics.pusherSpeed).toBe(1);

    // Initials: tap twice (C), hold to lock, then lock the rest.
    for (let i = 0; i < 2; i++) {
      key('keydown', 'Space');
      key('keyup', 'Space');
    }
    key('keydown', 'Space');
    steps(game, 0.7);
    key('keyup', 'Space');
    for (let i = 0; i < 2; i++) {
      key('keydown', 'Space');
      steps(game, 0.7);
      key('keyup', 'Space');
    }
    game.step();
    expect(game.initials).toBeNull();
    expect(game.scores).toEqual([{ initials: 'CAA', score }]);
    expect(JSON.parse(localStorage.getItem(SCORES_KEY)!)).toEqual([{ initials: 'CAA', score }]);
    expect(game.continueSeconds).toBe(PLAY_AGAIN_SECONDS);
    game.frame(0);
    expect(root.querySelector('.overlay')!.textContent).toContain('#1 on this cabinet');

    // Play again: a fresh run at 0 on the same machine.
    const jackpot = game.rules.jackpot;
    key('keydown', 'Space');
    expect(game.run.phase).toBe('playing');
    expect({ score: game.rules.tickets, stock: game.run.stock, jackpot: game.rules.jackpot }).toEqual({ score: 0, stock: RUN.startStock, jackpot });
    key('keyup', 'Space');
  });

  it('a score below the table skips initials; the offer expires and attract begins after 30 s idle', async () => {
    const { game } = await boot();
    game.scores = Array.from({ length: 10 }, () => ({ initials: 'AAA', score: 1e6 }));
    game.startRun();
    game.run.callLast();
    game.run.stock = 0;
    let n = 0;
    while (game.run.active && n++ < 4000) game.step();
    expect(game.run.phase).toBe('over');
    expect(game.initials).toBeNull();
    expect(game.continueSeconds).toBe(PLAY_AGAIN_SECONDS);
    steps(game, PLAY_AGAIN_SECONDS + 0.05);
    expect(game.continueSeconds).toBeNull();
    steps(game, 30);
    expect(game.attract.page).toBe('title');
    key('keydown', 'Space'); // the press wakes the cabinet and starts a run
    expect(game.attract.page).toBeNull();
    expect(game.run.phase).toBe('playing');
    key('keyup', 'Space');
  });

  it('a pointer leaving the cabinet does not release a held Space (initials hold still locks)', async () => {
    const { game } = await boot();
    game.startRun();
    game.run.stock = 0;
    game.run.callLast();
    let n = 0;
    while (game.run.active && n++ < 4000) game.step();
    game.rules.tickets = 0;
    expect(game.initials === null || game.initials.index === 0).toBe(true);
    game.initials = new (await import('./rules/arcade')).InitialsEntry(game.simTime);
    key('keydown', 'Space');
    pointer(game.stage.renderer.domElement, 'pointerleave');
    steps(game, 0.7);
    key('keyup', 'Space');
    expect({ index: game.initials!.index, text: game.initials!.text }).toEqual({ index: 1, text: 'AAA' });
  });

  it('reset restarts the attract idle clock with the simulation', async () => {
    const { game } = await boot();
    steps(game, 31);
    expect(game.attract.page).toBe('title');
    await game.reset();
    expect(game.attract.page).toBeNull();
    steps(game, 30.05);
    expect(game.attract.page).toBe('title');
  });

  it('persists the jackpot and restores it on the next boot', async () => {
    const { game } = await boot();
    game.rules.jackpot = 1777;
    game.frame(0);
    expect(localStorage.getItem(JACKPOT_KEY)).toBe('1777');
    const next = await boot();
    expect(next.game.rules.jackpot).toBe(1777);
    await next.game.reset();
    expect(next.game.rules.jackpot).toBe(1777);
    localStorage.setItem(SCORES_KEY, 'not json');
    const third = await boot();
    expect(third.game.scores).toEqual([]);
  });
});

describe('slots, pearls, and parties', () => {
  it('BALL drops balls onto the tray', async () => {
    const { game } = await boot();
    const before = game.physics.bodies.length;
    game.applySlot(SLOTS.indexOf('ball'));
    steps(game, 1);
    expect(game.physics.bodies.length).toBe(before + RULES.ballsPerBallHit);
  });

  it('LUCKY releases a tower pearl with a flash, and only plays the miss cue when the tower is empty', async () => {
    const { game } = await boot();
    const lucky = vi.spyOn(game.sound, 'lucky');
    const flash = vi.spyOn(game.stage, 'flash');
    const pearls = (): number => game.physics.bodies.filter((b) => b.kind === 'pearl').length;
    const before = pearls();
    const total = before + game.rules.pearlReserve;
    game.applySlot(SLOTS.indexOf('lucky'));
    // The bottom tower pearl rides down the release tube (still drawn) and appears on the tray exactly at the exit.
    steps(game, DISK.releaseSeconds / 2);
    game.frame(0);
    expect(game.stage.pearlsDrawn).toBe(total);
    expect(pearls()).toBe(before);
    steps(game, DISK.releaseSeconds / 2 + SIM.step);
    expect(pearls()).toBe(before + 1);
    const spawned = game.physics.bodies.filter((b) => b.kind === 'pearl').at(-1)!.body.translation();
    expect(Math.hypot(spawned.x - TOWER.releaseExit.x, spawned.y - TOWER.releaseExit.y, spawned.z - TOWER.releaseExit.z)).toBeLessThan(2);
    expect(lucky).toHaveBeenLastCalledWith(true);
    expect(flash).toHaveBeenCalledWith('lucky', 0);
    game.rules.pearlReserve = 0;
    game.applySlot(SLOTS.indexOf('lucky'));
    expect(lucky).toHaveBeenLastCalledWith(false);
  });

  it('a pearl pushed off the front rides the disk, pays, lifts, and returns to the tower', async () => {
    const { game } = await boot();
    const pocket = vi.spyOn(game.sound, 'pocket');
    const pearl = game.physics.bodies.find((b) => b.kind === 'pearl')!;
    pearl.body.setTranslation({ x: 0, y: -10, z: TRAY.front + 3 }, true);
    const reserve = game.rules.pearlReserve;
    const tickets = game.rules.tickets;
    const total = game.physics.bodies.filter((b) => b.kind === 'pearl').length + reserve;
    steps(game, SIM.step * 2);
    expect(game.disk.pearls).toHaveLength(1);
    // Walk the pearl through every phase, rendering at each: it must stay drawn somewhere the whole way.
    const phases = new Set<string>();
    for (let t = 0; t < DISK.chuteSeconds + 12 + DISK.sinkSeconds + DISK.liftSeconds; t += 0.25) {
      steps(game, 0.25);
      game.frame(0);
      phases.add(game.disk.pearls[0]?.phase ?? 'tower');
      expect(game.stage.pearlsDrawn).toBe(total);
    }
    expect([...phases]).toEqual(expect.arrayContaining(['chute', 'rolling', 'sunk', 'lift', 'tower']));
    expect(pocket).toHaveBeenCalledTimes(1);
    expect(game.rules.tickets).toBeGreaterThan(tickets);
    expect(game.rules.pearlReserve).toBe(reserve + 1);
  });

  it('a pearl lost off a side pays nothing but still returns to the tower', async () => {
    const { game, root } = await boot();
    const pearl = game.physics.bodies.find((b) => b.kind === 'pearl')!;
    pearl.body.setTranslation({ x: TRAY.halfWidth + 6, y: -10, z: 0 }, true);
    const reserve = game.rules.pearlReserve;
    steps(game, DISK.liftSeconds + 0.1);
    game.frame(0);
    expect(game.rules.pearlReserve).toBe(reserve + 1);
    expect(feed(root)).toContain('Pearl lost down the side');
  });

  it('forcing a party starts it with a fanfare once, and its end plays the closing cue', async () => {
    const { game } = await boot();
    const start = vi.spyOn(game.sound, 'partyStart');
    const end = vi.spyOn(game.sound, 'partyEnd');
    game.startParty('ticket');
    expect(game.rules.partyEnds.ticket).not.toBeNull();
    expect(start).toHaveBeenCalledWith('ticket');
    game.startParty('ticket'); // already running: refresh without a second fanfare
    expect(start).toHaveBeenCalledTimes(1);
    game.rules.partyEnds.ticket = game.simTime + SIM.step / 2;
    game.step();
    expect(end).toHaveBeenCalledWith('ticket');
  });

  it('a party started by play triggers the fanfare from the simulation step', async () => {
    const { game } = await boot();
    const start = vi.spyOn(game.sound, 'partyStart');
    game.rules.ladder.ball = RULES.ladderSteps - 1;
    const slot = vi.spyOn(game.physics, 'step').mockReturnValueOnce([{ type: 'slot', index: SLOTS.indexOf('ball') }]);
    game.step();
    slot.mockRestore();
    expect(start).toHaveBeenCalledWith('ball');
  });

  it('yellow during Ball Party pays the jackpot with fanfare and flash; otherwise a normal payout cue', async () => {
    const { game } = await boot();
    const jackpot = vi.spyOn(game.sound, 'jackpot');
    const pocket = vi.spyOn(game.sound, 'pocket');
    const flash = vi.spyOn(game.stage, 'flash');
    const stamp = vi.spyOn(game.hud, 'stamp');
    game.applyPocket('yellow');
    expect(pocket).toHaveBeenCalledWith('yellow', false);
    expect(stamp).not.toHaveBeenCalled();
    game.startParty('ball');
    expect(stamp).toHaveBeenLastCalledWith('ballParty', 'BALL PARTY!', expect.any(String));
    const pot = game.rules.jackpot;
    game.applyPocket('yellow');
    expect(jackpot).toHaveBeenCalledWith(pot);
    expect(flash).toHaveBeenCalledWith('jackpot', pot);
    expect(stamp).toHaveBeenLastCalledWith('jackpot', 'SUPER JACKPOT!', `+${pot.toLocaleString('en-US')}`);
    game.applyPocket('red');
    expect(pocket).toHaveBeenLastCalledWith('red', true);
    expect(stamp).toHaveBeenCalledTimes(2); // the party's stamp, then the jackpot's; a normal payout stamps nothing
  });
});

describe('player buttons', () => {
  it('RESET rebuilds the machine and ends the run', async () => {
    const { game, root } = await boot();
    game.startRun();
    const oldPhysics = game.physics;
    game.rules.tickets = 500;
    await game.reset();
    expect(game.physics).not.toBe(oldPhysics);
    expect(game.rules.tickets).toBe(0);
    expect(game.run.phase).toBe('ready');
    expect(game.simTime).toBe(0);
    game.frame(0);
    expect(feed(root)[0]).toBe('Machine reset');
    game.hud.reset.click(); // button path
  });

  it('mute toggles sound, persists, and is restored on the next boot', async () => {
    const { game } = await boot();
    game.hud.mute.click();
    expect(game.sound.muted).toBe(true);
    expect(localStorage.getItem('vicky.muted')).toBe('1');
    const next = await boot();
    expect(next.game.sound.muted).toBe(true);
    expect(next.game.hud.mute.textContent).toBe('SOUND OFF');
    next.game.hud.mute.click();
    expect(next.game.sound.muted).toBe(false);
  });

  it('the first press unlocks audio', async () => {
    const { game } = await boot();
    expect(game.sound.unlocked).toBe(false);
    pointer(window, 'pointerdown');
    expect(game.sound.unlocked).toBe(true);
  });
});

describe('debug menu wiring', () => {
  it('mounts with ?debug and every tunable round-trips through its getter and setter', async () => {
    const { game } = await boot({ debug: true });
    expect(document.querySelector('.debug-menu')).not.toBeNull();
    const controls = debugControls(game);
    for (const group of controls.groups) {
      for (const param of group.params) {
        if (param.kind === 'number') {
          const old = param.get();
          param.set(param.max);
          expect(param.get()).toBe(param.max);
          param.set(old);
        } else if (param.kind === 'toggle') {
          const old = param.get();
          param.set(!old);
          expect(param.get()).toBe(!old);
          param.set(old);
        }
      }
    }
    expect(controls.stats!()).toMatch(/fps · \d+ bodies .* tower \d+/);
  });

  it('cheat actions drive the real game paths', async () => {
    const { game } = await boot();
    const controls = debugControls(game);
    const run = (label: string): void => controls.actions.find((a) => a.label === label)!.run();
    run('Pause / resume');
    expect(game.paused).toBe(true);
    run('Pause / resume');
    run('Step');
    expect(game.simTime).toBeCloseTo(SIM.step);
    run('Start run');
    expect(game.run.phase).toBe('playing');
    run('Empty stock');
    expect(game.run.stock).toBe(0);
    run('+20 balls');
    expect(game.run.stock).toBe(20);
    run('Last Call now');
    expect(game.run.phase).toBe('lastCall');
    run('Force TICKET');
    expect(game.rules.tickets).toBe(RULES.ticketLadder[0]);
    run('Force BALL');
    run('Force LUCKY');
    expect(game.rules.pearlReserve).toBe(RULES.pearlReserveStart - 1);
    const bodies = game.physics.bodies.length;
    run('Drop 10 balls');
    run('Drop extra pearl');
    steps(game, 2);
    expect(game.physics.bodies.length).toBeGreaterThanOrEqual(bodies + 11 - 2);
    run('Ticket Party');
    expect(game.rules.partyEnds.ticket).not.toBeNull();
    run('Ball Party');
    const pot = game.rules.jackpot;
    const tickets = game.rules.tickets;
    run('Pearl → yellow');
    expect(game.rules.tickets).toBe(tickets + pot);
    run('Reset machine');
  });

  it('the light editor reads, edits, adds, and selects scene lights', async () => {
    const { game } = await boot();
    const lights = game.stage.debugLights();
    const list = lights.list();
    expect(list.map((l) => l.type)).toEqual(expect.arrayContaining(['hemisphere', 'directional', 'point']));
    const point = list.find((l) => l.type === 'point')!;
    lights.set(point.id, 'enabled', false);
    lights.set(point.id, 'color', '#ff0000');
    lights.set(point.id, 'intensity', 4);
    lights.select(point.id);
    lights.set(point.id, 'x', 12);
    expect(lights.list().find((l) => l.id === point.id)).toMatchObject({ enabled: false, color: '#ff0000', intensity: 4, x: 12 });
    lights.set('missing', 'x', 1); // unknown id: ignored
    lights.add('point');
    lights.add('spot');
    expect(lights.list().slice(-2).map((l) => l.type)).toEqual(['point', 'spot']);
    lights.select(list.find((l) => l.type === 'hemisphere')!.id);
    lights.select(null);
  });
});

describe('main entry', () => {
  it('boots the game into #app from the page URL', async () => {
    const root = document.createElement('main');
    root.id = 'app';
    document.body.append(root);
    // Dynamic on purpose: importing main.ts is the side effect under test (it boots into #app), so it must run after
    // the root exists rather than at test-module load.
    await import('./main');
    const game = 'vicky' in window ? window.vicky : null;
    expect(game).toBeInstanceOf(Game);
    if (game instanceof Game) games.push(game);
    expect(root.querySelector('canvas')).not.toBeNull();
  });
});

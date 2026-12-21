// The touch gestures of web/shell/touch.ts (work package P5.4): which mouse input each gesture
// gives the game. Run by tools/web.sh test: node --test tests/web/touch.test.ts
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { TouchInput } from '../../web/shell/touch.ts';

// What the game would be sent, as short strings
function recorder() {
  const calls: string[] = [];
  const touch = new TouchInput({
    down: (b, x, y) => calls.push(`down ${b} ${x},${y}`),
    up: (b, x, y) => calls.push(`up ${b} ${x},${y}`),
    move: (x, y) => calls.push(`move ${x},${y}`),
    wheel: (s, x, y) => calls.push(`wheel ${s} ${x},${y}`),
    lifted: (x, y) => calls.push(`lifted ${x},${y}`),
  });
  return { touch, calls };
}

test('a tap is a left click where the finger touched', () => {
  const { touch, calls } = recorder();
  touch.down(1, 100, 50);
  touch.move(1, 104, 53); // within the slop
  touch.up(1, false);
  assert.deepEqual(calls, ['move 100,50', 'down left 100,50', 'up left 100,50', 'lifted 104,53']);
});

test('a cancelled touch clicks nothing', () => {
  const { touch, calls } = recorder();
  touch.down(1, 100, 50);
  touch.up(1, true);
  assert.deepEqual(calls, ['move 100,50', 'lifted 100,50']);
});

test('a long press is a right click, and lifting the finger adds nothing', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { touch, calls } = recorder();
    touch.down(1, 200, 80);
    mock.timers.tick(499);
    assert.deepEqual(calls, ['move 200,80']);
    mock.timers.tick(1);
    touch.move(1, 260, 80); // moving after the press drags nothing
    touch.up(1, false);
    assert.deepEqual(calls, ['move 200,80', 'down right 200,80', 'up right 200,80', 'lifted 260,80']);
  } finally {
    mock.timers.reset();
  }
});

test('one finger dragged is a left-button drag from where it started', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { touch, calls } = recorder();
    touch.down(1, 100, 100);
    touch.move(1, 120, 100);
    mock.timers.tick(1000); // no long press once dragging
    touch.move(1, 160, 110);
    touch.up(1, false);
    assert.deepEqual(calls, ['move 100,100', 'down left 100,100', 'move 120,100', 'move 160,110',
      'up left 160,110', 'lifted 160,110']);
  } finally {
    mock.timers.reset();
  }
});

test('two fingers dragged are a middle-button drag at their midpoint', () => {
  const { touch, calls } = recorder();
  touch.down(1, 100, 100);
  touch.down(2, 200, 100);
  touch.move(1, 90, 100); // 110 apart: less than a pinch step
  touch.move(2, 190, 100);
  touch.up(1, false);
  touch.move(2, 150, 100); // one finger left: nothing more
  touch.up(2, false);
  assert.deepEqual(calls, ['move 100,100', 'move 150,100', 'down middle 150,100',
    'move 145,100', 'move 140,100', 'up middle 140,100', 'lifted 150,100']);
});

test('spreading two fingers zooms in, a step for each 15% of distance, restarting the drag', () => {
  const { touch, calls } = recorder();
  touch.down(1, 100, 100);
  touch.down(2, 200, 100); // 100 apart
  calls.length = 0;
  touch.move(2, 233, 100); // 133 apart: two steps (115, 132.25)
  assert.deepEqual(calls, ['move 166.5,100', 'up middle 166.5,100', 'wheel 2 166.5,100', 'down middle 166.5,100']);
  calls.length = 0;
  touch.move(2, 180, 100); // 80 apart: from 132.25 down past 115, 100, 86.96: three steps out
  assert.deepEqual(calls, ['move 140,100', 'up middle 140,100', 'wheel -3 140,100', 'down middle 140,100']);
});

test('a second finger during a one-finger drag ends the drag and starts a two-finger one', () => {
  const { touch, calls } = recorder();
  touch.down(1, 100, 100);
  touch.move(1, 130, 100);
  touch.down(2, 230, 100);
  assert.deepEqual(calls, ['move 100,100', 'down left 100,100', 'move 130,100', 'up left 130,100',
    'move 180,100', 'down middle 180,100']);
});

test('a third finger is ignored', () => {
  const { touch, calls } = recorder();
  touch.down(1, 100, 100);
  touch.down(2, 200, 100);
  calls.length = 0;
  touch.down(3, 300, 300);
  touch.move(3, 320, 300);
  touch.up(3, false);
  assert.deepEqual(calls, []);
});

test('cancel forgets the fingers: the next touch is a fresh tap', () => {
  const { touch, calls } = recorder();
  touch.down(1, 100, 100);
  touch.down(2, 200, 100);
  touch.cancel();
  calls.length = 0;
  touch.down(3, 50, 60);
  touch.up(3, false);
  assert.deepEqual(calls, ['move 50,60', 'down left 50,60', 'up left 50,60', 'lifted 50,60']);
});

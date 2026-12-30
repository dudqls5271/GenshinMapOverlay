const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { PadGestures } = require('../gestures');
const { mapAdapter } = require('../map-adapter');

test('controller chord fires once per press and requires a release after focus loss', () => {
  const p = new PadGestures();
  const event = { index: 0, connected: true, active: true, buttons: 0 };
  p.update(event, 'lb-view', 100);
  event.buttons = 0x120;
  assert.equal(p.update(event, 'lb-view', 200), false);
  assert.equal(p.update(event, 'lb-view', 400), true);
  assert.equal(p.update(event, 'lb-view', 700), false);
  event.active = false; p.update(event, 'lb-view', 800);
  event.active = true;
  assert.equal(p.update(event, 'lb-view', 1100), false);
  event.buttons = 0; p.update(event, 'lb-view', 1200);
  event.buttons = 0x120; p.update(event, 'lb-view', 1300);
  assert.equal(p.update(event, 'lb-view', 1500), true);
});
test('separate controllers cannot combine buttons', () => {
  const p = new PadGestures();
  for (let i = 0; i < 2; i++) p.update({ index: i, active: true, connected: true, buttons: 0 }, 'lb-view', 10);
  for (let time = 100; time < 1000; time += 100) {
    assert.equal(p.update({ index: 0, active: true, connected: true, buttons: 0x100 }, 'lb-view', time), false);
    assert.equal(p.update({ index: 1, active: true, connected: true, buttons: 0x20 }, 'lb-view', time), false);
  }
});
test('View alone needs a deliberate hold and disconnect cancels it', () => {
  const p = new PadGestures();
  const e = { index: 0, connected: true, active: true, buttons: 0 };
  p.update(e, 'view', 10); e.buttons = 0x20;
  p.update(e, 'view', 100);
  assert.equal(p.update(e, 'view', 400), false);
  e.connected = false; p.update(e, 'view', 450); e.connected = true;
  assert.equal(p.update(e, 'view', 600), false);
  assert.equal(p.update(e, 'view', 1100), true);
});
test('radial map opens on LB release after a downward stick selection', () => {
  const p = new PadGestures();
  const e = { index: 0, connected: true, active: true, buttons: 0x100, rx: 0, ry: .9 };
  assert.equal(p.update(e, 'radial-down', 100), false);
  e.ry = 0; p.update(e, 'radial-down', 200);
  e.buttons = 0;
  assert.equal(p.update(e, 'radial-down', 250), true);
  assert.equal(p.update(e, 'radial-down', 300), false);
});
test('radial selection changed to another direction does not open the map', () => {
  const p = new PadGestures();
  const e = { index: 0, connected: true, active: true, buttons: 0x100, rx: 0, ry: .9 };
  p.update(e, 'radial-down', 100);
  e.ry = -.9; p.update(e, 'radial-down', 200);
  e.buttons = 0;
  assert.equal(p.update(e, 'radial-down', 250), false);
});
test('stale or inactive radial selection cannot open the map', () => {
  const p = new PadGestures();
  const e = { index: 0, connected: true, active: true, buttons: 0x100, rx: 0, ry: .9 };
  p.update(e, 'radial-down', 100);
  e.buttons = 0; e.ry = 0;
  assert.equal(p.update(e, 'radial-down', 1500), false);
  e.buttons = 0x100; e.ry = .9; p.update(e, 'radial-down', 1600);
  e.active = false; p.update(e, 'radial-down', 1700);
  e.active = true; e.buttons = 0;
  assert.equal(p.update(e, 'radial-down', 1800), false);
});

let writes, attributes, point;
beforeEach(() => {
  writes = 0;
  point = { id: 'chest-1', state: false };
  attributes = { 'data-view': 'open', 'data-pin': '0', 'data-point': '0' };
  global.document = { getElementById: () => ({ getAttribute: k => attributes[k] ?? null, querySelector: selector => selector === '.title' ? { textContent: 'Chest #1' } : {} }) };
  global.MAPS_PinLoad = [{ server: 4, group: 'g', mapData: [point], name: 'Chest' }];
  global.MAPS_PinGroup = { source: { g: { primary: 2 } } };
  global.objectPanelWindow = { getAttribute: () => 'view' };
  global.userState = 1;
  global.setPointState = () => { writes++; point.state = !point.state; };
});
test('completion is idempotent, undo is explicit', async () => {
  const selected = await mapAdapter('select');
  assert.equal((await mapAdapter('complete', selected.target, true)).changed, true);
  assert.equal((await mapAdapter('complete', selected.target, true)).changed, false);
  assert.equal(writes, 1);
  assert.equal((await mapAdapter('complete', selected.target, false)).changed, true);
  assert.equal(point.state, false);
  assert.equal(writes, 2);
});
test('changed selection never writes to the wrong chest', async () => {
  const selected = await mapAdapter('select');
  point.id = 'chest-2';
  assert.equal((await mapAdapter('complete', selected.target, true)).ok, false);
  assert.equal(writes, 0);
});
test('logged out, editor, and closed panel states cannot write', async () => {
  const selected = await mapAdapter('select');
  global.userState = 0;
  assert.equal((await mapAdapter('complete', selected.target, true)).ok, false);
  global.userState = 1;
  global.objectPanelWindow = { getAttribute: () => 'editor' };
  assert.equal((await mapAdapter('complete', selected.target, true)).ok, false);
  global.objectPanelWindow = { getAttribute: () => 'view' };
  attributes['data-view'] = 'close';
  assert.equal((await mapAdapter('complete', selected.target, true)).ok, false);
  assert.equal(writes, 0);
});
test('missing target attributes do not silently select the first chest', async () => {
  attributes['data-pin'] = null;
  assert.equal((await mapAdapter('select')).ok, false);
  assert.equal(writes, 0);
});

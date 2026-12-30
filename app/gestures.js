'use strict';
const MASKS = { 'radial-down': 0, 'lb-view': 0x0120, 'sticks': 0x00c0, 'view': 0x0020 };
class PadGestures {
  constructor() { this.pads = new Map(); }
  update(event, mode, now = Date.now()) {
    const mask = MASKS[mode];
    let pad = this.pads.get(event.index);
    if (!pad) { pad = { start: 0, fired: false, released: false, lb: false, direction: null, directionAt: 0 }; this.pads.set(event.index, pad); }
    if (mode === 'radial-down') {
      if (!event.connected || !event.active) { pad.lb = false; pad.direction = null; return false; }
      const lb = Boolean(event.buttons & 0x100);
      if (lb && Math.hypot(event.rx || 0, event.ry || 0) > .6) {
        pad.direction = event.ry > .6 && Math.abs(event.rx) < .6 ? 'down' : 'other';
        pad.directionAt = now;
      }
      const activate = pad.lb && !lb && pad.direction === 'down' && now - pad.directionAt < 700;
      pad.lb = lb;
      if (!lb) pad.direction = null;
      return activate;
    }
    const down = event.connected && mask && (event.buttons & mask) === mask;
    if (!down) { pad.start = 0; pad.fired = false; pad.released = true; return false; }
    if (!event.active) { pad.released = false; pad.start = 0; return false; }
    if (!pad.released || pad.fired) return false;
    if (!pad.start) { pad.start = now; return false; }
    if (now - pad.start < (mode === 'view' ? 450 : 160)) return false;
    pad.fired = true;
    return true;
  }
}
module.exports = { PadGestures, MASKS };

'use strict';
function validateTransform(matrix, inliers, matches, width, height, limits={minScale:.2,maxScale:4}) {
  if (!Array.isArray(matrix) || matrix.length !== 6 || matrix.some(v => !Number.isFinite(v))) return false;
  if (inliers < 12 || matches < 12 || inliers / matches < .35) return false;
  const [a,b,,c,d] = matrix;
  const sx = Math.hypot(a,c), sy = Math.hypot(b,d);
  if (sx < limits.minScale || sx > limits.maxScale || sy < limits.minScale || sy > limits.maxScale || sx/sy < .8 || sx/sy > 1.25) return false;
  if (a*d-b*c <= 0 || Math.abs((a*b+c*d)/(sx*sy)) > .15) return false;
  return width > 35 && height > 35;
}
class PositionGuard {
  constructor() { this.last = null; this.candidate = null; }
  accept(point, now = Date.now()) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
    const near = (a,b,r) => Math.hypot(a.x-b.x,a.y-b.y) <= r;
    if (this.last && now-this.last.at < 5000 && near(point,this.last,140)) {
      this.last = { ...point, at: now }; this.candidate = null; return this.last;
    }
    if (!this.candidate || now-this.candidate.at>5000 || !near(point,this.candidate,100)) this.candidate = { ...point, count: 1, at: now };
    else this.candidate = { ...point, count: this.candidate.count+1, at: now };
    if (this.candidate.count < (this.last ? 3 : 2)) return null;
    this.last = { ...point, at: now }; this.candidate = null; return this.last;
  }
}
module.exports = { validateTransform, PositionGuard };

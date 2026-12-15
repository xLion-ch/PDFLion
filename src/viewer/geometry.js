/**
 * Geometry for the eraser, the select tool's rectangle and freeform shape, and Pencil's straight
 * lines and shapes. A stroke is a flat list of x, y pairs in PDF coordinates, as pdf.js's
 * ink editors give them (`serialize(true).paths.points`), and the eraser is a
 * circle.
 *
 * protocol.js injects this classic script into viewer.html before bridge.js,
 * which finds it as `window.PDFLionGeometry`. It touches nothing in pdf.js.
 */
"use strict";

(() => {
  /**
   * Pieces of a stroke shorter than this, in PDF units, are dropped when the
   * eraser cuts it. Rounding leaves them where a stroke only grazes the
   * eraser, and pdf.js would draw each as a dot as wide as the stroke.
   */
  const SHORTEST_RUN = 0.01;

  /**
   * @typedef {ArrayLike<number>} Points x, y pairs, one after another. An odd
   *   number at the end is ignored.
   * @typedef {ArrayLike<number>} Point x, y
   */

  /**
   * Adds points along a stroke, so that no two in a row are further apart
   * than `step`, and keeps the stroke's own. The eraser's path between two
   * pointer events, resampled at under its radius, gives the places it
   * passed over.
   *
   * @param {Points} points
   * @param {number} step
   * @returns {Float32Array}
   */
  function resample(points, step) {
    const count = pointCount(points);
    if (count < 2 || !(step > 0)) return copy(points, count);
    const result = [points[0], points[1]];
    for (let i = 1; i < count; i++) {
      const [ax, ay, bx, by] = segment(points, i - 1);
      const pieces = Math.ceil(Math.hypot(bx - ax, by - ay) / step);
      for (let piece = 1; piece < pieces; piece++) {
        const t = piece / pieces;
        result.push(ax + t * (bx - ax), ay + t * (by - ay));
      }
      result.push(bx, by);
    }
    return Float32Array.from(result);
  }

  /**
   * @param {Point} point
   * @param {Points} points a stroke, or a single point
   * @returns {number} the shortest distance from `point` to the stroke, or
   *   Infinity for no points
   */
  function distanceToPolyline(point, points) {
    const [x, y] = [point[0], point[1]];
    const count = pointCount(points);
    if (count === 0) return Infinity;
    if (count === 1) return Math.hypot(points[0] - x, points[1] - y);
    let shortest = Infinity;
    for (let i = 0; i < count - 1; i++) {
      shortest = Math.min(shortest, distanceToSegment(x, y, ...segment(points, i)));
    }
    return shortest;
  }

  /**
   * Whether the eraser touches a stroke's ink: whether it comes closer to the
   * stroke than its radius plus half the stroke's thickness.
   *
   * @param {Points} stroke
   * @param {Point} center the eraser's
   * @param {number} radius the eraser's
   * @param {number} thickness the stroke's
   * @returns {boolean}
   */
  function hitsStroke(stroke, center, radius, thickness) {
    return distanceToPolyline(center, stroke) < radius + thickness / 2;
  }

  /**
   * Whether a stroke's ink reaches into a box, as the select tool's rectangle
   * takes it: a point of it inside, or a segment across it. The box grows by
   * half the stroke's thickness, which its ink reaches past its points.
   *
   * @param {Points} stroke
   * @param {ArrayLike<number>} box x1, y1, x2, y2, the lower corner first
   * @param {number} thickness
   * @returns {boolean}
   */
  function hitsBox(stroke, box, thickness) {
    const reach = thickness / 2;
    const [x1, y1, x2, y2] = [box[0] - reach, box[1] - reach, box[2] + reach, box[3] + reach];
    const count = pointCount(stroke);
    const inside = (/** @type {number} */ x, /** @type {number} */ y) =>
      x >= x1 && x <= x2 && y >= y1 && y <= y2;
    if (count === 1) return inside(stroke[0], stroke[1]);
    for (let i = 0; i < count - 1; i++) {
      const [ax, ay, bx, by] = segment(stroke, i);
      if (inside(ax, ay) || inside(bx, by) || crossesBox(ax, ay, bx, by, x1, y1, x2, y2)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Whether a stroke's ink reaches into a shape drawn by hand, as the select
   * tool's freeform selection takes it: a point of it inside, or a segment
   * across the shape's outline, which closes from its last point to its first.
   *
   * @param {Points} stroke
   * @param {Points} shape its outline
   * @returns {boolean}
   */
  function hitsShape(stroke, shape) {
    const count = pointCount(stroke);
    if (pointCount(shape) < 3) return false;
    for (let i = 0; i < count; i++) {
      if (insideShape(stroke[2 * i], stroke[2 * i + 1], shape)) return true;
    }
    for (let i = 0; i < count - 1; i++) {
      if (crossesOutline(...segment(stroke, i), shape)) return true;
    }
    return false;
  }

  /**
   * Whether a box overlaps a shape drawn by hand, as the select tool's
   * freeform selection takes a text box or an image: a corner of it inside
   * the shape, a point of the shape inside it, or a side across the outline.
   *
   * @param {ArrayLike<number>} box x1, y1, x2, y2, the lower corner first
   * @param {Points} shape its outline
   * @returns {boolean}
   */
  function boxHitsShape(box, shape) {
    if (pointCount(shape) < 3) return false;
    const [x1, y1, x2, y2] = [box[0], box[1], box[2], box[3]];
    const corners = [x1, y1, x2, y1, x2, y2, x1, y2, x1, y1];
    if (insideShape(x1, y1, shape)) return true;
    for (let i = 0; i < pointCount(shape); i++) {
      const [x, y] = [shape[2 * i], shape[2 * i + 1]];
      if (x >= x1 && x <= x2 && y >= y1 && y <= y2) return true;
    }
    for (let i = 0; i < 4; i++) {
      if (crossesOutline(...segment(corners, i), shape)) return true;
    }
    return false;
  }

  /**
   * @param {number} x
   * @param {number} y
   * @param {Points} shape its outline, closed from its last point to its first
   * @returns {boolean} whether the point is inside it, by the even-odd rule,
   *   as a ray from it crosses the outline
   */
  function insideShape(x, y, shape) {
    const count = pointCount(shape);
    let inside = false;
    for (let i = 0, j = count - 1; i < count; j = i++) {
      const [xi, yi, xj, yj] = [shape[2 * i], shape[2 * i + 1], shape[2 * j], shape[2 * j + 1]];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  /**
   * @returns {boolean} whether the segment from a to b crosses a side of the
   *   shape's outline, closed from its last point to its first
   */
  function crossesOutline(
    /** @type {number} */ ax,
    /** @type {number} */ ay,
    /** @type {number} */ bx,
    /** @type {number} */ by,
    /** @type {Points} */ shape,
  ) {
    const count = pointCount(shape);
    for (let i = 0, j = count - 1; i < count; j = i++) {
      const [cx, cy, dx, dy] = [shape[2 * j], shape[2 * j + 1], shape[2 * i], shape[2 * i + 1]];
      if (segmentsCross(ax, ay, bx, by, cx, cy, dx, dy)) return true;
    }
    return false;
  }

  /** @returns {boolean} whether the segments a–b and c–d cross or touch */
  function segmentsCross(
    /** @type {number} */ ax,
    /** @type {number} */ ay,
    /** @type {number} */ bx,
    /** @type {number} */ by,
    /** @type {number} */ cx,
    /** @type {number} */ cy,
    /** @type {number} */ dx,
    /** @type {number} */ dy,
  ) {
    const side = (
      /** @type {number} */ px,
      /** @type {number} */ py,
      /** @type {number} */ qx,
      /** @type {number} */ qy,
      /** @type {number} */ rx,
      /** @type {number} */ ry,
    ) => Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px));
    const [d1, d2] = [side(cx, cy, dx, dy, ax, ay), side(cx, cy, dx, dy, bx, by)];
    const [d3, d4] = [side(ax, ay, bx, by, cx, cy), side(ax, ay, bx, by, dx, dy)];
    if (d1 !== d2 && d3 !== d4 && d1 * d2 <= 0 && d3 * d4 <= 0) return true;
    // In a line with each other: whether they overlap.
    if (d1 === 0 && d2 === 0) {
      const within = (/** @type {number} */ p, /** @type {number} */ q, /** @type {number} */ r, /** @type {number} */ s) =>
        Math.max(Math.min(p, q), Math.min(r, s)) <= Math.min(Math.max(p, q), Math.max(r, s));
      return within(ax, bx, cx, dx) && within(ay, by, cy, dy);
    }
    return false;
  }

  /**
   * @returns {boolean} whether the segment from a to b crosses the box, by
   *   clipping it to the box's sides in turn (Liang–Barsky)
   */
  function crossesBox(
    /** @type {number} */ ax,
    /** @type {number} */ ay,
    /** @type {number} */ bx,
    /** @type {number} */ by,
    /** @type {number} */ x1,
    /** @type {number} */ y1,
    /** @type {number} */ x2,
    /** @type {number} */ y2,
  ) {
    const [dx, dy] = [bx - ax, by - ay];
    let [from, to] = [0, 1];
    for (const [p, q] of [
      [-dx, ax - x1],
      [dx, x2 - ax],
      [-dy, ay - y1],
      [dy, y2 - ay],
    ]) {
      if (p === 0) {
        if (q < 0) return false;
        continue;
      }
      const r = q / p;
      if (p < 0) from = Math.max(from, r);
      else to = Math.min(to, r);
      if (from > to) return false;
    }
    return true;
  }

  /**
   * Cuts away the parts of a stroke inside a circle, exactly where its
   * segments cross the circle. To clear the ink under the eraser, pass its
   * radius plus half the stroke's thickness, since a stroke's round ends
   * reach that far past its points.
   *
   * @param {Points} points
   * @param {Point} center
   * @param {number} radius
   * @returns {Float32Array[]} what's left: the whole stroke if the circle
   *   doesn't reach it, otherwise each run of two points or more outside the
   *   circle, and none if it's all inside
   */
  function cutStroke(points, center, radius) {
    const count = pointCount(points);
    if (count === 0) return [];
    if (!(radius > 0) || distanceToPolyline(center, points) >= radius) {
      return [copy(points, count)];
    }
    const [cx, cy] = [center[0], center[1]];
    /** @type {Float32Array[]} */
    const runs = [];
    /** @type {number[] | null} the run being collected */
    let run = null;
    const endRun = () => {
      if (run && run.length >= 4 && runLength(run) >= SHORTEST_RUN) runs.push(Float32Array.from(run));
      run = null;
    };
    for (let i = 0; i < count - 1; i++) {
      const [ax, ay, bx, by] = segment(points, i);
      const inside = insideOfCircle(ax, ay, bx, by, cx, cy, radius);
      if (!inside) {
        run ??= [ax, ay];
        run.push(bx, by);
        continue;
      }
      const [enter, leave] = inside;
      if (enter > 0) {
        run ??= [ax, ay];
        run.push(ax + enter * (bx - ax), ay + enter * (by - ay));
      }
      endRun();
      if (leave < 1) run = [ax + leave * (bx - ax), ay + leave * (by - ay), bx, by];
    }
    endRun();
    return runs;
  }

  /**
   * @param {number} ax
   * @param {number} ay
   * @param {number} bx
   * @param {number} by
   * @param {number} cx
   * @param {number} cy
   * @param {number} radius
   * @returns {[number, number] | null} where the segment from a to b is
   *   inside the circle, from 0 at a to 1 at b, or null if it only touches
   *   the circle or misses it
   */
  function insideOfCircle(ax, ay, bx, by, cx, cy, radius) {
    // Where |a + t (b − a) − c| = radius: a quadratic in t.
    const [dx, dy] = [bx - ax, by - ay];
    const [fx, fy] = [ax - cx, ay - cy];
    const a = dx * dx + dy * dy;
    const c = fx * fx + fy * fy - radius * radius;
    // A repeated point.
    if (a === 0) return c < 0 ? [0, 1] : null;
    const b = 2 * (fx * dx + fy * dy);
    const discriminant = b * b - 4 * a * c;
    if (discriminant <= 0) return null;
    const root = Math.sqrt(discriminant);
    const enter = Math.max((-b - root) / (2 * a), 0);
    const leave = Math.min((-b + root) / (2 * a), 1);
    return enter < leave ? [enter, leave] : null;
  }

  /**
   * @param {number} x
   * @param {number} y
   * @param {number} ax
   * @param {number} ay
   * @param {number} bx
   * @param {number} by
   * @returns {number} the distance from (x, y) to the segment from a to b
   */
  function distanceToSegment(x, y, ax, ay, bx, by) {
    const [dx, dy] = [bx - ax, by - ay];
    const lengthSquared = dx * dx + dy * dy;
    const t =
      lengthSquared === 0
        ? 0
        : Math.min(Math.max(((x - ax) * dx + (y - ay) * dy) / lengthSquared, 0), 1);
    return Math.hypot(ax + t * dx - x, ay + t * dy - y);
  }

  /**
   * @param {Points} points
   * @param {number} index
   * @returns {[number, number, number, number]} the segment from point
   *   `index` to the next
   */
  function segment(points, index) {
    const i = 2 * index;
    return [points[i], points[i + 1], points[i + 2], points[i + 3]];
  }

  /**
   * @param {number[]} run
   * @returns {number} how long the run is, along its segments
   */
  function runLength(run) {
    let length = 0;
    for (let i = 2; i < run.length; i += 2) {
      length += Math.hypot(run[i] - run[i - 2], run[i + 1] - run[i - 1]);
    }
    return length;
  }

  /** @param {Points} points */
  function pointCount(points) {
    return Math.floor(points.length / 2);
  }

  /**
   * @param {Points} points
   * @param {number} count
   * @returns {Float32Array} the first `count` points
   */
  function copy(points, count) {
    return Float32Array.from({ length: 2 * count }, (_, i) => points[i]);
  }

  /**
   * Whether a stroke drawn by hand is likely meant as a straight line, from
   * its first point to its last: long enough, never further from that line
   * than a share of its length, and never doubling back. Points closer than
   * `step`, or half that reach, to the last one kept are left out, so that a
   * hand's wobble and a pen held still at the end, which jitters, don't
   * count as going back and forth.
   *
   * @param {Points} points in any units, such as the window's pixels
   * @param {{ shortest: number, slop: number, share: number, step: number }} limits
   *   the shortest line, how far from it a point may always be, how far as a
   *   share of its length, and the step
   * @returns {boolean}
   */
  function isStraight(points, { shortest, slop, share, step }) {
    const count = pointCount(points);
    if (count < 2) return false;
    const [ax, ay] = [points[0], points[1]];
    const [bx, by] = [points[2 * count - 2], points[2 * count - 1]];
    const length = Math.hypot(bx - ax, by - ay);
    if (length < shortest) return false;
    const reach = Math.max(slop, share * length);
    const [ux, uy] = [(bx - ax) / length, (by - ay) / length];
    let [lastX, lastY] = [ax, ay];
    const least = Math.max(step, reach / 2);
    let travelled = 0;
    for (let i = 1; i < count; i++) {
      const [x, y] = [points[2 * i], points[2 * i + 1]];
      const along = (x - ax) * ux + (y - ay) * uy;
      const across = Math.abs((x - ax) * uy - (y - ay) * ux);
      if (across > reach || along < -reach || along > length + reach) return false;
      const moved = Math.hypot(x - lastX, y - lastY);
      if (moved < least && i < count - 1) continue;
      travelled += moved;
      [lastX, lastY] = [x, y];
    }
    // A wobble along the line adds a little, doubling back adds its length.
    return travelled <= length + 2 * reach;
  }

  /**
   * How a closed stroke must be drawn to become a shape, as shares of the
   * diagonal of the box around it: how near its end comes back to its start,
   * how far apart corners are at least (the Ramer–Douglas–Peucker tolerance),
   * and how far it may stray from the shape on average.
   */
  const SHAPE_CLOSURE = 0.25;
  const SHAPE_CORNER = 0.06;
  const SHAPE_FIT = 0.035;

  /** The most corners of a polygon that leaves a stroke as drawn, as a pentagon. */
  const SHAPE_MOST_CORNERS = 5;

  /** How long an end past the start may be, as a share of the stroke, to be cut. */
  const SHAPE_OVERSHOOT = 1 / 3;

  /** Points closer together than this share of the diagonal count as one. */
  const SHAPE_STEADY = 0.02;

  /** The turn at a corner, in degrees, below which it's no corner. */
  const SHAPE_LEAST_TURN = 35;

  /** How far a rectangle's corners may be from right angles, in degrees. */
  const SHAPE_RIGHT_SLOP = 25;

  /** How near upright, in degrees, a rectangle or an ellipse is made upright. */
  const SHAPE_UPRIGHT = 7;

  /** How unequal an ellipse's axes may be, as a share, to make it a circle. */
  const SHAPE_ROUND = 0.12;

  /** How many points an ellipse's stroke has, besides the first again at its end. */
  const ELLIPSE_POINTS = 72;

  /**
   * @typedef {object} Shape
   * @property {"triangle" | "rectangle" | "circle" | "ellipse"} kind
   * @property {Float32Array} points its outline, closed: the first point again last
   */

  /**
   * Which shape a stroke drawn by hand is likely meant as: a triangle, a
   * rectangle, a circle or an ellipse, of any size and turned any way, but
   * rectangles and ellipses near upright are made upright. The stroke must
   * end near where it started, go round once, and stay near the shape.
   * Whichever fits it best of them wins, so that a circle drawn with four
   * flat sides isn't a rectangle.
   *
   * @param {Points} points in any units, such as the window's pixels
   * @param {{ shortest: number, step: number }} limits the smallest shape,
   *   across its box's longer side, and how near points count as one, at
   *   least, against a pen's jitter
   * @returns {Shape | null}
   */
  function recognizeShape(points, { shortest, step }) {
    if (pointCount(points) < 8) return null;
    const box = boxOf(points, pointCount(points));
    const diagonal = Math.hypot(box[2] - box[0], box[3] - box[1]);
    if (Math.max(box[2] - box[0], box[3] - box[1]) < shortest) return null;
    // A pen's jitter, held still at the end or drawing slowly, would count
    // as going back and forth, and an end past the start as going round more.
    const stroke = untilBackAtStart(steady(points, Math.max(step, SHAPE_STEADY * diagonal)));
    const count = pointCount(stroke);
    if (count < 4) return null;
    const gap = Math.hypot(stroke[2 * count - 2] - stroke[0], stroke[2 * count - 1] - stroke[1]);
    if (gap > SHAPE_CLOSURE * diagonal) return null;
    // Evenly along the stroke, so that slow parts don't count for more.
    const even = evenly(stroke, diagonal / 100);
    const travelled = runLength([...even]);

    /**
     * The shapes it may be, and the polygon through its corners, which
     * leaves it as drawn if it fits best, as a pentagon or a rhombus would.
     * @type {({ kind: Shape["kind"] | null, points: Float32Array, error: number })[]}
     */
    const candidates = [];
    const ellipse = fitEllipse(even);
    if (ellipse) candidates.push(ellipse);
    const corners = cornersOf(even, SHAPE_CORNER * diagonal);
    const rectangle = corners.length === 4 ? fitRectangle(corners, even) : null;
    if (corners.length === 3) candidates.push(polygonShape("triangle", corners, even));
    else if (rectangle) candidates.push(rectangle);
    // More corners than that are a circle's, as hands draw them.
    else if (corners.length <= SHAPE_MOST_CORNERS) candidates.push(polygonShape(null, corners, even));
    const best = candidates
      .filter(({ points: outline }) => {
        // Once round, give or take the gap and a wobble.
        const perimeter = runLength([...outline]);
        return travelled >= 0.75 * perimeter && travelled <= 1.35 * perimeter;
      })
      .sort((a, b) => a.error - b.error)[0];
    if (!best?.kind || best.error > SHAPE_FIT * diagonal) return null;
    return { kind: best.kind, points: best.points };
  }

  /**
   * The stroke that pdf.js draws as a shape's outline. pdf.js curves a
   * stroke through the middles between its points, with the points
   * themselves only pulling at it, and ends it at the last such middle: a
   * rectangle's five points alone would come out as a blob, open along its
   * last side. So a polygon's sides get points along them, also for an eraser
   * that cuts one, and each corner twice, which makes it sharp, and any shape
   * its last point twice, which closes it.
   *
   * @param {Shape["kind"]} kind
   * @param {Points} points the shape's outline, closed
   * @param {number} step how far apart the points along a side are, at most
   * @returns {Float32Array}
   */
  function shapeStroke(kind, points, step) {
    const count = pointCount(points);
    const last = [points[2 * count - 2], points[2 * count - 1]];
    if (kind === "circle" || kind === "ellipse") {
      return Float32Array.from([...copy(points, count), ...last]);
    }
    const result = [];
    for (let i = 0; i < count - 1; i++) {
      // From its corner, which ended the side before too.
      result.push(...resample(segment(points, i), step));
    }
    return Float32Array.from([...result, ...last]);
  }

  /**
   * @param {Points} points
   * @param {number} least
   * @returns {number[]} the points, less those closer than `least` to the
   *   last one kept, and the last
   */
  function steady(points, least) {
    const count = pointCount(points);
    const result = [points[0], points[1]];
    for (let i = 1; i < count; i++) {
      const [x, y] = [points[2 * i], points[2 * i + 1]];
      const far = Math.hypot(x - result.at(-2), y - result.at(-1)) >= least;
      if (far) result.push(x, y);
      else if (i === count - 1) result.splice(-2, 2, x, y);
    }
    return result;
  }

  /**
   * @param {number[]} points
   * @returns {number[]} the stroke up to where it comes nearest its start
   *   again, in its second half, so without an end that goes on past it,
   *   unless that end is long, as when it goes round twice
   */
  function untilBackAtStart(points) {
    const count = pointCount(points);
    let nearest = count - 1;
    let least = Infinity;
    for (let i = Math.floor(count / 2); i < count; i++) {
      const distance = Math.hypot(points[2 * i] - points[0], points[2 * i + 1] - points[1]);
      if (distance < least) [nearest, least] = [i, distance];
    }
    const kept = points.slice(0, 2 * nearest + 2);
    const rest = runLength(points.slice(2 * nearest));
    return rest <= SHAPE_OVERSHOOT * runLength(points) ? kept : points;
  }

  /**
   * @param {Points} points
   * @param {number} count
   * @returns {number[]} x1, y1, x2, y2 of the box around them
   */
  function boxOf(points, count) {
    let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < count; i++) {
      const [x, y] = [points[2 * i], points[2 * i + 1]];
      [x1, y1, x2, y2] = [Math.min(x1, x), Math.min(y1, y), Math.max(x2, x), Math.max(y2, y)];
    }
    return [x1, y1, x2, y2];
  }

  /**
   * @param {Points} points
   * @param {number} step
   * @returns {number[]} points every `step` along the stroke, from its first
   *   to its last
   */
  function evenly(points, step) {
    const count = pointCount(points);
    const result = [points[0], points[1]];
    let left = step;
    for (let i = 1; i < count; i++) {
      let [ax, ay, bx, by] = segment(points, i - 1);
      let length = Math.hypot(bx - ax, by - ay);
      while (length >= left) {
        const t = left / length;
        [ax, ay] = [ax + t * (bx - ax), ay + t * (by - ay)];
        result.push(ax, ay);
        length -= left;
        left = step;
      }
      left -= length;
    }
    result.push(points[2 * count - 2], points[2 * count - 1]);
    return result;
  }

  /**
   * The corners of a closed stroke: the Ramer–Douglas–Peucker points of its
   * two halves, from its start to the point furthest from it and back, less
   * those where it hardly turns, as where it started along a side.
   *
   * @param {number[]} points
   * @param {number} tolerance
   * @returns {number[][]} the corners, in order along the stroke
   */
  function cornersOf(points, tolerance) {
    const count = pointCount(points);
    let far = 0;
    let farthest = -1;
    for (let i = 1; i < count; i++) {
      const distance = Math.hypot(points[2 * i] - points[0], points[2 * i + 1] - points[1]);
      if (distance > farthest) [far, farthest] = [i, distance];
    }
    const kept = new Set([0, far]);
    simplify(points, 0, far, tolerance, kept);
    simplify(points, far, count - 1, tolerance, kept);
    /** @type {number[][]} */
    let corners = [...kept]
      .sort((a, b) => a - b)
      .map((i) => [points[2 * i], points[2 * i + 1]]);
    // Until every corner left turns enough.
    for (let changed = true; changed && corners.length >= 3; ) {
      changed = false;
      let flattest = -1;
      let least = Infinity;
      corners.forEach((corner, i) => {
        const turn = turnAt(corners.at(i - 1) ?? corner, corner, corners[(i + 1) % corners.length]);
        if (turn < least) [flattest, least] = [i, turn];
      });
      if (least < SHAPE_LEAST_TURN) {
        corners = corners.filter((_, i) => i !== flattest);
        changed = true;
      }
    }
    return corners;
  }

  /**
   * Adds to `kept` the points between `from` and `to` that Ramer–Douglas–
   * Peucker keeps at a tolerance.
   *
   * @param {number[]} points
   * @param {number} from
   * @param {number} to
   * @param {number} tolerance
   * @param {Set<number>} kept
   */
  function simplify(points, from, to, tolerance, kept) {
    let furthest = -1;
    let distance = tolerance;
    const [ax, ay, bx, by] = [points[2 * from], points[2 * from + 1], points[2 * to], points[2 * to + 1]];
    for (let i = from + 1; i < to; i++) {
      const away = distanceToSegment(points[2 * i], points[2 * i + 1], ax, ay, bx, by);
      if (away > distance) [furthest, distance] = [i, away];
    }
    if (furthest < 0) return;
    kept.add(furthest);
    simplify(points, from, furthest, tolerance, kept);
    simplify(points, furthest, to, tolerance, kept);
  }

  /**
   * @param {number[]} a
   * @param {number[]} b
   * @param {number[]} c
   * @returns {number} how far the way from a through b to c turns at b, in
   *   degrees, from 0 for straight on to 180 for straight back
   */
  function turnAt(a, b, c) {
    const first = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const second = Math.atan2(c[1] - b[1], c[0] - b[0]);
    const turn = Math.abs(((second - first) * 180) / Math.PI) % 360;
    return turn > 180 ? 360 - turn : turn;
  }

  /**
   * @param {Shape["kind"] | null} kind null for none of the shapes
   * @param {number[][]} corners
   * @param {number[]} points the stroke
   * @returns {{ kind: Shape["kind"] | null, points: Float32Array, error: number }}
   *   the polygon through the corners
   */
  function polygonShape(kind, corners, points) {
    const outline = Float32Array.from([...corners, corners[0]].flat());
    return { kind, points: outline, error: meanDistance(points, outline) };
  }

  /**
   * @param {number[][]} corners four, in order around
   * @param {number[]} points the stroke
   * @returns {(Shape & { error: number }) | null} the rectangle at the
   *   corners, turned as its sides are on average, if they're near right
   *   angles
   */
  function fitRectangle(corners, points) {
    for (let i = 0; i < 4; i++) {
      const turn = turnAt(corners[(i + 3) % 4], corners[i], corners[(i + 1) % 4]);
      if (Math.abs(turn - 90) > SHAPE_RIGHT_SLOP) return null;
    }
    // The sides' directions, four times over, so that all four agree.
    let [cos, sin] = [0, 0];
    for (let i = 0; i < 4; i++) {
      const [a, b] = [corners[i], corners[(i + 1) % 4]];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const angle = 4 * Math.atan2(b[1] - a[1], b[0] - a[0]);
      [cos, sin] = [cos + length * Math.cos(angle), sin + length * Math.sin(angle)];
    }
    const angle = upright(Math.atan2(sin, cos) / 4);
    const [ux, uy] = [Math.cos(angle), Math.sin(angle)];
    // The corners along and across, two on each side.
    const along = corners.map(([x, y]) => x * ux + y * uy).sort((a, b) => a - b);
    const across = corners.map(([x, y]) => y * ux - x * uy).sort((a, b) => a - b);
    const [u1, u2] = [(along[0] + along[1]) / 2, (along[2] + along[3]) / 2];
    const [v1, v2] = [(across[0] + across[1]) / 2, (across[2] + across[3]) / 2];
    const at = (/** @type {number} */ u, /** @type {number} */ v) => [u * ux - v * uy, u * uy + v * ux];
    const outline = Float32Array.from([at(u1, v1), at(u2, v1), at(u2, v2), at(u1, v2), at(u1, v1)].flat());
    return { kind: "rectangle", points: outline, error: meanDistance(points, outline) };
  }

  /**
   * @param {number[]} points the stroke, evenly along it
   * @returns {(Shape & { error: number }) | null} the ellipse along the
   *   stroke's main axes, as wide as it reaches along each, or a circle if
   *   they're about as long
   */
  function fitEllipse(points) {
    const count = pointCount(points);
    let [mx, my] = [0, 0];
    for (let i = 0; i < count; i++) [mx, my] = [mx + points[2 * i], my + points[2 * i + 1]];
    [mx, my] = [mx / count, my / count];
    let [xx, yy, xy] = [0, 0, 0];
    for (let i = 0; i < count; i++) {
      const [dx, dy] = [points[2 * i] - mx, points[2 * i + 1] - my];
      [xx, yy, xy] = [xx + dx * dx, yy + dy * dy, xy + dx * dy];
    }
    const angle = upright(Math.atan2(2 * xy, xx - yy) / 2);
    const [ux, uy] = [Math.cos(angle), Math.sin(angle)];
    let [u1, u2, v1, v2] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let i = 0; i < count; i++) {
      const [x, y] = [points[2 * i], points[2 * i + 1]];
      const [u, v] = [x * ux + y * uy, y * ux - x * uy];
      [u1, u2, v1, v2] = [Math.min(u1, u), Math.max(u2, u), Math.min(v1, v), Math.max(v2, v)];
    }
    let [a, b] = [(u2 - u1) / 2, (v2 - v1) / 2];
    if (!(a > 0 && b > 0)) return null;
    const round = Math.abs(a - b) <= SHAPE_ROUND * Math.max(a, b);
    if (round) a = b = (a + b) / 2;
    const [cu, cv] = [(u1 + u2) / 2, (v1 + v2) / 2];
    const outline = [];
    for (let i = 0; i <= ELLIPSE_POINTS; i++) {
      const t = (2 * Math.PI * (i % ELLIPSE_POINTS)) / ELLIPSE_POINTS;
      const [u, v] = [cu + a * Math.cos(t), cv + b * Math.sin(t)];
      outline.push(u * ux - v * uy, u * uy + v * ux);
    }
    const shape = Float32Array.from(outline);
    return { kind: round ? "circle" : "ellipse", points: shape, error: meanDistance(points, shape) };
  }

  /**
   * @param {number} angle of a rectangle's side or an ellipse's axis, in radians
   * @returns {number} the angle, or the nearest right angle if it's near one
   */
  function upright(angle) {
    const quarter = Math.PI / 2;
    const nearest = Math.round(angle / quarter) * quarter;
    return Math.abs(angle - nearest) <= (SHAPE_UPRIGHT * Math.PI) / 180 ? nearest : angle;
  }

  /**
   * @param {number[]} points
   * @param {Points} outline
   * @returns {number} how far the points are from the outline, on average
   */
  function meanDistance(points, outline) {
    const count = pointCount(points);
    let total = 0;
    for (let i = 0; i < count; i++) {
      total += distanceToPolyline([points[2 * i], points[2 * i + 1]], outline);
    }
    return total / count;
  }

  window.PDFLionGeometry = Object.freeze({
    isStraight,
    recognizeShape,
    shapeStroke,
    resample,
    distanceToPolyline,
    hitsStroke,
    hitsBox,
    hitsShape,
    boxHitsShape,
    cutStroke,
  });
})();

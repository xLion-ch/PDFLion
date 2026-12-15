import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const SRC = path.resolve(fileURLToPath(import.meta.url), "..", "..", "..", "src");
const GEOMETRY = fs.readFileSync(path.join(SRC, "viewer", "geometry.js"), "utf8");

/** Runs geometry.js the way viewer.html does, as a classic script in a page. */
function loadGeometry() {
  /** @type {any} */
  const page = {};
  page.window = page;
  vm.runInNewContext(GEOMETRY, page, { filename: "geometry.js" });
  return page.PDFLionGeometry;
}

const {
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
} =
  loadGeometry();

/**
 * @param {number} x0
 * @param {number} y0
 * @param {number} x1
 * @param {number} y1
 * @param {number} steps
 * @returns {number[]} a straight stroke from (x0, y0) to (x1, y1), in `steps` equal steps
 */
function line(x0, y0, x1, y1, steps) {
  return Array.from({ length: steps + 1 }, (_, i) => [
    x0 + ((x1 - x0) * i) / steps,
    y0 + ((y1 - y0) * i) / steps,
  ]).flat();
}

/**
 * Compares points from geometry.js, which are Float32Arrays from another
 * realm, with the expected ones, as float32 rounds them.
 *
 * @param {ArrayLike<number>} actual
 * @param {number[]} expected
 */
function assertPoints(actual, expected) {
  assert.equal(actual.constructor.name, "Float32Array");
  assert.equal(actual.length, expected.length, `${[...actual]} has another length than ${expected}`);
  for (let i = 0; i < expected.length; i++) {
    assert.ok(Math.abs(actual[i] - expected[i]) < 1e-4, `${[...actual]} isn't ${expected}`);
  }
}

/**
 * @param {ArrayLike<number>[]} runs
 * @param {number[][]} expected
 */
function assertRuns(runs, expected) {
  assert.equal(runs.length, expected.length, `got ${runs.length} runs: ${runs.map((run) => `[${[...run]}]`)}`);
  runs.forEach((run, i) => assertPoints(run, expected[i]));
}

/** @param {ArrayLike<number>} points @returns {number} the longest step between two points in a row */
function longestStep(points) {
  let longest = 0;
  for (let i = 2; i < points.length; i += 2) {
    longest = Math.max(longest, Math.hypot(points[i] - points[i - 2], points[i + 1] - points[i - 1]));
  }
  return longest;
}

describe("geometry resample", () => {
  it("adds points so that no step is longer than the given one, keeping the stroke's own", () => {
    const stroke = [0, 0, 10, 0, 10, 25];
    const points = resample(stroke, 4);
    assert.ok(longestStep(points) <= 4);
    // The 10 long segment in 3 steps, the 25 long one in 7.
    assert.equal(points.length / 2, 1 + 3 + 7);
    assertPoints(points.slice(0, 8), [0, 0, 10 / 3, 0, 20 / 3, 0, 10, 0]);
    assertPoints(points.slice(-2), [10, 25]);
  });

  it("leaves a stroke whose steps are short enough as it is", () => {
    assertPoints(resample(new Float32Array([0, 0, 3, 4, 6, 8]), 5), [0, 0, 3, 4, 6, 8]);
  });

  it("keeps repeated points", () => {
    assertPoints(resample([0, 0, 0, 0, 2, 0], 1), [0, 0, 0, 0, 1, 0, 2, 0]);
  });

  for (const step of [0, -1, Number.NaN, undefined]) {
    it(`leaves the stroke as it is for a step of ${step}`, () => {
      assertPoints(resample([0, 0, 100, 0], /** @type {number} */ (step)), [0, 0, 100, 0]);
    });
  }

  it("copies a single point, and gives nothing for no points", () => {
    assertPoints(resample([5, 6], 1), [5, 6]);
    assertPoints(resample([], 1), []);
  });
});

describe("geometry distanceToPolyline", () => {
  const stroke = [0, 0, 100, 0, 100, 100];

  it("measures to the nearest segment", () => {
    assert.equal(distanceToPolyline([50, 0], stroke), 0);
    assert.equal(distanceToPolyline([50, 10], stroke), 10);
    assert.equal(distanceToPolyline([90, 50], stroke), 10);
  });

  it("measures to the end beyond it", () => {
    assert.equal(distanceToPolyline([-3, -4], stroke), 5);
    assert.equal(distanceToPolyline([103, 104], stroke), 5);
  });

  it("measures to a single point, and to repeated ones", () => {
    assert.equal(distanceToPolyline([3, 4], [0, 0]), 5);
    assert.equal(distanceToPolyline([3, 4], new Float32Array([0, 0, 0, 0])), 5);
  });

  it("is infinite for no points", () => {
    assert.equal(distanceToPolyline([0, 0], []), Infinity);
  });
});

describe("geometry hitsStroke", () => {
  const stroke = line(0, 0, 100, 0, 10);

  it("counts the stroke's thickness", () => {
    assert.equal(hitsStroke(stroke, [50, 11], 10, 4), true);
    assert.equal(hitsStroke(stroke, [50, 13], 10, 4), false);
  });

  it("doesn't count a stroke its edge only touches", () => {
    assert.equal(hitsStroke(stroke, [50, 12], 10, 4), false);
  });

  it("hits a dot, a stroke of a single point", () => {
    assert.equal(hitsStroke([50, 50], [50, 60], 10, 1), true);
    assert.equal(hitsStroke([], [50, 60], 10, 1), false);
  });
});

describe("geometry cutStroke", () => {
  const stroke = line(0, 0, 100, 0, 10);

  it("cuts a stroke in two, where its segments cross the circle", () => {
    assertRuns(cutStroke(stroke, [55, 0], 10), [
      [0, 0, 10, 0, 20, 0, 30, 0, 40, 0, 45, 0],
      [65, 0, 70, 0, 80, 0, 90, 0, 100, 0],
    ]);
  });

  it("cuts between points further apart than the circle is wide", () => {
    const half = 10 / Math.SQRT2;
    assertRuns(cutStroke([0, 0, 100, 100], [50, 50], 10), [
      [0, 0, 50 - half, 50 - half],
      [50 + half, 50 + half, 100, 100],
    ]);
  });

  it("cuts a stroke at one end", () => {
    assertRuns(cutStroke(stroke, [0, 0], 15), [[15, 0, 20, 0, 30, 0, 40, 0, 50, 0, 60, 0, 70, 0, 80, 0, 90, 0, 100, 0]]);
    assertRuns(cutStroke(stroke, [100, 0], 15), [[0, 0, 10, 0, 20, 0, 30, 0, 40, 0, 50, 0, 60, 0, 70, 0, 80, 0, 85, 0]]);
  });

  it("cuts a stroke into three where it passes through the circle twice", () => {
    const across = Math.sqrt(15 ** 2 - 10 ** 2);
    assertRuns(cutStroke([0, 0, 100, 0, 100, 20, 0, 20], [50, 10], 15), [
      [0, 0, 50 - across, 0],
      [50 + across, 0, 100, 0, 100, 20, 50 + across, 20],
      [50 - across, 20, 0, 20],
    ]);
  });

  it("keeps points on the circle, which isn't inside it", () => {
    assertRuns(cutStroke(stroke, [50, 0], 10), [
      [0, 0, 10, 0, 20, 0, 30, 0, 40, 0],
      [60, 0, 70, 0, 80, 0, 90, 0, 100, 0],
    ]);
  });

  it("erases a stroke whole", () => {
    assertRuns(cutStroke(stroke, [50, 0], 51), []);
  });

  it("erases a drawing smaller than the circle, wherever in the circle it is", () => {
    assertRuns(cutStroke(stroke, [500, 500], 1000), []);
  });

  it("leaves a stroke the circle doesn't reach whole, as a copy", () => {
    const points = new Float32Array(stroke);
    const runs = cutStroke(points, [50, 20], 10);
    assertRuns(runs, [stroke]);
    assert.notEqual(runs[0], points);
  });

  it("leaves a stroke the circle only touches whole", () => {
    assertRuns(cutStroke(stroke, [50, 10], 10), [stroke]);
  });

  it("drops a piece too short to see, and keeps a short one", () => {
    assertRuns(cutStroke([0, 0, 20, 0], [0, 0], 19.995), []);
    assertRuns(cutStroke([0, 0, 20, 0], [0, 0], 19.9), [[19.9, 0, 20, 0]]);
  });

  it("erases a single point inside the circle, and leaves one outside", () => {
    assertRuns(cutStroke([50, 0], [52, 0], 5), []);
    assertRuns(cutStroke([50, 0], [60, 0], 5), [[50, 0]]);
  });

  it("erases repeated points inside the circle, and keeps them outside", () => {
    assertRuns(cutStroke([50, 0, 50, 0], [50, 0], 5), []);
    assertRuns(cutStroke([0, 0, 0, 0, 30, 0, 30, 0], [15, 0], 5), [
      [0, 0, 0, 0, 10, 0],
      [20, 0, 30, 0, 30, 0],
    ]);
  });

  it("gives nothing for no points, and ignores an odd number at the end", () => {
    assertRuns(cutStroke([], [0, 0], 5), []);
    assertRuns(cutStroke([0, 0, 30, 0, 99], [100, 100], 5), [[0, 0, 30, 0]]);
  });

  for (const radius of [0, -5, Number.NaN]) {
    it(`erases nothing with a radius of ${radius}`, () => {
      assertRuns(cutStroke(stroke, [50, 0], radius), [stroke]);
    });
  }
});

describe("hitsBox", () => {
  const box = [100, 100, 200, 200];

  it("takes a stroke with a point in the box", () => {
    assert.equal(hitsBox([50, 50, 150, 150, 250, 50], box, 0), true);
  });

  it("takes a stroke whose segment crosses the box without a point in it", () => {
    assert.equal(hitsBox([50, 150, 250, 150], box, 0), true);
    assert.equal(hitsBox([50, 250, 250, 50], box, 0), true);
  });

  it("leaves a stroke that passes by, unless its ink reaches the box", () => {
    assert.equal(hitsBox([50, 205, 250, 205], box, 0), false);
    assert.equal(hitsBox([50, 205, 250, 205], box, 12), true);
    // Diagonally past a corner, about 7 from it.
    assert.equal(hitsBox([150, 260, 260, 150], box, 0), false);
    assert.equal(hitsBox([150, 260, 260, 150], box, 16), true);
  });

  it("takes a dot in the box, and leaves one outside", () => {
    assert.equal(hitsBox([150, 150], box, 0), true);
    assert.equal(hitsBox([250, 150], box, 0), false);
  });
});

describe("hitsShape", () => {
  // An L, drawn by hand: its inner corner at 100, 100.
  const shape = [0, 0, 200, 0, 200, 100, 100, 100, 100, 200, 0, 200];

  it("takes a stroke with a point inside", () => {
    assert.equal(hitsShape([50, 50, 300, 300], shape), true);
  });

  it("takes a stroke across the outline without a point inside", () => {
    assert.equal(hitsShape([150, -50, 150, 300], shape), true);
  });

  it("leaves a stroke in the L's notch, outside the shape", () => {
    assert.equal(hitsShape([150, 150, 180, 180], shape), false);
    assert.equal(hitsShape([150, 150], shape), false);
  });

  it("takes nothing with fewer than three points of outline", () => {
    assert.equal(hitsShape([50, 50], [0, 0, 100, 100]), false);
  });
});

describe("boxHitsShape", () => {
  const shape = [0, 0, 200, 0, 200, 100, 100, 100, 100, 200, 0, 200];

  it("takes a box inside, one across the outline, and one around the shape", () => {
    assert.equal(boxHitsShape([20, 20, 40, 40], shape), true);
    assert.equal(boxHitsShape([150, 50, 300, 60], shape), true);
    assert.equal(boxHitsShape([-10, -10, 300, 300], shape), true);
  });

  it("leaves a box in the notch", () => {
    assert.equal(boxHitsShape([120, 120, 180, 180], shape), false);
  });
});

describe("isStraight", () => {
  const limits = { shortest: 24, slop: 6, share: 0.08, step: 3 };

  it("takes a line drawn by hand, with a wobble and a pen held still at its end", () => {
    const wobbly = line(0, 0, 200, 0, 40).map((value, i) => (i % 2 ? value + ((i % 8) - 4) : value));
    const held = Array.from({ length: 60 }, (_, i) => [200 + (i % 3), (i % 2) * 2]).flat();
    assert.equal(isStraight([...wobbly, ...held], limits), true);
  });

  it("takes a slanted line", () => {
    assert.equal(isStraight(line(10, 10, 110, 210, 30), limits), true);
  });

  it("leaves out a curve, a corner, a zigzag back and forth, and a short stroke", () => {
    const arc = Array.from({ length: 41 }, (_, i) => {
      const angle = (Math.PI * i) / 40;
      return [100 - 100 * Math.cos(angle), 100 * Math.sin(angle) * 0.5];
    }).flat();
    assert.equal(isStraight(arc, limits), false);
    assert.equal(isStraight([...line(0, 0, 100, 0, 10), ...line(100, 0, 100, 100, 10)], limits), false);
    assert.equal(
      isStraight([...line(0, 0, 200, 0, 10), ...line(200, 0, 50, 0, 10), ...line(50, 0, 220, 0, 10)], limits),
      false,
    );
    assert.equal(isStraight(line(0, 0, 20, 0, 5), limits), false);
    assert.equal(isStraight([5, 5], limits), false);
  });

  it("leaves out a stroke that overshoots its end and comes back", () => {
    assert.equal(isStraight([...line(0, 0, 300, 0, 30), ...line(300, 0, 200, 0, 10)], limits), false);
  });
});

describe("recognizeShape", () => {
  const limits = { shortest: 24, step: 3 };
  /** A wobble, the same every run. */
  let seed = 1;
  const wobble = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;

  /**
   * @param {number[][]} corners
   * @param {number} noise
   * @returns {number[]} a stroke along the corners, wobbling
   */
  const around = (corners, noise) =>
    corners.slice(1).flatMap((to, i) =>
      line(corners[i][0], corners[i][1], to[0], to[1], 25)
        .slice(i ? 2 : 0)
        .map((value) => value + noise * wobble()),
    );

  /**
   * @returns {number[]} a stroke along an ellipse, turned by `tilt`, from
   *   `start` round `turns` times
   */
  const oval = (/** @type {number} */ rx, /** @type {number} */ ry, { noise = 0.03, turns = 1, start = 0, tilt = 0 } = {}) =>
    Array.from({ length: 81 }, (_, i) => {
      const angle = start + (2 * Math.PI * turns * i) / 80;
      const r = 1 + noise * wobble();
      const [u, v] = [rx * r * Math.cos(angle), ry * r * Math.sin(angle)];
      return [100 + u * Math.cos(tilt) - v * Math.sin(tilt), 100 + u * Math.sin(tilt) + v * Math.cos(tilt)];
    }).flat();

  /** @param {number[]} points */
  const kind = (points) => recognizeShape(points, limits)?.kind ?? null;

  it("takes rectangles, turned or not, from any point of a side, and makes a near-upright one upright", () => {
    assert.equal(kind(around([[0, 0], [200, 0], [200, 200], [0, 200], [0, 5]], 4)), "rectangle");
    assert.equal(kind(around([[100, 0], [300, 0], [300, 120], [0, 120], [0, 0], [95, 2]], 4)), "rectangle");
    assert.equal(kind(around([[0, 0], [173, 100], [123, 187], [-50, 87], [2, 3]], 3)), "rectangle");
    const square = recognizeShape(around([[0, 0], [200, 4], [198, 200], [2, 198], [0, 5]], 3), limits);
    assert.equal(square?.points.length, 10);
    const points = [...(square?.points ?? [])];
    // Upright: two xs and two ys.
    assert.equal(new Set(points.filter((_, i) => i % 2 === 0).map(Math.round)).size, 2);
    assert.equal(new Set(points.filter((_, i) => i % 2 === 1).map(Math.round)).size, 2);
  });

  it("takes triangles, closed through their first corner", () => {
    const triangle = recognizeShape(around([[0, 200], [100, 0], [200, 200], [5, 198]], 4), limits);
    assert.equal(triangle?.kind, "triangle");
    assert.equal(triangle?.points.length, 8);
    assert.deepEqual([...(triangle?.points ?? [])].slice(0, 2), [...(triangle?.points ?? [])].slice(-2));
  });

  it("takes circles and ellipses, turned or not, and makes a nearly round one a circle", () => {
    assert.equal(kind(oval(100, 100)), "circle");
    assert.equal(kind(oval(95, 100, { noise: 0.06, turns: 1.05, start: 1 })), "circle");
    assert.equal(kind(oval(20, 20)), "circle");
    assert.equal(kind(oval(150, 70)), "ellipse");
    assert.equal(kind(oval(150, 70, { tilt: 0.6 })), "ellipse");
  });

  it("takes small shapes a pen draws, noisy at 240 points a second, and strokes that close past their start", () => {
    /** @param {number[][]} corners @param {number} size */
    const dense = (corners, size) =>
      corners.slice(1).flatMap((to, i) =>
        line(corners[i][0] * size, corners[i][1] * size, to[0] * size, to[1] * size, 60)
          .slice(i ? 2 : 0)
          .map((value) => value + 1.5 * wobble()),
      );
    for (const size of [40, 120]) {
      assert.equal(kind(dense([[0, 0], [1, 0], [1, 1], [0, 1], [0.02, 0.03]], size)), "rectangle", `${size}`);
      assert.equal(kind(dense([[0, 1], [0.5, 0], [1, 1], [0.03, 0.98]], size)), "triangle", `${size}`);
      assert.equal(kind(dense([[0, 0], [1, 0], [1, 1], [0, 1], [0, 0], [0.25, 0]], size)), "rectangle", `${size}`);
    }
    assert.equal(kind(oval(100, 100, { turns: 1.15 })), "circle");
  });

  it("leaves out open strokes, strokes going round twice, scribbles, other polygons and small shapes", () => {
    assert.equal(kind(oval(100, 100, { turns: 0.6 })), null);
    assert.equal(kind(oval(100, 100, { turns: 2 })), null);
    assert.equal(
      kind(Array.from({ length: 80 }, (_, i) => [100 + 80 * Math.sin(i * 0.9), 100 + 80 * Math.cos(i * 0.37)]).flat()),
      null,
    );
    assert.equal(kind(around([[100, 0], [195, 69], [159, 181], [41, 181], [5, 69], [98, 3]], 2)), null);
    assert.equal(kind(around([[150, 0], [300, 60], [150, 120], [0, 60], [148, 3]], 2)), null);
    assert.equal(kind(around([[0, 0], [50, 100], [100, 0], [150, 100], [200, 0], [100, -50], [3, 2]], 2)), null);
    assert.equal(kind(oval(8, 8, { noise: 0 })), null);
  });
});

describe("shapeStroke", () => {
  it("gives a polygon points along its sides, and each corner twice, the last too", () => {
    assertPoints(
      shapeStroke("triangle", [0, 0, 10, 0, 10, 4, 0, 0], 5),
      [0, 0, 5, 0, 10, 0, 10, 0, 10, 4, 10, 4, 20 / 3, 8 / 3, 10 / 3, 4 / 3, 0, 0, 0, 0],
    );
  });

  it("leaves a circle's and an ellipse's points, with the last twice", () => {
    for (const kind of ["circle", "ellipse"]) {
      assertPoints(shapeStroke(kind, [0, 0, 10, 0, 10, 10, 0, 0], 5), [0, 0, 10, 0, 10, 10, 0, 0, 0, 0]);
    }
  });
});

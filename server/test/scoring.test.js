import test from "node:test";
import assert from "node:assert/strict";
import { calculateScore } from "../src/game/scoring.js";

test("awards maximum points for an immediate correct answer", () => {
  assert.equal(calculateScore({ isCorrect: true, elapsedMs: 0, timeLimitSeconds: 15 }), 1000);
});
test("awards speed-based points halfway through the timer", () => {
  assert.equal(calculateScore({ isCorrect: true, elapsedMs: 7500, timeLimitSeconds: 15 }), 750);
});
test("awards minimum correct-answer points at the time limit", () => {
  assert.equal(calculateScore({ isCorrect: true, elapsedMs: 15000, timeLimitSeconds: 15 }), 500);
});
test("awards zero points for an incorrect answer", () => {
  assert.equal(calculateScore({ isCorrect: false, elapsedMs: 100, timeLimitSeconds: 15 }), 0);
});
test("clamps negative response times to the maximum score", () => {
  assert.equal(calculateScore({ isCorrect: true, elapsedMs: -100, timeLimitSeconds: 15 }), 1000);
});

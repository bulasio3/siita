import test from "node:test";
import assert from "node:assert/strict";
import { scoreQuestionAnswer } from "../src/game/question-scoring.js";

test("scores a slider answer accurately when it is close to the target", () => {
  const result = scoreQuestionAnswer({ question_type: "slider", slider_min: 0, slider_max: 100, correct_value: 42, points: 1000 }, { value: 44 }, 5000);
  assert.equal(result.isCorrect, true);
  assert.equal(result.pointsAwarded, 960);
});

test("awards partial slider points for a reasonable estimate outside the correct tolerance", () => {
  const result = scoreQuestionAnswer({ question_type: "slider", slider_min: 0, slider_max: 100, correct_value: 50, points: 1000 }, { value: 65 }, 5000);
  assert.equal(result.isCorrect, false);
  assert.equal(result.pointsAwarded, 700);
});

test("rejects slider values outside the configured range", () => {
  assert.equal(scoreQuestionAnswer({ question_type: "slider", slider_min: 0, slider_max: 10, correct_value: 5, points: 1000 }, { value: 11 }, 1000), null);
});

test("scores pin answers by distance from the correct image position", () => {
  const result = scoreQuestionAnswer({ question_type: "pin", pin_x: 30, pin_y: 40, points: 1000 }, { x: 30, y: 40 }, 5000);
  assert.equal(result.isCorrect, true);
  assert.equal(result.pointsAwarded, 1000);
});

test("gives fewer points for a pin placed farther from the target", () => {
  const result = scoreQuestionAnswer({ question_type: "pin", pin_x: 30, pin_y: 40, points: 1000 }, { x: 40, y: 40 }, 5000);
  assert.equal(result.isCorrect, false);
  assert.equal(result.pointsAwarded, 800);
});

test("rejects pin coordinates outside the image", () => {
  assert.equal(scoreQuestionAnswer({ question_type: "pin", pin_x: 30, pin_y: 40, points: 1000 }, { x: 120, y: 40 }, 5000), null);
});

test("retains classic multiple-choice answer scoring", () => {
  const result = scoreQuestionAnswer({ question_type: "multiple_choice", correct_option: "B", time_limit: 20, points: 1000 }, { option: "B" }, 10000);
  assert.equal(result.isCorrect, true);
  assert.equal(result.pointsAwarded, 750);
});

test("scores true-false questions using the selected boolean option", () => {
  const result = scoreQuestionAnswer({ question_type: "true_false", correct_option: "T", time_limit: 15, points: 1000 }, { option: "T" }, 3000);
  assert.equal(result.isCorrect, true);
  assert.ok(result.pointsAwarded > 500);
});

test("accepts typed answers without case or repeated-space differences", () => {
  const result = scoreQuestionAnswer({ question_type: "short_answer", accepted_answers: ["Kampala City"], time_limit: 15, points: 1000 }, { text: "  KAMPALA   CITY " }, 3000);
  assert.equal(result.isCorrect, true);
});

test("applies a higher score ceiling to hard questions", () => {
  const result = scoreQuestionAnswer({ question_type: "multiple_choice", correct_option: "A", time_limit: 15, points: 1000, difficulty: "hard" }, { option: "A" }, 0);
  assert.equal(result.pointsAwarded, 1250);
});

import { calculateScore } from "./scoring.js";

export function scoreQuestionAnswer(question, answer, elapsedMs) {
  const type = question.question_type || "multiple_choice";
  if (type === "multiple_choice" || type === "image_choice") {
    const selected = String(answer?.option || "").toUpperCase();
    if (!["A", "B", "C", "D"].includes(selected)) return null;
    const isCorrect = selected === question.correct_option;
    const pointsAwarded = calculateScore({ isCorrect, elapsedMs, timeLimitSeconds: question.time_limit, maxPoints: question.points });
    return { selected, response: { option: selected }, isCorrect, pointsAwarded };
  }
  if (type === "slider") {
    const value = Number(answer?.value);
    const min = Number(question.slider_min), max = Number(question.slider_max), correct = Number(question.correct_value);
    if (!Number.isFinite(value) || value < min || value > max || max <= min) return null;
    const range = max - min, error = Math.abs(value - correct);
    return {
      selected: String(value),
      response: { value },
      isCorrect: error <= range * 0.05,
      pointsAwarded: Math.round(Number(question.points) * Math.max(0, 1 - error / (range * 0.5)))
    };
  }
  if (type === "pin") {
    const x = Number(answer?.x), y = Number(answer?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 100 || y < 0 || y > 100) return null;
    const distance = Math.hypot(x - Number(question.pin_x), y - Number(question.pin_y));
    return {
      selected: x.toFixed(2) + "," + y.toFixed(2),
      response: { x, y },
      isCorrect: distance <= 8,
      pointsAwarded: Math.round(Number(question.points) * Math.max(0, 1 - distance / 50))
    };
  }
  return null;
}

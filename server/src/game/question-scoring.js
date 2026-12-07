import { calculateScore } from "./scoring.js";

export function scoreQuestionAnswer(question, answer, elapsedMs) {
  const type = question.question_type || "multiple_choice";
  const difficultyMultiplier = ({ easy: 0.8, medium: 1, hard: 1.25 })[question.difficulty || "medium"] || 1;
  const maxPoints = Number(question.points || 1000) * difficultyMultiplier;
  if (type === "multiple_choice" || type === "image_choice" || type === "true_false") {
    const selected = String(answer?.option || "").toUpperCase();
    const allowed = type === "true_false" ? ["T", "F"] : ["A", "B", "C", "D"];
    if (!allowed.includes(selected)) return null;
    const isCorrect = selected === question.correct_option;
    const pointsAwarded = calculateScore({ isCorrect, elapsedMs, timeLimitSeconds: question.time_limit, maxPoints });
    return { selected, response: { option: selected }, isCorrect, pointsAwarded };
  }
  if (type === "short_answer") {
    const value = String(answer?.text || "").trim().replace(/\\s+/g, " ").toLocaleLowerCase();
    if (!value || value.length > 160) return null;
    const accepted = Array.isArray(question.accepted_answers) ? question.accepted_answers : [];
    const normalise = (item) => String(item).trim().replace(/\\s+/g, " ").toLocaleLowerCase();
    const isCorrect = accepted.some((item) => normalise(item) === value);
    const pointsAwarded = calculateScore({ isCorrect, elapsedMs, timeLimitSeconds: question.time_limit, maxPoints: question.points });
    return { selected: value, response: { text: value }, isCorrect, pointsAwarded };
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
      pointsAwarded: Math.round(maxPoints * Math.max(0, 1 - error / (range * 0.5)))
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
      pointsAwarded: Math.round(maxPoints * Math.max(0, 1 - distance / 50))
    };
  }
  return null;
}

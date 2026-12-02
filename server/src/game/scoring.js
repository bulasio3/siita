export function calculateScore({ isCorrect, elapsedMs, timeLimitSeconds, maxPoints = 1000 }) {
  if (!isCorrect || !Number.isFinite(elapsedMs) || !Number.isFinite(timeLimitSeconds) || timeLimitSeconds <= 0) {
    return 0;
  }
  const durationMs = timeLimitSeconds * 1000;
  const safeElapsed = Math.max(0, Math.min(elapsedMs, durationMs));
  const awarded = maxPoints - (safeElapsed / durationMs) * (maxPoints / 2);
  return Math.max(Math.round(maxPoints / 2), Math.round(awarded));
}

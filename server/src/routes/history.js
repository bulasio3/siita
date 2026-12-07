import { Router } from "express";
import { query } from "../db.js";
import { requireAdmin } from "../middleware/auth.js";

const router = Router();
router.use(requireAdmin);

router.get("/", async (_req, res, next) => {
  try {
    const result = await query(`
      SELECT s.id, s.pin, s.status, s.created_at, s.ended_at, q.title AS quiz_title,
        COUNT(DISTINCT p.id)::int AS player_count,
        COALESCE(MAX(p.score),0)::int AS top_score
      FROM game_sessions s
      JOIN quizzes q ON q.id=s.quiz_id
      LEFT JOIN game_players p ON p.session_id=s.id
      GROUP BY s.id,q.title
      ORDER BY s.created_at DESC
      LIMIT 100
    `);
    res.json({ sessions: result.rows });
  } catch (error) { next(error); }
});

router.get("/:id", async (req, res, next) => {
  try {
    const session = await query(`
      SELECT s.id,s.pin,s.status,s.created_at,s.ended_at,q.title AS quiz_title
      FROM game_sessions s JOIN quizzes q ON q.id=s.quiz_id WHERE s.id=$1
    `, [req.params.id]);
    if (!session.rows[0]) return res.status(404).json({ message: "Game session not found." });
    const players = await query("SELECT id,nickname,score,joined_at,current_streak,best_streak,correct_answers,total_answers FROM game_players WHERE session_id=$1 ORDER BY score DESC", [req.params.id]);
    const answers = await query(`
      SELECT a.id,p.nickname,q.question_text,a.selected_option,a.is_correct,a.response_time_ms,a.points_awarded,a.answered_at
      FROM answers a JOIN game_players p ON p.id=a.player_id JOIN questions q ON q.id=a.question_id
      WHERE a.session_id=$1 ORDER BY a.answered_at
    `, [req.params.id]);
    res.json({ session: session.rows[0], players: players.rows, answers: answers.rows });
  } catch (error) { next(error); }
});

export default router;

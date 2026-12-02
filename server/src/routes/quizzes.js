import { Router } from "express";
import { query } from "../db.js";
import { requireAdmin } from "../middleware/auth.js";

const router = Router();
router.use(requireAdmin);

router.get("/", async (_req, res, next) => {
  try {
    const result = await query(`
      SELECT q.id, q.title, q.description, q.category, q.is_published, q.created_at,
        COUNT(questions.id)::int AS question_count
      FROM quizzes q LEFT JOIN questions ON questions.quiz_id = q.id
      GROUP BY q.id ORDER BY q.updated_at DESC
    `);
    res.json({ quizzes: result.rows });
  } catch (error) { next(error); }
});

router.post("/", async (req, res, next) => {
  try {
    const title = String(req.body.title || "").trim();
    const description = String(req.body.description || "").trim();
    const category = String(req.body.category || "General").trim();
    if (!title || title.length > 180) return res.status(400).json({ message: "A title of up to 180 characters is required." });
    const result = await query(
      "INSERT INTO quizzes (title, description, category) VALUES ($1, $2, $3) RETURNING *",
      [title, description, category]
    );
    res.status(201).json({ quiz: result.rows[0] });
  } catch (error) { next(error); }
});

router.get("/:id", async (req, res, next) => {
  try {
    const quizResult = await query("SELECT * FROM quizzes WHERE id = $1", [req.params.id]);
    if (!quizResult.rows[0]) return res.status(404).json({ message: "Quiz not found." });
    const questions = await query(
      "SELECT id, question_text, option_a, option_b, option_c, option_d, correct_option, time_limit, points, position FROM questions WHERE quiz_id = $1 ORDER BY position, id",
      [req.params.id]
    );
    res.json({ quiz: quizResult.rows[0], questions: questions.rows });
  } catch (error) { next(error); }
});

router.patch("/:id", async (req, res, next) => {
  try {
    const current = await query("SELECT * FROM quizzes WHERE id = $1", [req.params.id]);
    if (!current.rows[0]) return res.status(404).json({ message: "Quiz not found." });
    const old = current.rows[0];
    const title = req.body.title === undefined ? old.title : String(req.body.title).trim();
    const description = req.body.description === undefined ? old.description : String(req.body.description).trim();
    const category = req.body.category === undefined ? old.category : String(req.body.category).trim();
    const isPublished = req.body.is_published === undefined ? old.is_published : Boolean(req.body.is_published);
    if (!title || title.length > 180) return res.status(400).json({ message: "A title of up to 180 characters is required." });
    const result = await query(
      "UPDATE quizzes SET title=$1, description=$2, category=$3, is_published=$4, updated_at=NOW() WHERE id=$5 RETURNING *",
      [title, description, category, isPublished, req.params.id]
    );
    res.json({ quiz: result.rows[0] });
  } catch (error) { next(error); }
});

router.delete("/:id", async (req, res, next) => {
  try {
    const result = await query("DELETE FROM quizzes WHERE id = $1 RETURNING id", [req.params.id]);
    if (!result.rowCount) return res.status(404).json({ message: "Quiz not found." });
    res.json({ message: "Quiz deleted." });
  } catch (error) { next(error); }
});

router.post("/:id/questions", async (req, res, next) => {
  try {
    const quiz = await query("SELECT id FROM quizzes WHERE id=$1", [req.params.id]);
    if (!quiz.rows[0]) return res.status(404).json({ message: "Quiz not found." });
    const body = req.body;
    const questionText = String(body.question_text || "").trim();
    const options = ["A", "B", "C", "D"].map((key) => String(body[`option_${key.toLowerCase()}`] || "").trim());
    const correct = String(body.correct_option || "").toUpperCase();
    const timeLimit = Number(body.time_limit || 15);
    const points = Number(body.points || 1000);
    if (!questionText || options.some((option) => !option) || !["A", "B", "C", "D"].includes(correct)) {
      return res.status(400).json({ message: "Enter the question, all four options and the correct option." });
    }
    if (!Number.isInteger(timeLimit) || timeLimit < 5 || timeLimit > 60) return res.status(400).json({ message: "Time limit must be between 5 and 60 seconds." });
    const positionResult = await query("SELECT COALESCE(MAX(position), 0) + 1 AS next_position FROM questions WHERE quiz_id=$1", [req.params.id]);
    const result = await query(
      `INSERT INTO questions (quiz_id, question_text, option_a, option_b, option_c, option_d, correct_option, time_limit, points, position)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [req.params.id, questionText, ...options, correct, timeLimit, points, positionResult.rows[0].next_position]
    );
    await query("UPDATE quizzes SET updated_at=NOW() WHERE id=$1", [req.params.id]);
    res.status(201).json({ question: result.rows[0] });
  } catch (error) { next(error); }
});

router.delete("/:id/questions/:questionId", async (req, res, next) => {
  try {
    const result = await query("DELETE FROM questions WHERE id=$1 AND quiz_id=$2 RETURNING id", [req.params.questionId, req.params.id]);
    if (!result.rowCount) return res.status(404).json({ message: "Question not found." });
    res.json({ message: "Question deleted." });
  } catch (error) { next(error); }
});

export default router;

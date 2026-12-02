import { Router } from "express";
import multer from "multer";
import XLSX from "xlsx";
import { query, pool } from "../db.js";
import { requireAdmin } from "../middleware/auth.js";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });
const handleQuestionFile = (req, res, next) => upload.single("file")(req, res, (error) => {
  if (!error) return next();
  if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ message: "The import file must be 2 MB or smaller." });
  }
  return res.status(400).json({ message: "The upload could not be processed. Choose a valid CSV or Excel file." });
});
const parsePublished = (value) => {
  if (typeof value === "boolean") return value;
  if (value === "true" || value === "1" || value === 1) return true;
  if (value === "false" || value === "0" || value === 0) return false;
  return null;
};

router.get("/public", async (_req, res, next) => {
  try {
    const result = await query(`
      SELECT q.id, q.title, q.description, q.category, COUNT(questions.id)::int AS question_count
      FROM quizzes q LEFT JOIN questions ON questions.quiz_id=q.id
      WHERE q.is_published=TRUE
      GROUP BY q.id
      HAVING COUNT(questions.id) > 0
      ORDER BY q.updated_at DESC
    `);
    res.json({ quizzes: result.rows });
  } catch (error) { next(error); }
});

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
    if (description.length > 2000) return res.status(400).json({ message: "Description must be 2,000 characters or fewer." });
    if (!category || category.length > 80) return res.status(400).json({ message: "Category must be between 1 and 80 characters." });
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
    const isPublished = req.body.is_published === undefined ? old.is_published : parsePublished(req.body.is_published);
    if (!title || title.length > 180) return res.status(400).json({ message: "A title of up to 180 characters is required." });
    if (description.length > 2000) return res.status(400).json({ message: "Description must be 2,000 characters or fewer." });
    if (!category || category.length > 80) return res.status(400).json({ message: "Category must be between 1 and 80 characters." });
    if (isPublished === null) return res.status(400).json({ message: "Publication status must be true or false." });
    const result = await query(
      "UPDATE quizzes SET title=$1, description=$2, category=$3, is_published=$4, updated_at=NOW() WHERE id=$5 RETURNING *",
      [title, description, category, isPublished, req.params.id]
    );
    res.json({ quiz: result.rows[0] });
  } catch (error) { next(error); }
});

router.delete("/:id", async (req, res, next) => {
  try {
    const existing = await query("SELECT id FROM quizzes WHERE id=$1", [req.params.id]);
    if (!existing.rows[0]) return res.status(404).json({ message: "Quiz not found." });
    const sessions = await query("SELECT COUNT(*)::int AS total FROM game_sessions WHERE quiz_id=$1", [req.params.id]);
    if (sessions.rows[0].total > 0) return res.status(409).json({ message: "This quiz has game history and cannot be deleted. Unpublish it instead." });
    await query("DELETE FROM quizzes WHERE id=$1", [req.params.id]);
    res.json({ message: "Quiz deleted." });
  } catch (error) { next(error); }
});

router.post("/:id/questions", async (req, res, next) => {
  try {
    const quiz = await query("SELECT id FROM quizzes WHERE id=$1", [req.params.id]);
    if (!quiz.rows[0]) return res.status(404).json({ message: "Quiz not found." });
    const sessions = await query("SELECT COUNT(*)::int AS total FROM game_sessions WHERE quiz_id=$1", [req.params.id]);
    if (sessions.rows[0].total > 0) {
      return res.status(409).json({ message: "This quiz has game history. New questions cannot be added because previous game records must remain accurate." });
    }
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
    if (!Number.isInteger(points) || points < 100 || points > 5000) return res.status(400).json({ message: "Points must be between 100 and 5,000." });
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


router.post("/:id/import", handleQuestionFile, async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ message: "Choose a CSV or Excel file to import." });
    const extension = req.file.originalname.toLowerCase().split(".").pop();
    if (!["csv", "xlsx"].includes(extension)) return res.status(400).json({ message: "Only CSV and .xlsx Excel files are supported." });
    const quiz = await query("SELECT id FROM quizzes WHERE id=$1", [req.params.id]);
    if (!quiz.rows[0]) return res.status(404).json({ message: "Quiz not found." });
    const sessions = await query("SELECT COUNT(*)::int AS total FROM game_sessions WHERE quiz_id=$1", [req.params.id]);
    if (sessions.rows[0].total > 0) {
      return res.status(409).json({ message: "This quiz has game history. Questions cannot be imported because previous game records must remain accurate." });
    }
    let rows;
    try {
      const workbook = XLSX.read(req.file.buffer, { type: "buffer" });
      const firstSheetName = workbook.SheetNames[0];
      const firstSheet = firstSheetName ? workbook.Sheets[firstSheetName] : null;
      if (!firstSheet) return res.status(400).json({ message: "The file does not contain a readable worksheet." });
      rows = XLSX.utils.sheet_to_json(firstSheet, { defval: "" });
    } catch {
      return res.status(400).json({ message: "The file could not be read. Check that it is a valid CSV or .xlsx file." });
    }
    if (!rows.length) return res.status(400).json({ message: "The file has no question rows." });
    const normalise = (row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [String(key).trim().toLowerCase().replace(/\s+/g, "_"), value]));
    const prepared = rows.map(normalise);
    const valid = prepared.filter((row) =>
      String(row.question_text || row.question || "").trim() &&
      ["a","b","c","d"].every((key) => String(row[`option_${key}`] || row[key] || "").trim()) &&
      ["A","B","C","D"].includes(String(row.correct_option || row.correct_answer || "").trim().toUpperCase())
    );
    if (!valid.length) return res.status(400).json({ message: "No valid questions found. Use the documented column names." });
    if (req.query.preview === "true") {
      return res.json({
        valid_count: valid.length,
        skipped_count: rows.length - valid.length,
        preview: valid.slice(0, 5).map((row) => ({
          question_text: row.question_text || row.question,
          option_a: row.option_a || row.a,
          option_b: row.option_b || row.b,
          option_c: row.option_c || row.c,
          option_d: row.option_d || row.d,
          correct_option: String(row.correct_option || row.correct_answer).trim().toUpperCase()
        }))
      });
    }
    const positionResult = await query("SELECT COALESCE(MAX(position),0) AS max_position FROM questions WHERE quiz_id=$1", [req.params.id]);
    let position = Number(positionResult.rows[0].max_position);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const row of valid) {
        position += 1;
        const get = (key, short) => String(row[key] ?? row[short] ?? "").trim();
        const limit = Number(row.time_limit || 15);
        await client.query(
          `INSERT INTO questions (quiz_id,question_text,option_a,option_b,option_c,option_d,correct_option,time_limit,points,position)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [req.params.id, get("question_text","question"), get("option_a","a"), get("option_b","b"), get("option_c","c"), get("option_d","d"), String(row.correct_option || row.correct_answer).trim().toUpperCase(), Number.isInteger(limit) && limit >= 5 && limit <= 60 ? limit : 15, 1000, position]
        );
      }
      await client.query("UPDATE quizzes SET updated_at=NOW() WHERE id=$1", [req.params.id]);
      await client.query("COMMIT");
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
    res.status(201).json({ imported: valid.length, skipped: rows.length - valid.length, message: `${valid.length} questions imported successfully.` });
  } catch (error) { next(error); }
});

router.patch("/:id/questions/:questionId", async (req, res, next) => {
  try {
    const existing = await query(
      "SELECT id FROM questions WHERE id=$1 AND quiz_id=$2",
      [req.params.questionId, req.params.id]
    );
    if (!existing.rows[0]) return res.status(404).json({ message: "Question not found." });

    const sessions = await query(
      "SELECT COUNT(*)::int AS total FROM game_sessions WHERE quiz_id=$1",
      [req.params.id]
    );
    if (sessions.rows[0].total > 0) {
      return res.status(409).json({ message: "This quiz has game history. Questions cannot be edited because previous reports must remain accurate." });
    }

    const body = req.body;
    const questionText = String(body.question_text || "").trim();
    const options = ["A", "B", "C", "D"].map((key) => String(body[`option_${key.toLowerCase()}`] || "").trim());
    const correct = String(body.correct_option || "").toUpperCase();
    const timeLimit = Number(body.time_limit);
    const points = Number(body.points);
    if (!questionText || options.some((option) => !option) || !["A", "B", "C", "D"].includes(correct)) {
      return res.status(400).json({ message: "Enter the question, all four options and the correct option." });
    }
    if (!Number.isInteger(timeLimit) || timeLimit < 5 || timeLimit > 60) {
      return res.status(400).json({ message: "Time limit must be between 5 and 60 seconds." });
    }
    if (!Number.isInteger(points) || points < 100 || points > 5000) {
      return res.status(400).json({ message: "Points must be between 100 and 5,000." });
    }

    const updated = await query(
      `UPDATE questions SET question_text=$1,option_a=$2,option_b=$3,option_c=$4,option_d=$5,
       correct_option=$6,time_limit=$7,points=$8 WHERE id=$9 AND quiz_id=$10 RETURNING *`,
      [questionText, ...options, correct, timeLimit, points, req.params.questionId, req.params.id]
    );
    await query("UPDATE quizzes SET updated_at=NOW() WHERE id=$1", [req.params.id]);
    res.json({ question: updated.rows[0] });
  } catch (error) { next(error); }
});

router.delete("/:id/questions/:questionId", async (req, res, next) => {
  try {
    const existing = await query("SELECT id FROM questions WHERE id=$1 AND quiz_id=$2", [req.params.questionId, req.params.id]);
    if (!existing.rows[0]) return res.status(404).json({ message: "Question not found." });
    const sessions = await query("SELECT COUNT(*)::int AS total FROM game_sessions WHERE quiz_id=$1", [req.params.id]);
    if (sessions.rows[0].total > 0) {
      return res.status(409).json({ message: "This quiz has game history. Questions cannot be deleted because previous answers must remain available." });
    }
    await query("DELETE FROM questions WHERE id=$1 AND quiz_id=$2", [req.params.questionId, req.params.id]);
    await query("UPDATE quizzes SET updated_at=NOW() WHERE id=$1", [req.params.id]);
    res.json({ message: "Question deleted." });
  } catch (error) { next(error); }
});

export default router;

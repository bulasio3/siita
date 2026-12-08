import { Router } from "express";
import multer from "multer";
import XLSX from "xlsx";
import { query, pool } from "../db.js";
import { requireAdmin } from "../middleware/auth.js";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });
const imageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 }, fileFilter: (_req, file, done) => done(null, /^image\/(jpeg|png|webp|gif)$/.test(file.mimetype)) });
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

router.get("/media/:mediaId", async (req, res, next) => {
  try {
    const result = await query("SELECT mime_type,data FROM question_media WHERE id=$1", [req.params.mediaId]);
    if (!result.rows[0]) return res.status(404).json({ message: "Image not found." });
    res.set("Content-Type", result.rows[0].mime_type);
    res.set("Cache-Control", "public, max-age=31536000, immutable");
    res.send(result.rows[0].data);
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

router.get("/question-bank", async (req, res, next) => {
  try {
    const category = String(req.query.category || "").trim();
    const difficulty = String(req.query.difficulty || "").trim();
    const questionType = String(req.query.type || "").trim();
    const search = String(req.query.search || "").trim();
    const result = await query(
      `SELECT id, category, difficulty, question_type, question_data, created_at
       FROM question_bank
       WHERE ($1='' OR category=$1)
         AND ($2='' OR difficulty=$2)
         AND ($3='' OR question_type=$3)
         AND ($4='' OR question_data->>'question_text' ILIKE '%' || $4 || '%')
       ORDER BY created_at DESC
       LIMIT 250`,
      [category, difficulty, questionType, search]
    );
    const categories = await query("SELECT DISTINCT category FROM question_bank ORDER BY category");
    res.json({ questions: result.rows, categories: categories.rows.map((row) => row.category) });
  } catch (error) { next(error); }
});

router.patch("/question-bank/:bankId", async (req, res, next) => {
  try {
    const category = String(req.body.category || "").trim();
    if (!category || category.length > 80) return res.status(400).json({ message: "Category must be between 1 and 80 characters." });
    const result = await query("UPDATE question_bank SET category=$1 WHERE id=$2 RETURNING id,category,difficulty,question_type,question_data,created_at", [category, req.params.bankId]);
    if (!result.rows[0]) return res.status(404).json({ message: "Question bank item not found." });
    res.json({ question: result.rows[0], message: "Question category updated." });
  } catch (error) { next(error); }
});

router.delete("/question-bank/:bankId", async (req, res, next) => {
  try {
    const result = await query("DELETE FROM question_bank WHERE id=$1 RETURNING id", [req.params.bankId]);
    if (!result.rows[0]) return res.status(404).json({ message: "Question bank item not found." });
    res.json({ message: "Question removed from your bank." });
  } catch (error) { next(error); }
});

router.post("/question-bank", async (req, res, next) => {
  try {
    const sourceId = Number(req.body.question_id);
    const category = String(req.body.category || "General").trim();
    if (!Number.isInteger(sourceId) || sourceId < 1) return res.status(400).json({ message: "Choose a valid question to save." });
    if (!category || category.length > 80) return res.status(400).json({ message: "Category must be between 1 and 80 characters." });
    const source = await query("SELECT * FROM questions WHERE id=$1", [sourceId]);
    if (!source.rows[0]) return res.status(404).json({ message: "Question not found." });
    const question = source.rows[0];
    const saved = await query(
      `INSERT INTO question_bank (category,difficulty,question_type,question_data,source_question_id)
       VALUES ($1,$2,$3,$4::jsonb,$5) RETURNING id,category,difficulty,question_type`,
      [category, question.difficulty || "medium", question.question_type || "multiple_choice", JSON.stringify(question), sourceId]
    );
    res.status(201).json({ question: saved.rows[0], message: "Question saved to your question bank." });
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ message: "This question is already in your question bank." });
    next(error);
  }
});

router.get("/:id", async (req, res, next) => {
  try {
    const quizResult = await query("SELECT * FROM quizzes WHERE id = $1", [req.params.id]);
    if (!quizResult.rows[0]) return res.status(404).json({ message: "Quiz not found." });
    const questions = await query(
      "SELECT * FROM questions WHERE quiz_id = $1 ORDER BY position, id",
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

const questionTypes = new Set(["multiple_choice", "image_choice", "slider", "pin", "true_false", "short_answer"]);
function prepareQuestion(body, { defaultTime = 15 } = {}) {
  const questionText = String(body.question_text || "").trim();
  const questionType = String(body.question_type || "multiple_choice");
  const timeLimit = Number(body.time_limit || defaultTime);
  const points = Number(body.points || 1000);
  const imageUrl = String(body.image_url || "").trim() || null;
  const options = ["A", "B", "C", "D"].map((key) => String(body[`option_${key.toLowerCase()}`] || "").trim());
  const correct = String(body.correct_option || "").toUpperCase() || null;
  const difficulty = String(body.difficulty || "medium").toLowerCase();
  const explanation = String(body.explanation || "").trim();
  const acceptedAnswers = (Array.isArray(body.accepted_answers) ? body.accepted_answers : String(body.accepted_answers || "").split(","))
    .map((v) => String(v).trim()).filter(Boolean).slice(0, 10);
  const numeric = (value) => value !== "" && value !== null && value !== undefined && Number.isFinite(Number(value));
  if (!questionText) return { error: "Enter the question text." };
  if (!questionTypes.has(questionType)) return { error: "Choose a supported question type." };
  if (!["easy", "medium", "hard"].includes(difficulty)) return { error: "Choose an easy, medium or hard difficulty." };
  if (!Number.isInteger(timeLimit) || timeLimit < 5 || timeLimit > 60) return { error: "Time limit must be between 5 and 60 seconds." };
  if (!Number.isInteger(points) || points < 100 || points > 5000) return { error: "Points must be between 100 and 5,000." };
  if (explanation.length > 1000) return { error: "Explanation must be 1,000 characters or fewer." };
  if (["image_choice", "pin"].includes(questionType)) {
    try { const url = new URL(imageUrl); if (!["http:", "https:"].includes(url.protocol)) throw new Error(); }
    catch { return { error: "Add a valid image URL or upload an image first." }; }
  }
  if (["multiple_choice", "image_choice"].includes(questionType) &&
      (options.some((option) => !option) || !["A", "B", "C", "D"].includes(correct))) {
    return { error: "Enter all four options and choose the correct option." };
  }
  if (questionType === "true_false" && !["T", "F"].includes(correct)) return { error: "Choose True or False as the correct answer." };
  if (questionType === "short_answer" && (!acceptedAnswers.length || acceptedAnswers.some((v) => v.length > 160))) {
    return { error: "Add at least one accepted answer (up to 160 characters each), separated by commas." };
  }
  let sliderMin = null, sliderMax = null, correctValue = null, pinX = null, pinY = null;
  if (questionType === "slider") {
    if (![body.slider_min, body.slider_max, body.correct_value].every(numeric)) return { error: "Enter the slider minimum, maximum and correct value." };
    sliderMin = Number(body.slider_min); sliderMax = Number(body.slider_max); correctValue = Number(body.correct_value);
    if (!(sliderMax > sliderMin) || correctValue < sliderMin || correctValue > sliderMax) return { error: "The correct value must be between the slider minimum and maximum." };
  }
  if (questionType === "pin") {
    if (![body.pin_x, body.pin_y].every(numeric)) return { error: "Set the correct pin position on the image." };
    pinX = Number(body.pin_x); pinY = Number(body.pin_y);
    if (pinX < 0 || pinX > 100 || pinY < 0 || pinY > 100) return { error: "Pin coordinates must be between 0 and 100." };
  }
  return { value: {
    questionText, questionType,
    optionA: options[0] || null, optionB: options[1] || null, optionC: options[2] || null, optionD: options[3] || null,
    correctOption: ["multiple_choice", "image_choice", "true_false"].includes(questionType) ? correct : null,
    timeLimit, points, imageUrl, sliderMin, sliderMax, correctValue, pinX, pinY,
    difficulty, explanation, acceptedAnswers
  }};
}
router.post("/:id/media", (req, res, next) => imageUpload.single("image")(req, res, async (error) => {
  if (error) return res.status(400).json({ message: error.code === "LIMIT_FILE_SIZE" ? "Images must be 5 MB or smaller." : "Choose a JPG, PNG, WEBP or GIF image." });
  if (!req.file) return res.status(400).json({ message: "Choose an image to upload." });
  try {
    const result = await query("INSERT INTO question_media (mime_type,data) VALUES ($1,$2) RETURNING id", [req.file.mimetype, req.file.buffer]);
    res.status(201).json({ image_url: `/api/quizzes/media/${result.rows[0].id}` });
  } catch (uploadError) { next(uploadError); }
}));

router.post("/:id/questions/reorder", async (req, res, next) => {
  try {
    const ids = Array.isArray(req.body.question_ids) ? req.body.question_ids.map(String) : [];
    const current = await query("SELECT id FROM questions WHERE quiz_id=$1 ORDER BY position,id", [req.params.id]);
    const expected = current.rows.map((r) => String(r.id));
    if (ids.length !== expected.length || new Set(ids).size !== ids.length || ids.some((id) => !expected.includes(id))) return res.status(400).json({ message: "The question order is invalid." });
    const client = await pool.connect();
    try { await client.query("BEGIN"); for (let i=0;i<ids.length;i++) await client.query("UPDATE questions SET position=$1 WHERE id=$2 AND quiz_id=$3", [i+1,ids[i],req.params.id]); await client.query("COMMIT"); }
    catch (e) { await client.query("ROLLBACK"); throw e; } finally { client.release(); }
    res.json({ message: "Question order saved." });
  } catch (error) { next(error); }
});

router.post("/:id/questions", async (req, res, next) => {
  try {
    const quiz = await query("SELECT id FROM quizzes WHERE id=$1", [req.params.id]);
    if (!quiz.rows[0]) return res.status(404).json({ message: "Quiz not found." });
    const prepared = prepareQuestion(req.body);
    if (prepared.error) return res.status(400).json({ message: prepared.error });
    const q = prepared.value;
    const positionResult = await query("SELECT COALESCE(MAX(position), 0) + 1 AS next_position FROM questions WHERE quiz_id=$1", [req.params.id]);
    const result = await query(
      `INSERT INTO questions
       (quiz_id,question_text,option_a,option_b,option_c,option_d,correct_option,time_limit,points,position,question_type,image_url,slider_min,slider_max,correct_value,pin_x,pin_y,difficulty,explanation,accepted_answers)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING *`,
      [req.params.id,q.questionText,q.optionA,q.optionB,q.optionC,q.optionD,q.correctOption,q.timeLimit,q.points,positionResult.rows[0].next_position,q.questionType,q.imageUrl,q.sliderMin,q.sliderMax,q.correctValue,q.pinX,q.pinY,q.difficulty,q.explanation,JSON.stringify(q.acceptedAnswers)]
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
    const valid = prepared.map((row) => {
      const question = {
        question_text: row.question_text || row.question,
        question_type: row.question_type || "multiple_choice",
        option_a: row.option_a || row.a, option_b: row.option_b || row.b,
        option_c: row.option_c || row.c, option_d: row.option_d || row.d,
        correct_option: row.correct_option || row.correct_answer,
        image_url: row.image_url, slider_min: row.slider_min, slider_max: row.slider_max,
        correct_value: row.correct_value, pin_x: row.pin_x, pin_y: row.pin_y,
        accepted_answers: row.accepted_answers,
        time_limit: row.time_limit || 15, points: row.points || 1000,
        difficulty: row.difficulty || "medium", explanation: row.explanation || ""
      };
      const result = prepareQuestion(question, { defaultTime: 15 });
      return result.error ? null : { row, question: result.value };
    }).filter(Boolean);
    if (!valid.length) return res.status(400).json({ message: "No valid questions found. Use the documented column names." });
    if (req.query.preview === "true") {
      return res.json({
        valid_count: valid.length,
        skipped_count: rows.length - valid.length,
        preview: valid.slice(0, 8).map(({ row, question }) => ({
          question_text: question.questionText,
          question_type: question.questionType,
          option_a: question.optionA, option_b: question.optionB,
          option_c: question.optionC, option_d: question.optionD,
          correct_option: question.correctOption,
          image_url: question.imageUrl, slider_min: question.sliderMin,
          slider_max: question.sliderMax, correct_value: question.correctValue,
          accepted_answers: question.acceptedAnswers
        }))
      });
    }
    const positionResult = await query("SELECT COALESCE(MAX(position),0) AS max_position FROM questions WHERE quiz_id=$1", [req.params.id]);
    let position = Number(positionResult.rows[0].max_position);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const item of valid) {
        position += 1;
        const q = item.question;
        await client.query(
          `INSERT INTO questions
           (quiz_id,question_text,option_a,option_b,option_c,option_d,correct_option,time_limit,points,position,
            question_type,image_url,slider_min,slider_max,correct_value,pin_x,pin_y,difficulty,explanation,accepted_answers)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
          [req.params.id,q.questionText,q.optionA,q.optionB,q.optionC,q.optionD,q.correctOption,
           q.timeLimit,q.points,position,q.questionType,q.imageUrl,q.sliderMin,q.sliderMax,q.correctValue,
           q.pinX,q.pinY,q.difficulty,q.explanation,JSON.stringify(q.acceptedAnswers)]
        );
      }
      await client.query("UPDATE quizzes SET updated_at=NOW() WHERE id=$1", [req.params.id]);
      await client.query("COMMIT");
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
    res.status(201).json({ imported: valid.length, skipped: rows.length - valid.length, message: `${valid.length} questions imported successfully.` });
  } catch (error) { next(error); }
});

router.post("/:id/questions/from-bank/bulk", async (req, res, next) => {
  const client = await pool.connect();
  try {
    const ids = Array.isArray(req.body.bank_ids) ? req.body.bank_ids.map(Number) : [];
    if (!ids.length || ids.length > 100 || ids.some((id) => !Number.isInteger(id) || id < 1) || new Set(ids).size !== ids.length) {
      return res.status(400).json({ message: "Select between 1 and 100 unique bank questions." });
    }
    const quiz = await client.query("SELECT id FROM quizzes WHERE id=$1", [req.params.id]);
    if (!quiz.rows[0]) return res.status(404).json({ message: "Quiz not found." });
    const bank = await client.query("SELECT id,question_data FROM question_bank WHERE id=ANY($1::bigint[])", [ids]);
    const byId = new Map(bank.rows.map((row) => [Number(row.id), row]));
    if (ids.some((id) => !byId.has(id))) return res.status(404).json({ message: "One or more selected bank questions no longer exist. Refresh the bank and try again." });
    const position = await client.query("SELECT COALESCE(MAX(position),0) AS max_position FROM questions WHERE quiz_id=$1", [req.params.id]);
    let nextPosition = Number(position.rows[0].max_position) + 1;
    const inserted = [];
    await client.query("BEGIN");
    for (const id of ids) {
      const source = byId.get(id).question_data;
      const prepared = prepareQuestion({
        question_text: source.question_text, question_type: source.question_type,
        option_a: source.option_a, option_b: source.option_b, option_c: source.option_c, option_d: source.option_d,
        correct_option: source.correct_option, time_limit: source.time_limit, points: source.points,
        image_url: source.image_url, slider_min: source.slider_min, slider_max: source.slider_max,
        correct_value: source.correct_value, pin_x: source.pin_x, pin_y: source.pin_y,
        difficulty: source.difficulty, explanation: source.explanation, accepted_answers: source.accepted_answers
      });
      if (prepared.error) throw new Error(`A saved question is no longer valid: ${prepared.error}`);
      const q = prepared.value;
      const result = await client.query(
        `INSERT INTO questions
         (quiz_id,question_text,option_a,option_b,option_c,option_d,correct_option,time_limit,points,position,
          question_type,image_url,slider_min,slider_max,correct_value,pin_x,pin_y,difficulty,explanation,accepted_answers)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING *`,
        [req.params.id,q.questionText,q.optionA,q.optionB,q.optionC,q.optionD,q.correctOption,q.timeLimit,q.points,
         nextPosition++,q.questionType,q.imageUrl,q.sliderMin,q.sliderMax,q.correctValue,q.pinX,q.pinY,q.difficulty,
         q.explanation,JSON.stringify(q.acceptedAnswers)]
      );
      inserted.push(result.rows[0]);
    }
    await client.query("UPDATE quizzes SET updated_at=NOW() WHERE id=$1", [req.params.id]);
    await client.query("COMMIT");
    res.status(201).json({ questions: inserted, message: `${inserted.length} questions added to this quiz.` });
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    next(error);
  } finally { client.release(); }
});

router.post("/:id/questions/from-bank/:bankId", async (req, res, next) => {
  try {
    const quiz = await query("SELECT id FROM quizzes WHERE id=$1", [req.params.id]);
    if (!quiz.rows[0]) return res.status(404).json({ message: "Quiz not found." });
    const bank = await query("SELECT question_data FROM question_bank WHERE id=$1", [req.params.bankId]);
    if (!bank.rows[0]) return res.status(404).json({ message: "Question bank item not found." });
    const source = bank.rows[0].question_data;
    const prepared = prepareQuestion({
      question_text: source.question_text,
      question_type: source.question_type,
      option_a: source.option_a, option_b: source.option_b, option_c: source.option_c, option_d: source.option_d,
      correct_option: source.correct_option, time_limit: source.time_limit, points: source.points,
      image_url: source.image_url, slider_min: source.slider_min, slider_max: source.slider_max,
      correct_value: source.correct_value, pin_x: source.pin_x, pin_y: source.pin_y,
      difficulty: source.difficulty, explanation: source.explanation, accepted_answers: source.accepted_answers
    });
    if (prepared.error) return res.status(400).json({ message: prepared.error });
    const q = prepared.value;
    const position = await query("SELECT COALESCE(MAX(position),0)+1 AS next_position FROM questions WHERE quiz_id=$1", [req.params.id]);
    const result = await query(
      `INSERT INTO questions
       (quiz_id,question_text,option_a,option_b,option_c,option_d,correct_option,time_limit,points,position,
        question_type,image_url,slider_min,slider_max,correct_value,pin_x,pin_y,difficulty,explanation,accepted_answers)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING *`,
      [req.params.id,q.questionText,q.optionA,q.optionB,q.optionC,q.optionD,q.correctOption,q.timeLimit,q.points,
       position.rows[0].next_position,q.questionType,q.imageUrl,q.sliderMin,q.sliderMax,q.correctValue,q.pinX,q.pinY,
       q.difficulty,q.explanation,JSON.stringify(q.acceptedAnswers)]
    );
    await query("UPDATE quizzes SET updated_at=NOW() WHERE id=$1", [req.params.id]);
    res.status(201).json({ question: result.rows[0], message: "Question added from your bank." });
  } catch (error) { next(error); }
});

router.patch("/:id/questions/:questionId", async (req, res, next) => {
  try {
    const existing = await query("SELECT id FROM questions WHERE id=$1 AND quiz_id=$2", [req.params.questionId, req.params.id]);
    if (!existing.rows[0]) return res.status(404).json({ message: "Question not found." });
    const prepared = prepareQuestion(req.body, { defaultTime: 15 });
    if (prepared.error) return res.status(400).json({ message: prepared.error });
    const q = prepared.value;
    const updated = await query(
      `UPDATE questions SET question_text=$1,option_a=$2,option_b=$3,option_c=$4,option_d=$5,correct_option=$6,
       time_limit=$7,points=$8,question_type=$9,image_url=$10,slider_min=$11,slider_max=$12,correct_value=$13,pin_x=$14,pin_y=$15,difficulty=$16,explanation=$17,accepted_answers=$18
       WHERE id=$19 AND quiz_id=$20 RETURNING *`,
      [q.questionText,q.optionA,q.optionB,q.optionC,q.optionD,q.correctOption,q.timeLimit,q.points,q.questionType,q.imageUrl,q.sliderMin,q.sliderMax,q.correctValue,q.pinX,q.pinY,q.difficulty,q.explanation,JSON.stringify(q.acceptedAnswers),req.params.questionId,req.params.id]
    );
    await query("UPDATE quizzes SET updated_at=NOW() WHERE id=$1", [req.params.id]);
    res.json({ question: updated.rows[0] });
  } catch (error) { next(error); }
});

router.delete("/:id/questions/:questionId", async (req, res, next) => {
  try {
    const existing = await query("SELECT id FROM questions WHERE id=$1 AND quiz_id=$2", [req.params.questionId, req.params.id]);
    if (!existing.rows[0]) return res.status(404).json({ message: "Question not found." });
    const used = await query("SELECT COUNT(*)::int AS total FROM answers WHERE question_id=$1", [req.params.questionId]);
    if (Number(used.rows[0].total) > 0) return res.status(409).json({ message: "This question has recorded answers. It can be edited, but cannot be deleted so answer history remains intact." });
    await query("DELETE FROM questions WHERE id=$1 AND quiz_id=$2", [req.params.questionId, req.params.id]);
    await query("UPDATE quizzes SET updated_at=NOW() WHERE id=$1", [req.params.id]);
    res.json({ message: "Question deleted." });
  } catch (error) { next(error); }
});

export default router;

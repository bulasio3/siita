import pg from "pg";
import bcrypt from "bcryptjs";

const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  ssl: process.env.DATABASE_URL?.includes("render.com") || process.env.PGSSL === "true"
    ? { rejectUnauthorized: false }
    : undefined
});

pool.on("error", (error) => {
  console.error("Unexpected PostgreSQL pool error:", error);
});

export async function query(text, params = []) {
  return pool.query(text, params);
}

export async function initialiseDatabase() {
  if (!process.env.DATABASE_URL) {
    console.warn("DATABASE_URL is not set. Database-backed routes will be unavailable until PostgreSQL is configured.");
    return;
  }

  await query(`
    CREATE TABLE IF NOT EXISTS admins (
      id BIGSERIAL PRIMARY KEY,
      email VARCHAR(255) UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS quizzes (
      id BIGSERIAL PRIMARY KEY,
      title VARCHAR(180) NOT NULL,
      description TEXT DEFAULT '',
      category VARCHAR(80) DEFAULT 'General',
      is_published BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS questions (
      id BIGSERIAL PRIMARY KEY,
      quiz_id BIGINT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
      question_text TEXT NOT NULL,
      option_a TEXT NOT NULL,
      option_b TEXT NOT NULL,
      option_c TEXT NOT NULL,
      option_d TEXT NOT NULL,
      correct_option CHAR(1) NOT NULL CHECK (correct_option IN ('A','B','C','D')),
      time_limit INTEGER NOT NULL DEFAULT 15 CHECK (time_limit BETWEEN 5 AND 60),
      points INTEGER NOT NULL DEFAULT 1000 CHECK (points BETWEEN 100 AND 5000),
      position INTEGER NOT NULL DEFAULT 1,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS game_sessions (
      id BIGSERIAL PRIMARY KEY,
      pin CHAR(6) UNIQUE NOT NULL,
      quiz_id BIGINT NOT NULL REFERENCES quizzes(id),
      host_socket_id TEXT,
      host_reconnect_token_hash TEXT,
      status VARCHAR(20) NOT NULL DEFAULT 'lobby',
      current_question INTEGER NOT NULL DEFAULT 0,
      question_started_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      ended_at TIMESTAMPTZ
    );

    CREATE TABLE IF NOT EXISTS game_players (
      id BIGSERIAL PRIMARY KEY,
      session_id BIGINT NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
      nickname VARCHAR(24) NOT NULL,
      socket_id TEXT,
      score INTEGER NOT NULL DEFAULT 0,
      joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(session_id, nickname)
    );

    CREATE TABLE IF NOT EXISTS answers (
      id BIGSERIAL PRIMARY KEY,
      session_id BIGINT NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
      player_id BIGINT NOT NULL REFERENCES game_players(id) ON DELETE CASCADE,
      question_id BIGINT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
      selected_option CHAR(1),
      is_correct BOOLEAN NOT NULL DEFAULT FALSE,
      response_time_ms INTEGER,
      points_awarded INTEGER NOT NULL DEFAULT 0,
      answered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE(player_id, question_id)
    );

    ALTER TABLE questions ALTER COLUMN option_a DROP NOT NULL;
    ALTER TABLE questions ALTER COLUMN option_b DROP NOT NULL;
    ALTER TABLE questions ALTER COLUMN option_c DROP NOT NULL;
    ALTER TABLE questions ALTER COLUMN option_d DROP NOT NULL;
    ALTER TABLE questions ALTER COLUMN correct_option DROP NOT NULL;
    ALTER TABLE questions ADD COLUMN IF NOT EXISTS question_type VARCHAR(24) NOT NULL DEFAULT 'multiple_choice';
    ALTER TABLE questions ADD COLUMN IF NOT EXISTS image_url TEXT;
    ALTER TABLE questions ADD COLUMN IF NOT EXISTS slider_min NUMERIC;
    ALTER TABLE questions ADD COLUMN IF NOT EXISTS slider_max NUMERIC;
    ALTER TABLE questions ADD COLUMN IF NOT EXISTS correct_value NUMERIC;
    ALTER TABLE questions ADD COLUMN IF NOT EXISTS pin_x NUMERIC;
    ALTER TABLE questions ADD COLUMN IF NOT EXISTS pin_y NUMERIC;
    ALTER TABLE questions ADD COLUMN IF NOT EXISTS difficulty VARCHAR(12) NOT NULL DEFAULT 'medium';
    ALTER TABLE questions ADD COLUMN IF NOT EXISTS explanation TEXT NOT NULL DEFAULT '';
    ALTER TABLE questions ADD COLUMN IF NOT EXISTS accepted_answers JSONB NOT NULL DEFAULT '[]'::jsonb;
    ALTER TABLE questions DROP CONSTRAINT IF EXISTS questions_correct_option_check;
    ALTER TABLE questions ADD CONSTRAINT questions_correct_option_check CHECK (correct_option IS NULL OR correct_option IN ('A','B','C','D','T','F'));
    ALTER TABLE game_sessions ADD COLUMN IF NOT EXISTS question_snapshot JSONB;
    ALTER TABLE game_players ADD COLUMN IF NOT EXISTS current_streak INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE game_players ADD COLUMN IF NOT EXISTS best_streak INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE game_players ADD COLUMN IF NOT EXISTS correct_answers INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE game_players ADD COLUMN IF NOT EXISTS total_answers INTEGER NOT NULL DEFAULT 0;
    CREATE TABLE IF NOT EXISTS question_bank (
      id BIGSERIAL PRIMARY KEY,
      category VARCHAR(80) NOT NULL DEFAULT 'General',
      difficulty VARCHAR(12) NOT NULL DEFAULT 'medium',
      question_type VARCHAR(24) NOT NULL,
      question_data JSONB NOT NULL,
      source_question_id BIGINT REFERENCES questions(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_question_bank_filters
      ON question_bank(category, difficulty, question_type);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_question_bank_source
      ON question_bank(source_question_id) WHERE source_question_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS question_media (
      id BIGSERIAL PRIMARY KEY,
      mime_type VARCHAR(80) NOT NULL,
      data BYTEA NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    UPDATE game_sessions s SET question_snapshot = COALESCE(
      (SELECT jsonb_agg(to_jsonb(q) ORDER BY q.position, q.id) FROM questions q WHERE q.quiz_id=s.quiz_id),
      '[]'::jsonb
    ) WHERE s.question_snapshot IS NULL;
    UPDATE game_players p SET
      total_answers = stats.total_answers,
      correct_answers = stats.correct_answers
    FROM (
      SELECT player_id, COUNT(*)::int AS total_answers,
        COUNT(*) FILTER (WHERE is_correct)::int AS correct_answers
      FROM answers GROUP BY player_id
    ) stats
    WHERE p.id=stats.player_id AND p.total_answers=0;
    WITH numbered_answers AS (
      SELECT player_id,is_correct,
        ROW_NUMBER() OVER (PARTITION BY player_id ORDER BY answered_at,id) AS seq,
        ROW_NUMBER() OVER (PARTITION BY player_id,is_correct ORDER BY answered_at,id) AS same_result_seq
      FROM answers
    ), streak_groups AS (
      SELECT player_id, seq-same_result_seq AS grp FROM numbered_answers WHERE is_correct=TRUE
    ), streak_lengths AS (
      SELECT player_id, COUNT(*)::int AS streak FROM streak_groups GROUP BY player_id,grp
    ), best_streaks AS (
      SELECT player_id, MAX(streak)::int AS best_streak FROM streak_lengths GROUP BY player_id
    )
    UPDATE game_players p SET best_streak=COALESCE(b.best_streak,0)
    FROM (SELECT p2.id, COALESCE(MAX(s.best_streak),0) AS best_streak
          FROM game_players p2 LEFT JOIN best_streaks s ON s.player_id=p2.id GROUP BY p2.id) b
    WHERE p.id=b.id AND p.best_streak=0;
    ALTER TABLE answers ALTER COLUMN selected_option TYPE TEXT;
    ALTER TABLE answers ADD COLUMN IF NOT EXISTS response_data JSONB;
        CREATE INDEX IF NOT EXISTS idx_questions_quiz_position ON questions(quiz_id, position);
    CREATE INDEX IF NOT EXISTS idx_sessions_pin ON game_sessions(pin);
    CREATE INDEX IF NOT EXISTS idx_players_session ON game_players(session_id);
    CREATE INDEX IF NOT EXISTS idx_answers_session ON answers(session_id);
    ALTER TABLE game_players ADD COLUMN IF NOT EXISTS reconnect_token_hash TEXT;
    ALTER TABLE game_players ADD COLUMN IF NOT EXISTS avatar_id VARCHAR(24) NOT NULL DEFAULT 'fox';
    ALTER TABLE game_players ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ;
    ALTER TABLE game_sessions ADD COLUMN IF NOT EXISTS host_reconnect_token_hash TEXT;
    ALTER TABLE game_sessions ADD COLUMN IF NOT EXISTS question_started_at TIMESTAMPTZ;
    ALTER TABLE game_sessions ADD COLUMN IF NOT EXISTS current_question INTEGER NOT NULL DEFAULT 0;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_game_players_reconnect_token
      ON game_players(reconnect_token_hash) WHERE reconnect_token_hash IS NOT NULL;
  `);

  if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
    const passwordHash = await bcrypt.hash(process.env.ADMIN_PASSWORD, 12);
    await query(
      `INSERT INTO admins (email, password_hash) VALUES ($1, $2)
       ON CONFLICT (email) DO NOTHING`,
      [process.env.ADMIN_EMAIL.toLowerCase(), passwordHash]
    );
  }
}

import { createHash, randomBytes, randomInt } from "node:crypto";
import { query, pool } from "../db.js";
import { scoreQuestionAnswer } from "../game/question-scoring.js";

const rooms = new Map();
const makePin = () => String(randomInt(100000, 1000000));
const makeReconnectToken = () => randomBytes(32).toString("hex");
const hashReconnectToken = (token) => createHash("sha256").update(token).digest("hex");
const PLAYER_AVATAR_IDS = ["fox","tiger","panda","frog","robot","cat","monkey","alien","unicorn","lion","koala","chick"];
const assignPlayerAvatar = (room) => {
  const used = new Set([...room.players.values()].map((player) => player.avatarId).filter(Boolean));
  const available = PLAYER_AVATAR_IDS.filter((id) => !used.has(id));
  const choices = available.length ? available : PLAYER_AVATAR_IDS;
  return choices[randomInt(0, choices.length)];
};

function publicPlayers(room) {
  return [...room.players.values()]
    .filter((player) => !player.removed)
    .map(({ id, nickname, avatarId, score, connected, currentStreak, bestStreak, correctAnswers, totalAnswers }) => ({ id, nickname, avatar_id: avatarId || "fox", score, connected: connected !== false, current_streak: currentStreak || 0, best_streak: bestStreak || 0, correct_answers: correctAnswers || 0, total_answers: totalAnswers || 0 }))
    .sort((a, b) => b.score - a.score);
}

function sendLobby(io, pin, room) {
  io.to(pin).emit("lobby-updated", { pin, players: publicPlayers(room), accepting_players: room.acceptingPlayers !== false });
}

function sendHostState(socket, room) {
  if (room.phase === "lobby") {
    socket.emit("lobby-updated", { pin: room.pin, players: publicPlayers(room), accepting_players: room.acceptingPlayers !== false });
  } else if (room.phase === "question") {
    const question = room.questions[room.currentIndex];
    socket.emit("question-started", {
      ...publicQuestion(question, room.currentIndex, room.questions.length),
      ends_at: room.questionEndsAt || room.questionStartedAt + question.time_limit * 1000
    });
    socket.emit("answer-progress", { answered_count: room.answers.size, player_count: room.players.size });
    if (room.paused) socket.emit("game-paused", { paused: true, remaining_ms: room.pauseRemainingMs || 0 });
  } else if (room.phase === "results") {
    const question = room.questions[room.currentIndex];
    socket.emit("question-results", {
      ...questionReveal(question),
      correct_count: [...room.answers.values()].filter((answer) => answer.isCorrect).length,
      player_count: room.players.size,
      leaderboard: publicPlayers(room)
    });
  } else if (room.phase === "podium") {
    socket.emit("game-finished", { leaderboard: publicPlayers(room) });
  }
}

function questionReveal(question) {
  return { question_type: question.question_type || "multiple_choice", explanation: question.explanation || "", difficulty: question.difficulty || "medium", accepted_answers: question.accepted_answers || [], correct_option: question.correct_option, correct_value: question.correct_value === null ? null : Number(question.correct_value), pin_x: question.pin_x === null ? null : Number(question.pin_x), pin_y: question.pin_y === null ? null : Number(question.pin_y), image_url: question.image_url || null };
}
function publicQuestion(question, index, total) {
  return {
    id: question.id, question_text: question.question_text, question_type: question.question_type || "multiple_choice", difficulty: question.difficulty || "medium",
    image_url: question.image_url || null,
    options: (question.question_type === "true_false" ? [{ key: "T", text: "True" }, { key: "F", text: "False" }] : ["A", "B", "C", "D"].filter((key) => question["option_" + key.toLowerCase()]).map((key) => ({ key, text: question["option_" + key.toLowerCase()] }))),
    slider_min: question.slider_min === null ? 0 : Number(question.slider_min),
    slider_max: question.slider_max === null ? 100 : Number(question.slider_max),
    time_limit: question.time_limit, points: question.points, question_number: index + 1, total_questions: total
  };
}

async function startQuestion(io, room) {
  const question = room.questions[room.currentIndex];
  if (!question) {
    finishGame(io, room);
    await query("UPDATE game_sessions SET status='finished', ended_at=NOW() WHERE id=$1", [room.id])
      .catch((error) => console.error("Could not close game session:", error));
    return;
  }
  room.phase = "question";
  room.acceptingPlayers = false;
  room.paused = false;
  room.pauseRemainingMs = null;
  room.questionStartedAt = Date.now();
  room.questionEndsAt = room.questionStartedAt + question.time_limit * 1000;
  room.answers.clear();
  try {
    await query(
      "UPDATE game_sessions SET status='active', current_question=$1, question_started_at=$2 WHERE id=$3",
      [room.currentIndex, new Date(room.questionStartedAt).toISOString(), room.id]
    );
  } catch (error) {
    console.error("Could not persist active question state:", error);
    finishGame(io, room);
    await query("UPDATE game_sessions SET status='finished', ended_at=NOW() WHERE id=$1", [room.id]).catch(() => {});
    return;
  }
  const payload = publicQuestion(question, room.currentIndex, room.questions.length);
  io.to(room.pin).emit("question-started", {
    ...payload,
    ends_at: room.questionEndsAt
  });
  io.to(room.pin).emit("answer-progress", { answered_count: 0, player_count: room.players.size });
  clearTimeout(room.timer);
  room.timer = setTimeout(() => revealResults(io, room), Math.max(0, room.questionEndsAt - Date.now()));
}

async function revealResults(io, room) {
  if (room.phase !== "question") return;
  clearTimeout(room.timer);
  // Stop accepting new answers, then let any answer already being saved finish.
  room.phase = "revealing";
  await Promise.all([...room.pendingAnswerWrites]);
  room.phase = "results";
  await query("UPDATE game_sessions SET status='results' WHERE id=$1", [room.id]).catch((error) => console.error("Could not persist question results state:", error));
  const question = room.questions[room.currentIndex];
  for (const [socketId, player] of room.players.entries()) {
    const answer = room.answers.get(socketId);
    if (answer) io.to(socketId).emit("personal-answer-result", { is_correct: answer.isCorrect, base_points: answer.basePoints, streak_bonus: answer.streakBonus, points_awarded: answer.pointsAwarded, current_streak: answer.currentStreak, best_streak: player.bestStreak || 0 });
  }
  const correctCount = [...room.answers.values()].filter((answer) => answer.isCorrect).length;
  io.to(room.pin).emit("question-results", {
    ...questionReveal(question),
    correct_count: correctCount,
    player_count: room.players.size,
    leaderboard: publicPlayers(room)
  });
}

function finishGame(io, room) {
  clearTimeout(room.timer);
  clearTimeout(room.cleanupTimer);
  room.phase = "podium";
  io.to(room.pin).emit("game-finished", { leaderboard: publicPlayers(room) });
  // Keep the finished room briefly so connected players can view the podium,
  // then release it so long-running servers do not accumulate stale rooms.
  room.cleanupTimer = setTimeout(() => {
    io.in(room.pin).socketsLeave(room.pin);
    rooms.delete(room.pin);
  }, 10 * 60 * 1000);
  room.cleanupTimer.unref?.();
}

export function registerGameSockets(io) {
  io.on("connection", (socket) => {
    socket.on("host-create-game", async ({ quizId, showAnswerText = true } = {}, callback = () => {}) => {
      try {
        const quizResult = await query("SELECT id, title FROM quizzes WHERE id=$1 AND is_published=TRUE", [quizId]);
        if (!quizResult.rows[0]) return callback({ ok: false, message: "That quiz is unavailable. Ask the host to publish it first." });
        const questionResult = await query(
          "SELECT * FROM questions WHERE quiz_id=$1 ORDER BY position, id",
          [quizId]
        );
        if (!questionResult.rows.length) return callback({ ok: false, message: "This quiz has no questions yet." });

        let pin;
        let pinReserved = false;
        for (let attempt = 0; attempt < 50; attempt += 1) {
          const candidate = makePin();
          if (rooms.has(candidate)) continue;
          const existing = await query("SELECT 1 FROM game_sessions WHERE pin=$1", [candidate]);
          if (existing.rows.length === 0) {
            pin = candidate;
            pinReserved = true;
            break;
          }
        }
        if (!pinReserved) {
          return callback({ ok: false, message: "Unable to allocate a game PIN right now. Please try again." });
        }
        const hostReconnectToken = makeReconnectToken();
        const hostReconnectTokenHash = hashReconnectToken(hostReconnectToken);
        const session = await query(
          "INSERT INTO game_sessions (pin, quiz_id, host_socket_id, host_reconnect_token_hash, question_snapshot) VALUES ($1,$2,$3,$4,$5::jsonb) RETURNING id",
          [pin, quizId, socket.id, hostReconnectTokenHash, JSON.stringify(questionResult.rows)]
        );
        const room = {
          id: session.rows[0].id, pin, quiz: quizResult.rows[0], questions: questionResult.rows,
          hostId: socket.id, hostReconnectTokenHash, showAnswerText: showAnswerText !== false, players: new Map(), phase: "lobby", currentIndex: 0,
          answers: new Map(), pendingAnswerWrites: new Set(), timer: null, questionStartedAt: null
        };
        rooms.set(pin, room);
        socket.join(pin);
        socket.data.hostPin = pin;
        callback({ ok: true, pin, quiz: room.quiz, players: [], showAnswerText: room.showAnswerText, reconnectToken: hostReconnectToken });
      } catch (error) {
        console.error("host-create-game:", error);
        callback({ ok: false, message: "Unable to create the game right now." });
      }
    });

    socket.on("host-reconnect", async ({ pin: rawPin, reconnectToken } = {}, callback = () => {}) => {
      const pin = String(rawPin || "").trim();
      if (!/^\d{6}$/.test(pin) || typeof reconnectToken !== "string" || reconnectToken.length !== 64) {
        return callback({ ok: false, message: "Your saved host session is invalid." });
      }
      try {
        const saved = await query(
          "SELECT id, host_reconnect_token_hash FROM game_sessions WHERE pin=$1",
          [pin]
        );
        const session = saved.rows[0];
        const room = rooms.get(pin);
        if (!session || !room || session.host_reconnect_token_hash !== hashReconnectToken(reconnectToken)) {
          return callback({ ok: false, message: "This host session could not be restored." });
        }
        // A reconnect token represents one active host socket. Remove any
        // previous socket using it so stale tabs stop receiving room events.
        const previousHostId = room.hostId;
        if (previousHostId && previousHostId !== socket.id) {
          io.sockets.sockets.get(previousHostId)?.leave(pin);
        }
        room.hostId = socket.id;
        socket.data.hostPin = pin;
        socket.join(pin);
        await query("UPDATE game_sessions SET host_socket_id=$1 WHERE id=$2", [socket.id, room.id]);
        callback({ ok: true, pin, quiz: room.quiz, phase: room.phase, showAnswerText: room.showAnswerText, acceptingPlayers: room.acceptingPlayers !== false, paused: room.paused === true });
        if (room.phase === "question") {
          const question = room.questions[room.currentIndex];
          if (!room.paused && Date.now() >= (room.questionEndsAt || room.questionStartedAt + question.time_limit * 1000)) {
            await revealResults(io, room);
            return;
          }
        }
        sendHostState(socket, room);
      } catch (error) {
        console.error("host-reconnect:", error);
        callback({ ok: false, message: "Unable to restore the host session. Please try again." });
      }
    });

    socket.on("player-join-game", async ({ pin: rawPin, nickname: rawName } = {}, callback = () => {}) => {
      const pin = String(rawPin || "").trim();
      const nickname = String(rawName || "").trim().replace(/\s+/g, " ").slice(0, 24);
      const room = rooms.get(pin);
      if (!/^\d{6}$/.test(pin) || !room || room.phase !== "lobby" || room.acceptingPlayers === false) return callback({ ok: false, message: "Game PIN not found or the host has closed joining." });
      if (nickname.length < 2) return callback({ ok: false, message: "Choose a nickname with at least 2 characters." });
      if (room.players.size >= 100) return callback({ ok: false, message: "This room has reached its 100-player limit." });
      if ([...room.players.values()].some((player) => player.nickname.toLowerCase() === nickname.toLowerCase())) {
        return callback({ ok: false, message: "That nickname is already taken in this room." });
      }
      const avatarId = assignPlayerAvatar(room);
      try {
        const reconnectToken = makeReconnectToken();
        const result = await query(
          "INSERT INTO game_players (session_id, nickname, avatar_id, socket_id, reconnect_token_hash) VALUES ($1,$2,$3,$4,$5) RETURNING id",
          [room.id, nickname, avatarId, socket.id, hashReconnectToken(reconnectToken)]
        );
        const player = { id: result.rows[0].id, nickname, avatarId, score: 0, currentStreak: 0, bestStreak: 0, correctAnswers: 0, totalAnswers: 0, socketId: socket.id, connected: true, reconnectTokenHash: hashReconnectToken(reconnectToken) };
        room.players.set(socket.id, player);
        socket.join(pin);
        socket.data.playerPin = pin;
        socket.data.playerId = player.id;
        callback({ ok: true, pin, nickname, avatarId, quizTitle: room.quiz.title, reconnectToken });
        sendLobby(io, pin, room);
      } catch (error) {
        console.error("player-join-game:", error);
        callback({ ok: false, message: "Unable to join this game right now. Please try again." });
      }
    });

    socket.on("player-reconnect", async ({ pin: rawPin, reconnectToken } = {}, callback = () => {}) => {
      const pin = String(rawPin || "").trim();
      if (!/^\d{6}$/.test(pin) || typeof reconnectToken !== "string" || reconnectToken.length !== 64) {
        return callback({ ok: false, message: "Your saved game session is invalid. Please join again." });
      }
      const room = rooms.get(pin);
      if (!room || room.phase === "closed") return callback({ ok: false, message: "This game is no longer available to reconnect." });
      try {
        // Let an in-flight answer finish before moving its socket-keyed answer state.
        await Promise.all([...(room.pendingAnswerWrites || [])]);
        const saved = await query(
          "SELECT id, nickname, avatar_id, score, current_streak, best_streak, correct_answers, total_answers, removed_at FROM game_players WHERE session_id=$1 AND reconnect_token_hash=$2",
          [room.id, hashReconnectToken(reconnectToken)]
        );
        const row = saved.rows[0];
        if (!row || row.removed_at) return callback({ ok: false, message: row?.removed_at ? "The host removed you from this game." : "Your reconnect session was not recognised." });
        const entry = [...room.players.entries()].find(([, player]) => String(player.id) === String(row.id));
        if (!entry) return callback({ ok: false, message: "This player session is no longer active." });
        const [oldSocketId, player] = entry;
        // Reconnect tokens are single-session: evict the previous socket from
        // the room so an old tab cannot keep receiving live game broadcasts.
        if (oldSocketId !== socket.id) {
          io.sockets.sockets.get(oldSocketId)?.leave(pin);
        }
        room.players.delete(oldSocketId);
        player.socketId = socket.id;
        player.connected = true;
        player.score = Number(row.score);
        player.avatarId = row.avatar_id || player.avatarId || "fox";
        room.players.set(socket.id, player);
        if (room.answers.has(oldSocketId)) {
          const previousAnswer = room.answers.get(oldSocketId);
          room.answers.delete(oldSocketId);
          room.answers.set(socket.id, previousAnswer);
        }
        await query("UPDATE game_players SET socket_id=$1 WHERE id=$2", [socket.id, row.id]);
        socket.join(pin);
        socket.data.playerPin = pin;
        socket.data.playerId = player.id;
        callback({ ok: true, pin, nickname: player.nickname, avatarId: player.avatarId, quizTitle: room.quiz.title, phase: room.phase });
        if (room.phase === "lobby") {
          socket.emit("player-session-restored", { pin, nickname: player.nickname, quizTitle: room.quiz.title, phase: room.phase });
          sendLobby(io, pin, room);
        } else if (room.phase === "question") {
          const question = room.questions[room.currentIndex];
          const endsAt = room.questionEndsAt || room.questionStartedAt + question.time_limit * 1000;
          if (!room.paused && Date.now() >= endsAt) {
            // revealResults broadcasts to the entire room, including this reconnecting socket.
            await revealResults(io, room);
          } else {
            socket.emit("question-started", { ...publicQuestion(question, room.currentIndex, room.questions.length), ends_at: room.paused ? null : endsAt });
            socket.emit("answer-progress", { answered_count: room.answers.size, player_count: room.players.size });
            if (room.paused) socket.emit("game-paused", { paused: true, remaining_ms: room.pauseRemainingMs || 0 });
            if (room.answers.has(socket.id)) {
              const savedAnswer = room.answers.get(socket.id);
              socket.emit("answer-locked", { submitted: true });
            }
          }
        } else if (room.phase === "results") {
          const question = room.questions[room.currentIndex];
          socket.emit("question-results", {
            ...questionReveal(question),
            correct_count: [...room.answers.values()].filter((answer) => answer.isCorrect).length,
            player_count: room.players.size,
            leaderboard: publicPlayers(room)
          });
        } else if (room.phase === "podium") {
          socket.emit("game-finished", { leaderboard: publicPlayers(room) });
        }
      } catch (error) {
        console.error("player-reconnect:", error);
        callback({ ok: false, message: "Unable to restore your game session. Please try again." });
      }
    });

    socket.on("host-start-game", async ({ pin } = {}, callback = () => {}) => {
      const room = rooms.get(String(pin || ""));
      if (!room || room.hostId !== socket.id || room.phase !== "lobby") return callback({ ok: false, message: "Only the host can start this game." });
      if (!room.players.size) return callback({ ok: false, message: "Wait for at least one player to join." });
      try {
        await startQuestion(io, room);
        if (room.phase === "question") callback({ ok: true });
        else callback({ ok: false, message: "The game could not be started. Please try again." });
      } catch (error) {
        console.error("host-start-game:", error);
        callback({ ok: false, message: "Unable to start the game. Please try again." });
      }
    });

    socket.on("host-pause-game", ({ pin } = {}, callback = () => {}) => {
      const room = rooms.get(String(pin || ""));
      if (!room || room.hostId !== socket.id) return callback({ ok: false, message: "Only the host can control this game." });
      if (room.phase !== "question" || room.paused) return callback({ ok: false, message: "The game cannot be paused right now." });
      room.pauseRemainingMs = Math.max(0, room.questionEndsAt - Date.now());
      room.paused = true;
      clearTimeout(room.timer);
      io.to(room.pin).emit("game-paused", { paused: true, remaining_ms: room.pauseRemainingMs });
      callback({ ok: true });
    });

    socket.on("host-resume-game", ({ pin } = {}, callback = () => {}) => {
      const room = rooms.get(String(pin || ""));
      if (!room || room.hostId !== socket.id) return callback({ ok: false, message: "Only the host can control this game." });
      if (room.phase !== "question" || !room.paused) return callback({ ok: false, message: "The game is not paused." });
      const question = room.questions[room.currentIndex];
      const remaining = Math.max(0, Number(room.pauseRemainingMs) || 0);
      room.questionStartedAt = Date.now() - (question.time_limit * 1000 - remaining);
      room.questionEndsAt = Date.now() + remaining;
      room.paused = false;
      room.pauseRemainingMs = null;
      room.timer = setTimeout(() => revealResults(io, room), remaining);
      io.to(room.pin).emit("game-paused", { paused: false, ends_at: room.questionEndsAt });
      callback({ ok: true });
    });

    socket.on("host-add-time", ({ pin, seconds = 10 } = {}, callback = () => {}) => {
      const room = rooms.get(String(pin || ""));
      if (!room || room.hostId !== socket.id) return callback({ ok: false, message: "Only the host can control this game." });
      if (room.phase !== "question") return callback({ ok: false, message: "Extra time is only available during a question." });
      const amount = Math.max(5, Math.min(30, Number(seconds) || 10));
      if (room.paused) room.pauseRemainingMs += amount * 1000;
      else {
        room.questionEndsAt += amount * 1000;
        clearTimeout(room.timer);
        room.timer = setTimeout(() => revealResults(io, room), Math.max(0, room.questionEndsAt - Date.now()));
      }
      room.questions[room.currentIndex].time_limit += amount;
      io.to(room.pin).emit("question-time-updated", { ends_at: room.paused ? null : room.questionEndsAt, remaining_ms: room.paused ? room.pauseRemainingMs : null, paused: room.paused, time_limit: room.questions[room.currentIndex].time_limit });
      callback({ ok: true, seconds: amount });
    });

    socket.on("host-skip-question", async ({ pin } = {}, callback = () => {}) => {
      const room = rooms.get(String(pin || ""));
      if (!room || room.hostId !== socket.id) return callback({ ok: false, message: "Only the host can control this game." });
      if (room.phase !== "question") return callback({ ok: false, message: "There is no active question to skip." });
      try {
        if (room.paused) room.paused = false;
        await revealResults(io, room);
        callback({ ok: true });
      } catch (error) {
        console.error("host-skip-question:", error);
        callback({ ok: false, message: "Unable to skip this question." });
      }
    });

    socket.on("host-toggle-joining", ({ pin, accepting } = {}, callback = () => {}) => {
      const room = rooms.get(String(pin || ""));
      if (!room || room.hostId !== socket.id || room.phase !== "lobby") return callback({ ok: false, message: "Joining can only be changed by the host in the lobby." });
      room.acceptingPlayers = accepting === true;
      sendLobby(io, room.pin, room);
      callback({ ok: true, acceptingPlayers: room.acceptingPlayers });
    });

    socket.on("host-remove-player", async ({ pin, playerId } = {}, callback = () => {}) => {
      const room = rooms.get(String(pin || ""));
      if (!room || room.hostId !== socket.id) return callback({ ok: false, message: "Only the host can remove players." });
      await Promise.all([...room.pendingAnswerWrites]);
      const entry = [...room.players.entries()].find(([, player]) => String(player.id) === String(playerId));
      if (!entry) return callback({ ok: false, message: "That player is no longer in the room." });
      const [playerSocketId, player] = entry;
      try {
        await query("UPDATE game_players SET removed_at=NOW(), socket_id=NULL WHERE id=$1 AND session_id=$2", [player.id, room.id]);
        player.removed = true;
        room.players.delete(playerSocketId);
        room.answers.delete(playerSocketId);
        io.to(playerSocketId).emit("player-removed", { message: "The host removed you from this game." });
        io.sockets.sockets.get(playerSocketId)?.leave(room.pin);
        sendLobby(io, room.pin, room);
        io.to(room.pin).emit("answer-progress", { answered_count: room.answers.size, player_count: room.players.size });
        callback({ ok: true });
      } catch (error) {
        console.error("host-remove-player:", error);
        callback({ ok: false, message: "Unable to remove this player." });
      }
    });

    socket.on("host-announcement", ({ pin, message: rawMessage } = {}, callback = () => {}) => {
      const room = rooms.get(String(pin || ""));
      if (!room || room.hostId !== socket.id) return callback({ ok: false, message: "Only the host can make announcements." });
      const announcement = String(rawMessage || "").trim().replace(/\\s+/g, " ").slice(0, 180);
      if (!announcement) return callback({ ok: false, message: "Enter an announcement first." });
      io.to(room.pin).emit("host-announcement", { message: announcement, sent_at: Date.now() });
      callback({ ok: true });
    });

    socket.on("player-submit-answer", async ({ answer, option } = {}, callback = () => {}) => {
      const pin = socket.data.playerPin;
      const room = rooms.get(pin);
      const player = room?.players.get(socket.id);
      const question = room?.questions[room.currentIndex];
      if (!room || !player || room.phase !== "question" || room.paused || room.answers.has(socket.id)) return callback({ ok: false, message: "Your answer was not accepted." });
      const elapsed = Math.max(0, Date.now() - room.questionStartedAt);
      if (elapsed >= (room.questionEndsAt - room.questionStartedAt)) { revealResults(io, room); return callback({ ok: false, message: "Time is up. Your answer was not accepted." }); }
      const evaluated = scoreQuestionAnswer(question, answer || { option }, elapsed);
      if (!evaluated) return callback({ ok: false, message: "Submit a valid answer for this question." });
      const { selected, response, isCorrect } = evaluated;
      const nextStreak = isCorrect ? (Number(player.currentStreak || 0) + 1) : 0;
      const streakBonus = isCorrect && nextStreak >= 3 ? Math.min(250, (nextStreak - 2) * 50) : 0;
      const pointsAwarded = evaluated.pointsAwarded + streakBonus;
      let client;
      let finishPendingWrite;
      const pendingWrite = new Promise((resolve) => { finishPendingWrite = resolve; });
      room.pendingAnswerWrites.add(pendingWrite);
      try {
        client = await pool.connect();
        await client.query("BEGIN");
        await client.query(
          `INSERT INTO answers (session_id, player_id, question_id, selected_option, is_correct, response_time_ms, points_awarded, response_data)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,
          [room.id, player.id, question.id, selected, isCorrect, elapsed, pointsAwarded, JSON.stringify(response)]
        );
        const updated = await client.query(
          "UPDATE game_players SET score=score+$1, current_streak=$2, best_streak=GREATEST(best_streak,$2), correct_answers=correct_answers+$3, total_answers=total_answers+1 WHERE id=$4 RETURNING score,current_streak,best_streak,correct_answers,total_answers",
          [pointsAwarded, nextStreak, isCorrect ? 1 : 0, player.id]
        );
        await client.query("COMMIT");
        player.score = Number(updated.rows[0].score);
        player.currentStreak = Number(updated.rows[0].current_streak);
        player.bestStreak = Number(updated.rows[0].best_streak);
        player.correctAnswers = Number(updated.rows[0].correct_answers);
        player.totalAnswers = Number(updated.rows[0].total_answers);
        room.answers.set(socket.id, { selected, response, isCorrect, pointsAwarded, basePoints: evaluated.pointsAwarded, streakBonus, currentStreak: nextStreak, bestStreak: player.bestStreak });
        io.to(room.pin).emit("answer-progress", { answered_count: room.answers.size, player_count: room.players.size });
        callback({ ok: true });
        socket.emit("answer-locked", { submitted: true });
      } catch (error) {
        if (client) await client.query("ROLLBACK").catch(() => {});
        console.error("player-submit-answer:", error);
        callback({ ok: false, message: "Your answer could not be saved. Please try again." });
      } finally {
        client?.release();
        room.pendingAnswerWrites.delete(pendingWrite);
        finishPendingWrite();
      }
    });

    socket.on("host-next-question", async ({ pin } = {}, callback = () => {}) => {
      const room = rooms.get(String(pin || ""));
      if (!room || room.hostId !== socket.id || room.phase !== "results") return callback({ ok: false, message: "The next question is not ready." });
      room.currentIndex += 1;
      try {
        await startQuestion(io, room);
        callback({ ok: true, finished: room.phase === "podium" });
      } catch (error) {
        console.error("Could not start next question:", error);
        callback({ ok: false, message: "Unable to start the next question. Please try again." });
      }
    });

    socket.on("host-end-game", async ({ pin } = {}, callback = () => {}) => {
      const room = rooms.get(String(pin || ""));
      if (!room || room.hostId !== socket.id) return callback({ ok: false, message: "Only the host can end this game." });
      try {
        await query("UPDATE game_sessions SET status='finished', ended_at=NOW() WHERE id=$1", [room.id]);
        finishGame(io, room);
        callback({ ok: true });
      } catch (error) {
        console.error("host-end-game:", error);
        callback({ ok: false, message: "Unable to save the game ending. Please try again." });
      }
    });

    socket.on("disconnect", async () => {
      const hostPin = socket.data.hostPin;
      const hostedRoom = rooms.get(hostPin);
      if (hostedRoom && hostedRoom.hostId === socket.id) {
        hostedRoom.hostId = null;
        await query("UPDATE game_sessions SET host_socket_id=NULL WHERE id=$1", [hostedRoom.id])
          .catch((error) => console.error("Could not mark host as disconnected:", error));
      }

      const pin = socket.data.playerPin;
      const room = rooms.get(pin);
      if (room?.players.has(socket.id)) {
        // Keep the player record and score so the same browser can reconnect.
        room.players.get(socket.id).connected = false;
        sendLobby(io, pin, room);
      }
    });
  });
}

export async function restoreActiveGames(io) {
  const sessions = await query(
    `SELECT s.id, s.pin, s.quiz_id, s.status, s.current_question, s.question_started_at, s.question_snapshot,
            s.host_reconnect_token_hash, s.ended_at, q.title AS quiz_title
     FROM game_sessions s
     JOIN quizzes q ON q.id=s.quiz_id
     WHERE s.status IN ('lobby','active','results')
        OR (s.status='finished' AND s.ended_at > NOW() - INTERVAL '10 minutes')
     ORDER BY s.created_at ASC`
  );

  for (const session of sessions.rows) {
    try {
      const [questionResult, playerResult] = await Promise.all([
        Promise.resolve({ rows: Array.isArray(session.question_snapshot) && session.question_snapshot.length ? session.question_snapshot : (await query("SELECT * FROM questions WHERE quiz_id=$1 ORDER BY position, id", [session.quiz_id])).rows }),
        query(
          "SELECT id, nickname, avatar_id, score, current_streak, best_streak, correct_answers, total_answers, reconnect_token_hash, removed_at FROM game_players WHERE session_id=$1 ORDER BY joined_at, id",
          [session.id]
        )
      ]);
      if (!questionResult.rows.length) {
        await query("UPDATE game_sessions SET status='finished', ended_at=NOW() WHERE id=$1", [session.id]);
        continue;
      }

      const players = new Map();
      for (const row of playerResult.rows) {
        if (row.removed_at) continue;
        const offlineSocketId = `offline-${row.id}`;
        players.set(offlineSocketId, {
          id: row.id,
          nickname: row.nickname,
          avatarId: row.avatar_id || "fox",
          score: Number(row.score), currentStreak: Number(row.current_streak), bestStreak: Number(row.best_streak), correctAnswers: Number(row.correct_answers), totalAnswers: Number(row.total_answers),
          socketId: offlineSocketId,
          connected: false,
          reconnectTokenHash: row.reconnect_token_hash
        });
      }

      const currentIndex = Math.max(0, Math.min(Number(session.current_question) || 0, questionResult.rows.length - 1));
      const room = {
        id: session.id,
        pin: session.pin,
        quiz: { id: session.quiz_id, title: session.quiz_title },
        questions: questionResult.rows,
        hostId: null,
        hostReconnectTokenHash: session.host_reconnect_token_hash,
        showAnswerText: true,
        players,
        phase: session.status === "active" ? "question" : session.status === "results" ? "results" : session.status === "finished" ? "podium" : "lobby",
        currentIndex,
        answers: new Map(),
        pendingAnswerWrites: new Set(),
        timer: null,
        cleanupTimer: null,
        questionStartedAt: session.question_started_at ? new Date(session.question_started_at).getTime() : null
      };

      if (room.phase === "question" && !Number.isFinite(room.questionStartedAt)) {
        room.phase = "results";
        await query("UPDATE game_sessions SET status='results' WHERE id=$1", [room.id]);
      }
      if (["question", "results"].includes(room.phase)) {
        const question = room.questions[room.currentIndex];
        const answerRows = await query(
          "SELECT a.player_id, a.selected_option, a.response_data, a.is_correct, a.points_awarded FROM answers a WHERE a.session_id=$1 AND a.question_id=$2",
          [room.id, question.id]
        );
        for (const answer of answerRows.rows) {
          const playerEntry = [...room.players.entries()].find(([, player]) => String(player.id) === String(answer.player_id));
          if (playerEntry) {
            room.answers.set(playerEntry[0], {
              selected: answer.selected_option,
              response: answer.response_data,
              isCorrect: answer.is_correct,
              pointsAwarded: Number(answer.points_awarded)
            });
          }
        }
      }

      rooms.set(room.pin, room);
      if (room.phase === "question") {
        const question = room.questions[room.currentIndex];
        const remainingMs = room.questionStartedAt + question.time_limit * 1000 - Date.now();
        if (remainingMs <= 0) {
          await revealResults(io, room);
        } else {
          room.timer = setTimeout(() => revealResults(io, room), remainingMs);
        }
      } else if (room.phase === "podium") {
        const remainingMs = Math.max(0, new Date(session.ended_at).getTime() + 10 * 60 * 1000 - Date.now());
        room.cleanupTimer = setTimeout(() => {
          io.in(room.pin).socketsLeave(room.pin);
          rooms.delete(room.pin);
        }, remainingMs);
        room.cleanupTimer.unref?.();
      }
    } catch (error) {
      console.error(`Could not restore game session ${session.id}:`, error);
    }
  }

  console.log(`Restored ${rooms.size} active Siita game room(s) from PostgreSQL.`);
}

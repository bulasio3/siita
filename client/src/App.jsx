import React, { useEffect, useMemo, useRef, useState } from "react";
import { io } from "socket.io-client";

const API = (import.meta.env.VITE_API_URL || "http://localhost:5000").replace(/\/+$/, "");
const socket = io(API, { autoConnect: false });
const playerAvatars = [{"id":"fox","face":"🦊","name":"Fox","tone":"coral"},{"id":"tiger","face":"🐯","name":"Tiger","tone":"orange"},{"id":"panda","face":"🐼","name":"Panda","tone":"mint"},{"id":"frog","face":"🐸","name":"Frog","tone":"lime"},{"id":"robot","face":"🤖","name":"Bot","tone":"blue"},{"id":"cat","face":"😺","name":"Cat","tone":"pink"},{"id":"monkey","face":"🐵","name":"Monkey","tone":"gold"},{"id":"alien","face":"👽","name":"Alien","tone":"purple"},{"id":"unicorn","face":"🦄","name":"Unicorn","tone":"violet"},{"id":"lion","face":"🦁","name":"Lion","tone":"amber"},{"id":"koala","face":"🐨","name":"Koala","tone":"grey"},{"id":"chick","face":"🐥","name":"Chick","tone":"yellow"}];
const blankQuestion = { question_text: "", question_type: "multiple_choice", option_a: "", option_b: "", option_c: "", option_d: "", correct_option: "A", accepted_answers: "", image_url: "", slider_min: 0, slider_max: 100, correct_value: 50, pin_x: 50, pin_y: 50, difficulty: "medium", explanation: "", time_limit: 15, points: 1000 };
const request = async (path, options = {}, token) => {
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: { ...(options.body instanceof FormData ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "Request failed.");
  return data;
};

let sharedAudioContext;

function getUiAudioContext() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;
  if (!sharedAudioContext || sharedAudioContext.state === "closed") {
    sharedAudioContext = new AudioContextClass();
  }
  return sharedAudioContext;
}

function unlockUiAudio() {
  try {
    const context = getUiAudioContext();
    if (context?.state === "suspended") context.resume().catch(() => {});
  } catch { /* Audio is optional; gameplay must never depend on it. */ }
}

function playUiTone(frequency = 620, duration = 0.09, volume = 0.035) {
  try {
    const context = getUiAudioContext();
    if (!context) return;
    const play = () => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(volume, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + duration);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + duration);
    };
    if (context.state === "suspended") context.resume().then(play).catch(() => {});
    else play();
  } catch { /* Audio is optional; gameplay must never depend on it. */ }
}

function Brand() {
  return <a className="brand" href="#" onClick={(event) => event.preventDefault()}><span className="brand-mark">S</span><span>siita<span className="brand-dot">.</span></span></a>;
}

function App() {
  const [view, setView] = useState(() => window.location.pathname.replace(/\/+$/, "") === "/admin" ? "admin-login" : "home");
  const [pin, setPin] = useState("");
  const [nickname, setNickname] = useState("");
  const [avatarId, setAvatarId] = useState("fox");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState(() => localStorage.getItem("siita_admin_token") || "");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [quizzes, setQuizzes] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [sessionDetail, setSessionDetail] = useState(null);
  const [importPreview, setImportPreview] = useState(null);
  const [pendingImportFile, setPendingImportFile] = useState(null);
  const [activeQuiz, setActiveQuiz] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [questionForm, setQuestionForm] = useState(blankQuestion);
  const [editingQuestionId, setEditingQuestionId] = useState(null);
  const [gamePin, setGamePin] = useState("");
  const [players, setPlayers] = useState([]);
  const [acceptingPlayers, setAcceptingPlayers] = useState(true);
  const [gamePaused, setGamePaused] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [currentQuestion, setCurrentQuestion] = useState(null);
  const [gameResults, setGameResults] = useState(null);
  const [leaderboard, setLeaderboard] = useState([]);
  const previousLeaderboardRanks = useRef(new Map());
  const [leaderboardMovement, setLeaderboardMovement] = useState({});
  const [answerLocked, setAnswerLocked] = useState(false);
  const [answerFeedback, setAnswerFeedback] = useState(null);
  const [personalResult, setPersonalResult] = useState(null);
  const [secondsLeft, setSecondsLeft] = useState(15);
  const [answerProgress, setAnswerProgress] = useState({ answered_count: 0, player_count: 0 });
  const [soundEnabled, setSoundEnabled] = useState(() => localStorage.getItem("siita_sound") !== "off");
  const [playerTitle, setPlayerTitle] = useState("");
  const [showAnswerText, setShowAnswerText] = useState(true);
  const [sliderAnswer, setSliderAnswer] = useState(50);
  const [pinSelection, setPinSelection] = useState(null);
  const [shortAnswer, setShortAnswer] = useState("");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [bankOpen, setBankOpen] = useState(false);
  const [bankItems, setBankItems] = useState([]);
  const [bankCategories, setBankCategories] = useState([]);
  const [bankFilters, setBankFilters] = useState({ search: "", category: "", difficulty: "", type: "" });
  const [selectedBankIds, setSelectedBankIds] = useState([]);
  const [randomBankCount, setRandomBankCount] = useState(5);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const incomingPin = params.get("pin");
    if (incomingPin && /^\d{6}$/.test(incomingPin)) setPin(incomingPin);
  }, []);

  useEffect(() => {
    const onConnectError = () => {
      setMessage("Connection to the Siita game server was lost. Check your connection and try again.");
    };
    const onConnect = () => {
      setMessage((current) => current.startsWith("Connection to the Siita game server") ? "" : current);
      const savedPlayerSession = localStorage.getItem("siita_player_session");
      if (savedPlayerSession) {
        try {
          const session = JSON.parse(savedPlayerSession);
          socket.emit("player-reconnect", session, (result) => {
            if (!result?.ok) {
              setMessage(result?.message || "Could not restore your previous game session.");
              return;
            }
            setGamePin(result.pin);
            setPin(result.pin);
            setNickname(result.nickname);
            setAvatarId(result.avatarId || "fox");
            setPlayerTitle(result.quizTitle);
            setView("player");
            setMessage("Your game session has been restored.");
          });
        } catch {
          localStorage.removeItem("siita_player_session");
        }
      }

      const savedHostSession = savedPlayerSession ? null : localStorage.getItem("siita_host_session");
      if (savedHostSession) {
        try {
          const session = JSON.parse(savedHostSession);
          socket.emit("host-reconnect", session, (result) => {
            if (!result?.ok) {
              setMessage(result?.message || "Could not restore your host session.");
              return;
            }
            setGamePin(result.pin);
            setActiveQuiz(result.quiz);
            setShowAnswerText(result.showAnswerText !== false);
            setAcceptingPlayers(result.acceptingPlayers !== false); setGamePaused(result.paused === true);
            setView(result.phase === "question" ? "host-question" : result.phase === "results" ? "host-results" : result.phase === "podium" ? "host-podium" : "host-lobby");
            setMessage("Your host session has been restored.");
          });
        } catch {
          localStorage.removeItem("siita_host_session");
        }
      }
    };
    socket.on("connect_error", onConnectError);
    socket.on("connect", onConnect);
    socket.connect();
    const onLobby = (data) => { setPlayers(data.players || []); setAcceptingPlayers(data.accepting_players !== false); };
    const onAnswerProgress = (data) => setAnswerProgress(data || { answered_count: 0, player_count: 0 });
    const onQuestion = (data) => {
      setCurrentQuestion(data); setAnswerProgress({ answered_count: 0, player_count: players.length }); setGameResults(null); setAnswerLocked(false);
      setAnswerFeedback(null); setPersonalResult(null); setSecondsLeft(data.time_limit); setSliderAnswer((Number(data.slider_min) + Number(data.slider_max)) / 2); setPinSelection(null); setShortAnswer("");
      setGamePaused(false); setAnnouncement("");
      setView((old) => old.startsWith("player") ? "player-question" : "host-question");
    };
    const onResults = (data) => {
      setGameResults(data); setLeaderboard(data.leaderboard || []);
      setView((old) => old.startsWith("player") ? "player-results" : "host-results");
    };
    const onFinished = (data) => {
      setLeaderboard(data.leaderboard || []);
      if (localStorage.getItem("siita_sound") !== "off") { playUiTone(660, 0.16); playUiTone(880, 0.22); }
      setView((old) => old.startsWith("player") ? "player-podium" : "host-podium");
    };
    const onLocked = (data) => {
      setAnswerLocked(true); setAnswerFeedback(data);
      if (localStorage.getItem("siita_sound") !== "off") playUiTone(520, 0.1);
    };
    const onGamePaused = (data) => {
      setGamePaused(data.paused === true);
      if (data.paused) setSecondsLeft(Math.max(0, Math.ceil((data.remaining_ms || 0) / 1000)));
      else if (data.ends_at) setCurrentQuestion((current) => current ? { ...current, ends_at: data.ends_at } : current);
    };
    const onQuestionTimeUpdated = (data) => {
      setCurrentQuestion((current) => current ? { ...current, ends_at: data.ends_at || current.ends_at, time_limit: data.time_limit || current.time_limit } : current);
      if (data.paused) setSecondsLeft(Math.max(0, Math.ceil((data.remaining_ms || 0) / 1000)));
    };
    const onAnnouncement = (data) => setAnnouncement(data.message || "");
    const onPlayerRemoved = (data) => {
      localStorage.removeItem("siita_player_session");
      setMessage(data.message || "The host removed you from this game.");
      setView("home");
    };
    const onPersonalResult = (data) => {
      setPersonalResult(data);
      if (localStorage.getItem("siita_sound") !== "off") playUiTone(data.is_correct ? 880 : 260, data.is_correct ? 0.16 : 0.2);
    };
    socket.on("lobby-updated", onLobby);
    socket.on("answer-progress", onAnswerProgress);
    socket.on("question-started", onQuestion);
    socket.on("question-results", onResults);
    socket.on("game-finished", onFinished);
    socket.on("answer-locked", onLocked);
    socket.on("personal-answer-result", onPersonalResult);
    socket.on("game-paused", onGamePaused);
    socket.on("question-time-updated", onQuestionTimeUpdated);
    socket.on("host-announcement", onAnnouncement);
    socket.on("player-removed", onPlayerRemoved);
    return () => {
      socket.off("lobby-updated", onLobby); socket.off("answer-progress", onAnswerProgress); socket.off("question-started", onQuestion);
      socket.off("question-results", onResults); socket.off("game-finished", onFinished);
      socket.off("answer-locked", onLocked); socket.off("personal-answer-result", onPersonalResult);
      socket.off("game-paused", onGamePaused); socket.off("question-time-updated", onQuestionTimeUpdated);
      socket.off("host-announcement", onAnnouncement); socket.off("player-removed", onPlayerRemoved);
      socket.off("connect_error", onConnectError); socket.off("connect", onConnect);
      socket.disconnect();
    };
  }, []);

  useEffect(() => {
    const nextRanks = new Map(leaderboard.map((player, index) => [String(player.id), index + 1]));
    const changes = {};
    nextRanks.forEach((rank, id) => {
      const previous = previousLeaderboardRanks.current.get(id);
      if (previous && previous !== rank) changes[id] = rank < previous ? "rank-up" : "rank-down";
    });
    previousLeaderboardRanks.current = nextRanks;
    setLeaderboardMovement(changes);
    if (Object.keys(changes).length) {
      const timer = setTimeout(() => setLeaderboardMovement({}), 1700);
      return () => clearTimeout(timer);
    }
  }, [leaderboard]);

  useEffect(() => {
    // Browsers require audio to be resumed from a real user gesture.
    const unlock = () => unlockUiAudio();
    document.addEventListener("pointerdown", unlock, { capture: true, once: true });
    document.addEventListener("keydown", unlock, { capture: true, once: true });
    return () => {
      document.removeEventListener("pointerdown", unlock, true);
      document.removeEventListener("keydown", unlock, true);
    };
  }, []);

  useEffect(() => {
    if (!announcement) return;
    const timer = setTimeout(() => setAnnouncement(""), 6000);
    return () => clearTimeout(timer);
  }, [announcement]);

  useEffect(() => {
    if (!currentQuestion || gamePaused || !["host-question", "player-question"].includes(view)) return;
    const timer = setInterval(() => {
      const end = currentQuestion.ends_at ? new Date(currentQuestion.ends_at).getTime() : Date.now() + secondsLeft * 1000;
      setSecondsLeft(Math.max(0, Math.ceil((end - Date.now()) / 1000)));
    }, 200);
    return () => clearInterval(timer);
  }, [currentQuestion, view, gamePaused]);

  useEffect(() => {
    if (!soundEnabled || !["host-question", "player-question"].includes(view) || secondsLeft < 1 || secondsLeft > 5) return;
    playUiTone(secondsLeft === 1 ? 880 : 540 + secondsLeft * 35, secondsLeft === 1 ? 0.16 : 0.07, 0.028);
  }, [secondsLeft, view, soundEnabled]);

  const toggleSound = () => {
    setSoundEnabled((enabled) => {
      const next = !enabled;
      localStorage.setItem("siita_sound", next ? "on" : "off");
      if (next) playUiTone(720, 0.1);
      return next;
    });
  };

  const loadQuizzes = async (authToken = token) => {
    const data = await request("/api/quizzes", {}, authToken);
    setQuizzes(data.quizzes || []);
  };
  const loadHistory = async () => {
    setMessage("");
    try {
      const data = await request("/api/history", {}, token);
      setSessions(data.sessions || []);
      setView("history");
    } catch (error) {
      setMessage(error.message || "Unable to load game history.");
    }
  };
  const openSession = async (session) => {
    try {
      const data = await request(`/api/history/${session.id}`, {}, token);
      setSessionDetail(data);
      setView("history-detail");
    } catch (error) { setMessage(error.message); }
  };
  const importQuestions = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setImportPreview(null);
    setPendingImportFile(null);
    const form = new FormData();
    form.append("file", file);
    setBusy(true);
    setMessage("");
    try {
      const data = await request(`/api/quizzes/${activeQuiz.id}/import?preview=true`, { method: "POST", body: form }, token);
      setImportPreview(data);
      setPendingImportFile(file);
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); event.target.value = ""; }
  };
  const confirmImport = async () => {
    if (!pendingImportFile) return;
    const form = new FormData();
    form.append("file", pendingImportFile);
    setBusy(true);
    setMessage("");
    try {
      const data = await request(`/api/quizzes/${activeQuiz.id}/import`, { method: "POST", body: form }, token);
      const successMessage = data.message + (data.skipped ? ` ${data.skipped} invalid rows skipped.` : "");
      // Clear the pending file immediately after the successful write so a later
      // refresh failure cannot cause the same questions to be imported twice.
      setImportPreview(null);
      setPendingImportFile(null);
      setMessage(successMessage);
      try {
        const refreshed = await request(`/api/quizzes/${activeQuiz.id}`, {}, token);
        setQuestions(refreshed.questions || []);
      } catch {
        setMessage(`${successMessage} Refresh the page to see the updated question list.`);
      }
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  };
  const loadQuestionBank = async (filters = bankFilters) => {
    const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
    const data = await request(`/api/quizzes/question-bank?${params.toString()}`, {}, token);
    setBankItems(data.questions || []);
    setBankCategories(data.categories || []);
  };
  const toggleQuestionBank = async () => {
    if (bankOpen) { setBankOpen(false); return; }
    try { await loadQuestionBank(); setBankOpen(true); }
    catch (error) { setMessage(error.message || "Unable to load the question bank."); }
  };
  const saveQuestionToBank = async (question) => {
    const category = window.prompt("Choose a category for this reusable question:", "General");
    if (category === null) return;
    try {
      const data = await request("/api/quizzes/question-bank", {
        method: "POST", body: JSON.stringify({ question_id: question.id, category: category.trim() || "General" })
      }, token);
      setMessage(data.message || "Question saved to your bank.");
      if (bankOpen) await loadQuestionBank();
    } catch (error) { setMessage(error.message); }
  };
  const addBankQuestionToQuiz = async (item) => {
    try {
      const data = await request(`/api/quizzes/${activeQuiz.id}/questions/from-bank/${item.id}`, { method: "POST" }, token);
      const refreshed = await request(`/api/quizzes/${activeQuiz.id}`, {}, token);
      setQuestions(refreshed.questions || []);
      setMessage(data.message || "Question added to this quiz.");
    } catch (error) { setMessage(error.message); }
  };
  const toggleBankSelection = (id) => setSelectedBankIds((current) => current.includes(id) ? current.filter((value) => value !== id) : [...current, id]);
  const selectRandomBankQuestions = () => {
    const count = Math.max(1, Math.min(100, Number(randomBankCount) || 1));
    const shuffled = [...bankItems].sort(() => Math.random() - 0.5);
    setSelectedBankIds(shuffled.slice(0, count).map((item) => item.id));
    if (shuffled.length < count) setMessage(`Selected all ${shuffled.length} matching questions available.`);
  };
  const addSelectedBankQuestions = async () => {
    if (!selectedBankIds.length) return setMessage("Select at least one question first.");
    try {
      const data = await request(`/api/quizzes/${activeQuiz.id}/questions/from-bank/bulk`, {
        method: "POST", body: JSON.stringify({ bank_ids: selectedBankIds })
      }, token);
      const refreshed = await request(`/api/quizzes/${activeQuiz.id}`, {}, token);
      setQuestions(refreshed.questions || []);
      setSelectedBankIds([]);
      setMessage(data.message || "Selected questions added.");
    } catch (error) { setMessage(error.message); }
  };
  const editBankCategory = async (item) => {
    const category = window.prompt("Update this question's category:", item.category);
    if (category === null || category.trim() === item.category) return;
    try {
      const data = await request(`/api/quizzes/question-bank/${item.id}`, {
        method: "PATCH", body: JSON.stringify({ category: category.trim() })
      }, token);
      setMessage(data.message || "Category updated.");
      await loadQuestionBank();
    } catch (error) { setMessage(error.message); }
  };
  const deleteBankQuestion = async (item) => {
    if (!window.confirm("Remove this question from the bank? Existing quizzes and game history will not be changed.")) return;
    try {
      const data = await request(`/api/quizzes/question-bank/${item.id}`, { method: "DELETE" }, token);
      setSelectedBankIds((current) => current.filter((id) => id !== item.id));
      setMessage(data.message || "Question removed from the bank.");
      await loadQuestionBank();
    } catch (error) { setMessage(error.message); }
  };
  const login = async (event) => {
    event.preventDefault(); setBusy(true); setMessage("");
    try {
      const data = await request("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
      localStorage.setItem("siita_admin_token", data.token); setToken(data.token);
      await loadQuizzes(data.token); setView("admin");
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  };
  const createQuiz = async () => {
    const title = window.prompt("What is the quiz title?");
    if (!title?.trim()) return;
    try { await request("/api/quizzes", { method: "POST", body: JSON.stringify({ title }) }, token); await loadQuizzes(); }
    catch (error) { setMessage(error.message); }
  };
  const openQuiz = async (quiz) => {
    try {
      const data = await request(`/api/quizzes/${quiz.id}`, {}, token);
      setActiveQuiz(data.quiz); setQuestions(data.questions || []); setQuestionForm(blankQuestion); setEditingQuestionId(null); setPreviewOpen(false); setPreviewOpen(false); setView("quiz-editor");
    } catch (error) { setMessage(error.message); }
  };
  const saveQuestion = async (event) => {
    event.preventDefault(); setBusy(true); setMessage("");
    try {
      const path = editingQuestionId
        ? `/api/quizzes/${activeQuiz.id}/questions/${editingQuestionId}`
        : `/api/quizzes/${activeQuiz.id}/questions`;
      await request(path, { method: editingQuestionId ? "PATCH" : "POST", body: JSON.stringify(questionForm) }, token);
      const data = await request(`/api/quizzes/${activeQuiz.id}`, {}, token);
      setQuestions(data.questions || []); setQuestionForm(blankQuestion); setEditingQuestionId(null);
      setMessage(editingQuestionId ? "Question updated successfully." : "Question added successfully.");
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); }
  };
  const uploadQuestionImage = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const form = new FormData();
    form.append("image", file);
    setBusy(true); setMessage("");
    try {
      const data = await request(`/api/quizzes/${activeQuiz.id}/media`, { method: "POST", body: form }, token);
      setQuestionForm((old) => ({ ...old, image_url: data.image_url.startsWith("http") ? data.image_url : `${API}${data.image_url}` }));
      setMessage("Image uploaded. Save the question to use it in your quiz.");
    } catch (error) { setMessage(error.message); }
    finally { setBusy(false); event.target.value = ""; }
  };
  const moveQuestion = async (index, direction) => {
    const next = questions.slice();
    const target = index + direction;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setQuestions(next);
    try {
      await request(`/api/quizzes/${activeQuiz.id}/questions/reorder`, { method: "POST", body: JSON.stringify({ question_ids: next.map((item) => item.id) }) }, token);
    } catch (error) {
      setMessage(error.message);
      const refreshed = await request(`/api/quizzes/${activeQuiz.id}`, {}, token);
      setQuestions(refreshed.questions || []);
    }
  };
  const editQuestion = (question) => {
    setEditingQuestionId(question.id);
    setQuestionForm({
      question_text: question.question_text,
      option_a: question.option_a,
      option_b: question.option_b,
      option_c: question.option_c,
      option_d: question.option_d,
      question_type: question.question_type || "multiple_choice",
      correct_option: question.correct_option || "A",
      image_url: question.image_url || "",
      slider_min: Number(question.slider_min ?? 0),
      slider_max: Number(question.slider_max ?? 100),
      correct_value: Number(question.correct_value ?? 50),
      pin_x: Number(question.pin_x ?? 50),
      pin_y: Number(question.pin_y ?? 50),
      time_limit: Number(question.time_limit),
      points: Number(question.points)
    });
    setMessage("Editing question. Save your changes when ready.");
  };
  const cancelQuestionEdit = () => {
    setEditingQuestionId(null);
    setQuestionForm(blankQuestion);
    setMessage("");
  };
  const deleteQuestion = async (question) => {
    if (!window.confirm("Delete this question?")) return;
    try {
      await request(`/api/quizzes/${activeQuiz.id}/questions/${question.id}`, { method: "DELETE" }, token);
      setQuestions((current) => current.filter((item) => item.id !== question.id));
      setMessage("Question deleted.");
    } catch (error) { setMessage(error.message); }
  };
  const togglePublish = async (quiz) => {
    try { await request(`/api/quizzes/${quiz.id}`, { method: "PATCH", body: JSON.stringify({ is_published: !quiz.is_published }) }, token); await loadQuizzes(); }
    catch (error) { setMessage(error.message); }
  };
  const renameQuiz = async (quiz) => {
    const title = window.prompt("Edit quiz title", quiz.title);
    if (!title?.trim() || title.trim() === quiz.title) return;
    try { await request(`/api/quizzes/${quiz.id}`, { method: "PATCH", body: JSON.stringify({ title: title.trim() }) }, token); await loadQuizzes(); }
    catch (error) { setMessage(error.message); }
  };
  const deleteQuiz = async (quiz) => {
    if (!window.confirm(`Delete "${quiz.title}" and all its questions? This cannot be undone.`)) return;
    try { await request(`/api/quizzes/${quiz.id}`, { method: "DELETE" }, token); await loadQuizzes(); }
    catch (error) { setMessage(error.message); }
  };
  const joinGame = () => {
    setBusy(true); setMessage("");
    socket.emit("player-join-game", { pin, nickname }, (result) => {
      setBusy(false);
      if (!result?.ok) return setMessage(result?.message || "Unable to join game.");
      setGamePin(pin); setPlayerTitle(result.quizTitle); setAvatarId(result.avatarId || "fox"); setView("player");
      localStorage.removeItem("siita_host_session");
      localStorage.setItem("siita_player_session", JSON.stringify({ pin, reconnectToken: result.reconnectToken }));
    });
  };
  const hostGame = (quiz) => {
    setBusy(true); setMessage("");
    socket.emit("host-create-game", { quizId: quiz.id, showAnswerText }, (result) => {
      setBusy(false);
      if (!result?.ok) return setMessage(result?.message || "Unable to create room.");
      setGamePin(result.pin); setPlayers([]); setAcceptingPlayers(true); setGamePaused(false); setActiveQuiz(quiz); setView("host-lobby");
      localStorage.removeItem("siita_player_session");
      localStorage.setItem("siita_host_session", JSON.stringify({ pin: result.pin, reconnectToken: result.reconnectToken }));
    });
  };
  const startGame = () => socket.emit("host-start-game", { pin: gamePin }, (result) => { if (!result?.ok) setMessage(result?.message); });
  const togglePause = () => socket.emit(gamePaused ? "host-resume-game" : "host-pause-game", { pin: gamePin }, (result) => { if (!result?.ok) setMessage(result?.message); });
  const addGameTime = () => socket.emit("host-add-time", { pin: gamePin, seconds: 10 }, (result) => { if (!result?.ok) setMessage(result?.message); else setMessage("10 seconds added."); });
  const skipQuestion = () => { if (window.confirm("Skip this question and reveal its results now?")) socket.emit("host-skip-question", { pin: gamePin }, (result) => { if (!result?.ok) setMessage(result?.message); }); };
  const toggleJoining = () => socket.emit("host-toggle-joining", { pin: gamePin, accepting: !acceptingPlayers }, (result) => { if (!result?.ok) setMessage(result?.message); else setAcceptingPlayers(result.acceptingPlayers); });
  const removePlayer = (player) => { if (window.confirm("Remove " + player.nickname + " from this game? Their recorded answers and score history will be preserved.")) socket.emit("host-remove-player", { pin: gamePin, playerId: player.id }, (result) => { if (!result?.ok) setMessage(result?.message); }); };
  const sendAnnouncement = () => { const text = window.prompt("Message to display to everyone (max 180 characters):"); if (text?.trim()) socket.emit("host-announcement", { pin: gamePin, message: text }, (result) => { if (!result?.ok) setMessage(result?.message); }); };
  const nextQuestion = () => socket.emit("host-next-question", { pin: gamePin }, (result) => { if (!result?.ok) setMessage(result?.message); });
  const endGame = () => {
    if (!window.confirm("End this game now? Everyone will see the final leaderboard.")) return;
    socket.emit("host-end-game", { pin: gamePin }, (result) => { if (!result?.ok) setMessage(result?.message); });
  };
  const submitAnswer = (answer) => {
    if (answerLocked || gamePaused) return;
    socket.emit("player-submit-answer", { answer }, (result) => {
      if (!result?.ok) setMessage(result?.message || "Answer not accepted.");
    });
  };
  const setPinTarget = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(100, ((event.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(0, Math.min(100, ((event.clientY - rect.top) / rect.height) * 100));
    setQuestionForm((old) => ({ ...old, pin_x: Number(x.toFixed(2)), pin_y: Number(y.toFixed(2)) }));
  };
  const setPlayerPin = (event) => {
    if (answerLocked || gamePaused) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(100, ((event.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(0, Math.min(100, ((event.clientY - rect.top) / rect.height) * 100));
    setPinSelection({ x: Number(x.toFixed(2)), y: Number(y.toFixed(2)) });
  };
  const signOut = () => { localStorage.removeItem("siita_admin_token"); setToken(""); setPassword(""); setView("admin-login"); };

  const leaderboardRows = useMemo(() => leaderboard.slice().sort((a, b) => b.score - a.score), [leaderboard]);
  const backHome = () => {
    if (view.startsWith("player")) localStorage.removeItem("siita_player_session");
    if (view.startsWith("host")) localStorage.removeItem("siita_host_session");
    setMessage("");
    setView("home");
  };
  const canNavigateHome = !["host-lobby", "host-question", "host-results", "player", "player-question", "player-results"].includes(view);

  return (
    <main className="app-shell">
      <header className="app-header"><Brand /><div className="header-actions">
        {view === "home" ? <span className="header-caption">PLAY • THINK • WIN</span> : view.startsWith("admin") || view === "history" || view === "history-detail" || view === "quiz-editor" ? <span className="header-caption">ADMIN PORTAL</span> : canNavigateHome ? <button className="text-button" onClick={backHome}>← Home</button> : <><button className="sound-toggle" type="button" onClick={toggleSound} aria-pressed={soundEnabled}>{soundEnabled ? "♫ Sound on" : "♫ Sound off"}</button><span className="header-caption">GAME IN PROGRESS</span></>}
      </div></header>

      {view === "home" && <><section className="hero">
        <div className="hero-copy"><div className="eyebrow"><span className="live-dot"/> THE QUIZ ROOM IS YOURS</div>
          <h1>Big questions.<br/><span>Big energy.</span></h1>
          <p className="hero-description">Bring everyone together for fast, friendly competition. One room, one PIN, and a whole lot of fun.</p>
          <div className="hero-tags"><span>✦ Live multiplayer</span><span>◷ Timed challenges</span><span>♛ Live leaderboard</span></div>
        </div><div className="hero-art"><div className="orbit orbit-one"/><div className="orbit orbit-two"/><span className="float-shape shape-star">✦</span><span className="float-shape shape-circle">●</span><span className="float-shape shape-plus">＋</span>
          <div className="score-card"><div className="score-card-top"><span className="mini-brand">siita.</span><span className="live-pill"><i/> LIVE</span></div><div className="question-count">QUESTION 03 / 10</div><div className="fake-question">Which answer<br/>will win it?</div><div className="answer-grid"><span className="answer answer-red">▲</span><span className="answer answer-blue">◆</span><span className="answer answer-yellow">●</span><span className="answer answer-green">■</span></div><div className="score-footer"><span>TIME LEFT</span><strong>00:15</strong></div></div>
        </div></section>
        <section className="entry-section"><div className="section-heading"><div><div className="eyebrow">JUMP INTO THE ACTION</div><h2>Ready to play?</h2></div><p>Enter your game PIN and join the room.</p></div>
          <form className="join-panel" onSubmit={(e) => {e.preventDefault(); joinGame();}}><label>GAME PIN<input inputMode="numeric" maxLength="6" placeholder="Enter 6-digit PIN" value={pin} onChange={(e)=>setPin(e.target.value.replace(/\D/g,""))}/></label><label>YOUR NICKNAME<input maxLength="24" placeholder="Choose a nickname" value={nickname} onChange={(e)=>setNickname(e.target.value)}/></label><div className="avatar-auto-note"><span className="avatar-auto-icon">✦</span><span><strong>Your game character is assigned automatically.</strong><small>Join the game to discover your Siita character!</small></span><span className="avatar-auto-preview" aria-hidden="true">🦊 🐼 🐯</span></div><button className="primary-button" disabled={busy || pin.length!==6 || nickname.trim().length<2}>{busy ? "Joining…" : "Join game →"}</button></form>
        </section><footer className="footer"><span>© {new Date().getFullYear()} Siita</span><span>Made for curious minds.</span></footer></>}

      {view === "admin-login" && <section className="center-stage"><form className="surface-card auth-card" onSubmit={login}><div className="eyebrow">SIITA CONTROL ROOM</div><h2>Welcome back.</h2><p>Sign in to manage quizzes and questions.</p><label>ADMIN EMAIL<input type="email" required value={email} onChange={(e)=>setEmail(e.target.value)} placeholder="admin@siita.app"/></label><label>PASSWORD<input type="password" required value={password} onChange={(e)=>setPassword(e.target.value)} placeholder="Your password"/></label><button className="primary-button" disabled={busy}>{busy ? "Signing in…" : "Sign in →"}</button>{message && <p className="notice">{message}</p>}</form></section>}

      {view === "admin" && <section className="workspace"><div className="workspace-heading"><div><div className="eyebrow">ADMIN WORKSPACE</div><h2>Your quiz library.</h2><p>Create quizzes, add questions and publish when ready.</p></div><div className="inline-actions"><button className="secondary-button" onClick={loadHistory}>Game history</button><button className="secondary-button" onClick={signOut}>Sign out</button><button className="primary-button" onClick={createQuiz}>＋ New quiz</button></div></div>
        {message && <p className="notice">{message}</p>}<div className="quiz-grid">{quizzes.map((quiz)=><article className="quiz-card" key={quiz.id}><div className="quiz-card-top"><span className="quiz-icon">✦</span><span className={quiz.is_published ? "status published":"status"}>{quiz.is_published ? "PUBLISHED":"DRAFT"}</span></div><h3>{quiz.title}</h3><p>{quiz.description || "A new Siita quiz ready for your questions."}</p><div className="quiz-meta">{quiz.question_count} questions · {quiz.category}</div><div className="quiz-actions"><button className="secondary-button" onClick={()=>openQuiz(quiz)}>Edit questions</button><button className="secondary-button" onClick={()=>renameQuiz(quiz)}>Rename</button><button className="secondary-button" onClick={()=>togglePublish(quiz)}>{quiz.is_published ? "Unpublish":"Publish"}</button><button className="secondary-button" onClick={()=>deleteQuiz(quiz)}>Delete</button><button className="play-button" disabled={!quiz.is_published || !quiz.question_count} onClick={()=>hostGame(quiz)}>Host →</button></div></article>)}
        {!quizzes.length && <div className="empty-state"><span>✦</span><h3>Your first quiz starts here.</h3><p>Create a quiz, add a few questions and publish it to host a live game.</p><button className="primary-button" onClick={createQuiz}>Create your first quiz</button></div>}</div>
      </section>}

      {view === "history" && <section className="workspace"><button className="text-button" onClick={()=>setView("admin")}>← Back to workspace</button><div className="workspace-heading"><div><div className="eyebrow">GAME ARCHIVE</div><h2>Past games.</h2><p>Review recent sessions, player counts and top scores.</p></div></div><div className="history-list">{sessions.map((session)=><article className="history-row" key={session.id}><div><strong>{session.quiz_title}</strong><p>PIN {session.pin} · {new Date(session.created_at).toLocaleString()}</p></div><span>{session.player_count} players</span><b>{Number(session.top_score).toLocaleString()} pts</b><span className="status">{session.status.toUpperCase()}</span><button className="secondary-button" onClick={()=>openSession(session)}>View</button></article>)}{!sessions.length && <div className="empty-state"><h3>No games yet.</h3><p>Completed games will appear here.</p></div>}</div></section>}

      {view === "history-detail" && sessionDetail && <section className="workspace"><button className="text-button" onClick={()=>setView("history")}>← Back to game history</button><div className="workspace-heading"><div><div className="eyebrow">SESSION REPORT · PIN {sessionDetail.session.pin}</div><h2>{sessionDetail.session.quiz_title}</h2><p>{new Date(sessionDetail.session.created_at).toLocaleString()} · {sessionDetail.session.status}</p></div></div><div className="report-grid"><div className="question-list"><h3>Final leaderboard</h3>{sessionDetail.players.map((player,index)=><div className="leader-row" key={player.id}><span className="leader-rank">{index+1}</span><strong>{player.nickname}</strong><span>{Number(player.score).toLocaleString()} pts · {player.correct_answers||0}/{player.total_answers||0} correct · 🔥 {player.best_streak||0} streak</span></div>)}{!sessionDetail.players.length && <p className="muted">No players joined this session.</p>}</div><div className="question-list"><h3>Answer log</h3>{sessionDetail.answers.map((answer)=><div className="answer-log" key={answer.id}><strong>{answer.nickname}</strong><p>{answer.question_text}</p><span>{answer.selected_option || "No answer"} · {answer.is_correct ? "Correct" : "Incorrect"} · {answer.points_awarded} pts</span></div>)}{!sessionDetail.answers.length && <p className="muted">No answers were recorded.</p>}</div></div></section>}

      {view === "quiz-editor" && activeQuiz && <section className="workspace"><button className="text-button" onClick={()=>setView("admin")}>← Back to quiz library</button><div className="workspace-heading"><div><div className="eyebrow">QUESTION BUILDER</div><h2>{activeQuiz.title}</h2><p>{questions.length} questions in this quiz.</p></div></div><div className="editor-layout"><form className="surface-card question-form" onSubmit={saveQuestion}><h3>{editingQuestionId ? "Edit question" : "Add a question"}</h3><label>QUESTION<input required value={questionForm.question_text} onChange={(e)=>setQuestionForm({...questionForm,question_text:e.target.value})} placeholder="Type your question"/></label><label>QUESTION TYPE<select value={questionForm.question_type} onChange={(e)=>setQuestionForm({...questionForm,question_type:e.target.value})}><option value="multiple_choice">Multiple choice</option><option value="image_choice">Image question + choices</option><option value="slider">Slider — estimate a number</option><option value="pin">Pin the location on an image</option><option value="true_false">True or false</option><option value="short_answer">Type your answer</option></select></label>{["image_choice","pin"].includes(questionForm.question_type) && <><label>IMAGE URL<input type="url" value={questionForm.image_url} onChange={(e)=>setQuestionForm({...questionForm,image_url:e.target.value})} placeholder="Paste an image URL or upload below"/><small className="field-help">You can paste a public HTTPS image URL or upload an image (JPG, PNG, WEBP or GIF, up to 5 MB).</small></label><label>UPLOAD IMAGE<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={uploadQuestionImage}/></label></>}{questionForm.question_type==="image_choice" && questionForm.image_url && <div className="image-question-preview"><img src={questionForm.image_url.startsWith("/") ? API+questionForm.image_url : questionForm.image_url} alt="Question preview"/></div>}{questionForm.question_type==="pin" && <div className="pin-builder"><p>Click the image where the correct location is. The marker shows the answer players should find.</p>{questionForm.image_url && <div className="pin-image-wrap pin-builder-image" onClick={setPinTarget}><img src={questionForm.image_url.startsWith("/") ? API+questionForm.image_url : questionForm.image_url} alt="Click to set correct pin location"/><span className="pin-marker correct-pin" style={{left:questionForm.pin_x+"%",top:questionForm.pin_y+"%"}}>✦</span></div>}<small className="field-help">Correct position: {Number(questionForm.pin_x).toFixed(1)}%, {Number(questionForm.pin_y).toFixed(1)}%</small></div>}{questionForm.question_type==="slider" && <div className="special-question-fields"><div className="form-row"><label>SLIDER MINIMUM<input type="number" required value={questionForm.slider_min} onChange={(e)=>setQuestionForm({...questionForm,slider_min:e.target.value})}/></label><label>SLIDER MAXIMUM<input type="number" required value={questionForm.slider_max} onChange={(e)=>setQuestionForm({...questionForm,slider_max:e.target.value})}/></label></div><label>CORRECT VALUE<input type="number" required value={questionForm.correct_value} onChange={(e)=>setQuestionForm({...questionForm,correct_value:e.target.value})}/></label><small className="field-help">Players earn more points when their estimate is closer to the correct value.</small></div>}{["multiple_choice","image_choice"].includes(questionForm.question_type) && <>{["a","b","c","d"].map((key,i)=><label key={key}>OPTION {key.toUpperCase()}<input required value={questionForm["option_"+key]} onChange={(e)=>setQuestionForm({...questionForm,["option_"+key]:e.target.value})} placeholder={"Answer option "+(i+1)}/></label>)}<label>CORRECT ANSWER<select value={questionForm.correct_option} onChange={(e)=>setQuestionForm({...questionForm,correct_option:e.target.value})}>{["A","B","C","D"].map((v)=><option key={v}>{v}</option>)}</select></label></>}{questionForm.question_type==="true_false" && <label>CORRECT ANSWER<select value={questionForm.correct_option} onChange={(e)=>setQuestionForm({...questionForm,correct_option:e.target.value})}><option value="T">True</option><option value="F">False</option></select></label>}{questionForm.question_type==="short_answer" && <label>ACCEPTED ANSWERS<input required value={questionForm.accepted_answers} onChange={(e)=>setQuestionForm({...questionForm,accepted_answers:e.target.value})} placeholder="e.g. Kampala, Kampala City"/><small className="field-help">Separate alternative correct spellings or answers with commas. Answers are checked without case sensitivity.</small></label>}<label>ANSWER EXPLANATION (OPTIONAL)<textarea rows="3" maxLength="1000" value={questionForm.explanation} onChange={(e)=>setQuestionForm({...questionForm,explanation:e.target.value})} placeholder="Explain why this answer is correct. Players see this after the timer ends."/></label><label>DIFFICULTY<select value={questionForm.difficulty} onChange={(e)=>setQuestionForm({...questionForm,difficulty:e.target.value})}><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select></label><div className="form-row"><label>SECONDS<select value={questionForm.time_limit} onChange={(e)=>setQuestionForm({...questionForm,time_limit:Number(e.target.value)})}>{[5,10,15,20,30,45,60].map(v=><option key={v}>{v}</option>)}</select></label><label>MAX POINTS<input type="number" min="100" max="5000" value={questionForm.points} onChange={(e)=>setQuestionForm({...questionForm,points:Number(e.target.value)})}/></label></div><button type="button" className="secondary-button" onClick={()=>setPreviewOpen((open)=>!open)}>{previewOpen ? "Hide preview" : "Preview as a player"}</button>{previewOpen && <div className="question-preview-card"><span className="eyebrow">PLAYER PREVIEW</span><h3>{questionForm.question_text || "Your question will appear here"}</h3>{questionForm.image_url && <img src={questionForm.image_url.startsWith("/") ? API+questionForm.image_url : questionForm.image_url} alt="Question preview"/>}{["multiple_choice","image_choice"].includes(questionForm.question_type) && ["a","b","c","d"].map((key,i)=><div className="preview-answer" key={key}><b>{["▲","◆","●","■"][i]}</b>{questionForm["option_"+key] || "Answer option"}</div>)}{questionForm.question_type==="true_false" && <><div className="preview-answer">True</div><div className="preview-answer">False</div></>}{questionForm.question_type==="slider" && <div className="preview-answer">Slider · {questionForm.slider_min} to {questionForm.slider_max}</div>}{questionForm.question_type==="short_answer" && <div className="preview-answer">Players type their answer</div>}{questionForm.question_type==="pin" && <div className="preview-answer">Players tap the image to place a pin</div>}<small>{questionForm.time_limit} seconds · Up to {questionForm.points} points</small></div>}<button className="primary-button" disabled={busy}>{busy ? "Saving…" : editingQuestionId ? "Save changes" : "＋ Add question"}</button>{editingQuestionId && <button type="button" className="secondary-button" onClick={cancelQuestionEdit}>Cancel edit</button>}{message && <p className="notice">{message}</p>}</form><div className="question-list"><div className="question-list-heading"><h3>Questions</h3><div className="import-actions"><button className="secondary-button" type="button" onClick={toggleQuestionBank}>{bankOpen ? "Close question bank" : "Question bank"}</button><a className="template-link" href="https://raw.githubusercontent.com/bulasio3/siita/main/docs/question-import-template.csv" target="_blank" rel="noreferrer">Download template</a><label className="import-button">Import CSV / Excel<input type="file" accept=".csv,.xlsx" onChange={importQuestions} hidden /></label></div></div>{bankOpen && <div className="import-preview bank-panel">
  <div className="question-list-heading"><div><strong>Reusable question bank</strong><p className="muted">Select individual questions or randomly choose a set, then add them together.</p></div><span className="status">{bankItems.length} found</span></div>
  <div className="bank-filters">
    <input aria-label="Search questions" placeholder="Search question text…" value={bankFilters.search} onChange={(e)=>setBankFilters({...bankFilters,search:e.target.value})}/>
    <select aria-label="Filter by category" value={bankFilters.category} onChange={(e)=>setBankFilters({...bankFilters,category:e.target.value})}><option value="">All categories</option>{bankCategories.map((category)=><option key={category} value={category}>{category}</option>)}</select>
    <select aria-label="Filter by difficulty" value={bankFilters.difficulty} onChange={(e)=>setBankFilters({...bankFilters,difficulty:e.target.value})}><option value="">All difficulties</option><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select>
    <select aria-label="Filter by question type" value={bankFilters.type} onChange={(e)=>setBankFilters({...bankFilters,type:e.target.value})}><option value="">All types</option><option value="multiple_choice">Multiple choice</option><option value="image_choice">Image choice</option><option value="slider">Slider</option><option value="pin">Pin</option><option value="true_false">True / False</option><option value="short_answer">Short answer</option></select>
    <button className="secondary-button" type="button" onClick={()=>{setSelectedBankIds([]);loadQuestionBank();}}>Apply filters</button>
  </div>
  <div className="bank-bulk-tools"><label>Random questions <input type="number" min="1" max="100" value={randomBankCount} onChange={(e)=>setRandomBankCount(e.target.value)}/></label><button className="secondary-button" type="button" disabled={!bankItems.length} onClick={selectRandomBankQuestions}>Select random</button><button className="secondary-button" type="button" onClick={()=>setSelectedBankIds(bankItems.map((item)=>item.id))} disabled={!bankItems.length}>Select all shown</button><button className="secondary-button" type="button" onClick={()=>setSelectedBankIds([])} disabled={!selectedBankIds.length}>Clear selection</button><button className="primary-button" type="button" onClick={addSelectedBankQuestions} disabled={!selectedBankIds.length}>＋ Add selected ({selectedBankIds.length})</button></div>
  {bankItems.map((item)=><article className="question-item bank-question" key={item.id}><label className="bank-select"><input type="checkbox" checked={selectedBankIds.includes(item.id)} onChange={()=>toggleBankSelection(item.id)}/></label><div className="bank-question-copy"><strong>{item.question_data.question_text}</strong><p>{item.category} · {item.difficulty} · {item.question_type.replaceAll("_"," ")}</p></div><div className="inline-actions"><button className="secondary-button" type="button" onClick={()=>editBankCategory(item)}>Edit category</button><button className="icon-button" type="button" title="Remove from bank" onClick={()=>deleteBankQuestion(item)}>×</button></div></article>)}
  {!bankItems.length && <p className="muted">No saved questions match these filters. Save a question from a quiz to start your bank.</p>}
</div>}{importPreview && <div className="import-preview"><div><strong>Import preview</strong><p>{importPreview.valid_count} valid questions · {importPreview.skipped_count} rows will be skipped</p></div>{importPreview.preview.map((item,index)=><div className="preview-question" key={index}><b>{index+1}. {item.question_text}</b><span>A. {item.option_a} · B. {item.option_b} · C. {item.option_c} · D. {item.option_d}</span><small>Correct option: {item.correct_option}</small></div>)}<div className="inline-actions"><button className="secondary-button" onClick={()=>{setImportPreview(null);setPendingImportFile(null);}}>Cancel</button><button className="primary-button" disabled={busy} onClick={confirmImport}>{busy ? "Importing…" : "Confirm import"}</button></div></div>}{questions.map((q,i)=><article className="question-item" key={q.id}><span className="question-index">{String(i+1).padStart(2,"0")}</span><div><strong>{q.question_text}</strong><p>{q.time_limit}s · {q.question_type==="slider" ? "Slider · Correct value: "+q.correct_value : q.question_type==="pin" ? "Pin the image location" : q.question_type==="image_choice" ? "Image question" : q.question_type==="true_false" ? "True / False · Correct: "+(q.correct_option==="T"?"True":"False") : q.question_type==="short_answer" ? "Type answer · "+(q.accepted_answers||[]).join(", ") : "Multiple choice · Correct: "+q.correct_option}</p></div><div className="inline-actions"><button className="icon-button" disabled={i===0} title="Move up" onClick={()=>moveQuestion(i,-1)}>↑</button><button className="icon-button" disabled={i===questions.length-1} title="Move down" onClick={()=>moveQuestion(i,1)}>↓</button><button className="secondary-button" onClick={()=>saveQuestionToBank(q)}>Save to bank</button><button className="secondary-button" onClick={()=>editQuestion(q)}>Edit</button><button className="icon-button" onClick={()=>deleteQuestion(q)}>×</button></div></article>)}{!questions.length && <p className="muted">No questions yet. Add your first one.</p>}</div></div></section>}

      {view === "host-lobby" && <section className="center-stage"><div className="surface-card game-card"><div className="eyebrow">YOUR GAME IS READY</div><h2>Share the PIN.</h2><p>{activeQuiz?.title}</p><div className="pin-display">{gamePin}</div><div className="join-qr-panel"><div className="join-qr-frame"><img src={`https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=12&data=${encodeURIComponent(`${window.location.origin}/?pin=${gamePin}`)}`} alt="QR code to join this Siita game" /></div><div className="join-qr-copy"><strong>Scan to join</strong><p>Players can scan this code with their phone camera. Siita will open with the game PIN already filled in.</p><a href={`https://siita-five.vercel.app/?pin=${gamePin}`} target="_blank" rel="noreferrer">Open player join page ↗</a></div></div><p className="muted">Or visit Siita and enter the six-digit PIN manually.</p><div className="host-control-panel"><div className="host-progress-heading"><strong>PLAYER JOINING</strong><span>{acceptingPlayers ? "Open" : "Closed"}</span></div><p className="muted">{acceptingPlayers ? "Players with the PIN can join." : "New players are blocked from joining."}</p><button className="secondary-button" onClick={toggleJoining}>{acceptingPlayers ? "Close joining" : "Reopen joining"}</button></div><div className="player-chips">{players.map((p)=><span className="lobby-player-chip" key={p.id}><PlayerAvatar avatarId={p.avatar_id}/>{p.nickname}{p.connected === false ? " · reconnecting" : ""}<button className="remove-player-button" title={"Remove "+p.nickname} onClick={()=>removePlayer(p)}>×</button></span>)}{!players.length && <span>Waiting for players…</span>}</div><div className="game-card-footer"><span>{players.length} players joined</span><div className="inline-actions"><button className="secondary-button" onClick={endGame}>Cancel room</button><button className="primary-button" onClick={startGame} disabled={!players.length}>Start game →</button></div></div>{message && <p className="notice">{message}</p>}</div></section>}

      {["host-question","player-question"].includes(view) && currentQuestion && <section className="center-stage"><div className="surface-card live-question-card"><div className="live-question-top"><span>QUESTION {currentQuestion.question_number} / {currentQuestion.total_questions}</span><strong className={secondsLeft <= 5 && !gamePaused ? "countdown-clock countdown-urgent" : "countdown-clock"}>{gamePaused ? "PAUSED" : secondsLeft+"s"}</strong></div><div className="timer-track"><span style={{width:`${Math.max(0,secondsLeft/currentQuestion.time_limit*100)}%`}}/></div><h2>{currentQuestion.question_text}</h2><div className="question-meta"><span>{(currentQuestion.difficulty||"medium").toUpperCase()}</span><span>{currentQuestion.points} points</span></div>{currentQuestion.image_url && currentQuestion.question_type!=="pin" && <img className="question-image" src={(currentQuestion.image_url.startsWith("/") ? API+currentQuestion.image_url : currentQuestion.image_url)} alt="Question visual"/>}{currentQuestion.question_type==="slider" ? <div className="live-slider"><div className="slider-range-labels"><span>{currentQuestion.slider_min}</span><strong>{view==="player-question" ? sliderAnswer : "Make your best estimate"}</strong><span>{currentQuestion.slider_max}</span></div>{view==="player-question" ? <><input className="answer-slider" type="range" min={currentQuestion.slider_min} max={currentQuestion.slider_max} step={(currentQuestion.slider_max-currentQuestion.slider_min)/100 || 1} value={sliderAnswer} disabled={answerLocked || gamePaused || secondsLeft===0} onChange={(e)=>setSliderAnswer(Number(e.target.value))}/><button className="primary-button" disabled={answerLocked || gamePaused || secondsLeft===0} onClick={()=>submitAnswer({value:sliderAnswer})}>{answerLocked ? "Answer locked" : "Lock my estimate"}</button></> : <div className="host-slider-track"><span>Players are estimating a value between {currentQuestion.slider_min} and {currentQuestion.slider_max}.</span></div>}</div>: currentQuestion.question_type==="short_answer" ? <div className="live-slider"><label>YOUR ANSWER<input maxLength="160" value={shortAnswer} disabled={answerLocked || gamePaused || secondsLeft===0} onChange={(e)=>setShortAnswer(e.target.value)} placeholder="Type your answer"/></label><button className="primary-button" disabled={!shortAnswer.trim() || answerLocked || gamePaused || secondsLeft===0} onClick={()=>submitAnswer({text:shortAnswer})}>{answerLocked ? "Answer locked" : "Submit answer"}</button></div>: currentQuestion.question_type==="pin" ? <div className="pin-question"><div className="pin-image-wrap" onClick={view==="player-question" ? setPlayerPin : undefined}><img src={currentQuestion.image_url.startsWith("/") ? API+currentQuestion.image_url : currentQuestion.image_url} alt="Pin the correct location"/>{pinSelection && view==="player-question" && <span className="pin-marker" style={{left:pinSelection.x+"%",top:pinSelection.y+"%"}}>📍</span>}</div>{view==="player-question" ? <><p className="muted">{pinSelection ? "Pin placed. You can tap the image again to move it." : "Tap the image to place your pin."}</p><button className="primary-button" disabled={!pinSelection || answerLocked || gamePaused || secondsLeft===0} onClick={()=>submitAnswer(pinSelection)}>{answerLocked ? "Pin locked" : "Submit pin"}</button></> : <p className="muted">Players tap the image to place their pin.</p>}</div>: <div className={"live-options " + (view==="player-question" || !showAnswerText ? "colors-only" : "")}>{currentQuestion.options.map((option,index)=><button key={option.key} disabled={view==="host-question" || answerLocked || gamePaused || secondsLeft===0} className={"live-option option-" + "abcd"[index]} onClick={()=>submitAnswer({option:option.key})}><b>{view==="player-question" && currentQuestion.question_type!=="true_false" ? ["▲","◆","●","■"][index] : option.key}</b>{(view==="host-question" && showAnswerText) || currentQuestion.question_type==="true_false" ? <span>{option.text}</span> : null}</button>)}</div>}{view==="host-question" ? <><div className="host-live-progress"><div className="host-progress-heading"><strong>LIVE ANSWER PROGRESS</strong><span>{answerProgress.answered_count} / {answerProgress.player_count || players.length} answered</span></div><div className="host-progress-track"><span style={{width:((answerProgress.player_count || players.length) ? (answerProgress.answered_count/(answerProgress.player_count || players.length))*100 : 0)+"%"}}/></div><small>{Math.max(0,(answerProgress.player_count || players.length)-answerProgress.answered_count)} players still thinking · answers stay hidden until time runs out</small></div><div className="host-control-panel"><div className="host-control-heading"><strong>HOST CONTROLS</strong><span>{gamePaused ? "Game paused" : "Live question"}</span></div><div className="inline-actions"><button className="secondary-button" onClick={togglePause}>{gamePaused ? "▶ Resume" : "Ⅱ Pause"}</button><button className="secondary-button" onClick={addGameTime}>＋10 seconds</button><button className="secondary-button" onClick={skipQuestion}>Skip question →</button><button className="secondary-button" onClick={sendAnnouncement}>📣 Announce</button><button className="secondary-button" onClick={endGame}>End game</button></div><div className="host-player-management"><strong>PLAYERS · {players.length}</strong>{players.map((player)=><span key={player.id}><PlayerAvatar avatarId={player.avatar_id}/>{player.nickname}<button className="remove-player-button" onClick={()=>removePlayer(player)} title={"Remove "+player.nickname}>×</button></span>)}</div></div></> : <p className="answer-status">{answerLocked ? <><strong>Answer submitted.</strong><span>Your answer is locked. The correct answer will be revealed when the timer ends.</span></> : secondsLeft===0 ? "Time is up! The answer will be revealed shortly." : "Choose your answer before time runs out."}</p>}</div></section>}

      {["host-results","player-results"].includes(view) && <section className="center-stage"><div className="surface-card game-card"><div className="eyebrow">QUESTION RESULTS</div><h2>{gameResults?.question_type==="slider" ? "The correct value was "+gameResults?.correct_value+"." : gameResults?.question_type==="pin" ? "Here was the correct location." : gameResults?.question_type==="true_false" ? "The correct answer was "+(gameResults?.correct_option==="T"?"True":"False")+"." : gameResults?.question_type==="short_answer" ? "Accepted answer: "+(gameResults?.accepted_answers?.[0]||"") : "The correct answer was "+gameResults?.correct_option+"."}</h2>{gameResults?.explanation && <p className="answer-explanation"><strong>Why?</strong> {gameResults.explanation}</p>}{view==="player-results" && personalResult && <div className={"personal-score-result reaction-result "+(personalResult.is_correct ? "reaction-correct" : "reaction-wrong")} aria-live="polite"><div className="reaction-burst" aria-hidden="true"><i>✦</i><i>✧</i><i>●</i><i>✦</i><i>◆</i></div><PlayerAvatar avatarId={avatarId} size="large" reaction={personalResult.is_correct ? "happy" : "oops"}/><strong>{personalResult.is_correct ? "Brilliant! You got it!" : "So close! Keep going!"}</strong><span>+{Number(personalResult.points_awarded).toLocaleString()} points</span>{personalResult.streak_bonus > 0 && <b>🔥 +{Number(personalResult.streak_bonus).toLocaleString()} streak bonus</b>}<small>{personalResult.is_correct ? "That answer was spot on." : "Every question is another chance to climb."}</small><small>Current streak: {personalResult.current_streak} · Best streak: {personalResult.best_streak}</small></div>}{gameResults?.question_type==="pin" && gameResults?.image_url && <div className="pin-image-wrap result-pin-image"><img src={gameResults.image_url.startsWith("/") ? API+gameResults.image_url : gameResults.image_url} alt="Correct location"/><span className="pin-marker correct-pin" style={{left:gameResults.pin_x+"%",top:gameResults.pin_y+"%"}}>📍</span></div>}<p>{gameResults?.correct_count} of {gameResults?.player_count} players got it right.</p><Leaderboard rows={leaderboardRows} movement={leaderboardMovement}/>{view==="host-results" ? <><div className="host-control-panel"><div className="host-control-heading"><strong>HOST CONTROLS</strong><span>Manage this room</span></div><div className="inline-actions"><button className="secondary-button" onClick={sendAnnouncement}>📣 Announce</button><button className="secondary-button" onClick={endGame}>End game</button></div><div className="host-player-management"><strong>PLAYERS · {players.length}</strong>{players.map((player)=><span key={player.id}><PlayerAvatar avatarId={player.avatar_id}/>{player.nickname}<button className="remove-player-button" onClick={()=>removePlayer(player)} title={"Remove "+player.nickname}>×</button></span>)}</div></div><button className="primary-button" onClick={nextQuestion}>Next question →</button></> : <p className="muted">Waiting for the host to continue…</p>}</div></section>}

      {["host-podium","player-podium"].includes(view) && <section className="center-stage"><div className="surface-card game-card"><div className="eyebrow">GAME COMPLETE</div><div className="confetti" aria-hidden="true"><span>✦</span><span>◆</span><span>✦</span><span>●</span><span>✦</span><span>◆</span></div><div className="podium-icon">🏆</div><h2>What a game!</h2><p>Here is the final Siita leaderboard.</p><div className="podium-winners">{leaderboardRows.slice(0,3).map((player,index)=><div className={`podium-winner place-${index+1} ${index===0 ? "winner-celebration" : "podium-arrive"}`} key={player.id}><span>{["🥇","🥈","🥉"][index]}</span><PlayerAvatar avatarId={player.avatar_id} size="large"/><strong>{player.nickname}</strong><small>{Number(player.score).toLocaleString()} pts</small></div>)}</div><Leaderboard rows={leaderboardRows}/><button className="primary-button" onClick={backHome}>Back to Siita home</button></div></section>}

      {view === "player" && <section className="center-stage"><div className="surface-card game-card"><div className="eyebrow">YOU ARE IN</div><h2 className="player-welcome"><PlayerAvatar avatarId={avatarId} size="large"/><span>Welcome, {nickname}!</span></h2><p>{playerTitle}</p><div className="pin-display small-pin">{gamePin || pin}</div><p className="muted">The host will start the game shortly. Keep this screen open.</p></div></section>}
      {announcement && ["host-lobby","host-question","host-results","player","player-question","player-results"].includes(view) && <div className="live-announcement" role="status">📣 {announcement}</div>}{message && view!=="admin-login" && view!=="admin" && view!=="quiz-editor" && <p className="global-notice">{message}</p>}
    </main>
  );
}

function PlayerAvatar({ avatarId, size = "normal", reaction = "" }) {
  const avatar = playerAvatars.find((item) => item.id === avatarId) || playerAvatars[0];
  return <span className={"player-avatar avatar-character-"+avatar.id+" avatar-tone-"+avatar.tone+" avatar-size-"+size+(reaction ? " avatar-reaction-"+reaction : "")} role="img" aria-label={avatar.name+" avatar"}><span>{avatar.face}</span>{reaction && <i aria-hidden="true">{reaction==="happy" ? "✦" : "!"}</i>}</span>;
}

function Leaderboard({ rows, movement = {} }) {
  return <div className="leaderboard">{rows.map((row,index)=><div className={"leader-row "+(movement[String(row.id)] || "")} key={row.id}><span className="leader-rank">{index===0?"👑":index+1}</span><PlayerAvatar avatarId={row.avatar_id}/><strong>{row.nickname}</strong><span>{row.score.toLocaleString()} pts{row.current_streak ? " · 🔥 "+row.current_streak+" in a row" : ""}{row.best_streak ? " · Best "+row.best_streak : ""}{row.total_answers ? " · "+Math.round((row.correct_answers/row.total_answers)*100)+"% accuracy" : ""}</span></div>)}</div>;
}

export default App;

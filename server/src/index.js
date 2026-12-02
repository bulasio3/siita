import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { initialiseDatabase, query, pool } from "./db.js";
import authRoutes from "./routes/auth.js";
import quizRoutes from "./routes/quizzes.js";
import historyRoutes from "./routes/history.js";
import { registerGameSockets, restoreActiveGames } from "./sockets/game.js";

const app = express();
// Render terminates public traffic at one trusted reverse-proxy hop. Trusting
// that hop lets rate limiting and request logging use the real client IP.
app.set("trust proxy", 1);
const httpServer = createServer(app);
const port = Number(process.env.PORT) || 5000;
const allowedOrigins = (process.env.CLIENT_URL || "http://localhost:5173").split(",").map((value) => value.trim());

app.use(helmet());
app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", async (_req, res) => {
  try {
    await query("SELECT 1");
    res.json({ status: "ok", database: "connected", app: "Siita API", message: "The Siita server and database are ready." });
  } catch (error) {
    console.error("Health check database query failed:", error.message);
    res.status(503).json({ status: "unavailable", database: "disconnected", app: "Siita API", message: "The database is not available." });
  }
});
app.use("/api/auth", authRoutes);
app.use("/api/quizzes", quizRoutes);
app.use("/api/history", historyRoutes);

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ message: "Something went wrong on the server." });
});

const io = new Server(httpServer, {
  cors: { origin: allowedOrigins, methods: ["GET", "POST"], credentials: true },
  maxHttpBufferSize: 1e6
});

registerGameSockets(io);

try {
  await initialiseDatabase();
  await restoreActiveGames(io);
} catch (error) {
  console.error("Database initialisation or game recovery failed:", error.message);
  process.exit(1);
}

httpServer.listen(port, () => console.log(`Siita API listening on port ${port}`));

const shutdown = (signal) => {
  console.log(`${signal} received. Closing Siita server...`);
  httpServer.close(async () => {
    await pool.end();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

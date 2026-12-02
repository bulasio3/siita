import "dotenv/config";
import express from "express";
import cors from "cors";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { initialiseDatabase } from "./db.js";
import authRoutes from "./routes/auth.js";
import quizRoutes from "./routes/quizzes.js";
import { registerGameSockets } from "./sockets/game.js";

const app = express();
const httpServer = createServer(app);
const port = Number(process.env.PORT) || 5000;
const allowedOrigins = (process.env.CLIENT_URL || "http://localhost:5173").split(",").map((value) => value.trim());

app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", app: "Siita API", message: "The Siita server is running." });
});
app.use("/api/auth", authRoutes);
app.use("/api/quizzes", quizRoutes);

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ message: "Something went wrong on the server." });
});

const io = new Server(httpServer, {
  cors: { origin: allowedOrigins, methods: ["GET", "POST"], credentials: true }
});

io.on("connection", (socket) => {
  console.log(`Socket connected: ${socket.id}`);
  socket.on("disconnect", () => console.log(`Socket disconnected: ${socket.id}`));
});

try {
  await initialiseDatabase();
} catch (error) {
  console.error("Database initialisation failed:", error.message);
  process.exit(1);
}

httpServer.listen(port, () => console.log(`Siita API listening on port ${port}`));

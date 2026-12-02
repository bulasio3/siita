import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { query } from "../db.js";
import { requireAdmin } from "../middleware/auth.js";
import rateLimit from "express-rate-limit";

const router = Router();
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: "draft-7", legacyHeaders: false, message: { message: "Too many sign-in attempts. Please try again in 15 minutes." } });

router.post("/login", loginLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    if (!email || !password) return res.status(400).json({ message: "Email and password are required." });

    const result = await query("SELECT id, email, password_hash FROM admins WHERE email = $1", [email]);
    const admin = result.rows[0];
    if (!admin || !(await bcrypt.compare(password, admin.password_hash))) {
      return res.status(401).json({ message: "Incorrect email or password." });
    }
    if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
      return res.status(500).json({ message: "Server authentication is not configured securely." });
    }

    const token = jwt.sign({ id: admin.id, email: admin.email, role: "admin" }, process.env.JWT_SECRET, { expiresIn: "8h" });
    return res.json({ token, admin: { id: admin.id, email: admin.email } });
  } catch (error) { return next(error); }
});

router.get("/me", requireAdmin, (req, res) => {
  res.json({ admin: { id: req.admin.id, email: req.admin.email } });
});

export default router;

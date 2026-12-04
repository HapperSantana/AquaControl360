import { Router } from "express";
import { pool } from "../config/database.js";

const router = Router();

router.get("/health", async (_req, res, next) => {
  try {
    const [rows] = await pool.query("SELECT 1 AS database_ok");
    return res.status(200).json({
      ok: true,
      api: "AquaControl 360",
      database: rows[0]?.database_ok === 1 ? "connected" : "unknown",
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    return next(error);
  }
});

export default router;

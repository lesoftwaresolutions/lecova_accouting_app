import { Router, type IRouter } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { AssistantQuestion } from "@workspace/contracts";
import { parse } from "../lib/http";
import { ctxOf, requireBusiness } from "../middlewares/auth";
import { answerQuestion } from "../services/assistant";

const router: IRouter = Router();

const limiter = rateLimit({
  windowMs: 60_000,
  limit: 30,
  keyGenerator: (req) => req.ctx?.profile.id ?? ipKeyGenerator(req.ip ?? "anon"),
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "rate_limited", message: "Please wait a moment before asking another question." },
});

// Read-only: the assistant never creates, edits or deletes records.
router.post("/assistant/ask", requireBusiness("read"), limiter, async (req, res) => {
  const { question } = parse(AssistantQuestion, req.body);
  res.json(await answerQuestion(ctxOf(req).business, question));
});

export default router;

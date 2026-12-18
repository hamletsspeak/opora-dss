import { readFileSync } from "node:fs";
import express from "express";
import { z } from "zod";
import { BenchmarkCorpus } from "../../shared/llm-eval/schema.js";
import { runBenchmark } from "../llm-eval/runner.js";
import { PROVIDER_IDS } from "../llm/registry.js";
import type { AppDeps } from "../deps.js";
import { asyncRoute, HttpError, rateLimit } from "../http/middleware.js";
import { parseBody } from "./schemas.js";
import { sessionFor } from "../accounts/session.js";

export function benchmarkRouter(deps: AppDeps) {
  const r = express.Router();
  const loadCorpus = () =>
    BenchmarkCorpus.parse(
      JSON.parse(
        readFileSync(
          new URL("../../data/llm-benchmark/cases.json", import.meta.url),
          "utf8",
        ),
      ),
    );
  r.get("/cases", (_req, res) => res.json(loadCorpus()));
  let running = false;
  r.post(
    "/",
    rateLimit(deps.config.llmRatePerMinute),
    express.json({ limit: deps.config.jsonLimit }),
    asyncRoute(async (req, res) => {
      const body = parseBody(
        z.strictObject({
          providers: z
            .array(
              z.enum(PROVIDER_IDS),
            )
            .min(1)
            .max(PROVIDER_IDS.length),
          case_ids: z.array(z.string().max(64)).min(1).max(36),
        }),
        req.body,
      );
      if (running)
        throw new HttpError(
          409,
          "Сравнение уже выполняется. Дождитесь завершения.",
          "benchmark_busy",
        );
      const corpus = loadCorpus();
      const selected = new Set(body.case_ids);
      const { llm, account } = sessionFor(req);
      if (account) {
        if (body.providers.some(id => id === 'mock' || !llm.registry.get(id)?.info.configured))
          throw new HttpError(400, 'Выберите доступную модель.', 'provider_unavailable');
        if (body.providers.length > 2 || body.providers.length * selected.size > 8)
          throw new HttpError(400, 'Выберите до двух моделей и до восьми обращений за раз.', 'benchmark_limit');
      }
      if (
        [...selected].some((id) => !corpus.cases.some((c) => c.case_id === id))
      )
        throw new HttpError(400, "Неизвестная постановка", "bad_request");
      running = true;
      try {
        res.json(
          await runBenchmark(
            llm,
            {
              ...corpus,
              cases: corpus.cases.filter((c) => selected.has(c.case_id)),
            },
            { providers: body.providers, app: deps.app },
          ),
        );
      } finally {
        running = false;
      }
    }),
  );
  return r;
}

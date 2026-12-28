// Build-time checks only. Neither package depends on the other to install or run.
import type * as Chat from "../frontend/src/contracts.js";
import type * as Lab from "../frontend/src/lab/types.js";
import type { SessionState, CriterionInput, McdmResult } from "../backend/shared/types.js";
import type { SensitivityReport } from "../backend/shared/engine/sensitivity.js";
import type { ExperimentRecord } from "../backend/server/experiments/types.js";

type Compatible<Expected, Actual extends Expected> = Actual;

export type HttpContracts = [
  Compatible<Chat.CriterionInput, CriterionInput>,
  Compatible<CriterionInput, Chat.CriterionInput>,
  Compatible<Chat.SessionState, SessionState>,
  Compatible<SessionState, Chat.SessionState>,
  Compatible<Chat.RankItem[], McdmResult["ranking"]>,
  Compatible<Chat.RankingSensitivity, NonNullable<McdmResult["sensitivity"]>>,
  Compatible<Chat.MethodAgreement, McdmResult["agreement"]>,
  Compatible<Lab.LabExperiment, ExperimentRecord>,
  Compatible<Lab.SensitivityReport, SensitivityReport>,
];

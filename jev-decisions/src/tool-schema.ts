import { z } from "zod";
import { DEFAULT_GENERIC_THRESHOLDS } from "./policies.ts";

export const POLICY_NAMES = ["none", "generic", "contextKeep", "routeModel", "safetyGate", "shouldContinue"] as const;
export const TURN_OUTCOMES = ["progress", "stalled", "error", "done"] as const;

export const TOOL_DESCRIPTION =
  "Use before committing to any bounded choice or yes/no proposition. Enumerate the options, one criterion each, and the fallback; Jev selects; apply the typed answer and write the artifact. A named policy is a shortcut for a recurring decision; generic covers everything else. Jev returns typed choices and probabilities.";

// z.record in zod 4 requires explicit key and value schemas.
const choiceQuestion = z.object({
  type: z.literal("choice"),
  instructions: z.string().min(1).describe("One question for Jev."),
  criteria: z
    .record(z.string(), z.string())
    .refine((criteria) => Object.keys(criteria).length > 0, {
      message: "choice questions need at least one criterion",
    })
    .describe("One criterion per option; each key is an option name."),
});

const scoreQuestion = z.object({
  type: z.literal("score"),
  instructions: z.string().min(1).describe("One graded judgment for Jev."),
  legend: z.array(z.string()).optional().describe("Labels for the score bands, lowest first."),
});

const noulQuestion = z.object({
  type: z.literal("noul"),
  instructions: z.string().min(1).describe("One yes/no proposition for Jev."),
});

export const questionSchema = z.discriminatedUnion("type", [choiceQuestion, scoreQuestion, noulQuestion]);

const genericChoiceDecision = z
  .object({
    kind: z.literal("choice"),
    id: z.string().min(1).describe("Unique key for this decision in decision.value."),
    instructions: z.string().min(1).describe("One question for Jev."),
    criteria: z
      .record(z.string(), z.string())
      .refine((criteria) => Object.keys(criteria).length > 0, {
        message: "generic choice decisions need at least one criterion",
      })
      .describe("One criterion per allowed option; each key is an option name. The fallback must be one of them."),
    fallback: z
      .string()
      .min(1)
      .describe("Option to use when confidence is below apply, the answer is unknown, or Jev is unavailable."),
    apply: z.number().min(0).max(1).optional().describe("Confidence threshold in 0..1. Default 0.7."),
  })
  .superRefine((decision, ctx) => {
    if (!Object.hasOwn(decision.criteria, decision.fallback)) {
      ctx.addIssue({
        code: "custom",
        message: "generic choice fallback must be one of its criteria",
        path: ["fallback"],
      });
    }
  });

const genericNoulDecision = z
  .object({
    kind: z.literal("noul"),
    id: z.string().min(1).describe("Unique key for this decision in decision.value."),
    instructions: z.string().min(1).describe("One proposition that resolves to true or false."),
    fallback: z.boolean().describe("Boolean to use in the middle probability band or on failure."),
    yes: z.number().min(0).max(1).optional().describe("Probability at or above which the value is true. Default 0.75."),
    no: z.number().min(0).max(1).optional().describe("Probability at or below which the value is false. Default 0.25."),
  })
  .superRefine((decision, ctx) => {
    const yes = decision.yes ?? DEFAULT_GENERIC_THRESHOLDS.noulYes;
    const no = decision.no ?? DEFAULT_GENERIC_THRESHOLDS.noulNo;
    if (yes <= no) {
      ctx.addIssue({
        code: "custom",
        message: "generic noul yes threshold must be greater than no threshold",
        path: ["yes"],
      });
    }
  });

export const genericDecisionSchema = z.discriminatedUnion("kind", [genericChoiceDecision, genericNoulDecision]);

export const contextItemSchema = z.object({
  id: z.string().min(1).describe("Stable id used in the question and the returned lists."),
  kind: z.enum(["message", "tool_call", "tool_result"]).describe("What this context item is."),
  pairId: z
    .string()
    .min(1)
    .optional()
    .describe("Shared by a tool call and its result; the pair always moves together."),
  pinned: z.boolean().optional().describe("Always keep; pinned items are not sent to Jev."),
});

export const factsSchema = z.object({
  items: z.array(contextItemSchema).optional().describe("Context candidates for contextKeep."),
  profiles: z.array(z.string().min(1)).optional().describe("Model profiles the runtime supports, for routeModel."),
  defaultProfile: z.string().min(1).optional().describe("Profile to use when routeModel is not confident."),
  profileHints: z.record(z.string(), z.string()).optional().describe("One-line hint per profile, for routeModel."),
  action: z.string().min(1).optional().describe("The action under review, for safetyGate."),
  reversible: z.boolean().optional().describe("True only when the action can be undone exactly."),
  destructive: z.boolean().optional().describe("True forces a deny regardless of Jev's answer."),
  lastTurn: z.enum(TURN_OUTCOMES).optional().describe("How the last turn ended, for shouldContinue."),
  decisions: z
    .array(genericDecisionSchema)
    .optional()
    .describe("Bound decisions for generic; one entry per independent decision."),
});

export const decideInputSchema = z
  .object({
    state: z
      .string()
      .min(1, "state is required")
      .max(24_000)
      .describe(
        "Minimum facts Jev needs to judge: goal, constraints, candidate content, last turn. Never the full transcript or a secret. Max 24,000 characters.",
      ),
    policy: z
      .enum(POLICY_NAMES)
      .default("none")
      .describe("generic for any bounded decision; a named policy only when it matches exactly; none for raw questions."),
    questions: z.record(z.string(), questionSchema).optional().describe("Raw typed questions, for policy none."),
    facts: factsSchema.optional().describe("Inputs for the chosen policy. A policy reads only the fields it names."),
  })
  .superRefine((input, ctx) => {
    if (input.policy === "none" && (!input.questions || Object.keys(input.questions).length === 0)) {
      ctx.addIssue({ code: "custom", message: "policy none requires at least one question", path: ["questions"] });
    }
    if (input.policy === "generic") {
      const decisions = input.facts?.decisions;
      if (!decisions || decisions.length === 0) {
        ctx.addIssue({ code: "custom", message: "generic requires facts.decisions", path: ["facts", "decisions"] });
      } else {
        const ids = new Set<string>();
        for (const [index, decision] of decisions.entries()) {
          if (ids.has(decision.id)) {
            ctx.addIssue({
              code: "custom",
              message: `generic decision id ${decision.id} is duplicated`,
              path: ["facts", "decisions", index, "id"],
            });
          }
          ids.add(decision.id);
        }
      }
    }
    if (input.policy === "contextKeep" && (!input.facts?.items || input.facts.items.length === 0)) {
      ctx.addIssue({ code: "custom", message: "contextKeep requires facts.items", path: ["facts", "items"] });
    }
    if (input.policy === "routeModel" && input.facts?.profiles && input.facts.profiles.length === 0) {
      ctx.addIssue({ code: "custom", message: "routeModel requires at least one profile", path: ["facts", "profiles"] });
    }
    if (input.policy === "safetyGate" && !input.facts?.action) {
      ctx.addIssue({ code: "custom", message: "safetyGate requires facts.action", path: ["facts", "action"] });
    }
    if (input.policy === "shouldContinue" && !input.facts?.lastTurn) {
      ctx.addIssue({ code: "custom", message: "shouldContinue requires facts.lastTurn", path: ["facts", "lastTurn"] });
    }
  });

export type DecideInput = z.infer<typeof decideInputSchema>;

export const decideInputShape = decideInputSchema.shape;

export const decideInputJsonSchema = z.toJSONSchema(decideInputSchema, { io: "input" });

import type {
  EngineInput,
  EngineOutput,
  Evidence,
} from '../types/engine';

import {
  UnderstandingEngine,
  type UnderstandingModel,
} from '../understanding/understanding-engine';

import {
  createTaskGraph,
  applyUnderstanding,
  updateGoalStatus,
} from '../state/task-graph';

import {
  planEvidenceForGoals,
} from './evidence-planner';

import {
  planToolsForGoals,
} from '../tools/tool-planner';

import {
  planToolArguments,
} from '../tools/tool-argument-planner';

import {
  planClarification,
} from '../tools/clarification-planner';

import {
  planConfirmation,
} from '../tools/confirmation-planner';

import {
  retrieveEvidence,
  retrieveSemanticPropertyKnowledge,
  noopPropertyKnowledgeSearch,
  type PropertyKnowledgeSearch,
} from '../knowledge/evidence-retriever';

import {
  resolveEvidence,
} from '../knowledge/evidence-resolver';

import {
  ResponseGenerator,
  type ResponseModel,
} from '../response/response-generator';

import {
  verifyAnswer,
} from '../verification/answer-verifier';

import {
  ToolExecutor,
} from '../tools/tool-executor';

import {
  InMemoryToolIdempotencyStore,
} from '../tools/idempotency-store';

import type {
  ToolIdempotencyStore,
} from '../tools/tool-contract';

import {
  ToolRegistry,
} from '../tools/tool-registry';

import {
  availabilityTool,
} from '../tools/availability-tool';

import {
  earlyCheckinTool,
} from '../tools/early-checkin-tool';

import {
  lateCheckoutTool,
} from '../tools/late-checkout-tool';

export interface ConciergeEngineDependencies {
  understandingModel: UnderstandingModel;
  responseModel: ResponseModel;
  toolRegistry?: ToolRegistry;
  idempotencyStore?: ToolIdempotencyStore;

  /**
   * Real-time semantic property-knowledge search.
   *
   * Defaults to a no-op that contributes no evidence and performs no
   * I/O, so existing callers (including all existing tests) remain
   * unaffected unless they explicitly opt in.
   */
  knowledgeSearch?: PropertyKnowledgeSearch;
}

export class ConciergeEngine {
  private readonly understandingEngine: UnderstandingEngine;
  private readonly responseGenerator: ResponseGenerator;
  private readonly toolExecutor: ToolExecutor;
  private readonly knowledgeSearch: PropertyKnowledgeSearch;

  constructor(
    dependencies: ConciergeEngineDependencies
  ) {
    this.understandingEngine =
      new UnderstandingEngine(
        dependencies.understandingModel
      );

    this.responseGenerator =
      new ResponseGenerator(
        dependencies.responseModel
      );

    this.knowledgeSearch =
      dependencies.knowledgeSearch ??
      noopPropertyKnowledgeSearch;

    const toolRegistry =
      dependencies.toolRegistry ??
      new ToolRegistry();

    if (!toolRegistry.has('check_availability')) {
      toolRegistry.register(
        availabilityTool
      );
    }

    if (!toolRegistry.has('request_early_checkin')) {
      toolRegistry.register(
        earlyCheckinTool
      );
    }

    if (!toolRegistry.has('request_late_checkout')) {
      toolRegistry.register(
        lateCheckoutTool
      );
    }

    const idempotencyStore =
      dependencies.idempotencyStore ??
      new InMemoryToolIdempotencyStore();

    this.toolExecutor =
      new ToolExecutor(
        toolRegistry,
        idempotencyStore
      );
  }

  async handle(
    input: EngineInput
  ): Promise<EngineOutput> {
    const understanding =
      await this.understandingEngine.understand({
        message: input.message,
        conversation: input.conversation.map(
          (turn) =>
            `${turn.role}: ${turn.content}`
        ),
        taskContext: input.taskGraph
          ? JSON.stringify(input.taskGraph)
          : undefined,
      });

    const currentGraph =
      input.taskGraph ?? createTaskGraph();

    const taskGraph =
      applyUnderstanding(
        currentGraph,
        understanding
      );

    console.log(
      '[DEBUG taskGraph after understanding]',
      JSON.stringify(taskGraph, null, 2)
    );

    /*
     * Resolve any guest confirmation produced by
     * the understanding layer.
     *
     * The confirmation planner is deterministic:
     * the LLM cannot directly authorize an action.
     */
    const confirmationPlan =
      planConfirmation(
        taskGraph,
        understanding.confirmation
      );

    const confirmedGoalIds = [
      ...(input.confirmedGoalIds ?? []),
      ...confirmationPlan.confirmedGoalIds,
    ];

    /*
     * Determine which operational tools are
     * relevant to the current goals.
     *
     * Planning is separate from execution.
     */
    const toolPlans =
      planToolsForGoals(
        taskGraph.goals
      );

    const clarificationPlans = [];
    const argumentPlans = [];

    /*
     * Keep a single task graph that can be updated
     * throughout the rest of the orchestration flow.
     */
    let updatedTaskGraph = taskGraph;

    for (const toolPlan of toolPlans) {
      if (!toolPlan.toolName) {
        continue;
      }

      const goal =
        taskGraph.goals.find(
          (item) =>
            item.id === toolPlan.goalId
        );

      if (!goal) {
        continue;
      }

      const argumentPlan =
        planToolArguments(
          goal,
          toolPlan.toolName,
          input.property.id
        );

      argumentPlans.push({
        goalId: goal.id,
        toolName: toolPlan.toolName,
        argumentPlan,
      });

      const clarification =
        planClarification(
          argumentPlan
        );

      if (clarification.required) {
        clarificationPlans.push({
          goalId: goal.id,
          clarification,
        });
      }
    }

    /*
     * Mark goals that require clarification.
     */
    if (clarificationPlans.length > 0) {
      for (const item of clarificationPlans) {
        updatedTaskGraph =
          updateGoalStatus(
            updatedTaskGraph,
            item.goalId,
            'clarifying'
          );
      }
    }

    /*
     * If every operational goal that needs processing
     * is blocked by clarification, answer deterministically.
     *
     * Do not call the response model here.
     *
     * This prevents the LLM from rewriting or weakening
     * a deterministic clarification requirement.
     *
     * If there are other independent goals that can still
     * be answered, continue through the normal pipeline.
     */
    const clarificationGoalIds =
      new Set(
        clarificationPlans.map(
          (item) => item.goalId
        )
      );

    const independentlyAnswerableGoals =
      updatedTaskGraph.goals.filter(
        (goal) =>
          !clarificationGoalIds.has(goal.id)
      );

    if (
      clarificationPlans.length > 0 &&
      independentlyAnswerableGoals.length === 0
    ) {
      const activeClarification =
        clarificationPlans.find(
          (item) =>
            item.goalId ===
            updatedTaskGraph.activeGoalId
        ) ?? clarificationPlans[0];

      const answer = {
        text:
          activeClarification.clarification.question,
        addressedGoalIds: [
          activeClarification.goalId,
        ],
        evidenceIds: [],
      };

      const verification =
        verifyAnswer({
          answer,
          goals: updatedTaskGraph.goals,
          evidence: [],
          activeGoalId:
            updatedTaskGraph.activeGoalId ??
            undefined,
        });

      return {
        answer,
        taskGraph: updatedTaskGraph,
        verification,
        toolPlans: toolPlans.map(
          (plan) => ({
            goalId: plan.goalId,
            toolName: plan.toolName,
            required: plan.required,
            reason: plan.reason,
          })
        ),
      };
    }

    /*
     * Retrieve deterministic property evidence.
     */
    const evidencePlans =
      planEvidenceForGoals(
        updatedTaskGraph.goals
      );

    const retrievedEvidence: Evidence[] = [];

    for (const plan of evidencePlans) {
      const goal =
        updatedTaskGraph.goals.find(
          (item) =>
            item.id === plan.goalId
        );

      if (!goal) {
        continue;
      }

      const result =
        retrieveEvidence(
          goal,
          plan,
          input.property
        );

      retrievedEvidence.push(
        ...result.evidence
      );

      /*
       * Real-time semantic retrieval over property_knowledge_base.
       *
       * Only invoked when the evidence plan actually requires
       * property_knowledge — availability/pricing/booking/etc. goals
       * never reach this branch.
       */
      if (
        plan.requirements.includes(
          'property_knowledge'
        )
      ) {
        const semanticEvidence =
          await retrieveSemanticPropertyKnowledge(
            goal,
            input.property.id,
            this.knowledgeSearch
          );

        retrievedEvidence.push(
          ...semanticEvidence
        );
      }
    }

    /*
     * Execute ready tools.
     *
     * ToolExecutor remains responsible for
     * deterministic policy and authorization.
     */
    const toolEvidence: Evidence[] = [];

    /*
     * Only genuinely operational goals are resolved
     * automatically after successful execution.
     *
     * Read-only tools provide evidence
     * but do not automatically close the goal.
     */
    const successfulActionGoalIds: string[] = [];

    const toolFailures: {
      goalId: string;
      toolName: string;
      error: string;
    }[] = [];

    const confirmationRequests: {
      goalId: string;
      toolName: string;
      reason: string;
    }[] = [];

    for (const planned of argumentPlans) {
      if (!planned.argumentPlan.ready) {
        continue;
      }

      const goal =
        updatedTaskGraph.goals.find(
          (item) =>
            item.id === planned.goalId
        );

      if (!goal) {
        continue;
      }

      const result =
        await this.toolExecutor.execute(
          planned.toolName,
          planned.argumentPlan.args,
          {
            propertyId:
              input.property.id,
            guestId:
              input.guest?.guestId,
            bookingId:
              input.booking?.id,
            executionId:
              `${input.requestId}:${planned.goalId}`,
          },
          {
            guestConfirmed:
              confirmedGoalIds.includes(
                planned.goalId
              ),
          }
        );

      console.log(
        '[DEBUG tool result]',
        planned.toolName,
        result
      );

      if (result.status === 'success') {
        if (result.evidence) {
          toolEvidence.push(
            ...result.evidence
          );
        }

        /*
         * State-changing and external operations
         * represent actual task execution.
         *
         * Read-only tools only provide evidence.
         */
        if (
          goal.kind === 'action' ||
          goal.kind === 'problem' ||
          goal.kind === 'complaint'
        ) {
          successfulActionGoalIds.push(
            goal.id
          );
        }
      } else if (
        result.status === 'needs_confirmation'
      ) {
        confirmationRequests.push({
          goalId: planned.goalId,
          toolName: planned.toolName,
          reason:
            result.error ??
            'Guest confirmation is required before this action.',
        });
      } else if (
        result.status === 'failed' ||
        result.status === 'not_allowed' ||
        result.status === 'not_found'
      ) {
        toolFailures.push({
          goalId: planned.goalId,
          toolName: planned.toolName,
          error:
            result.error ??
            `Tool ${result.status}.`,
        });
      }
    }

    /*
     * If a tool requires confirmation, pause that
     * specific goal instead of executing the action.
     *
     * Confirmation is a deterministic control decision.
     * The response model must not be allowed to claim
     * that the action was completed.
     *
     * Other independently answerable goals can still
     * receive their trusted evidence and be answered
     * in the same response.
     */
    if (confirmationRequests.length > 0) {
      const request =
        confirmationRequests.find(
          (item) =>
            item.goalId ===
            updatedTaskGraph.activeGoalId
        ) ?? confirmationRequests[0];

      const confirmationTaskGraph =
        updateGoalStatus(
          updatedTaskGraph,
          request.goalId,
          'clarifying'
        );

      const answer = {
        text:
          'Please confirm that you want me to proceed with this request.',
        addressedGoalIds: [
          request.goalId,
        ],
        evidenceIds: [],
      };

      const verification =
        verifyAnswer({
          answer,
          goals: confirmationTaskGraph.goals,
          evidence: [],
          activeGoalId:
            confirmationTaskGraph.activeGoalId ??
            undefined,
        });

      return {
        answer,
        taskGraph: confirmationTaskGraph,
        verification,
        toolPlans: toolPlans.map(
          (plan) => ({
            goalId: plan.goalId,
            toolName: plan.toolName,
            required: plan.required,
            reason: plan.reason,
          })
        ),
      };
    }

    /*
     * Update task state after successful operational
     * execution.
     */
    for (const goalId of successfulActionGoalIds) {
      updatedTaskGraph =
        updateGoalStatus(
          updatedTaskGraph,
          goalId,
          'resolved'
        );
    }

    /*
     * Update only the goals whose tools failed.
     */
    for (const failure of toolFailures) {
      updatedTaskGraph =
        updateGoalStatus(
          updatedTaskGraph,
          failure.goalId,
          'failed'
        );
    }

    /*
     * Combine all available evidence.
     */
    const allEvidence: Evidence[] = [
      ...retrievedEvidence,
      ...toolEvidence,
    ];

    const resolved =
      resolveEvidence(
        allEvidence
      );

    /*
     * Generate one natural response covering
     * the relevant goals.
     */
    const answer =
      await this.responseGenerator.generate({
        message: input.message,
        goals: updatedTaskGraph.goals,
        evidence: resolved.evidence,
        conversation:
          input.conversation.map(
            (turn) =>
              `${turn.role}: ${turn.content}`
          ),
      });

    /*
     * Independently verify the generated answer.
     */
    const verification =
      verifyAnswer({
        answer,
        goals: updatedTaskGraph.goals,
        evidence: resolved.evidence,
        activeGoalId:
          updatedTaskGraph.activeGoalId ??
          undefined,
      });

    return {
      answer,
      taskGraph: updatedTaskGraph,
      verification,
      toolPlans: toolPlans.map(
        (plan) => ({
          goalId: plan.goalId,
          toolName: plan.toolName,
          required: plan.required,
          reason: plan.reason,
        })
      ),
    };
  }
}

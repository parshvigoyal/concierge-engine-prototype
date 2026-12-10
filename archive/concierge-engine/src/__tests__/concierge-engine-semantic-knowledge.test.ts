import { describe, expect, it } from 'vitest';

import { ConciergeEngine } from '../orchestrator/concierge-engine';
import { getDemoProperty } from '../knowledge/property-store';
import type { PropertyKnowledgeSearch } from '../knowledge/evidence-retriever';
import type { Evidence } from '../types/engine';
import type { SearchResult } from '../../../src/lib/whatsapp/faq/search';

function makeUnderstandingModel(
  request: string,
  overrides: Partial<{
    dataNeeds: string[];
    capability: string;
    entities: Array<{ name: string; value: string; confidence: number }>;
  }> = {}
) {
  return {
    async understand() {
      return {
        originalMessage: request,
        goals: [
          {
            id: 'goal-1',
            request,
            kind: 'information',
            entities: overrides.entities ?? [],
            dataNeeds: overrides.dataNeeds ?? ['property_knowledge'],
            capability: overrides.capability ?? 'none',
            confirmationRequired: false,
            confidence: 0.99,
            status: 'new',
          },
        ],
        language: 'en',
        isFollowUp: false,
        references: [],
        topicShift: false,
        confidence: 'high',
      };
    },
  };
}

describe('ConciergeEngine — semantic property knowledge', () => {
  it('merges semantic evidence into the pool the response model receives', async () => {
    const stubResult: SearchResult = {
      content: 'The rooftop sunset yoga deck is open to all guests from 6 to 8 AM.',
      contentType: 'manual',
      similarity: 0.83,
    };

    const knowledgeSearch: PropertyKnowledgeSearch = {
      async search() {
        return [stubResult];
      },
    };

    let receivedEvidence: Evidence[] = [];

    const engine = new ConciergeEngine({
      understandingModel: makeUnderstandingModel(
        'Tell me about the sunset yoga deck.'
      ),
      responseModel: {
        async generate(input) {
          receivedEvidence = input.evidence;

          const semantic = input.evidence.find(
            (item) => item.source === 'property_knowledge' && item.id.startsWith('kb-')
          );

          return {
            text: 'The sunset yoga deck is open from 6 to 8 AM.',
            addressedGoalIds: ['goal-1'],
            evidenceIds: semantic ? [semantic.id] : [],
          };
        },
      },
      knowledgeSearch,
    });

    const result = await engine.handle({
      requestId: 'semantic-knowledge-001',
      message: 'Tell me about the sunset yoga deck.',
      property: getDemoProperty(),
      guest: {
        propertyId: 'demo-villa-001',
        preferences: {},
      },
      conversation: [],
    });

    const semanticEvidence = receivedEvidence.find((item) =>
      item.id.startsWith('kb-')
    );

    expect(semanticEvidence).toMatchObject({
      source: 'property_knowledge',
      content: stubResult.content,
      reference: 'property_knowledge_base.manual',
      confidence: 0.83,
      verified: true,
    });

    expect(result.answer.text).toBe(
      'The sunset yoga deck is open from 6 to 8 AM.'
    );
    expect(result.verification.passed).toBe(true);
  });

  it('remains safe and contributes no semantic evidence without a knowledgeSearch dependency', async () => {
    let receivedEvidence: Evidence[] = [];

    const engine = new ConciergeEngine({
      understandingModel: makeUnderstandingModel(
        'Tell me about the sunset yoga deck.'
      ),
      responseModel: {
        async generate(input) {
          receivedEvidence = input.evidence;

          return {
            text: "I don't have that information.",
            addressedGoalIds: ['goal-1'],
            evidenceIds: [],
          };
        },
      },
      // knowledgeSearch intentionally omitted — must default safely.
    });

    const result = await engine.handle({
      requestId: 'semantic-knowledge-default-001',
      message: 'Tell me about the sunset yoga deck.',
      property: getDemoProperty(),
      guest: {
        propertyId: 'demo-villa-001',
        preferences: {},
      },
      conversation: [],
    });

    expect(result.answer.text).toBe(
      "I don't have that information."
    );

    expect(
      receivedEvidence.some((item) => item.id.startsWith('kb-'))
    ).toBe(false);
  });

  it('never calls knowledge search for a live-data-only goal such as availability', async () => {
    const calls: Array<{ question: string; propertyId: string }> = [];

    const knowledgeSearch: PropertyKnowledgeSearch = {
      async search(question, propertyId) {
        calls.push({ question, propertyId });
        return [];
      },
    };

    const engine = new ConciergeEngine({
      understandingModel: makeUnderstandingModel(
        'Is the villa available from 2026-10-10 to 2026-10-12?',
        {
          dataNeeds: ['live_data'],
          capability: 'availability',
          entities: [
            { name: 'checkIn', value: '2026-10-10', confidence: 0.98 },
            { name: 'checkOut', value: '2026-10-12', confidence: 0.98 },
          ],
        }
      ),
      responseModel: {
        async generate(input) {
          return {
            text: 'Let me check that for you.',
            addressedGoalIds: ['goal-1'],
            evidenceIds: input.evidence.length > 0 ? [input.evidence[0].id] : [],
          };
        },
      },
      knowledgeSearch,
    });

    await engine.handle({
      requestId: 'semantic-knowledge-availability-001',
      message: 'Is the villa available from 2026-10-10 to 2026-10-12?',
      property: getDemoProperty(),
      guest: {
        propertyId: 'demo-villa-001',
        preferences: {},
      },
      conversation: [],
    });

    expect(calls).toEqual([]);
  });
});

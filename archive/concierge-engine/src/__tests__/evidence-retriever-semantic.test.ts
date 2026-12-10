import { describe, expect, it } from 'vitest';

import {
  noopPropertyKnowledgeSearch,
  retrieveSemanticPropertyKnowledge,
  type PropertyKnowledgeSearch,
} from '../knowledge/evidence-retriever';
import type { Goal } from '../types/engine';
import type { SearchResult } from '../../../src/lib/whatsapp/faq/search';

function makeGoal(
  request: string,
  overrides: Partial<Goal> = {}
): Goal {
  return {
    id: 'goal-1',
    request,
    kind: 'information',
    status: 'open',
    entities: {},
    dataNeeds: ['property_knowledge'],
    capability: 'none',
    confirmationRequired: false,
    evidenceIds: [],
    confidence: 1,
    ...overrides,
  };
}

function stubSearch(
  results: SearchResult[]
): PropertyKnowledgeSearch {
  return {
    async search() {
      return results;
    },
  };
}

describe('retrieveSemanticPropertyKnowledge', () => {
  it('maps SearchResult into the existing Evidence shape', async () => {
    const results: SearchResult[] = [
      {
        content: 'The property has free WiFi named PalmGrove_Guest.',
        contentType: 'wifi',
        similarity: 0.91,
      },
    ];

    const evidence = await retrieveSemanticPropertyKnowledge(
      makeGoal('What is the wifi?'),
      'real-property-id',
      stubSearch(results)
    );

    expect(evidence).toHaveLength(1);

    expect(evidence[0]).toMatchObject({
      source: 'property_knowledge',
      content: 'The property has free WiFi named PalmGrove_Guest.',
      reference: 'property_knowledge_base.wifi',
      confidence: 0.91,
      verified: true,
    });

    expect(typeof evidence[0].id).toBe('string');
    expect(evidence[0].id.length).toBeGreaterThan(0);
  });

  it('generates a unique id per result within one call', async () => {
    const results: SearchResult[] = [
      { content: 'Check-in is at 2 PM.', contentType: 'check_in_instructions', similarity: 0.88 },
      { content: 'Check-out is at 11 AM.', contentType: 'check_out_instructions', similarity: 0.81 },
    ];

    const evidence = await retrieveSemanticPropertyKnowledge(
      makeGoal('What time is check-in and check-out?'),
      'real-property-id',
      stubSearch(results)
    );

    expect(evidence).toHaveLength(2);

    const ids = evidence.map((item) => item.id);
    expect(new Set(ids).size).toBe(2);
  });

  it('preserves similarity as confidence without altering it', async () => {
    const results: SearchResult[] = [
      { content: 'Pets are not allowed.', contentType: 'manual', similarity: 0.7654321 },
    ];

    const evidence = await retrieveSemanticPropertyKnowledge(
      makeGoal('Can I bring my dog?'),
      'real-property-id',
      stubSearch(results)
    );

    expect(evidence[0].confidence).toBe(0.7654321);
  });

  it('returns [] and never throws when search returns no results', async () => {
    const evidence = await retrieveSemanticPropertyKnowledge(
      makeGoal('Is there a helipad?'),
      'real-property-id',
      stubSearch([])
    );

    expect(evidence).toEqual([]);
  });

  it('returns [] for the default no-op implementation', async () => {
    const evidence = await retrieveSemanticPropertyKnowledge(
      makeGoal('What is the wifi password?'),
      'real-property-id',
      noopPropertyKnowledgeSearch
    );

    expect(evidence).toEqual([]);
  });
});

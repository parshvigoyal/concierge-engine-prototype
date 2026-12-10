import type {
  Evidence,
  Goal,
  Property,
} from '../types/engine';
import type {
  EvidencePlan,
  EvidenceRequirement,
} from '../orchestrator/evidence-planner';

import {
  searchKnowledgeBase,
  type SearchResult,
} from '../../../src/lib/whatsapp/faq/search';

export interface RetrievedEvidence {
  goalId: string;
  evidence: Evidence[];
  missingRequirements: EvidenceRequirement[];
}

/**
 * Abstraction over real-time semantic property-knowledge search.
 *
 * This lets ConciergeEngine call semantic search without hard-coding
 * a dependency on the production implementation, and lets tests inject
 * a deterministic stub instead of making live network/DB calls.
 */
export interface PropertyKnowledgeSearch {
  search(
    question: string,
    propertyId: string
  ): Promise<SearchResult[]>;
}

/**
 * Safe default: contributes no evidence, performs no I/O.
 *
 * This is the ConciergeEngine default so that every existing caller
 * (including all existing tests) is unaffected unless it explicitly
 * opts in to real semantic search.
 */
export const noopPropertyKnowledgeSearch: PropertyKnowledgeSearch = {
  async search() {
    return [];
  },
};

/**
 * Production implementation.
 *
 * Reuses the existing, already-deployed vector search over
 * property_knowledge_base (src/lib/whatsapp/faq/search.ts) rather than
 * duplicating retrieval logic. The similarity threshold and result
 * count are owned entirely by that function — not overridden here.
 */
export const productionPropertyKnowledgeSearch: PropertyKnowledgeSearch = {
  async search(question, propertyId) {
    const { results } = await searchKnowledgeBase(
      question,
      propertyId
    );

    return results;
  },
};

function mapSearchResultToEvidence(
  result: SearchResult,
  propertyId: string,
  index: number
): Evidence {
  return {
    id: `kb-${propertyId}-${index}`,
    source: 'property_knowledge',
    content: result.content,
    reference: `property_knowledge_base.${result.contentType}`,
    confidence: result.similarity,
    verified: true,
  };
}

/**
 * Retrieves real-time semantic property knowledge for a single goal.
 *
 * Unlike the deterministic lexical retrieval below, this requires a
 * network/DB round trip, so it is async and is invoked separately by
 * the orchestrator — it does not participate in retrieveEvidence().
 *
 * Never throws: an empty/failed search resolves to [].
 */
export async function retrieveSemanticPropertyKnowledge(
  goal: Goal,
  propertyId: string,
  search: PropertyKnowledgeSearch
): Promise<Evidence[]> {
  const results = await search.search(
    goal.request,
    propertyId
  );

  if (!results || results.length === 0) {
    return [];
  }

  return results.map(
    (result, index) =>
      mapSearchResultToEvidence(
        result,
        propertyId,
        index
      )
  );
}

/**
 * Deterministic retrieval baseline.
 *
 * This layer retrieves evidence only.
 * It does NOT:
 * - answer the guest
 * - make policy decisions
 * - execute actions
 * - invent missing information
 *
 * The eventual production implementation can add vector/semantic
 * retrieval behind this same contract.
 */

const STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'is',
  'are',
  'am',
  'do',
  'does',
  'did',
  'you',
  'we',
  'i',
  'me',
  'my',
  'your',
  'our',
  'at',
  'to',
  'of',
  'for',
  'on',
  'in',
  'can',
  'could',
  'would',
  'please',
  'tell',
  'have',
  'has',
  'there',
  'this',
  'that',
  'what',
  'where',
  'when',
  'how',
  'property',
  'place',
  'stay',
  'staying',
  'villa',
  'accommodation',
  'hotel',
  'guest',
]);

/**
 * Small domain vocabulary used only for deterministic retrieval.
 *
 * This is NOT the understanding/routing layer.
 *
 * Its purpose is to improve recall when the guest and the stored
 * evidence use common hospitality synonyms.
 */
const SYNONYMS: Record<string, string[]> = {
  checkin: [
    'checkin',
    'check',
    'arrival',
    'arrive',
    'arriving',
    'entry',
  ],
  checkout: [
    'checkout',
    'departure',
    'depart',
    'leave',
    'leaving',
  ],
  early: [
    'early',
    'before',
    'earlier',
  ],
  late: [
    'late',
    'after',
    'later',
  ],
  wifi: [
    'wifi',
    'internet',
    'network',
    'online',
    'connection',
    'connectivity',
  ],
  breakfast: [
    'breakfast',
    'morning',
    'meal',
    'food',
  ],
  parking: [
    'parking',
    'park',
    'car',
    'vehicle',
  ],
  pool: [
    'pool',
    'swimming',
    'swim',
    'bathing',
  ],
  pets: [
    'pets',
    'pet',
    'dog',
    'dogs',
    'cat',
    'cats',
    'animal',
  ],
  location: [
    'location',
    'located',
    'address',
    'where',
    'area',
    'place',
  ],
  support: [
    'support',
    'help',
    'assistance',
    'contact',
    'team',
    'host',
  ],
  rules: [
    'rules',
    'rule',
    'allowed',
    'allow',
    'policy',
    'policies',
  ],
};

function normalize(text: string): string {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getMeaningfulTerms(text: string): string[] {
  return normalize(text)
    .split(' ')
    .filter(
      (term) =>
        term.length > 2 &&
        !STOP_WORDS.has(term)
    );
}

function expandTerms(
  terms: string[]
): Set<string> {
  const expanded = new Set<string>();

  for (const term of terms) {
    expanded.add(term);

    for (const [canonical, variants] of Object.entries(
      SYNONYMS
    )) {
      if (variants.includes(term)) {
        expanded.add(canonical);

        for (const variant of variants) {
          expanded.add(variant);
        }
      }
    }
  }

  return expanded;
}

function scoreMatch(
  query: string,
  content: string,
  category?: string
): number {
  const queryTerms = getMeaningfulTerms(query);

  if (queryTerms.length === 0) {
    return 0;
  }

  const expandedQueryTerms =
    expandTerms(queryTerms);

  const searchableTerms = new Set(
    getMeaningfulTerms(
      `${content} ${category ?? ''}`
    )
  );

  let matchedTerms = 0;

  for (const term of expandedQueryTerms) {
    if (searchableTerms.has(term)) {
      matchedTerms += 1;
    }
  }

  if (matchedTerms === 0) {
    return 0;
  }

  /*
   * Coverage is measured against the original query terms,
   * rather than the expanded synonym set.
   *
   * This prevents synonym expansion from artificially producing
   * extremely high confidence.
   */
  const coverage =
    matchedTerms /
    Math.max(queryTerms.length, 1);

  /*
   * Cap the deterministic lexical score.
   * Retrieval score is not evidence confidence.
   */
  return Math.min(coverage, 1);
}

interface ScoredEvidence {
  evidence: Evidence;
  score: number;
}

function retrievePropertyFacts(
  goal: Goal,
  property: Property
): ScoredEvidence[] {
  const candidates: ScoredEvidence[] = [];

  for (const [key, value] of Object.entries(
    property.facts
  )) {
    const serializedValue =
      typeof value === 'string'
        ? value
        : JSON.stringify(value);

    const score = scoreMatch(
      goal.request,
      `${key} ${serializedValue}`,
      key
    );

    if (score <= 0) {
      continue;
    }

    candidates.push({
      score,
      evidence: {
        id: `fact-${property.id}-${key}`,
        source: 'property_fact',
        content: `${key}: ${serializedValue}`,
        reference: `property.facts.${key}`,
        confidence: 0.99,
        verified: true,
      },
    });
  }

  return candidates.sort(
    (a, b) => b.score - a.score
  );
}

function retrievePropertyKnowledge(
  goal: Goal,
  property: Property
): ScoredEvidence[] {
  return property.knowledge
    .map((entry) => ({
      entry,
      score: scoreMatch(
        goal.request,
        entry.content,
        entry.category
      ),
    }))
    .filter(
      (item) => item.score > 0
    )
    .sort(
      (a, b) => b.score - a.score
    )
    .map(({ entry, score }) => ({
      score,
      evidence: {
        id: entry.id,
        source: 'property_knowledge' as const,
        content: entry.content,
        reference: entry.id,
        confidence: entry.confidence,
        verified: true,
      },
    }));
}

function retrieveAiContext(
  goal: Goal,
  property: Property
): ScoredEvidence[] {
  if (!property.aiContext) {
    return [];
  }

  const contextEntries: Array<
    [string, string | undefined]
  > = [
    [
      'cityBrief',
      property.aiContext.cityBrief,
    ],
    [
      'hostNotes',
      property.aiContext.hostNotes,
    ],
    [
      'localTips',
      property.aiContext.localTips,
    ],
    [
      'uniqueFeatures',
      property.aiContext.uniqueFeatures,
    ],
    [
      'houseRules',
      property.aiContext.houseRules,
    ],
    [
      'parkingInfo',
      property.aiContext.parkingInfo,
    ],
    [
      'nearbyEssentials',
      property.aiContext.nearbyEssentials,
    ],
    [
      'gettingHere',
      property.aiContext.gettingHere,
    ],
  ];

  return contextEntries
    .map(([key, value]) => ({
      key,
      value,
      score: value
        ? scoreMatch(
            goal.request,
            value,
            key
          )
        : 0,
    }))
    .filter(
      (item) =>
        Boolean(item.value) &&
        item.score > 0
    )
    .sort(
      (a, b) => b.score - a.score
    )
    .map(({ key, value, score }) => ({
      score,
      evidence: {
        id: `ai-context-${property.id}-${key}`,
        source: 'property_knowledge' as const,
        content: value as string,
        reference: `property.aiContext.${key}`,
        confidence: 0.9,
        verified: true,
      },
    }));
}

function retrieveForRequirement(
  goal: Goal,
  property: Property,
  requirement: EvidenceRequirement
): ScoredEvidence[] {
  switch (requirement) {
    case 'property_fact':
      return retrievePropertyFacts(
        goal,
        property
      );

    case 'property_knowledge':
      return [
        ...retrievePropertyKnowledge(
          goal,
          property
        ),
        ...retrieveAiContext(
          goal,
          property
        ),
      ];

    /*
     * These requirements cannot be satisfied by
     * static property retrieval.
     *
     * Live tools, booking systems, guest context,
     * policy stores, etc. will satisfy them later.
     */
    case 'live_data':
    case 'company_policy':
    case 'guest_information':
    case 'booking':
    case 'general_knowledge':
    case 'clarification':
    case 'human_escalation':
      return [];

    default:
      return [];
  }
}

function deduplicateEvidence(
  evidence: Evidence[]
): Evidence[] {
  return Array.from(
    new Map(
      evidence.map((item) => [
        item.id,
        item,
      ])
    ).values()
  );
}

function sortEvidence(
  scoredEvidence: ScoredEvidence[]
): Evidence[] {
  return deduplicateEvidence(
    scoredEvidence
      .sort(
        (a, b) => b.score - a.score
      )
      .map(
        (item) => item.evidence
      )
  );
}

export function retrieveEvidence(
  goal: Goal,
  plan: EvidencePlan,
  property: Property
): RetrievedEvidence {
  const scoredEvidence: ScoredEvidence[] = [];

  const missingRequirements: EvidenceRequirement[] =
    [];

  for (const requirement of plan.requirements) {
    const matches =
      retrieveForRequirement(
        goal,
        property,
        requirement
      );

    if (matches.length === 0) {
      missingRequirements.push(
        requirement
      );
      continue;
    }

    scoredEvidence.push(
      ...matches
    );
  }

  const evidence =
    sortEvidence(scoredEvidence);

  return {
    goalId: goal.id,
    evidence,
    missingRequirements,
  };
}

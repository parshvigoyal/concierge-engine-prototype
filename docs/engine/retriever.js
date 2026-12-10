// Evidence retriever: BM25 keyword search over property knowledge.
// Replaces paid embeddings with a classic, fast, zero-cost ranking function.
import { tokenize, expandQuery } from './text.js';

const K1 = 1.4;
const B = 0.75;

export class KnowledgeIndex {
  constructor(chunks) {
    this.docs = chunks.map((chunk) => {
      const tokens = tokenize(`${chunk.category} ${chunk.content}`);
      const tf = new Map();
      for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
      return { chunk, tf, length: tokens.length };
    });
    this.avgLength = this.docs.reduce((s, d) => s + d.length, 0) / Math.max(1, this.docs.length);
    const df = new Map();
    for (const d of this.docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    const N = this.docs.length;
    this.idf = new Map();
    for (const [t, n] of df) this.idf.set(t, Math.log(1 + (N - n + 0.5) / (n + 0.5)));
  }

  /**
   * Search the knowledge base.
   * @param {string} query
   * @param {{category?: string|null, limit?: number, boostCategory?: string|null}} opts
   */
  search(query, { category = null, boostCategory = null, limit = 3 } = {}) {
    const original = new Set(tokenize(query));
    const terms = expandQuery([...original]);
    const scored = [];
    for (const d of this.docs) {
      if (category && d.chunk.category !== category) continue;
      let score = 0;
      for (const t of terms) {
        const f = d.tf.get(t);
        if (!f) continue;
        const idf = this.idf.get(t) ?? 0;
        // Expanded synonyms count for less than words the guest actually typed.
        const weight = original.has(t) ? 1 : 0.4;
        score += weight * idf * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * d.length) / this.avgLength)));
      }
      if (score <= 0) continue;
      if (boostCategory && d.chunk.category === boostCategory) score *= 1.6;
      score += (d.chunk.priority ?? 0) * 0.25;
      scored.push({ chunk: d.chunk, score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  }

  /** Highest-priority chunks of one category (for broad "tell me about X" questions). */
  topOfCategory(category, limit = 3) {
    return this.docs
      .filter((d) => d.chunk.category === category)
      .map((d) => d.chunk)
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))
      .slice(0, limit);
  }
}

export function toEvidence(chunk, score = 1) {
  return {
    id: chunk.id,
    source: 'property_knowledge',
    content: chunk.content,
    reference: chunk.source,
    category: chunk.category,
    confidence: Math.min(1, chunk.confidence ?? 1),
    score: Number(score.toFixed(3)),
    verified: true,
  };
}

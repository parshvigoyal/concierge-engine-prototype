import { requireSupabaseAdmin } from '@/lib/shared/supabase/supabase-admin';
/**
 * Vector similarity search over property_knowledge_base.
 * Uses pgvector cosine similarity via Supabase RPC.
 */


function db() {
  return requireSupabaseAdmin();
}

const SIMILARITY_THRESHOLD = 0.75; // below this → question is out of scope
const TOP_K = 5;                   // retrieve top 5 chunks for RAG context

export interface SearchResult {
  content: string;
  contentType: string;
  similarity: number;
}

export async function searchKnowledgeBase(
  question: string,
  propertyId: string,
  options?: { excludeContentTypes?: string[] },
): Promise<{ results: SearchResult[]; confident: boolean }> {
  const embedding = await embedQuestion(question);
  if (!embedding) return { results: [], confident: false };

  const supabase = db();

  const { data, error } = await supabase.rpc('search_property_knowledge', {
    query_embedding: embedding,
    property_id_filter: propertyId,
    match_threshold: SIMILARITY_THRESHOLD,
    match_count: TOP_K,
  });

  if (error) {
    console.error('[FAQ] Search RPC error:', error);
    return { results: [], confident: false };
  }

  let results: SearchResult[] = (data ?? []).map((row: any) => ({
    content: row.content,
    contentType: row.content_type,
    similarity: row.similarity,
  }));

  if (options?.excludeContentTypes?.length) {
    results = results.filter(r => !options.excludeContentTypes!.includes(r.contentType));
  }

  return {
    results,
    confident: results.length > 0 && results[0].similarity >= SIMILARITY_THRESHOLD,
  };
}

async function embedQuestion(question: string): Promise<number[] | null> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;

  try {
    const res = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model: 'text-embedding-3-small', input: question }),
    });

    if (!res.ok) return null;
    const data = await res.json();
    return data?.data?.[0]?.embedding ?? null;
  } catch {
    return null;
  }
}

import { requireSupabaseAdmin } from '@/lib/shared/supabase/supabase-admin';
/**
 * FAQ knowledge base ingestion.
 * Chunks property content → embeds via text-embedding-3-small → stores in pgvector.
 * Cost: ~$0.02/million tokens. A full property guide (~2000 words) costs ~$0.00006.
 *
 * Called automatically when property data changes (hook in property update routes).
 */


function db() {
  return requireSupabaseAdmin();
}

const EMBEDDING_MODEL = 'text-embedding-3-small';

type ContentType = 'check_in_instructions' | 'check_out_instructions' | 'access_instructions' | 'amenities' | 'wifi' | 'description' | 'faq' | 'manual';

interface EmbedChunk {
  content: string;
  contentType: ContentType;
  sourceField?: string;
}

// ─── Embed a single text string ───────────────────────────────────────────────

async function embed(text: string): Promise<number[] | null> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    console.warn('[FAQ] OPENAI_API_KEY not set — skipping embedding');
    return null;
  }

  const res = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model: EMBEDDING_MODEL, input: text }),
  });

  if (!res.ok) {
    console.error('[FAQ] Embedding API error:', await res.text());
    return null;
  }

  const data = await res.json();
  return data?.data?.[0]?.embedding ?? null;
}

// ─── Ingest a list of chunks for a property ───────────────────────────────────

export async function ingestChunks(
  propertyId: string,
  orgId: string,
  chunks: EmbedChunk[],
): Promise<{ embedded: number; skipped: number }> {
  const supabase = db();
  let embedded = 0;
  let skipped = 0;

  // Mark old entries inactive BEFORE any inserts, deduplicated per (contentType, sourceField).
  // faq entries are independent Q&A pairs that accumulate — never wipe them.
  // All other types are derived from a single source field and should replace their old chunks.
  const deactivated = new Set<string>();
  for (const chunk of chunks) {
    if (chunk.contentType === 'faq' || !chunk.content.trim()) continue;
    const key = `${chunk.contentType}:${chunk.sourceField ?? ''}`;
    if (deactivated.has(key)) continue;
    deactivated.add(key);

    const q = supabase
      .from('property_knowledge_base')
      .update({ is_active: false })
      .eq('property_id', propertyId)
      .eq('content_type', chunk.contentType);
    await (chunk.sourceField ? q.eq('source_field', chunk.sourceField) : q);
  }

  // Embed and insert all chunks
  for (const chunk of chunks) {
    if (!chunk.content.trim()) { skipped++; continue; }

    const vector = await embed(chunk.content);
    if (!vector) {
      console.error(`[FAQ] embed() returned null for chunk source=${chunk.sourceField} property=${propertyId}`);
      skipped++;
      continue;
    }

    const { error } = await supabase.from('property_knowledge_base').insert({
      property_id: propertyId,
      org_id: orgId,
      content: chunk.content,
      content_type: chunk.contentType,
      source_field: chunk.sourceField,
      embedding: vector,
      is_active: true,
    });

    if (error) {
      console.error(`[FAQ] DB insert failed for chunk source=${chunk.sourceField} property=${propertyId}:`, error.message);
      skipped++;
    } else {
      embedded++;
    }
  }

  return { embedded, skipped };
}

// ─── Build chunks from a property record ─────────────────────────────────────

export async function embedPropertyData(propertyId: string): Promise<{ embedded: number; skipped: number }> {
  const supabase = db();

  // Both queries in parallel — property_ai_context may not exist yet (null is fine)
  const [{ data: prop, error }, { data: aiCtx }] = await Promise.all([
    supabase
      .from('properties')
      .select('org_id, name, description, check_in_instructions, check_out_instructions, access_instructions, amenities, wifi_name, wifi_password')
      .eq('id', propertyId)
      .single(),
    supabase
      .from('property_ai_context')
      .select('city_brief, host_notes, local_tips, unique_features, house_rules, parking_info, nearby_essentials, getting_here')
      .eq('property_id', propertyId)
      .single(),
  ]);

  if (error || !prop) {
    console.error('[FAQ] Property not found:', propertyId);
    return { embedded: 0, skipped: 0 };
  }

  const chunks: EmbedChunk[] = [];

  if (prop.check_in_instructions) {
    splitByParagraph(prop.check_in_instructions).forEach(p =>
      chunks.push({ content: p, contentType: 'check_in_instructions', sourceField: 'check_in_instructions' }),
    );
  }

  if (prop.check_out_instructions) {
    splitByParagraph(prop.check_out_instructions).forEach(p =>
      chunks.push({ content: p, contentType: 'check_out_instructions', sourceField: 'check_out_instructions' }),
    );
  }

  if (prop.access_instructions) {
    chunks.push({ content: prop.access_instructions, contentType: 'access_instructions', sourceField: 'access_instructions' });
  }

  // Network name only in KB — password never embedded (shared after arrival via structured handlers).
  if (prop.wifi_name) {
    chunks.push({
      content: `WiFi network name: ${prop.wifi_name}. Password is shared when the guest arrives.`,
      contentType: 'wifi',
      sourceField: 'wifi_name',
    });
  }

  if (Array.isArray(prop.amenities) && prop.amenities.length > 0) {
    chunks.push({
      content: `The property has the following amenities: ${prop.amenities.join(', ')}.`,
      contentType: 'amenities',
      sourceField: 'amenities',
    });
  }

  if (prop.description) {
    chunks.push({ content: prop.description, contentType: 'description', sourceField: 'description' });
  }

  // property_ai_context fields — same host-entered content, vectorised for semantic search
  // (also injected as plain text into the system prompt in answer.ts — dual use)
  if (aiCtx?.unique_features) {
    chunks.push({ content: aiCtx.unique_features, contentType: 'description', sourceField: 'unique_features' });
  }
  if (aiCtx?.host_notes) {
    chunks.push({ content: aiCtx.host_notes, contentType: 'manual', sourceField: 'host_notes' });
  }
  if (aiCtx?.local_tips) {
    chunks.push({ content: aiCtx.local_tips, contentType: 'manual', sourceField: 'local_tips' });
  }
  if (aiCtx?.city_brief) {
    chunks.push({ content: aiCtx.city_brief, contentType: 'description', sourceField: 'city_brief' });
  }
  if (aiCtx?.house_rules) {
    chunks.push({ content: aiCtx.house_rules, contentType: 'manual', sourceField: 'house_rules' });
  }
  if (aiCtx?.parking_info) {
    chunks.push({ content: aiCtx.parking_info, contentType: 'manual', sourceField: 'parking_info' });
  }
  if (aiCtx?.nearby_essentials) {
    chunks.push({ content: aiCtx.nearby_essentials, contentType: 'manual', sourceField: 'nearby_essentials' });
  }
  if (aiCtx?.getting_here) {
    chunks.push({ content: aiCtx.getting_here, contentType: 'manual', sourceField: 'getting_here' });
  }

  if (chunks.length === 0) return { embedded: 0, skipped: 0 };

  const result = await ingestChunks(propertyId, prop.org_id, chunks);
  console.log(`[FAQ] property=${propertyId} attempted=${chunks.length} embedded=${result.embedded} skipped=${result.skipped}`);
  return result;
}

// ─── Ingest a manual FAQ answer written by the host ──────────────────────────

export async function embedFAQAnswer(
  propertyId: string,
  orgId: string,
  question: string,
  answer: string,
): Promise<void> {
  const content = `Q: ${question}\nA: ${answer}`;
  await ingestChunks(propertyId, orgId, [{ content, contentType: 'faq' }]);
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function splitByParagraph(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map(s => s.trim())
    .filter(s => s.length > 20); // skip very short fragments
}

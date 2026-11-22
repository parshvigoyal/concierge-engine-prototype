import { requireSupabaseAdmin } from '@/lib/shared/supabase/supabase-admin';
/**
 * English-source content cache for guest WhatsApp messages, keyed by
 * (property_id, content_type). Amenities and Local Guide answers are
 * LLM-generated but only ever depend on property-level data — every guest at
 * the same property gets the same answer, so without this cache every guest
 * interaction re-triggers a full LLM call for content that hasn't changed.
 *
 * Invalidation happens via Postgres triggers (see migration
 * 20260712_guest_content_cache.sql) on property_ai_context/
 * property_knowledge_base (feed Amenities/Local Guide) and
 * manager_property_access (feeds Talk to someone) — not from application
 * code, so every write path is covered regardless of whether it goes through
 * a Next.js API route or a direct client-side Supabase call.
 *
 * Translation for non-English guests (translateForGuest, see translate.ts)
 * always runs on top of this cached English content at request time — this
 * cache never stores translated text.
 */


export type ContentType =
  | 'amenities'
  | 'local_guide_restaurants'
  | 'local_guide_supermarket'
  | 'local_guide_attractions'
  | 'local_guide_transport'
  | 'talk';

function db() {
  return requireSupabaseAdmin();
}

export async function getCachedContent(propertyId: string, contentType: ContentType): Promise<string | null> {
  try {
    const { data } = await db()
      .from('guest_content_cache')
      .select('content')
      .eq('property_id', propertyId)
      .eq('content_type', contentType)
      .maybeSingle();
    return data?.content ?? null;
  } catch {
    return null;
  }
}

export async function setCachedContent(propertyId: string, contentType: ContentType, content: string): Promise<void> {
  try {
    await db()
      .from('guest_content_cache')
      .upsert({ property_id: propertyId, content_type: contentType, content, updated_at: new Date().toISOString() }, { onConflict: 'property_id,content_type' });
  } catch { /* best effort — a cache write failure shouldn't break the guest's request */ }
}

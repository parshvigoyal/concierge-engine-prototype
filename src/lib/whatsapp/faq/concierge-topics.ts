import { requireSupabaseAdmin } from '@/lib/shared/supabase/supabase-admin';
/**
 * Dynamic concierge topic loading from property_concierge_topics.
 *
 * Replaces the hardcoded Kanha content in concierge-menu.ts.
 * Topics are defined per-property in the DB so every concierge
 * property has its own menu, buttons, and FAQ questions.
 */


function db() {
  return requireSupabaseAdmin();
}

export type ConciergeTopicRow = {
  id: string;
  property_id: string;
  topic_key: string;
  section_title: string;
  list_title: string;
  list_description: string | null;
  faq_question: string;
  regex_patterns: string[];
  related_topic_keys: string[];
  sort_order: number;
  // "LAT,LNG" — when set, a Google Maps directions link is appended to this topic's reply.
  // NULL means no link. Each topic can point to a different on-campus destination.
  maps_destination: string | null;
};

export async function loadConciergeTopics(propertyId: string): Promise<ConciergeTopicRow[]> {
  const { data } = await db()
    .from('property_concierge_topics')
    .select('id, property_id, topic_key, section_title, list_title, list_description, faq_question, regex_patterns, related_topic_keys, sort_order, maps_destination')
    .eq('property_id', propertyId)
    .order('sort_order', { ascending: true });
  return (data as ConciergeTopicRow[]) ?? [];
}

/**
 * Build a Google Maps directions URL from a stored "LAT,LNG" destination string.
 * Opens navigation from the user's current GPS location to the destination.
 * No API key needed — this uses the free Maps URL scheme.
 */
export function buildMapsDirectionsUrl(destination: string): string {
  const encoded = encodeURIComponent(destination.trim());
  return `https://www.google.com/maps/dir/?api=1&destination=${encoded}`;
}

export type ConciergeListLabels = {
  /** Section title for the language / settings row (max ~24 chars) */
  settingsSection?: string;
  /** List row title for change-language (max 24 chars) */
  changeLanguageTitle?: string;
  /** List row description for change-language (max 72 chars) */
  changeLanguageDescription?: string;
  /** Optional "My booking(s)" row — prefer buttons when multi-stay */
  myBookingsTitle?: string;
  myBookingsDescription?: string;
};

/** Build WhatsApp List Message sections from loaded topics (max 10 rows total across all sections) */
export function buildListSections(
  topics: ConciergeTopicRow[],
  labels?: ConciergeListLabels,
) {
  const sectionsMap = new Map<string, Array<{ id: string; title: string; description: string }>>();

  // WhatsApp hard-caps list messages at 10 rows total. Reserve settings rows
  // (language + optional My booking) so guests never depend on free-text keywords.
  const reserved = labels
    ? 1 + (labels.myBookingsTitle ? 1 : 0)
    : 0;
  const topicCap = Math.max(1, 10 - reserved);
  for (const t of topics.slice(0, topicCap)) {
    if (!sectionsMap.has(t.section_title)) sectionsMap.set(t.section_title, []);
    sectionsMap.get(t.section_title)!.push({
      id: `FAQ:${t.topic_key}`,
      title: t.list_title.slice(0, 24),
      description: (t.list_description ?? '').slice(0, 72),
    });
  }

  const sections = Array.from(sectionsMap.entries()).map(([title, rows]) => ({ title, rows }));

  if (labels) {
    const settingsRows: Array<{ id: string; title: string; description: string }> = [];
    if (labels.myBookingsTitle) {
      settingsRows.push({
        id: 'MENU:my_bookings',
        title: labels.myBookingsTitle.slice(0, 24),
        description: (labels.myBookingsDescription ?? 'Your stay details').slice(0, 72),
      });
    }
    settingsRows.push({
      id: 'MENU:lang',
      title: (labels.changeLanguageTitle ?? '🌐 Change language').slice(0, 24),
      description: (labels.changeLanguageDescription ?? 'Switch reply language').slice(0, 72),
    });
    sections.push({
      title: (labels.settingsSection ?? 'Settings').slice(0, 24),
      rows: settingsRows,
    });
  }

  return sections;
}

/** Match free-text question to a topic_key using each topic's stored regex patterns */
export function inferTopicKey(text: string, topics: ConciergeTopicRow[]): string {
  const l = text.toLowerCase();
  for (const t of topics) {
    if (!t.regex_patterns.length) continue;
    try {
      const re = new RegExp(t.regex_patterns.join('|'));
      if (re.test(l)) return t.topic_key;
    } catch {
      // skip malformed pattern
    }
  }
  return 'default';
}

/**
 * Build up to 3 context quick-reply buttons after answering a topic.
 * Each topic stores `related_topic_keys` — up to 3 keys.
 * The special value "default" maps to the "All topics" MENU:main button.
 * Pass `allTopicsLabel` from STRINGS[uiLang].allTopics for a localised label.
 */
export function buildContextButtons(
  topicKey: string,
  topics: ConciergeTopicRow[],
  allTopicsLabel = '📋 All topics',
): Array<{ id: string; title: string }> {
  const topic = topics.find((t) => t.topic_key === topicKey);
  const relatedKeys = (topic?.related_topic_keys ?? []).slice(0, 3);

  const buttons: Array<{ id: string; title: string }> = [];
  for (const key of relatedKeys) {
    if (key === 'default') {
      buttons.push({ id: 'MENU:main', title: allTopicsLabel });
    } else {
      const related = topics.find((t) => t.topic_key === key);
      if (related) buttons.push({ id: `FAQ:${key}`, title: related.list_title });
    }
  }

  if (buttons.length === 0) buttons.push({ id: 'MENU:main', title: allTopicsLabel });
  return buttons.slice(0, 3);
}

/** Resolve a FAQ:<topic_key> button ID back to a natural-language question for the LLM */
export function topicToQuestion(topicKey: string, topics: ConciergeTopicRow[]): string {
  const t = topics.find((t) => t.topic_key === topicKey);
  return t?.faq_question ?? `Tell me about ${topicKey}`;
}

-- property_concierge_topics
-- Per-property concierge menu: topics, regex patterns, context buttons, LLM questions.
-- Each row is one menu item. Topics are grouped into sections by section_title.

CREATE TABLE IF NOT EXISTS property_concierge_topics (
  id                 uuid        DEFAULT gen_random_uuid() PRIMARY KEY,
  property_id        uuid        NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  topic_key          text        NOT NULL,
  section_title      text        NOT NULL DEFAULT 'Topics',
  list_title         text        NOT NULL,                    -- shown in WhatsApp List (≤24 chars)
  list_description   text,                                   -- shown under title (≤72 chars)
  faq_question       text        NOT NULL,                   -- natural-language question sent to LLM
  regex_patterns     text[]      NOT NULL DEFAULT '{}',      -- for text → topic detection
  related_topic_keys text[]      NOT NULL DEFAULT '{}',      -- up to 3; "default" → MENU:main button
  sort_order         int         NOT NULL DEFAULT 0,
  created_at         timestamptz DEFAULT now(),
  UNIQUE(property_id, topic_key)
);

ALTER TABLE property_concierge_topics ENABLE ROW LEVEL SECURITY;

-- Org members can read their own property's topics
CREATE POLICY "org members read concierge topics"
  ON property_concierge_topics FOR SELECT
  USING (
    property_id IN (
      SELECT p.id FROM properties p
      JOIN org_memberships m ON m.org_id = p.org_id
      WHERE m.user_id = auth.uid()
    )
  );

-- Only owners / managers can write
CREATE POLICY "org owners and managers manage concierge topics"
  ON property_concierge_topics FOR ALL
  USING (
    property_id IN (
      SELECT p.id FROM properties p
      JOIN org_memberships m ON m.org_id = p.org_id
      WHERE m.user_id = auth.uid()
        AND m.role IN ('owner', 'manager')
    )
  )
  WITH CHECK (
    property_id IN (
      SELECT p.id FROM properties p
      JOIN org_memberships m ON m.org_id = p.org_id
      WHERE m.user_id = auth.uid()
        AND m.role IN ('owner', 'manager')
    )
  );

-- ─── SEED: Kanha Shantivanam ──────────────────────────────────────────────────
-- Run after enabling concierge_enabled on the Kanha property row.
-- Adjust the WHERE clause below if the property name differs in your DB.

DO $$
DECLARE
  kanha_id uuid;
BEGIN
  SELECT id INTO kanha_id
  FROM properties
  WHERE name ILIKE '%kanha%'
  LIMIT 1;

  IF kanha_id IS NULL THEN
    RAISE NOTICE 'Kanha property not found — skipping concierge topic seed.';
    RETURN;
  END IF;

  INSERT INTO property_concierge_topics
    (property_id, topic_key, section_title, list_title, list_description, faq_question, regex_patterns, related_topic_keys, sort_order)
  VALUES
    (kanha_id, 'pool',       'Campus & Activities',          '🏊 Pool & Sports',      'Swimming pool, gym, HISA Academy',    'Tell me about the swimming pool, gym, and HISA sports facilities at Kanha Shantivanam',                ARRAY['pool','swim','hisa','gym','sport','badminton','cricket'],                                          ARRAY['wellness','yoga','default'],       1),
    (kanha_id, 'meditation', 'Campus & Activities',          '🕉️ Meditation Timings', 'Daily session times & locations',     'What are the daily meditation session timings at Kanha Shantivanam?',                                   ARRAY['meditat','satsang','session.*tim','morning.*session','evening.*session','sitting'],                ARRAY['yatra','yoga','default'],          2),
    (kanha_id, 'yatra',      'Campus & Activities',          '🌿 Yatra Garden',        'Symbolic spiritual walk',              'Tell me about the Yatra Garden at Kanha — what is it and when is the best time to visit?',             ARRAY['yatra','spiritual.*walk','symbolic'],                                                              ARRAY['meditation','wellness','default'], 3),
    (kanha_id, 'wellness',   'Campus & Activities',          '💆 Wellness & Ayurveda', 'Treatments, massage, therapy',         'What Ayurveda and wellness treatments are available at Kanha Shantivanam?',                             ARRAY['wellness','ayurveda','panchakarma','massage','therapy','shirodhara','spa','detox'],                ARRAY['yoga','pool','default'],           4),
    (kanha_id, 'yoga',       'Campus & Activities',          '🧘 Yoga Classes',        'Free community yoga, sunrise',         'Tell me about free yoga classes and sunrise yoga at Kanha Shantivanam',                                ARRAY['yoga','asana'],                                                                                   ARRAY['meditation','wellness','default'], 5),
    (kanha_id, 'library',    'Campus & Activities',          '📚 Library',             'Books, reading lounge, bookshop',      'Is there a library or bookshop at Kanha? What hours is it open?',                                      ARRAY['library','books','reading','bookshop'],                                                           ARRAY['pool','wellness','default'],       6),
    (kanha_id, 'food',       'Food, Getting Here & Essentials', '🍽️ Food & Dining',   'Free Dining Hall, Suruchi, Fausto''s', 'What food options are available at Kanha? Is the Dining Hall free for visitors?',                     ARRAY['food','eat','meal','dining hall','dining','lunch','dinner','breakfast','suruchi','fausto','canteen','cafe'], ARRAY['meditation','yatra','default'],  7),
    (kanha_id, 'airport',    'Food, Getting Here & Essentials', '✈️ Getting Here',     'Airport, trains, bus routes',          'How do I get from Hyderabad airport to Kanha Shantivanam?',                                            ARRAY['airport','shamshabad','rgia','hyderabad','reach kanha','how to come','train','bus','tsrtc','secunderabad','shadnagar'], ARRAY['directions','food','medical'], 8),
    (kanha_id, 'directions', 'Food, Getting Here & Essentials', '🗺️ Campus Directions','Navigate the 1,400-acre campus',      'How do I navigate around the Kanha campus? Give me directions from the Nursery to the Main Gate.',    ARRAY['direction','nursery','main gate','campus.*nav','where is','landmark','getting around'],            ARRAY['airport','food','default'],        9),
    (kanha_id, 'medical',    'Food, Getting Here & Essentials', '🏧 ATM & Essentials', 'Cash, medical, grocery nearby',        'Is there an ATM near Kanha? What about medical facilities and grocery options?',                       ARRAY['atm','cash','medical','hospital','pharmacy','grocery','provision'],                                ARRAY['food','directions','default'],     10)
  ON CONFLICT (property_id, topic_key) DO NOTHING;

  RAISE NOTICE 'Kanha concierge topics seeded for property %', kanha_id;
END $$;

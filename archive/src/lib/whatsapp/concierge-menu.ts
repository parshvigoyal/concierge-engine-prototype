/**
 * @deprecated — hardcoded Kanha data removed.
 * Topics now live in the `property_concierge_topics` DB table per property.
 * Use `src/lib/whatsapp/faq/concierge-topics.ts` for all concierge menu logic.
 *
 * Kept as a stub so old imports surface a clear error rather than a silent undefined.
 * - CONCIERGE_LIST_SECTIONS  — WhatsApp List Message: 2 sections, 10 topics total
 * - CONTEXT_BUTTONS          — 3 quick-reply buttons per topic (Meta max = 3)
 * - inferTopicKey()          — maps a free-text question to a topic bucket
 * - FAQ_TOPIC_QUESTIONS      — maps FAQ:<topic> button IDs → natural-language questions
 */

// WhatsApp List rows: title ≤24 chars, description ≤72 chars
export const CONCIERGE_LIST_SECTIONS = [
  {
    title: 'Campus & Activities',
    rows: [
      { id: 'FAQ:pool',       title: '🏊 Pool & Sports',     description: 'Swimming pool, gym, HISA Academy' },
      { id: 'FAQ:meditation', title: '🕉️ Meditation Timings', description: 'Daily session times & locations' },
      { id: 'FAQ:yatra',      title: '🌿 Yatra Garden',       description: 'Symbolic spiritual walk' },
      { id: 'FAQ:wellness',   title: '💆 Wellness & Ayurveda',description: 'Treatments, massage, therapy' },
      { id: 'FAQ:yoga',       title: '🧘 Yoga Classes',       description: 'Free community yoga, sunrise' },
      { id: 'FAQ:library',    title: '📚 Library',            description: 'Books, reading lounge, bookshop' },
    ],
  },
  {
    title: 'Food, Getting Here & Essentials',
    rows: [
      { id: 'FAQ:food',       title: '🍽️ Food & Dining',      description: "Free Dining Hall, Suruchi, Fausto's" },
      { id: 'FAQ:airport',    title: '✈️ Getting Here',        description: 'Airport, trains, bus routes' },
      { id: 'FAQ:directions', title: '🗺️ Campus Directions',   description: 'Navigate the 1,400-acre campus' },
      { id: 'FAQ:medical',    title: '🏧 ATM & Essentials',    description: 'Cash, medical, grocery nearby' },
    ],
  },
];

// 3 contextual quick-reply buttons per topic (title ≤20 chars for Meta)
export const CONTEXT_BUTTONS: Record<string, Array<{ id: string; title: string }>> = {
  pool:       [{ id: 'FAQ:wellness',   title: '💆 Wellness'      }, { id: 'FAQ:yoga',       title: '🧘 Yoga'         }, { id: 'MENU:main', title: '📋 All topics'   }],
  food:       [{ id: 'FAQ:meditation', title: '🕉️ Meditation'    }, { id: 'FAQ:yatra',      title: '🌿 Yatra Garden'  }, { id: 'MENU:main', title: '📋 All topics'   }],
  airport:    [{ id: 'FAQ:directions', title: '🗺️ Directions'    }, { id: 'FAQ:food',       title: '🍽️ Dining'        }, { id: 'FAQ:medical', title: '🏧 ATM & cash' }],
  meditation: [{ id: 'FAQ:yatra',      title: '🌿 Yatra Garden'  }, { id: 'FAQ:yoga',       title: '🧘 Yoga'          }, { id: 'FAQ:wellness', title: '💆 Wellness'   }],
  yatra:      [{ id: 'FAQ:meditation', title: '🕉️ Meditation'    }, { id: 'FAQ:wellness',   title: '💆 Wellness'      }, { id: 'FAQ:yoga',  title: '🧘 Yoga'          }],
  wellness:   [{ id: 'FAQ:yoga',       title: '🧘 Yoga'          }, { id: 'FAQ:pool',       title: '🏊 Pool & Sports'  }, { id: 'MENU:main', title: '📋 All topics'   }],
  yoga:       [{ id: 'FAQ:meditation', title: '🕉️ Meditation'    }, { id: 'FAQ:wellness',   title: '💆 Wellness'      }, { id: 'FAQ:yatra', title: '🌿 Yatra Garden'   }],
  library:    [{ id: 'FAQ:pool',       title: '🏊 Pool & Sports' }, { id: 'FAQ:wellness',   title: '💆 Wellness'      }, { id: 'MENU:main', title: '📋 All topics'   }],
  medical:    [{ id: 'FAQ:food',       title: '🍽️ Dining'        }, { id: 'FAQ:directions', title: '🗺️ Directions'    }, { id: 'MENU:main', title: '📋 All topics'   }],
  directions: [{ id: 'FAQ:airport',    title: '✈️ Getting Here'  }, { id: 'FAQ:food',       title: '🍽️ Dining'        }, { id: 'MENU:main', title: '📋 All topics'   }],
  default:    [{ id: 'FAQ:pool',       title: '🏊 Pool & Sports' }, { id: 'FAQ:food',       title: '🍽️ Dining'        }, { id: 'MENU:main', title: '📋 All topics'   }],
};

export function inferTopicKey(text: string): string {
  const l = text.toLowerCase();
  if (/pool|swim|hisa|gym|sport|badminton|cricket/.test(l))                                    return 'pool';
  if (/food|eat|meal|dining hall|dining|lunch|dinner|breakfast|suruchi|fausto|canteen|cafe/.test(l)) return 'food';
  if (/airport|shamshabad|rgia|hyderabad|reach kanha|how to come|train|bus|tsrtc|secunderabad|shadnagar/.test(l)) return 'airport';
  if (/meditat|satsang|session.*tim|morning.*session|evening.*session|sitting/.test(l))        return 'meditation';
  if (/yatra|spiritual.*walk|symbolic/.test(l))                                                 return 'yatra';
  if (/wellness|ayurveda|panchakarma|massage|therapy|shirodhara|spa|detox/.test(l))            return 'wellness';
  if (/yoga|asana/.test(l))                                                                     return 'yoga';
  if (/library|books|reading|bookshop/.test(l))                                                 return 'library';
  if (/atm|cash|medical|hospital|pharmacy|grocery|provision/.test(l))                          return 'medical';
  if (/direction|nursery|main gate|campus.*nav|where is|landmark|getting around/.test(l))      return 'directions';
  return 'default';
}

// Maps FAQ:<topic> button IDs back to natural-language questions for answerConciergeQuestion
export const FAQ_TOPIC_QUESTIONS: Record<string, string> = {
  pool:       'Tell me about the swimming pool, gym, and HISA sports facilities at Kanha',
  food:       'What food options are available at Kanha? Is the Dining Hall free for visitors?',
  airport:    'How do I get from Hyderabad airport to Kanha Shantivanam?',
  meditation: 'What are the daily meditation session timings at Kanha Shantivanam?',
  yatra:      'Tell me about the Yatra Garden at Kanha — what is it and when is the best time to visit?',
  wellness:   'What Ayurveda and wellness treatments are available at Kanha Shantivanam?',
  yoga:       'Tell me about free yoga classes and sunrise yoga at Kanha Shantivanam',
  library:    'Is there a library or bookshop at Kanha? What hours is it open?',
  medical:    'Is there an ATM near Kanha? What about medical facilities and grocery options?',
  directions: 'How do I navigate around the Kanha campus? Give me directions from the Nursery to the Main Gate.',
};

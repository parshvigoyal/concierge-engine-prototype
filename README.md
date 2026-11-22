# concierge-engine-prototype
Prototype of a general-purpose guest concierge chatbot (WhatsApp), built September 2026.
Exported from the `concierge-ai-dev` branch of Curling-Property-Sync. Not deployed; not part of production.

- `concierge-engine/` — engine (types, orchestrator, evidence retriever, tests)
- `src/lib/whatsapp/faq/` and `src/lib/whatsapp/concierge-menu.ts` — chatbot FAQ / answer / menu logic
- `src/app/demo/concierge`, `src/app/demo/animation-concierge`, `src/app/dashboard/admin/concierge` — demo and admin UI
- `supabase/migrations/20260731_property_concierge_topics.sql` — topics table

Note: the engine imports modules (tools, state, verification, etc.) that were not committed on that branch, so it does not build standalone yet.

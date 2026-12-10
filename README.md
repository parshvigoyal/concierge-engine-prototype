# Concierge Engine

[![tests](https://github.com/parshvigoyal/concierge-engine-prototype/actions/workflows/tests.yml/badge.svg)](https://github.com/parshvigoyal/concierge-engine-prototype/actions/workflows/tests.yml)

A guest concierge chatbot for a sample meditation retreat, **Shantivan**. It runs entirely in the browser, so it costs ₹0 to host and ₹0 to use: no server, no database service, no AI API keys.

**Live demo:** https://parshvigoyal.github.io/concierge-engine-prototype/

Guests can ask about timings, food, travel and wellness, look up their booking, check room availability, and request an early check-in or late check-out. Next to the chat, a **How it answered** panel shows what the bot understood, which data it checked, which notes it used, and whether every fact in the reply could be traced back to the data.

## What it does

- **Understands several requests in one message.** For example, *"What's the Wi-Fi password, and is breakfast free?"* gets two answers.
- **Asks for anything missing.** A late check-out request asks for the booking code, then the time.
- **Asks before acting.** Requests are only recorded after the guest confirms, and only once, however many times they say yes.
- **Applies real rules.** Time limits and fees come from `property.json`. Availability is worked out from the bookings, and a request is refused when another guest is arriving.
- **Won't make things up.** A verifier checks that every time, price and distance in a reply appears in the data. If the bot can't find an answer, it says so and passes the question to the host.
- **Puts safety first.** Emergency messages get the emergency number and the reception number before anything else.
- **Copes with typos and casual Hinglish.** "swiming pool tmings", "wats the wify pasword" and "khana kahan milega" all get the right answer.
- **Keeps track of the conversation.** After "tell me about food", a follow-up like "and dinner?" stays on the same topic, and a booking code given once is remembered.
- **Is honest about the demo.** Problem reports, questions it couldn't answer and requests to talk to the host go into a **Host inbox** (under *Browse the sample data*). The bot says plainly that nothing is actually sent.
- **Works offline and installs as an app.** After the first visit, it opens even without internet. On a phone, you can add it to your home screen.

## How it works

```
docs/
  index.html, styles.css, app.js   chat UI and "How it answered" panel
  engine/
    understanding.js   splits a message into goals and picks up dates, times, guests and booking codes
    entities.js        reads dates ("this Saturday", "20 Dec") and times ("3pm", "at 11")
    tools.js           availability, booking lookup, early check-in, late check-out
    retriever.js       BM25 keyword search over the knowledge notes
    verifier.js        checks every number in a reply against the data
    concierge-engine.js  ties the steps together; the conversation state lives in a plain object
    text.js            tokenising, typo correction, Hinglish word map
  data/                the sample database, as JSON
    property.json   rules, timings, fees, contact details
    topics.json     13 menu topics and the words that point to each
    knowledge.json  81 notes the bot answers from
    rooms.json      4 room types with capacity, units and prices
    bookings.json   9 sample bookings
  sw.js, manifest.webmanifest, icons/   offline support and "add to home screen"
tests/
  engine.test.mjs      17 end-to-end conversation tests
```

The pipeline follows the original TypeScript engine in `archive/concierge-engine/`: understand → plan → clarify or confirm → run tools → retrieve evidence → write the reply → verify. The original version needed paid LLM calls for understanding and writing replies, and Supabase for data. In this version those steps are deterministic rules and templates, and the data is JSON files. That makes replies instant, free and predictable. Each reply takes about 1–3 ms.

Booking dates in `bookings.json` are stored as offsets from today, so the demo always has a guest checking in today and one arriving tomorrow.

## Change the data

Everything the bot knows is in `docs/data/`:

- **Add a fact:** add an entry to `knowledge.json` with a `category` that matches a topic key. Put the words guests are likely to type into the note itself — the search matches on words.
- **Add a topic:** add a row to `topics.json`. `regex_patterns` are the words that send a question to that topic.
- **Change rules:** edit check-in and check-out times, limits and fees in `property.json`.

Push your changes and the live site updates within a minute. Visitors who have the app cached get the new data the visit after.

Set `"demo_mode": false` in `property.json` if you ever connect real messaging; it removes the "nothing is actually sent" notes.

## Run it locally

```bash
npm start     # serves docs/ at http://localhost:3000
npm test      # runs the conversation tests (Node 18+, no dependencies)
```

Opening `index.html` straight from disk won't work, because browsers block loading the JSON files that way. Serve the folder instead.

## Host it on GitHub Pages (free)

In the repo, go to **Settings → Pages**. Set **Source** to *Deploy from a branch*, then pick **main** and the **/docs** folder, and save. The site appears at `https://<username>.github.io/concierge-engine-prototype/`.

## Earlier prototype

`archive/` holds the original TypeScript prototype (its `concierge-engine/`, `src/` and `supabase/` folders), exported from the `concierge-ai-dev` branch of Curling-Property-Sync. It was the WhatsApp version and depends on modules that were never committed, so it doesn't build on its own. It's kept for reference. The browser version in `docs/` is the one that runs.

## Full version

[concierge-engine](https://github.com/parshvigoyal/concierge-engine) is the full multilingual version in Python, with RAG over property knowledge, tool calling, guardrails and answer verification. It has a [live Streamlit demo](https://concierge-engine.streamlit.app/).

# The Ask window

Questions about the table, answered by Google's Gemini with the player's own free key. It only reads the game; an answer never changes it.
Ported from earthborne-rangers (`docs/ask.md` there); a fix in `gemini.ts` or `AskGemini.tsx` usually belongs in both.

- `src/ui/snapshot.ts`: `snapshot(g, { me, canControl })`, the table in words, made fresh for each question. Pure. A new prompt kind needs a case in `pending()`.
  **No spoilers**: dealt, boost and Drone cards are only counted, no deck contents or order (except faceup top cards, and decks you may search by hand),
  no RNG, no hand or choices of the other team, no choices made on a friend's device. Teammates' hands are sent, as the table shows them.
  The log goes as the Log window shows it.
- `src/ui/gemini.ts`: the key, model lookup, streaming, errors, and `RULES` (the instructions plus the whole glossary of `rules.ts`).
- The key: `localStorage` `champions.geminiKey`, sent only in the `x-goog-api-key` header. A key saved in Earthborne Rangers or the Arkham deck helper
  (same github.io site) is offered as a button, never used by itself.
- `src/ui/AskGemini.tsx`: the window, rendered by `App.tsx` beside the board, one per team so 1 v 1 opponents on one device don't read each other's
  questions. Closing (button, tap beside it, swipe right) keeps the conversation; leaving the table drops it.
- Buttons (`.ask-btn`, `onAsk`): left of the action pills above the hand, the top bar of the 1 v 1 console, and the "Your move" box.
- Tests: `src/ui/ask.test.ts`, with a stand-in for `fetch`. Never put a real key in the repo.

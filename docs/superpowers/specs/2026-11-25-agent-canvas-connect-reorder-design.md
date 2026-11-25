# Agent builder canvas: connect buttons by drawing lines, reorder buttons by dragging

Date: 2026-11-25. Status: approved approaches A2 + B1, design awaiting review.

## Intent

The CS team will edit the CS Support flow in the agent builder (`/agent/builder`, tab "Intents & QnA") instead of a developer editing `userjourney/UserJourney-CS-Support.json`. They want to:

1. Point a button at its target intent by drawing a line on the canvas, e.g. the main-menu button "Jakarta" to the intent "City Directory: Jakarta".
2. Change button order by dragging, e.g. move "FAQ" from the first main-menu button to the last.

Their edits must survive deploys.

## How it works today

- The Flow view (`SplitPaneFaq` → `ReactFlow`, `@xyflow/react` 12) draws two boxes per intent (question, answer) stacked in one column, joined by one edge. No edge goes from a button to another intent. Boxes can be dragged; nothing else is editable.
- The welcome menu is not on the canvas. At runtime its buttons come from `flow.config.welcomeMessageOptions` (`readWelcomeConfig`). The start-up sync copies them there from the intent "Start / Main Menu".
- Buttons are stored as a string `"Label|Target intent name, Label 2|Target 2"`. Server (`src/lib/quick-replies.ts` `parseOptions`) and SDK split on `,`, so a label or target containing a comma breaks.
- Saving (`handleSaveFlow` → `POST /api/flows`):
  - sends `metadata: { nodes, edges }`, but the route reads `nodes`/`edges` from the body top level and writes `metadata: { nodes: undefined, edges: undefined }`. Positions are never saved, and the flow's `metadata.sourceHash` (and `source`, `focus`) is wiped.
  - deletes and re-creates every intent with `metadata: { customPayload }`, dropping `fixedReply`, `category`, `city`, `centre`, `topic`, `source`. `fixedReply` stops the AI rewriting menus and cards (`widget/message/route.ts` ~770), and `centre` drives centre routing (~680). So one save changes bot behaviour.
  - re-creates intents with new ids.
- `scripts/docker/sync-knowledge.js` runs at container start. It rewrites all intents and the welcome config whenever `metadata.sourceHash` differs from the repo JSON's hash. Because a builder save wipes `sourceHash`, the next deploy always overwrites builder edits.

## Goals

1. **Canvas shows the flow as a tree:**
   - a "Welcome menu" node;
   - one node per intent (name, answer type, a short preview of the answer, and its buttons);
   - edges from each button to the intent it targets.
2. **Connect:**
   - Drag from a button's handle to an intent node to set that button's target to the intent's name.
   - Drawing from a button that already has a target replaces the target.
   - Selecting an edge and pressing Delete clears the target: the value becomes the label, as for any unconnected button.
   - Dropping on empty canvas does nothing.
3. **Reorder:**
   - Drag a button by its ⋮⋮ grip within its node, in the welcome node too.
   - The new order is the order of the stored options string.
4. **Layout:**
   - A "Rapikan" (auto-arrange) button lays the tree out left to right from the welcome node, one column per depth.
   - Intents not reachable from the welcome menu go in a separate column.
   - Node positions are saved per intent **name** in `flow.metadata.layout`. Names are used because ids change on every save. Nodes with no saved position get the auto layout.
5. **Saving is lossless for what the editor did not touch:**
   - intent `metadata` keys are kept as loaded;
   - flow `metadata` keys other than `layout` (`source`, `focus`, `sourceHash`, the new sync hash) are kept;
   - the `nodes`/`edges` body bug is fixed.
6. **Welcome menu edits** write `config.welcomeMessageOptions`, and the "Start / Main Menu" intent's `options` when that intent exists, so the two stay identical.
7. **Sync respects builder edits (A2):**
   - At sync time, store `metadata.syncedContentHash`: a stable hash of the flow content as the sync wrote it. That covers each intent's name, trainingPhrases, responseType, response, options and metadata, plus the welcome config fields.
   - On start, when the repo JSON changed, compare the DB content's hash with `syncedContentHash`:
     - **equal:** nobody edited, so apply the repo as today;
     - **different:** skip the flow and log `flow "<name>" was edited in the builder since the last sync; repository changes NOT applied (KB_FLOW_FORCE=true to overwrite)`.
   - Knowledge-base document sync is unaffected.
   - Flows synced before this change have `sourceHash` but no `syncedContentHash`:
     - **`sourceHash` equals the repo hash:** adopt the current DB content as synced (store its hash).
     - **`sourceHash` missing:** the old builder wiped it, so the flow was saved from the builder. Treat it as edited and skip.
     - **`sourceHash` present but different:** the repo changed and nobody saved from the builder. Apply as today.
8. **Comma safety:**
   - The builder rejects a comma in a button label, with an inline error, and disables Save while any label has one.
   - It refuses to connect a button to an intent whose name contains a comma.
   - The builder uses `parseOptions` from `src/lib/quick-replies.ts`, so it reads options exactly as the server does.

## Non-goals

- Creating, renaming or deleting intents, or editing answer text, on the canvas. These stay in the List view. Double-clicking a canvas node opens that intent in the List view.
- Undo/redo.
- Concurrent editing by two people. Last save wins, as today.
- Changing the `Label|Value, …` format, or writing builder edits back to the repo JSON.

## Anti-goals (would be a failure even if it works)

- A builder save that changes bot behaviour beyond what the editor changed, e.g. dropped `fixedReply` or `centre`.
- A deploy that silently overwrites the team's edits.
- A canvas too tangled to use with the CS flow's 64 intents and 76 buttons.

## Approaches considered

**Sync**

- **A1, repo only seeds:** after creation, the sync never touches an existing flow; a flag forces an update. Simple, but developer fixes to the flow need a manual step even when nobody edited.
- **A2, skip only when edited (chosen):**
  - repo updates still apply automatically while the flow is untouched;
  - edits are protected once the team saves from the builder;
  - production's flow has not been saved from the builder, so today's workflow keeps working.

**Canvas**

- **B1, everything on the canvas (chosen):** connect, reorder and arrange in one place, where the team sees the whole flow.
- **B2, connect on the canvas, reorder in the List view's button editor:** smaller, but the team switches views for two related tasks.

## Design notes for the builder

- **Pure helpers** in `src/lib/flow-canvas.ts`, unit-tested with vitest:
  - `optionsToEdges(intents, welcomeOptions)`;
  - `connectButton(options, index, targetName)`;
  - `disconnectButton(options, index)`;
  - `moveButton(options, from, to)`;
  - `treeLayout(intents, welcomeOptions, savedLayout)`;
  - `contentHash(flowContent)` (stable stringify with sorted keys; shared with `sync-knowledge.js` through `scripts/lib`).
- **Node handles:** one source `Handle` per button row, with id `btn-<index>`, and one target handle per intent node. `onConnect` maps `sourceHandle` to the button index. Edge ids are `<intent name>#<index>`.
- **Reorder inside a node:** the grip and the rows carry xyflow's `nodrag` class so a row drag does not move the node. Use pointer events (or HTML5 drag) within the node's list, with no new dependency. After a move, edges re-derive from the options string.
- **Layout:** hand-rolled breadth-first columns from the welcome node, with rows ordered by button order. No layout library.
- **Save payload:** `{ id, name, description, config, intents (with metadata), metadata: { ...loadedMetadata, layout } }`. The route merges metadata, keeping keys it does not get, and keeps each intent's metadata.
- **Tests:**
  - vitest for the helpers, the save route (metadata kept) and the sync decision (edited, untouched, legacy cases);
  - `tsc`;
  - a local `next build` via `docker build`.
- **After deploy:**
  - load the CS flow in the builder, save without changes, restart the container, and confirm the sync logs "not changed" or "edited, skipped" as expected;
  - confirm the E2E walkers still pass.

## Consequences to know

- Once the team saves the CS flow from the builder, changes to `UserJourney-CS-Support.json` / `build_cs_support.js` stop reaching production, by design. The repo JSON then no longer describes production.
- The E2E walkers (`scripts/e2e/cs-flow-*.{mjs,cjs}`, the adb walker) read their expected paths from that JSON. After team edits they must read the live flow instead. As part of this work, they take an optional flow file argument: the builder's existing "Export" (`/api/agent/flow/[id]/export`, login required) produces it. The repo JSON stays the default. Taking a file avoids a new unauthenticated endpoint. (Builder's call.)

## Left to the builder

- Node styling, the answer-preview length, and the exact look of the grip and handles. Follow the existing node components.
- Where the "Rapikan" button sits.

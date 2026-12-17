/**
 * Pure helpers for saving a flow from the agent builder (POST /api/flows).
 *
 * The builder only edits the canvas (nodes/edges) and, per intent, its name / phrases / response / options /
 * customPayload. Everything else stored in metadata must survive a save:
 *   - Flow.metadata: sourceHash, source, focus (scripts/docker/sync-knowledge.js compares sourceHash and
 *     overwrites builder edits on the next deploy when it is missing).
 *   - Intent.metadata: fixedReply, centre, category, city, topic, source (they drive widget behaviour).
 */

type Json = Record<string, unknown>;

const asObject = (v: unknown): Json =>
  v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Json) } : {};

/** The canvas sent by the builder: `metadata.nodes/edges` (current client) or top-level `nodes/edges`. */
export function canvasFromBody(body: unknown): { nodes?: unknown; edges?: unknown } {
  const b = asObject(body);
  const meta = asObject(b.metadata);
  return {
    nodes: meta.nodes !== undefined ? meta.nodes : b.nodes,
    edges: meta.edges !== undefined ? meta.edges : b.edges,
  };
}

/** Existing flow metadata with only nodes/edges replaced (when sent). Other keys are kept. */
export function mergeFlowMetadata(existing: unknown, canvas: { nodes?: unknown; edges?: unknown }): Json {
  const out = asObject(existing);
  if (canvas.nodes !== undefined) out.nodes = canvas.nodes;
  if (canvas.edges !== undefined) out.edges = canvas.edges;
  return out;
}

type ExistingIntent = { id: string; name: string; metadata: unknown };
type SavedIntent = { id?: unknown; name?: unknown; customPayload?: unknown };

/**
 * Metadata to write for each saved intent, in the order of `intents`. An intent keeps the metadata of the
 * existing intent it matches (by id first, which survives a rename; then by name), with customPayload taken
 * from the request when sent. Each existing intent is matched at most once.
 */
export function intentMetadataForSave(
  existingIntents: ExistingIntent[] | null | undefined,
  intents: SavedIntent[]
): Json[] {
  const existing = existingIntents ?? [];
  const claimed = new Set<ExistingIntent>();
  const byId = new Map(existing.map((e) => [e.id, e]));

  // First pass: id matches, so a renamed intent is not taken by another intent's name match.
  const matches: (ExistingIntent | undefined)[] = intents.map((intent) => {
    const hit = typeof intent?.id === 'string' ? byId.get(intent.id) : undefined;
    if (hit && !claimed.has(hit)) {
      claimed.add(hit);
      return hit;
    }
    return undefined;
  });

  // Second pass: name matches for the rest.
  intents.forEach((intent, i) => {
    if (matches[i]) return;
    const hit = existing.find((e) => !claimed.has(e) && e.name === intent?.name);
    if (hit) {
      claimed.add(hit);
      matches[i] = hit;
    }
  });

  return intents.map((intent, i) => {
    const meta = asObject(matches[i]?.metadata);
    if (intent?.customPayload !== undefined) meta.customPayload = intent.customPayload;
    return meta;
  });
}

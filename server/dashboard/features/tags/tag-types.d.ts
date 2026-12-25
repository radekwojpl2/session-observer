// The tags of the sessions (GET /api/tags).
type TagState = import('../../../lib/features/tags/tag-types').TagState;

interface TagView {
  answer: TagState | null;
  busy: boolean;
  result: ActionResult | null;
  filter: string;
}

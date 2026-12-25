// The Storage dialog (GET /api/storage).
type StorageUse = import('../../../lib/features/storage/storage-types').StorageUse;

interface StorageView {
  answer: StorageUse | null;
  error: string | null;
  loading: boolean;
  deleteBefore: string | null;
  deleting: boolean;
  result: ActionResult | null;
}

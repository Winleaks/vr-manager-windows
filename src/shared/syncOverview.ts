import type { DocumentSyncStatus } from './documentSyncTypes';

export type SyncOverview = {
  financial: {
    writer: boolean;
    publishing: boolean;
    pending: number;
    blocked: string[];
    temporary: boolean;
  } | null;
  documents: DocumentSyncStatus | null;
};

import type { Move } from './types';
import type { SearchRequest } from './rule';

export type { SearchRequest };

export interface SearchHandle {
  readonly result: Promise<Move | null>;
  readonly note?: string;
  cancel(): void;
}

export interface AIHost {
  request(request: SearchRequest): SearchHandle;
  dispose(): void;
}

export const UPDATE_DIRS: string[]
export interface UpdateState {
  pending?: { version: string }
  starting?: { version: string; prevVersion: string }
  rolledBack?: string
}
export function readState(root: string): UpdateState
export function writeState(root: string, state: UpdateState): void
export function applyPending(root: string): { applied?: string; rolledBack?: string }
export function confirmStart(root: string): void

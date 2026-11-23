import type { CloudStore } from '../api/_lib'
export function memoryStore(base?: string): CloudStore & {
  blobs: Map<string, { data: Buffer; contentType: string; uploadedAt?: Date }>
  acceptPut(token: string, data: Buffer): { status: number; body: Record<string, unknown> }
}

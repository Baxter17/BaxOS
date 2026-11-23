import type { CloudStore } from '../api/_lib'
export function memoryStore(base?: string): CloudStore & {
  blobs: Map<string, { data: Buffer; parts: Buffer[]; contentType: string; uploadedAt?: Date }>
  acceptPut(token: string, data: Buffer | Buffer[]): { status: number; body: Record<string, unknown> }
  acceptGet(token: string): { stream: ReadableStream<Uint8Array>; contentType: string; size: number } | null
  acceptMpu(token: string, headers: Record<string, string | undefined>, data: Buffer): { status: number; body: Record<string, unknown> }
}

// Typen für die Tests in BaxOS (tests/cloud-api.test.ts). Wird nicht ausgerollt.
export interface CloudStore {
  put(pathname: string, data: Buffer, contentType: string, overwrite: boolean): Promise<void>
  get(pathname: string, opts?: { fresh?: boolean }): Promise<{ stream: ReadableStream<Uint8Array>; contentType?: string; size?: number } | null>
  head(pathname: string): Promise<{ size: number; contentType?: string } | null>
  list(prefix: string): Promise<{ pathname: string; size: number; uploadedAt?: Date | string }[]>
  del(pathnames: string[]): Promise<void>
  presignPut(pathname: string, opts: { maxBytes: number; contentType: string; validMs?: number }): Promise<{ url: string; mpuUrl: string; headers: Record<string, string> }>
  /** Vorab signierte Lese-Adresse (große Dateien direkt vom Store). */
  presignGet?(pathname: string, opts: { validMs: number }): Promise<string>
}
type Env = Record<string, string | undefined>
type Route = (request: Request, env?: Env) => Promise<Response>
export const CATEGORIES: string[]
export const LIMITS: { image: number; video: number; thumb: number; board: number; entry: number; files: number; cards: number; entries: number }
export function setStore(store: CloudStore | null): void
export function sameKey(given: unknown, expected: unknown): boolean
export function guard(request: Request, env?: Env): Response | null
export function fileKind(name: unknown, type?: unknown): { kind: 'image' | 'video'; contentType: string; max: number } | null
export function safeName(name: unknown): string
export function uploadName(name: unknown, contentType: string): string
export const ORPHAN_MS: number
export const MULTIPART_FROM: number
export const PART_SIZE: number
export const STAMP_FILE: string
export function cleanBoard(v: unknown): { updatedAt: string; cards: Record<string, unknown>[] } | null
export const upload: Route
export const inbox: Route
export const file: Route
export const board: Route
export const thumb: Route
export function handle(route: Route, request: Request): Promise<Response>

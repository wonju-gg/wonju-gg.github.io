/**
 * 테스트 전용 Node 내장 모듈 최소 타입 선언.
 * (@types/node 패키지 추가 없이 Vitest 테스트에서 `node:child_process` · `node:fs` · `node:zlib` 를 쓰기 위한 shim)
 */
declare module 'node:child_process' {
  export function execFileSync(
    file: string,
    args?: readonly string[],
    options?: { cwd?: string; encoding?: string; stdio?: unknown }
  ): string;
}

declare module 'node:fs' {
  export function readFileSync(path: string): Buffer;
  export function readFileSync(path: string, encoding: string): string;
  export function readdirSync(path: string): string[];
  export function statSync(path: string): { isDirectory(): boolean };
  export function existsSync(path: string): boolean;
}

declare module 'node:zlib' {
  export function inflateSync(data: Buffer): Buffer;
}

interface Buffer extends Uint8Array {
  subarray(start?: number, end?: number): Buffer;
  toString(encoding?: string, start?: number, end?: number): string;
  readUInt32BE(offset: number): number;
}

declare const Buffer: {
  concat(list: readonly Uint8Array[]): Buffer;
};

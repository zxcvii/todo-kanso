// The few Node built-ins the worker uses; it runs in Node, but the plugin has no @types/node.
declare module 'node:fs/promises' {
  export function readFile(path: string, encoding: 'utf8'): Promise<string>
  export function writeFile(path: string, data: string): Promise<void>
  export function mkdir(path: string, options: { recursive: true }): Promise<string | undefined>
  export function mkdtemp(prefix: string): Promise<string>
  export function readdir(path: string): Promise<string[]>
  export type Dirent = { name: string; isDirectory(): boolean; isFile(): boolean; isSymbolicLink(): boolean }
  export function readdir(path: string, options: { withFileTypes: true }): Promise<Dirent[]>
  export function symlink(target: string, path: string): Promise<void>
  export function rename(from: string, to: string): Promise<void>
  export function rm(path: string, options?: { force?: boolean; recursive?: boolean }): Promise<void>
  export function stat(path: string): Promise<{ isDirectory(): boolean; isFile(): boolean; size: number }>
  export function chmod(path: string, mode: number): Promise<void>
}

declare module 'node:os' {
  export function tmpdir(): string
}

declare module 'node:child_process' {
  export function execFile(
    file: string,
    args: readonly string[],
    options: { timeout?: number; maxBuffer?: number; env?: Record<string, string | undefined>; cwd?: string },
    callback: (error: unknown, stdout: string, stderr: string) => void
  ): void
}

// The worker runs in Node; there are no @types/node, so declare the few globals it reads.
declare const process: {
  env: Record<string, string | undefined>
  execPath: string
  platform: string
}

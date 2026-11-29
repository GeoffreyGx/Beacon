// In-memory expo-file-system (the `File` / `Directory` / `Paths` API the app uses), see jest.config.js.
// `__files` maps a file URI to its bytes; it is cleared before each test (tests/setup.ts).
import { sha256Hex } from '../helpers';

// On globalThis so that modules loaded with jest.isolateModules() share the same disk.
const g = globalThis as { __mockFiles?: Map<string, Uint8Array>; __mockDirs?: Set<string> };
export const __files = (g.__mockFiles ??= new Map<string, Uint8Array>());
export const __dirs = (g.__mockDirs ??= new Set<string>());

type Part = string | File | Directory;
const join = (parts: Part[]) => {
  const joined = parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/');
  const [, scheme = '', path] = /^(\w+:\/\/)?(.*)$/.exec(joined)!;
  return scheme + path.replace(/\/{2,}/g, '/').replace(/(.)\/$/, '$1');
};

export class File {
  readonly uri: string;
  constructor(...parts: Part[]) {
    this.uri = join(parts);
  }
  get name() {
    return this.uri.slice(this.uri.lastIndexOf('/') + 1);
  }
  get exists() {
    return __files.has(this.uri);
  }
  get size() {
    return __files.get(this.uri)?.byteLength ?? 0;
  }
  private read() {
    const b = __files.get(this.uri);
    if (!b) throw new Error(`ENOENT ${this.uri}`);
    return b;
  }
  async text() {
    return new TextDecoder().decode(this.read());
  }
  async bytes() {
    return this.read();
  }
  async write(content: string | Uint8Array) {
    __files.set(this.uri, typeof content === 'string' ? new TextEncoder().encode(content) : content);
  }
  async move(dest: File, opts?: { overwrite?: boolean }) {
    if (dest.exists && !opts?.overwrite) throw new Error(`EEXIST ${dest.uri}`);
    __files.set(dest.uri, this.read());
    __files.delete(this.uri);
  }
  delete() {
    if (!__files.delete(this.uri)) throw new Error(`ENOENT ${this.uri}`);
  }
  async digest(_algo: 'SHA-256') {
    return sha256Hex(this.read());
  }
  async preview(_opts?: { mimeType?: string }) {}
  static downloadFileAsync = jest.fn(async (_url: string, dest: File, _opts?: object): Promise<File> => {
    throw new Error(`downloadFileAsync not mocked for ${dest.uri}`);
  });
}

export class Directory {
  readonly uri: string;
  constructor(...parts: Part[]) {
    this.uri = join(parts);
  }
  get name() {
    return this.uri.slice(this.uri.lastIndexOf('/') + 1);
  }
  get exists() {
    return __dirs.has(this.uri);
  }
  create(_opts?: object) {
    __dirs.add(this.uri);
  }
  delete() {
    for (const k of [...__files.keys()]) if (k.startsWith(`${this.uri}/`)) __files.delete(k);
    for (const d of [...__dirs]) if (d === this.uri || d.startsWith(`${this.uri}/`)) __dirs.delete(d);
  }
  list(): (File | Directory)[] {
    const direct = (k: string) => k.startsWith(`${this.uri}/`) && !k.slice(this.uri.length + 1).includes('/');
    return [
      ...[...__dirs].filter(direct).map((d) => new Directory(d)),
      ...[...__files.keys()].filter(direct).map((f) => new File(f)),
    ];
  }
}

export const Paths = {
  get document() {
    return new Directory('file:///document');
  },
  get cache() {
    return new Directory('file:///cache');
  },
};

// Type companion for the emscripten MODULARIZE/SINGLE_FILE build `vo-aac.mjs`.
// (.d.mts so bundler resolution pairs it with the .mjs import.)
export interface VoAacModule {
  cwrap(
    name: string,
    returnType: "number" | null,
    argTypes: ("number" | "string")[]
  ): (...args: number[]) => number;
  _malloc(size: number): number;
  _free(ptr: number): void;
  HEAPU8: Uint8Array;
  HEAP16: Int16Array;
}
declare const factory: (opts?: Record<string, unknown>) => Promise<VoAacModule>;
export default factory;

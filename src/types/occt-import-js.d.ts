// `occt-import-js` ships an emscripten WASM build with no TypeScript types
// and no `@types` package on npm. Declare only the surface the model viewer
// uses (STEP/IGES/BREP import), mirroring the shapes the library's own tests
// assert against.
declare module "occt-import-js" {
  type Vec3 = [number, number, number];

  interface OcctAttributes {
    position: { array: number[] };
    normal?: { array: number[] };
  }

  export interface OcctMesh {
    name?: string;
    /** Linear RGB in 0-1, when the source file assigns the part a color. */
    color?: Vec3;
    brep_faces?: Array<{ first: number; last: number; color: Vec3 | null }>;
    attributes: OcctAttributes;
    index: { array: number[] };
  }

  export interface OcctResult {
    success: boolean;
    root?: unknown;
    meshes: OcctMesh[];
  }

  export interface OcctModule {
    ReadStepFile(content: Uint8Array, params: object | null): OcctResult;
    ReadIgesFile(content: Uint8Array, params: object | null): OcctResult;
    ReadBrepFile(content: Uint8Array, params: object | null): OcctResult;
  }

  export interface OcctFactoryOptions {
    /** Resolves `occt-import-js.wasm`; used to point at a bundled asset URL. */
    locateFile?: (path: string, scriptDirectory?: string) => string;
  }

  const occtimportjs: (options?: OcctFactoryOptions) => Promise<OcctModule>;
  export default occtimportjs;
}

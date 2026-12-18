/**
 * Pure decode/geometry helpers for the PlayCanvas 3D model preview.
 *
 * Deliberately free of any `playcanvas` import so format sniffing, mesh
 * decoding and camera math can be unit-tested under jsdom (which has no
 * WebGL). The PlayCanvas-specific builders that consume these values live in
 * `playcanvas-model-viewer.tsx`.
 */
import type { OcctMesh } from "occt-import-js";

/** Renderer picked from the URL extension. Anything unrecognized falls back to
 * glTF/GLB, so every other format has to be matched explicitly above it. */
export type ModelFormat = "stl" | "step" | "3mf" | "gltf";

export type ClipAxis = "x" | "y" | "z";
export type ViewName = "iso" | "front" | "top" | "right";

/** Normalized model extent, in the viewer's 2.2-unit frame. */
export interface Bounds {
  min: [number, number, number];
  max: [number, number, number];
}

/** Vertex data in the shape PlayCanvas' `Mesh` expects. */
export interface MeshGeometry {
  positions: Float32Array;
  normals: Float32Array;
  /** Triangle index list for indexed meshes (STEP); omitted for STL soup. */
  indices?: Uint32Array;
  /** Linear RGB in 0-1, when the source file assigns the part a color. */
  color?: [number, number, number];
}

/** Model normalized to a 2.2-unit sphere centered on the origin, matching the
 * three.js viewer so both previews frame the same way. */
export const FIT_SIZE = 2.2;

const STL_HEADER_BYTES = 84;
const STL_TRIANGLE_BYTES = 50;
const NUMBER = "[-+0-9.eE]+";

/**
 * Picks the decoder from the URL extension. The URL may carry a
 * `?v=<counter>` cache-busting query and/or a fragment, so both are stripped
 * before the extension test.
 */
export function detectModelFormat(url: string): ModelFormat {
  const path = url.split("?")[0].split("#")[0].toLowerCase();
  if (path.endsWith(".stl")) return "stl";
  if (path.endsWith(".step") || path.endsWith(".stp")) return "step";
  if (path.endsWith(".3mf")) return "3mf";
  return "gltf";
}

/**
 * A binary STL declares its triangle count in the header and every triangle
 * is a fixed 50 bytes, so an exact size match is a reliable sniff. Files that
 * predate the spec may still start with `solid`, which is why size wins.
 */
function isBinaryStl(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < STL_HEADER_BYTES) return false;
  const triangles = new DataView(buffer).getUint32(80, true);
  return (
    STL_HEADER_BYTES + triangles * STL_TRIANGLE_BYTES === buffer.byteLength
  );
}

/** True when at least one normal was written by the source file. */
function hasUsableNormals(normals: Float32Array): boolean {
  for (let i = 0; i < normals.length; i += 3) {
    if (normals[i] !== 0 || normals[i + 1] !== 0 || normals[i + 2] !== 0) {
      return true;
    }
  }
  return false;
}

/** Flat (per-face) normals for a non-indexed triangle soup. */
export function computeFaceNormals(positions: Float32Array): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 9) {
    const ux = positions[i + 3] - positions[i];
    const uy = positions[i + 4] - positions[i + 1];
    const uz = positions[i + 5] - positions[i + 2];
    const vx = positions[i + 6] - positions[i];
    const vy = positions[i + 7] - positions[i + 1];
    const vz = positions[i + 8] - positions[i + 2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz) || 1;
    nx /= length;
    ny /= length;
    nz /= length;
    for (let v = 0; v < 3; v += 1) {
      const j = i + v * 3;
      normals[j] = nx;
      normals[j + 1] = ny;
      normals[j + 2] = nz;
    }
  }
  return normals;
}

/** Smooth (area-weighted, per-vertex) normals for an indexed mesh. */
export function computeIndexedNormals(
  positions: Float32Array,
  indices: Uint32Array,
): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3;
    const b = indices[i + 1] * 3;
    const c = indices[i + 2] * 3;
    const ux = positions[b] - positions[a];
    const uy = positions[b + 1] - positions[a + 1];
    const uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a];
    const vy = positions[c + 1] - positions[a + 1];
    const vz = positions[c + 2] - positions[a + 2];
    // Cross product magnitude is proportional to the triangle area, which
    // area-weights the contribution without a separate divide.
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const offset of [a, b, c]) {
      normals[offset] += nx;
      normals[offset + 1] += ny;
      normals[offset + 2] += nz;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= length;
    normals[i + 1] /= length;
    normals[i + 2] /= length;
  }
  return normals;
}

function parseBinaryStl(buffer: ArrayBuffer): MeshGeometry {
  const view = new DataView(buffer);
  const triangles = view.getUint32(80, true);
  const positions = new Float32Array(triangles * 9);
  const normals = new Float32Array(triangles * 9);
  let offset = STL_HEADER_BYTES;
  for (let t = 0; t < triangles; t += 1) {
    const nx = view.getFloat32(offset, true);
    const ny = view.getFloat32(offset + 4, true);
    const nz = view.getFloat32(offset + 8, true);
    offset += 12;
    for (let v = 0; v < 3; v += 1) {
      const i = t * 9 + v * 3;
      positions[i] = view.getFloat32(offset, true);
      positions[i + 1] = view.getFloat32(offset + 4, true);
      positions[i + 2] = view.getFloat32(offset + 8, true);
      normals[i] = nx;
      normals[i + 1] = ny;
      normals[i + 2] = nz;
      offset += 12;
    }
    offset += 2;
  }
  // Some exporters zero the facet normals; fall back to the geometry so the
  // surface is still shaded.
  return {
    positions,
    normals: hasUsableNormals(normals)
      ? normals
      : computeFaceNormals(positions),
  };
}

function parseAsciiStl(text: string): MeshGeometry {
  const facetNormals: Array<[number, number, number]> = [];
  const facetRe = new RegExp(
    `facet\\s+normal\\s+(${NUMBER})\\s+(${NUMBER})\\s+(${NUMBER})`,
    "g",
  );
  for (const match of text.matchAll(facetRe)) {
    facetNormals.push([Number(match[1]), Number(match[2]), Number(match[3])]);
  }

  const vertices: number[] = [];
  const vertexRe = new RegExp(
    `vertex\\s+(${NUMBER})\\s+(${NUMBER})\\s+(${NUMBER})`,
    "g",
  );
  for (const match of text.matchAll(vertexRe)) {
    vertices.push(Number(match[1]), Number(match[2]), Number(match[3]));
  }

  const positions = new Float32Array(vertices);
  const normals = new Float32Array(positions.length);
  for (let f = 0; f < facetNormals.length; f += 1) {
    const [nx, ny, nz] = facetNormals[f];
    for (let v = 0; v < 3; v += 1) {
      const i = (f * 3 + v) * 3;
      if (i + 2 >= normals.length) break;
      normals[i] = nx;
      normals[i + 1] = ny;
      normals[i + 2] = nz;
    }
  }

  return {
    positions,
    normals: hasUsableNormals(normals)
      ? normals
      : computeFaceNormals(positions),
  };
}

/**
 * Decodes a binary or ASCII STL file into a single flat-shaded triangle soup.
 * STL carries no per-part color or material, so the caller supplies the look.
 */
export function parseStl(buffer: ArrayBuffer): MeshGeometry {
  if (isBinaryStl(buffer)) return parseBinaryStl(buffer);
  const text = new TextDecoder().decode(buffer);
  if (/^\s*solid/i.test(text) && /facet\s+normal/i.test(text)) {
    return parseAsciiStl(text);
  }
  return parseBinaryStl(buffer);
}

/**
 * Converts the tessellated parts the OpenCascade WASM build (`occt-import-js`)
 * returns for a STEP/STP file into vertex data. Per-part color is preserved so
 * a multi-part assembly keeps its own materials.
 */
export function occtMeshesToGeometry(meshes: OcctMesh[]): MeshGeometry[] {
  return meshes.map((part) => {
    const positions = Float32Array.from(part.attributes.position.array);
    const indices = Uint32Array.from(part.index.array);
    const normals = part.attributes.normal
      ? Float32Array.from(part.attributes.normal.array)
      : computeIndexedNormals(positions, indices);
    return {
      positions,
      normals,
      indices,
      color: part.color
        ? [part.color[0], part.color[1], part.color[2]]
        : undefined,
    };
  });
}

/* ------------------------------------------------------------------------ *
 * 3MF
 *
 * A 3MF file is an OPC (ZIP) package whose geometry lives in one XML part,
 * conventionally `3D/3dmodel.model`. PlayCanvas ships no 3MF reader and there is
 * no three.js in this bundle to borrow one from, so the container is walked here
 * with the platform's own `DecompressionStream` — the same dependency-free,
 * deliberately-narrow approach `#/utils/tar-unpack` takes for tar.gz — and the
 * XML with `DOMParser`.
 *
 * Out of scope on purpose: the Stream (`s`), Beam and Sliced extensions,
 * per-triangle material groups, and encrypted or non-deflate members. Each is
 * optional in the spec, so a package that leans on one fails into the viewer's
 * "Failed to load 3D model" state instead of rendering half a model.
 *
 * Axes are passed through untouched, matching the STEP and STL paths: the same
 * CAD export keeps the same pose whichever format the user opens.
 * ------------------------------------------------------------------------ */

/** The spec-mandated name of the geometry part; its folder is not guaranteed. */
const THREE_MF_MODEL_PART = "3dmodel.model";
const ZIP_END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const ZIP_CENTRAL_HEADER = 0x02014b50;
const ZIP_LOCAL_HEADER = 0x04034b50;
/** An EOCD record may be followed by a comment of up to this many bytes. */
const ZIP_MAX_COMMENT = 0xffff;
const ZIP_STORED = 0;
const ZIP_DEFLATE = 8;
/** Any 32-bit size field that overflowed into the ZIP64 extra record. */
const ZIP64_SENTINEL = 0xffffffff;
/** Past this the "model" is a broken or hostile package, not a preview. */
const THREE_MF_MAX_XML_BYTES = 128 * 1024 * 1024;

/** A 3x4 row-major affine matrix: translation sits in each row's last column. */
type Transform = number[];
type Rgb = [number, number, number];

const IDENTITY_TRANSFORM: Transform = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

interface ZipMember {
  name: string;
  /** General-purpose bit 0: the member's data is encrypted. */
  encrypted: boolean;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  /** Offset of the member's local header, which is where its data begins. */
  localHeaderOffset: number;
}

interface ThreeMFObject {
  /** Local-space vertices, or null for an object that only composes others. */
  positions: Float32Array | null;
  indices: Uint32Array | null;
  /** `#RRGGBB` written straight on the object. */
  baseColor: Rgb | null;
  /** Material group / entry the object asks for, inherited by its children. */
  pid: string | null;
  pgroup: string | null;
  components: {
    objectId: string;
    transform: Transform;
    pid: string | null;
    pgroup: string | null;
  }[];
}

interface ThreeMFModel {
  objects: Map<string, ThreeMFObject>;
  /** `"<pid>:<pgroup>"` → color, for both color groups and materials. */
  colors: Map<string, Rgb>;
}

function childElements(parent: Element, localName: string): Element[] {
  return Array.from(parent.children).filter(
    (child) => child.localName === localName,
  );
}

/** Namespace-aware lookup: extensions qualify their tags (`m:material`). */
function descendantElements(root: Element, localName: string): Element[] {
  return Array.from(root.querySelectorAll("*")).filter(
    (element) => element.localName === localName,
  );
}

function numberAttribute(element: Element, name: string): number {
  const raw = element.getAttribute(name);
  if (raw === null) return 0;
  const value = Number.parseFloat(raw.trim());
  return Number.isFinite(value) ? value : 0;
}

/** `#RRGGBB`, or the spec's 8-digit form with trailing alpha; alpha is dropped. */
function parseRgb(raw: string | null): Rgb | null {
  if (!raw) return null;
  const hex = raw.trim().replace("#", "");
  const digits = hex.length === 8 ? hex.slice(0, 6) : hex;
  if (digits.length !== 6) return null;
  const value = Number.parseInt(digits, 16);
  if (Number.isNaN(value)) return null;
  return [
    ((value >> 16) & 0xff) / 255,
    ((value >> 8) & 0xff) / 255,
    (value & 0xff) / 255,
  ];
}

/**
 * The 4x3 `transform` attribute, or null when absent or malformed — a bad
 * matrix is dropped rather than guessed at, which leaves the part in place.
 */
function transformOf(element: Element): Transform | null {
  const raw = element.getAttribute("transform");
  if (!raw) return null;
  const values = raw.trim().split(/\s+/).map(Number);
  if (values.length !== 12 || values.some((value) => !Number.isFinite(value))) {
    return null;
  }
  return values;
}

function multiplyTransforms(a: Transform, b: Transform): Transform {
  const out: Transform = new Array(12);
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 4; column += 1) {
      out[row * 4 + column] =
        a[row * 4] * b[column] +
        a[row * 4 + 1] * b[4 + column] +
        a[row * 4 + 2] * b[8 + column] +
        // b's implicit fourth row is (0, 0, 0, 1).
        (column === 3 ? a[row * 4 + 3] : 0);
    }
  }
  return out;
}

function isIdentity(transform: Transform): boolean {
  return transform.every((value, index) => value === IDENTITY_TRANSFORM[index]);
}

/** Applies `transform` to every vertex of a local mesh. */
function transformPositions(
  positions: Float32Array,
  transform: Transform,
): Float32Array {
  if (isIdentity(transform)) return positions;
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    out[i] =
      transform[0] * x + transform[1] * y + transform[2] * z + transform[3];
    out[i + 1] =
      transform[4] * x + transform[5] * y + transform[6] * z + transform[7];
    out[i + 2] =
      transform[8] * x + transform[9] * y + transform[10] * z + transform[11];
  }
  return out;
}

/**
 * Lists the package members from the End Of Central Directory record.
 *
 * The central directory is the only dependable index: a writer that streamed
 * an entry leaves its sizes zero in the local header (data-descriptor mode) and
 * the local headers carry no ordering guarantee of their own.
 */
function readZipMembers(buffer: ArrayBuffer): ZipMember[] {
  const view = new DataView(buffer);
  if (view.byteLength < 22) return [];
  const earliest = Math.max(0, view.byteLength - 22 - ZIP_MAX_COMMENT);
  let end = -1;
  for (let offset = view.byteLength - 22; offset >= earliest; offset -= 1) {
    if (view.getUint32(offset, true) === ZIP_END_OF_CENTRAL_DIRECTORY) {
      end = offset;
      break;
    }
  }
  if (end < 0) return [];

  const count = view.getUint16(end + 10, true);
  const members: ZipMember[] = [];
  let offset = view.getUint32(end + 16, true);
  for (let index = 0; index < count; index += 1) {
    if (
      offset + 46 > view.byteLength ||
      view.getUint32(offset, true) !== ZIP_CENTRAL_HEADER
    ) {
      throw new Error("3MF: truncated central directory");
    }
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    members.push({
      name: new TextDecoder().decode(
        new Uint8Array(buffer, offset + 46, nameLength),
      ),
      encrypted: (view.getUint16(offset + 8, true) & 0x1) !== 0,
      method: view.getUint16(offset + 10, true),
      compressedSize: view.getUint32(offset + 20, true),
      uncompressedSize: view.getUint32(offset + 24, true),
      localHeaderOffset: view.getUint32(offset + 42, true),
    });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return members;
}

/** Reads one member's bytes; only the model part is ever inflated. */
async function readZipMember(
  buffer: ArrayBuffer,
  member: ZipMember,
): Promise<Uint8Array> {
  if (member.encrypted) {
    throw new Error("3MF: encrypted packages are not supported");
  }
  if (
    member.compressedSize === ZIP64_SENTINEL ||
    member.uncompressedSize === ZIP64_SENTINEL ||
    member.localHeaderOffset === ZIP64_SENTINEL
  ) {
    throw new Error("3MF: ZIP64 packages are not supported");
  }
  if (member.uncompressedSize > THREE_MF_MAX_XML_BYTES) {
    throw new Error("3MF: the model part is too large to preview");
  }
  const view = new DataView(buffer);
  const local = member.localHeaderOffset;
  if (
    local + 30 > view.byteLength ||
    view.getUint32(local, true) !== ZIP_LOCAL_HEADER
  ) {
    throw new Error("3MF: truncated local header");
  }
  // The local header repeats the name/extra lengths, and its own extra field
  // can be a different size than the central record's.
  const dataOffset =
    local +
    30 +
    view.getUint16(local + 26, true) +
    view.getUint16(local + 28, true);
  if (dataOffset + member.compressedSize > view.byteLength) {
    throw new Error("3MF: the model part runs past the end of the package");
  }
  const data = new Uint8Array(buffer, dataOffset, member.compressedSize);
  if (member.method === ZIP_STORED) return data;
  if (member.method !== ZIP_DEFLATE) {
    throw new Error(`3MF: ZIP method ${member.method} is not supported`);
  }

  // ZIP holds raw deflate — no zlib header — which is what `deflate-raw`
  // reads. Streamed from the bytes rather than a Blob, whose `stream()` the
  // jsdom test environment does not implement.
  const source = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(data);
      controller.close();
    },
  });
  const inflated = new Response(
    source.pipeThrough(new DecompressionStream("deflate-raw")),
  );
  return new Uint8Array(await inflated.arrayBuffer());
}

/** Collects the color palettes, keyed the way `pid`/`pgroup` address them. */
function readMaterialColors(resources: Element): Map<string, Rgb> {
  const colors = new Map<string, Rgb>();
  // The core spec's `<basematerials>`: `pid` picks the group, `pindex` the
  // ordinal of the `<base>` entry inside it.
  for (const group of childElements(resources, "basematerials")) {
    const pid = group.getAttribute("id");
    if (!pid) continue;
    childElements(group, "base").forEach((base, index) => {
      const rgb = parseRgb(
        base.getAttribute("displaycolor") ?? base.getAttribute("color"),
      );
      if (rgb) colors.set(`${pid}:${index}`, rgb);
    });
  }
  for (const group of childElements(resources, "materialgroup")) {
    const pid = group.getAttribute("id");
    if (!pid) continue;
    for (const colorGroup of childElements(group, "colorgroup")) {
      const id = colorGroup.getAttribute("id");
      const swatch = childElements(colorGroup, "color")[0];
      const rgb = parseRgb(swatch?.getAttribute("color") ?? null);
      if (id && rgb) colors.set(`${pid}:${id}`, rgb);
    }
    // A material borrows its color from the group its `style` points at.
    for (const material of childElements(group, "material")) {
      const id = material.getAttribute("id");
      const style = material.getAttribute("style");
      if (!id || !style?.startsWith("#")) continue;
      const rgb = colors.get(`${pid}:${style.slice(1)}`);
      if (rgb) colors.set(`${pid}:${id}`, rgb);
    }
  }
  return colors;
}

function readObjects(resources: Element): Map<string, ThreeMFObject> {
  const objects = new Map<string, ThreeMFObject>();
  for (const element of childElements(resources, "object")) {
    const id = element.getAttribute("id");
    // `support` bodies are sacrificial print material, not the part itself.
    if (!id || element.getAttribute("type") === "support") continue;

    const mesh = childElements(element, "mesh")[0];
    let positions: Float32Array | null = null;
    let indices: Uint32Array | null = null;
    if (mesh) {
      const vertices = descendantElements(mesh, "vertex");
      const points = new Float32Array(vertices.length * 3);
      vertices.forEach((vertex, index) => {
        points[index * 3] = numberAttribute(vertex, "x");
        points[index * 3 + 1] = numberAttribute(vertex, "y");
        points[index * 3 + 2] = numberAttribute(vertex, "z");
      });
      // A dangling triangle index would feed the GPU an out-of-range vertex, so
      // an exporter that wrote one loses just that facet.
      const triangles: number[] = [];
      for (const triangle of descendantElements(mesh, "triangle")) {
        const corners = [
          numberAttribute(triangle, "v1"),
          numberAttribute(triangle, "v2"),
          numberAttribute(triangle, "v3"),
        ];
        if (corners.some((corner) => corner < 0 || corner >= vertices.length)) {
          continue;
        }
        triangles.push(corners[0], corners[1], corners[2]);
      }
      positions = points;
      indices = triangles.length ? Uint32Array.from(triangles) : null;
    }

    const container = childElements(element, "components")[0];
    objects.set(id, {
      positions,
      indices,
      baseColor: parseRgb(
        childElements(element, "basecolor")[0]?.getAttribute("color") ?? null,
      ),
      pid: element.getAttribute("pid"),
      // Extensions name the palette entry (`pgroup`); basematerials index it.
      pgroup: element.getAttribute("pgroup") ?? element.getAttribute("pindex"),
      components: (container
        ? descendantElements(container, "component")
        : []
      ).map((component) => ({
        // Spec is `object`; some exporters (build123d included) write `objectid`.
        objectId:
          component.getAttribute("object") ??
          component.getAttribute("objectid") ??
          "",
        transform: transformOf(component) ?? IDENTITY_TRANSFORM,
        pid: component.getAttribute("pid"),
        pgroup:
          component.getAttribute("pgroup") ?? component.getAttribute("pindex"),
      })),
    });
  }
  return objects;
}

/**
 * Expands one `<item>` or `<component>` reference into leaf meshes: an object's
 * own triangles plus every object it composes, each with the accumulated
 * transform baked in. `visiting` stops a component cycle from recursing forever.
 */
function expandObject(
  model: ThreeMFModel,
  objectId: string,
  transform: Transform,
  inherited: { pid: string | null; pgroup: string | null },
  visiting: Set<string>,
): MeshGeometry[] {
  const object = model.objects.get(objectId);
  // A dangling reference is skipped so the rest of the build still shows.
  if (!object || visiting.has(objectId)) return [];

  // A reference's pid/pgroup overrides the defaults written on the object, and
  // a pid without an entry defaults to the palette's first color.
  const pid = inherited.pid ?? object.pid;
  const pgroup = inherited.pgroup ?? object.pgroup ?? (pid ? "0" : null);
  const color =
    object.baseColor ??
    (pid && pgroup ? (model.colors.get(`${pid}:${pgroup}`) ?? null) : null);

  const parts: MeshGeometry[] = [];
  if (object.positions && object.indices) {
    const positions = transformPositions(object.positions, transform);
    parts.push({
      positions,
      // 3MF writes no per-vertex normals for the mesh a preview needs; the
      // area-weighted ones match what the STEP path derives.
      normals: computeIndexedNormals(positions, object.indices),
      indices: object.indices,
      color: color ?? undefined,
    });
  }

  if (object.components.length) {
    visiting.add(objectId);
    for (const component of object.components) {
      parts.push(
        ...expandObject(
          model,
          component.objectId,
          multiplyTransforms(transform, component.transform),
          { pid: component.pid ?? pid, pgroup: component.pgroup ?? pgroup },
          visiting,
        ),
      );
    }
    visiting.delete(objectId);
  }
  return parts;
}

/**
 * Decodes a 3MF package into one geometry per visible mesh, preserving the
 * per-part colors a multi-material print carries.
 */
export async function parse3mf(buffer: ArrayBuffer): Promise<MeshGeometry[]> {
  const members = readZipMembers(buffer);
  const modelPart = members.find((member) =>
    member.name.toLowerCase().endsWith(THREE_MF_MODEL_PART),
  );
  if (!modelPart)
    throw new Error("3MF: the package holds no 3dmodel.model part");

  const xml = new TextDecoder().decode(await readZipMember(buffer, modelPart));
  const document = new DOMParser().parseFromString(xml, "application/xml");
  const root = document.documentElement;
  if (root?.localName !== "model") {
    throw new Error("3MF: the model part is not a 3MF <model>");
  }

  const resources = childElements(root, "resources")[0];
  const model: ThreeMFModel = {
    objects: resources ? readObjects(resources) : new Map(),
    colors: resources ? readMaterialColors(resources) : new Map(),
  };
  const build = childElements(root, "build")[0];
  const geometries: MeshGeometry[] = [];
  for (const item of build ? childElements(build, "item") : []) {
    const objectId =
      item.getAttribute("object") ?? item.getAttribute("objectid");
    if (!objectId) continue;
    geometries.push(
      ...expandObject(
        model,
        objectId,
        transformOf(item) ?? IDENTITY_TRANSFORM,
        {
          pid: item.getAttribute("pid"),
          pgroup: item.getAttribute("pgroup") ?? item.getAttribute("pindex"),
        },
        new Set(),
      ),
    );
  }
  if (!geometries.length) {
    throw new Error("3MF: the model has no renderable mesh");
  }
  return geometries;
}

/** Axis-aligned bounds of a set of decoded geometries, or `null` when empty. */
export function computeBounds(geometries: MeshGeometry[]): Bounds | null {
  if (!geometries.length) return null;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const geometry of geometries) {
    for (let i = 0; i < geometry.positions.length; i += 3) {
      for (let axis = 0; axis < 3; axis += 1) {
        const value = geometry.positions[i + axis];
        if (value < min[axis]) min[axis] = value;
        if (value > max[axis]) max[axis] = value;
      }
    }
  }
  if (!Number.isFinite(min[0])) return null;
  return { min, max };
}

export interface FitTransform {
  /** Midpoint of the raw model, subtracted so it is centered on the origin. */
  center: [number, number, number];
  /** Uniform scale that maps the largest dimension onto {@link FIT_SIZE}. */
  scale: number;
  /** Extent after centering and scaling; drives the section-view slider. */
  normalized: Bounds;
}

/**
 * Normalizes `bounds` into the viewer's 2.2-unit frame. The largest dimension
 * maps onto `FIT_SIZE`, so parts of any unit or scale frame identically.
 */
export function computeFit(
  bounds: Bounds,
  targetSize = FIT_SIZE,
): FitTransform {
  const size: [number, number, number] = [
    bounds.max[0] - bounds.min[0],
    bounds.max[1] - bounds.min[1],
    bounds.max[2] - bounds.min[2],
  ];
  const center: [number, number, number] = [
    (bounds.min[0] + bounds.max[0]) / 2,
    (bounds.min[1] + bounds.max[1]) / 2,
    (bounds.min[2] + bounds.max[2]) / 2,
  ];
  const maxDim = Math.max(size[0], size[1], size[2]) || 1;
  const scale = targetSize / maxDim;
  return {
    center,
    scale,
    normalized: {
      min: [
        (-size[0] * scale) / 2,
        (-size[1] * scale) / 2,
        (-size[2] * scale) / 2,
      ],
      max: [
        (size[0] * scale) / 2,
        (size[1] * scale) / 2,
        (size[2] * scale) / 2,
      ],
    },
  };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export interface OrbitState {
  /** Rotation around the world up axis, in degrees. */
  yaw: number;
  /** Elevation above the horizon, in degrees (clamped to ±89). */
  pitch: number;
  /** Distance from the pivot point. */
  distance: number;
  /** World-space pivot the camera orbits. */
  target: [number, number, number];
}

/** Standard camera poses. Distances frame the normalized 2.2-unit model. */
export const ORBIT_VIEWS: Record<ViewName, { yaw: number; pitch: number }> = {
  iso: { yaw: 45, pitch: 28 },
  front: { yaw: 0, pitch: 0 },
  // Not exactly 90°, otherwise the up vector becomes colinear with the view
  // direction and the look-at degenerates.
  top: { yaw: 0, pitch: 89.5 },
  right: { yaw: 90, pitch: 0 },
};

export const DEFAULT_DISTANCE = 5.4;
export const MIN_DISTANCE = 0.2;
export const MAX_DISTANCE = 30;
export const PITCH_LIMIT = 89;

/**
 * World-space position of an orbiting camera, from spherical coordinates
 * around `target`. `+Z` looks at the origin-front view and `yaw` rotates
 * counter-clockwise.
 */
export function orbitCameraPosition(
  state: OrbitState,
): [number, number, number] {
  const pitch = (state.pitch * Math.PI) / 180;
  const yaw = (state.yaw * Math.PI) / 180;
  const cosPitch = Math.cos(pitch);
  return [
    state.target[0] + state.distance * cosPitch * Math.sin(yaw),
    state.target[1] + state.distance * Math.sin(pitch),
    state.target[2] + state.distance * cosPitch * Math.cos(yaw),
  ];
}

/**
 * Section-view plane for an axis and a 0-100% travel. Normal points against
 * the axis so the retained half is `axis <= position`, matching the three.js
 * viewer's clipping direction.
 */
export function computeClipPlane(
  axis: ClipAxis,
  percent: number,
  bounds: Bounds,
): { point: [number, number, number]; normal: [number, number, number] } {
  const index = axis === "x" ? 0 : axis === "y" ? 1 : 2;
  const min = bounds.min[index];
  const max = bounds.max[index];
  const ratio = clamp(percent, 0, 100) / 100;
  const position = max - ratio * (max - min);
  const point: [number, number, number] = [0, 0, 0];
  const normal: [number, number, number] = [0, 0, 0];
  point[index] = position;
  normal[index] = -1;
  return { point, normal };
}

/**
 * Distance along `direction` (unit) at which `ray` first meets `sphere`, or
 * `null` when it misses. Powers double-click focus.
 */
export function raySphereDistance(
  origin: [number, number, number],
  direction: [number, number, number],
  center: [number, number, number],
  radius: number,
): number | null {
  const ox = origin[0] - center[0];
  const oy = origin[1] - center[1];
  const oz = origin[2] - center[2];
  const b = ox * direction[0] + oy * direction[1] + oz * direction[2];
  const c = ox * ox + oy * oy + oz * oz - radius * radius;
  const discriminant = b * b - c;
  if (discriminant < 0) return null;
  const root = Math.sqrt(discriminant);
  const near = -b - root;
  if (near >= 0) return near;
  const far = -b + root;
  return far >= 0 ? far : null;
}

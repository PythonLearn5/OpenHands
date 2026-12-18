/**
 * Pure decode/geometry helpers for the PlayCanvas 3D model preview.
 *
 * Deliberately free of any `playcanvas` import so format sniffing, mesh
 * decoding and camera math can be unit-tested under jsdom (which has no
 * WebGL). The PlayCanvas-specific builders that consume these values live in
 * `playcanvas-model-viewer.tsx`.
 */
import type { OcctMesh } from "occt-import-js";

/** Renderer picked from the URL extension. Anything that is not STL or STEP
 * is treated as glTF/GLB. */
export type ModelFormat = "stl" | "step" | "gltf";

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

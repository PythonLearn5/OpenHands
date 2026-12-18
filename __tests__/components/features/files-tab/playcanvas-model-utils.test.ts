import { describe, expect, it } from "vitest";
import type { OcctMesh } from "occt-import-js";

import {
  computeBounds,
  computeClipPlane,
  computeFit,
  detectModelFormat,
  occtMeshesToGeometry,
  orbitCameraPosition,
  parseStl,
  raySphereDistance,
} from "#/components/features/files-tab/playcanvas-model-utils";
import type { Bounds } from "#/components/features/files-tab/playcanvas-model-utils";

/** Builds a one-triangle binary STL with normal (0, 0, 1). */
function binaryStlTriangle(): ArrayBuffer {
  const buffer = new ArrayBuffer(84 + 50);
  const view = new DataView(buffer);
  view.setUint32(80, 1, true);
  const writeVertex = (offset: number, x: number, y: number, z: number) => {
    view.setFloat32(offset, x, true);
    view.setFloat32(offset + 4, y, true);
    view.setFloat32(offset + 8, z, true);
  };
  writeVertex(84, 0, 0, 1);
  writeVertex(96, 0, 0, 0);
  writeVertex(108, 1, 0, 0);
  writeVertex(120, 0, 1, 0);
  return buffer;
}

describe("detectModelFormat", () => {
  it("picks the decoder from the extension, ignoring a cache-busting query", () => {
    expect(detectModelFormat("/part.stl?v=7")).toBe("stl");
    expect(detectModelFormat("PART.STP")).toBe("step");
    expect(detectModelFormat("part.step#frag")).toBe("step");
    expect(detectModelFormat("/model.glb?v=2")).toBe("gltf");
  });
});

describe("parseStl", () => {
  it("decodes a binary triangle with its stored normal", () => {
    const geometry = parseStl(binaryStlTriangle());

    expect(Array.from(geometry.positions)).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    expect(Array.from(geometry.normals)).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1]);
  });

  it("decodes an ASCII solid and derives normals when the facets are zeroed", () => {
    const ascii = [
      "solid tri",
      "facet normal 0 0 0",
      "outer loop",
      "vertex 0 0 0",
      "vertex 2 0 0",
      "vertex 0 2 0",
      "endloop",
      "endfacet",
      "endsolid tri",
    ].join("\n");

    const geometry = parseStl(new TextEncoder().encode(ascii).buffer);

    expect(Array.from(geometry.positions)).toEqual([0, 0, 0, 2, 0, 0, 0, 2, 0]);
    // Zeroed facets fall back to the face normal of the flat triangle (+Z).
    expect(Array.from(geometry.normals)).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1]);
  });
});

describe("occtMeshesToGeometry", () => {
  it("keeps the part color and computes smooth normals when the file omits them", () => {
    const mesh = {
      color: [0.2, 0.4, 0.6],
      attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0] } },
      index: { array: [0, 1, 2] },
    } as OcctMesh;

    const [geometry] = occtMeshesToGeometry([mesh]);

    expect(geometry.color).toEqual([0.2, 0.4, 0.6]);
    expect(Array.from(geometry.indices ?? [])).toEqual([0, 1, 2]);
    expect(Array.from(geometry.normals)).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1]);
  });
});

describe("computeBounds", () => {
  it("unions every vertex and returns null for an empty model", () => {
    const bounds = computeBounds([
      {
        positions: new Float32Array([0, 0, 0, 2, 1, -1]),
        normals: new Float32Array(6),
      },
    ]);

    expect(bounds).toEqual({ min: [0, 0, -1], max: [2, 1, 0] });
    expect(computeBounds([])).toBeNull();
  });
});

describe("computeFit", () => {
  it("maps the largest dimension onto the fit size and centers the model", () => {
    const fit = computeFit({
      min: [-2, -1, -1],
      max: [2, 1, 1],
    });

    expect(fit.center).toEqual([0, 0, 0]);
    expect(fit.scale).toBeCloseTo(0.55);
    expect(fit.normalized.max[0]).toBeCloseTo(1.1);
  });
});

describe("computeClipPlane", () => {
  const bounds: Bounds = { min: [-1, -1, -1], max: [1, 1, 1] };

  it("retains the whole model at 0% and the minimum half at 100%", () => {
    expect(computeClipPlane("x", 0, bounds)).toEqual({
      point: [1, 0, 0],
      normal: [-1, 0, 0],
    });
    expect(computeClipPlane("x", 100, bounds)).toEqual({
      point: [-1, 0, 0],
      normal: [-1, 0, 0],
    });
  });

  it("selects the requested axis", () => {
    expect(computeClipPlane("z", 0, bounds).normal).toEqual([0, 0, -1]);
  });
});

describe("raySphereDistance", () => {
  it("returns the near hit distance and null for a ray that misses", () => {
    expect(raySphereDistance([0, 0, 5], [0, 0, -1], [0, 0, 0], 1)).toBeCloseTo(4);
    expect(raySphereDistance([0, 0, 5], [1, 0, 0], [0, 0, 0], 1)).toBeNull();
  });
});

describe("orbitCameraPosition", () => {
  it("places the front view on +Z at the orbit distance", () => {
    expect(
      orbitCameraPosition({
        yaw: 0,
        pitch: 0,
        distance: 5.4,
        target: [0, 0, 0],
      }),
    ).toEqual([0, 0, 5.4]);
  });
});

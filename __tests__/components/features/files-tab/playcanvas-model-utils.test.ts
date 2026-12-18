import { describe, expect, it } from "vitest";
import type { OcctMesh } from "occt-import-js";

import {
  computeBounds,
  computeClipPlane,
  computeFit,
  detectModelFormat,
  occtMeshesToGeometry,
  orbitCameraPosition,
  parse3mf,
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
    expect(detectModelFormat("/model.3mf")).toBe("3mf");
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

describe("parse3mf", () => {
  /** Compresses with the same raw-deflate stream format ZIP members use. */
  async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
    const source = new ReadableStream({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    });
    const packed = await new Response(
      source.pipeThrough(new CompressionStream("deflate-raw")),
    ).arrayBuffer();
    return new Uint8Array(packed);
  }

  interface ZipPart {
    name: string;
    data: Uint8Array;
    deflate?: boolean;
  }

  /** Assembles a minimal ZIP: local headers, central directory, EOCD. */
  async function buildZip(parts: ZipPart[]): Promise<ArrayBuffer> {
    const encoder = new TextEncoder();
    const locals: Uint8Array[] = [];
    const centrals: Uint8Array[] = [];
    let offset = 0;
    for (const part of parts) {
      const method = part.deflate ? 8 : 0;
      const data = part.deflate ? await deflateRaw(part.data) : part.data;
      const name = encoder.encode(part.name);

      const local = new Uint8Array(30 + name.length + data.length);
      const localView = new DataView(local.buffer);
      localView.setUint32(0, 0x04034b50, true);
      localView.setUint16(8, method, true);
      localView.setUint32(18, data.length, true);
      localView.setUint32(22, part.data.length, true);
      localView.setUint16(26, name.length, true);
      local.set(name, 30);
      local.set(data, 30 + name.length);

      const central = new Uint8Array(46 + name.length);
      const centralView = new DataView(central.buffer);
      centralView.setUint32(0, 0x02014b50, true);
      centralView.setUint16(10, method, true);
      centralView.setUint32(20, data.length, true);
      centralView.setUint32(24, part.data.length, true);
      centralView.setUint16(28, name.length, true);
      centralView.setUint32(42, offset, true);
      central.set(name, 46);

      locals.push(local);
      centrals.push(central);
      offset += local.length;
    }

    const centralStart = offset;
    const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
    const eocd = new Uint8Array(22);
    const eocdView = new DataView(eocd.buffer);
    eocdView.setUint32(0, 0x06054b50, true);
    eocdView.setUint16(8, parts.length, true);
    eocdView.setUint16(10, parts.length, true);
    eocdView.setUint32(12, centralSize, true);
    eocdView.setUint32(16, centralStart, true);

    const chunks = [...locals, ...centrals, eocd];
    const archive = new Uint8Array(
      chunks.reduce((sum, chunk) => sum + chunk.length, 0),
    );
    let cursor = 0;
    for (const chunk of chunks) {
      archive.set(chunk, cursor);
      cursor += chunk.length;
    }
    return archive.buffer;
  }

  const MODEL_PART = "3D/3dmodel.model";

  /** Two triangles (one with a dangling index), a composed object, materials. */
  const FULL_MODEL = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"',
    ' xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02">',
    "  <resources>",
    '    <m:materialgroup id="1">',
    '      <m:colorgroup id="1"><m:color color="#FF0000"/></m:colorgroup>',
    '      <m:colorgroup id="2"><m:color color="#0000FF"/></m:colorgroup>',
    "    </m:materialgroup>",
    '    <object id="1" type="model" pid="1" pgroup="1">',
    "      <mesh>",
    "        <vertices>",
    '          <vertex x="0" y="0" z="0"/>',
    '          <vertex x="1" y="0" z="0"/>',
    '          <vertex x="0" y="1" z="0"/>',
    "        </vertices>",
    "        <triangles>",
    '          <triangle v1="0" v2="1" v3="2"/>',
    '          <triangle v1="0" v2="1" v3="9"/>',
    "        </triangles>",
    "      </mesh>",
    "    </object>",
    '    <object id="2" type="model">',
    "      <components>",
    '        <component object="1" transform="1 0 0 0 0 1 0 2 0 0 1 0" pid="1" pgroup="2"/>',
    "      </components>",
    "    </object>",
    '    <object id="3" type="support">',
    "      <mesh>",
    '        <vertices><vertex x="5" y="5" z="5"/></vertices>',
    "      </mesh>",
    "    </object>",
    "  </resources>",
    "  <build>",
    '    <item object="2" transform="2 0 0 3 0 2 0 0 0 0 2 0"/>',
    '    <item object="1"/>',
    '    <item object="3"/>',
    "  </build>",
    "</model>",
  ].join("\n");

  function modelPartXml(): Uint8Array {
    return new TextEncoder().encode(FULL_MODEL);
  }

  it("expands the build, baking transforms, material overrides and support skips", async () => {
    // Arrange
    const archive = await buildZip([
      { name: MODEL_PART, data: modelPartXml() },
    ]);

    // Act
    const geometries = await parse3mf(archive);

    // Assert: one mesh per referenced model object, the support body dropped.
    expect(geometries).toHaveLength(2);
    const [composed, direct] = geometries;
    // The component's pid/pgroup override the object defaults, and both
    // transforms are baked in: (0,0,0) -> (3, 4, 0) under scale 2 + offsets.
    expect(Array.from(composed.positions)).toEqual([3, 4, 0, 5, 4, 0, 3, 6, 0]);
    expect(composed.color).toEqual([0, 0, 1]);
    // The item without a material reference keeps the object's own #FF0000.
    expect(Array.from(direct.positions)).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    expect(direct.color).toEqual([1, 0, 0]);
    // The triangle with the out-of-range index is dropped, leaving one facet.
    expect(Array.from(direct.indices ?? [])).toEqual([0, 1, 2]);
    // A flat counter-clockwise triangle faces +Z.
    expect(Array.from(direct.normals)).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1]);
  });

  it("inflates a deflated model part", async () => {
    // Arrange: 3MF writers deflate every part by default.
    const archive = await buildZip([
      { name: MODEL_PART, data: modelPartXml(), deflate: true },
    ]);

    // Act
    const geometries = await parse3mf(archive);

    // Assert
    expect(geometries).toHaveLength(2);
  });

  it("trusts the central directory when the local header sizes are zeroed", async () => {
    // Arrange: a writer that streamed the entry leaves both local-header size
    // fields at 0 (data-descriptor mode) while the central directory is exact.
    const archive = new Uint8Array(
      await buildZip([
        { name: MODEL_PART, data: modelPartXml(), deflate: true },
      ]),
    );
    new DataView(archive.buffer).setUint32(18, 0, true);
    new DataView(archive.buffer).setUint32(22, 0, true);

    // Act
    const geometries = await parse3mf(archive.buffer);

    // Assert
    expect(geometries).toHaveLength(2);
  });

  it("accepts the objectid spelling and core-spec basematerials palettes", async () => {
    // Arrange: exporters in the wild (build123d) reference build items with an
    // `objectid` attribute and color objects through `<basematerials>` entries
    // addressed by `pid` + `pindex` with trailing-alpha `#RRGGBBAA` colors.
    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">',
      "  <resources>",
      '    <basematerials id="1000">',
      '      <base name="steel" displaycolor="#B4B4BEFF"/>',
      "    </basematerials>",
      '    <object id="1" type="model" pid="1000" pindex="0">',
      "      <mesh>",
    "        <vertices>",
    '          <vertex x="0" y="0" z="0"/>',
    '          <vertex x="2" y="0" z="0"/>',
    '          <vertex x="0" y="2" z="0"/>',
    "        </vertices>",
    "        <triangles>",
    '          <triangle v1="0" v2="1" v3="2"/>',
    "        </triangles>",
    "      </mesh>",
    "    </object>",
    "  </resources>",
    "  <build>",
    '    <item objectid="1"/>',
    "  </build>",
    "</model>",
    ].join("\n");
    const archive = await buildZip([
      { name: MODEL_PART, data: new TextEncoder().encode(xml) },
    ]);

    // Act
    const geometries = await parse3mf(archive);

    // Assert: the reference resolves and the palette color lands, alpha stripped.
    expect(geometries).toHaveLength(1);
    expect(geometries[0].color).toEqual([0xb4 / 255, 0xb4 / 255, 0xbe / 255]);
  });

  it("rejects a package without a model part", async () => {
    // Arrange: the OPC content-types stub alone is not a 3MF model.
    const archive = await buildZip([
      {
        name: "[Content_Types].xml",
        data: new TextEncoder().encode('<?xml version="1.0"?><Types/>'),
      },
    ]);

    // Act + Assert
    await expect(parse3mf(archive)).rejects.toThrow(/3MF/);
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
    expect(raySphereDistance([0, 0, 5], [0, 0, -1], [0, 0, 0], 1)).toBeCloseTo(
      4,
    );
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

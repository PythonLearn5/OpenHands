/**
 * PlayCanvas build of the 3D model preview with an overlay toolbar: standard
 * views, reset, lighting presets, wireframe, auto-rotate, an X/Y/Z section
 * (clipping) plane and fullscreen. STL, 3MF, STEP/STP and glTF/GLB are supported.
 *
 * Everything format- and geometry-specific is decoded by `./playcanvas-model-utils`
 * (pure, no engine import); this module owns the PlayCanvas objects the decoded
 * values feed into. The preview replaced an equivalent three.js/react-three-fiber
 * implementation, so it keeps the same toolbar layout, translated labels and
 * `data-testid="model-viewer"` contract.
 */
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { Application, Entity } from "@playcanvas/react";
import { Camera, Light, Script } from "@playcanvas/react/components";
import { useApp, useAppEvent } from "@playcanvas/react/hooks";
import {
  BoundingBox,
  Color,
  Mesh,
  MeshInstance,
  Plane,
  RENDERSTYLE_SOLID,
  RENDERSTYLE_WIREFRAME,
  StandardMaterial,
  Vec2,
  Vec3,
} from "playcanvas";
import type { Entity as PcEntity, GraphicsDevice, Texture } from "playcanvas";
import { CameraControls } from "playcanvas/scripts/esm/camera-controls.mjs";
import { Grid } from "playcanvas/scripts/esm/grid.mjs";
import { ProceduralSky } from "playcanvas/scripts/esm/sky/procedural-sky.mjs";
import type { OcctMesh } from "occt-import-js";
import { useTranslation } from "react-i18next";
import {
  Box,
  Maximize,
  Minimize,
  RefreshCw,
  RotateCw,
  Scissors,
} from "lucide-react";

import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";
import { LoadingSpinner } from "#/components/shared/loading-spinner";
import { StyledTooltip } from "#/components/shared/buttons/styled-tooltip";
import { ConversationTabEmptyState } from "#/components/features/conversation/conversation-tab-empty-state";
import {
  DEFAULT_DISTANCE,
  MAX_DISTANCE,
  MIN_DISTANCE,
  ORBIT_VIEWS,
  PITCH_LIMIT,
  computeBounds,
  computeClipPlane,
  computeFit,
  detectModelFormat,
  occtMeshesToGeometry,
  orbitCameraPosition,
  parse3mf,
  parseStl,
  raySphereDistance,
} from "./playcanvas-model-utils";
import type {
  Bounds,
  ClipAxis,
  FitTransform,
  MeshGeometry,
  ModelFormat,
  ViewName,
} from "./playcanvas-model-utils";

interface ModelViewerProps {
  /**
   * Model URL. STL, 3MF, glTF/GLB and STEP/STP are supported. Empty disables
   * the viewer.
   */
  url?: string;
  /** Caller-owned sizing; defaults to fill the parent. */
  className?: string;
  /** Override material color (hex) for STL models. */
  color?: string;
  /** Override metalness 0-1 for STL models. */
  metalness?: number;
  /** Override roughness 0-1 for STL models. */
  roughness?: number;
}

const AXES: ClipAxis[] = ["x", "y", "z"];

const VIEW_LABEL_KEYS: Record<ViewName, I18nKey> = {
  iso: I18nKey.MODEL_VIEWER$VIEW_ISO,
  front: I18nKey.MODEL_VIEWER$VIEW_FRONT,
  top: I18nKey.MODEL_VIEWER$VIEW_TOP,
  right: I18nKey.MODEL_VIEWER$VIEW_RIGHT,
};

/**
 * Look used when a file carries no material at all — STL, and STEP solids the
 * tessellator did not colour.
 *
 * A previewer cannot guess a grade from `bracket_v2.stl`, so every untextured
 * part is shown as the one material CAD most often means: machine-finished
 * carbon steel. The values follow the industry convention for 45# steel
 * (`metalness` 0.85, `roughness` 0.38); callers that do know the material pass
 * `metalness` / `roughness` and override this entirely.
 */
const DEFAULT_COLOR = "#b4b4be";
const DEFAULT_METALNESS = 0.85;
const DEFAULT_ROUGHNESS = 0.38;

/** How a model is lit in the preview. */
type LightingPreset = "unlit" | "metal" | "studio";

/** Toolbar order: the button cycles through these, starting from `unlit`. */
const LIGHTING_ORDER: LightingPreset[] = ["unlit", "metal", "studio"];

const LIGHTING_LABEL_KEYS: Record<LightingPreset, I18nKey> = {
  unlit: I18nKey.MODEL_VIEWER$LIGHTING_FLAT,
  metal: I18nKey.MODEL_VIEWER$LIGHTING_METAL,
  studio: I18nKey.MODEL_VIEWER$LIGHTING_STUDIO,
};

interface LightingSettings {
  /** `false` renders every material flat, with no lights or reflections at all. */
  lit: boolean;
  /** Tone-mapping scale for the whole scene. */
  exposure: number;
  /** Flat fill, so faces turned away from the key light are still readable. */
  ambient: [number, number, number];
  /** Sky brightness; `0` drops the skydome and the environment atlas. */
  skyLuminance: number;
  /** Directional key light; `0` drops the lamp. */
  sunIntensity: number;
  /** Back-side directional, so a silhouette separates from the background. */
  rimIntensity: number;
  /** Directional from below, so the underside of a part is not pure black. */
  bounceIntensity: number;
}

/**
 * The lit presets are tuned for metallic CAD parts. A high-metalness surface has
 * almost no diffuse term, so it is drawn entirely by specular highlights and
 * environment reflections; a bright, uniform environment therefore washes the
 * geometry into a white blob — the reflections carry no direction and read as fog.
 *
 * Both lit presets instead push the sky dark and let shaped lamps supply the
 * highlights: `metal` keeps a dim sky so the sun disc stays the one bright
 * reflection, and `studio` drops it further in favour of a three-lamp product
 * shot. `exposure` stays near 1 because PlayCanvas defaults to linear tone
 * mapping, unlike the ACES curve that makes a brighter exposure read safely.
 */
const LIGHTING_PRESETS: Record<LightingPreset, LightingSettings> = {
  unlit: {
    lit: false,
    exposure: 1,
    ambient: [0, 0, 0],
    skyLuminance: 0,
    sunIntensity: 0,
    rimIntensity: 0,
    bounceIntensity: 0,
  },
  metal: {
    lit: true,
    exposure: 1.12,
    ambient: [0.16, 0.18, 0.22],
    skyLuminance: 0.26,
    sunIntensity: 0.9,
    rimIntensity: 0.34,
    bounceIntensity: 0.2,
  },
  studio: {
    lit: true,
    exposure: 1.15,
    ambient: [0.34, 0.34, 0.38],
    skyLuminance: 0.12,
    sunIntensity: 1,
    rimIntensity: 0.42,
    bounceIntensity: 0.26,
  },
};

/**
 * EulerAngles of the two shaped fill lamps. PlayCanvas shines a light along the
 * entity's *negative Y* axis, so these are chosen against that rule rather than
 * the `position` semantics a three.js directional light uses: `rim` comes from
 * behind and above, `bounce` from below.
 */
const RIM_ROTATION: [number, number, number] = [50, 150, 0];
const BOUNCE_ROTATION: [number, number, number] = [130, 40, 0];

/** OrbitControls' `autoRotateSpeed={1.5}` converted to radians per second. */
const AUTO_ROTATE_SPEED = (Math.PI / 30) * 1.5;

/** Real `Vec2` instances: `useScript` assigns props straight onto the script
 * instance without the engine's type coercion, so an array would not do. */
const ZOOM_RANGE = new Vec2(MIN_DISTANCE, MAX_DISTANCE);
const PITCH_RANGE = new Vec2(-PITCH_LIMIT, PITCH_LIMIT);
const GRID_FADE_RANGE = new Vec2(12, 30);
const GRID_MAJOR_COLOR = new Color(0.13, 0.83, 0.93, 0.55);
const GRID_MINOR_COLOR = new Color(0.23, 0.51, 0.96, 0.35);

const CLIP_FALLBACK_BOUNDS: Bounds = {
  min: [-1.1, -1.1, -1.1],
  max: [1.1, 1.1, 1.1],
};

/**
 * Standard camera positions. The fitted model is normalized to a 2.2-unit
 * sphere centered at the origin, so these distances frame it consistently.
 */
function viewPosition(view: ViewName): [number, number, number] {
  return orbitCameraPosition({
    ...ORBIT_VIEWS[view],
    distance: DEFAULT_DISTANCE,
    target: [0, 0, 0],
  });
}

const VIEW_POSITIONS: Record<ViewName, [number, number, number]> = {
  iso: viewPosition("iso"),
  front: viewPosition("front"),
  top: viewPosition("top"),
  right: viewPosition("right"),
};

function hexToRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.replace("#", ""), 16);
  return [
    ((value >> 16) & 0xff) / 255,
    ((value >> 8) & 0xff) / 255,
    (value & 0xff) / 255,
  ];
}

/** Bounding-sphere radius of the normalized model, used by double-click focus. */
function sphereRadius(bounds: Bounds | null): number {
  if (!bounds) return 1.1;
  return Math.max(
    0.001,
    Math.hypot(bounds.max[0], bounds.max[1], bounds.max[2]),
  );
}

async function readModelBytes(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url, {
    credentials: "include",
    cache: "no-cache",
  });
  if (!response.ok) {
    throw new Error(`Failed to read ${url}: ${response.status}`);
  }
  return response.arrayBuffer();
}

/**
 * STEP/STP is a CAD kernel format the engine cannot read directly. The
 * OpenCascade WASM build (`occt-import-js`) tessellates it to meshes in the
 * browser. Both the ~95 KB JS glue and the ~7 MB `.wasm` are imported on demand
 * inside the loader, so STL/GLB previews never download them.
 */
async function tessellateStep(url: string): Promise<OcctMesh[]> {
  const [{ default: createOcct }, { default: wasmUrl }, response] =
    await Promise.all([
      import("occt-import-js"),
      import("occt-import-js/dist/occt-import-js.wasm?url"),
      fetch(url, { credentials: "include", cache: "no-cache" }),
    ]);
  if (!response.ok) {
    throw new Error(`Failed to read ${url}: ${response.status}`);
  }
  const occt = await createOcct({ locateFile: () => wasmUrl });
  const result = occt.ReadStepFile(
    new Uint8Array(await response.arrayBuffer()),
    null,
  );
  if (!result.success || !result.meshes.length) {
    throw new Error("STEP tessellation produced no meshes");
  }
  return result.meshes;
}

/**
 * World-space bounds of every render component below `root`. Mesh instances
 * report their AABB in world space, so the union is directly comparable with
 * the normalized frame the model is fitted into.
 */
function measureWorldBounds(root: PcEntity): Bounds | null {
  const box = new BoundingBox();
  let found = false;
  for (const render of root.findComponents("render")) {
    for (const instance of render.meshInstances) {
      if (found) {
        box.add(instance.aabb);
      } else {
        box.copy(instance.aabb);
        found = true;
      }
    }
  }
  if (!found) return null;
  const min = box.getMin();
  const max = box.getMax();
  return { min: [min.x, min.y, min.z], max: [max.x, max.y, max.z] };
}

/**
 * Turns decoded vertex data into a render component on `entity` and returns a
 * disposer that tears the component, meshes and materials down again.
 */
function attachGeometry(
  device: GraphicsDevice,
  entity: PcEntity,
  geometries: MeshGeometry[],
  look: { color?: string; metalness?: number; roughness?: number },
): () => void {
  const meshes: Mesh[] = [];
  const materials: StandardMaterial[] = [];

  const instances = geometries.map((geometry) => {
    const vertexCount = geometry.positions.length / 3;
    const mesh = new Mesh(device);
    mesh.setPositions(geometry.positions, 3, vertexCount);
    mesh.setNormals(geometry.normals, 3, vertexCount);
    if (geometry.indices) {
      mesh.setIndices(geometry.indices, geometry.indices.length);
    }
    mesh.update();
    meshes.push(mesh);

    // Prefer the caller's color, then the part's own STEP color, then the
    // neutral grey the STL path defaults to.
    const material = new StandardMaterial();
    material.diffuse = new Color(
      ...(look.color
        ? hexToRgb(look.color)
        : (geometry.color ?? hexToRgb(DEFAULT_COLOR))),
    );
    material.useMetalness = true;
    material.metalness = look.metalness ?? DEFAULT_METALNESS;
    // PlayCanvas shades with gloss; the preview exposes roughness.
    material.gloss = 1 - (look.roughness ?? DEFAULT_ROUGHNESS);
    material.update();
    materials.push(material);

    return new MeshInstance(mesh, material);
  });

  entity.addComponent("render", { meshInstances: instances });

  return () => {
    // `<Application>` destroys the PlayCanvas app from a layout-effect cleanup,
    // which React runs before this passive one. On unmount the engine has then
    // already removed every component and freed the device, and `app.systems`
    // is null — so `removeComponent("render")` would dereference it and throw
    // `Cannot read properties of null (reading 'render')` out of the teardown.
    // A detached component is the signal that there is nothing left to unwind.
    if (!entity.render) return;
    entity.removeComponent("render");
    meshes.forEach((mesh) => mesh.destroy());
    materials.forEach((material) => material.destroy());
  };
}

function applyWireframe(root: PcEntity, wireframe: boolean): void {
  const style = wireframe ? RENDERSTYLE_WIREFRAME : RENDERSTYLE_SOLID;
  for (const render of root.findComponents("render")) {
    for (const instance of render.meshInstances) {
      instance.renderStyle = style;
    }
  }
}

function applyClipping(root: PcEntity, clipPlanes: Plane[] | null): void {
  for (const render of root.findComponents("render")) {
    render.clippingPlanes = clipPlanes ?? [];
  }
}

/** Base-color values a material had before it was converted to unlit. */
interface UnlitBackup {
  useSkybox: boolean;
  diffuse: Color;
  diffuseMap: Texture | null;
  emissive: Color;
  emissiveMap: Texture | null;
}

/** Kept outside the material so a shared glTF material is only converted once. */
const unlitBackups = new WeakMap<StandardMaterial, UnlitBackup>();

/**
 * Switches every material below `root` between flat color and the lit path.
 *
 * Unlit reuses the engine's own `KHR_materials_unlit` recipe: once lighting is
 * off the shader drops the diffuse term completely, so the base color has to be
 * handed to `emissive` (with its map) before `diffuse` is cleared, and `useSkybox`
 * has to go off or the environment atlas would still add reflections. What the
 * conversion takes away is stored in `unlitBackups` so switching back restores an
 * authored glTF material exactly as the file described it.
 */
function applyLighting(root: PcEntity, lit: boolean): void {
  for (const render of root.findComponents("render")) {
    for (const instance of render.meshInstances) {
      const material = instance.material;
      if (!(material instanceof StandardMaterial)) continue;
      const backup = unlitBackups.get(material);
      if (lit) {
        if (!backup) continue;
        unlitBackups.delete(material);
        material.useLighting = true;
        material.useSkybox = backup.useSkybox;
        material.diffuse.copy(backup.diffuse);
        material.diffuseMap = backup.diffuseMap;
        material.emissive.copy(backup.emissive);
        material.emissiveMap = backup.emissiveMap;
      } else if (!backup && material.useLighting) {
        // A glTF that declares KHR_materials_unlit is already flat; its base
        // color lives in `emissive`, so re-running the recipe would blank it.
        unlitBackups.set(material, {
          useSkybox: material.useSkybox,
          diffuse: material.diffuse.clone(),
          diffuseMap: material.diffuseMap,
          emissive: material.emissive.clone(),
          emissiveMap: material.emissiveMap,
        });
        material.emissive.copy(material.diffuse);
        material.emissiveMap = material.diffuseMap;
        material.diffuse.set(1, 1, 1);
        material.diffuseMap = null;
        material.useLighting = false;
        material.useSkybox = false;
      }
      material.update();
    }
  }
}

interface ModelContentProps {
  format: ModelFormat;
  url: string;
  color?: string;
  metalness?: number;
  roughness?: number;
  lighting: LightingPreset;
  wireframe: boolean;
  clipPlanes: Plane[] | null;
  onReady: () => void;
  onError: () => void;
  onBounds: (bounds: Bounds) => void;
}

/**
 * Builds the model hierarchy for the chosen format, centers and scales it into
 * the viewer's 2.2-unit frame and keeps the lighting/wireframe/section-plane
 * state applied to whichever render components the format produced.
 */
function ModelContent({
  format,
  url,
  color,
  metalness,
  roughness,
  lighting,
  wireframe,
  clipPlanes,
  onReady,
  onError,
  onBounds,
}: ModelContentProps) {
  const app = useApp();
  const entityRef = useRef<PcEntity>(null);
  const [fit, setFit] = useState<FitTransform | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const entity = entityRef.current;
    if (!app || !entity) return undefined;
    let cancelled = false;
    let dispose: (() => void) | null = null;

    // Materials are about to be replaced, so the look effects have to run again
    // even when the previous model left `ready` set.
    setReady(false);

    const settle = (bounds: Bounds | null) => {
      if (cancelled) return;
      if (bounds) {
        const transform = computeFit(bounds);
        setFit(transform);
        onBounds(transform.normalized);
      }
      setReady(true);
      onReady();
    };

    if (format === "gltf") {
      // glTF/GLB is loaded as a `container` asset so the engine parses both
      // `.glb` and `.gltf` (including any external buffers and textures).
      app.assets.loadFromUrl(url, "container", (error, asset) => {
        if (cancelled) return;
        const resource = asset?.resource;
        if (error || !resource) {
          onError();
          return;
        }
        const root = resource.instantiateRenderEntity();
        entity.addChild(root);
        dispose = () => root.destroy();
        settle(measureWorldBounds(entity));
      });
    } else {
      void (async () => {
        try {
          let geometries: MeshGeometry[];
          if (format === "stl") {
            geometries = [parseStl(await readModelBytes(url))];
          } else if (format === "3mf") {
            geometries = await parse3mf(await readModelBytes(url));
          } else {
            geometries = occtMeshesToGeometry(await tessellateStep(url));
          }
          if (cancelled) return;
          dispose = attachGeometry(app.graphicsDevice, entity, geometries, {
            color,
            metalness,
            roughness,
          });
          settle(computeBounds(geometries));
        } catch {
          if (!cancelled) onError();
        }
      })();
    }

    return () => {
      cancelled = true;
      dispose?.();
    };
  }, [
    app,
    format,
    url,
    color,
    metalness,
    roughness,
    onReady,
    onError,
    onBounds,
  ]);

  // Center and scale the model once its measured extent is known.
  useEffect(() => {
    const entity = entityRef.current;
    if (!entity || !fit) return;
    entity.setPosition(
      -fit.center[0] * fit.scale,
      -fit.center[1] * fit.scale,
      -fit.center[2] * fit.scale,
    );
    entity.setLocalScale(fit.scale, fit.scale, fit.scale);
  }, [fit]);

  useEffect(() => {
    const entity = entityRef.current;
    if (entity && ready) applyLighting(entity, LIGHTING_PRESETS[lighting].lit);
  }, [ready, lighting]);

  useEffect(() => {
    const entity = entityRef.current;
    if (entity && ready) applyWireframe(entity, wireframe);
  }, [ready, wireframe]);

  useEffect(() => {
    const entity = entityRef.current;
    if (entity && ready) applyClipping(entity, clipPlanes);
  }, [ready, clipPlanes]);

  return <Entity ref={entityRef} name="model" />;
}

interface ViewerHandle {
  setView: (view: ViewName) => void;
  focusAt: (clientX: number, clientY: number) => void;
}

interface SceneProps {
  format: ModelFormat;
  url: string;
  color?: string;
  metalness?: number;
  roughness?: number;
  lighting: LightingPreset;
  wireframe: boolean;
  autoRotate: boolean;
  clipPlanes: Plane[] | null;
  bounds: Bounds | null;
  onReady: () => void;
  onError: () => void;
  onBounds: (bounds: Bounds) => void;
}

/** Scene graph, camera rig and toolbar bridge for one open model. */
const Scene = forwardRef<ViewerHandle, SceneProps>(function Scene(
  {
    format,
    url,
    color,
    metalness,
    roughness,
    lighting,
    wireframe,
    autoRotate,
    clipPlanes,
    bounds,
    onReady,
    onError,
    onBounds,
  },
  ref,
) {
  const app = useApp();
  const cameraRef = useRef<PcEntity>(null);
  const controlsRef = useRef<CameraControls>(null);
  const autoRotateRef = useRef(autoRotate);
  const boundsRef = useRef(bounds);
  const preset = LIGHTING_PRESETS[lighting];

  useEffect(() => {
    autoRotateRef.current = autoRotate;
  }, [autoRotate]);

  useEffect(() => {
    boundsRef.current = bounds;
  }, [bounds]);

  useEffect(() => {
    app.scene.exposure = preset.exposure;
    app.scene.ambientLight.set(...preset.ambient);
  }, [app, preset]);

  // Establish the initial isometric pose once the controls script exists.
  useEffect(() => {
    controlsRef.current?.reset(
      new Vec3(0, 0, 0),
      new Vec3(...VIEW_POSITIONS.iso),
    );
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      setView: (view) => {
        controlsRef.current?.reset(
          new Vec3(0, 0, 0),
          new Vec3(...VIEW_POSITIONS[view]),
        );
      },
      focusAt: (clientX, clientY) => {
        const cameraEntity = cameraRef.current;
        const camera = cameraEntity?.camera;
        const controls = controlsRef.current;
        if (!cameraEntity || !camera || !controls) return;
        const rect = app.graphicsDevice.canvas.getBoundingClientRect();
        // `screenToWorld` walks `cameraz` units down the pixel's ray, so asking
        // for one unit yields the ray direction from the camera.
        const reachable = camera.screenToWorld(
          clientX - rect.left,
          clientY - rect.top,
          1,
          undefined,
          rect.width,
          rect.height,
        );
        const origin = cameraEntity.getPosition();
        const dx = reachable.x - origin.x;
        const dy = reachable.y - origin.y;
        const dz = reachable.z - origin.z;
        const length = Math.hypot(dx, dy, dz) || 1;
        const distance = raySphereDistance(
          [origin.x, origin.y, origin.z],
          [dx / length, dy / length, dz / length],
          [0, 0, 0],
          sphereRadius(boundsRef.current),
        );
        if (distance === null) return;
        controls.focus(
          new Vec3(
            origin.x + (dx / length) * distance,
            origin.y + (dy / length) * distance,
            origin.z + (dz / length) * distance,
          ),
        );
      },
    }),
    [app],
  );

  useAppEvent("update", (dt) => {
    if (!autoRotateRef.current) return;
    const controls = controlsRef.current;
    const cameraEntity = cameraRef.current;
    if (!controls || !cameraEntity) return;
    const focus = controls.focusPoint;
    const position = cameraEntity.getPosition();
    const dx = position.x - focus.x;
    const dz = position.z - focus.z;
    const angle = AUTO_ROTATE_SPEED * dt;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    // `reset` interpolates with its own damping, so stepping the target every
    // frame reads as a smooth orbit rather than a jump.
    controls.reset(
      new Vec3(focus.x, focus.y, focus.z),
      new Vec3(
        focus.x + dx * cos - dz * sin,
        position.y,
        focus.z + dx * sin + dz * cos,
      ),
    );
  });

  return (
    <>
      <Entity ref={cameraRef} name="camera">
        <Camera fov={45} nearClip={0.02} farClip={200} clearColor="#4a5568" />
        <Script
          ref={controlsRef}
          script={CameraControls}
          enableFly={false}
          enableOrbit
          enablePan
          zoomRange={ZOOM_RANGE}
          pitchRange={PITCH_RANGE}
        />
      </Entity>
      {/* A procedural sky bakes the environment atlas, so metalness has something
          to reflect without fetching an external HDR. Its luminance is kept well
          below the key light on purpose: a bright sky reflects almost equally off
          every face, which reads as fog over a metal part, whereas a dim sky leaves
          the sun disc as the single sharp reflection. An unlit preset leaves the
          entity out entirely — destroying the script drops the atlas and the
          skydome, which returns the camera's clear color as the backdrop. */}
      {preset.skyLuminance > 0 && (
        <Entity name="sky">
          <Script script={ProceduralSky} luminance={preset.skyLuminance} />
        </Entity>
      )}
      {preset.sunIntensity > 0 && (
        <Entity name="sun" rotation={[45, 30, 0]}>
          <Light
            type="directional"
            intensity={preset.sunIntensity}
            castShadows
          />
        </Entity>
      )}
      {/* The key light alone leaves the far side and the underside of a part black.
          These two shape it instead: a back-side rim separates the silhouette from
          the background, and a low bounce lifts the underside. Neither casts shadows,
          so they only add highlights. */}
      {preset.rimIntensity > 0 && (
        <Entity name="rim" rotation={RIM_ROTATION}>
          <Light type="directional" intensity={preset.rimIntensity} />
        </Entity>
      )}
      {preset.bounceIntensity > 0 && (
        <Entity name="bounce" rotation={BOUNCE_ROTATION}>
          <Light type="directional" intensity={preset.bounceIntensity} />
        </Entity>
      )}
      <Entity name="grid" position={[0, -1.2, 0]}>
        <Script
          script={Grid}
          spacing={0.4}
          fadeRange={GRID_FADE_RANGE}
          majorLineColor={GRID_MAJOR_COLOR}
          minorLineColor={GRID_MINOR_COLOR}
          showAxes={false}
        />
      </Entity>
      <ModelContent
        format={format}
        url={url}
        color={color}
        metalness={metalness}
        roughness={roughness}
        lighting={lighting}
        wireframe={wireframe}
        clipPlanes={clipPlanes}
        onReady={onReady}
        onError={onError}
        onBounds={onBounds}
      />
    </>
  );
});

function ToolbarButton({
  label,
  active = false,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <StyledTooltip content={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={active}
        onClick={onClick}
        className={cn(
          "inline-flex h-7 min-w-7 items-center justify-center rounded-md border px-2 text-xs font-medium backdrop-blur-sm transition-colors",
          active
            ? "border-accent bg-accent text-on-accent"
            : "border-border-subtle bg-overlay/80 text-foreground hover:bg-surface-raised",
        )}
      >
        {children}
      </button>
    </StyledTooltip>
  );
}

/**
 * Self-contained 3D model preview with an overlay toolbar: standard views,
 * reset, lighting presets, wireframe, auto-rotate, an X/Y/Z section (clipping)
 * plane and fullscreen. STL, 3MF, STEP/STP and glTF/GLB are supported; state resets
 * whenever the URL changes so a re-generated model is shown fresh.
 */
export function ModelViewer({
  url,
  className,
  color,
  metalness,
  roughness,
}: ModelViewerProps) {
  const { t } = useTranslation("openhands");
  const wrapRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<ViewerHandle>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [lighting, setLighting] = useState<LightingPreset>("unlit");
  const [wireframe, setWireframe] = useState(false);
  const [autoRotate, setAutoRotate] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [clipEnabled, setClipEnabled] = useState(false);
  const [clipAxis, setClipAxis] = useState<ClipAxis>("x");
  const [clipPercent, setClipPercent] = useState(0);
  const [bounds, setBounds] = useState<Bounds | null>(null);

  // The section plane is world-space and the model is normalized into the same
  // frame, so the decoded bounds map straight onto it.
  const clipPlanes = useMemo(() => {
    if (!clipEnabled) return null;
    const { point, normal } = computeClipPlane(
      clipAxis,
      clipPercent,
      bounds ?? CLIP_FALLBACK_BOUNDS,
    );
    return [
      new Plane().setFromPointNormal(
        new Vec3(point[0], point[1], point[2]),
        new Vec3(normal[0], normal[1], normal[2]),
      ),
    ];
  }, [clipEnabled, clipAxis, clipPercent, bounds]);

  const onBounds = useCallback((next: Bounds) => setBounds(next), []);
  const onReady = useCallback(() => setLoaded(true), []);
  const onError = useCallback(() => setFailed(true), []);

  // Reset load state and section state whenever the model URL changes.
  useEffect(() => {
    setLoaded(false);
    setFailed(false);
    setClipEnabled(false);
    setClipPercent(0);
    setBounds(null);
  }, [url]);

  useEffect(() => {
    const onFullscreenChange = () =>
      setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () =>
      document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void wrapRef.current?.requestFullscreen();
    }
  }, []);

  const cycleLighting = useCallback(() => {
    setLighting((current) => {
      const index = LIGHTING_ORDER.indexOf(current);
      return LIGHTING_ORDER[(index + 1) % LIGHTING_ORDER.length];
    });
  }, []);

  const toggleClip = useCallback(() => {
    // Open and close both start fully retained so nothing vanishes on open.
    setClipPercent(0);
    setClipEnabled((value) => !value);
  }, []);

  const onDoubleClick = useCallback((event: React.MouseEvent) => {
    // Only the canvas pans the camera; the overlay toolbar keeps its clicks.
    if (!(event.target instanceof HTMLCanvasElement)) return;
    sceneRef.current?.focusAt(event.clientX, event.clientY);
  }, []);

  if (!url) {
    return (
      <div className={cn("h-full w-full bg-surface", className)}>
        <ConversationTabEmptyState
          className="h-full"
          icon={<Box aria-hidden strokeWidth={2} />}
        >
          {t(I18nKey.MODEL_VIEWER$EMPTY)}
        </ConversationTabEmptyState>
      </div>
    );
  }

  // The URL may carry a `?v=<counter>` cache-busting query; the format sniff
  // strips it before looking at the extension.
  const format = detectModelFormat(url);

  return (
    <div
      ref={wrapRef}
      data-testid="model-viewer"
      onDoubleClick={onDoubleClick}
      className={cn(
        "relative h-full w-full overflow-hidden bg-surface",
        isFullscreen
          ? "rounded-none border-none"
          : "rounded-lg border border-border",
        className,
      )}
    >
      <Application className="h-full w-full">
        <Scene
          ref={sceneRef}
          format={format}
          url={url}
          color={color}
          metalness={metalness}
          roughness={roughness}
          lighting={lighting}
          wireframe={wireframe}
          autoRotate={autoRotate}
          clipPlanes={clipPlanes}
          bounds={bounds}
          onReady={onReady}
          onError={onError}
          onBounds={onBounds}
        />
      </Application>

      <div className="absolute right-2 top-2 z-10 flex flex-wrap justify-end gap-1.5">
        <ToolbarButton
          label={t(I18nKey.MODEL_VIEWER$LIGHTING, {
            preset: t(LIGHTING_LABEL_KEYS[lighting]),
          })}
          // Only the lit presets read as "on"; unlit is the plain default look.
          active={lighting !== "unlit"}
          onClick={cycleLighting}
        >
          {t(LIGHTING_LABEL_KEYS[lighting])}
        </ToolbarButton>
        {(Object.keys(VIEW_LABEL_KEYS) as ViewName[]).map((view) => (
          <ToolbarButton
            key={view}
            label={t(VIEW_LABEL_KEYS[view])}
            // Switching to a standard view also stops auto-rotate, otherwise
            // the camera immediately rotates away from the chosen view.
            onClick={() => {
              setAutoRotate(false);
              sceneRef.current?.setView(view);
            }}
          >
            {t(VIEW_LABEL_KEYS[view])}
          </ToolbarButton>
        ))}
        <ToolbarButton
          label={t(I18nKey.MODEL_VIEWER$RESET_VIEW)}
          onClick={() => {
            setAutoRotate(false);
            sceneRef.current?.setView("iso");
          }}
        >
          <RefreshCw aria-hidden className="size-4" />
        </ToolbarButton>
        <ToolbarButton
          label={t(I18nKey.MODEL_VIEWER$WIREFRAME)}
          active={wireframe}
          onClick={() => setWireframe((value) => !value)}
        >
          <Box aria-hidden className="size-4" />
        </ToolbarButton>
        <ToolbarButton
          label={t(I18nKey.MODEL_VIEWER$AUTO_ROTATE)}
          active={autoRotate}
          onClick={() => setAutoRotate((value) => !value)}
        >
          <RotateCw aria-hidden className="size-4" />
        </ToolbarButton>
        <ToolbarButton
          label={
            clipEnabled
              ? t(I18nKey.MODEL_VIEWER$SECTION_CLOSE)
              : t(I18nKey.MODEL_VIEWER$SECTION)
          }
          active={clipEnabled}
          onClick={toggleClip}
        >
          <Scissors aria-hidden className="size-4" />
        </ToolbarButton>
        <ToolbarButton
          label={
            isFullscreen
              ? t(I18nKey.MODEL_VIEWER$FULLSCREEN_EXIT)
              : t(I18nKey.MODEL_VIEWER$FULLSCREEN)
          }
          active={isFullscreen}
          onClick={toggleFullscreen}
        >
          {isFullscreen ? (
            <Minimize aria-hidden className="size-4" />
          ) : (
            <Maximize aria-hidden className="size-4" />
          )}
        </ToolbarButton>
      </div>

      {clipEnabled && (
        <div className="absolute bottom-14 right-3 z-10 flex items-stretch gap-2.5 rounded-md border border-border bg-overlay/95 p-2.5 text-xs text-foreground">
          <div className="flex flex-col gap-1.5">
            {AXES.map((axis) => (
              <button
                key={axis}
                type="button"
                aria-label={t(I18nKey.MODEL_VIEWER$SECTION_AXIS, {
                  axis: axis.toUpperCase(),
                })}
                aria-pressed={clipAxis === axis}
                onClick={() => setClipAxis(axis)}
                className={cn(
                  "inline-flex size-6 items-center justify-center rounded-sm border text-xs font-semibold",
                  clipAxis === axis
                    ? "border-accent bg-accent text-on-accent"
                    : "border-border-subtle bg-surface-raised text-foreground",
                )}
              >
                {axis.toUpperCase()}
              </button>
            ))}
          </div>
          <div className="flex w-40 flex-col justify-center gap-1">
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={clipPercent}
              aria-label={t(I18nKey.MODEL_VIEWER$SECTION)}
              onChange={(event) => setClipPercent(Number(event.target.value))}
              className="w-full accent-primary"
            />
            <span className="text-center text-xs text-muted">
              {`${clipPercent}%`}
            </span>
          </div>
        </div>
      )}

      {!loaded && !failed && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <LoadingSpinner size="large" />
        </div>
      )}
      {failed && (
        <div className="absolute inset-0 grid place-items-center text-sm text-muted">
          {t(I18nKey.MODEL_VIEWER$LOAD_FAILED)}
        </div>
      )}

      <div className="pointer-events-none absolute inset-x-0 bottom-2 text-center text-xs text-muted">
        {t(I18nKey.MODEL_VIEWER$HINT)}
      </div>
    </div>
  );
}

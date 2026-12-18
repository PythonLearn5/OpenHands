// `playcanvas` ships its engine scripts as plain ESM (`.mjs`) files under the
// `scripts/esm/` subpath with no TypeScript types, so `allowJs` alone is not
// enough for a typed import. Declare only the surface the 3D preview uses.
declare module "playcanvas/scripts/esm/camera-controls.mjs" {
  import type { Script, Vec2, Vec3 } from "playcanvas";

  export class CameraControls extends Script {
    enableOrbit: boolean;
    enableFly: boolean;
    enablePan: boolean;
    rotateSpeed: number;
    zoomSpeed: number;
    zoomPinchSens: number;
    zoomDamping: number;
    zoomRange: Vec2;
    pitchRange: Vec2;
    yawRange: Vec2;
    readonly focusPoint: Vec3;
    /** Frames `focus` from the camera's current forward direction. */
    focus(focus: Vec3, resetZoom?: boolean): void;
    /** Points the camera at `focus` from its current position. */
    look(focus: Vec3, resetZoom?: boolean): void;
    /** Snaps the orbit pose to look from `position` toward `focus`. */
    reset(focus: Vec3, position: Vec3): void;
    update(dt: number): void;
  }
}
declare module "playcanvas/scripts/esm/grid.mjs" {
  import type { Color, Script, Vec2 } from "playcanvas";

  export class Grid extends Script {
    spacing: number;
    plane: string;
    infinite: boolean;
    showAxes: boolean;
    fadeRange: Vec2;
    colorX: Color;
    colorY: Color;
    colorZ: Color;
    majorLineColor: Color;
    minorLineColor: Color;
    majorLineThickness: number;
    minorLineThickness: number;
    axisLineThickness: number;
    contrast: boolean;
    depthOffset: number;
    depthTest: boolean;
    subdivisions: number;
  }
}
declare module "playcanvas/scripts/esm/sky/procedural-sky.mjs" {
  import type { Entity, Script } from "playcanvas";

  export class ProceduralSky extends Script {
    /** Entity carrying the `light` component the sky drives; may be unset. */
    sunLight: Entity | null;
    azimuth: number;
    elevation: number;
    turbidity: number;
    rayleigh: number;
  }
}

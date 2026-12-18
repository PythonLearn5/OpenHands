import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ModelViewer } from "#/components/features/files-tab/playcanvas-model-viewer";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en", changeLanguage: () => Promise.resolve() },
  }),
}));

// jsdom has no Gamepad API; PlayCanvas CameraControls uses GamepadSource.
Object.defineProperty(navigator, "getGamepads", {
  configurable: true,
  value: () => [],
});

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One-triangle binary STL so the loader reaches attachGeometry. */
function binaryStl(): ArrayBuffer {
  const buffer = new ArrayBuffer(84 + 50);
  const view = new DataView(buffer);
  view.setUint32(80, 1, true);
  const v = (o: number, x: number, y: number, z: number) => {
    view.setFloat32(o, x, true);
    view.setFloat32(o + 4, y, true);
    view.setFloat32(o + 8, z, true);
  };
  v(84, 0, 0, 1);
  v(96, 0, 0, 0);
  v(108, 1, 0, 0);
  v(120, 0, 1, 0);
  return buffer;
}

vi.stubGlobal(
  "fetch",
  vi.fn(async () => ({
    ok: true,
    arrayBuffer: async () => binaryStl(),
  })),
);

describe("mount probe", () => {
  it("mounts and unmounts", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const view = render(<ModelViewer url="/workspace/part.stl" />);
    await tick(300);
    console.log("DOM AFTER MOUNT:", view.container.innerHTML.slice(0, 600));
    view.unmount();
    await tick(300);
    for (const call of spy.mock.calls) {
      console.log(
        "CONSOLE.ERROR:",
        call[0] instanceof Error
          ? call[0].message
          : String(call[0]).slice(0, 300),
      );
      if (String(call[0]).includes("render") || call[0] instanceof Error) {
        console.log(String(call[0]?.stack ?? "").slice(0, 1600));
      }
    }
    expect(true).toBe(true);
  });
});

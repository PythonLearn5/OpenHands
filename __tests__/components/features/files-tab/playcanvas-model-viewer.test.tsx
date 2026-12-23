import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { describe, expect, it, vi } from "vitest";

import { ModelViewer } from "#/components/features/files-tab/playcanvas-model-viewer";

// Keep the translated toolbar labels predictable: `t` echoes the key back.
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en", changeLanguage: () => Promise.resolve() },
  }),
}));

// PlayCanvas' CameraControls installs an input manager whose gamepad source
// calls the Gamepad API, which jsdom does not implement.
Object.defineProperty(navigator, "getGamepads", {
  configurable: true,
  value: () => [],
});

/** A one-triangle binary STL, enough for the viewer to build a render component. */
function binaryStl(): ArrayBuffer {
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

vi.stubGlobal(
  "fetch",
  vi.fn(async () => ({
    ok: true,
    arrayBuffer: async () => binaryStl(),
  })),
);

describe("ModelViewer", () => {
  it("tears the preview down without throwing once the model is attached", async () => {
    // StrictMode reproduces the development remount, where the PlayCanvas app is
    // destroyed before the model's own cleanup runs.
    const view = render(
      <StrictMode>
        <ModelViewer url="/workspace/part.stl" />
      </StrictMode>,
    );

    // The model reached the scene, so the disposer has a live render component
    // to unwind when the preview goes away.
    await waitFor(() =>
      expect(view.queryByTestId("loading-spinner")).toBeNull(),
    );

    // Tearing down must not escape into the route error boundary.
    await act(async () => {
      view.unmount();
    });
  });

  it("shows the model lit by default and cycles the lighting presets", async () => {
    const view = render(<ModelViewer url="/workspace/part.stl" />);
    await waitFor(() =>
      expect(view.queryByTestId("loading-spinner")).toBeNull(),
    );

    const button = view.getByRole("button", { name: "MODEL_VIEWER$LIGHTING" });

    // The preview opens on the `default` preset, lit like the reference
    // three.js viewer, so a part is readable without anyone touching the
    // toolbar.
    expect(button).toHaveTextContent("MODEL_VIEWER$LIGHTING_DEFAULT");
    expect(button).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(button);
    expect(button).toHaveTextContent("MODEL_VIEWER$LIGHTING_METAL");
    expect(button).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(button);
    expect(button).toHaveTextContent("MODEL_VIEWER$LIGHTING_STUDIO");
    expect(button).toHaveAttribute("aria-pressed", "true");

    // The last preset wraps back to the default instead of dead-ending.
    fireEvent.click(button);
    expect(button).toHaveTextContent("MODEL_VIEWER$LIGHTING_DEFAULT");
    expect(button).toHaveAttribute("aria-pressed", "true");
  });
});

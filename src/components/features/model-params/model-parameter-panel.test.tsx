import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ModelParameterPanel } from "./model-parameter-panel";
import { I18nKey } from "#/i18n/declaration";
import { parseParametersJson } from "#/utils/model-parameters";

const mutate = vi.fn();

vi.mock("#/hooks/mutation/use-apply-model-parameters", () => ({
  useApplyModelParameters: () => ({ mutate, isPending: false }),
}));

const RELATIVE_PATH = "model/A01_参数.json";

/** A file the modeling agent owns: extra keys and metadata must survive an edit. */
const PARAMETER_FILE = JSON.stringify({
  drawingNumber: "A01",
  notes: "由建模 agent 维护",
  parameters: [
    {
      name: "base_diameter",
      displayName: "底座直径",
      group: "主体",
      type: "number",
      value: 80,
      defaultValue: 80,
      range: { min: 40, max: 200, step: 1 },
      description: "单位 mm",
    },
    {
      name: "wall_thickness",
      displayName: "壁厚",
      group: "主体",
      type: "number",
      value: 2.5,
      defaultValue: 2.5,
    },
    {
      name: "material",
      displayName: "材料",
      type: "string",
      value: "PLA",
      defaultValue: "PLA",
      options: [
        { value: "PLA", label: "PLA 哑光" },
        { value: "ABS", label: "ABS 光亮" },
      ],
    },
  ],
});

function renderPanel() {
  return render(
    <ModelParameterPanel
      relativePath={RELATIVE_PATH}
      parsed={parseParametersJson(PARAMETER_FILE)}
    />,
  );
}

const applyButton = () => screen.getByTestId("model-params-apply");
const diameterInput = () => screen.getAllByRole("spinbutton")[0];

const navBubble = (feature: string) =>
  screen.getByTestId(`model-param-nav-${feature || "ungrouped"}`);

async function editDiameter(user: ReturnType<typeof userEvent.setup>) {
  await user.clear(diameterInput());
  await user.type(diameterInput(), "120");
}

describe("ModelParameterPanel", () => {
  beforeEach(() => {
    mutate.mockReset();
  });

  it("expands only the first feature and lists every feature as a bubble", () => {
    // Arrange & Act
    renderPanel();

    // Assert
    expect(screen.getByRole("heading", { name: "主体" })).toBeInTheDocument();
    expect(screen.getByText("底座直径")).toBeInTheDocument();
    expect(screen.getByRole("slider")).toBeInTheDocument();
    expect(screen.queryByText("材料")).not.toBeInTheDocument();
    expect(navBubble("主体")).toHaveAttribute("aria-current", "true");
    expect(navBubble("")).toBeInTheDocument();
    expect(applyButton()).toBeDisabled();
  });

  it("swaps the expanded feature when its bubble is clicked", async () => {
    // Arrange
    const user = userEvent.setup();
    renderPanel();

    // Act
    await user.click(navBubble(""));

    // Assert
    expect(screen.getByText("材料")).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "PLA 哑光" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("底座直径")).not.toBeInTheDocument();
    expect(navBubble("")).toHaveAttribute("aria-current", "true");
    expect(navBubble("主体")).not.toHaveAttribute("aria-current");
  });

  it("folds the feature without dropping its edits from the applied ledger", async () => {
    // Arrange
    const user = userEvent.setup();
    renderPanel();
    await editDiameter(user);

    // Act
    await user.click(screen.getByTestId("model-param-section-toggle"));

    // Assert: the inputs are gone, the bubble carries the unsaved edit
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
    expect(
      screen.getByTestId("model-param-nav-dirty-主体"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("model-param-nav-dirty-ungrouped")).toBeNull();
    expect(applyButton()).toBeEnabled();

    await user.click(applyButton());
    expect(mutate).toHaveBeenCalledTimes(1);
    const [variables] = mutate.mock.calls[0];
    expect(JSON.parse(variables.json).parameters).toHaveLength(3);
  });

  it("applies the edited value while preserving every other field of the document", async () => {
    // Arrange
    const user = userEvent.setup();
    renderPanel();

    // Act
    await editDiameter(user);
    await user.click(applyButton());

    // Assert
    expect(
      screen.getByText(I18nKey.MODEL_PARAMS$DIRTY_COUNT),
    ).toBeInTheDocument();
    expect(mutate).toHaveBeenCalledTimes(1);
    const [variables] = mutate.mock.calls[0];
    expect(variables.relativePath).toBe(RELATIVE_PATH);
    expect(JSON.parse(variables.json)).toMatchObject({
      drawingNumber: "A01",
      notes: "由建模 agent 维护",
      parameters: [
        { name: "base_diameter", displayName: "底座直径", value: 120 },
        { name: "wall_thickness", value: 2.5 },
        { name: "material", value: "PLA" },
      ],
    });
  });

  it("restores the file default on reset so there is nothing left to apply", async () => {
    // Arrange
    const user = userEvent.setup();
    renderPanel();
    await editDiameter(user);

    // Act
    await user.click(screen.getByTestId("model-param-reset-base_diameter"));

    // Assert
    expect(diameterInput()).toHaveValue(80);
    expect(applyButton()).toBeDisabled();
    expect(mutate).not.toHaveBeenCalled();
  });
});

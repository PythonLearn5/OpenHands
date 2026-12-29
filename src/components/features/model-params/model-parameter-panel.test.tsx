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

function renderFile(json: string) {
  return render(
    <ModelParameterPanel
      relativePath={RELATIVE_PATH}
      parsed={parseParametersJson(json)}
    />,
  );
}

function renderPanel() {
  return renderFile(PARAMETER_FILE);
}

/** The agent could not determine this value: only a recommendation exists. */
const MISSING_FILE = JSON.stringify({
  drawing_number: "A01",
  parameters: [
    {
      name: "f02_depth",
      displayName: "孔深",
      group: "F02 顶面盲孔",
      type: "number",
      value: null,
      defaultValue: 4,
      status: "missing",
      question: "从 F01 顶面量起的孔深是多少？",
      description: "推荐值 4 mm，建模时按此值绘图",
    },
  ],
});

/** A ledger whose group title (`"<id> <name>"`) resolves to a `features[]` entry. */
const FEATURE_FILE = JSON.stringify({
  drawing_number: "A01",
  features: [
    {
      id: "F01",
      name: "长方体基体",
      description: "以草图矩形拉伸 40 mm 形成的基体。",
    },
  ],
  parameters: [
    {
      name: "length",
      displayName: "长度",
      group: "F01 长方体基体",
      type: "number",
      value: 40,
      defaultValue: 40,
    },
  ],
});

function renderMissingPanel() {
  return renderFile(MISSING_FILE);
}

/** The agent recorded a value but nobody has confirmed it yet. */
const UNCONFIRMED_FILE = JSON.stringify({
  drawing_number: "A01",
  parameters: [
    {
      name: "rib_height",
      displayName: "加强筋高度",
      type: "number",
      value: 6,
      defaultValue: 6,
      status: "unconformed",
    },
  ],
});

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
    // A group that is not a `features[]` entry carries no long-form prose.
    expect(
      screen.queryByTestId("model-param-feature-description"),
    ).not.toBeInTheDocument();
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

  it("hides only a feature's description when the heading is folded", async () => {
    // Arrange
    const user = userEvent.setup();
    renderFile(FEATURE_FILE);

    // Assert: the group title resolves to its `features[]` entry's prose
    expect(
      screen.getByTestId("model-param-feature-description"),
    ).toHaveTextContent("以草图矩形拉伸 40 mm 形成的基体。");

    // Act
    await user.click(screen.getByTestId("model-param-section-toggle"));

    // Assert: the prose collapses, the editable row stays
    expect(
      screen.queryByTestId("model-param-feature-description"),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("spinbutton")).toBeInTheDocument();
  });

  it("keeps every parameter and its unsaved edit when the heading is folded", async () => {
    // Arrange
    const user = userEvent.setup();
    renderPanel();
    await editDiameter(user);

    // Act
    await user.click(screen.getByTestId("model-param-section-toggle"));

    // Assert: folding no longer drops the rows, so the edit is still applied
    expect(diameterInput()).toHaveValue(120);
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

  it("marks a missing parameter, shows its question and enables confirming it", () => {
    // Arrange & Act
    renderMissingPanel();

    // Assert: the recommendation is shown even though value === default
    expect(screen.getByRole("spinbutton")).toHaveValue(4);
    // A missing value is a distinct state, not the generic "to confirm" one.
    expect(
      screen.getByTestId("model-param-unconfirmed-f02_depth"),
    ).toHaveTextContent(I18nKey.MODEL_PARAMS$MISSING_BADGE);
    // The question shares the one description line so the row matches the rest.
    expect(screen.getByTestId("model-param-note-f02_depth")).toHaveTextContent(
      "从 F01 顶面量起的孔深是多少？",
    );
    expect(screen.getByTestId("model-param-note-f02_depth")).toHaveTextContent(
      "推荐值 4 mm，建模时按此值绘图",
    );
    expect(applyButton()).toBeEnabled();
  });

  it("writes the reader's confirmation into the missing value on apply", async () => {
    // Arrange
    const user = userEvent.setup();
    renderMissingPanel();

    // Act
    await user.clear(screen.getByRole("spinbutton"));
    await user.type(screen.getByRole("spinbutton"), "5");
    await user.click(applyButton());

    // Assert
    expect(mutate).toHaveBeenCalledTimes(1);
    const [variables] = mutate.mock.calls[0];
    expect(JSON.parse(variables.json).parameters[0].value).toBe(5);
  });

  it("labels an unconformed value to confirm rather than missing", () => {
    // Arrange & Act
    renderFile(UNCONFIRMED_FILE);

    // Assert
    expect(
      screen.getByTestId("model-param-unconfirmed-rib_height"),
    ).toHaveTextContent(I18nKey.MODEL_PARAMS$UNCONFIRMED_BADGE);
  });
});

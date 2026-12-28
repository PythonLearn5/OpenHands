import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import ModelParamsTab from "#/routes/model-params-tab";
import { I18nKey } from "#/i18n/declaration";

// Mocks must be declared before the SUT is imported.
const useWorkspaceFilesMock = vi.fn();
const useWorkspaceFileContentMock = vi.fn();

vi.mock("#/hooks/query/use-workspace-files", () => ({
  useWorkspaceFiles: () => useWorkspaceFilesMock(),
}));

vi.mock("#/hooks/query/use-workspace-file-content", () => ({
  useWorkspaceFileContent: (path: string | null) =>
    useWorkspaceFileContentMock(path),
}));

vi.mock("#/hooks/mutation/use-apply-model-parameters", () => ({
  useApplyModelParameters: () => ({ mutate: vi.fn(), isPending: false }),
}));

function parameterDocument(displayName: string): string {
  return JSON.stringify({
    parameters: [
      {
        name: "height",
        displayName,
        type: "number",
        value: 10,
        defaultValue: 10,
      },
    ],
  });
}

function listWorkspaceFiles(paths: string[]) {
  useWorkspaceFilesMock.mockReturnValue({ isLoading: false, data: paths });
}

function serveFileContents(contents: Record<string, string>) {
  useWorkspaceFileContentMock.mockImplementation((path: string | null) => ({
    isLoading: false,
    isError: false,
    error: null,
    data: path === null ? undefined : { kind: "text", text: contents[path] },
  }));
}

describe("ModelParamsTab", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("explains the naming convention when the workspace has no parameter file", () => {
    // Arrange
    listWorkspaceFiles(["model/A01.step", "README.md"]);
    serveFileContents({});

    // Act
    render(<ModelParamsTab />);

    // Assert
    expect(
      screen.getByText(I18nKey.MODEL_PARAMS$EMPTY_TITLE),
    ).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(useWorkspaceFileContentMock).toHaveBeenCalledWith(null);
  });

  it("renders the panel straight away for the one parameter file", () => {
    // Arrange
    listWorkspaceFiles(["model/A01_参数.json"]);
    serveFileContents({ "model/A01_参数.json": parameterDocument("法兰厚度") });

    // Act
    render(<ModelParamsTab />);

    // Assert
    expect(screen.getByText("法兰厚度")).toBeInTheDocument();
    expect(screen.queryByTestId("model-params-file-picker")).toBeNull();
  });

  it("switches to the drawing number picked from the file list", async () => {
    // Arrange
    const user = userEvent.setup();
    const contents = {
      "A01_参数.json": parameterDocument("法兰厚度"),
      "B02_参数.json": parameterDocument("齿数"),
    };
    listWorkspaceFiles(Object.keys(contents).reverse());
    serveFileContents(contents);

    // Act
    render(<ModelParamsTab />);
    await user.selectOptions(
      screen.getByTestId("model-params-file-picker"),
      "B02_参数.json",
    );

    // Assert
    expect(screen.getByText("齿数")).toBeInTheDocument();
    expect(screen.queryByText("法兰厚度")).toBeNull();
    expect(useWorkspaceFileContentMock).toHaveBeenLastCalledWith(
      "B02_参数.json",
    );
  });

  it("reports a malformed parameter file instead of an empty panel", () => {
    // Arrange
    listWorkspaceFiles(["A01_参数.json"]);
    serveFileContents({ "A01_参数.json": "{ not json" });

    // Act
    render(<ModelParamsTab />);

    // Assert
    expect(
      screen.getByText(I18nKey.MODEL_PARAMS$ERROR_TITLE),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("model-params-apply")).toBeNull();
  });
});

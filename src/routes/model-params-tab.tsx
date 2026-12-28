import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { ModelParameterPanel } from "#/components/features/model-params/model-parameter-panel";
import { useWorkspaceFileContent } from "#/hooks/query/use-workspace-file-content";
import { useWorkspaceFiles } from "#/hooks/query/use-workspace-files";
import { I18nKey } from "#/i18n/declaration";
import {
  drawingNumberFromPath,
  isModelParametersFile,
  parseParametersJson,
  type ModelParametersDocument,
} from "#/utils/model-parameters";
import { formControlFieldClassName } from "#/utils/form-control-classes";

interface ParseFailure {
  document: null;
  message: string;
}

interface ParseSuccess {
  document: ModelParametersDocument;
  message: null;
}

/**
 * Model Params tab: discovers the `<图号>_参数.json` files the modeling agent
 * writes into the workspace, renders the selected file as an editable
 * parameter panel, and hands writes back through `useApplyModelParameters`.
 */
function ModelParamsTab() {
  const { t } = useTranslation("openhands");
  const filesQuery = useWorkspaceFiles();

  const parameterFiles = useMemo(
    () => (filesQuery.data ?? []).filter(isModelParametersFile).sort(),
    [filesQuery.data],
  );

  // Selection is only kept while it still exists in the (refreshed) listing;
  // otherwise fall back to the first discovered file.
  const [pickedPath, setPickedPath] = useState<string | null>(null);
  const activePath =
    pickedPath && parameterFiles.includes(pickedPath)
      ? pickedPath
      : (parameterFiles[0] ?? null);

  const contentQuery = useWorkspaceFileContent(activePath);
  const text =
    contentQuery.data?.kind === "text" ? contentQuery.data.text : null;

  const parseResult = useMemo<ParseFailure | ParseSuccess | null>(() => {
    if (activePath === null || text === null) return null;
    try {
      return { document: parseParametersJson(text), message: null };
    } catch (error) {
      return {
        document: null,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }, [activePath, text]);

  if (filesQuery.isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-muted">
        {t(I18nKey.MODEL_PARAMS$LOADING)}
      </div>
    );
  }

  if (parameterFiles.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-1 px-6 text-center">
        <p className="text-sm text-contrast">
          {t(I18nKey.MODEL_PARAMS$EMPTY_TITLE)}
        </p>
        <p className="text-xs leading-relaxed text-muted">
          {t(I18nKey.MODEL_PARAMS$EMPTY_HINT)}
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {parameterFiles.length > 1 && (
        <div className="flex items-center gap-2 border-b border-border px-3 py-2">
          <label
            htmlFor="model-params-file-picker"
            className="shrink-0 text-xs text-muted"
          >
            {t(I18nKey.MODEL_PARAMS$FILE_PICKER)}
          </label>
          <select
            id="model-params-file-picker"
            data-testid="model-params-file-picker"
            value={activePath ?? ""}
            onChange={(event) => setPickedPath(event.target.value)}
            className={formControlFieldClassName}
          >
            {parameterFiles.map((path) => (
              <option key={path} value={path}>
                {drawingNumberFromPath(path)}
              </option>
            ))}
          </select>
        </div>
      )}
      {contentQuery.isLoading && (
        <div className="flex flex-1 items-center justify-center text-sm text-muted">
          {t(I18nKey.MODEL_PARAMS$LOADING)}
        </div>
      )}
      {!contentQuery.isLoading && contentQuery.isError && (
        <div className="flex flex-1 flex-col items-center justify-center gap-1 px-6 text-center">
          <p className="text-sm text-contrast">
            {t(I18nKey.MODEL_PARAMS$ERROR_TITLE)}
          </p>
          <p className="text-xs leading-relaxed text-muted">
            {contentQuery.error instanceof Error
              ? contentQuery.error.message
              : String(contentQuery.error)}
          </p>
        </div>
      )}
      {!contentQuery.isLoading &&
        !contentQuery.isError &&
        parseResult?.message && (
          <div className="flex flex-1 flex-col items-center justify-center gap-1 px-6 text-center">
            <p className="text-sm text-contrast">
              {t(I18nKey.MODEL_PARAMS$ERROR_TITLE)}
            </p>
            <p className="text-xs leading-relaxed text-muted">
              {parseResult.message}
            </p>
          </div>
        )}
      {parseResult?.document && activePath && (
        <ModelParameterPanel
          key={activePath}
          relativePath={activePath}
          parsed={parseResult.document}
        />
      )}
    </div>
  );
}

export default ModelParamsTab;

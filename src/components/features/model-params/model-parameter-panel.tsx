import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronRight, CircleAlert } from "lucide-react";

import { ParameterInput } from "#/components/features/model-params/parameter-input";
import { useApplyModelParameters } from "#/hooks/mutation/use-apply-model-parameters";
import { I18nKey } from "#/i18n/declaration";
import {
  type ModelParametersDocument,
  type Parameter,
  type ParameterValue,
  featureDescriptionFor,
  groupParameters,
  hasDirtyParameters,
  hasMissingParameters,
  isParameterDirty,
  isParameterUnconfirmed,
  serializeParametersJson,
} from "#/utils/model-parameters";
import {
  displayApiErrorToast,
  displaySuccessToast,
} from "#/utils/custom-toast-handlers";
import {
  formControlButtonClassName,
  formControlTransitionClassName,
} from "#/utils/form-control-classes";
import { statusToneBadgeClassName } from "#/utils/status-tone-classes";
import { cn } from "#/utils/utils";
import RefreshIcon from "#/icons/u-refresh.svg?react";

export interface ModelParameterPanelProps {
  /** Workspace-relative path of the `<图号>_参数.json` being edited. */
  relativePath: string;
  /** Stable parse result from `parseParametersJson` (memoized on file text). */
  parsed: ModelParametersDocument;
}

/**
 * Section identity: the ledger `group`, with `""` as the bucket for parameters
 * that declare none. Keys are unique because `groupParameters` builds them.
 */
const sectionKey = (group?: string): string => group ?? "";

/**
 * Editable parameter table for one model parameter file.
 *
 * Parameters are grouped per feature: the panel shows one feature at a time and
 * the left bubble rail switches between features. The heading folds only the
 * feature's long-form description (from the ledger's `features[]` list), never
 * the parameter rows themselves. Folding is presentation only — every parameter
 * stays in `parameters`, so "Apply & Rebuild" always writes the whole ledger,
 * not just the visible feature.
 *
 * Edits stay in local state until "Apply & Rebuild" writes the document back
 * and asks the agent to re-run the build; a freshly loaded file (identity
 * change of `parsed`, e.g. after the agent regenerates it) resets the local
 * copies so the panel never edits against a stale document.
 */
export function ModelParameterPanel({
  relativePath,
  parsed,
}: ModelParameterPanelProps) {
  const { t } = useTranslation("openhands");
  const apply = useApplyModelParameters();
  const [parameters, setParameters] = useState<Parameter[]>(parsed.parameters);
  const sections = useMemo(() => groupParameters(parameters), [parameters]);
  const [selectedSection, setSelectedSection] = useState<string>(() =>
    sectionKey(sections[0]?.group),
  );
  const [folded, setFolded] = useState(false);

  useEffect(() => {
    setParameters(parsed.parameters);
    const next = groupParameters(parsed.parameters);
    // Stay on the feature the reader was editing when the agent regenerated the
    // file; only move when that feature no longer exists.
    setSelectedSection((previous) =>
      next.some((section) => sectionKey(section.group) === previous)
        ? previous
        : sectionKey(next[0]?.group),
    );
  }, [parsed]);

  const dirtyCount = parameters.filter(isParameterDirty).length;
  // A `missing` entry is not "dirty" (the panel falls back to its recommended
  // default), but the reader still has to write that recommendation back.
  const canApply =
    hasDirtyParameters(parameters) || hasMissingParameters(parameters);
  const ungroupedLabel = t(I18nKey.MODEL_PARAMS$UNGROUPED);
  const activeSection =
    sections.find((section) => sectionKey(section.group) === selectedSection) ??
    sections[0];
  const activeKey = sectionKey(activeSection?.group);
  const activeLabel = activeSection?.group ?? ungroupedLabel;
  const activeFeatureDescription = featureDescriptionFor(
    parsed.features,
    activeSection?.group,
  );
  const Chevron = folded ? ChevronRight : ChevronDown;

  const handleValueChange = (name: string, value: ParameterValue) =>
    setParameters((previous) =>
      previous.map((parameter) =>
        parameter.name === name ? { ...parameter, value } : parameter,
      ),
    );

  const handleReset = (name: string) =>
    setParameters((previous) =>
      previous.map((parameter) =>
        parameter.name === name
          ? { ...parameter, value: parameter.defaultValue }
          : parameter,
      ),
    );

  const handleSelectSection = (key: string) => {
    setSelectedSection(key);
    setFolded(false);
  };

  const handleApply = () =>
    apply.mutate(
      {
        relativePath,
        json: serializeParametersJson(parsed.document, parameters),
      },
      {
        onSuccess: () =>
          displaySuccessToast(t(I18nKey.MODEL_PARAMS$APPLY_SUCCESS)),
        onError: (error) =>
          displayApiErrorToast(error, t(I18nKey.MODEL_PARAMS$APPLY_ERROR)),
      },
    );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-0 flex-1">
        <nav
          aria-label={t(I18nKey.MODEL_PARAMS$SECTION_NAV)}
          className="flex w-32 shrink-0 flex-col gap-1 overflow-y-auto border-e border-border px-2 py-3"
        >
          {sections.map((section) => {
            const key = sectionKey(section.group);
            const label = section.group ?? ungroupedLabel;
            return (
              <button
                key={key}
                type="button"
                onClick={() => handleSelectSection(key)}
                aria-current={key === activeKey ? "true" : undefined}
                title={label}
                data-testid={`model-param-nav-${key || "ungrouped"}`}
                className={cn(
                  "flex min-w-0 cursor-pointer items-center gap-1.5 rounded-pill px-2 py-1 text-start text-xs",
                  "disabled:cursor-not-allowed disabled:opacity-50",
                  key === activeKey
                    ? "bg-primary font-medium text-on-accent"
                    : "text-muted hover:bg-interactive-hover hover:text-contrast",
                  formControlTransitionClassName,
                )}
              >
                <span className="min-w-0 flex-1 truncate">{label}</span>
                {section.parameters.some(isParameterDirty) && (
                  <span
                    aria-hidden
                    data-testid={`model-param-nav-dirty-${key || "ungrouped"}`}
                    className="size-1.5 shrink-0 rounded-full bg-current"
                  />
                )}
              </button>
            );
          })}
        </nav>
        {/* Remounting on switch resets the scroll offset of the feature body. */}
        <div
          key={activeKey}
          className="min-w-0 flex-1 overflow-y-auto px-3 py-3"
        >
          {activeSection && (
            <div className="flex flex-col gap-3">
              <h3 className="text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setFolded((previous) => !previous)}
                  aria-expanded={!folded}
                  data-testid="model-param-section-toggle"
                  className={cn(
                    "flex w-full min-w-0 cursor-pointer items-center gap-1.5 py-1 text-start",
                    folded ? "text-muted" : "text-contrast",
                    "hover:text-contrast",
                    formControlTransitionClassName,
                  )}
                >
                  <Chevron className="size-3 shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1 truncate" title={activeLabel}>
                    {activeLabel}
                  </span>
                </button>
              </h3>
              {!folded && activeFeatureDescription ? (
                <p
                  data-testid="model-param-feature-description"
                  className="text-xs leading-relaxed text-muted"
                >
                  {activeFeatureDescription}
                </p>
              ) : null}
              {activeSection.parameters.map((parameter) => (
                <div key={parameter.name} className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span
                        className="min-w-0 truncate text-sm text-contrast"
                        title={parameter.displayName}
                      >
                        {parameter.displayName}
                      </span>
                      {isParameterUnconfirmed(parameter) && (
                        <span
                          data-testid={`model-param-unconfirmed-${parameter.name}`}
                          className={cn(
                            "inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-3xs font-medium leading-4",
                            parameter.status === "missing"
                              ? cn(
                                  statusToneBadgeClassName.danger,
                                  "dark:bg-danger/15 dark:text-danger",
                                )
                              : cn(
                                  statusToneBadgeClassName.warning,
                                  "dark:bg-warning/15 dark:text-warning",
                                ),
                          )}
                        >
                          <CircleAlert className="size-3" aria-hidden="true" />
                          {parameter.status === "missing"
                            ? t(I18nKey.MODEL_PARAMS$MISSING_BADGE)
                            : t(I18nKey.MODEL_PARAMS$UNCONFIRMED_BADGE)}
                        </span>
                      )}
                    </span>
                    {isParameterDirty(parameter) && (
                      <button
                        type="button"
                        onClick={() => handleReset(parameter.name)}
                        disabled={apply.isPending}
                        aria-label={t(I18nKey.MODEL_PARAMS$RESET_PARAMETER)}
                        title={t(I18nKey.MODEL_PARAMS$RESET_PARAMETER)}
                        data-testid={`model-param-reset-${parameter.name}`}
                        className={cn(
                          "flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md",
                          "text-muted hover:enabled:bg-interactive-hover hover:enabled:text-contrast",
                          "disabled:cursor-not-allowed disabled:opacity-50",
                          formControlTransitionClassName,
                        )}
                      >
                        <RefreshIcon width={12} height={12} />
                      </button>
                    )}
                  </div>
                  <ParameterInput
                    parameter={parameter}
                    disabled={apply.isPending}
                    onValueChange={handleValueChange}
                  />
                  {parameter.question || parameter.description ? (
                    <p
                      data-testid={`model-param-note-${parameter.name}`}
                      className="text-xs leading-relaxed text-muted"
                    >
                      {[parameter.question, parameter.description]
                        .filter((text): text is string => Boolean(text))
                        .join(" ")}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      <footer className="flex items-center justify-end gap-2 border-t border-border px-3 py-2.5">
        {dirtyCount > 0 && (
          <span className="text-xs text-muted">
            {t(I18nKey.MODEL_PARAMS$DIRTY_COUNT, { n: dirtyCount })}
          </span>
        )}
        <button
          type="button"
          onClick={handleApply}
          disabled={!canApply || apply.isPending}
          data-testid="model-params-apply"
          className={cn(
            formControlButtonClassName,
            "bg-primary text-on-accent hover:opacity-80",
            "disabled:bg-interactive-hover disabled:text-muted disabled:opacity-100",
          )}
        >
          {apply.isPending
            ? t(I18nKey.MODEL_PARAMS$APPLYING)
            : t(I18nKey.MODEL_PARAMS$APPLY_BUTTON)}
        </button>
      </footer>
    </div>
  );
}

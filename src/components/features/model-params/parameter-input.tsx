import { useState } from "react";

import {
  type Parameter,
  type ParameterScalar,
  type ParameterValue,
  clampToRange,
} from "#/utils/model-parameters";
import { formControlFieldClassName } from "#/utils/form-control-classes";
import { ToggleSwitch } from "#/ui/toggle-switch";
import { cn } from "#/utils/utils";

interface ParameterInputProps {
  parameter: Parameter;
  /** Inert while the apply-and-rebuild mutation is running. */
  disabled?: boolean;
  onValueChange: (name: string, value: ParameterValue) => void;
}

/**
 * One editor control for a parsed model parameter, chosen by its declared
 * type / options / range. Deliberately built from native form controls with
 * the shared semantic-token classes, matching `PluginLaunchParameterInput`.
 * Labels, option captions and group names come from the parameter file and
 * are rendered verbatim — they are model data, not UI chrome.
 */
export function ParameterInput({
  parameter,
  disabled = false,
  onValueChange,
}: ParameterInputProps) {
  const { options, type } = parameter;

  if (options && options.length > 0 && !Array.isArray(parameter.value)) {
    return (
      <OptionSelect
        parameter={parameter}
        options={options}
        disabled={disabled}
        onValueChange={onValueChange}
      />
    );
  }

  switch (type) {
    case "boolean":
      return (
        <ToggleSwitch
          enabled={parameter.value === true}
          label={parameter.displayName}
          disabled={disabled}
          onToggle={() => onValueChange(parameter.name, !parameter.value)}
        />
      );
    case "number":
      return (
        <NumberControl
          parameter={parameter}
          disabled={disabled}
          onValueChange={onValueChange}
        />
      );
    case "string[]":
    case "number[]":
    case "boolean[]":
      return (
        <ArrayControl
          parameter={parameter}
          disabled={disabled}
          onValueChange={onValueChange}
        />
      );
    default:
      return (
        <input
          type="text"
          value={typeof parameter.value === "string" ? parameter.value : ""}
          disabled={disabled}
          onChange={(event) =>
            onValueChange(parameter.name, event.target.value)
          }
          className={formControlFieldClassName}
        />
      );
  }
}

interface OptionSelectProps {
  parameter: Parameter;
  options: NonNullable<Parameter["options"]>;
  disabled: boolean;
  onValueChange: ParameterInputProps["onValueChange"];
}

function OptionSelect({
  parameter,
  options,
  disabled,
  onValueChange,
}: OptionSelectProps) {
  const currentKey = String(parameter.value);
  const hasMatch = options.some(
    (option) => String(option.value) === currentKey,
  );
  return (
    <select
      value={currentKey}
      disabled={disabled}
      onChange={(event) => {
        // Restore the option's original scalar type (numbers stay numbers).
        const picked = options.find(
          (option) => String(option.value) === event.target.value,
        );
        onValueChange(parameter.name, picked?.value ?? event.target.value);
      }}
      className={cn(formControlFieldClassName, "cursor-pointer")}
    >
      {!hasMatch && (
        <option value={currentKey} disabled>
          {currentKey}
        </option>
      )}
      {options.map((option) => (
        <option key={String(option.value)} value={String(option.value)}>
          {option.label ?? String(option.value)}
        </option>
      ))}
    </select>
  );
}

interface NumberControlProps {
  parameter: Parameter;
  disabled: boolean;
  onValueChange: ParameterInputProps["onValueChange"];
}

function NumberControl({
  parameter,
  disabled,
  onValueChange,
}: NumberControlProps) {
  const { range } = parameter;
  const numeric =
    typeof parameter.value === "number"
      ? parameter.value
      : Number(parameter.value) || 0;
  // Draft keeps mid-typing states ("", "1.") from being clamped away; the
  // committed parameter value is always a finite clamped number.
  const [draft, setDraft] = useState<string | null>(null);
  const hasSlider =
    typeof range?.min === "number" && typeof range?.max === "number";

  const commitText = (raw: string) => {
    setDraft(raw);
    if (raw.trim() === "") return;
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      onValueChange(parameter.name, clampToRange(parsed, range));
    }
  };

  return (
    <div className="flex items-center gap-2">
      {hasSlider && (
        <input
          type="range"
          min={range?.min}
          max={range?.max}
          step={range?.step ?? 1}
          value={numeric}
          disabled={disabled}
          onChange={(event) =>
            onValueChange(parameter.name, Number(event.target.value))
          }
          className="w-full flex-1 accent-primary"
        />
      )}
      <input
        type="number"
        min={range?.min}
        max={range?.max}
        step={range?.step ?? "any"}
        value={draft ?? String(numeric)}
        disabled={disabled}
        onChange={(event) => commitText(event.target.value)}
        onBlur={() => setDraft(null)}
        className={cn(
          formControlFieldClassName,
          hasSlider ? "w-28 shrink-0" : "w-full",
        )}
      />
    </div>
  );
}

interface ArrayControlProps {
  parameter: Parameter;
  disabled: boolean;
  onValueChange: ParameterInputProps["onValueChange"];
}

function ArrayControl({
  parameter,
  disabled,
  onValueChange,
}: ArrayControlProps) {
  const items: ParameterScalar[] = Array.isArray(parameter.value)
    ? parameter.value
    : [];

  const replaceItem = (index: number, next: ParameterScalar) =>
    onValueChange(
      parameter.name,
      items.map((item, position) => (position === index ? next : item)),
    );

  return (
    <div className="flex flex-col gap-1.5">
      {items.map((item, index) => (
        <div
          key={index}
          className="flex items-center gap-2"
          data-testid={`model-param-item-${parameter.name}-${index}`}
        >
          <span className="w-5 shrink-0 text-right text-xs text-muted">
            {index + 1}
          </span>
          {renderArrayItemControl(
            parameter,
            item,
            index,
            disabled,
            replaceItem,
          )}
        </div>
      ))}
    </div>
  );
}

function renderArrayItemControl(
  parameter: Parameter,
  item: ParameterScalar,
  index: number,
  disabled: boolean,
  replaceItem: (index: number, next: ParameterScalar) => void,
) {
  if (parameter.type === "boolean[]") {
    return (
      <ToggleSwitch
        enabled={item === true}
        label={`${parameter.displayName} ${index + 1}`}
        disabled={disabled}
        onToggle={() => replaceItem(index, item !== true)}
      />
    );
  }
  return (
    <input
      type={parameter.type === "number[]" ? "number" : "text"}
      value={String(item)}
      disabled={disabled}
      onChange={(event) => {
        const raw = event.target.value;
        replaceItem(
          index,
          parameter.type === "number[]" ? Number(raw) || 0 : raw,
        );
      }}
      className={cn(formControlFieldClassName, "h-8")}
    />
  );
}

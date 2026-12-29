/**
 * Contract for the 3D-modeling parameter ledger (`<图号>_参数.json`).
 *
 * The agent writes a JSON file whose parameter entries follow the CADAM
 * `Parameter` shape; the Model Params tab renders it as an editable panel and
 * writes the *same* document back after patching only the edited `value`
 * fields, so every other key the agent owns (drawing number, notes, extra
 * per-parameter metadata) survives the round trip.
 *
 * Labels, group names and option labels are surfaced verbatim from the file —
 * they are model data, not UI chrome, and therefore never go through i18n.
 */

export type ParameterScalar = string | number | boolean;
export type ParameterValue = ParameterScalar | ParameterScalar[];

export type ParameterType =
  "string" | "number" | "boolean" | "string[]" | "number[]" | "boolean[]";

/**
 * Confirmation state the agent records per parameter. `missing` means the
 * value is not known yet: the file stores `null` and the panel falls back to
 * the recommended `defaultValue` until the reader confirms it.
 */
export type ParameterStatus = "conformed" | "unconformed" | "missing";

export interface ParameterRange {
  min?: number;
  max?: number;
  step?: number;
}

/** `label` is optional: a bare value list falls back to rendering the value. */
export interface ParameterOption {
  value: string | number;
  label?: string;
}

export interface Parameter {
  name: string;
  displayName: string;
  value: ParameterValue;
  defaultValue: ParameterValue;
  /** Optional: derived from the runtime value when the file omits it. */
  type?: ParameterType;
  description?: string;
  /** Optional: parameters sharing a group render under one heading. */
  group?: string;
  /** Optional: the agent's confirmation state; `missing` marks a guess. */
  status?: ParameterStatus;
  /** Optional: the agent's open question, surfaced while unconfirmed. */
  question?: string;
  range?: ParameterRange;
  options?: ParameterOption[];
}

/**
 * One entry of the ledger's flat `features` list. The panel only needs the
 * long-form `description`; `id` and `name` are what the parameter `group`
 * titles are built from (`"<id> <name>"`), so they resolve a section to its
 * feature.
 */
export interface ModelFeature {
  id: string;
  name: string;
  description?: string;
}

/** A parsed file: the editable projection plus the untouched source document. */
export interface ModelParametersDocument {
  parameters: Parameter[];
  features: ModelFeature[];
  document: unknown;
}

export const MODEL_PARAMETERS_SUFFIX = "_参数.json";

/** True for `model/A01_参数.json` — the fixed naming convention. */
export function isModelParametersFile(path: string): boolean {
  return path.endsWith(MODEL_PARAMETERS_SUFFIX);
}

/** `model/A01_参数.json` -> `A01`; used as the drawing-number picker label. */
export function drawingNumberFromPath(path: string): string {
  const base = path.split(/[/\\]/).pop() ?? path;
  const withoutSuffix = base.slice(0, -MODEL_PARAMETERS_SUFFIX.length);
  return withoutSuffix || base;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function isScalar(value: unknown): value is ParameterScalar {
  return (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  );
}

function asValue(value: unknown): ParameterValue | undefined {
  if (isScalar(value)) return value;
  if (Array.isArray(value) && value.every(isScalar)) {
    return value as ParameterScalar[];
  }
  return undefined;
}

function asType(value: unknown): ParameterType | undefined {
  switch (value) {
    case "string":
    case "number":
    case "boolean":
    case "string[]":
    case "number[]":
    case "boolean[]":
      return value;
    default:
      return undefined;
  }
}

function asStatus(value: unknown): ParameterStatus | undefined {
  switch (value) {
    case "conformed":
    case "unconformed":
    case "missing":
      return value;
    default:
      return undefined;
  }
}

/** Numeric range bounds; a non-finite bound is dropped rather than guessed. */
function asRange(value: unknown): ParameterRange | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const range: ParameterRange = {};
  (["min", "max", "step"] as const).forEach((key) => {
    const bound = record[key];
    if (typeof bound === "number" && Number.isFinite(bound)) range[key] = bound;
  });
  return Object.keys(range).length > 0 ? range : undefined;
}

function asOptions(value: unknown): ParameterOption[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const options: ParameterOption[] = [];
  value.forEach((entry) => {
    if (isScalar(entry) && typeof entry !== "boolean") {
      options.push({ value: entry });
      return;
    }
    const record = asRecord(entry);
    const optionValue = record?.value;
    if (typeof optionValue !== "string" && typeof optionValue !== "number") {
      return;
    }
    const label = record?.label;
    options.push(
      typeof label === "string" && label
        ? { value: optionValue, label }
        : { value: optionValue },
    );
  });
  return options.length > 0 ? options : undefined;
}

function inferType(value: ParameterValue): ParameterType {
  if (Array.isArray(value)) {
    const first = value.find((item) => item !== undefined);
    if (typeof first === "number") return "number[]";
    if (typeof first === "boolean") return "boolean[]";
    return "string[]";
  }
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  return "string";
}

function asParameter(entry: unknown): Parameter | null {
  const record = asRecord(entry);
  if (!record || typeof record.name !== "string" || !record.name) return null;

  const value = asValue(record.value);
  const defaultValue = asValue(record.defaultValue);
  // A missing `value` falls back to the declared default so the panel still
  // shows something editable; a `status: "missing"` entry relies on exactly
  // this (the file stores `null` plus the recommended default). An entry with
  // neither a value nor a default is not a parameter.
  const resolvedValue = value ?? defaultValue;
  if (resolvedValue === undefined) return null;

  const displayName =
    typeof record.displayName === "string" && record.displayName
      ? record.displayName
      : record.name;
  const type = asType(record.type) ?? inferType(resolvedValue);
  const group = typeof record.group === "string" ? record.group : undefined;
  const description =
    typeof record.description === "string" ? record.description : undefined;
  const status = asStatus(record.status);
  const question =
    typeof record.question === "string" && record.question
      ? record.question
      : undefined;
  const range = asRange(record.range);
  const options = asOptions(record.options);

  return {
    name: record.name,
    displayName,
    value: resolvedValue,
    defaultValue: defaultValue ?? resolvedValue,
    type,
    ...(group ? { group } : {}),
    ...(status ? { status } : {}),
    ...(question ? { question } : {}),
    ...(description ? { description } : {}),
    ...(range ? { range } : {}),
    ...(options ? { options } : {}),
  };
}

/**
 * Locate the parameter array in a document: a top-level array, or the
 * `parameters` array of a top-level object.
 */
function findParameterEntries(document: unknown): unknown[] | null {
  if (Array.isArray(document)) return document;
  const record = asRecord(document);
  const entries = record?.parameters;
  return Array.isArray(entries) ? entries : null;
}

function asFeature(entry: unknown): ModelFeature | null {
  const record = asRecord(entry);
  if (!record) return null;
  if (typeof record.id !== "string" || !record.id) return null;
  if (typeof record.name !== "string" || !record.name) return null;
  const description =
    typeof record.description === "string" && record.description
      ? record.description
      : undefined;
  return {
    id: record.id,
    name: record.name,
    ...(description ? { description } : {}),
  };
}

/** The ledger's flat feature list; entries without a description are kept too. */
function findFeatures(document: unknown): ModelFeature[] {
  const entries = asRecord(document)?.features;
  if (!Array.isArray(entries)) return [];
  return entries
    .map(asFeature)
    .filter((feature): feature is ModelFeature => feature !== null);
}

/**
 * Parse the JSON text of a `<图号>_参数.json` file.
 *
 * @throws when the text is not JSON or holds no parameter array.
 */
export function parseParametersJson(text: string): ModelParametersDocument {
  let document: unknown;
  try {
    document = JSON.parse(text);
  } catch {
    throw new Error("The file is not valid JSON.");
  }

  const entries = findParameterEntries(document);
  if (!entries) {
    throw new Error('Expected a top-level array or a "parameters" array.');
  }

  const parameters = entries
    .map(asParameter)
    .filter((parameter): parameter is Parameter => parameter !== null);
  if (parameters.length === 0) {
    throw new Error("No usable parameter entries were found.");
  }

  return { parameters, features: findFeatures(document), document };
}

/**
 * Re-serialize the document after patching each parameter's current `value`
 * back into the source array, keyed by `name`. Unmatched entries and every
 * sibling field are left untouched.
 */
export function serializeParametersJson(
  document: unknown,
  parameters: Parameter[],
): string {
  const clone: unknown = JSON.parse(JSON.stringify(document ?? null));
  const entries = findParameterEntries(clone);
  if (!entries) return JSON.stringify(clone, null, 2);

  const values = new Map(parameters.map((param) => [param.name, param.value]));
  entries.forEach((entry) => {
    const record = asRecord(entry);
    if (!record || typeof record.name !== "string") return;
    if (!values.has(record.name)) return;
    record.value = values.get(record.name);
  });

  return JSON.stringify(clone, null, 2);
}

/** A parameter differs from what the file declared as its default. */
export function isParameterDirty(param: Parameter): boolean {
  return JSON.stringify(param.value) !== JSON.stringify(param.defaultValue);
}

/** Any edited value that would need writing back before a rebuild. */
export function hasDirtyParameters(parameters: Parameter[]): boolean {
  return parameters.some(isParameterDirty);
}

/**
 * The agent marked this value as not yet settled: `missing` (only the
 * recommended `defaultValue` exists) or `unconformed` (a candidate whose basis
 * is unverified). Both carry a `question` and render a "to confirm" badge.
 */
export function isParameterUnconfirmed(param: Parameter): boolean {
  return param.status === "missing" || param.status === "unconformed";
}

/**
 * A required value the agent could not determine: the file stores `null` and
 * the panel shows the recommended `defaultValue` until the reader confirms it.
 */
export function isParameterMissing(param: Parameter): boolean {
  return param.status === "missing";
}

/**
 * A `missing` entry still needs its recommended value written back, so it
 * enables Apply even though `value === defaultValue` reads as unchanged.
 */
export function hasMissingParameters(parameters: Parameter[]): boolean {
  return parameters.some(isParameterMissing);
}

export interface ParameterGroup {
  group: string | undefined;
  parameters: Parameter[];
}

/**
 * Group parameters for rendering, preserving first-appearance order and
 * keeping ungrouped parameters as their own leading section.
 */
export function groupParameters(parameters: Parameter[]): ParameterGroup[] {
  const groups: ParameterGroup[] = [];
  const indexByKey = new Map<string, number>();

  parameters.forEach((parameter) => {
    const key = parameter.group ?? "";
    const existing = indexByKey.get(key);
    if (existing === undefined) {
      indexByKey.set(key, groups.length);
      groups.push({
        group: parameter.group,
        parameters: [parameter],
      });
      return;
    }
    groups[existing].parameters.push(parameter);
  });

  return groups;
}

/**
 * The long-form description the ledger records for one feature group. Group
 * titles follow the `"<id> <name>"` convention, so a real feature heading
 * resolves to its `features[]` entry while a non-feature group (such as a
 * shared "制造" bucket) resolves to nothing.
 */
export function featureDescriptionFor(
  features: ModelFeature[],
  group: string | undefined,
): string | undefined {
  if (!group) return undefined;
  return features.find((feature) => `${feature.id} ${feature.name}` === group)
    ?.description;
}

/** Clamp a numeric edit into the declared range, if any. */
export function clampToRange(value: number, range?: ParameterRange): number {
  let next = value;
  if (typeof range?.min === "number") next = Math.max(next, range.min);
  if (typeof range?.max === "number") next = Math.min(next, range.max);
  return next;
}

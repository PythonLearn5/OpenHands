import { describe, expect, it } from "vitest";
import {
  clampToRange,
  drawingNumberFromPath,
  groupParameters,
  hasDirtyParameters,
  isModelParametersFile,
  parseParametersJson,
  serializeParametersJson,
} from "./model-parameters";

describe("isModelParametersFile / drawingNumberFromPath", () => {
  it("recognises only the fixed <图号>_参数.json convention", () => {
    expect(isModelParametersFile("model/A01_参数.json")).toBe(true);
    expect(isModelParametersFile("model/参数.json")).toBe(false);
    expect(isModelParametersFile("model/A01.json")).toBe(false);

    expect(drawingNumberFromPath("model/A01_参数.json")).toBe("A01");
  });
});

describe("parseParametersJson", () => {
  it("reads both shapes and falls back to the declared default", () => {
    const fromObject = parseParametersJson(
      JSON.stringify({
        drawing: "A01",
        parameters: [
          {
            name: "wall",
            defaultValue: 3,
            type: "number",
            range: { min: 1, max: 10, step: 0.5 },
          },
        ],
      }),
    );
    expect(fromObject.parameters[0].displayName).toBe("wall");
    expect(fromObject.parameters[0].value).toBe(3);
    expect(fromObject.parameters[0].range).toEqual({
      min: 1,
      max: 10,
      step: 0.5,
    });

    const fromArray = parseParametersJson(
      JSON.stringify([
        {
          name: "mode",
          displayName: "装配模式",
          value: "assembled",
          defaultValue: "exploded",
          options: ["assembled", { value: "exploded", label: "爆炸" }],
        },
      ]),
    );
    expect(fromArray.parameters[0].type).toBe("string");
    expect(fromArray.parameters[0].options).toEqual([
      { value: "assembled" },
      { value: "exploded", label: "爆炸" },
    ]);
  });

  it("rejects content that carries no editable parameter", () => {
    expect(() => parseParametersJson("not json")).toThrow();
    expect(() => parseParametersJson(JSON.stringify({ note: "x" }))).toThrow();
    expect(() => parseParametersJson(JSON.stringify([{ foo: 1 }]))).toThrow();
  });
});

describe("serializeParametersJson", () => {
  it("patches only edited values and keeps every other field", () => {
    const text = JSON.stringify({
      drawing: "A01",
      model: "bracket.step",
      parameters: [
        { name: "wall", value: 3, defaultValue: 3, note: "mm" },
        { name: "mode", value: "a", defaultValue: "a" },
      ],
    });
    const parsed = parseParametersJson(text);
    const edited = parsed.parameters.map((param) =>
      param.name === "wall" ? { ...param, value: 5.5 } : param,
    );

    const written = JSON.parse(
      serializeParametersJson(parsed.document, edited),
    );

    expect(written.drawing).toBe("A01");
    expect(written.model).toBe("bracket.step");
    expect(written.parameters[0]).toEqual({
      name: "wall",
      value: 5.5,
      defaultValue: 3,
      note: "mm",
    });
    expect(written.parameters[1].value).toBe("a");
  });

  it("round-trips a top-level array document", () => {
    const parsed = parseParametersJson(
      JSON.stringify([{ name: "n", value: 1, defaultValue: 1 }]),
    );
    const out = serializeParametersJson(parsed.document, [
      { ...parsed.parameters[0], value: 2 },
    ]);
    expect(JSON.parse(out)).toEqual([{ name: "n", value: 2, defaultValue: 1 }]);
  });
});

describe("panel helpers", () => {
  it("reports edits against the file's own defaults", () => {
    const parsed = parseParametersJson(
      JSON.stringify([
        { name: "a", value: 1, defaultValue: 1 },
        { name: "b", value: 2, defaultValue: 3 },
      ]),
    );
    expect(hasDirtyParameters(parsed.parameters)).toBe(true);
    expect(hasDirtyParameters([parsed.parameters[0]])).toBe(false);
  });

  it("groups parameters in first-appearance order", () => {
    const parsed = parseParametersJson(
      JSON.stringify([
        { name: "a", value: 1, defaultValue: 1, group: "外形" },
        { name: "b", value: 1, defaultValue: 1 },
        { name: "c", value: 1, defaultValue: 1, group: "孔" },
        { name: "d", value: 1, defaultValue: 1, group: "外形" },
      ]),
    );
    expect(
      groupParameters(parsed.parameters).map((section) => [
        section.group,
        section.parameters.map((param) => param.name),
      ]),
    ).toEqual([
      ["外形", ["a", "d"]],
      [undefined, ["b"]],
      ["孔", ["c"]],
    ]);
  });

  it("clamps numeric edits to the declared bounds", () => {
    expect(clampToRange(20, { min: 1, max: 10 })).toBe(10);
    expect(clampToRange(-2, { min: 1, max: 10 })).toBe(1);
    expect(clampToRange(4)).toBe(4);
  });
});

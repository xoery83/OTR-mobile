import { expect, it } from "vitest";
import {
  isNormalP1Gate,
  isReviewedP1Gate,
  normalManualCapabilities,
  normalP3Commands,
  normalP4Commands,
  normalP5P6Commands,
  normalP2SparseCommands,
  normalBetaCommands,
  normalBetaItemCommands,
  normalP3InstructionCommands,
} from "./tripNormalP1Policy";
it("requires a separately matching single-family reviewed capability for P3", () => {
  const gate = {
    runtime_enabled: true,
    enabled_commands: ["CREATE_ITEM"],
    enabled_families: ["P1"],
    enabled_admission_modes: ["REVIEWED_SOURCE"],
  };
  expect(isReviewedP1Gate(gate)).toBe(true);
  expect(isReviewedP1Gate(gate, "P3")).toBe(false);
  const p3 = { ...gate, enabled_families: ["P3"] };
  expect(isReviewedP1Gate(p3)).toBe(false);
  expect(isReviewedP1Gate(p3, "P3")).toBe(true);
  expect(isNormalP1Gate(p3)).toBe(false);
  expect(isReviewedP1Gate({ ...p3, enabled_families: ["P1", "P3"] }, "P3")).toBe(false);
  expect(isReviewedP1Gate({ ...p3, runtime_enabled: false }, "P3")).toBe(false);
});

it("requires the separately bounded Sparse P2 reviewed capability", () => {
  const p2 = {
    runtime_enabled: true,
    enabled_commands: ["CREATE_SPARSE_FLIGHT"],
    enabled_families: ["P2"],
    enabled_admission_modes: ["REVIEWED_SOURCE"],
  };
  expect(isReviewedP1Gate(p2, "P2")).toBe(true);
  expect(isReviewedP1Gate(p2)).toBe(false);
  expect(isNormalP1Gate(p2)).toBe(false);
  for (const changed of [
    { ...p2, enabled_commands: ["CREATE_ITEM"] },
    { ...p2, enabled_commands: ["CREATE_SPARSE_FLIGHT", "QUALIFY_FLIGHT"] },
    { ...p2, enabled_admission_modes: ["MANUAL"] },
    { ...p2, runtime_enabled: false },
  ])
    expect(isReviewedP1Gate(changed, "P2")).toBe(false);
});

it("keeps reviewed P4 separate from Manual, P1, P3 and multi-family gates", () => {
  const p4 = {
    runtime_enabled: true,
    enabled_commands: ["CREATE_ITEM"],
    enabled_families: ["P4"],
    enabled_admission_modes: ["REVIEWED_SOURCE"],
  };
  expect(isReviewedP1Gate(p4, "P4")).toBe(true);
  expect(isNormalP1Gate(p4)).toBe(false);
  expect(isReviewedP1Gate(p4, "P1")).toBe(false);
  expect(isReviewedP1Gate(p4, "P3")).toBe(false);
  for (const changed of [
    { ...p4, enabled_families: ["P1"] },
    { ...p4, enabled_families: ["P3"] },
    { ...p4, enabled_families: ["P4", "P1"] },
    { ...p4, enabled_admission_modes: ["MANUAL"] },
    { ...p4, runtime_enabled: false },
  ])
    expect(isReviewedP1Gate(changed, "P4")).toBe(false);
});

it("recognizes only exact Manual P1/P3 capabilities without borrowing reviewed or Flight authority", () => {
  const gate = {
    runtime_enabled: true,
    enabled_commands: [...normalP3Commands],
    enabled_families: ["P1", "P3"],
    enabled_admission_modes: ["MANUAL"],
  };
  expect(normalManualCapabilities(gate)).toEqual({
    commands: [...normalP3Commands],
    families: ["P1", "P3"],
  });
  for (const altered of [
    { ...gate, runtime_enabled: false },
    { ...gate, enabled_families: ["P3"] },
    { ...gate, enabled_families: ["P1", "P3", "P4"] },
    { ...gate, enabled_commands: [...normalP3Commands, "QUALIFY_FLIGHT"] },
    { ...gate, enabled_commands: [...normalP3Commands, "CREATE_DOCUMENT"] },
    { ...gate, enabled_admission_modes: ["MANUAL", "REVIEWED_SOURCE"] },
  ])
    expect(normalManualCapabilities(altered)).toBeNull();
});

it("recognizes exact P4 Manual profile only with Rental command and no Flight or Source extension", () => {
  const gate = {
    runtime_enabled: true,
    enabled_commands: [...normalP4Commands],
    enabled_families: ["P1", "P3", "P4"],
    enabled_admission_modes: ["MANUAL"],
  };
  expect(normalManualCapabilities(gate)).toEqual({
    commands: [...normalP4Commands],
    families: ["P1", "P3", "P4"],
  });
  for (const altered of [
    { ...gate, runtime_enabled: false },
    { ...gate, enabled_commands: [...normalP3Commands] },
    { ...gate, enabled_commands: [...normalP4Commands, "QUALIFY_FLIGHT"] },
    { ...gate, enabled_families: ["P1", "P3", "P4", "P5"] },
    { ...gate, enabled_admission_modes: ["REVIEWED_SOURCE"] },
  ])
    expect(normalManualCapabilities(altered)).toBeNull();
});

it("recognizes only the exact normal P5 profile, retaining separate Flight and Source authority", () => {
  const commands = [...normalP4Commands, "SET_TRANSPORT_DETAILS"];
  const gate = {
    runtime_enabled: true,
    enabled_commands: commands,
    enabled_families: ["P1", "P3", "P4", "P5"],
    enabled_admission_modes: ["MANUAL"],
  };
  expect(normalManualCapabilities(gate)).toEqual({
    commands,
    families: gate.enabled_families,
  });
  for (const changed of [
    { ...gate, runtime_enabled: false },
    { ...gate, enabled_commands: [...normalP4Commands] },
    { ...gate, enabled_commands: [...commands, "CREATE_SPARSE_FLIGHT"] },
    { ...gate, enabled_families: ["P5"] },
    { ...gate, enabled_families: [...gate.enabled_families, "P2"] },
    { ...gate, enabled_admission_modes: ["MANUAL", "REVIEWED_SOURCE"] },
  ])
    expect(normalManualCapabilities(changed)).toBeNull();
});

it("recognizes an independent P6 Manual profile without opening blocked P5", () => {
  const commands = [...normalP4Commands, "SET_ACTIVITY_DETAILS"];
  const gate = {
    runtime_enabled: true,
    enabled_commands: commands,
    enabled_families: ["P1", "P3", "P4", "P6"],
    enabled_admission_modes: ["MANUAL"],
  };
  expect(normalManualCapabilities(gate)).toEqual({
    commands,
    families: gate.enabled_families,
  });
  for (const changed of [
    { ...gate, runtime_enabled: false },
    { ...gate, enabled_commands: [...normalP4Commands] },
    { ...gate, enabled_commands: [...commands, "SET_TRANSPORT_DETAILS"] },
    { ...gate, enabled_families: ["P1", "P3", "P4", "P5", "P6"] },
    { ...gate, enabled_families: ["P6"] },
    { ...gate, enabled_families: [...gate.enabled_families, "P2"] },
    { ...gate, enabled_admission_modes: ["MANUAL", "REVIEWED_SOURCE"] },
  ])
    expect(normalManualCapabilities(changed)).toBeNull();
});

it("recognizes exact additive P5/P6 Manual union without widening Source or Flight", () => {
  const gate = {
    runtime_enabled: true,
    enabled_commands: [...normalP5P6Commands],
    enabled_families: ["P1", "P3", "P4", "P5", "P6"],
    enabled_admission_modes: ["MANUAL"],
  };
  expect(normalManualCapabilities(gate)).toEqual({
    commands: [...normalP5P6Commands],
    families: gate.enabled_families,
  });
  for (const change of [
    { ...gate, runtime_enabled: false },
    {
      ...gate,
      enabled_commands: gate.enabled_commands.filter(
        (c) => c !== "SET_TRANSPORT_DETAILS",
      ),
    },
    {
      ...gate,
      enabled_commands: gate.enabled_commands.filter((c) => c !== "SET_ACTIVITY_DETAILS"),
    },
    { ...gate, enabled_commands: [...gate.enabled_commands, "QUALIFY_FLIGHT"] },
    {
      ...gate,
      enabled_commands: [...gate.enabled_commands, "SET_AUTHORED_FLIGHT_DETAILS"],
    },
    { ...gate, enabled_commands: [...gate.enabled_commands, "CREATE_SPARSE_FLIGHT"] },
    {
      ...gate,
      enabled_commands: gate.enabled_commands.map((c) =>
        c === "SET_ACTIVITY_DETAILS" ? "CREATE_ITEM" : c,
      ),
    },
    { ...gate, enabled_families: ["P1", "P2", "P3", "P4", "P5", "P6"] },
    { ...gate, enabled_admission_modes: ["MANUAL", "REVIEWED_SOURCE"] },
    { ...gate, enabled_admission_modes: ["REVIEWED_SOURCE"] },
  ])
    expect(normalManualCapabilities(change)).toBeNull();
  for (const family of ["P1", "P2", "P3", "P4", "P5", "P6"] as const)
    expect(isReviewedP1Gate(gate, family)).toBe(false);
});

it("recognizes only exact additive Manual Sparse P2 profile, never qualification or Source", () => {
  const gate = {
    runtime_enabled: true,
    enabled_commands: [...normalP2SparseCommands],
    enabled_families: ["P1", "P2", "P3", "P4", "P5", "P6"],
    enabled_admission_modes: ["MANUAL"],
  };
  expect(normalManualCapabilities(gate)).toEqual({
    commands: [...normalP2SparseCommands],
    families: gate.enabled_families,
  });
  for (const altered of [
    { ...gate, runtime_enabled: false },
    { ...gate, enabled_families: ["P2"] },
    { ...gate, enabled_admission_modes: ["REVIEWED_SOURCE"] },
    { ...gate, enabled_admission_modes: ["MANUAL", "REVIEWED_SOURCE"] },
    ...["QUALIFY_FLIGHT", "UPDATE_FLIGHT_FACTS", "REPLACE_FLIGHT_SERVICE"].map(
      (command) => ({ ...gate, enabled_commands: [...gate.enabled_commands, command] }),
    ),
    ...["CREATE_SPARSE_FLIGHT", "SET_AUTHORED_FLIGHT_DETAILS"].map((command) => ({
      ...gate,
      enabled_commands: gate.enabled_commands.filter((c) => c !== command),
    })),
  ])
    expect(normalManualCapabilities(altered)).toBeNull();
  expect(isReviewedP1Gate(gate, "P2")).toBe(false);
});

it("projects only existing Manual commands from the exact live shared profile while Layer1 stays off", () => {
  const documents = ["CREATE_DOCUMENT_METADATA", "RECONCILE_ITEM_DOCUMENTS"];
  const gate = {
    runtime_enabled: true,
    enabled_commands: [...normalBetaCommands, ...documents],
    enabled_families: ["P1", "P2", "P3", "P4", "P5", "P6"],
    enabled_admission_modes: ["MANUAL", "IMPORT"],
  };
  const manual = normalManualCapabilities(gate, false);
  expect(manual).toEqual({
    commands: [...normalP2SparseCommands, ...documents],
    families: gate.enabled_families,
    importEnabled: true,
  });
  for (const dormant of normalBetaCommands.filter((c) => !normalP2SparseCommands.some((base) => base === c)))
    expect(manual!.commands).not.toContain(dormant);
  expect(normalManualCapabilities(gate, true)?.commands).toEqual(gate.enabled_commands);
  for (const changed of [
    { ...gate, runtime_enabled: false },
    { ...gate, enabled_commands: [...gate.enabled_commands, "UNKNOWN_COMMAND"] },
    ...documents.map((name) => ({ ...gate, enabled_commands: [...gate.enabled_commands, name] })),
    { ...gate, enabled_commands: gate.enabled_commands.filter((c) => c !== "DELETE_ITEM") },
    { ...gate, enabled_commands: gate.enabled_commands.map((c) => c === "SET_ITEM_STATUS" ? "CREATE_ITEM" : c) },
    { ...gate, enabled_families: ["P1", "P3"] },
    { ...gate, enabled_admission_modes: ["MANUAL", "REVIEWED_SOURCE"] },
  ]) expect(normalManualCapabilities(changed, false)).toBeNull();
});

it("projects a complete P3 instruction pair only on the exact Beta profile", () => {
  const documents = ["CREATE_DOCUMENT_METADATA", "RECONCILE_ITEM_DOCUMENTS"];
  const gate = {
    runtime_enabled: true,
    enabled_commands: [...normalBetaCommands, ...normalP3InstructionCommands, ...documents],
    enabled_families: ["P1", "P2", "P3", "P4", "P5", "P6"],
    enabled_admission_modes: ["MANUAL", "IMPORT"],
  };
  expect(normalManualCapabilities(gate, true)?.commands).toEqual(gate.enabled_commands);
  expect(normalManualCapabilities(gate, false)?.commands).toEqual([...normalP2SparseCommands, ...documents]);
  for (const missing of normalP3InstructionCommands)
    expect(normalManualCapabilities({
      ...gate, enabled_commands: gate.enabled_commands.filter((command) => command !== missing),
    }, true)).toBeNull();
});

it("leaves lifecycle commands outside the isolated Native Manual projection", () => {
  const documents = ["CREATE_DOCUMENT_METADATA", "RECONCILE_ITEM_DOCUMENTS"];
  const gate = {
    runtime_enabled: true,
    enabled_commands: [...normalBetaItemCommands, ...documents],
    enabled_families: ["P1", "P2", "P3", "P4", "P5", "P6"],
    enabled_admission_modes: ["MANUAL", "IMPORT"],
  };
  expect(normalManualCapabilities(gate, false)).toBeNull();
  expect(normalManualCapabilities(gate, false, true)).toEqual({
    commands: [...normalP2SparseCommands, ...documents],
    families: gate.enabled_families,
    importEnabled: true,
  });
  expect(normalManualCapabilities(gate, true)?.commands).toEqual(gate.enabled_commands);
  for (const changed of [
    { ...gate, runtime_enabled: false },
    { ...gate, enabled_commands: [...gate.enabled_commands, "UNKNOWN_COMMAND"] },
    { ...gate, enabled_commands: gate.enabled_commands.filter((command) => command !== "DELETE_ITEM") },
    { ...gate, enabled_admission_modes: ["MANUAL"] },
    { ...gate, enabled_commands: [...normalBetaItemCommands] },
  ]) expect(normalManualCapabilities(changed, false, true)).toBeNull();
});

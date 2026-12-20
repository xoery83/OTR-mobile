import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { AiFormAction } from "./AiFormAction";
import { OpenBookingImportContext } from "./bookingImportHandoff";
import type { AiBinding } from "@/domain/intelligence/aiFormContracts";
import { rentalAuthorizationImageReferenceLabel } from "@/data/api/universalV3Contracts";

const runtime = vi.hoisted(() => ({
  state: [] as unknown[],
  refs: [] as { current: unknown }[],
  effects: [] as (void | (() => void))[],
  effectDeps: [] as (readonly unknown[])[],
  stateIndex: 0,
  refIndex: 0,
  effectIndex: 0,
  actions: new Map<string, () => void>(),
  inputs: new Map<string, (text: string) => void>(),
  clipboardGet: vi.fn(),
  pickAiFormOriginal: vi.fn(),
  previewAiFormOriginal: vi.fn(),
  requestFormAdvice: vi.fn(),
  requestMeteredFormAdvice: vi.fn(),
}));

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState(initial: unknown) {
    const i = runtime.stateIndex++;
    if (!(i in runtime.state))
      runtime.state[i] = typeof initial === "function" ? initial() : initial;
    return [
      runtime.state[i],
      (next: unknown) => {
        runtime.state[i] = next;
      },
    ];
  },
  useRef(initial: unknown) {
    return (runtime.refs[runtime.refIndex++] ??= { current: initial });
  },
  useLayoutEffect(effect: () => void | (() => void), deps: readonly unknown[]) {
    const i = runtime.effectIndex++;
    const previous = runtime.effectDeps[i];
    if (!previous || deps.some((value, index) => !Object.is(value, previous[index]))) {
      runtime.effects[i]?.();
      runtime.effects[i] = effect();
      runtime.effectDeps[i] = deps;
    }
  },
}));
vi.mock("react-native", () => ({
  Clipboard: { getString: runtime.clipboardGet },
  Keyboard: { dismiss() {} },
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  View: ({ children }: { children: ReactNode }) => createElement("div", null, children),
}));
vi.mock("@/components/SheetActionOverlay", () => ({
  SheetActionOverlay: ({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) => {
    runtime.actions.set("Close booking sheet", onClose);
    return createElement("section", null, createElement("h1", null, title), children);
  },
}));
vi.mock("@/components/AppIcon", () => ({ AppIcon: () => null }));
vi.mock("@/ui/theme", () => ({
  useUiTheme: () => ({}),
  useThemedStyles: (build: (colors: object) => unknown) => build({}),
}));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale() {} }));
vi.mock("@/ui/controls", () => ({
  UiButton: ({
    label,
    onPress,
    disabled,
  }: {
    label: string;
    onPress(): void;
    disabled?: boolean;
  }) => {
    if (!disabled) runtime.actions.set(label, onPress);
    return createElement("button", { disabled }, label);
  },
  UiSection: ({ children }: { children: ReactNode }) => createElement("section", null, children),
  UiText: ({ children }: { children: ReactNode }) =>
    createElement("span", null, children),
}));
vi.mock("./ItineraryEntryRow", () => ({
  ItineraryEntryRow: ({ label, hint, onPress }: { label: string; hint: string; onPress(): void }) => {
    runtime.actions.set(label, onPress);
    return createElement("button", null, label, hint);
  },
}));
vi.mock("@/ui/forms", () => ({
  UiFormRow: ({ label, onPress }: { label: string; onPress: () => void }) => {
    runtime.actions.set(label, onPress);
    return createElement("button", null, label);
  },
  UiTextInput: ({
    accessibilityLabel,
    onChangeText,
  }: {
    accessibilityLabel: string;
    onChangeText(text: string): void;
  }) => {
    runtime.inputs.set(accessibilityLabel, onChangeText);
    return null;
  },
}));
vi.mock("@/data/operations/aiFormTransport", () => ({
  requestFormAdvice: runtime.requestFormAdvice,
}));
vi.mock("@/data/operations/meteredFormAdvice", () => ({
  requestMeteredFormAdvice: runtime.requestMeteredFormAdvice,
}));
vi.mock("@/native/aiFormMaterial", () => ({
  aiFormFileMaterials: () => [],
  pickAiFormOriginal: runtime.pickAiFormOriginal,
  previewAiFormOriginal: runtime.previewAiFormOriginal,
}));

const advisory = (...titles: string[]) => ({
  coverage: "COMPLETE",
  objects: titles.map((title, index) => ({
    ref: `o${index}`,
    sourceIds: ["text"],
    fields: { title, location: "Harbour" },
    uncertainFields: [],
    observations: [],
  })),
  sources: [{ id: "text", label: "Pasted text" }],
});
const ready = (...titles: string[]) => ({ state: "REVIEW_READY", advice: advisory(...titles) });
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 10));
const press = (label: string) => runtime.actions.get(label)!();
const fixture = (
  binding: AiBinding = { mode: "CREATE" },
  flight?: { flightNumber: string; departureDate: string },
  initialFields: {
    title: string; location: string; transportType?: string; departureLocation?: string;
    rentalDetails?: { supplier: string };
  } = { title: "My stay", location: "" },
  dedicatedFlightImport = false,
  hosted = false,
  editFlight = false,
) => {
  let fields = initialFields;
  let presenting = true;
  let mountedKey: string | null = null;
  type OpenBooking = NonNullable<React.ContextType<typeof OpenBookingImportContext>>;
  let booking: Parameters<OpenBooking>[0] | undefined;
  let bookingRouteIsActive = false;
  const openBooking: OpenBooking = entry => {
    booking = entry;
    bookingRouteIsActive = true;
    entry.view.registerRoute({
      isActive: () => bookingRouteIsActive,
      dismiss() {
        booking = undefined;
        bookingRouteIsActive = false;
        entry.onDismiss();
        return true;
      },
    });
    return true;
  };
  const actions = {
    applied: vi.fn((changes: Partial<typeof fields>) => {
      fields = { ...fields, ...changes };
    }),
    additional: vi.fn(),
  };
  const render = () => {
    runtime.stateIndex = runtime.refIndex = runtime.effectIndex = 0;
    runtime.actions.clear();
    runtime.inputs.clear();
    const action = AiFormAction<typeof fields>({
      tripId: "trip",
      family: flight || dedicatedFlightImport || editFlight ? "P2"
        : fields.rentalDetails ? "P4" : "transportType" in fields ? "P5" : "P3",
      flight,
      dedicatedFlightImport,
      presenting,
      binding,
      disabled: false,
      fields: () => fields,
      apply: actions.applied,
      isCurrent: () => true,
      touched: () => new Set<string>(),
      additional: actions.additional,
    });
    if (mountedKey !== action.key) {
      runtime.effects.forEach(clean => clean?.());
      runtime.state = [];
      runtime.refs = [];
      runtime.effects = [];
      runtime.effectDeps = [];
      mountedKey = action.key;
    }
    const html = renderToStaticMarkup(createElement(OpenBookingImportContext.Provider, {
      value: hosted ? openBooking : null,
    }, action));
    return hosted ? html + renderToStaticMarkup(booking?.view.read()) : html;
  };
  render();
  if (!flight && !dedicatedFlightImport) {
    press(editFlight ? "Import flight details" : "Import booking details");
    render();
    runtime.inputs.get("Booking information")!("Synthetic booking");
    render();
  }
  return {
    ...actions, render, fields: () => fields,
    popBookingBeforeUnmount() { bookingRouteIsActive = false; },
    showImport(visible: boolean) { presenting = visible; return render(); },
    editTitle(title: string) { fields = { ...fields, title }; },
    switchTarget(next: AiBinding) {
      binding = next;
      return render();
    },
  };
};

beforeEach(() => {
  runtime.state = [];
  runtime.refs = [];
  runtime.effects = [];
  runtime.effectDeps = [];
  runtime.requestFormAdvice.mockReset();
  runtime.requestMeteredFormAdvice.mockReset();
  runtime.pickAiFormOriginal.mockReset();
  runtime.previewAiFormOriginal.mockReset();
});

it("starts only on click, fills blanks and presents one conflict decision with undo", async () => {
  const editor = fixture();
  expect(runtime.requestMeteredFormAdvice).not.toHaveBeenCalled();
  runtime.requestMeteredFormAdvice.mockResolvedValue(ready("Scanned stay", "Other stay"));
  press("Extract booking details");
  await vi.waitFor(() => expect(runtime.requestMeteredFormAdvice).toHaveBeenCalledOnce());
  await settle();
  expect(runtime.requestMeteredFormAdvice.mock.calls[0][1]).toMatchObject({
    family: "P3", materials: [{ kind: "TEXT", text: "Synthetic booking" }],
  });
  expect(runtime.requestFormAdvice).not.toHaveBeenCalled();
  expect(editor.fields()).toEqual({ title: "My stay", location: "Harbour" });
  expect(editor.additional).toHaveBeenCalledWith([
    expect.objectContaining({
      object: expect.objectContaining({ ref: "o1" }),
      originals: [expect.objectContaining({ mediaType: "text/plain" })],
    }),
  ]);
  editor.render();
  press("Replace these values");
  expect(editor.fields().title).toBe("Scanned stay");
  editor.render();
  press("Undo filled values");
  expect(editor.fields()).toEqual({ title: "My stay", location: "" });
});

it("lets Edit choose the target's suggestion before retaining other objects separately", async () => {
  const editor = fixture({ mode: "EDIT", targetItemId: "existing", targetRevision: 7 });
  runtime.requestMeteredFormAdvice.mockResolvedValue(ready("Other stay", "Existing stay"));
  press("Extract booking details");
  await settle();
  expect(editor.applied).not.toHaveBeenCalled();
  editor.render();
  press("Suggestion 2");
  editor.render();
  press("Use selected suggestion");
  expect(editor.fields()).toEqual({ title: "My stay", location: "Harbour" });
  expect(editor.additional).toHaveBeenCalledWith([
    expect.objectContaining({ object: expect.objectContaining({ ref: "o0" }) }),
  ]);
});

it("keeps an edited train's route unchanged until the ferry suggestion is accepted", async () => {
  const existing = { title: "Existing train", location: "", transportType: "TRAIN", departureLocation: "" };
  const editor = fixture({ mode: "EDIT", targetItemId: "existing", targetRevision: 7 }, undefined, existing);
  const proposed = ready("Ferry booking");
  runtime.requestMeteredFormAdvice.mockResolvedValue({
    ...proposed,
    advice: { ...proposed.advice, objects: [{
      ...proposed.advice.objects[0],
      fields: { transportType: "FERRY", departureLocation: "Wellington" },
    }] },
  });
  press("Extract booking details");
  await settle();
  expect(runtime.requestMeteredFormAdvice.mock.calls[0][1]).toMatchObject({ family: "P5" });
  expect(editor.fields()).toEqual(existing);
  editor.render();
  press("Replace these values");
  expect(editor.fields()).toEqual({ ...existing, transportType: "FERRY", departureLocation: "Wellington" });
  editor.render();
  press("Undo filled values");
  expect(editor.fields()).toEqual(existing);
});

it("keeps the draft unchanged after an empty result or while the booking sheet is closed", async () => {
  const editor = fixture();
  runtime.requestMeteredFormAdvice.mockResolvedValueOnce(ready());
  press("Extract booking details");
  await settle();
  expect(editor.render()).toContain("No matching items");
  expect(editor.applied).not.toHaveBeenCalled();

  let resolve!: (result: ReturnType<typeof ready>) => void;
  runtime.requestMeteredFormAdvice.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  press("Extract booking details");
  await settle();
  editor.render();
  press("Close booking sheet");
  expect(editor.render()).not.toContain("<h1>Import booking details</h1>");
  resolve(ready("Late"));
  await settle();
  expect(editor.applied).not.toHaveBeenCalled();
  expect(editor.additional).not.toHaveBeenCalled();
  press("Import booking details");
  expect(editor.render()).toContain("Late");
  expect(runtime.requestMeteredFormAdvice).toHaveBeenCalledTimes(2);
});

it("fills the already open form and closes the booking sheet after successful extraction", async () => {
  const editor = fixture({ mode: "CREATE" }, undefined, { title: "", location: "" });
  runtime.requestMeteredFormAdvice.mockResolvedValueOnce(ready("Scanned stay"));
  expect(editor.render()).toContain("Import booking details");
  press("Extract booking details");
  await vi.waitFor(() => expect(editor.fields()).toEqual({ title: "Scanned stay", location: "Harbour" }));
  const manualForm = editor.render();
  expect(manualForm).not.toContain("<h1>Import booking details</h1>");
  expect(manualForm).toContain("Undo filled values");
  expect(runtime.requestMeteredFormAdvice).toHaveBeenCalledOnce();
});

it("keeps read-only stay observations on the draft when booking intake closes automatically", async () => {
  const editor = fixture({ mode: "CREATE" }, undefined, { title: "", location: "" });
  const original = { title: "Motel confirmation.png", mediaType: "image/png", bytes: new Uint8Array([1]) };
  runtime.pickAiFormOriginal.mockResolvedValueOnce(original);
  press("Photos");
  await settle();
  editor.render();
  const result = ready("Tui Test Motel");
  runtime.requestMeteredFormAdvice.mockResolvedValue({
    ...result,
    advice: { ...result.advice, objects: [{
      ...result.advice.objects[0],
      sourceIds: ["file"],
      observations: [
        { label: "Permitted check-in", value: "15:00 to 20:00", sourceIds: ["file"] },
        { label: "Permitted checkout", value: "10:00", sourceIds: ["file"] },
        { label: "Rooms", value: "2 family units; seven guests total", sourceIds: ["file"] },
      ],
    }] },
  });
  press("Extract booking details");
  await settle();
  const html = editor.render();
  expect(html).toContain("Permitted check-in");
  expect(html).toContain("15:00 to 20:00");
  expect(html).toContain("Permitted checkout");
  expect(html).toContain("2 family units; seven guests total");
  expect(editor.fields()).toEqual({ title: "Tui Test Motel", location: "Harbour" });
  expect(editor.applied).toHaveBeenCalledOnce();
  let finishPreview!: () => void;
  runtime.previewAiFormOriginal.mockImplementationOnce(() => new Promise<void>((resolve) => {
    finishPreview = resolve;
  }));
  press(original.title);
  await vi.waitFor(() => expect(runtime.previewAiFormOriginal).toHaveBeenCalledWith(original, expect.any(Function)));
  const isCurrent = runtime.previewAiFormOriginal.mock.calls[0][1];
  expect(isCurrent()).toBe(true);
  expect(editor.showImport(false)).not.toContain(original.title);
  expect(isCurrent()).toBe(false);
  finishPreview();
});

it("keeps the original and evidence-only observations in the rental draft after intake closes", async () => {
  const editor = fixture({ mode: "CREATE" }, undefined, {
    title: "", location: "", rentalDetails: { supplier: "" },
  });
  const original = { title: "Rental confirmation.png", mediaType: "image/png", bytes: new Uint8Array([1]) };
  runtime.pickAiFormOriginal.mockResolvedValueOnce(original);
  press("Photos");
  await settle();
  editor.render();
  runtime.requestMeteredFormAdvice.mockResolvedValueOnce({
    state: "REVIEW_READY",
    advice: {
      coverage: "PARTIAL",
      objects: [{
        ref: "rental",
        fields: { title: "Rental confirmation" },
        uncertainFields: [],
        sourceIds: ["file"],
        observations: [{
          label: rentalAuthorizationImageReferenceLabel,
          value: "NZD 500.00 refundable authorization",
          sourceIds: ["file"],
        }],
      }],
      sources: [{ id: "file", label: original.title }],
    },
  });
  press("Extract booking details");
  await vi.waitFor(() => expect(editor.fields().title).toBe("Rental confirmation"));
  const form = editor.render();
  expect(form).not.toContain("<h1>Import booking details</h1>");
  expect(form).toContain("Unverified authorization from image");
  expect(form).toContain("NZD 500.00 refundable authorization");
  expect(editor.fields()).toEqual({ title: "Rental confirmation", location: "", rentalDetails: { supplier: "" } });
  let finishPreview!: () => void;
  runtime.previewAiFormOriginal.mockImplementationOnce(() => new Promise<void>((resolve) => {
    finishPreview = resolve;
  }));
  press(original.title);
  await vi.waitFor(() => expect(runtime.previewAiFormOriginal).toHaveBeenCalledOnce());
  expect(runtime.previewAiFormOriginal.mock.calls[0][0]).toBe(original);
  expect(runtime.previewAiFormOriginal.mock.calls[0][1]()).toBe(true);
  expect(editor.showImport(false)).not.toContain(original.title);
  expect(runtime.previewAiFormOriginal.mock.calls[0][1]()).toBe(false);
  finishPreview();
});

it("keeps multiple Flight Search matches as references after a single click", async () => {
  const editor = fixture(
    { mode: "CREATE" },
    { flightNumber: "NZ1", departureDate: "2026-12-12" },
  );
  expect(runtime.requestFormAdvice).not.toHaveBeenCalled();
  runtime.requestFormAdvice.mockResolvedValue(advisory("One source", "Another source"));
  press("Search for flight details");
  await settle();
  expect(editor.render()).toContain("Another source");
  expect(runtime.requestFormAdvice).toHaveBeenCalledTimes(1);
  expect(runtime.requestFormAdvice.mock.calls[0][1]).toMatchObject({
    trigger: "USER_CLICK",
    flightNumber: "NZ1",
    departureDate: "2026-12-12",
  });
  expect(editor.applied).not.toHaveBeenCalled();
  expect(editor.additional).not.toHaveBeenCalled();
});

it("keeps the manual draft and leaves the next check explicit for an unconfirmed analysis", async () => {
  const editor = fixture();
  runtime.requestMeteredFormAdvice.mockResolvedValue({ state: "OUTCOME_UNKNOWN" });
  press("Extract booking details");
  await vi.waitFor(() => expect(editor.render()).toContain("The result is unconfirmed"));
  expect(editor.fields()).toEqual({ title: "My stay", location: "" });
  expect(editor.applied).not.toHaveBeenCalled();
  expect(runtime.requestMeteredFormAdvice).toHaveBeenCalledOnce();
  expect(runtime.requestFormAdvice).not.toHaveBeenCalled();
  const [, original, draft] = runtime.requestMeteredFormAdvice.mock.calls[0];
  editor.editTitle("Manually revised");
  editor.render();
  expect(runtime.actions.has("Extract booking details")).toBe(false);
  runtime.requestMeteredFormAdvice.mockResolvedValueOnce({ state: "UNAVAILABLE" });
  press("Check processing status");
  await vi.waitFor(() => expect(editor.render()).toContain("Suggestions are unavailable"));
  runtime.requestMeteredFormAdvice.mockResolvedValueOnce(ready("Old suggestion"));
  press("Check processing status");
  await vi.waitFor(() => expect(editor.render()).toContain("The form changed"));
  for (const args of runtime.requestMeteredFormAdvice.mock.calls.slice(1)) {
    expect(args[1]).toBe(original);
    expect(args[2]).toBe(draft);
    expect(args[5]).toEqual({ readOnly: true });
  }
  expect(runtime.requestMeteredFormAdvice).toHaveBeenCalledTimes(3);
  expect(editor.applied).not.toHaveBeenCalled();
  expect(editor.fields().title).toBe("Manually revised");
});

it("aborts an old analysis when the editor changes target and lets the new editor analyze", async () => {
  const editor = fixture({ mode: "EDIT", targetItemId: "first", targetRevision: 1 });
  let resolve!: (result: ReturnType<typeof ready>) => void;
  runtime.requestMeteredFormAdvice.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  press("Extract booking details");
  await vi.waitFor(() => expect(runtime.requestMeteredFormAdvice).toHaveBeenCalledOnce());
  const originalSignal: AbortSignal = runtime.requestMeteredFormAdvice.mock.calls[0][3];
  editor.switchTarget({ mode: "EDIT", targetItemId: "second", targetRevision: 1 });
  expect(originalSignal.aborted).toBe(true);
  resolve(ready("Old suggestion"));
  await settle();
  expect(editor.applied).not.toHaveBeenCalled();
  expect(editor.fields()).toEqual({ title: "My stay", location: "" });

  press("Import booking details");
  editor.render();
  expect(runtime.actions.has("Extract booking details")).toBe(false);
  runtime.inputs.get("Booking information")!("New booking material");
  editor.render();
  runtime.requestMeteredFormAdvice.mockResolvedValueOnce(ready("New suggestion"));
  press("Extract booking details");
  await vi.waitFor(() => expect(runtime.requestMeteredFormAdvice).toHaveBeenCalledTimes(2));
  expect(runtime.requestMeteredFormAdvice.mock.calls[1][1]).toMatchObject({
    binding: { mode: "EDIT", targetItemId: "second", targetRevision: 1 },
    materials: [{ kind: "TEXT", text: "New booking material" }],
  });
  await settle();
  expect(editor.applied).toHaveBeenCalledOnce();
});

it("stages a completed suggestion when the user has left dedicated Flight Import", async () => {
  const editor = fixture({ mode: "CREATE" }, undefined, { title: "", location: "" }, true);
  runtime.inputs.get("Booking information")!("Synthetic booking");
  editor.render();
  let complete!: (result: ReturnType<typeof ready>) => void;
  runtime.requestMeteredFormAdvice.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  press("Extract flight details");
  await vi.waitFor(() => expect(runtime.requestMeteredFormAdvice).toHaveBeenCalledOnce());
  editor.showImport(false);
  complete(ready("Recognized fields"));
  await settle();
  expect(editor.applied).not.toHaveBeenCalled();
  expect(editor.showImport(true)).toContain("Recognized fields");
  expect(editor.applied).not.toHaveBeenCalled();
});

it("presents dedicated flight sources before booking text and only reads clipboard after Paste", async () => {
  const editor = fixture({ mode: "CREATE" }, undefined, undefined, true);
  const initial = editor.render();
  const labels = ["Use your booking information", "Camera", "Photos", "Files", "or paste text", "Booking information", "Extract flight details"];
  for (const [index, label] of labels.entries()) {
    expect(initial).toContain(label);
    if (index) expect(initial.indexOf(label)).toBeGreaterThan(initial.indexOf(labels[index - 1]!));
  }
  expect(runtime.clipboardGet).not.toHaveBeenCalled();
  expect(runtime.actions.has("Extract flight details")).toBe(false);
  runtime.clipboardGet.mockResolvedValueOnce("NZ507 AKL to CHC");
  press("Paste");
  await vi.waitFor(() => {
    editor.render();
    expect(runtime.actions.has("Extract flight details")).toBe(true);
  });
  expect(runtime.clipboardGet).toHaveBeenCalledOnce();
  expect(runtime.requestMeteredFormAdvice).not.toHaveBeenCalled();
});

it("publishes into the hosted Sheet and closes it after filling the same draft", async () => {
  runtime.requestMeteredFormAdvice.mockResolvedValue(ready("Hosted stay"));
  const editor = fixture({ mode: "CREATE" }, undefined, { title: "", location: "" }, false, true);

  expect(editor.render()).toContain("Use an image, PDF or pasted booking text.");
  expect(editor.render()).toContain("Extract booking details");
  expect(runtime.actions.has("Close booking sheet")).toBe(false);
  press("Extract booking details");

  await vi.waitFor(() => expect(editor.fields()).toEqual({ title: "Hosted stay", location: "Harbour" }));
  expect(editor.render()).not.toContain("Extract booking details");
  expect(editor.render()).toContain("Undo filled values");
  expect(runtime.requestMeteredFormAdvice).toHaveBeenCalledOnce();
});

it("does not auto-fill the draft if system Back removes the booking route before cleanup", async () => {
  let resolve!: (result: ReturnType<typeof ready>) => void;
  runtime.requestMeteredFormAdvice.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const editor = fixture({ mode: "CREATE" }, undefined, { title: "", location: "" }, false, true);
  press("Extract booking details");
  await vi.waitFor(() => expect(runtime.requestMeteredFormAdvice).toHaveBeenCalledOnce());

  editor.popBookingBeforeUnmount();
  resolve(ready("Late booking result"));
  await settle();

  expect(editor.applied).not.toHaveBeenCalled();
  expect(editor.fields()).toEqual({ title: "", location: "" });
});

it("opens a flight edit import with the shared hosted card and flight-specific labels", () => {
  const editor = fixture({ mode: "EDIT", targetItemId: "flight", targetRevision: 4 }, undefined, undefined, false, true, true);
  const html = editor.render();
  expect(html).toContain("Import flight details");
  expect(html).toContain("Use an image, PDF or pasted booking text.");
  expect(html).toContain("Extract flight details");
  expect(html).not.toContain("Extract booking details");
  expect(runtime.requestMeteredFormAdvice).not.toHaveBeenCalled();
});

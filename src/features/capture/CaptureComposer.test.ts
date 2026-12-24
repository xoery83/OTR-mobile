import { createElement } from "react";
import { createRequire } from "node:module";
import { beforeEach, expect, it, vi } from "vitest";
import { CaptureComposer } from "./CaptureComposer";
import { CaptureConnections } from "./CaptureConnections";
import { CaptureActivityList, captureJobTitle } from "./CaptureActivity";
import { advanceAccountGeneration } from "@/data/auth/accountGeneration";
import { fixture } from "@/data/repositories/__fixtures__/captureBatchAssessment";
import { t, setUiLocale } from "@/ui/locale";
import { uiPalette } from "@/ui/palette";
import type { CaptureDraftSnapshot } from "./captureStaging";
// Native diagnostic controls are outside this UI lifecycle suite.
vi.mock("./CaptureCustodyDevAction", () => ({ CaptureCustodyDevAction: () => null }));
vi.mock("./CaptureVoiceActivity", () => ({
  CaptureVoiceActivity: (props: { label: string; listening: boolean }) => {
    state.nodes.push({ ...props, waveform: true });
    return createElement("span", { "aria-label": props.label });
  },
}));
vi.mock("@/ui/UiGlassSurface", () => ({
  UiGlassSurface: (props: any) => createElement("div", {}, props.children),
}));
vi.mock("@/components/AppIcon", () => ({ AppIcon: () => null }));
const { renderToStaticMarkup } = createRequire(import.meta.url)("react-dom/server");
const state = vi.hoisted(() => ({
  hooks: [] as any[],
  cursor: 0,
  os: "ios",
  isPad: false,
  landscape: false,
  fontScale: 2.143,
  voice: { status: "idle" } as import("./localDictation").DictationState,
  voiceStart: vi.fn(),
  voiceStop: vi.fn(),
  voiceCancel: vi.fn(),
  voiceClose: vi.fn(),
  readSpeechLanguages: vi.fn(),
  changeSpeechLanguage: vi.fn(),

  actionSheet: vi.fn(),
  layoutEffect: undefined as { sessionId: unknown; clean: () => void } | undefined,
  dismissKeyboard: vi.fn(),
  buttons: [] as any[],
  nodes: [] as any[],
  confirm: vi.fn(),
  openURL: vi.fn().mockResolvedValue(undefined),
  openDraft: vi.fn(),
  openClaudeDraft: vi.fn(),
  copyPrompt: vi.fn(),
  scheme: "light" as "light" | "dark",
  keyboardListeners: {} as Record<string, (event?: { endCoordinates: { height: number } }) => void>,
  runEffects: false,
  online: true,
  readCommittedSession: vi.fn(),
  readConnectionStatus: vi.fn(),
  readSavedConnectionStatus: vi.fn(),
  revokeConnection: vi.fn(),
  connectionAppStateListener: undefined as ((state: string) => void) | undefined,
  privatePluginUrl: undefined as string | undefined,
}));
vi.mock("expo-constants", () => ({
  default: { expoConfig: { extra: { get privateChatGptPluginUrl() { return state.privatePluginUrl; } } } },
}));
vi.mock("expo-network", () => ({ useNetworkState: () => ({ isConnected: state.online }) }));
vi.mock("@/data/auth/authRepository", async (original) => ({
  ...(await original<typeof import("@/data/auth/authRepository")>()),
  readCommittedLocalSession: state.readCommittedSession,
}));
vi.mock("@/data/auth/mcpConnectionStatusRepository", () => ({
  readMcpConnectionStatus: state.readConnectionStatus,
  readSavedMcpConnectionStatus: state.readSavedConnectionStatus,
  revokeMcpConnection: state.revokeConnection,
}));
vi.mock("expo", () => ({
  requireOptionalNativeModule: () => ({ openDraft: state.openDraft, openClaudeDraft: state.openClaudeDraft }),
}));
vi.mock("./useImportDictation", () => ({
  useImportDictation: () => ({
    state: state.voice,
    busy: ["starting", "listening", "finishing"].includes(state.voice.status),
    start: state.voiceStart,
    stop: state.voiceStop,
    cancel: state.voiceCancel,
    close: state.voiceClose,
    changeLanguage: state.changeSpeechLanguage,
  }),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: (effect: () => void) => {
    if (state.runEffects) effect();
  },
  useLayoutEffect: (effect: () => () => void, [sessionId]: unknown[]) => {
    if (state.layoutEffect && Object.is(state.layoutEffect.sessionId, sessionId)) return;
    state.layoutEffect?.clean();
    state.layoutEffect = { sessionId, clean: effect() };
  },
  useState: (initial: any) => {
    const index = state.cursor++;
    if (!(index in state.hooks)) state.hooks[index] = initial;
    return [
      state.hooks[index],
      (value: any) => {
        state.hooks[index] =
          typeof value === "function" ? value(state.hooks[index]) : value;
      },
    ];
  },
}));
vi.mock("react-native", () => {
  const primitive = (props: any) => {
    state.nodes.push(props);
    return createElement("div", {}, props.children);
  };
  return {
    AppState: {
      currentState: "active",
      addEventListener: (_event: string, listener: (state: string) => void) => {
        state.connectionAppStateListener = listener;
        return { remove: vi.fn() };
      },
    },
    View: primitive,
    Text: primitive,
    Pressable: (props: any) => {
      state.buttons.push({ ...props, label: props.accessibilityLabel });
      state.nodes.push(props);
      return createElement("button", {}, props.children);
    },
    ActionSheetIOS: { showActionSheetWithOptions: state.actionSheet, dismissActionSheet: vi.fn() },
    ScrollView: primitive,
    Image: primitive,
    findNodeHandle: () => 273,
    Modal: primitive,
    KeyboardAvoidingView: primitive,
    Keyboard: {
      dismiss: state.dismissKeyboard,
      addListener: (name: string, callback: (event?: { endCoordinates: { height: number } }) => void) => {
        state.keyboardListeners[name] = callback;
        return { remove: vi.fn() };
      },
    },
    Platform: {
      get isPad() { return state.isPad; },
      get OS() {
        return state.os;
      },
    },
    Alert: { alert: state.confirm },
    Linking: { openURL: state.openURL },
    Clipboard: { setString: state.copyPrompt },
    StyleSheet: {
      create: (v: any) => v,
      hairlineWidth: 1,
      absoluteFill: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0 },
    },
    useWindowDimensions: () => state.landscape
      ? { height: 402, width: 874, fontScale: state.fontScale }
      : { height: 874, width: 402, fontScale: state.fontScale },
  };
});
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: (props: any) => {
    state.nodes.push(props);
    return createElement("div", {}, props.children);
  },
  useSafeAreaInsets: () => ({ top: 62, bottom: 34 }),
}));
vi.mock("@/ui/theme", () => ({
  useThemedStyles: (create: any) => create(uiPalette(state.scheme)),
  useUiTheme: () => uiPalette(state.scheme),
}));
vi.mock("@/ui/useUiLocale", () => ({ useUiLocale: () => "en" }));
vi.mock("@/native/localDictation", () => ({
  readSpeechLanguages: state.readSpeechLanguages,
}));

vi.mock("@/ui/controls", () => ({
  UiText: (props: any) => {
    state.nodes.push(props);
    return createElement("span", {}, props.children);
  },
  UiSection: (props: any) => createElement("section", {}, props.children),
  UiButton: (props: any) => {
    state.buttons.push(props);
    return createElement("button", {}, props.label);
  },
}));
vi.mock("@/ui/forms", () => ({
  UiChoiceChip: (props: any) => {
    state.buttons.push(props);
    return createElement("button", {}, props.label);
  },
  UiTextInput: (props: any) => {
    state.nodes.push(props);
    return createElement("input");
  },
}));
vi.mock("@/components/OverlayDismissAction", () => ({
  OverlayDismissAction: (props: any) => {
    state.buttons.push(props);
    return createElement("button", {}, props.label);
  },
}));
const empty: CaptureDraftSnapshot = {
  items: [],
  editorText: "",
  selecting: false,
  error: null,
};
function render(
  snapshot = empty,
  count = 0,
  input: Record<string, any> | (() => void) = {},
) {
  const extra = typeof input === "function" ? { onQaSample: input } : input;
  state.cursor = 0;
  state.buttons = [];
  state.nodes = [];
  const props = {
    snapshot,
    count,
    duplicate: false,
    onClose: vi.fn(),
    onFiles: vi.fn(),
    onPhotos: vi.fn(),
    onCamera: vi.fn(),
    onRemove: vi.fn(),
    onText: vi.fn(),
    onClear: vi.fn(),
    onSubmit: vi.fn(),
    onActivity: vi.fn(),
    ...extra,
  };
  const html = renderToStaticMarkup(createElement(CaptureComposer, props));
  return { props, html };
}
beforeEach(() => {
  state.layoutEffect?.clean();
  state.layoutEffect = undefined;
  state.hooks = [];
  state.os = "ios";
  state.isPad = false;
  state.landscape = false;
  state.fontScale = 2.143;
  state.voice = { status: "idle" };
  for (const fn of [
    state.voiceStart,
    state.voiceStop,
    state.voiceCancel,
    state.voiceClose,
  ])
    fn.mockReset();
  state.cursor = 0;
  state.actionSheet.mockReset();
  state.dismissKeyboard.mockReset();
  state.confirm.mockReset();
  state.openURL.mockReset().mockResolvedValue(undefined);
  state.openDraft.mockReset().mockResolvedValue(false);
  state.openClaudeDraft.mockReset().mockResolvedValue(false);
  state.copyPrompt.mockReset();
  setUiLocale("en");
  state.scheme = "light";
  state.runEffects = false;
  state.online = true;
  state.readCommittedSession.mockReset().mockResolvedValue(null);
  state.readConnectionStatus.mockReset();
  state.revokeConnection.mockReset();
  state.readSavedConnectionStatus.mockReset().mockResolvedValue(undefined);
  state.connectionAppStateListener = undefined;
  state.readSpeechLanguages.mockResolvedValue([]);
  state.changeSpeechLanguage.mockReset().mockResolvedValue(true);

});
const button = (key: Parameters<typeof t>[0]) =>
  state.buttons.find((b) => b.label === t(key));
const provider = (name: string) => state.buttons.find((row) => row.label === name);
it("empty composer offers real intake sources and a persistent disabled send in both locales and themes", () => {
  for (const locale of ["en", "zh-Hans"] as const)
    for (const scheme of ["light", "dark"] as const) {
      setUiLocale(locale);
      state.scheme = scheme;
      const { props, html } = render();
      expect(state.nodes.some((n) => n.horizontal)).toBe(false);
      expect(html).toContain(t("capture.composer.unassigned"));
      expect(button("capture.composer.submit").disabled).toBe(true);
      button("capture.composer.camera").onPress();
      button("capture.composer.photos").onPress();
      button("capture.composer.files").onPress();
      expect(props.onCamera).toHaveBeenCalledOnce();
      expect(props.onPhotos).toHaveBeenCalledOnce();
      expect(props.onFiles).toHaveBeenCalledOnce();
      expect(state.nodes.find((n) => n.multiline).style[1].maxHeight).toBeLessThan(400);
    }
});
it("attachment popover picks the requested source without a system alert or submission", () => {
  render();
  button("capture.composer.addAttachments").onPress();
  expect(state.dismissKeyboard).toHaveBeenCalledOnce();
  const { props } = render();
  const file = state.buttons.find(
    (b) => b.children?.[1]?.props?.children === t("capture.composer.files"),
  );
  file.onPress();
  expect(props.onFiles).toHaveBeenCalledOnce();
  expect(state.actionSheet).not.toHaveBeenCalled();
  expect(state.confirm).not.toHaveBeenCalled();
  expect(props.onSubmit).not.toHaveBeenCalled();
});
it("outside dismissal preserves rather than clears the unsent draft", () => {
  const { props } = render({ ...empty, editorText: "keep this" });
  state.buttons.find((b) => b.style?.position === "absolute").onPress();
  expect(props.onClose).toHaveBeenCalledOnce();
  expect(props.onClear).not.toHaveBeenCalled();
});
it("offers direct Submit for editor text and keeps Clear All confirmation", () => {
  const { props } = render({ ...empty, editorText: "Keep this note" }, 1);
  expect(state.buttons.some(control => control.label === "Add text")).toBe(false);
  button("capture.composer.submit").onPress();
  expect(props.onSubmit).toHaveBeenCalledOnce();
  button("capture.composer.clear").onPress();
  expect(props.onClear).not.toHaveBeenCalled();
  const actions = state.confirm.mock.calls.at(-1)![2];
  expect(actions[0].style).toBe("cancel");
  actions[1].onPress();
  expect(props.onClear).toHaveBeenCalledOnce();
  expect(props.onClose).not.toHaveBeenCalled();
});
it("blocks an over-limit or unavailable V3 roster without discarding selections", () => {
  const items = Array.from({ length: 6 }, (_, i) => ({
    source: "files" as const,
    stagingId: i + 1,
    name: `plan-${i}.pdf`,
    temporaryUri: "file:///retained",
    typeHint: "application/pdf",
    availability: "unverified" as const,
  }));
  let rendered = render({ ...empty, items }, 6, { maxAttachments: 5 });
  expect(button("capture.composer.submit").disabled).toBe(true);
  expect(rendered.html).toContain(t("capture.composer.limit", { count: 5 }));
  expect(rendered.props.onRemove).not.toHaveBeenCalled();
  rendered = render(
    {
      ...empty,
      items: [{ ...items[0], temporaryUri: null, availability: "unavailable" }],
    },
    1,
    { maxAttachments: 5 },
  );
  expect(button("capture.composer.submit").disabled).toBe(true);
  expect(rendered.html).toContain(t("capture.unavailable"));
});
it("shows a preview failure only while the affected original is staged", async () => {
  const original = {
    source: "files" as const,
    stagingId: 1,
    name: "existing.pdf",
    temporaryUri: "file:///existing.pdf",
    typeHint: "application/pdf",
    availability: "unverified" as const,
  };
  const invalid = { ...original, stagingId: 2, name: "corrupt.pdf" };
  const onPreview = vi.fn().mockRejectedValue(new Error("unavailable"));
  const unavailable = t("capture.unavailable");

  render({ ...empty, items: [original, invalid] }, 2, { onPreview });
  state.nodes.find((node) =>
    node.accessibilityLabel === t("capture.composer.preview", { name: invalid.name }),
  ).onPress();
  await vi.waitFor(() => {
    const { html } = render({ ...empty, items: [original, invalid] }, 2, { onPreview });
    expect(html).toContain(unavailable);
  });
  expect(onPreview).toHaveBeenCalledExactlyOnceWith(invalid.stagingId);

  const remainingInvalid = render({ ...empty, items: [invalid] }, 1, { onPreview });
  expect(remainingInvalid.html).toContain(unavailable);

  const restoredDraft = render({ ...empty, items: [original] }, 1, { onPreview });
  expect(restoredDraft.html).not.toContain(unavailable);
  expect(restoredDraft.html).toContain(original.name);
  expect(restoredDraft.props.onSubmit).not.toHaveBeenCalled();
});
it("native paste retains text exactly; explicit submit supports mixed batch intake", () => {
  const { props, html } = render({ ...empty, editorText: "Original note" }, 1);
  const input = state.nodes.find((n) => n.multiline);
  const pasted = "Day 1\n東京\nDay 2\nKyoto";
  input.onChangeText(pasted);
  expect(props.onText).toHaveBeenCalledWith(pasted);
  expect(props.onSubmit).not.toHaveBeenCalled();
  expect(button("capture.composer.submit").disabled).toBe(false);
  button("capture.composer.submit").onPress();
  expect(props.onSubmit).toHaveBeenCalledOnce();
  expect(html).not.toContain(t("capture.composer.textSubmitUnavailable"));
  expect(input.style[1].maxHeight).toBeLessThan(400);
  expect(input.style[1].height).toBe(44);
  input.onContentSizeChange({ nativeEvent: { contentSize: { height: 130 } } });
  render({ ...empty, editorText: pasted }, 1);
  expect(state.nodes.find((n) => n.multiline).style[1].height).toBe(130);
});
it("all attachments remain in one horizontal tray and removal only targets the selected item", () => {
  const items = Array.from({ length: 9 }, (_, i) => ({
    source: "files" as const,
    temporaryUri: `file://original${i}`,
    name: `original${i}.pdf`,
    typeHint: "application/pdf",
    stagingId: i,
    availability: "unverified" as const,
  }));
  const { props, html } = render({ ...empty, items }, 9);
  expect(state.nodes.filter((n) => n.horizontal)).toHaveLength(1);
  for (const item of items) expect(html).toContain(item.name);
  expect(html).not.toContain(t("capture.composer.emailInstruction"));
  state.buttons
    .find((b) => b.label === t("capture.remove", { name: items[7].name }))
    .onPress();
  expect(props.onRemove).toHaveBeenCalledExactlyOnceWith(7);
  expect(button("capture.composer.submit").disabled).toBe(false);
  expect(props.onClear).not.toHaveBeenCalled();
  expect(props.onClose).not.toHaveBeenCalled();
});
it("uses one row per provider and preserves the draft when returning", async () => {
  const snapshot = { ...empty, editorText: "Keep this note" };
  state.readCommittedSession.mockResolvedValue({ identity: { userId: "qa", displayName: "QA" } });
  state.readSavedConnectionStatus.mockResolvedValue({ accountId: "synthetic-account", providers: { chatgpt: "UNAVAILABLE", claude: "CONNECTED" } });
  const { props } = render(snapshot, 1, { hosted: true });
  state.nodes.find(node => node.action?.icon === "sparkles").action.onPress();
  state.runEffects = true;
  render(snapshot, 1, { hosted: true });
  state.runEffects = false;
  await vi.waitFor(() => {
    const child = render(snapshot, 1, { hosted: true });
    expect(provider("Claude").disabled).toBe(false);
    expect(child.html).toContain(t("capture.connections.status.CONNECTED"));
  });
  expect(state.buttons.filter(row => ["ChatGPT", "Claude", "Gemini", "Muse"].includes(row.label)).map(row => row.label))
    .toEqual(["ChatGPT", "Claude", "Gemini", "Muse"]);
  for (const name of ["ChatGPT", "Gemini", "Muse"]) expect(provider(name).disabled).toBe(true);
  provider("Claude").onPress();
  expect(state.openURL).toHaveBeenCalledExactlyOnceWith(`claude://claude.ai/new?q=${encodeURIComponent(t("capture.connections.tripXoDraft"))}`);
  expect(state.copyPrompt).not.toHaveBeenCalled();
  expect(button("capture.composer.submit")).toBeUndefined();
  const panel = state.nodes.find(node => node.title === t("capture.composer.aiTitle"));
  expect(panel.footer).toBeTruthy();
  expect(provider(t("capture.connections.accessInfo"))).toBeDefined();
  panel.onBack();
  render(snapshot, 1, { hosted: true });
  expect(state.nodes.find((n) => n.multiline).value).toBe("Keep this note");
  expect(props.onClear).not.toHaveBeenCalled();
  expect(props.onClose).not.toHaveBeenCalled();
});
it("selecting prevents editing or duplicate submission while keeping feedback visible", () => {
  const { html } = render({ ...empty, selecting: true }, 1);
  expect(state.nodes.find((n) => n.multiline).readOnly).toBe(true);
  expect(button("capture.composer.addAttachments").disabled).toBe(true);
  expect(button("capture.composer.submit").disabled).toBe(true);
  expect(html).toContain(t("capture.selecting"));
});

it("normal owning Activity stays in the existing Composer with Refresh, Job, return and Close actions in both themes", async () => {
  const f = fixture();
  const request = await f.submit();
  const job = await f.submissions.reopen(request.jobId);
  const onOpenJob = vi.fn(),
    onReturn = vi.fn();
  for (const scheme of ["light", "dark"] as const) {
    state.scheme = scheme;
    state.buttons = [];
    state.nodes = [];
    state.cursor = 0;
    const props = {
      snapshot: empty,
      count: 0,
      duplicate: false,
      onClose: vi.fn(),
      onFiles: vi.fn(),
      onPhotos: vi.fn(),
      onRemove: vi.fn(),
      onText: vi.fn(),
        onClear: vi.fn(),
      onSubmit: vi.fn(),
      onActivity: vi.fn(),
      title: t("capture.progress.activeImports"),
      content: createElement(CaptureActivityList, {
        jobs: [job],
        expectedAccountId: await f.getAccount(),
        loading: false,
        error: false,
        hasMore: false,
        onRefresh: vi.fn(),
        onMore: vi.fn(),
        onOpenJob,
        onReturn,
        onHide: vi.fn(),
      }),
    };
    const html = renderToStaticMarkup(createElement(CaptureComposer, props));
    expect(html).toContain(t("capture.activityRefresh"));
    expect(html).toContain(t("capture.activityReturn"));
    expect(html).not.toContain(captureJobTitle(job));
    expect(html).toContain(
      t("capture.jobView", {
        summary: t("capture.progress.batchTitle", { count: job.counts.selected }),
      }),
    );
    expect(state.nodes.filter((node) => node.visible === true)).toHaveLength(1);
    expect(
      state.buttons.some((button) => button.label === t("capture.composer.submit")),
    ).toBe(false);
    state.buttons
      .find(
        (button) =>
          button.label ===
          t("capture.jobView", {
            summary: t("capture.progress.batchTitle", { count: job.counts.selected }),
          }),
      )
      .onPress();
    expect(onOpenJob).toHaveBeenLastCalledWith(request.jobId);
    state.buttons
      .find((button) => button.label === t("capture.activityReturn"))
      .onPress();
    expect(onReturn).toHaveBeenCalled();
    expect(state.buttons.some((button) => button.label === t("common.close"))).toBe(true);
  }
});

it("long Tray copy stays compact while its complete identity and remove target remain accessible", () => {
  const name = "東京の旅程と旅行の確認資料·".repeat(25) + ".pdf";
  const item = {
    source: "files" as const,
    temporaryUri: "file://selected",
    name,
    typeHint: "application/pdf",
    stagingId: 81,
    availability: "unverified" as const,
  };
  const { props } = render({ ...empty, items: [item] }, 1);
  const title = state.nodes.find((node) => node.accessibilityLabel === name);
  expect(title.children).toBe(name);
  expect(title.numberOfLines).toBe(3);
  expect(state.nodes.some((node) => node.horizontal)).toBe(true);
  state.buttons
    .find((button) => button.label === t("capture.remove", { name }))
    .onPress();
  expect(props.onRemove).toHaveBeenCalledWith(81);
  expect(props.onSubmit).not.toHaveBeenCalled();
});
it("an added multiline text card keeps its complete draft content without growing the Tray indefinitely", () => {
  const text = "First line\nSecond line\nThird line\nFourth line";
  const item = { source: "magic_input" as const, text, stagingId: 12 };
  render({ ...empty, items: [item] }, 1);
  expect(state.nodes.find((node) => node.accessibilityLabel === text).children).toBe(
    text,
  );
  expect(state.nodes.find((node) => node.accessibilityLabel === text).numberOfLines).toBe(
    3,
  );
  expect(
    state.buttons.find((button) => button.label === t("capture.composer.submit"))
      .disabled,
  ).toBe(false);
});

it("clears only the editable text in one action and does not clear existing materials", () => {
  const items = [{ source: "magic_input" as const, text: "Already added", stagingId: 1 }];
  const { props } = render({ ...empty, editorText: "Replace this", items }, 1);
  expect(button("capture.composer.clearText").disabled).toBe(false);
  expect(button("capture.composer.clearText").style[1]).toMatchObject({ position: "absolute", end: 0 });
  expect(state.nodes.find(node => node.multiline).style[1].paddingEnd).toBeGreaterThan(44);
  button("capture.composer.clearText").onPress();
  expect(props.onText).toHaveBeenCalledExactlyOnceWith("");
  expect(props.onClear).not.toHaveBeenCalled();
  expect(props.onRemove).not.toHaveBeenCalled();
  expect(state.confirm).not.toHaveBeenCalled();
  state.voice = { status: "listening" };
  render({ ...empty, editorText: "Still recording", items }, 1);
  expect(button("capture.composer.clearText").disabled).toBe(true);
  render({ ...empty, items }, 1);
  expect(button("capture.composer.clearText")).toBeUndefined();
});

it("focus reserves room for long text and hides guidance, then restores normal intake controls", () => {
  const draft = { ...empty, editorText: "Long travel note", items: [] };
  render(draft);
  const initial = state.nodes.find((n) => n.multiline);
  initial.onFocus();
  initial.onContentSizeChange({ nativeEvent: { contentSize: { height: 440 } } });
  const focused = render(draft);
  const grown = state.nodes.find((n) => n.multiline);
  expect(grown.style[1].height).toBeGreaterThan(initial.style[1].maxHeight);
  expect(focused.html).not.toContain(t("capture.composer.emailInstruction"));
  expect(button("capture.composer.clearText")).toBeDefined();
  grown.onBlur();
  expect(render(draft).html).toContain(t("capture.composer.camera"));
});

it("voice input starts from the exact draft and active recording locks conflicting actions", () => {
  render({ ...empty, editorText: "Existing note" }, 1);
  button("capture.voice.start").onPress();
  expect(state.voiceStart).toHaveBeenCalledWith("Existing note", "en", 273);
  state.voice = { status: "listening" };
  const { props, html } = render(
    { ...empty, editorText: "Existing note spoken words" },
    1,
  );
  expect(state.nodes.some((n) => n.waveform && n.listening && n.label === t("capture.voice.listening"))).toBe(true);
  expect(state.nodes.some((n) => n.children === t("capture.voice.listening"))).toBe(false);
  expect(state.nodes.find((n) => n.multiline).readOnly).toBe(true);
  expect(button("capture.composer.addAttachments").disabled).toBe(true);
  expect(button("capture.composer.submit").disabled).toBe(true);
  button("capture.voice.stop").onPress();
  expect(state.voiceStop).toHaveBeenCalledOnce();
  button("capture.voice.cancel").onPress();
  expect(state.voiceCancel).toHaveBeenCalledOnce();
  button("common.close").onPress();
  expect(state.voiceClose).toHaveBeenCalledOnce();
  expect(props.onClose).toHaveBeenCalledOnce();
});

it("clipboard intake stays visible as an image and can explicitly submit its own provenance", () => {
  const pasted = {
    source: "clipboard" as const,
    stagingId: 1,
    token: "one",
    temporaryUri: "file:///tmp/one.png",
    name: null,
    typeHint: "image/png",
    size: 4,
    availability: "unverified" as const,
  };
  render({ ...empty, items: [pasted] }, 1);
  expect(button("capture.composer.submit").disabled).toBe(false);
  expect(state.nodes.some((node) => node.source?.uri === pasted.temporaryUri)).toBe(true);
});

it("reopens retained batches from the existing attachment menu without submitting again", () => {
  render();
  button("capture.composer.addAttachments").onPress();
  const { props, html } = render();
  expect(html).toContain(t("capture.activity"));
  const activity = state.buttons.find(
    (b) =>
      Array.isArray(b.children) &&
      b.children[1]?.props?.children === t("capture.activity"),
  );
  expect(activity).toBeDefined();
  activity.onPress();
  expect(props.onActivity).toHaveBeenCalledOnce();
  expect(props.onSubmit).not.toHaveBeenCalled();
  expect(render().html).not.toContain(t("capture.activity"));
});

it("DEV sample only fills the editor and never submits, remains absent in release and disabled while locked", () => {
  const fill = vi.fn();
  try {
    vi.stubGlobal("__DEV__", true);
    const f = render(empty, 0, fill);
    state.buttons.find((b) => b.label === t("capture.composer.qaSample")).onPress();
    expect(fill).toHaveBeenCalledOnce();
    expect(f.props.onSubmit).not.toHaveBeenCalled();
    render({ ...empty, selecting: true }, 0, fill);
    const locked = state.buttons.find((b) => b.label === t("capture.composer.qaSample"));
    expect(locked.disabled).toBe(true);
    locked.onPress();
    expect(fill).toHaveBeenCalledOnce();
    vi.stubGlobal("__DEV__", false);
    render(empty, 0, fill);
    expect(state.buttons.some((b) => b.label === t("capture.composer.qaSample"))).toBe(
      false,
    );
  } finally {
    vi.unstubAllGlobals();
  }
});
it("uses three large source buttons, keeps the AI shortcut in the header and hides the two old links", () => {
  const { html } = render(empty, 0, { hosted: true });
  for (const key of ["capture.composer.camera", "capture.composer.photos", "capture.composer.files"] as const) {
    expect(button(key).size).toBe("large");
  }
  expect(state.nodes.find(node => node.action?.icon === "sparkles").action.label).toBe(t("capture.composer.aiTitle"));
  expect(html).not.toContain(t("capture.composer.emailInstruction"));
  expect(html).not.toContain(t("capture.composer.aiInstruction"));
  const editor = state.nodes.find((n) => n.multiline);
  expect(editor.style[0].backgroundColor).toBe(uiPalette("light").transparent);
});
it("Trip context lists only Trips while preserving the normal target action and draft", async () => {
  state.runEffects = true;
  const target = vi.fn(async () => true);
  const extra = {
    readTripTargets: async () => [{ id: "one", name: "QA Trip" }],
    onTripTarget: target,
  };
  render(empty, 0, extra);
  button("capture.composer.contextTitle").onPress();
  render(empty, 0, extra);
  for (let i = 0; i < 12; i++) await Promise.resolve();
  const view = render(empty, 0, extra);
  expect(view.html).toContain("QA Trip");
  expect(button("capture.composer.unassigned")).toBeUndefined();
  expect(button("common.back")).toBeUndefined();
  const trip = state.buttons.find((entry) => entry.label === "QA Trip");
  expect(trip).toBeDefined();
  trip.onPress();
  for (let i = 0; i < 12; i++) await Promise.resolve();
  expect(target).toHaveBeenCalledWith(
    { id: "one", name: "QA Trip" },
    expect.any(Function),
  );
});

it("keeps Personal Inbox and Trip Documents as separate Import menu destinations", () => {
  const onDocuments = vi.fn();
  render(empty, 0, { onDocuments, tripName: "QA Trip" });
  button("capture.composer.addAttachments").onPress();
  render(empty, 0, { onDocuments, tripName: "QA Trip" });
  const row = (key: "importDocuments.inbox" | "importDocuments.trip") =>
    state.buttons.find((b) => b.children?.[1]?.props?.children === t(key));
  row("importDocuments.inbox").onPress();
  expect(onDocuments).toHaveBeenLastCalledWith("PERSONAL_INBOX");
  render(empty, 0, { onDocuments, tripName: "QA Trip" });
  button("capture.composer.addAttachments").onPress();
  render(empty, 0, { onDocuments, tripName: "QA Trip" });
  row("importDocuments.trip").onPress();
  expect(onDocuments).toHaveBeenLastCalledWith("TRIP");
});

it("leased Files images keep a named card without passing an opaque lease to Image", () => {
  const item = {
    source: "files" as const,
    temporaryUri: "otr-capture-file://test-token",
    name: "sample.png",
    typeHint: "image/png",
    stagingId: 91,
    availability: "unverified" as const,
  };
  render({ ...empty, items: [item] }, 1);
  expect(state.nodes.some((n) => n.source?.uri === item.temporaryUri)).toBe(false);
  expect(
    state.nodes.some(
      (n) => n.accessibilityLabel === item.name && n.children === item.name,
    ),
  ).toBe(true);
});
it("keyboard reduces editor height with attachments and restores it without changing text", () => {
  state.runEffects = true;
  const draft = {
    ...empty,
    editorText: "one\ntwo\nthree\nfour",
    items: [
      {
        source: "files" as const,
        temporaryUri: "file://sample.pdf",
        name: "sample.pdf",
        typeHint: "application/pdf",
        stagingId: 92,
        availability: "unverified" as const,
      },
    ],
  };
  render(draft, 2);
  const expanded = state.nodes.find((n) => n.multiline).style[1].maxHeight;
  state.keyboardListeners.keyboardDidShow({ endCoordinates: { height: 360 } });
  render(draft, 2);
  expect(state.nodes.find((n) => n.multiline).style[1].maxHeight).toBeLessThan(expanded);
  expect(state.nodes.find((n) => n.multiline).value).toBe(draft.editorText);
  state.keyboardListeners.keyboardDidHide();
  render(draft, 2);
  expect(state.nodes.find((n) => n.multiline).style[1].maxHeight).toBe(expanded);
});

it("photo cards show the image without a visible filename and retain named removal", () => {
  const item = {
    source: "photos" as const,
    temporaryUri: "file://sample.png",
    name: "sample.png",
    typeHint: "image/png",
    stagingId: 93,
    availability: "unverified" as const,
  };
  const { props } = render({ ...empty, items: [item] }, 1);
  expect(
    state.nodes.some(
      (n) => n.source?.uri === item.temporaryUri && n.accessibilityLabel === item.name,
    ),
  ).toBe(true);
  expect(state.nodes.some((n) => n.children === item.name)).toBe(false);
  expect(state.nodes.some((n) => n.style?.aspectRatio === 1)).toBe(true);
  state.buttons
    .find((b) => b.label === t("capture.remove", { name: item.name }))
    .onPress();
  expect(props.onRemove).toHaveBeenCalledWith(93);
  expect(props.onSubmit).not.toHaveBeenCalled();
});

it("Files image uses its local preview while retaining the opaque source lease", () => {
  const item = {
    source: "files" as const,
    temporaryUri: "otr-capture-file://original",
    previewUri: "data:image/jpeg;base64,AQID",
    name: "QA.png",
    typeHint: "image/png",
    stagingId: 94,
    availability: "unverified" as const,
  };
  render({ ...empty, items: [item] }, 1);
  expect(state.nodes.some((n) => n.source?.uri === item.previewUri)).toBe(true);
  expect(state.nodes.some((n) => n.source?.uri === item.temporaryUri)).toBe(false);
  expect(state.nodes.some((n) => n.children === item.name)).toBe(false);
});

vi.mock("@/components/SheetRoutePanel", () => ({
  SheetRoutePanel: (props: any) => {
    state.nodes.push(props);
    return createElement("div", {}, props.children, props.footer);
  },
}));

it("places the active Import progress action in the existing hosted toolbar", () => {
  const continueUpload = vi.fn();
  render(empty, 0, {
    hosted: true,
    content: "Import progress",
    progressAction: { label: "Continue upload", onPress: continueUpload },
  });
  const panel = state.nodes.find((node) => node.action?.icon === "arrow.clockwise");
  expect(panel?.action).toMatchObject({ label: "Continue upload" });
  panel?.action.onPress();
  expect(continueUpload).toHaveBeenCalledOnce();
});

it("applies the page background to the entire hosted Import Details viewport", () => {
  render(empty, 0, { hosted: true, fixedHeight: true, content: "Import details" });
  const details = state.nodes.find((node) => node.ownsScroll);
  expect(details?.bodyStyle?.backgroundColor).toBe(uiPalette("light").background);

  state.scheme = "dark";
  render(empty, 0, { hosted: true, fixedHeight: true, content: "Import details" });
  expect(state.nodes.find((node) => node.ownsScroll)?.bodyStyle?.backgroundColor)
    .toBe(uiPalette("dark").background);

  render(empty, 0, { hosted: true, content: "Import progress" });
  expect(state.nodes.find((node) => node.ownsScroll)?.bodyStyle).toBeUndefined();
});

it("fits the hosted composer at a large text size without changing the legacy editor", () => {
  render(empty, 0, { hosted: true });
  expect(state.nodes.find((node) => node.multiline).style[1].height).toBeGreaterThan(44);
  render(empty, 0);
  expect(state.nodes.find((node) => node.multiline).style[1].height).toBe(44);
});

it("makes language switching available only in the owning live dictation session", async () => {
  const host = { hosted: true };
  render(empty, 0, host);
  expect(button("capture.voice.language")).toBeUndefined();
  state.voice = { status: "listening", sessionId: "live", language: { id: "en-US", label: "English (US)" } };
  state.readSpeechLanguages.mockResolvedValue([{ id: "zh-CN", label: "Chinese (China)" }]);
  const first = render(empty, 0, host);
  expect(button("capture.voice.language").accessibilityValue.text).toBe("English (US)");
  button("capture.voice.language").onPress();
  await Promise.resolve();
  const [options, choose] = state.actionSheet.mock.calls.at(-1)!;
  expect(options.options).toContain("Chinese (China)");
  choose(0);
  expect(state.changeSpeechLanguage).toHaveBeenCalledExactlyOnceWith("live", "zh-CN");
  expect(state.voiceStart).not.toHaveBeenCalled();
  expect(first.props.onSubmit).not.toHaveBeenCalled();

  state.voice = { status: "finishing" };
  render(empty, 0, host);
  expect(button("capture.voice.language")).toBeUndefined();
  choose(0);
  expect(state.changeSpeechLanguage).toHaveBeenCalledTimes(1);
});

it("discards speech language choices whose dictation session has ended", async () => {
  state.voice = { status: "listening", sessionId: "first", language: { id: "en-US", label: "English (US)" } };
  let loadChoices!: (choices: { id: string; label: string }[]) => void;
  state.readSpeechLanguages.mockReturnValueOnce(new Promise(resolve => { loadChoices = resolve; }));
  render(empty, 0, { hosted: true });
  button("capture.voice.language").onPress();
  expect(state.readSpeechLanguages).toHaveBeenCalled();

  state.voice = { status: "finishing" };
  render(empty, 0, { hosted: true });
  loadChoices([{ id: "zh-CN", label: "Chinese (China)" }]);
  await Promise.resolve();
  expect(state.actionSheet).not.toHaveBeenCalled();
  expect(state.changeSpeechLanguage).not.toHaveBeenCalled();
});

it("lets iOS keep the caret reachable and reserves composer touches for selection", () => {
  state.fontScale = 1;
  render({ ...empty, editorText: "First line\nLast character" }, 1, { hosted: true, onBack: vi.fn() });
  const editor = state.nodes.find(node => node.multiline);
  expect(editor.scrollEnabled).toBe(true);
  expect(state.nodes.find(node => node.preferNativeScroll).protectContentTouches).toBe(true);
  editor.onFocus();
  render({ ...empty, editorText: "First line\nLast character" }, 1, { hosted: true, onBack: vi.fn() });
  expect(state.nodes.find(node => node.preferNativeScroll).protectContentTouches).toBe(true);
});

it("only adjusts the hosted editor scroll inset in iPhone landscape", () => {
  render(empty, 0, { hosted: true });
  expect(state.nodes.some(node => node.keyboardInsets === true)).toBe(false);
  state.landscape = true;
  render(empty, 0, { hosted: true });
  expect(state.nodes.some(node => node.keyboardInsets === true)).toBe(true);
  state.isPad = true;
  render(empty, 0, { hosted: true });
  expect(state.nodes.some(node => node.keyboardInsets === true)).toBe(false);
});

it("puts every hosted attachment source in the composer scroll body", () => {
  const input = { hosted: true, tripName: "QA Trip", onDocuments: vi.fn() };
  const before = render(empty, 0, input);
  expect(before.html).not.toContain(t("capture.activity"));
  button("capture.composer.addAttachments").onPress();
  const { html, props } = render(empty, 0, input);
  expect(button("capture.composer.addAttachments").accessibilityState.expanded).toBe(true);
  for (const key of [
    "capture.composer.camera", "capture.composer.photos", "capture.composer.files",
    "capture.activity", "importDocuments.inbox", "importDocuments.trip",
  ] as const) {
    expect(html).toContain(t(key));
  }
  expect(state.nodes.find(node => node.title === t("capture.composer.title")).overlay).toBeUndefined();
  state.buttons.find(row => row.children?.[1]?.props?.children === t("capture.composer.photos")).onPress();
  expect(props.onPhotos).toHaveBeenCalledOnce();
  expect(props.onSubmit).not.toHaveBeenCalled();
  render(empty, 0, input);
  expect(button("capture.composer.addAttachments").accessibilityState.expanded).toBe(false);
});

it("keeps the hosted portrait editor ahead of the count that appears on first input", () => {
  state.fontScale = 1;
  render({ ...empty, editorText: "note" }, 1, { hosted: true });
  expect(state.nodes.some(node => node.preferNativeScroll === true)).toBe(true);
  const editor = state.nodes.findIndex(node => node.multiline);
  const count = state.nodes.findIndex(node => node.children === t("capture.countOne", { count: 1 }));
  expect(editor).toBeGreaterThanOrEqual(0);
  expect(count).toBeGreaterThan(editor);
});

it("reuses prior connection evidence without querying on open, foreground, or network change", async () => {
  const renderConnections = () => {
    state.cursor = 0;
    state.buttons = [];
    return renderToStaticMarkup(createElement(CaptureConnections, { page: "ai" }));
  };
  state.readCommittedSession.mockResolvedValue({
    identity: { userId: "synthetic-account", displayName: "QA", email: "qa@example.invalid" },
  });
  state.readSavedConnectionStatus.mockResolvedValue({ accountId: "synthetic-account", providers: { chatgpt: "CONNECTED", claude: "REVOKED" } });
  state.runEffects = true;
  renderConnections();
  state.runEffects = false;
  await vi.waitFor(() => {
    expect(renderConnections()).toContain(t("capture.connections.status.CONNECTED"));
    expect(provider("ChatGPT").accessibilityValue.text).toBe(t("capture.connections.status.LAST_CONNECTED"));
  });
  state.connectionAppStateListener?.("background");
  state.connectionAppStateListener?.("active");
  state.online = false;
  expect(renderConnections()).toContain(t("capture.connections.status.CONNECTED"));
  state.online = true;
  expect(renderConnections()).toContain(t("capture.connections.status.CONNECTED"));
  expect(state.readConnectionStatus).not.toHaveBeenCalled();

  expect(renderConnections()).not.toContain(t("capture.connections.disconnectNotice"));
  expect(renderConnections()).not.toContain(t("capture.connections.disconnectNoticeWithRevoke"));
  provider(t("capture.connections.accessInfo")).onPress();
  expect(state.confirm).toHaveBeenLastCalledWith(
    t("capture.connections.accessInfo"),
    t("capture.connections.disconnectNotice"),
    [{ text: t("common.close") }],
  );
  expect(renderConnections()).not.toContain(t("capture.connections.currentAccount", { account: "QA" }));
  expect(renderConnections()).not.toContain(t("capture.connections.refresh"));
  expect(renderConnections()).not.toContain(t("capture.connections.status.REVOKED"));
  expect(provider("Claude").accessibilityValue.text).toBe(t("capture.connections.status.REVOKED"));
  expect(provider(t("capture.connections.revokeAction", { provider: "ChatGPT" }))).toBeUndefined();
  expect(provider(t("capture.connections.revokeAction", { provider: "Claude" }))).toBeUndefined();
});

it.each(["CONNECTED", "REVOKED", "UNAVAILABLE"] as const)(
  "checks once after returning from the connection flow and handles %s",
  async (result) => {
    const url = "https://chatgpt.com/plugins/plugins_0123456789abcdef0123456789abcdef";
    state.privatePluginUrl = url;
    try {
      const renderConnections = () => {
        state.cursor = 0;
        state.buttons = [];
        return renderToStaticMarkup(createElement(CaptureConnections, { page: "ai" }));
      };
      state.readCommittedSession.mockResolvedValue({
        identity: { userId: "synthetic-account", displayName: "QA", email: "qa@example.invalid" },
      });
      const initialStatus = result === "REVOKED" ? "CONNECTED" : "NOT_CONNECTED";
      const initialDisplay = initialStatus === "CONNECTED" ? "LAST_CONNECTED" : initialStatus;
      state.readSavedConnectionStatus.mockResolvedValue({ accountId: "synthetic-account", providers: { chatgpt: initialStatus, claude: "UNAVAILABLE" } });
      state.runEffects = true;
      renderConnections();
      state.runEffects = false;
      await vi.waitFor(() => {
        renderConnections();
        expect(provider("ChatGPT").accessibilityValue.text).toBe(t(`capture.connections.status.${initialDisplay}`));
        expect(provider("ChatGPT").disabled).toBe(false);
      });
      state.runEffects = true;
      renderConnections();
      state.runEffects = false;
      provider("ChatGPT").onPress();
      expect(state.openURL).toHaveBeenCalledExactlyOnceWith(url);
      expect(state.readConnectionStatus).not.toHaveBeenCalled();
      if (result === "UNAVAILABLE") {
        state.readConnectionStatus.mockRejectedValueOnce(new Error("Reader unavailable"));
        state.readSavedConnectionStatus.mockRejectedValue(new Error("Evidence store unavailable"));
      } else {
        state.readConnectionStatus.mockResolvedValue({ accountId: "synthetic-account", providers: { chatgpt: result, claude: "UNAVAILABLE" } });
      }
      state.connectionAppStateListener?.("background");
      state.connectionAppStateListener?.("active");
      state.connectionAppStateListener?.("background");
      state.connectionAppStateListener?.("active");
      state.runEffects = true;
      renderConnections();
      state.runEffects = false;
      await vi.waitFor(() => {
        const html = renderConnections();
        expect(provider("ChatGPT").accessibilityValue.text).toBe(t(`capture.connections.status.${result}`));
        if (result === "CONNECTED") expect(html).toContain(t("capture.connections.status.CONNECTED"));
        else expect(html).not.toContain(t("capture.connections.status.CONNECTED"));
      });
      if (result === "UNAVAILABLE") {
        state.hooks = [];
        state.runEffects = true;
        renderConnections();
        state.runEffects = false;
        await vi.waitFor(() => {
          renderConnections();
          expect(provider("ChatGPT").disabled).toBe(false);
        });
      }
      expect(state.readConnectionStatus).toHaveBeenCalledOnce();
    } finally {
      state.privatePluginUrl = undefined;
    }
  },
);

it.each(["NOT_CONNECTED", "CONNECTED"] as const)(
  "refreshes Claude Connector setup on return and keeps ordinary Claude chat local (%s)",
  async (saved) => {
    const renderConnections = () => {
      state.cursor = 0;
      state.buttons = [];
      return renderToStaticMarkup(createElement(CaptureConnections, { page: "ai" }));
    };
    state.readCommittedSession.mockResolvedValue({ identity: { userId: "synthetic-account" } });
    state.readSavedConnectionStatus.mockResolvedValue({ accountId: "synthetic-account", providers: { chatgpt: "UNAVAILABLE", claude: saved } });
    state.readConnectionStatus.mockResolvedValue({ accountId: "synthetic-account", providers: { chatgpt: "UNAVAILABLE", claude: "CONNECTED" } });
    state.runEffects = true;
    renderConnections();
    state.runEffects = false;
    await vi.waitFor(() => {
      renderConnections();
      expect(provider("Claude").disabled).toBe(false);
    });
    expect(state.readConnectionStatus).not.toHaveBeenCalled();

    // Use the same rendered refs for the provider press and its AppState subscription.
    state.runEffects = true;
    renderConnections();
    state.runEffects = false;
    const onAppState = state.connectionAppStateListener!;
    provider("Claude").onPress();
    const opening = saved === "CONNECTED"
      ? `claude://claude.ai/new?q=${encodeURIComponent(t("capture.connections.tripXoDraft"))}`
      : "https://claude.ai/customize/connectors";
    expect(state.openURL).toHaveBeenCalledExactlyOnceWith(opening);
    onAppState("background");
    onAppState("active");
    state.runEffects = true;
    renderConnections();
    state.runEffects = false;
    // Wait for both local repository reads before judging whether the Reader ran.
    await new Promise<void>((resolve) => setImmediate(resolve));
    renderConnections();
    if (saved === "CONNECTED") {
      expect(provider("Claude").accessibilityValue.text).toBe(t("capture.connections.status.LAST_CONNECTED"));
      expect(state.readConnectionStatus).not.toHaveBeenCalled();
    } else {
      expect(provider("Claude").accessibilityValue.text).toBe(t("capture.connections.status.CONNECTED"));
      expect(state.readConnectionStatus).toHaveBeenCalledOnce();
      onAppState("background");
      onAppState("active");
      renderConnections();
      expect(provider("Claude").accessibilityState.busy).toBe(false);
      expect(state.readConnectionStatus).toHaveBeenCalledOnce();
    }
  },
);

it.each([
  ["POST_REVOKED", "REVOKED"],
  ["POST_LOST", "REVOKED"],
  ["POST_LOST", "NOT_CONNECTED"],
  ["POST_LOST", "UNCONFIRMED"],
  ["POST_UNKNOWN", "UNCONFIRMED"],
  ["ACCOUNT_SWITCH", "STALE"],
] as const)(
  "requires confirmation before revoking and reconciles %s to %s",
  async (mutation, result) => {
    const renderConnections = () => {
      state.cursor = 0;
      state.buttons = [];
      return renderToStaticMarkup(createElement(CaptureConnections, { page: "ai" }));
    };
    state.readCommittedSession.mockResolvedValue({ identity: { userId: "synthetic-account" } });
    const snapshot = (claude: string) => ({
      accountId: "synthetic-account", providers: { claude, chatgpt: "CONNECTED" }, revocableProviders: ["claude"],
    });
    state.readSavedConnectionStatus.mockResolvedValue(snapshot("UNKNOWN"));
    if (mutation === "ACCOUNT_SWITCH") {
      state.revokeConnection.mockImplementation(async () => {
        advanceAccountGeneration();
        throw new Error("response lost after switching account");
      });
    } else if (mutation === "POST_LOST") {
      state.revokeConnection.mockRejectedValue(new Error("response lost"));
    } else {
      state.revokeConnection.mockResolvedValue(snapshot(mutation === "POST_REVOKED" ? "REVOKED" : "UNKNOWN"));
    }
    if (result === "UNCONFIRMED" && mutation === "POST_LOST") {
      state.readConnectionStatus.mockRejectedValue(new Error("read unavailable"));
    } else {
      state.readConnectionStatus.mockResolvedValue(snapshot(result === "UNCONFIRMED" ? "UNKNOWN" : result));
    }
    const action = () => provider(t("capture.connections.revokeAction", { provider: "Claude" }));
    state.runEffects = true;
    renderConnections();
    state.runEffects = false;
    await vi.waitFor(() => {
      renderConnections();
      expect(action()?.disabled).toBe(false);
    });
    expect(renderConnections()).not.toContain(t("capture.connections.disconnectNoticeWithRevoke"));
    provider(t("capture.connections.accessInfo")).onPress();
    expect(state.confirm).toHaveBeenLastCalledWith(
      t("capture.connections.accessInfo"),
      t("capture.connections.disconnectNoticeWithRevoke"),
      [{ text: t("common.close") }],
    );
    expect(provider("Claude").accessibilityValue.text).toBe(t("capture.connections.status.UNKNOWN"));
    expect(provider(t("capture.connections.revokeAction", { provider: "Gemini" }))).toBeUndefined();
    expect(provider(t("capture.connections.revokeAction", { provider: "ChatGPT" }))).toBeUndefined();
    expect(state.readConnectionStatus).not.toHaveBeenCalled();

    state.runEffects = true;
    renderConnections();
    state.runEffects = false;
    action().onPress();
    expect(state.revokeConnection).not.toHaveBeenCalled();
    expect(state.confirm.mock.lastCall?.[0]).toBe(t("capture.connections.revokeQuestion", { provider: "Claude" }));
    const [cancel, revoke] = state.confirm.mock.lastCall?.[2];
    expect(cancel.style).toBe("cancel");
    expect(revoke.style).toBe("destructive");
    revoke.onPress();
    revoke.onPress();
    expect(state.revokeConnection).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ accountId: "synthetic-account" }), "claude", expect.anything(),
    );
    if (result === "STALE") {
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(renderConnections()).not.toContain(t("capture.connections.revokeUnconfirmed"));
      expect(state.readConnectionStatus).not.toHaveBeenCalled();
      return;
    }
    await vi.waitFor(() => {
      const html = renderConnections();
      if (result === "UNCONFIRMED") {
        expect(html).toContain(t("capture.connections.revokeUnconfirmed"));
      } else {
        expect(provider("Claude").accessibilityValue.text).toBe(t(`capture.connections.status.${result}`));
        expect(html).not.toContain(t("capture.connections.revokeUnconfirmed"));
      }
    });
    expect(state.revokeConnection).toHaveBeenCalledOnce();
    expect(state.readConnectionStatus).toHaveBeenCalledTimes(mutation === "POST_REVOKED" ? 0 : 1);
  },
);

it("opens the approved private ChatGPT plugin from a focused Import draft and restores the attachment tray", async () => {
  const url = "https://chatgpt.com/plugins/plugins_0123456789abcdef0123456789abcdef";
  state.privatePluginUrl = url;
  try {
    const attachment = {
      source: "files" as const,
      temporaryUri: "file://qa-offline-attachment.pdf",
      name: "qa-offline-attachment.pdf",
      typeHint: "application/pdf",
      stagingId: 1,
      availability: "unverified" as const,
    };
    const snapshot = {
      ...empty,
      editorText: "Keep the original Import draft",
      items: [attachment],
      tripTarget: { id: "qa-trip", name: "QA destination" },
    };
    state.isPad = true;
    state.landscape = true;
    const input = { hosted: true, tripName: snapshot.tripTarget.name };
    state.runEffects = true;
    const { props } = render(snapshot, 1, input);
    state.runEffects = false;
    state.nodes.find((node) => node.multiline).onFocus();
    state.keyboardListeners.keyboardDidShow({ endCoordinates: { height: 64 } });
    const focused = render(snapshot, 1, input);
    expect(focused.html).not.toContain(attachment.name);
    state.readCommittedSession.mockResolvedValue({ identity: { userId: "qa", displayName: "QA" } });
    state.nodes.find(node => node.action?.icon === "sparkles").action.onPress();
    state.runEffects = true;
    render(snapshot, 1, input);
    state.runEffects = false;
    await vi.waitFor(() => {
      render(snapshot, 1, input);
      expect(provider("ChatGPT").disabled).toBe(false);
    });
    provider("ChatGPT").onPress();
    await vi.waitFor(() => expect(state.openURL).toHaveBeenCalledExactlyOnceWith(url));
    expect(state.copyPrompt).not.toHaveBeenCalled();
    state.keyboardListeners.keyboardDidShow({ endCoordinates: { height: 64 } });
    state.nodes.find(node => node.title === t("capture.composer.aiTitle")).onBack();
    const returned = render(snapshot, 1, input);
    expect(returned.html).toContain(attachment.name);
    expect(returned.html).toContain(snapshot.tripTarget.name);
    expect(state.nodes.find((node) => node.multiline).value).toBe(snapshot.editorText);
    expect(props.onClear).not.toHaveBeenCalled();
    expect(props.onRemove).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
  } finally {
    state.privatePluginUrl = undefined;
  }
});

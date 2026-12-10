import { SheetRoutePanel } from "@/components/SheetRoutePanel";
import { SheetHeader } from "@/components/SheetHeader";
import { AppIcon } from "@/components/AppIcon";
import { OverlayDismissAction } from "@/components/OverlayDismissAction";
import { TripChoiceRow } from "@/components/TripChoiceRow";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  ActionSheetIOS,
  Alert,
  Image,
  findNodeHandle,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  type TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { UiButton, UiText } from "@/ui/controls";
import { UiGlassSurface } from "@/ui/UiGlassSurface";
import { CaptureConnections } from "./CaptureConnections";
import { UiTextInput } from "@/ui/forms";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import type { CaptureDraftSnapshot } from "./captureStaging";
import { useImportDictation } from "./useImportDictation";
import { CaptureVoiceActivity } from "./CaptureVoiceActivity";
import { readSpeechLanguages } from "@/native/localDictation";

type Props = {
  snapshot: CaptureDraftSnapshot;
  count: number;
  tripName?: string;
  duplicate: boolean;
  content?: ReactNode;
  title?: string;
  contextLabel?: string;
  errorMessage?: string;
  renderImagePaste?(enabled: boolean, input: ReactNode): ReactNode;
  readTripTargets?(): Promise<readonly { id: string; name: string }[]>;
  onTripTarget?(
    target: { id: string; name: string } | null,
    isCurrent: () => boolean,
  ): Promise<boolean>;
  onClose(): void;
  onBack?(): void;
  onParentBack?(): void;
  visible?: boolean;
  embedded?: boolean;
  hosted?: boolean;
  fixedHeight?: boolean;
  compactProgress?: boolean;
  progressAction?: { label: string; onPress(): void };
  onDismiss?(): void;
  onFiles(): void;
  onPhotos(): void;
  onCamera?(): void;
  onRemove(id: number): void;
  onText(text: string): void;
  onQaSample?(): void;
  onClear(): void;
  onSubmit(): void;
  onActivity(): void;
  onSignInForConnections?(): void;
  onDocuments?(scope: "PERSONAL_INBOX" | "TRIP"): void;
  maxAttachments?: number;
  onPreview?(id: number): Promise<string | null>;
};

export function CaptureComposer({
  snapshot,
  count,
  tripName,
  duplicate,
  content,
  title,
  contextLabel,
  errorMessage,
  readTripTargets,
  renderImagePaste,
  onTripTarget,
  onClose,
  onBack,
  onParentBack,
  visible = true,
  embedded = false,
  hosted = false,
  fixedHeight = false,
  compactProgress = false,
  progressAction,
  onDismiss,
  onFiles,
  onPhotos,
  onCamera,
  onRemove,
  onText,
  onQaSample,
  onClear,
  onSubmit,
  onActivity,
  onSignInForConnections,
  onDocuments,
  maxAttachments,
  onPreview,
}: Props) {
  const locale = useUiLocale();
  const editorRef = useRef<TextInput>(null);
  const voice = useImportDictation(onText);
  const locked = snapshot.selecting || voice.busy;
  const closeVoice = voice.close;
  const colors = useUiTheme(),
    styles = useThemedStyles(createStyles);
  const insets = useSafeAreaInsets(),
    { height, width, fontScale } = useWindowDimensions();
  const [page, setPage] = useState<"composer" | "email" | "ai" | "context" | "preview">(
    "composer",
  );
  const languageMenu = useRef<{ sessionId: string; presented: boolean } | null>(null);
  const listening = voice.state.status === "listening";
  const activeLanguage = listening ? voice.state.language : undefined;
  const activeSessionId = listening && visible && page === "composer" && content == null
    ? voice.state.sessionId : undefined;
  const listeningRef = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    listeningRef.current = activeSessionId;
    return () => {
      listeningRef.current = undefined;
      const menu = languageMenu.current;
      if (!menu || menu.sessionId !== activeSessionId) return;
      languageMenu.current = null;
      if (menu.presented) ActionSheetIOS.dismissActionSheet();
    };
  }, [activeSessionId]);
  const showSpeechLanguages = async () => {
    const sessionId = listeningRef.current;
    if (languageMenu.current || !sessionId) return;
    const menu = { sessionId, presented: false };
    languageMenu.current = menu;
    const current = () => listeningRef.current === sessionId;
    const reportUnavailable = () => {
      if (current()) Alert.alert(t("capture.voice.languageUnavailable"));
    };
    try {
      const choices = await readSpeechLanguages(locale);
      if (languageMenu.current !== menu || !current()) return;
      if (!choices.length) throw new Error("NO_LOCAL_SPEECH_LANGUAGES");
      menu.presented = true;
      ActionSheetIOS.showActionSheetWithOptions({
        title: t("capture.voice.language"),
        options: [...choices.map(choice => choice.label), t("common.cancel")],
        cancelButtonIndex: choices.length,
      }, index => {
        if (languageMenu.current !== menu) return;
        languageMenu.current = null;
        if (!current() || !choices[index]) return;
        void voice.changeLanguage(sessionId, choices[index].id).then(changed => {
          if (!changed) reportUnavailable();
        }).catch(reportUnavailable);
      });
    } catch {
      if (languageMenu.current === menu) languageMenu.current = null;
      reportUnavailable();
    }
  };
  const [preview, setPreview] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [inputHeight, setInputHeight] = useState(44);
  const [menu, setMenu] = useState(false);
  const targetEpoch = useRef(0);
  const [trips, setTrips] = useState<readonly { id: string; name: string }[]>([]);
  const [targetBusy, setTargetBusy] = useState(false);
  const [targetError, setTargetError] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [editorFocused, setEditorFocused] = useState(false);
  const keyboardVisible = keyboardHeight > 0;
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", (event) => setKeyboardHeight(event.endCoordinates.height));
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboardHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  useEffect(() => {
    if (page !== "context") return;
    let active = true;
    void (
      readTripTargets
        ? readTripTargets()
        : Promise.reject(new Error("CAPTURE_TARGET_READER_UNAVAILABLE"))
    )
      .then((value) => {
        if (active) setTrips(value);
      })
      .catch(() => {
        if (active) setTargetError(true);
      })
      .finally(() => {
        if (active) setTargetBusy(false);
      });
    return () => {
      active = false;
      targetEpoch.current += 1;
    };
  }, [page, readTripTargets]);
  const chooseTrip = async (target: { id: string; name: string } | null) => {
    if (targetBusy || locked || !onTripTarget) return;
    setTargetBusy(true);
    setTargetError(false);
    const epoch = ++targetEpoch.current;
    const current = () => epoch === targetEpoch.current;
    try {
      const selected = await onTripTarget(target, current);
      if (current()) {
        if (selected) setPage("composer");
        else setTargetError(true);
      }
    } catch {
      if (current()) setTargetError(true);
    } finally {
      if (current()) setTargetBusy(false);
    }
  };
  const editing = editorFocused || keyboardVisible || voice.busy;
  const lineHeight = Math.ceil(22 * Math.max(1, fontScale));
  const enlargedEditor = hosted && fontScale > 1.5;
  const prioritizeEditor = hosted && (enlargedEditor || width > height);
  const placeholderLines = enlargedEditor && !snapshot.editorText ? 2 : 1;
  const idleMinHeight = hosted ? Math.max(44, lineHeight * placeholderLines + 20) : 44;
  // Leave space for the sheet header, editor controls and safe area.
  const canClearText = snapshot.editorText.length > 0;
  const maxInputHeight = editing
    ? Math.max(idleMinHeight, Math.min(height * 0.68, height - insets.top - insets.bottom - keyboardHeight - 156))
    : lineHeight * 6 + 20;
  const minInputHeight = editing ? Math.min(maxInputHeight, lineHeight * 3 + 20) : idleMinHeight;
  const overLimit = maxAttachments !== undefined && count > maxAttachments;
  const sendDisabled =
    locked ||
    !count ||
    overLimit ||
    previewBusy ||
    snapshot.items.some(
      (item) => item.source !== "magic_input" && item.availability === "unavailable",
    );
  const showPreview = async (id: number) => {
    if (!onPreview || previewBusy || locked) return;
    setPreviewBusy(true);
    setPreviewError(false);
    try {
      const text = await onPreview(id);
      if (text !== null) {
        setPreview(text);
        setPage("preview");
      }
    } catch {
      setPreviewError(true);
    } finally {
      setPreviewBusy(false);
    }
  };
  const context =
    contextLabel ??
    (tripName
      ? t("capture.context", { name: tripName })
      : t("capture.composer.unassigned"));
  const close = () => {
    if (page === "composer" || content != null) {
      voice.close();
      (onBack ?? onParentBack ?? onClose)();
    } else setPage("composer");
  };
  useEffect(() => {
    if (content != null || page !== "composer") closeVoice();
  }, [content, page, closeVoice]);
  const attachments = () => {
    if (!locked) {
      Keyboard.dismiss();
      setMenu((value) => !value);
    }
  };
  const header =
    page === "email"
      ? t("capture.composer.emailTitle")
      : page === "ai"
        ? t("capture.composer.aiTitle")
        : page === "context"
          ? t("capture.composer.contextTitle")
          : (title ?? t("capture.composer.title"));
  const editor = (
    <UiTextInput
      ref={editorRef}
      variant="bare"
      value={snapshot.editorText}
      onChangeText={onText}
      onFocus={() => setEditorFocused(true)}
      onBlur={() => setEditorFocused(false)}
      readOnly={locked}
      accessibilityState={{ disabled: locked }}
      multiline
      scrollEnabled={Platform.OS === "ios" || inputHeight > maxInputHeight}
      onContentSizeChange={({ nativeEvent }) =>
        setInputHeight(nativeEvent.contentSize.height)
      }
      placeholder={t(
        snapshot.items.length
          ? "capture.composer.messagePlaceholder"
          : "capture.composer.placeholder",
      )}
      accessibilityLabel={t("capture.composer.magic")}
      style={[
        styles.input,
        {
          height: editing || hosted || snapshot.editorText
            ? Math.min(maxInputHeight, Math.max(minInputHeight, inputHeight))
            : minInputHeight,
          maxHeight: maxInputHeight,
          ...(canClearText ? { paddingEnd: visual.space.card + 44 } : {}),
        },
      ]}
    />
  );
  const attachmentMenu = (menu && page === "composer" && content == null ? (
          <UiGlassSurface style={[
            styles.attachmentMenu,
            hosted ? styles.inlineAttachmentMenu : [styles.legacyAttachmentMenu, { bottom: insets.bottom + 60 }],
          ]}>
            {[
              {
                icon: "camera" as const,
                label: t("capture.composer.camera"),
                press: onCamera,
              },
              {
                icon: "photo" as const,
                label: t("capture.composer.photos"),
                press: onPhotos,
              },
              {
                icon: "paperclip" as const,
                label: t("capture.composer.files"),
                press: onFiles,
              },
              {
                icon: "clock.arrow.circlepath" as const,
                label: t("capture.activity"),
                press: onActivity,
              },
              ...(onDocuments
                ? [
                    {
                      icon: "paperclip" as const,
                      label: t("importDocuments.inbox"),
                      press: () => onDocuments("PERSONAL_INBOX"),
                    },
                    ...(tripName
                      ? [
                          {
                            icon: "paperclip" as const,
                            label: t("importDocuments.trip"),
                            press: () => onDocuments("TRIP"),
                          },
                        ]
                      : []),
                  ]
                : []),
            ].map((item) => (
              <Pressable
                key={item.label}
                accessibilityRole="button"
                disabled={!item.press || locked}
                onPress={() => {
                  setMenu(false);
                  item.press?.();
                }}
                style={styles.menuRow}
              >
                <View style={styles.menuIcon}>
                  <AppIcon name={item.icon} size={23} color={colors.textPrimary} />
                </View>
                <UiText style={[styles.bodyText, hosted && styles.inlineAttachmentLabel]}>{item.label}</UiText>
              </Pressable>
            ))}
          </UiGlassSurface>
        ) : null);
  const editorControls = (
    <View key="editor" style={[styles.composerShadow, keyboardVisible && styles.keyboardEditor]}>
      <UiGlassSurface style={styles.composer}>
        <View>
          {renderImagePaste ? renderImagePaste(!locked, editor) : editor}
          {canClearText ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("capture.composer.clearText")}
              accessibilityState={{ disabled: locked }}
              disabled={locked}
              onPress={() => onText("")}
              style={[styles.target, styles.clearText]}
            >
              <AppIcon name="xmark.circle" size={20} color={locked ? colors.disabled : colors.textSecondary} />
            </Pressable>
          ) : null}
        </View>
        <View style={styles.footer}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("capture.composer.addAttachments")}
            accessibilityState={{ disabled: locked, expanded: menu }}
            disabled={locked}
            style={styles.target}
            onPress={attachments}
          >
            <AppIcon name="plus" size={25} color={colors.textPrimary} />
          </Pressable>
          <View style={styles.spacer} />
          <View style={styles.voiceControls}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t(
                voice.busy ? "capture.voice.stop" : "capture.voice.start",
              )}
              accessibilityState={{
                disabled:
                  snapshot.selecting ||
                  voice.state.status === "starting" ||
                  voice.state.status === "finishing",
              }}
              disabled={
                snapshot.selecting ||
                voice.state.status === "starting" ||
                voice.state.status === "finishing"
              }
              onPress={() =>
                voice.busy
                  ? voice.stop()
                  : voice.start(
                      snapshot.editorText,
                      locale,
                      findNodeHandle(editorRef.current) ?? undefined,
                    )
              }
              style={styles.target}
            >
              <AppIcon
                name={voice.busy ? "stop.fill" : "mic"}
                size={22}
                color={snapshot.selecting ? colors.disabled : colors.accent}
              />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t(onSignInForConnections ? "capture.guest.save" : "capture.composer.submit")}
              accessibilityState={{ disabled: sendDisabled }}
              disabled={sendDisabled}
              onPress={onSubmit}
              style={[
                styles.target,
                styles.send,
                sendDisabled && styles.sendDisabled,
              ]}
            >
              <AppIcon
                name="arrow.up"
                size={23}
                color={sendDisabled ? colors.disabled : colors.onAccent}
              />
            </Pressable>
          </View>
        </View>
      </UiGlassSurface>
      {hosted ? attachmentMenu : null}
    </View>
  );
  const BodyScroll = hosted ? InlineComposerBody : ScrollView;
  const body = (
    <>
    {content != null ? (
      <>
        {context ? <UiText style={styles.context}>{context}</UiText> : null}
        {errorMessage ? (
          <UiText accessibilityRole="alert" style={styles.error}>
            {errorMessage}
          </UiText>
        ) : null}
        <View style={[
          styles.contentViewport,
          fixedHeight && !hosted && styles.fillViewport,
        ]}>
          {content}
        </View>
      </>
    ) : page === "preview" ? (
      <BodyScroll
        style={styles.body}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <UiText selectable style={styles.bodyText}>
          {preview}
        </UiText>
        <UiButton
          variant="text"
          label={t("common.back")}
          onPress={() => setPage("composer")}
        />
      </BodyScroll>
    ) : page === "email" || page === "ai" ? (
      <BodyScroll style={styles.body} keyboardShouldPersistTaps="handled">
        {onSignInForConnections ? (
          <View style={styles.child}>
            <UiText style={styles.secondary}>{t("capture.guest.connectionHint")}</UiText>
            <UiButton label={t("navigation.signIn")} onPress={onSignInForConnections} />
          </View>
        ) : <CaptureConnections page={page} onBack={() => setPage("composer")} />}
      </BodyScroll>
    ) : page === "context" ? (
      <BodyScroll
        style={styles.body}
        contentContainerStyle={styles.child}
        keyboardShouldPersistTaps="handled"
      >
        {targetBusy ? (
          <UiText accessibilityLiveRegion="polite" style={styles.secondary}>
            {t("capture.checking")}
          </UiText>
        ) : null}
        {targetError ? (
          <UiText accessibilityRole="alert" style={styles.error}>
            {t("capture.connections.targetError")}
          </UiText>
        ) : null}
        {trips.map((trip) => (
          <TripChoiceRow
            key={trip.id}
            title={trip.name}
            selected={snapshot.tripTarget?.id === trip.id}
            disabled={targetBusy || locked}
            onPress={() => void chooseTrip(trip)}
          />
        ))}
      </BodyScroll>
    ) : (
      <>
        {prioritizeEditor ? editorControls : null}
        {!editing ? <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("capture.composer.contextTitle")}
          accessibilityValue={{ text: context }}
          disabled={locked}
          onPress={() => {
            setTargetBusy(true);
            setTargetError(false);
            setPage("context");
          }}
          style={styles.contextTarget}
        >
          <UiText style={styles.contextText} numberOfLines={1}>
            {context}
          </UiText>
          <AppIcon name="chevron.down" size={12} color={colors.textSecondary} />
        </Pressable> : null}
        {!editing && typeof __DEV__ !== "undefined" && __DEV__ && onQaSample ? (
          <UiButton
            variant="secondary"
            label={t("capture.composer.qaSample")}
            disabled={locked}
            onPress={() => {
              if (!locked) onQaSample();
            }}
          />
        ) : null}
        {!editing ? <BodyScroll
          style={styles.body}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          {onSignInForConnections ? <UiText style={styles.secondary}>{t("capture.guest.localHint")}</UiText> : null}
          {snapshot.items.length ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.tray}
            >
              {snapshot.items.map((item) => {
                const name =
                  item.source === "magic_input"
                    ? item.text
                    : (item.name ?? t("capture.unnamed"));
                const photo =
                  item.source !== "magic_input" &&
                  item.typeHint?.startsWith("image/") &&
                  (("previewUri" in item && item.previewUri) ||
                    (!("draftOriginal" in item && item.draftOriginal) &&
                      item.temporaryUri &&
                      !item.temporaryUri.startsWith("otr-capture-file://") &&
                      item.temporaryUri));
                return (
                  <View
                    key={item.stagingId}
                    style={[styles.tile, { width: Math.max(120, 88 * fontScale) }]}
                  >
                    <Pressable
                      style={styles.preview}
                      accessibilityRole="button"
                      accessibilityLabel={t("capture.composer.preview", { name })}
                      disabled={!onPreview || locked || previewBusy}
                      onPress={() => void showPreview(item.stagingId)}
                    >
                      {photo ? (
                        <Image
                          source={{ uri: photo }}
                          style={styles.thumbnail}
                          resizeMode="cover"
                          accessibilityLabel={name}
                        />
                      ) : (
                        <View style={styles.fileContent}>
                          <AppIcon
                            name={
                              item.source === "magic_input"
                                ? "text.alignleft"
                                : item.typeHint?.startsWith("image/")
                                  ? "photo"
                                  : item.typeHint === "application/pdf"
                                    ? "doc.richtext"
                                    : "doc"
                            }
                            size={24}
                            color={colors.accent}
                          />
                          <UiText
                            numberOfLines={3}
                            style={styles.filename}
                            accessibilityLabel={name}
                          >
                            {name}
                          </UiText>
                        </View>
                      )}
                    </Pressable>
                    <View style={styles.remove}>
                      <View pointerEvents="none" style={styles.removeDisc} />
                      <OverlayDismissAction
                        label={t("capture.remove", { name })}
                        color={colors.mediaText}
                        onPress={() => onRemove(item.stagingId)}
                      />
                    </View>
                    {item.source !== "magic_input" &&
                    item.availability === "unavailable" ? (
                      <UiText style={styles.tileError}>
                        {t("capture.unavailable")}
                      </UiText>
                    ) : null}
                  </View>
                );
              })}
            </ScrollView>
          ) : null}
          <View style={styles.instructions}>
            {!snapshot.items.length ? (
              <>
                <View style={styles.instructionRow}>
                  <View
                    accessible={false}
                    importantForAccessibility="no"
                    style={styles.bullet}
                  />
                  <UiText style={styles.instruction}>
                    {t("capture.composer.sourcesInstruction", {
                      camera: "\uE000",
                      photos: "\uE001",
                      files: "\uE002",
                    })
                      .split(/([\uE000-\uE002])/)
                      .map((part, index) => {
                        const action =
                          part === "\uE000"
                            ? {
                                label: t("capture.composer.camera"),
                                press: onCamera,
                              }
                            : part === "\uE001"
                              ? {
                                  label: t("capture.composer.photos"),
                                  press: onPhotos,
                                }
                              : part === "\uE002"
                                ? {
                                    label: t("capture.composer.files"),
                                    press: onFiles,
                                  }
                                : null;
                        return action ? (
                          <UiText
                            key={index}
                            accessibilityRole="link"
                            style={styles.link}
                            onPress={locked ? undefined : action.press}
                            accessibilityState={{
                              disabled: locked || !action.press,
                            }}
                          >
                            {action.label}
                          </UiText>
                        ) : (
                          part
                        );
                      })}
                  </UiText>
                </View>
                <View style={styles.instructionRow}>
                  <View
                    accessible={false}
                    importantForAccessibility="no"
                    style={styles.bullet}
                  />
                  <UiText
                    style={[styles.instruction, styles.link]}
                    accessibilityRole="link"
                    onPress={voice.busy ? undefined : () => setPage("email")}
                  >
                    {t("capture.composer.emailInstruction")}
                  </UiText>
                </View>
              </>
            ) : null}
            <View style={styles.instructionRow}>
              <View
                accessible={false}
                importantForAccessibility="no"
                style={styles.bullet}
              />
              <UiText
                style={[styles.instruction, styles.link]}
                accessibilityRole="link"
                onPress={voice.busy ? undefined : () => setPage("ai")}
              >
                {t("capture.composer.aiInstruction")}
              </UiText>
            </View>
          </View>
          {snapshot.selecting ? (
            <UiText accessibilityLiveRegion="polite" style={styles.secondary}>
              {t("capture.selecting")}
            </UiText>
          ) : null}
          {snapshot.error ? (
            <UiText accessibilityRole="alert" style={styles.error}>
              {t(
                snapshot.error === "camera_permission"
                  ? "capture.composer.cameraPermission"
                  : "capture.pickerError",
              )}
            </UiText>
          ) : null}
          {duplicate ? (
            <UiText accessibilityLiveRegion="polite" style={styles.secondary}>
              {t("capture.composer.alreadyAdded")}
            </UiText>
          ) : null}
          {errorMessage ? (
            <UiText accessibilityRole="alert" style={styles.error}>
              {errorMessage}
            </UiText>
          ) : null}
          {previewError ? (
            <UiText accessibilityRole="alert" style={styles.error}>
              {t("capture.unavailable")}
            </UiText>
          ) : null}
          {overLimit ? (
            <UiText accessibilityRole="alert" style={styles.error}>
              {t("capture.composer.limit", { count: maxAttachments! })}
            </UiText>
          ) : null}
        </BodyScroll> : null}
        {!prioritizeEditor && hosted ? editorControls : null}
        {!editing && count ? (
          <View style={[styles.footer, styles.countFooter, enlargedEditor && styles.countFooterLarge]}>
            <UiText accessibilityLiveRegion="polite" style={styles.secondary}>
              {t(count === 1 ? "capture.countOne" : "capture.countOther", {
                count,
              })}
            </UiText>
            {!enlargedEditor ? <View style={styles.spacer} /> : null}
            <UiButton
              variant="text"
              label={t("capture.composer.clear")}
              disabled={locked || previewBusy}
              onPress={() =>
                Alert.alert(
                  t("capture.composer.clear"),
                  t("capture.composer.clearHint"),
                  [
                    { text: t("common.cancel"), style: "cancel" },
                    {
                      text: t("capture.composer.clear"),
                      style: "destructive",
                      onPress: onClear,
                    },
                  ],
                )
              }
            />
          </View>
        ) : null}
        {!hosted ? editorControls : null}
        {voice.state.status === "starting" ||
        voice.state.status === "listening" ||
        voice.state.status === "finishing" ? (
          <View style={styles.recordingControls}>
            <CaptureVoiceActivity
              label={t(`capture.voice.${voice.state.status}`)}
              listening={voice.state.status === "listening"}
            />
            {activeLanguage ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("capture.voice.language")}
                accessibilityValue={{ text: activeLanguage.label }}
                disabled={voice.state.switchingLanguage}
                accessibilityState={{ disabled: voice.state.switchingLanguage, busy: voice.state.switchingLanguage }}
                onPress={() => void showSpeechLanguages()}
                style={[styles.languageControl, voice.state.switchingLanguage && styles.languageDisabled]}
              >
                <AppIcon name="globe" size={15} color={colors.textSecondary} />
                <UiText numberOfLines={1} style={styles.languageLabel}>{activeLanguage.label}</UiText>
                <AppIcon name="chevron.down" size={12} color={colors.textSecondary} />
              </Pressable>
            ) : null}
            <UiButton variant="text" label={t("capture.voice.cancel")} onPress={voice.cancel} />
          </View>
        ) : voice.state.status === "error" ? (
          <View style={styles.voiceStatus}>
            <UiText accessibilityLiveRegion="polite" style={styles.secondary}>
              {t(`capture.voice.error.${voice.state.error ?? "failed"}`)}
            </UiText>
            {voice.diagnostic ? (
              <UiText style={styles.secondary}>
                {t("capture.voice.diagnostic", {
                  phase: voice.diagnostic.phase,
                  domain: voice.diagnostic.domain,
                  code: voice.diagnostic.code ?? "?",
                })}
              </UiText>
            ) : null}
          </View>
        ) : null}
      </>
    )}
    </>
  );
  if (hosted) {
    if (!visible) return null;
    const nested = page !== "composer" || Boolean(onBack ?? onParentBack);
    // The landscape iPhone reports a separate native scroll inset when focusing the editor.
    // In portrait and on iPad, the host adjustment is sufficient.
    const isEditorPage = content == null && page === "composer";
    const keyboardInsets = isEditorPage && Platform.OS === "ios" && !Platform.isPad && width > height;
    return (
      <SheetRoutePanel
        title={header}
        onBack={nested ? close : undefined}
        ownsScroll={content != null}
        compact={compactProgress}
        bodyStyle={fixedHeight ? styles.historyBody : undefined}
        action={progressAction && {
          ...progressAction,
          // ui-foundation-exception: string -- native SF Symbol identifier for Refresh
          icon: "arrow.clockwise",
        }}
        keyboardInsets={keyboardInsets}
        // The first input adds the count footer. Keep the same scroll mode while it appears.
        preferNativeScroll={isEditorPage}
        protectContentTouches={isEditorPage}
      >
        {body}
      </SheetRoutePanel>
    );
  }
  const sheetHeight = Math.max(44, Math.min(height * (compactProgress ? 0.55 : 0.9), height - insets.top - 16));
  const sheet = (
    <SafeAreaView edges={["top", "left", "right"]} style={styles.viewport}>
      <KeyboardAvoidingView
        style={styles.keyboard}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("common.close")}
          style={StyleSheet.absoluteFill}
          onPress={() => (menu ? setMenu(false) : close())}
        />
        <View
          style={[
            styles.sheet,
            fixedHeight && styles.historyBody,
            { width: Math.min(width, 720), alignSelf: "center" },
            {
              maxHeight: sheetHeight,
              height: fixedHeight || compactProgress ? sheetHeight : undefined,
              paddingBottom: keyboardVisible ? 0 : insets.bottom,
            },
          ]}
        >
          <SheetHeader
            category={onBack || progressAction ? "form" : "composer"}
            leftLabel={onBack ? t("common.back") : progressAction ? t("common.close") : undefined}
            safeTop={false}
            title={header}
            wrapActions={content != null && contextLabel === ""}
            onLeft={close}
            rightLabel={progressAction?.label}
            onRight={progressAction?.onPress}
          />
          {body}
        </View>
        {attachmentMenu}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
  // The import-plans route already owns its native modal presentation.
  if (embedded) return visible ? sheet : null;
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={close}
      onDismiss={onDismiss}
    >
      {sheet}
    </Modal>
  );
}
function InlineComposerBody({ children, contentContainerStyle }: React.ComponentProps<typeof ScrollView>) {
  return <View style={contentContainerStyle}>{children}</View>;
}

const createStyles = (c: UiColors) =>
  StyleSheet.create({
    viewport: { flex: 1, backgroundColor: c.overlay },
    keyboard: { flex: 1, justifyContent: "flex-end" },
    sheet: {
      flexShrink: 1,
      backgroundColor: c.surface,
      borderTopLeftRadius: visual.radius.sheet,
      borderTopRightRadius: visual.radius.sheet,
      overflow: "hidden",
    },
    contextTarget: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      alignSelf: "flex-start",
      paddingHorizontal: visual.space.page,
      gap: 6,
      maxWidth: "100%",
    },
    contextText: { ...visual.type.meta, color: c.textSecondary, flexShrink: 1 },
    context: {
      ...visual.type.meta,
      color: c.textSecondary,
      paddingHorizontal: visual.space.page,
    },
    body: { flexShrink: 1 },
    content: { paddingHorizontal: visual.space.page, gap: 6 },
    contentViewport: { flexShrink: 1, minHeight: 44 },
    historyBody: { backgroundColor: c.background },
    fillViewport: { flexGrow: 1 },
    instructions: { paddingVertical: 4 },
    instructionRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
    bullet: {
      width: 3,
      height: 3,
      borderRadius: 2,
      marginTop: 11,
      backgroundColor: c.textSecondary,
    },
    instruction: { ...visual.type.meta, color: c.textSecondary, lineHeight: 24, flex: 1 },
    link: { color: c.accent, textDecorationLine: "underline" },
    tray: {
      gap: visual.space.card,
      paddingVertical: 8,
      paddingRight: 12,
      alignItems: "flex-start",
    },
    tile: {
      width: 96,
      alignItems: "center",
      gap: 4,
      overflow: "visible",
    },
    preview: {
      width: "100%",
      aspectRatio: 1,
      borderRadius: visual.radius.control,
      backgroundColor: c.background,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    fileContent: { alignSelf: "stretch", flex: 1, padding: 12, paddingTop: 16, gap: 8 },
    thumbnail: { ...StyleSheet.absoluteFill, borderRadius: visual.radius.control },
    filename: {
      ...visual.type.meta,
      alignSelf: "stretch",
      flexShrink: 1,
      color: c.textPrimary,
    },
    remove: { position: "absolute", top: 0, right: 0 },
    removeDisc: {
      position: "absolute",
      top: 8,
      right: 8,
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: c.mediaScrim,
    },
    tileError: {
      ...visual.type.navigation,
      color: c.destructive,
      backgroundColor: c.surface,
    },
    input: {
      backgroundColor: c.transparent,
      borderRadius: 0,
      ...visual.type.row,
      lineHeight: 22,
      fontWeight: "400",
      minHeight: 44,
      textAlignVertical: "top",
      paddingHorizontal: visual.space.card,
      paddingVertical: 10,
    },
    voiceStatus: { paddingHorizontal: visual.space.page, gap: 4 },
    recordingControls: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      flexWrap: "wrap",
      paddingHorizontal: visual.space.page,
    },
    footer: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 6,
      paddingVertical: 4,
      gap: 4,
      flexWrap: "wrap",
    },
    countFooter: { paddingHorizontal: visual.space.page },
    countFooterLarge: { flexDirection: "column", alignItems: "flex-start" },
    target: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
    clearText: { position: "absolute", top: 0, end: 0 },
    voiceControls: { flexDirection: "row", alignItems: "center", gap: 4, maxWidth: "100%" },
    languageControl: {
      minHeight: 44,
      maxWidth: 140,
      flexShrink: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 8,
      borderRadius: visual.radius.pill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.separator,
      backgroundColor: c.surface,
    },
    languageLabel: { ...visual.type.meta, color: c.textPrimary, flexShrink: 1 },
    languageDisabled: { opacity: 0.6 },

    spacer: { flex: 1 },
    send: { borderRadius: visual.radius.pill, backgroundColor: c.accent },
    sendDisabled: { backgroundColor: c.controlTrack },
    secondary: { ...visual.type.meta, color: c.textSecondary },
    error: { ...visual.type.meta, color: c.destructive },
    composer: {
      borderRadius: 24,
      overflow: "hidden",
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.separator,
    },
    keyboardEditor: { marginTop: 0 },
    composerShadow: {
      marginHorizontal: visual.space.page,
      marginTop: 6,
      borderRadius: 24,
      shadowColor: c.shadow,
      shadowOpacity: 0.08,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 4 },
    },
    attachmentMenu: {
      borderRadius: 28,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.separator,
      padding: 8,
      shadowColor: c.shadow,
      shadowOpacity: 0.14,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 6 },
    },
    inlineAttachmentMenu: { marginTop: visual.space.row },
    inlineAttachmentLabel: { flexShrink: 1 },
    legacyAttachmentMenu: {
      position: "absolute",
      left: visual.space.page,
      width: 240,
      maxWidth: "90%",
    },
    menuRow: {
      minHeight: 54,
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingHorizontal: 8,
    },
    menuIcon: {
      width: 40,
      height: 40,
      borderRadius: visual.radius.pill,
      backgroundColor: c.controlTrack,
      alignItems: "center",
      justifyContent: "center",
    },
    submitHelp: {
      ...visual.type.meta,
      color: c.textSecondary,
      paddingHorizontal: visual.space.page,
      paddingTop: 4,
    },
    child: { padding: visual.space.page, gap: visual.space.card, minHeight: 180 },
    bodyText: { ...visual.type.row, fontWeight: "400", color: c.textPrimary },
  });

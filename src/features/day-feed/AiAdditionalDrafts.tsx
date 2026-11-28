import { useRef, useState, type ComponentProps } from "react";
import { View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { UiButton } from "@/ui/controls";
import { t } from "@/ui/locale";
import { useUiLocale } from "@/ui/useUiLocale";
import { useUiTheme } from "@/ui/theme";
import type { FormSuggestion } from "./aiFormPopulation";
import { ManualEditorPresentation } from "./ManualEditorPresentation";
import { ManualCreateDrafts } from "./ManualCreateDrafts";

export function AiAdditionalDrafts({
  tripId,
  generation,
  suggestions,
  onClose,
  renderDraft,
}: {
  tripId: string;
  generation: number;
  suggestions: FormSuggestion[];
  onClose(): void;
  renderDraft: ComponentProps<typeof ManualCreateDrafts>["renderDraft"];
}) {
  useUiLocale();
  const [visible, setVisible] = useState(false);
  const dismiss = useRef<(() => void) | null>(null);
  const theme = useUiTheme();
  const close = () => {
    setVisible(false);
    onClose();
  };
  return (
    <>
      <UiButton
        label={t("aiForm.additional", { count: suggestions.length })}
        variant="secondary"
        onPress={() => setVisible(true)}
      />
      {visible && (
        <ManualEditorPresentation
          embedded={false}
          presentationStyle="pageSheet"
          onClose={() => dismiss.current?.()}
        >
          <SafeAreaProvider>
            <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
              <View style={{ flex: 1 }}>
                <ManualCreateDrafts
                  tripId={tripId}
                  generation={generation}
                  title={t("aiForm.additional", { count: suggestions.length })}
                  initialSuggestions={suggestions}
                  initialDate={null}
                  tripStartDate={null}
                  tripEndDate={null}
                  embedded
                  renderDraft={renderDraft}
                  onClose={close}
                  onSaved={close}
                  registerDismissHandler={(handler) => {
                    dismiss.current = handler;
                    return () => {
                      if (dismiss.current === handler) dismiss.current = null;
                    };
                  }}
                />
              </View>
            </SafeAreaView>
          </SafeAreaProvider>
        </ManualEditorPresentation>
      )}
    </>
  );
}

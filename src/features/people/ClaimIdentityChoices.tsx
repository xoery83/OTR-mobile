import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { PersonAvatar } from "./PersonRow";
import { AppIcon } from "@/components/AppIcon";
import { UiButton, UiSection, UiText } from "@/ui/controls";
import { UiTextInput } from "@/ui/forms";
import { t } from "@/ui/locale";
import { useThemedStyles, useUiTheme } from "@/ui/theme";
import type { UiColors } from "@/ui/palette";
import { visual } from "@/ui/visual";
import { personCloudCreateSchema } from "@/domain/trip/tripPersonCloudCreate";
import { searchClaimPeople, suggestClaimPeople } from "./claimIdentitySearch";

type Person = { personId: string; displayName: string };

export function ClaimIdentityCard({ name, isNew = false }: { name: string; isNew?: boolean }) {
  const colors = useUiTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.card} accessibilityState={{ selected: true }}>
      <PersonAvatar name={name} connected hidden />
      <View style={styles.copy}>
        <UiText style={styles.heading}>{name}</UiText>
        <UiText style={styles.detail}>{t(isNew ? "people.joinTrip.identity.new" : "people.joinTrip.identity.existing")}</UiText>
      </View>
      <AppIcon name="checkmark.circle" color={colors.accent} />
    </View>
  );
}

export function ClaimTripSummary({ tripName, issuerName }: { tripName: string; issuerName?: string }) {
  const colors = useUiTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.card}>
      <AppIcon name="person.2" color={colors.accent} />
      <View style={styles.copy}>
        <UiText accessibilityRole="header" style={styles.heading}>{tripName}</UiText>
        {issuerName ? <UiText style={styles.detail}>{t("people.joinTrip.identity.from", { name: issuerName })}</UiText> : null}
      </View>
    </View>
  );
}

export function ClaimIdentityChoices({ people, accountName, hasMore, onChoose, onMore, onNew }: {
  people: readonly Person[];
  accountName?: string;
  hasMore: boolean;
  onChoose(personId: string): void;
  onMore(): void;
  onNew(displayName: string): void;
}) {
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [displayName, setDisplayName] = useState(accountName ?? "");
  const styles = useThemedStyles(createStyles);
  const suggestions = suggestClaimPeople(people, accountName);
  const matches = finding ? searchClaimPeople(people, query) : suggestions;
  if (creating) return (
    <UiSection title={t("people.joinTrip.identity.new")}>
      <UiText style={styles.detail}>{t("people.joinTrip.identity.newHelp")}</UiText>
      <UiTextInput accessibilityLabel={t("people.claimResolution.newName")}
        placeholder={t("people.claimResolution.newName")} value={displayName} onChangeText={setDisplayName} />
      <UiButton label={t("people.joinTrip.identity.reviewName")}
        disabled={!personCloudCreateSchema.shape.displayName.safeParse(displayName.trim()).success}
        onPress={() => onNew(displayName)} />
      <UiButton label={t("people.joinTrip.identity.find")} variant="text"
        onPress={() => { setCreating(false); setFinding(true); }} />
    </UiSection>
  );
  return (
    <>
      <UiSection title={t("people.joinTrip.identity.who")}>
        <UiText style={styles.detail}>{t("people.joinTrip.identity.whoHelp")}</UiText>
        {!finding && suggestions.length ? (
          <UiText style={styles.heading}>{t("people.joinTrip.identity.matches")}</UiText>
        ) : null}
        {finding ? <UiTextInput accessibilityLabel={t("people.joinTrip.identity.search")}
          placeholder={t("people.joinTrip.identity.search")} value={query} onChangeText={setQuery} /> : null}
        {matches.map(person => (
          <UiButton key={person.personId} label={person.displayName} size="row" variant="secondary"
            detail={t("people.joinTrip.identity.existing")}
            accessibilityLabel={t("people.joinTrip.identity.usePerson", { name: person.displayName })}
            onPress={() => onChoose(person.personId)} />
        ))}
        {finding && !matches.length ? (
          <UiText accessibilityLiveRegion="polite" style={styles.detail}>{t("people.joinTrip.identity.noMatch")}</UiText>
        ) : null}
        {!finding && (people.length > 0 || hasMore) ? (
          <UiButton label={t(suggestions.length ? "people.joinTrip.identity.other" : "people.joinTrip.identity.find")}
            size="row" variant="secondary" onPress={() => setFinding(true)} />
        ) : null}
        {finding && hasMore ? (
          <UiButton label={t("people.pendingClaim.morePeople")} variant="text" onPress={onMore} />
        ) : null}
        <UiButton label={t("people.joinTrip.identity.new")} size="row" variant="secondary" onPress={() => setCreating(true)} />
      </UiSection>
    </>
  );
}

const createStyles = (colors: UiColors) => StyleSheet.create({
  heading: { ...visual.type.row, color: colors.textPrimary },
  detail: { ...visual.type.meta, color: colors.textSecondary },
  card: { flexDirection: "row", alignItems: "center", gap: visual.space.card, padding: visual.space.card,
    backgroundColor: colors.selected, borderRadius: visual.radius.card },
  copy: { flex: 1, gap: 4 },
});

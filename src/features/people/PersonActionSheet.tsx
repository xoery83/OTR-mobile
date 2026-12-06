import type { ComponentProps, ReactNode } from "react";
import { AppIcon } from "@/components/AppIcon";
import { SheetActionOverlay } from "@/components/SheetActionOverlay";
import { UiButton } from "@/ui/controls";
import { useUiTheme } from "@/ui/theme";
import { PersonIdentity, type PersonPresentation } from "./PersonRow";

type Icon = ComponentProps<typeof AppIcon>["name"];

export function ActionSheetRow({ icon, label, detail, disabled, destructive, onPress }: {
  icon: Icon;
  label: string;
  detail?: string;
  disabled?: boolean;
  destructive?: boolean;
  onPress(): void;
}) {
  const colors = useUiTheme();
  return (
    <UiButton
      size="row"
      variant={destructive ? "destructive" : "text"}
      label={label}
      detail={detail}
      disabled={disabled}
      onPress={onPress}
      icon={<AppIcon name={icon} size={20} color={destructive ? colors.destructive : colors.textPrimary} />}
    />
  );
}

export type PersonActionSheetProps = {
  person: PersonPresentation;
  busy: boolean;
  isBusy?(): boolean;
  onClose(): void;
  children: ReactNode;
};

export function PersonActionSheet({ person, busy, onClose, children }: PersonActionSheetProps) {
  return (
    <SheetActionOverlay title={person.displayName} titleContent={<PersonIdentity person={person} wrap />}
      fitContent closeOnLeft busy={busy} onClose={onClose}>
      {children}
    </SheetActionOverlay>
  );
}

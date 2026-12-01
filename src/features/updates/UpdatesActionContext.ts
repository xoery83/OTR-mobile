import { createContext } from "react";

export type UpdatesAction = Readonly<{ disabled: boolean; onPress(): void }>;

export const UpdatesActionContext = createContext<
  ((action: UpdatesAction | null) => void) | null
>(null);

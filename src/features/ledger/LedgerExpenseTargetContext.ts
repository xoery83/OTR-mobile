import { createContext, type Dispatch, type SetStateAction } from "react";

export type LedgerExpenseTarget = Readonly<{
  journeyId: string;
  isCurrent(): boolean;
}>;

export const LedgerExpenseTargetContext = createContext<
  Dispatch<SetStateAction<LedgerExpenseTarget | null>> | null
>(null);

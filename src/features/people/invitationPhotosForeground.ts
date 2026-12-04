import { AppState } from "react-native";

export function awaitInvitationPhotosForeground(signal: AbortSignal): Promise<boolean> {
  if (signal.aborted || AppState.currentState === "background") return Promise.resolve(false);
  if (AppState.currentState === "active") return Promise.resolve(true);

  return new Promise((resolve) => {
    const abort = () => finish(false);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") finish(true);
      else if (state === "background") finish(false);
    });
    function finish(active: boolean) {
      subscription.remove();
      signal.removeEventListener("abort", abort);
      resolve(active);
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}

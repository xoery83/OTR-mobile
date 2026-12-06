import type { ReactNode } from "react";
import { vi } from "vitest";

// Node tests need the React Native runtime constant before importing App modules.
(globalThis as unknown as { __DEV__: boolean }).__DEV__ = false;

// Gesture recognition runs in the native app, which is unavailable in Node tests.
vi.mock("react-native-gesture-handler", () => ({
  GestureDetector: ({ children }: { children: ReactNode }) => children,
  GestureHandlerRootView: ({ children }: { children: ReactNode }) => children,
  useLongPressGesture: (config: unknown) => config,
}));

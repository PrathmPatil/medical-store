export {};

declare global {
  interface Window {
    api: {
      invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
      onCloudRuntime?: (handler: (status: unknown) => void) => () => void;
    };
  }
}

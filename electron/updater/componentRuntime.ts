interface ComponentRuntime {
  version: string;
  healthy(): void;
  check(): Promise<{kind:'current'|'installer'} | {kind:'components'; version:string; releaseNotes:string; bytes:number}>;
  download(progress:(percent:number)=>void): Promise<void>;
  activate(): void;
}
export const componentRuntime = (globalThis as typeof globalThis & { vrComponentRuntime?: ComponentRuntime }).vrComponentRuntime;

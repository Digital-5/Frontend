// Entry point of the background crypto engine. Bundled by
// scripts/build-crypto-engine.js and executed inside a hidden WebView, so all
// expensive crypto runs on a separate thread instead of the UI's JS thread.
import { ops, type OpName } from './core';

type Request = { id: number; op: OpName; args: unknown };

declare global {
  interface Window {
    ReactNativeWebView: { postMessage(message: string): void };
    __d5crypto(request: string): void;
  }
}

const post = (message: unknown) => window.ReactNativeWebView.postMessage(JSON.stringify(message));

window.__d5crypto = (raw: string) => {
  const { id, op, args } = JSON.parse(raw) as Request;
  const run = ops[op] as (input: unknown) => Promise<unknown>;
  Promise.resolve()
    .then(() => run(args))
    .then(
      (result) => post({ id, result }),
      (e: unknown) => post({ id, error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) }),
    );
};

post({ ready: true });

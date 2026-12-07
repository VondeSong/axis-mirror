import { createElement, useEffect, useState, type ComponentType } from "react";

export function retryableFlashcardMedia<K extends string, M extends Record<K, ComponentType<any>>>(
  name: K, label: string, load: () => Promise<M>,
) {
  let loaded: M | undefined;
  let pending: Promise<M> | undefined;
  let failedUrl: URL | undefined;
  function request() {
    if (loaded) return Promise.resolve(loaded);
    if (!pending) {
      const url = failedUrl && new URL(failedUrl);
      if (url) url.searchParams.set("mediaRetry", String(Date.now()));
      const promise: Promise<M> = url ? import(/* @vite-ignore */ url.href) : load();
      pending = promise.then(module => {
        loaded = module;
        return module;
      }).catch(error => {
        // Chromium includes the rejected module URL in network import errors.
        // Its module map remembers failed fetches for the life of the document.
        const source = String(error).match(/https?:\/\/[^\s"'<>]+/)?.[0];
        if (source) {
          const candidate = new URL(source);
          const file = candidate.pathname.split("/").pop() ?? "";
          if (candidate.origin === new URL(import.meta.url).origin && (file === name + ".tsx" ||
            (file.startsWith(name + "-") && file.endsWith(".js")))) failedUrl = candidate;
        }
        throw error;
      }).finally(() => { pending = undefined; });
    }
    return pending;
  }

  return function Media(props: React.ComponentProps<M[K]>) {
    const [module, setModule] = useState<M | undefined>(loaded);
    const [attempt, setAttempt] = useState(0);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      let active = true;
      void request().then(value => { if (active) setModule(value); },
        () => { if (active) setFailed(true); });
      return () => { active = false; };
    }, [attempt]);
    if (module) return createElement(module[name], props);
    if (failed) return <span role="alert">{label}加载失败。<button type="button" onClick={() => {
      setFailed(false);
      setAttempt(value => value + 1);
    }}>重新加载{label}</button></span>;
    return <span role="status">正在加载{label}…</span>;
  };
}

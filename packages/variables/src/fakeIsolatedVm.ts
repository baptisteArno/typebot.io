import { createContext, runInContext } from "node:vm";

// Runs code for real in tests, since Bun can't load the native isolated-vm.
// It isolates nothing: never use it outside of tests.

class Reference {
  constructor(private readonly callback: (...args: unknown[]) => unknown) {}
  apply(_receiver: unknown, args: unknown[]) {
    return this.callback(...args);
  }
}

class ExternalCopy {
  constructor(private readonly value: unknown) {}
  copyInto() {
    return structuredClone(this.value);
  }
  release() {}
}

class Context {
  private readonly scope: Record<string, unknown> = {};

  constructor() {
    createContext(this.scope);
  }

  readonly global = {
    derefInto: () => this.scope,
    setSync: (key: string, value: unknown) => {
      this.scope[key] = value;
    },
  };

  evalClosureSync(code: string, args: unknown[] = []): unknown {
    return runInContext(`(function ($0) { ${code} })`, this.scope)(...args);
  }

  evalClosure(code: string, args: unknown[] = []): unknown {
    return this.evalClosureSync(code, args);
  }

  release() {}
}

class Isolate {
  createContextSync() {
    return new Context();
  }
  dispose() {}
}

export const fakeIsolatedVm = {
  default: { ExternalCopy },
  Isolate,
  Context,
  Reference,
};

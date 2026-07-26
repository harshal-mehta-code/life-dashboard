import { describe, it, expect, afterEach, vi } from "vitest";
import { render } from "@testing-library/react";
import { ServiceWorkerRegister } from "./service-worker-register";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  // @ts-expect-error -- test cleanup of a test-only shim
  delete navigator.serviceWorker;
});

describe("ServiceWorkerRegister", () => {
  it("renders nothing", () => {
    vi.stubEnv("NODE_ENV", "production");
    const register = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "serviceWorker", {
      value: { register },
      configurable: true,
    });

    const { container } = render(<ServiceWorkerRegister />);
    expect(container).toBeEmptyDOMElement();
  });

  it("registers /sw.js in production when serviceWorker is supported", () => {
    vi.stubEnv("NODE_ENV", "production");
    const register = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "serviceWorker", {
      value: { register },
      configurable: true,
    });

    render(<ServiceWorkerRegister />);
    expect(register).toHaveBeenCalledWith("/sw.js");
  });

  it("does not register in non-production environments", () => {
    vi.stubEnv("NODE_ENV", "test");
    const register = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "serviceWorker", {
      value: { register },
      configurable: true,
    });

    render(<ServiceWorkerRegister />);
    expect(register).not.toHaveBeenCalled();
  });

  it("does nothing when serviceWorker is unsupported", () => {
    vi.stubEnv("NODE_ENV", "production");
    // No navigator.serviceWorker defined at all.
    expect(() => render(<ServiceWorkerRegister />)).not.toThrow();
  });
});

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppKeys } from "./app-keys";
import type { AppKey, KeysTransport } from "./types";

const key: AppKey = {
  id: "ak_1",
  label: "prod",
  audience: [],
  scopes: ["app:read"],
  createdAt: null,
  expiresAt: null,
};

function transportOf(over: Partial<KeysTransport> = {}) {
  return {
    list: vi.fn(async () => [key]),
    create: vi.fn(async () => ({ ...key, secret: "s3cret" })),
    revoke: vi.fn(async () => undefined),
    ...over,
  };
}

const button = (name: string) => screen.findByRole("button", { name });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("revoking a key", () => {
  it("asks in the page, where a host without dialogs still shows it", async () => {
    vi.stubGlobal("confirm", () => false);
    const transport = transportOf();
    render(<AppKeys transport={transport} />);

    fireEvent.click(await button("Révoquer"));
    expect(transport.revoke).not.toHaveBeenCalled();

    const question = screen.getByRole("group", { name: /Révoquer « prod »/ });
    fireEvent.click(question.querySelectorAll("button")[1]);
    await waitFor(() => expect(transport.revoke).toHaveBeenCalledWith("ak_1"));
    await waitFor(() => expect(screen.queryByRole("group")).toBeNull());
  });

  it("keeps the key when the person cancels", async () => {
    const transport = transportOf();
    render(<AppKeys transport={transport} />);

    fireEvent.click(await button("Révoquer"));
    fireEvent.click(await button("Annuler"));

    expect(screen.queryByRole("group")).toBeNull();
    expect(transport.revoke).not.toHaveBeenCalled();
  });

  it("says so when the revocation fails", async () => {
    const transport = transportOf({
      revoke: vi.fn(async () => {
        throw new Error("down");
      }),
    });
    render(<AppKeys transport={transport} />);

    fireEvent.click(await button("Révoquer"));
    const question = screen.getByRole("group");
    fireEvent.click(question.querySelectorAll("button")[1]);

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Rien n'a changé",
    );
  });
});

describe("the created secret", () => {
  async function create(envName?: string) {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(<AppKeys transport={transportOf()} envName={envName} />);
    fireEvent.change(await screen.findByLabelText("prod"), {
      target: { value: "prod" },
    });
    fireEvent.click(await button("Créer une clé"));
    fireEvent.click(await button("Copier"));
    return writeText;
  }

  it("is copied ready to paste in an environment file", async () => {
    const writeText = await create("APP_KEY");
    expect(screen.getByText("APP_KEY=s3cret")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith("APP_KEY=s3cret");
  });

  it("is copied alone without a variable name", async () => {
    expect(await create()).toHaveBeenCalledWith("s3cret");
  });
});

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import Button from "../components/Button";

function renderButton(ui) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

describe("Button component URL and rel security", () => {
  it("allows safe internal paths, anchors, and HTTP/HTTPS external links", () => {
    renderButton(
      <div>
        <Button href="/dashboard">Internal</Button>
        <Button href="#features">Anchor</Button>
        <Button href="https://example.com/docs">HTTPS Link</Button>
        <Button href="http://example.com/info">HTTP Link</Button>
      </div>,
    );

    const internal = screen.getByRole("link", { name: "Internal" });
    expect(internal).toHaveAttribute("href", "/dashboard");

    const anchor = screen.getByRole("link", { name: "Anchor" });
    expect(anchor).toHaveAttribute("href", "#features");

    const httpsLink = screen.getByRole("link", { name: "HTTPS Link" });
    expect(httpsLink).toHaveAttribute("href", "https://example.com/docs");
    expect(httpsLink).toHaveAttribute("rel", "noopener noreferrer");

    const httpLink = screen.getByRole("link", { name: "HTTP Link" });
    expect(httpLink).toHaveAttribute("href", "http://example.com/info");
    expect(httpLink).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("rejects protocol-relative URLs and dangerous URI protocols", () => {
    renderButton(
      <div>
        <Button href="//example.com/phish">ProtoRel</Button>
        <Button href="/\example.com/slash">BackslashProtoRel</Button>
        <Button href="javascript:alert(1)">JavaScriptUri</Button>
        <Button href="  javascript:alert(2) ">PaddedJsUri</Button>
        <Button href="data:text/html,<script>alert(1)</script>">DataUri</Button>
        <Button href="vbscript:msgbox(1)">VbUri</Button>
      </div>,
    );

    for (const label of [
      "ProtoRel",
      "BackslashProtoRel",
      "JavaScriptUri",
      "PaddedJsUri",
      "DataUri",
      "VbUri",
    ]) {
      expect(screen.getByRole("link", { name: label })).toHaveAttribute("href", "#");
    }
  });

  it("prevents caller props from overriding rel on external links while preserving Router links and buttons", () => {
    renderButton(
      <div>
        <Button href="https://example.com/secure" rel="opener" target="_blank">
          External Override Attempt
        </Button>
        <Button to="/tools/merge-pdf">Router Link</Button>
        <Button type="submit">Submit Button</Button>
      </div>,
    );

    const ext = screen.getByRole("link", { name: "External Override Attempt" });
    expect(ext).toHaveAttribute("href", "https://example.com/secure");
    expect(ext).toHaveAttribute("rel", "noopener noreferrer");
    expect(ext).toHaveAttribute("target", "_blank");

    const routerLink = screen.getByRole("link", { name: "Router Link" });
    expect(routerLink).toHaveAttribute("href", "/tools/merge-pdf");

    const btn = screen.getByRole("button", { name: "Submit Button" });
    expect(btn).toHaveAttribute("type", "submit");
  });
});

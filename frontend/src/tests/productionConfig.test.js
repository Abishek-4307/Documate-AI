import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { resolveApiBaseUrl } from "../services/api";

describe("Phase 18 production API & Vercel configuration", () => {
  it("resolves explicit VITE_API_BASE_URL without trailing slashes", () => {
    expect(
      resolveApiBaseUrl({
        PROD: true,
        VITE_API_BASE_URL: "https://api.example.com/api/v1///",
      }),
    ).toBe("https://api.example.com/api/v1");
  });

  it("uses /api/v1 in production when VITE_API_BASE_URL is omitted or empty and never falls back to localhost", () => {
    const omitted = resolveApiBaseUrl({ PROD: true });
    expect(omitted).toBe("/api/v1");
    expect(omitted).not.toContain("localhost");

    const empty = resolveApiBaseUrl({ PROD: true, VITE_API_BASE_URL: "" });
    expect(empty).toBe("/api/v1");
    expect(empty).not.toContain("localhost");
  });

  it("uses localhost default only in non-production dev/test mode", () => {
    expect(resolveApiBaseUrl({ PROD: false, VITE_API_BASE_URL: "" })).toBe(
      "http://localhost:8000/api/v1",
    );
  });

  it("configures Vercel external API rewrite before SPA fallback and preserves all security headers", () => {
    const vercelConfigPath = path.resolve(process.cwd(), "vercel.json");
    const raw = fs.readFileSync(vercelConfigPath, "utf-8");
    const parsed = JSON.parse(raw);

    expect(Array.isArray(parsed.rewrites)).toBe(true);

    const apiIndex = parsed.rewrites.findIndex(
      (rule) =>
        rule.source === "/api/v1/:path*" &&
        rule.destination ===
          "https://documate-ai-backend.onrender.com/api/v1/:path*",
    );
    const spaIndex = parsed.rewrites.findIndex(
      (rule) => rule.source === "/(.*)" && rule.destination === "/index.html",
    );

    expect(apiIndex).toBeGreaterThanOrEqual(0);
    expect(spaIndex).toBeGreaterThan(apiIndex);

    const headerRule = parsed.headers?.find((h) => h.source === "/(.*)");
    expect(headerRule).toBeTruthy();
    const headerKeys = headerRule.headers.map((entry) => entry.key);
    expect(headerKeys).toContain("X-Content-Type-Options");
    expect(headerKeys).toContain("X-Frame-Options");
    expect(headerKeys).toContain("Referrer-Policy");
    expect(headerKeys).toContain("Permissions-Policy");
  });
});

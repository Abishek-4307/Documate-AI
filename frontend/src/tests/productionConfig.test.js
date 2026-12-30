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

  it("never falls back to localhost when built for production without VITE_API_BASE_URL", () => {
    const resolved = resolveApiBaseUrl({ PROD: true, VITE_API_BASE_URL: "" });
    expect(resolved).toBe("/api/v1");
    expect(resolved).not.toContain("localhost");
  });

  it("uses localhost default only in non-production dev/test mode", () => {
    expect(resolveApiBaseUrl({ PROD: false, VITE_API_BASE_URL: "" })).toBe(
      "http://localhost:8000/api/v1",
    );
  });

  it("configures Vercel SPA rewrite fallback and security headers cleanly", () => {
    const vercelConfigPath = path.resolve(process.cwd(), "vercel.json");
    const raw = fs.readFileSync(vercelConfigPath, "utf-8");
    const parsed = JSON.parse(raw);

    expect(Array.isArray(parsed.rewrites)).toBe(true);
    expect(parsed.rewrites).toContainEqual({
      source: "/(.*)",
      destination: "/index.html",
    });

    const headerRule = parsed.headers?.find((h) => h.source === "/(.*)");
    expect(headerRule).toBeTruthy();
    const headerKeys = headerRule.headers.map((entry) => entry.key);
    expect(headerKeys).toContain("X-Content-Type-Options");
    expect(headerKeys).toContain("X-Frame-Options");
    expect(headerKeys).toContain("Referrer-Policy");
  });
});

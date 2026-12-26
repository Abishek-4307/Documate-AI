import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import Footer from "../components/Footer";
import Navbar from "../components/Navbar";
import { AuthProvider } from "../context/AuthContext";
import HomePage from "../pages/HomePage";
import ProfilePage from "../pages/ProfilePage";
import * as api from "../services/api";

vi.mock("../services/api", () => ({
  setUnauthorizedHandler: vi.fn(),
  getCurrentUser: vi.fn(),
  logoutUser: vi.fn(),
  updateCurrentUser: vi.fn(),
  getUserAiConfig: vi.fn(),
  saveUserAiConfig: vi.fn(),
  deleteUserAiConfig: vi.fn(),
}));

const MOCK_USER = {
  id: "user-personal-1",
  email: "personal@documate.local",
  full_name: "Personal User",
  is_active: true,
  is_verified: true,
  created_at: "2026-12-01T10:00:00Z",
};

describe("Personal-Use Cleanup Verification (No Pricing, Billing, or Subscriptions)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.pushState({}, "", "/");
    api.getCurrentUser.mockRejectedValue(new Error("Unauthenticated"));
    api.getUserAiConfig.mockResolvedValue({
      configured: true,
      encryption_ready: true,
      masked_key: "sk-...test",
      provider: "openai",
    });
  });

  it("Navbar and MobileMenu preserve primary navigation without Pricing or billing links", () => {
    const { container } = render(
      <MemoryRouter>
        <AuthProvider>
          <Navbar />
        </AuthProvider>
      </MemoryRouter>
    );

    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "All Tools" })).toHaveAttribute(
      "href",
      "/tools"
    );
    expect(screen.getByRole("link", { name: "Upload PDF" })).toHaveAttribute(
      "href",
      "/upload"
    );
    expect(screen.getByRole("link", { name: "My Documents" })).toHaveAttribute(
      "href",
      "/documents"
    );
    expect(screen.getByRole("link", { name: "AI Features" })).toHaveAttribute(
      "href",
      "/#ai-features"
    );

    expect(screen.queryByText(/pricing/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/subscription/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/billing/i)).not.toBeInTheDocument();
    expect(container.querySelector('a[href*="#pricing"]')).toBeNull();

    const menuButton = screen.getByRole("button", { name: /open menu/i });
    fireEvent.click(menuButton);
    expect(screen.queryByText(/pricing/i)).not.toBeInTheDocument();
    expect(container.querySelector('a[href*="#pricing"]')).toBeNull();
  });

  it("Footer omits Pricing links while preserving Product, Popular Tools, and Account navigation", () => {
    const { container } = render(
      <MemoryRouter>
        <Footer />
      </MemoryRouter>
    );

    expect(screen.getByRole("link", { name: "All PDF Tools" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "AI Features" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Login" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /pricing/i })).not.toBeInTheDocument();
    expect(container.querySelector('a[href*="#pricing"]')).toBeNull();
  });

  it("HomePage removes Plans Preview and commercial pricing tiers cleanly", () => {
    const { container } = render(
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>
    );

    expect(
      screen.getByRole("heading", { name: /popular pdf tools/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /built for speed, clarity, and trust/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Create Account" })
    ).toHaveAttribute("href", "/register");

    expect(container.querySelector("#pricing")).toBeNull();
    expect(screen.queryByText(/plans preview/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/simple plans/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/documate pro ai/i)).not.toBeInTheDocument();
    expect(screen.queryByText("$0")).not.toBeInTheDocument();
  });

  it("ProfilePage preserves user profile and BYOK AI settings without subscription or upgrade UI", async () => {
    api.getCurrentUser.mockResolvedValue(MOCK_USER);

    render(
      <MemoryRouter>
        <AuthProvider>
          <ProfilePage />
        </AuthProvider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Personal User")).toBeInTheDocument();
    });

    expect(
      screen.getByRole("heading", { name: /profile information/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /openai api key \(byok\)/i })
    ).toBeInTheDocument();

    expect(screen.queryByText(/subscription/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/billing/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/upgrade plan/i)).not.toBeInTheDocument();
  });

  it("App router falls back to 404 NotFoundPage for removed commercial routes", async () => {
    window.history.pushState({}, "", "/pricing");

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/404 — page not found/i)).toBeInTheDocument();
    });
  });
});

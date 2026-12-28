import { useEffect } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import Button from "./Button";

export default function MobileMenu({ isOpen, onClose, navLinks }) {
  const { isAuthenticated, logout } = useAuth();

  async function handleLogout() {
    await logout();
    onClose();
  }
  useEffect(() => {
    if (!isOpen) return;
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  return (
    <div
      id="mobile-navigation"
      className="border-t border-slate-200 bg-white md:hidden"
    >
      <nav
        aria-label="Mobile Navigation"
        className="mx-auto flex max-w-7xl flex-col gap-1 px-4 py-4 sm:px-6"
      >
        {navLinks.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            onClick={onClose}
            className="rounded-lg px-3 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-blue-600"
          >
            {item.label}
          </Link>
        ))}

        <div className="mt-3 flex flex-col gap-2 border-t border-slate-100 pt-3">
          {isAuthenticated ? (
            <>
              <Button
                to="/dashboard"
                variant="outline"
                size="sm"
                className="w-full"
                onClick={onClose}
              >
                Dashboard
              </Button>
              <Button
                to="/history"
                variant="outline"
                size="sm"
                className="w-full"
                onClick={onClose}
              >
                History
              </Button>
              <Button
                to="/settings/ai"
                variant="outline"
                size="sm"
                className="w-full"
                onClick={onClose}
              >
                AI Settings
              </Button>
              <Button
                to="/profile"
                variant="outline"
                size="sm"
                className="w-full"
                onClick={onClose}
              >
                Profile
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                className="w-full"
                onClick={handleLogout}
              >
                Logout
              </Button>
            </>
          ) : (
            <>
              <Button
                to="/login"
                variant="outline"
                size="sm"
                className="w-full"
                onClick={onClose}
              >
                Login
              </Button>
              <Button
                to="/register"
                variant="primary"
                size="sm"
                className="w-full"
                onClick={onClose}
              >
                Get Started
              </Button>
            </>
          )}
        </div>
      </nav>
    </div>
  );
}

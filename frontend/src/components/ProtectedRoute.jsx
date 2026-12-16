import { Loader2 } from "lucide-react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

export default function ProtectedRoute({ children }) {
  const { isAuthenticated, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-4 py-20 text-center">
        <Loader2
          className="h-8 w-8 animate-spin text-blue-600"
          aria-hidden="true"
        />
        <p className="mt-3 text-sm font-medium text-slate-600">
          Checking authentication session...
        </p>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <Navigate
        to="/login"
        replace
        state={{
          from: location,
          authNotice: "Please sign in to access your profile.",
        }}
      />
    );
  }

  return children;
}

